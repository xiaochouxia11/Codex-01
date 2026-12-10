import { arrowFindUtf8, makeUtf8StringView } from '../../../infovis-layers/utils/utf8-string-view';
import {
  getArrowTraceChunkSpanRefRowIndex,
  getArrowTraceChunkSpanRowCount,
  getArrowTraceChunkSpanTableRowIndex,
} from '../ingestion/arrow-trace';
import { encodeSpanRef } from './trace-id-encoder';
import {
  getTraceSpanExactExternalIdQuery,
  getTraceSpanExactNameQuery,
  getTraceSpanPlainTextQuery,
} from './trace-span-name-search';
import { getPrimaryTiming } from './trace-types';

import type { TraceSpanDetailSource } from '../trace-graph-accessors';
import type { TraceGraph } from './trace-graph';
import type { TraceGraphSpanSearchRecord, TraceSpanSearchScope } from './trace-graph-types';
import type { SpanRef } from './trace-types';

export type TraceGraphLoadedChunkSpanSearchParams = {
  /** Search predicate applied to normalized chunk-row text. */
  readonly matchesSearchText: (searchText: string) => boolean;
  /** Visitor invoked for each materialized matching record. */
  readonly visitRecord: (record: TraceGraphSpanSearchRecord) => boolean | void;
  /** Maximum number of records to visit. */
  readonly limit: number;
  /** Optional set receiving every matching span ref while detailed records remain bounded. */
  readonly matchingSpanRefs?: Set<SpanRef>;
  /** Optional search text projection; defaults to the rich chunk-row text. */
  readonly getSearchText?: (spanSource: TraceSpanDetailSource) => string;
  /** Span fields matched by text and regular-expression queries; defaults to all fields. */
  readonly searchScope?: TraceSpanSearchScope;
};

/** Inserts one duration-ranked search record while retaining at most the requested limit. */
export function insertBoundedTraceSpanSearchRecordByDuration(
  records: TraceGraphSpanSearchRecord[],
  record: TraceGraphSpanSearchRecord,
  limit: number,
): void {
  const durationMs = normalizeTraceSpanSearchDuration(record.primaryTiming.durationMs);
  let low = 0;
  let high = records.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const middleDurationMs = normalizeTraceSpanSearchDuration(
      records[middle]?.primaryTiming.durationMs ?? Number.NaN,
    );
    if (middleDurationMs >= durationMs) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  if (low >= limit) {
    return;
  }
  records.splice(low, 0, record);
  if (records.length > limit) {
    records.pop();
  }
}

/**
 * Scans loaded graph chunks without falling back to process-table enumeration.
 *
 * @returns Number of matching records visited before the callback, limit, or chunk scan stopped.
 */
export function searchLoadedChunkSpanRecords(
  traceGraph: TraceGraph,
  params: TraceGraphLoadedChunkSpanSearchParams,
): number {
  if (params.limit <= 0) {
    return 0;
  }

  let visitedCount = 0;
  const rankedRecords: TraceGraphSpanSearchRecord[] | null = params.matchingSpanRefs ? [] : null;
  const exactExternalIdQuery = getTraceSpanExactExternalIdQuery(params.matchesSearchText);
  const exactNameQuery = getTraceSpanExactNameQuery(params.matchesSearchText);
  const exactMatchedSpanRefs = exactExternalIdQuery ? new Set<SpanRef>() : null;
  const plainTextQuery = getSingleTokenTraceSpanPlainTextQuery(params.matchesSearchText);
  const visitMatchingRecord = (
    spanRef: SpanRef,
    loadSpanSource?: () => TraceSpanDetailSource | null,
  ): boolean => {
    if (rankedRecords) {
      params.matchingSpanRefs?.add(spanRef);
      const durationMs = normalizeTraceSpanSearchDuration(
        traceGraph.getSpanDurationMs(spanRef) ?? 0,
      );
      const lastDurationMs = normalizeTraceSpanSearchDuration(
        rankedRecords.at(-1)?.primaryTiming.durationMs ?? Number.NaN,
      );
      if (rankedRecords.length >= params.limit && durationMs <= lastDurationMs) {
        return true;
      }
      const record = buildLoadedChunkSpanSearchRecord(traceGraph, spanRef, loadSpanSource);
      if (!record) {
        return true;
      }
      insertBoundedTraceSpanSearchRecordByDuration(rankedRecords, record, params.limit);
      return true;
    }
    const record = buildLoadedChunkSpanSearchRecord(traceGraph, spanRef, loadSpanSource);
    if (!record) {
      return true;
    }
    visitedCount += 1;
    const shouldContinue = params.visitRecord(record) !== false;
    return shouldContinue && visitedCount < params.limit;
  };

  if (exactExternalIdQuery) {
    const shouldContinue = visitLoadedChunkExactUtf8ColumnSpanRefs(
      traceGraph,
      'external_span_id',
      exactExternalIdQuery,
      (spanRef) => {
        exactMatchedSpanRefs?.add(spanRef);
        return visitMatchingRecord(spanRef, () => traceGraph.getSpanDetailSource(spanRef));
      },
    );
    if (!shouldContinue) {
      return visitedCount;
    }
  }

  if (exactNameQuery != null) {
    visitLoadedChunkExactUtf8ColumnSpanRefs(traceGraph, 'name', exactNameQuery, (spanRef) => {
      return visitMatchingRecord(spanRef, () => traceGraph.getSpanDetailSource(spanRef));
    });
    return visitBoundedTraceSpanSearchRecords(rankedRecords, params.visitRecord, visitedCount);
  }

  visitLoadedChunkSpanRefs(traceGraph, (spanRef) => {
    if (exactMatchedSpanRefs?.has(spanRef)) {
      return;
    }
    if (params.searchScope === 'name') {
      const spanName = traceGraph.getSpanName(spanRef);
      if (spanName == null || !params.matchesSearchText(spanName.toLowerCase())) {
        return;
      }
      return visitMatchingRecord(spanRef);
    }
    if (params.getSearchText) {
      const spanSource = traceGraph.getSpanDetailSource(spanRef);
      if (!spanSource || !params.matchesSearchText(params.getSearchText(spanSource))) {
        return;
      }
      return visitMatchingRecord(spanRef, () => spanSource);
    }
    if (
      !matchesLoadedChunkSpanSearchText(
        traceGraph,
        spanRef,
        params.matchesSearchText,
        plainTextQuery,
      )
    ) {
      return;
    }
    return visitMatchingRecord(spanRef);
  });
  return visitBoundedTraceSpanSearchRecords(rankedRecords, params.visitRecord, visitedCount);
}

/**
 * Visits exact case-sensitive span-name matches in loaded chunk order without materializing search
 * records for preceding matches.
 *
 * @returns Whether the visitor reached the end of the matching loaded span refs.
 */
export function visitLoadedChunkExactNameSpanRefs(
  traceGraph: Readonly<TraceGraph>,
  exactName: string,
  visitSpanRef: (spanRef: SpanRef) => boolean | void,
): boolean {
  return visitLoadedChunkExactUtf8ColumnSpanRefs(traceGraph, 'name', exactName, visitSpanRef);
}

/**
 * Visits exact thread-id matches in loaded chunk order without scanning unrelated process spans.
 *
 * @returns Whether the visitor reached the end of the matching loaded span refs.
 */
export function visitLoadedChunkExactThreadSpanRefs(
  traceGraph: Readonly<TraceGraph>,
  exactThreadId: string,
  visitSpanRef: (spanRef: SpanRef) => boolean | void,
): boolean {
  return visitLoadedChunkExactUtf8ColumnSpanRefs(
    traceGraph,
    'thread_id',
    exactThreadId,
    visitSpanRef,
  );
}

/** Visits the bounded duration-ranked records after collecting every matching span ref. */
function visitBoundedTraceSpanSearchRecords(
  records: readonly TraceGraphSpanSearchRecord[] | null,
  visitRecord: (record: TraceGraphSpanSearchRecord) => boolean | void,
  visitedCount: number,
): number {
  if (!records) {
    return visitedCount;
  }
  for (const record of records) {
    visitedCount += 1;
    if (visitRecord(record) === false) {
      break;
    }
  }
  return visitedCount;
}

/** Sorts missing or non-finite span durations after finite search-result durations. */
function normalizeTraceSpanSearchDuration(durationMs: number): number {
  return Number.isFinite(durationMs) ? durationMs : Number.NEGATIVE_INFINITY;
}

/** Returns a field-safe plain-text query when matching cannot cross a field separator. */
function getSingleTokenTraceSpanPlainTextQuery(
  predicate: (searchText: string) => boolean,
): string | null {
  const plainTextQuery = getTraceSpanPlainTextQuery(predicate);
  return plainTextQuery && !/\s/.test(plainTextQuery) ? plainTextQuery : null;
}

/** Matches default search fields without materializing a complete span-detail object. */
function matchesLoadedChunkSpanSearchText(
  traceGraph: TraceGraph,
  spanRef: SpanRef,
  matchesSearchText: (searchText: string) => boolean,
  plainTextQuery: string | null,
): boolean {
  if (plainTextQuery != null) {
    return doesLoadedChunkSpanFieldMatchPlainTextQuery(traceGraph, spanRef, plainTextQuery);
  }
  return matchesSearchText(buildLoadedChunkSpanSearchText(traceGraph, spanRef));
}

/** Checks each Arrow-backed search field independently for a single-token query. */
function doesLoadedChunkSpanFieldMatchPlainTextQuery(
  traceGraph: TraceGraph,
  spanRef: SpanRef,
  plainTextQuery: string,
): boolean {
  if (
    doesTraceSpanSearchFieldMatchPlainTextQuery(traceGraph.getSpanName(spanRef), plainTextQuery)
  ) {
    return true;
  }
  if (
    doesTraceSpanSearchFieldMatchPlainTextQuery(traceGraph.getSpanSource(spanRef), plainTextQuery)
  ) {
    return true;
  }
  for (const keyword of traceGraph.getSpanKeywords(spanRef)) {
    if (doesTraceSpanSearchFieldMatchPlainTextQuery(keyword, plainTextQuery)) {
      return true;
    }
  }
  if (
    doesTraceSpanSearchFieldMatchPlainTextQuery(traceGraph.getSpanRankName(spanRef), plainTextQuery)
  ) {
    return true;
  }
  const threadId = traceGraph.getSpanStreamId(spanRef);
  return doesTraceSpanSearchFieldMatchPlainTextQuery(
    threadId == null ? null : String(threadId),
    plainTextQuery,
  );
}

/** Applies the existing lowercase substring contract to a nullable search field. */
function doesTraceSpanSearchFieldMatchPlainTextQuery(
  field: string | null,
  plainTextQuery: string,
): boolean {
  return field != null && field.toLowerCase().includes(plainTextQuery);
}

/**
 * Visits exact UTF-8 column matches without scanning every span row.
 *
 * @returns Whether the visitor reached the end of the matching loaded span refs.
 */
function visitLoadedChunkExactUtf8ColumnSpanRefs(
  traceGraph: Readonly<TraceGraph>,
  columnName: 'external_span_id' | 'name' | 'thread_id',
  exactQuery: string,
  visitSpanRef: (spanRef: SpanRef) => boolean | void,
): boolean {
  const requestedView = makeUtf8StringView(exactQuery);
  for (const chunk of traceGraph.chunks) {
    const column = chunk.spanTable.getChild(columnName);
    if (!column) {
      continue;
    }

    let rowIndex = arrowFindUtf8(column, requestedView);
    while (rowIndex !== -1) {
      const spanRefRowIndex = getArrowTraceChunkSpanRefRowIndex(chunk, rowIndex);
      if (
        spanRefRowIndex != null &&
        visitSpanRef(encodeSpanRef(chunk.chunkIndex, spanRefRowIndex)) === false
      ) {
        return false;
      }
      rowIndex = arrowFindUtf8(column, requestedView, rowIndex + 1);
    }
  }
  return true;
}

/**
 * Visits loaded span refs in graph search order without materializing span detail rows.
 *
 * @returns Whether the visitor reached the end of the loaded span refs.
 */
function visitLoadedChunkSpanRefs(
  traceGraph: TraceGraph,
  visitSpanRef: (spanRef: SpanRef) => boolean | void,
): boolean {
  if (traceGraph.spanRefs) {
    for (const spanRef of traceGraph.spanRefs) {
      if (visitSpanRef(spanRef) === false) {
        return false;
      }
    }
    return true;
  }

  for (const chunk of traceGraph.chunks) {
    const spanRowCount = getArrowTraceChunkSpanRowCount(chunk);
    for (let spanRefRowIndex = 0; spanRefRowIndex < spanRowCount; spanRefRowIndex += 1) {
      const rowIndex = getArrowTraceChunkSpanTableRowIndex(chunk, spanRefRowIndex);
      if (rowIndex == null) {
        continue;
      }
      if (visitSpanRef(encodeSpanRef(chunk.chunkIndex, spanRefRowIndex)) === false) {
        return false;
      }
    }
  }
  return true;
}

/** Builds a detailed result only after a row has matched the bounded search path. */
function buildLoadedChunkSpanSearchRecord(
  traceGraph: TraceGraph,
  spanRef: SpanRef,
  loadSpanSource?: () => TraceSpanDetailSource | null,
): TraceGraphSpanSearchRecord | null {
  if (loadSpanSource) {
    const spanSource = loadSpanSource();
    return spanSource
      ? buildLoadedChunkSpanSearchRecordFromSource(traceGraph, spanRef, spanSource)
      : null;
  }
  const spanId = traceGraph.getSpanId(spanRef);
  const blockName = traceGraph.getSpanName(spanRef);
  const processName = traceGraph.getSpanRankName(spanRef);
  const threadId = traceGraph.getSpanStreamId(spanRef);
  const status = traceGraph.getSpanStatus(spanRef) ?? 'finished';
  const startTimeMs = traceGraph.getSpanStartTimeMs(spanRef) ?? 0;
  const endTimeMs = traceGraph.getSpanEndTimeMs(spanRef) ?? 0;
  const durationMs = traceGraph.getSpanDurationMs(spanRef) ?? 0;
  const durationMsAsString = traceGraph.getSpanDurationLabel(spanRef);
  if (
    spanId == null ||
    blockName == null ||
    processName == null ||
    threadId == null ||
    durationMsAsString == null
  ) {
    return null;
  }
  const filterReason = traceGraph.spanFilterReason(spanRef, { spanName: blockName });
  const threadRef = traceGraph.getThreadRefBySpanRef(spanRef);
  const threadName =
    (threadRef == null ? null : traceGraph.getThreadSourceByRef(threadRef)?.name) ??
    String(threadId);
  return {
    spanRef,
    spanId,
    blockName,
    processName,
    threadName,
    primaryTiming: { status, startTimeMs, endTimeMs, durationMs, durationMsAsString },
    keywordsText: traceGraph.getSpanKeywords(spanRef).join(' '),
    searchText: blockName.toLowerCase(),
    filterMask: filterReason.filterMask,
    filterReason,
  };
}

/** Reuses an already-bounded detail source for indexed exact-name or exact-id matches. */
function buildLoadedChunkSpanSearchRecordFromSource(
  traceGraph: TraceGraph,
  spanRef: SpanRef,
  spanSource: TraceSpanDetailSource,
): TraceGraphSpanSearchRecord {
  const filterReason = traceGraph.spanFilterReason(spanRef, {
    spanName: spanSource.name,
  });
  const threadName =
    spanSource.threadRef == null
      ? String(spanSource.threadId)
      : (traceGraph.getThreadSourceByRef(spanSource.threadRef)?.name ??
        String(spanSource.threadId));
  return {
    spanRef,
    spanId: spanSource.spanId,
    blockName: spanSource.name,
    processName: spanSource.processName,
    threadName,
    primaryTiming: getPrimaryTiming(spanSource),
    keywordsText: spanSource.keywords.join(' '),
    searchText: spanSource.name.toLowerCase(),
    filterMask: filterReason.filterMask,
    filterReason,
  };
}

/** Builds the legacy all-fields search text directly from Arrow-backed scalar accessors. */
function buildLoadedChunkSpanSearchText(traceGraph: TraceGraph, spanRef: SpanRef): string {
  return [
    traceGraph.getSpanName(spanRef) ?? '',
    traceGraph.getSpanSource(spanRef) ?? '',
    traceGraph.getSpanKeywords(spanRef).join(' '),
    traceGraph.getSpanRankName(spanRef) ?? '',
    traceGraph.getSpanStreamId(spanRef) ?? '',
  ]
    .join('\n')
    .toLowerCase();
}

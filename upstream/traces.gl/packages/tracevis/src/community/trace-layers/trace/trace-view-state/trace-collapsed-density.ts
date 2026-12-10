import { getActiveTraceGraphSpanStoreRow } from '../trace-graph-accessors';
import {
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
  isSpanRef,
} from '../trace-graph/trace-id-encoder';
import {
  clamp,
  COLLAPSED_ACTIVITY_MIN_WIDTH_MS,
  getCollapsedActivityStep,
} from '../trace-graph/utils/collapsed-activity';
import {
  bindTraceArrowTrustedPrimaryEndpointCursorRow,
  buildTraceArrowPrimaryEndpointPages,
  createTraceArrowTrustedPrimaryEndpointCursor,
} from './trace-arrow-endpoint-pages';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { ThreadRef } from '../trace-graph/trace-id-encoder';
import type { SpanRef } from '../trace-graph/trace-types';
import type { TraceLayout, TraceLayoutRow } from '../trace-layout/trace-layout';
import type { TraceArrowTrustedPrimaryEndpointCursor } from './trace-arrow-endpoint-pages';

/** Primitive output columns shared by foreground and minimap collapsed-density preparation. */
export type TraceCollapsedDensityColumns = {
  /** Left trace-local edges of occupied density buckets. */
  readonly starts: number[];
  /** Right trace-local edges of occupied density buckets. */
  readonly ends: number[];
  /** Canonical representative span refs whose colors are resolved only after aggregation. */
  readonly representativeSpanRefs: (SpanRef | null)[];
  /** Optional process-row ordinals required by minimap binary picking. */
  readonly processRowIndices?: number[];
  /** Optional final activity values required by foreground process summaries. */
  readonly activities?: number[];
};

/** Ephemeral Arrow state borrowed for one immutable foreground or minimap density build. */
export type TraceCollapsedDensityBuildContext = {
  /** Arrow timing vectors bound once per existing span table during this build. */
  readonly timingColumnsByTable: Map<
    TraceCollapsedDensityTable,
    TraceCollapsedDensityTimingColumns
  >;
  /** Optional null-free Arrow cursor that avoids allocating span-row compatibility objects. */
  readonly trustedEndpointCursor: TraceArrowTrustedPrimaryEndpointCursor | null;
};

/** Inputs required to append one process row's canonical visible density buckets. */
export type AppendTraceCollapsedDensityColumnsParams = {
  /** Runtime graph whose immutable snapshot owns visibility and timing bounds. */
  readonly graph: TraceGraph;
  /** Render row whose process-local visible refs and representative threads are summarized. */
  readonly row: TraceLayoutRow;
  /** Render-row ordinal used only when the output requests process-row indices. */
  readonly processRowIndex?: number;
  /** Arrow vectors and cursor borrowed only for the current prepared-state build. */
  readonly context: TraceCollapsedDensityBuildContext;
  /** Preserve legacy foreground compatibility by replacing nullable primary timings with zero. */
  readonly normalizeNullTimings?: boolean;
  /** Primitive output columns to append without creating per-span or per-slice objects. */
  readonly target: TraceCollapsedDensityColumns;
};

/**
 * Borrows reusable Arrow timing state for one foreground or minimap density preparation.
 *
 * The optional layout enables the same validated, null-free endpoint cursor already used by
 * dense scene preparation. Unsupported layouts retain the complete scalar-vector fallback.
 */
export function buildTraceCollapsedDensityContext(
  graph: TraceGraph,
  traceLayout?: Readonly<TraceLayout>,
): TraceCollapsedDensityBuildContext {
  const endpointPages =
    traceLayout?.traceGraph === graph
      ? buildTraceArrowPrimaryEndpointPages(traceLayout, {
          allowRowLocalSnapshotFilters: true,
        })
      : null;
  return {
    timingColumnsByTable: new Map(),
    trustedEndpointCursor: endpointPages
      ? createTraceArrowTrustedPrimaryEndpointCursor(endpointPages)
      : null,
  };
}

/**
 * Appends one process row's density buckets directly from canonical span refs and Arrow columns.
 *
 * This preserves legacy slice-mipmap bucket boundaries, per-depth overlap counts, longest-span
 * representative selection, and lowest-depth tie ordering while avoiding compatibility spans,
 * per-span colors, Slice objects, and intermediate mipmap rows.
 */
export function appendTraceCollapsedDensityColumns(
  params: AppendTraceCollapsedDensityColumnsParams,
): void {
  const threadDepthByRef = new Map<ThreadRef, number>();
  params.row.threadRefs.forEach((threadRef, index) => {
    threadDepthByRef.set(threadRef, index);
  });
  for (const [threadRef, representativeRef] of params.row.threadRepresentativeRefsByRef ?? []) {
    const depth = threadDepthByRef.get(representativeRef);
    if (depth != null) {
      threadDepthByRef.set(threadRef, depth);
    }
  }

  const depthCount = Math.max(1, params.row.threadRefs.length);
  const spanRefs: SpanRef[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const depths: number[] = [];
  let maxSliceEnd = 0;

  for (const spanRef of params.graph.iterateVisibleSpanRefsByProcess(params.row.processRef)) {
    let rawStartTimeMs: unknown;
    let rawEndTimeMs: unknown;
    let threadRef: ThreadRef | null;
    const trustedEndpointCursor = params.context.trustedEndpointCursor;
    if (trustedEndpointCursor) {
      const localRowIndex = bindTraceArrowTrustedPrimaryEndpointCursorRow(
        trustedEndpointCursor,
        getSpanRefChunkIndex(spanRef),
        getSpanRefRowIndex(spanRef),
      );
      const endpointBatch = trustedEndpointCursor.currentBatch;
      if (!endpointBatch) {
        throw new Error('Trusted collapsed-density cursor did not bind a canonical span row.');
      }
      rawStartTimeMs = endpointBatch.startTimeMs[localRowIndex];
      rawEndTimeMs = endpointBatch.endTimeMs[localRowIndex];
      threadRef = endpointBatch.threadRef[localRowIndex] as ThreadRef;
    } else {
      const spanRow = getActiveTraceGraphSpanStoreRow(params.graph, spanRef);
      if (!spanRow || spanRow.threadRef == null) {
        continue;
      }
      const timingColumns = getTraceCollapsedDensityTimingColumns(
        spanRow.spanTable,
        params.context.timingColumnsByTable,
      );
      const startTimeMs = timingColumns.startTimeMs?.get(spanRow.rowIndex);
      const endTimeMs = timingColumns.endTimeMs?.get(spanRow.rowIndex);
      rawStartTimeMs = params.normalizeNullTimings ? (startTimeMs ?? 0) : startTimeMs;
      rawEndTimeMs = params.normalizeNullTimings ? (endTimeMs ?? 0) : endTimeMs;
      threadRef = spanRow.threadRef;
    }
    if (
      typeof rawStartTimeMs !== 'number' ||
      !Number.isFinite(rawStartTimeMs) ||
      typeof rawEndTimeMs !== 'number' ||
      !Number.isFinite(rawEndTimeMs)
    ) {
      continue;
    }

    const start = Math.min(rawStartTimeMs, rawEndTimeMs) - params.graph.minTimeMs;
    const finiteEnd = Math.max(rawStartTimeMs, rawEndTimeMs) - params.graph.minTimeMs;
    if (!Number.isFinite(start) || !Number.isFinite(finiteEnd)) {
      continue;
    }
    const end = start + Math.max(COLLAPSED_ACTIVITY_MIN_WIDTH_MS, finiteEnd - start);
    if (!Number.isFinite(end)) {
      continue;
    }
    spanRefs.push(spanRef);
    starts.push(start);
    ends.push(end);
    depths.push(threadDepthByRef.get(threadRef) ?? 0);
    maxSliceEnd = Math.max(maxSliceEnd, end);
  }

  const windowStart = 0;
  const windowEnd = Math.max(
    Math.max(0, params.graph.maxTimeMs - params.graph.minTimeMs),
    maxSliceEnd,
  );
  if (spanRefs.length === 0 || !(windowEnd > windowStart)) {
    return;
  }

  const step = getCollapsedActivityStep(windowEnd - windowStart, depthCount);
  const bucketStarts: number[] = [];
  const bucketEnds: number[] = [];
  for (let bucketStart = windowStart; bucketStart < windowEnd; bucketStart += step) {
    bucketStarts.push(bucketStart);
    bucketEnds.push(bucketStart + step);
  }
  const sampleCounts = new Uint32Array(bucketStarts.length);
  const occupiedDepthCounts = new Uint32Array(bucketStarts.length);
  const dominantWeights = new Uint32Array(bucketStarts.length);
  const dominantSpanRefs = new Float64Array(bucketStarts.length);
  dominantSpanRefs.fill(-1);
  const spanIndicesByDepth = new Map<number, number[]>();
  depths.forEach((depth, spanIndex) => {
    const depthIndex = depth < depthCount ? depth : 0;
    const spanIndices = spanIndicesByDepth.get(depthIndex);
    if (spanIndices) {
      spanIndices.push(spanIndex);
    } else {
      spanIndicesByDepth.set(depthIndex, [spanIndex]);
    }
  });

  const occupiedDepths = [...spanIndicesByDepth.keys()].sort((left, right) => left - right);
  occupiedDepths.forEach((depth) => {
    const spanIndices = spanIndicesByDepth.get(depth);
    if (!spanIndices) {
      return;
    }
    spanIndices.sort((left, right) => (starts[left] ?? 0) - (starts[right] ?? 0));
    let nextSpanIndex = lowerBoundTraceCollapsedDensityStart(spanIndices, starts, windowStart);
    const activeSpanIndices: number[] = [];
    if (nextSpanIndex > 0) {
      let priorSpanIndex = nextSpanIndex - 1;
      while (priorSpanIndex >= 0) {
        const spanIndex = spanIndices[priorSpanIndex]!;
        if ((ends[spanIndex] ?? 0) <= windowStart) {
          break;
        }
        activeSpanIndices.push(spanIndex);
        priorSpanIndex -= 1;
      }
    }

    for (let bucketIndex = 0; bucketIndex < bucketStarts.length; bucketIndex += 1) {
      const bucketStart = bucketStarts[bucketIndex]!;
      const bucketEnd = bucketEnds[bucketIndex]!;
      while (
        nextSpanIndex < spanIndices.length &&
        (starts[spanIndices[nextSpanIndex]!] ?? Number.POSITIVE_INFINITY) < bucketEnd
      ) {
        activeSpanIndices.push(spanIndices[nextSpanIndex]!);
        nextSpanIndex += 1;
      }

      let activeCount = 0;
      let bestSpanIndex = -1;
      let bestDuration = Number.NEGATIVE_INFINITY;
      for (const spanIndex of activeSpanIndices) {
        const start = starts[spanIndex] ?? Number.POSITIVE_INFINITY;
        const end = ends[spanIndex] ?? Number.NEGATIVE_INFINITY;
        if (end <= bucketStart || start >= bucketEnd) {
          continue;
        }
        activeCount += 1;
        const duration = end - start;
        if (duration > bestDuration) {
          bestDuration = duration;
          bestSpanIndex = spanIndex;
        }
      }

      if (bestSpanIndex >= 0) {
        sampleCounts[bucketIndex] += activeCount;
        occupiedDepthCounts[bucketIndex] += 1;
        if (activeCount > dominantWeights[bucketIndex]!) {
          dominantWeights[bucketIndex] = activeCount;
          dominantSpanRefs[bucketIndex] = spanRefs[bestSpanIndex]!;
        }
      }

      if (activeSpanIndices.length > 0) {
        let writeIndex = 0;
        for (const spanIndex of activeSpanIndices) {
          if ((ends[spanIndex] ?? Number.NEGATIVE_INFINITY) > bucketEnd) {
            activeSpanIndices[writeIndex] = spanIndex;
            writeIndex += 1;
          }
        }
        activeSpanIndices.length = writeIndex;
      }
      if (nextSpanIndex >= spanIndices.length && activeSpanIndices.length === 0) {
        break;
      }
    }
  });

  for (let bucketIndex = 0; bucketIndex < bucketStarts.length; bucketIndex += 1) {
    if (occupiedDepthCounts[bucketIndex] === 0) {
      continue;
    }
    const startX = clamp(bucketStarts[bucketIndex]!, windowStart, windowEnd);
    const endX = clamp(
      Math.max(bucketEnds[bucketIndex]!, startX + COLLAPSED_ACTIVITY_MIN_WIDTH_MS),
      windowStart,
      windowEnd,
    );
    const representativeSpanRef = dominantSpanRefs[bucketIndex];
    if (!(endX > startX) || representativeSpanRef == null || !isSpanRef(representativeSpanRef)) {
      continue;
    }
    params.target.starts.push(startX);
    params.target.ends.push(endX);
    params.target.representativeSpanRefs.push(representativeSpanRef as SpanRef);
    params.target.processRowIndices?.push(params.processRowIndex ?? 0);
    params.target.activities?.push(
      Math.max(1, sampleCounts[bucketIndex] ?? 0, occupiedDepthCounts[bucketIndex] ?? 0),
    );
  }
}

/** Borrowed canonical Arrow scalar reader used by unsupported-layout compatibility fallbacks. */
type TraceCollapsedDensityTimingColumn = {
  /** Reads one Arrow scalar without materializing the full table row. */
  get(rowIndex: number): unknown;
};

/** Narrow canonical Arrow table shape needed to bind primary span timing vectors. */
type TraceCollapsedDensityTable = {
  /** Resolves one Arrow child vector by its canonical span timing field name. */
  getChild(name: string): TraceCollapsedDensityTimingColumn | null | undefined;
};

/** Borrowed primary timing vectors for one canonical Arrow span table. */
type TraceCollapsedDensityTimingColumns = {
  /** Canonical primary start-time vector, or null for malformed compatibility sources. */
  readonly startTimeMs: TraceCollapsedDensityTimingColumn | null;
  /** Canonical primary end-time vector, or null for malformed compatibility sources. */
  readonly endTimeMs: TraceCollapsedDensityTimingColumn | null;
};

/** Binds canonical primary Arrow timing vectors once per table and density build. */
function getTraceCollapsedDensityTimingColumns(
  table: TraceCollapsedDensityTable,
  columnsByTable: Map<TraceCollapsedDensityTable, TraceCollapsedDensityTimingColumns>,
): TraceCollapsedDensityTimingColumns {
  const existing = columnsByTable.get(table);
  if (existing) {
    return existing;
  }
  const columns = {
    startTimeMs: table.getChild('start_time_ms') ?? null,
    endTimeMs: table.getChild('end_time_ms') ?? null,
  } satisfies TraceCollapsedDensityTimingColumns;
  columnsByTable.set(table, columns);
  return columns;
}

/** Returns the first time-sorted span ordinal whose start is not before the target. */
function lowerBoundTraceCollapsedDensityStart(
  spanIndices: readonly number[],
  starts: readonly number[],
  targetStart: number,
): number {
  let low = 0;
  let high = spanIndices.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((starts[spanIndices[middle]!] ?? Number.POSITIVE_INFINITY) < targetStart) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

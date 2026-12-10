import { getProcessRefIndex } from './trace-id-encoder';
import {
  createTraceSpanOmniBoxSearchPredicate,
  getTraceSpanExactExternalIdQuery,
  getTraceSpanPlainTextQuery,
} from './trace-span-name-search';

import type { ArrowTraceProcessMetadata } from '../ingestion/arrow-trace';
import type { TraceChunk } from '../trace-chunk';
import type { TraceSpanSearchFilter, TraceSpanSearchScope } from './trace-graph-types';
import type { ProcessRef } from './trace-id-encoder';

/** Compiled omnibox-compatible query retained only while a visibility snapshot is built. */
export type CompiledTraceSpanSearchFilter = {
  /** Original trimmed query used for exact external-span-id matching. */
  readonly exactExternalIdQuery: string | null;
  /** Lowercase literal query when field-by-field matching is safe. */
  readonly plainTextQuery: string | null;
  /** Existing omnibox predicate used for regexes and whitespace-containing queries. */
  readonly matchesSearchText: (searchText: string) => boolean;
  /** Span fields searched by this compiled inclusion query. */
  readonly searchScope: TraceSpanSearchScope;
};

/** Compiles user-entered filter strings using the same predicates as omnibox search. */
export function buildCompiledTraceSpanSearchFilters(
  spanSearchFilters: readonly (string | TraceSpanSearchFilter)[],
  searchScope: TraceSpanSearchScope = 'all-fields',
): readonly CompiledTraceSpanSearchFilter[] {
  return spanSearchFilters.flatMap((spanSearchFilter) => {
    const query = typeof spanSearchFilter === 'string' ? spanSearchFilter : spanSearchFilter.query;
    const matchesSearchText = createTraceSpanOmniBoxSearchPredicate(query);
    if (!matchesSearchText) {
      return [];
    }
    const plainTextQuery = getTraceSpanPlainTextQuery(matchesSearchText);
    return [
      {
        exactExternalIdQuery: getTraceSpanExactExternalIdQuery(matchesSearchText),
        plainTextQuery: plainTextQuery && !/\s/.test(plainTextQuery) ? plainTextQuery : null,
        matchesSearchText,
        searchScope:
          typeof spanSearchFilter === 'string' ? searchScope : spanSearchFilter.searchScope,
      },
    ];
  });
}

/** Builds one Arrow-column-backed matcher without retaining per-row objects or search caches. */
export function buildTraceChunkSpanSearchFilterMatcher(
  chunk: Readonly<TraceChunk>,
  filters: readonly CompiledTraceSpanSearchFilter[],
): (rowIndex: number) => boolean {
  const readableSpanTable = chunk.spanTable as unknown as TraceSpanSearchReadableTable;
  const nameColumn = readableSpanTable.getChild<string>('name') ?? null;
  const externalSpanIdColumn = readableSpanTable.getChild<string>('external_span_id') ?? null;
  if (filters.every((filter) => filter.searchScope === 'name')) {
    return buildTraceChunkNameSearchFilterMatcher(nameColumn, externalSpanIdColumn, filters);
  }

  const readableSidecarTable = chunk.spanSidecarTable as unknown as
    TraceSpanSearchReadableTable | undefined;
  const sourceColumn = readableSpanTable.getChild<string>('source') ?? null;
  const threadIdColumn = readableSpanTable.getChild<string>('thread_id') ?? null;
  const processRefColumn = readableSpanTable.getChild<unknown>('process_ref') ?? null;
  const keywordColumn = readableSidecarTable?.getChild<unknown>('keywords') ?? null;
  const processesByRef = new Map<number, ArrowTraceProcessMetadata>(
    chunk.processRefs.flatMap((processRef, index) => {
      const process = chunk.processes[index];
      return process ? [[processRef as number, process]] : [];
    }),
  );
  const defaultProcess =
    (chunk.processId == null
      ? null
      : chunk.processes.find((process) => process.processId === chunk.processId)) ??
    (chunk.processes.length === 1 ? chunk.processes[0]! : null);

  return (rowIndex: number): boolean => {
    const name = nameColumn?.get(rowIndex);
    const threadId = threadIdColumn?.get(rowIndex);
    const processRefValue = processRefColumn?.get(rowIndex);
    const processRef =
      typeof processRefValue === 'number'
        ? processRefValue
        : typeof processRefValue === 'bigint'
          ? Number(processRefValue)
          : null;
    const process =
      (processRef == null
        ? null
        : (processesByRef.get(processRef) ??
          chunk.processes[getProcessRefIndex(processRef as ProcessRef)] ??
          chunk.processes.find((candidate) => candidate.rankNum === processRef))) ?? defaultProcess;
    if (typeof name !== 'string' || typeof threadId !== 'string' || !process) {
      return false;
    }

    const source = sourceColumn?.get(rowIndex) ?? null;
    const externalSpanId = externalSpanIdColumn?.get(rowIndex) ?? null;
    const keywords = getTraceSpanSearchKeywords(keywordColumn?.get(rowIndex));
    const threadName = process.threadMap[threadId]?.name ?? threadId;

    for (const filter of filters) {
      if (externalSpanId != null && externalSpanId === filter.exactExternalIdQuery) {
        return true;
      }
      if (filter.searchScope === 'name') {
        if (doesTraceSpanNameMatchSearchFilter(name, filter)) {
          return true;
        }
        continue;
      }
      if (filter.plainTextQuery != null) {
        if (
          traceSpanSearchFieldIncludes(name, filter.plainTextQuery) ||
          traceSpanSearchFieldIncludes(source, filter.plainTextQuery) ||
          traceSpanSearchFieldIncludes(process.name, filter.plainTextQuery) ||
          traceSpanSearchFieldIncludes(threadName, filter.plainTextQuery)
        ) {
          return true;
        }
        for (const keyword of keywords) {
          if (
            typeof keyword === 'string' &&
            traceSpanSearchFieldIncludes(keyword, filter.plainTextQuery)
          ) {
            return true;
          }
        }
        continue;
      }

      let keywordText = '';
      for (const keyword of keywords) {
        if (typeof keyword === 'string') {
          keywordText += `${keywordText ? ' ' : ''}${keyword}`;
        }
      }
      const searchText = [name, source ?? '', keywordText, process.name, threadName]
        .join('\n')
        .toLowerCase();
      if (filter.matchesSearchText(searchText)) {
        return true;
      }
    }
    return false;
  };
}

/** Matches span names and exact external ids without binding unrelated metadata columns. */
function buildTraceChunkNameSearchFilterMatcher(
  nameColumn: TraceSpanSearchReadableColumn<string> | null,
  externalSpanIdColumn: TraceSpanSearchReadableColumn<string> | null,
  filters: readonly CompiledTraceSpanSearchFilter[],
): (rowIndex: number) => boolean {
  return (rowIndex: number): boolean => {
    const name = nameColumn?.get(rowIndex);
    if (typeof name !== 'string') {
      return false;
    }

    const externalSpanId = externalSpanIdColumn?.get(rowIndex) ?? null;
    for (const filter of filters) {
      if (
        (externalSpanId != null && externalSpanId === filter.exactExternalIdQuery) ||
        doesTraceSpanNameMatchSearchFilter(name, filter)
      ) {
        return true;
      }
    }
    return false;
  };
}

/** Applies one compiled plain-text or regular-expression query to a span name. */
function doesTraceSpanNameMatchSearchFilter(
  name: string,
  filter: CompiledTraceSpanSearchFilter,
): boolean {
  return filter.plainTextQuery != null
    ? traceSpanSearchFieldIncludes(name, filter.plainTextQuery)
    : filter.matchesSearchText(name.toLowerCase());
}

/** Minimal Arrow vector surface needed while evaluating one search-compatible span filter. */
type TraceSpanSearchReadableColumn<Value> = {
  /** Returns the nullable scalar or list stored at one canonical Arrow row. */
  get(index: number): Value | null | undefined;
};

/** Minimal Arrow table surface needed while binding build-local filter columns. */
type TraceSpanSearchReadableTable = {
  /** Returns the named scalar or keyword-list column without materializing Arrow rows. */
  getChild<Value>(name: string): TraceSpanSearchReadableColumn<Value> | null | undefined;
};

const EMPTY_TRACE_SEARCH_KEYWORDS: readonly unknown[] = [];

/** Borrows either array-backed or Arrow-vector-backed keyword values without copying the row. */
function getTraceSpanSearchKeywords(value: unknown): Iterable<unknown> {
  return value != null &&
    typeof value === 'object' &&
    Symbol.iterator in value &&
    typeof value[Symbol.iterator] === 'function'
    ? (value as Iterable<unknown>)
    : EMPTY_TRACE_SEARCH_KEYWORDS;
}

/** Tests one nullable search field against an already-normalized plain-text query. */
function traceSpanSearchFieldIncludes(field: string | null, query: string): boolean {
  return field != null && field.toLowerCase().includes(query);
}

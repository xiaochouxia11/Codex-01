import {
  buildCompiledTraceSpanFilterPlan,
  getTraceSpanNameFilterMatchMask,
  getTraceSpanSourceFilterMatchMask,
  normalizeTraceSpanFilters,
} from './trace-graph/trace-graph-span-filters';
import {
  buildCompiledTraceSpanSearchFilters,
  buildTraceChunkSpanSearchFilterMatcher,
} from './trace-graph/trace-graph-span-search-filters';

import type { TraceChunk } from './trace-chunk';
import type { TraceDataset } from './trace-dataset';
import type { CompiledTraceSpanFilterPlan } from './trace-graph/trace-graph-span-filters';
import type { CompiledTraceSpanSearchFilter } from './trace-graph/trace-graph-span-search-filters';
import type { TraceSpanSearchScope } from './trace-graph/trace-graph-types';

/** One independently identified loaded-span search or name/source-prefix counting request. */
export type TraceDatasetSpanFilterMatchRequest =
  | {
      /** Stable consumer-owned identity receiving this request's direct match count. */
      readonly id: string;
      /** Omnibox-compatible query and the exact searchable fields it may inspect. */
      readonly search: {
        /** Plain search text, an explicitly delimited regex, or an exact external span id. */
        readonly query: string;
        /** Whether this query searches only span names or every supported search field. */
        readonly searchScope: TraceSpanSearchScope;
      };
    }
  | {
      /** Stable consumer-owned identity receiving this request's direct match count. */
      readonly id: string;
      /** Literal prefixes or explicitly delimited regexes checked against span names and sources. */
      readonly prefixes: readonly string[];
    };

/**
 * Counts direct matches for independent filters in one pass over all loaded Arrow span rows.
 *
 * Search requests reuse the canonical omnibox compiler and chunk matcher, including exact external
 * ids and independently scoped source, process, thread, and keyword search. Prefix requests reuse
 * the same name/source matching as visibility snapshots. Every retained chunk row contributes,
 * even when the dataset also carries an active-row selection or the current view hides that row.
 * Only the small consumer-id/count record survives this preparation; Arrow columns and compiled
 * predicates are build-local and are not cached or retained.
 */
export function prepareTraceDatasetSpanFilterMatchCounts(
  dataset: Readonly<TraceDataset>,
  requests: readonly TraceDatasetSpanFilterMatchRequest[],
): Readonly<Record<string, number>> {
  const matchCounts: Record<string, number> = {};
  const requestsById = new Map<string, PreparedTraceDatasetSpanFilterRequest[]>();
  let hasCompiledMatchers = false;

  for (const request of requests) {
    let preparedRequests = requestsById.get(request.id);
    if (!preparedRequests) {
      preparedRequests = [];
      requestsById.set(request.id, preparedRequests);
      Object.defineProperty(matchCounts, request.id, {
        configurable: true,
        enumerable: true,
        value: 0,
        writable: true,
      });
    }

    if ('search' in request) {
      const searchFilters = buildCompiledTraceSpanSearchFilters([
        {
          query: request.search.query,
          searchScope: request.search.searchScope,
        },
      ]);
      if (searchFilters.length > 0) {
        preparedRequests.push({ searchFilters });
        hasCompiledMatchers = true;
      }
      continue;
    }

    const filterPlan = buildCompiledTraceSpanFilterPlan(
      normalizeTraceSpanFilters(request.prefixes),
    );
    if (filterPlan.literalPrefixes.length > 0 || filterPlan.regexMatchers.length > 0) {
      preparedRequests.push({ filterPlan });
      hasCompiledMatchers = true;
    }
  }

  if (!hasCompiledMatchers) {
    return Object.freeze(matchCounts);
  }

  for (const chunk of dataset.chunks) {
    const prefixColumns = getTraceDatasetSpanFilterPrefixColumns(chunk, requestsById);
    const chunkMatchers = Array.from(requestsById, ([id, preparedRequests]) => ({
      id,
      matchers: preparedRequests.map((request) =>
        'searchFilters' in request
          ? buildTraceChunkSpanSearchFilterMatcher(chunk, request.searchFilters)
          : buildTraceDatasetSpanFilterPrefixMatcher(request.filterPlan),
      ),
    })).filter((request) => request.matchers.length > 0);

    const spanRowCount = chunk.spanTable.numRows;
    for (let rowIndex = 0; rowIndex < spanRowCount; rowIndex += 1) {
      let spanName: string | null = null;
      let source: string | null = null;
      let hasReadSpanName = false;
      let hasReadSource = false;

      for (const request of chunkMatchers) {
        for (const matcher of request.matchers) {
          let matches = false;
          if (typeof matcher === 'function') {
            matches = matcher(rowIndex);
          } else {
            if (!hasReadSpanName) {
              const value = prefixColumns?.name?.get(rowIndex);
              spanName = typeof value === 'string' ? value : null;
              hasReadSpanName = true;
            }
            if (spanName !== null) {
              matcher.nameParams.spanName = spanName;
              matches = getTraceSpanNameFilterMatchMask(matcher.nameParams) !== 0;
            }
            if (!matches) {
              if (!hasReadSource) {
                const value = prefixColumns?.source?.get(rowIndex);
                source = typeof value === 'string' ? value : null;
                hasReadSource = true;
              }
              matcher.sourceParams.source = source;
              matches = getTraceSpanSourceFilterMatchMask(matcher.sourceParams) !== 0;
            }
          }

          if (matches) {
            matchCounts[request.id] = (matchCounts[request.id] ?? 0) + 1;
            break;
          }
        }
      }
    }
  }

  return Object.freeze(matchCounts);
}

/** Build-local compiled request retained only for the duration of one preparation pass. */
type PreparedTraceDatasetSpanFilterRequest =
  | {
      /** Canonical scoped omnibox query, compiled once before any chunk rows are visited. */
      readonly searchFilters: readonly CompiledTraceSpanSearchFilter[];
    }
  | {
      /** Canonical literal-prefix and explicit-regex matchers shared by every loaded chunk. */
      readonly filterPlan: Readonly<CompiledTraceSpanFilterPlan>;
    };

/** Minimal Arrow string-column surface needed without materializing span-row objects. */
type TraceDatasetSpanFilterReadableColumn = {
  /** Borrows the nullable scalar stored at one canonical Arrow row. */
  get(rowIndex: number): string | null | undefined;
};

/** Build-local name/source column bindings shared by every prefix request in one chunk. */
type TraceDatasetSpanFilterPrefixColumns = {
  /** Borrowed span-name Arrow column, if the chunk exposes one. */
  readonly name: TraceDatasetSpanFilterReadableColumn | null;
  /** Borrowed source-filename Arrow column, if the chunk exposes one. */
  readonly source: TraceDatasetSpanFilterReadableColumn | null;
};

/** Build-local prefix matcher that borrows row scalars shared by independent requests. */
type PreparedTraceDatasetSpanFilterPrefixMatcher = {
  /** Mutable span-name matcher parameters retained only for this chunk traversal. */
  readonly nameParams: Parameters<typeof getTraceSpanNameFilterMatchMask>[0];
  /** Mutable source matcher parameters retained only for this chunk traversal. */
  readonly sourceParams: Parameters<typeof getTraceSpanSourceFilterMatchMask>[0];
};

/** Borrows prefix columns once per chunk only when at least one request needs them. */
function getTraceDatasetSpanFilterPrefixColumns(
  chunk: Readonly<TraceChunk>,
  requestsById: ReadonlyMap<string, readonly PreparedTraceDatasetSpanFilterRequest[]>,
): TraceDatasetSpanFilterPrefixColumns | null {
  for (const requests of requestsById.values()) {
    if (!requests.some((request) => 'filterPlan' in request)) {
      continue;
    }
    return {
      name: chunk.spanTable.getChild('name'),
      source: chunk.spanTable.getChild('source'),
    };
  }
  return null;
}

/** Binds canonical name/source prefix parameters without allocating objects per span row. */
function buildTraceDatasetSpanFilterPrefixMatcher(
  filterPlan: Readonly<CompiledTraceSpanFilterPlan>,
): PreparedTraceDatasetSpanFilterPrefixMatcher {
  return {
    nameParams: { spanName: '', filterPlan },
    sourceParams: { source: null, filterPlan },
  };
}

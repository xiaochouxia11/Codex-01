import { normalizeTraceSpanFilters } from '../trace-graph/trace-graph-span-filters';
import { replaceTraceViewSnapshotSearchFilters } from '../trace-view-snapshot';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceSpanSearchFilter, TraceSpanSearchScope } from '../trace-graph/trace-graph-types';
import type { TraceViewSnapshot } from '../trace-view-snapshot';

/** Maximum active or inactive query definitions retained by the reusable filter workflow. */
export const MAX_TRACE_SEARCH_FILTER_COUNT = 32;

/** Whether a saved query retains or hides its matching spans. */
export type TraceSearchFilterMode = 'include' | 'exclude';

/** One reusable, serializable search-filter definition without retained trace rows or refs. */
export type TraceSearchFilterDefinition = {
  /** Stable identity derived from the normalized query and field scope. */
  readonly id: string;
  /** Plain text, exact external span id, or slash-delimited regular expression. */
  readonly query: string;
  /** Whether matching is limited to span names or includes every supported search field. */
  readonly searchScope: TraceSpanSearchScope;
  /** Whether matching spans are retained or hidden. */
  readonly mode: TraceSearchFilterMode;
  /** Whether this saved definition currently affects the trace view. */
  readonly enabled: boolean;
};

/** Input accepted when adding one or more normalized query definitions. */
export type TraceSearchFilterInput = {
  /** Comma-, newline-, or semicolon-delimited queries to add. */
  readonly query: string;
  /** Whether matching is limited to span names or includes every supported search field. */
  readonly searchScope: TraceSpanSearchScope;
  /** Whether matching spans are retained or hidden. */
  readonly mode: TraceSearchFilterMode;
};

/** Bounded search-filter catalog plus an optional reversible show-only selection. */
export type TraceSearchFilterState = {
  /** Saved query definitions in display order. */
  readonly filters: readonly TraceSearchFilterDefinition[];
  /** Definition temporarily isolated by show-only mode, or null when ordinary modes apply. */
  readonly isolatedFilterId: string | null;
};

/** Creates normalized, bounded reusable filter state from optional caller-owned definitions. */
export function createTraceSearchFilterState(
  filters: readonly TraceSearchFilterDefinition[] = [],
): TraceSearchFilterState {
  let state: TraceSearchFilterState = EMPTY_TRACE_SEARCH_FILTER_STATE;
  for (const filter of filters) {
    state = addTraceSearchFilters(state, filter);
    if (!filter.enabled) {
      const addedFilter = state.filters.find(
        (candidate) =>
          candidate.query === normalizeTraceSearchFilterQuery(filter.query) &&
          candidate.searchScope === normalizeTraceSearchFilterScope(filter.searchScope),
      );
      if (addedFilter) {
        state = updateTraceSearchFilter(state, addedFilter.id, { enabled: false });
      }
    }
  }
  return state;
}

/** Reconstructs reusable scoped filter state from an immutable graph snapshot. */
export function createTraceSearchFilterStateFromSnapshot(
  snapshot: Readonly<TraceViewSnapshot>,
): TraceSearchFilterState {
  return createTraceSearchFilterState([
    ...snapshot.scopedSpanSearchFilters.map((filter) => ({
      ...filter,
      id: getTraceSearchFilterId(filter.query, filter.searchScope),
      mode: 'include' as const,
      enabled: true,
    })),
    ...snapshot.excludedSpanSearchFilters.map((filter) => ({
      ...filter,
      id: getTraceSearchFilterId(filter.query, filter.searchScope),
      mode: 'exclude' as const,
      enabled: true,
    })),
  ]);
}

/** Adds normalized query definitions, reactivating and updating existing scoped queries in place. */
export function addTraceSearchFilters(
  state: Readonly<TraceSearchFilterState>,
  input: Readonly<TraceSearchFilterInput>,
): TraceSearchFilterState {
  const queries = normalizeTraceSpanFilters([input.query]);
  if (queries.length === 0) {
    return state as TraceSearchFilterState;
  }

  const searchScope = normalizeTraceSearchFilterScope(input.searchScope);
  const mode = normalizeTraceSearchFilterMode(input.mode);
  let filters = state.filters as readonly TraceSearchFilterDefinition[];
  let didChange = false;
  for (const query of queries) {
    const id = getTraceSearchFilterId(query, searchScope);
    const existingIndex = filters.findIndex((filter) => filter.id === id);
    if (existingIndex >= 0) {
      const existing = filters[existingIndex]!;
      if (existing.enabled && existing.mode === mode) {
        continue;
      }
      filters = filters.map((filter, index) =>
        index === existingIndex ? { ...existing, enabled: true, mode } : filter,
      );
      didChange = true;
      continue;
    }
    if (filters.length >= MAX_TRACE_SEARCH_FILTER_COUNT) {
      break;
    }
    filters = [...filters, { id, query, searchScope, mode, enabled: true }];
    didChange = true;
  }
  return didChange ? { ...state, filters } : (state as TraceSearchFilterState);
}

/** Updates the enabled state or mode of one saved definition without changing its identity. */
export function updateTraceSearchFilter(
  state: Readonly<TraceSearchFilterState>,
  filterId: string,
  update: Readonly<Partial<Pick<TraceSearchFilterDefinition, 'enabled' | 'mode'>>>,
): TraceSearchFilterState {
  const filterIndex = state.filters.findIndex((filter) => filter.id === filterId);
  const filter = state.filters[filterIndex];
  if (!filter) {
    return state as TraceSearchFilterState;
  }
  const enabled = update.enabled ?? filter.enabled;
  const mode = update.mode ? normalizeTraceSearchFilterMode(update.mode) : filter.mode;
  if (enabled === filter.enabled && mode === filter.mode) {
    return state as TraceSearchFilterState;
  }
  return {
    ...state,
    filters: state.filters.map((candidate, index) =>
      index === filterIndex ? { ...filter, enabled, mode } : candidate,
    ),
  };
}

/** Removes one saved definition and exits show-only mode when it owned the isolation. */
export function removeTraceSearchFilter(
  state: Readonly<TraceSearchFilterState>,
  filterId: string,
): TraceSearchFilterState {
  const filters = state.filters.filter((filter) => filter.id !== filterId);
  if (filters.length === state.filters.length) {
    return state as TraceSearchFilterState;
  }
  return {
    filters,
    isolatedFilterId: state.isolatedFilterId === filterId ? null : state.isolatedFilterId,
  };
}

/** Isolates one saved query, or restores the preceding enabled include/exclude selection. */
export function showOnlyTraceSearchFilter(
  state: Readonly<TraceSearchFilterState>,
  filterId: string,
): TraceSearchFilterState {
  if (!state.filters.some((filter) => filter.id === filterId)) {
    return state as TraceSearchFilterState;
  }
  return {
    ...state,
    isolatedFilterId: state.isolatedFilterId === filterId ? null : filterId,
  };
}

/** Clears every saved query and show-only selection. */
export function clearTraceSearchFilters(
  state: Readonly<TraceSearchFilterState>,
): TraceSearchFilterState {
  return state.filters.length === 0 && state.isolatedFilterId == null
    ? (state as TraceSearchFilterState)
    : EMPTY_TRACE_SEARCH_FILTER_STATE;
}

/** Projects bounded UI state into scoped snapshot filters without retaining matching span refs. */
export function getTraceSearchFilterSnapshotReplacement(state: Readonly<TraceSearchFilterState>): {
  /** Whether the resulting scoped inclusion allowlist is active. */
  readonly spanSearchInclusionActive: boolean;
  /** Enabled or isolated inclusion queries. */
  readonly scopedSpanSearchFilters: readonly TraceSpanSearchFilter[];
  /** Enabled exclusion queries. */
  readonly excludedSpanSearchFilters: readonly TraceSpanSearchFilter[];
} {
  const isolatedFilter = state.isolatedFilterId
    ? state.filters.find((filter) => filter.id === state.isolatedFilterId)
    : undefined;
  const activeFilters = isolatedFilter
    ? [isolatedFilter]
    : state.filters.filter((filter) => filter.enabled);
  const scopedSpanSearchFilters = activeFilters
    .filter((filter) => isolatedFilter != null || filter.mode === 'include')
    .map(toTraceSpanSearchFilter);
  const excludedSpanSearchFilters = isolatedFilter
    ? []
    : activeFilters.filter((filter) => filter.mode === 'exclude').map(toTraceSpanSearchFilter);
  return {
    spanSearchInclusionActive: scopedSpanSearchFilters.length > 0,
    scopedSpanSearchFilters,
    excludedSpanSearchFilters,
  };
}

/** Applies reusable scoped filters to one graph while preserving every unrelated snapshot option. */
export function applyTraceSearchFilterState(
  traceGraph: Readonly<TraceGraph>,
  state: Readonly<TraceSearchFilterState>,
): TraceGraph {
  const replacement = getTraceSearchFilterSnapshotReplacement(state);
  const snapshot = traceGraph.traceViewSnapshot;
  const nextSnapshot = replaceTraceViewSnapshotSearchFilters(snapshot, {
    ...replacement,
    spanSearchInclusionActive:
      replacement.spanSearchInclusionActive ||
      snapshot.spanSearchFilters.length > 0 ||
      snapshot.includedSpanFilters.length > 0,
  });
  return nextSnapshot === snapshot
    ? (traceGraph as TraceGraph)
    : traceGraph.withTraceViewSnapshot(nextSnapshot);
}

const EMPTY_TRACE_SEARCH_FILTER_STATE: TraceSearchFilterState = {
  filters: [],
  isolatedFilterId: null,
};

function getTraceSearchFilterId(query: string, searchScope: TraceSpanSearchScope): string {
  return `${searchScope}\u0000${query}`;
}

function normalizeTraceSearchFilterQuery(query: string): string | undefined {
  return normalizeTraceSpanFilters([query])[0];
}

function normalizeTraceSearchFilterScope(searchScope: TraceSpanSearchScope): TraceSpanSearchScope {
  return searchScope === 'all-fields' ? 'all-fields' : 'name';
}

function normalizeTraceSearchFilterMode(mode: TraceSearchFilterMode): TraceSearchFilterMode {
  return mode === 'exclude' ? 'exclude' : 'include';
}

function toTraceSpanSearchFilter(filter: TraceSearchFilterDefinition): TraceSpanSearchFilter {
  return { query: filter.query, searchScope: filter.searchScope };
}

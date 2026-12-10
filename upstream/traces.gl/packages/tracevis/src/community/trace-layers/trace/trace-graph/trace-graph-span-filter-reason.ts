import { getTraceViewSpanFilterMask } from '../trace-view-snapshot';
import { isValidSourceSpanRef } from './trace-graph-internal-helpers';
import {
  bindTraceSpanDurationFilterColumns,
  getTraceSpanDurationFilterMatchMask,
} from './trace-graph-span-duration-filter';
import {
  getTraceSpanNameFilterMatchMask,
  getTraceSpanSourceFilterMatchMask,
} from './trace-graph-span-filters';
import {
  TRACE_SPAN_FILTER_MASK_NONE,
  TRACE_SPAN_FILTER_MASK_SEARCH,
  TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
} from './trace-graph-types';
import {
  createTraceSpanOmniBoxSearchPredicate,
  getTraceSpanExactExternalIdQuery,
} from './trace-span-name-search';

import type { TraceGraph } from './trace-graph';
import type {
  TraceGraphDurationSpanFilter,
  TraceGraphSpanFilterReason,
  TraceGraphSpanFilterReasonInput,
  TraceGraphSpanLookupStore,
  TraceSpanFilterMask,
  TraceSpanSearchFilter,
  TraceSpanSearchScope,
} from './trace-graph-types';
import type { ProcessRef } from './trace-id-encoder';
import type { SpanRef } from './trace-types';

export type TraceGraphSpanFilterReasonParams = {
  /** Graph that owns the active materialized span rows. */
  readonly traceGraph: TraceGraph;
  /** Source span ref to inspect. */
  readonly spanRef: SpanRef;
  /** Whether this graph has active non-store span filters. */
  readonly hasActiveGraphSpanFilter: boolean;
  /** Optional lookup store used to resolve availability outside the active graph. */
  readonly traceStore: TraceGraphSpanLookupStore | null;
  /** Optional row metadata used when the span is missing from the graph. */
  readonly missingSpanInput?: TraceGraphSpanFilterReasonInput;
};

/**
 * Returns view-owned filtered state and provenance for one exact span ref.
 */
export function getTraceGraphSpanFilterReason(
  params: TraceGraphSpanFilterReasonParams,
): TraceGraphSpanFilterReason {
  if (!isValidSourceSpanRef(params.traceGraph, params.spanRef)) {
    const filterMask = getMissingSpanFilterMask(
      params.missingSpanInput,
      params.traceGraph.traceViewSnapshot,
    );
    return {
      filterMask,
      isFiltered: true,
      state: params.traceStore?.getSpanRefAvailability?.(params.spanRef) ?? 'unknown',
    };
  }

  const filterMask = getUniqueTraceGraphSpanRefFilterMask(
    params.traceGraph,
    params.spanRef,
    params.hasActiveGraphSpanFilter,
  );
  const isFiltered = filterMask !== TRACE_SPAN_FILTER_MASK_NONE;
  return {
    filterMask,
    isFiltered,
    state: isFiltered ? 'filtered' : 'visible',
  };
}

/**
 * Returns the active per-span graph filter provenance mask for one exact source span ref.
 */
export function getUniqueTraceGraphSpanRefFilterMask(
  traceGraph: TraceGraph,
  spanRef: SpanRef,
  hasActiveGraphSpanFilter: boolean,
): TraceSpanFilterMask {
  return hasActiveGraphSpanFilter
    ? getTraceViewSpanFilterMask(traceGraph.traceViewSnapshot, spanRef)
    : TRACE_SPAN_FILTER_MASK_NONE;
}

function getMissingSpanFilterMask(
  missingSpanInput: TraceGraphSpanFilterReasonInput | undefined,
  traceViewSnapshot: TraceGraph['traceViewSnapshot'],
): TraceSpanFilterMask {
  if (!missingSpanInput) {
    return TRACE_SPAN_FILTER_MASK_NONE;
  }
  const filterPlan =
    traceViewSnapshot.spanFilters.length > 0 ? traceViewSnapshot.compiledSpanFilterPlan : undefined;
  return (
    (filterPlan
      ? getTraceSpanNameFilterMatchMask({
          spanName: missingSpanInput.spanName,
          filterPlan,
        }) |
        getTraceSpanSourceFilterMatchMask({
          source: missingSpanInput.source,
          filterPlan,
        })
      : TRACE_SPAN_FILTER_MASK_NONE) |
    getMissingSpanSearchFilterMask(missingSpanInput, traceViewSnapshot) |
    getMissingSpanStringColumnFilterMask(missingSpanInput, traceViewSnapshot) |
    getMissingSpanDurationFilterMask(missingSpanInput, traceViewSnapshot.durationSpanFilter)
  );
}

/** Explains duration filtering directly against one store-backed Arrow timing projection. */
function getMissingSpanDurationFilterMask(
  missingSpanInput: TraceGraphSpanFilterReasonInput,
  durationSpanFilter: TraceGraphDurationSpanFilter | null,
): TraceSpanFilterMask {
  const { spanTable, spanTableRowIndex, spanSidecarTable } = missingSpanInput;
  if (!durationSpanFilter || !spanTable || spanTableRowIndex == null) {
    return TRACE_SPAN_FILTER_MASK_NONE;
  }
  return getTraceSpanDurationFilterMatchMask({
    columns:
      missingSpanInput.durationFilterColumns ??
      bindTraceSpanDurationFilterColumns({
        spanTable,
        spanSidecarTable,
        timingKey: durationSpanFilter.timingKey,
      }),
    rowIndex: spanTableRowIndex,
    minDurationMs: durationSpanFilter.minDurationMs,
  });
}

/** Explains unmatched search inclusion filters for store-backed rows outside the graph. */
function getMissingSpanSearchFilterMask(
  missingSpanInput: TraceGraphSpanFilterReasonInput,
  traceViewSnapshot: TraceGraph['traceViewSnapshot'],
): TraceSpanFilterMask {
  for (const filter of traceViewSnapshot.excludedSpanSearchFilters) {
    if (doesMissingSpanMatchSearchFilter(missingSpanInput, filter.query, filter.searchScope)) {
      return TRACE_SPAN_FILTER_MASK_SEARCH;
    }
  }

  if (!traceViewSnapshot.spanSearchInclusionActive) {
    return TRACE_SPAN_FILTER_MASK_NONE;
  }

  if (
    doesMissingSpanMatchIncludedPrefixFilter(missingSpanInput, traceViewSnapshot) ||
    traceViewSnapshot.spanSearchFilters.some((query) =>
      doesMissingSpanMatchSearchFilter(missingSpanInput, query, traceViewSnapshot.spanSearchScope),
    ) ||
    traceViewSnapshot.scopedSpanSearchFilters.some((filter: TraceSpanSearchFilter) =>
      doesMissingSpanMatchSearchFilter(missingSpanInput, filter.query, filter.searchScope),
    )
  ) {
    return TRACE_SPAN_FILTER_MASK_NONE;
  }

  return TRACE_SPAN_FILTER_MASK_SEARCH;
}

/** Matches one store-backed row against an independently scoped omnibox query. */
function doesMissingSpanMatchSearchFilter(
  missingSpanInput: TraceGraphSpanFilterReasonInput,
  query: string,
  searchScope: TraceSpanSearchScope,
): boolean {
  const matchesSearchText = createTraceSpanOmniBoxSearchPredicate(query);
  if (!matchesSearchText) {
    return false;
  }

  const spanSearchText =
    searchScope === 'name'
      ? missingSpanInput.spanName.toLowerCase()
      : (missingSpanInput.spanSearchText ??
        [missingSpanInput.spanName, missingSpanInput.source ?? ''].join('\n').toLowerCase());
  return (
    matchesSearchText(spanSearchText) ||
    (missingSpanInput.externalSpanId != null &&
      getTraceSpanExactExternalIdQuery(matchesSearchText) === missingSpanInput.externalSpanId)
  );
}

/** Matches store-backed names and sources against snapshot-owned runtime inclusion matchers. */
function doesMissingSpanMatchIncludedPrefixFilter(
  missingSpanInput: TraceGraphSpanFilterReasonInput,
  traceViewSnapshot: TraceGraph['traceViewSnapshot'],
): boolean {
  if (traceViewSnapshot.includedSpanFilters.length === 0) {
    return false;
  }

  const filterPlan = traceViewSnapshot.compiledIncludedSpanFilterPlan;
  return (
    getTraceSpanNameFilterMatchMask({ spanName: missingSpanInput.spanName, filterPlan }) !==
      TRACE_SPAN_FILTER_MASK_NONE ||
    getTraceSpanSourceFilterMatchMask({ source: missingSpanInput.source, filterPlan }) !==
      TRACE_SPAN_FILTER_MASK_NONE
  );
}

/** Evaluates exact-value and hidden-process filters against one store-backed Arrow row. */
function getMissingSpanStringColumnFilterMask(
  missingSpanInput: TraceGraphSpanFilterReasonInput,
  traceViewSnapshot: TraceGraph['traceViewSnapshot'],
): TraceSpanFilterMask {
  const { spanTable, spanTableRowIndex } = missingSpanInput;
  if (!spanTable || spanTableRowIndex == null) {
    return TRACE_SPAN_FILTER_MASK_NONE;
  }
  const readableTable = spanTable as unknown as {
    /** Resolve one nullable Arrow child column by canonical field name. */
    getChild<T>(name: string): { get(index: number): T | null | undefined } | null | undefined;
  };
  if (traceViewSnapshot.hiddenProcessIds.length > 0) {
    const processRef = readableTable.getChild<number>('process_ref')?.get(spanTableRowIndex);
    const processId =
      typeof processRef === 'number' && Number.isSafeInteger(processRef)
        ? traceViewSnapshot.dataset.ownerRefSnapshot.processIdByRef.get(processRef as ProcessRef)
        : undefined;
    if (processId != null && traceViewSnapshot.hiddenProcessIds.includes(processId)) {
      return TRACE_SPAN_FILTER_MASK_STRING_COLUMN;
    }
  }
  for (const filter of traceViewSnapshot.stringColumnFilters) {
    const value = readableTable.getChild<unknown>(filter.columnName)?.get(spanTableRowIndex);
    const hasStringValue = typeof value === 'string' && value.length > 0;
    const matchesExclusion = hasStringValue
      ? filter.excludedValues.includes(value)
      : filter.excludeMissingValue;
    const missesInclusion =
      filter.includedValues !== undefined &&
      (hasStringValue
        ? !filter.includedValues.includes(value)
        : filter.includeMissingValue !== true);
    if (matchesExclusion || missesInclusion) {
      return TRACE_SPAN_FILTER_MASK_STRING_COLUMN;
    }
  }
  return TRACE_SPAN_FILTER_MASK_NONE;
}

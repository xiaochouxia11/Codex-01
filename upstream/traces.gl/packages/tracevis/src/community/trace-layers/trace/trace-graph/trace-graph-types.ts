import * as arrow from 'apache-arrow';

import { MappedArrowTable } from '../../arrow-utils';
import { getPrimaryTiming } from './trace-types';

import type {
  ArrowTraceSameProcessDependencyTable,
  ArrowTraceSpanSidecarTable,
  ArrowTraceSpanTable,
} from '../ingestion/arrow-trace';
import type {
  TraceCounterSource,
  TraceCrossProcessDependencyRenderSource,
  TraceEventSource,
  TraceGraphSpanAccessorSource,
  TraceInstantSource,
  TraceProcessSource,
  TraceSameProcessDependencySource,
  TraceSpanDetailSource,
  TraceThreadSource,
} from '../trace-graph-accessors';
import type {
  CrossProcessDependencyRef,
  ProcessRef,
  SameProcessDependencyRef,
  ThreadRef,
} from './trace-id-encoder';
import type { SpanRef, TraceDependency, TraceSpan, TraceSpanId } from './trace-types';

/** No span filter matched this row. */
export const TRACE_SPAN_FILTER_MASK_NONE = 0x00;
/** Text, prefix, or regexp span filtering matched this row. */
export const TRACE_SPAN_FILTER_MASK_REGEXP = 0x01;
/** Topological span contraction matched this row. */
export const TRACE_SPAN_FILTER_MASK_TOPOLOGY = 0x02;
/** Source-column filename/source filtering matched this row. */
export const TRACE_SPAN_FILTER_MASK_SOURCE = 0x04;
/** Exact string-column filtering matched this row. */
export const TRACE_SPAN_FILTER_MASK_STRING_COLUMN = 0x08;
/** An active omnibox-compatible exclusion matched or no active inclusion matched this row. */
export const TRACE_SPAN_FILTER_MASK_SEARCH = 0x10;
/** The selected span timing is shorter than the active minimum duration. */
export const TRACE_SPAN_FILTER_MASK_DURATION = 0x20;

/** Compact bitmask describing why one span is filtered from rendered geometry. */
export type TraceSpanFilterMask = number;

/** Span fields considered by interactive searches and snapshot-backed inclusion filters. */
export type TraceSpanSearchScope = 'name' | 'all-fields';

/** One omnibox-compatible span query with an independently selected field scope. */
export type TraceSpanSearchFilter = {
  /** User-entered plain-text or explicit regular-expression query. */
  readonly query: string;
  /** Span fields searched by this individual query. */
  readonly searchScope: TraceSpanSearchScope;
};

/** Optional field scope for one graph-backed span search. */
export type TraceGraphSpanSearchOptions = {
  /** Span fields matched by text and regular-expression queries; defaults to all fields. */
  readonly searchScope?: TraceSpanSearchScope;
};

/** Minimal Arrow child-vector surface consumed by duration filtering. */
export type TraceSpanDurationFilterColumn<Value> = {
  /** Reads one nullable scalar value without materializing its owning Arrow row. */
  get(index: number): Value | null | undefined;
};

/** Arrow columns bound once for a selected span-duration filtering scan. */
export type TraceSpanDurationFilterColumns = {
  /** Canonical primary-timing duration used when the selected projection is unavailable. */
  readonly primaryDuration: TraceSpanDurationFilterColumn<number> | null;
  /** Canonical primary-timing status used to ignore unfinished span durations. */
  readonly primaryStatusCode: TraceSpanDurationFilterColumn<number> | null;
  /** Optional Arrow-native duration column for the selected non-primary timing projection. */
  readonly selectedDuration: TraceSpanDurationFilterColumn<number> | null;
  /** Optional Arrow-native status column for the selected non-primary timing projection. */
  readonly selectedStatusCode: TraceSpanDurationFilterColumn<number> | null;
};

/** Current graph/store visibility state for one exact span ref. */
export type TraceGraphSpanFilterState =
  'visible' | 'filtered' | 'outside-window' | 'not-loaded' | 'unknown';

/** View-owned filtered state and provenance for one exact span ref. */
export type TraceGraphSpanFilterReason = {
  /** Whether the exact span ref is removed from the current rendered graph. */
  isFiltered: boolean;
  /** Bitmask describing which graph filters matched this span. */
  filterMask: TraceSpanFilterMask;
  /** Visibility reason for this span ref in the current materialized graph. */
  state: TraceGraphSpanFilterState;
};

/** Optional loaded-row fields used to explain refs missing from the current graph. */
export type TraceGraphSpanFilterReasonInput = {
  /** Span name checked against active graph text filters. */
  readonly spanName: string;
  /** Optional source text checked against active graph text filters. */
  readonly source?: string | null;
  /** Optional rich lowercase search text for rows outside the current materialized graph. */
  readonly spanSearchText?: string;
  /** Optional case-sensitive external span id checked by omnibox-compatible filters. */
  readonly externalSpanId?: string | null;
  /** Canonical Arrow span table used to read active exact-value filter columns lazily. */
  readonly spanTable?: Readonly<ArrowTraceSpanTable>;
  /** Optional row-aligned Arrow timing projections used by duration filters. */
  readonly spanSidecarTable?: Readonly<ArrowTraceSpanSidecarTable>;
  /** Optional duration columns already bound once for the owning store-backed chunk scan. */
  readonly durationFilterColumns?: Readonly<TraceSpanDurationFilterColumns>;
  /** Backing Arrow row index used with `spanTable` for exact-value filter columns. */
  readonly spanTableRowIndex?: number;
};

/** Store-owned availability for a span ref missing from the current materialized graph. */
export type TraceGraphSpanStoreAvailability = 'outside-window' | 'not-loaded' | 'unknown';

/** Minimal active-graph facade passed to store-backed span search helpers. */
export type TraceGraphSpanSearchContext = {
  /** Returns view-owned filtered state and provenance for one exact span ref. */
  spanFilterReason: (
    spanRef: SpanRef,
    missingSpanInput?: TraceGraphSpanFilterReasonInput,
  ) => TraceGraphSpanFilterReason;
};

/** Inputs for store-backed span search over already loaded rows. */
export type TraceGraphSpanStoreSearchParams = {
  /** Active materialized graph used only for filter/window provenance. */
  readonly traceGraph: TraceGraphSpanSearchContext;
  /** Search predicate applied to normalized row text. */
  readonly matchesSearchText: (searchText: string) => boolean;
  /** Maximum number of matching records to return. */
  readonly limit: number;
  /** Optional set receiving every matching span ref without materializing its search record. */
  readonly matchingSpanRefs?: Set<SpanRef>;
  /** Span fields matched by text and regular-expression queries; defaults to all fields. */
  readonly searchScope?: TraceSpanSearchScope;
};

/** Inputs for store-backed hidden-span navigation resolution. */
export type TraceGraphSpanStoreNavigationParams = {
  /** Active Arrow-backed view used only to resolve visible navigation targets. */
  readonly traceGraph: TraceGraphSpanSearchContext &
    TraceGraphSpanAccessorSource & {
      /** Returns whether the active view hides one span ref. */
      spanIsFiltered: (spanRef: SpanRef) => boolean;
      /** Returns the stable source id for one visible span ref. */
      getSpanId: (spanRef: SpanRef) => TraceSpanId | null;
    };
  /** Exact store-backed span ref whose visible relatives should be resolved. */
  readonly spanRef: SpanRef;
};

/** Optional lookup surface for loaded rows outside the active immutable dataset view. */
export type TraceGraphSpanLookupStore = {
  /** Returns availability for one span ref missing from the active dataset view. */
  getSpanRefAvailability?: (spanRef: SpanRef) => TraceGraphSpanStoreAvailability;
  /** Searches already loaded store rows without triggering chunk loads. */
  searchSpans?: (params: TraceGraphSpanStoreSearchParams) => readonly TraceGraphSpanSearchRecord[];
  /** Resolves lightweight render data for a store-backed span missing from the materialized graph. */
  getSpanDetailSource?: (spanRef: SpanRef) => TraceSpanDetailSource | null;
  /** Resolves visible navigation targets for a store-backed span. */
  getSpanFilterNavigation?: (
    params: TraceGraphSpanStoreNavigationParams,
  ) => TraceGraphSpanFilterNavigation | null;
};

/** Returns whether a mask includes a span-name text, prefix, or regexp filter match. */
export function hasTraceSpanNameFilter(mask: TraceSpanFilterMask): boolean {
  return (mask & TRACE_SPAN_FILTER_MASK_REGEXP) !== 0;
}

/** Returns whether a mask includes a source-column text, prefix, or regexp filter match. */
export function hasTraceSpanSourceFilter(mask: TraceSpanFilterMask): boolean {
  return (mask & TRACE_SPAN_FILTER_MASK_SOURCE) !== 0;
}

/** Returns whether a mask hides spans from default card relation lists. */
export function hasTraceSpanRegexpFilter(mask: TraceSpanFilterMask): boolean {
  return (
    hasTraceSpanNameFilter(mask) || hasTraceSpanSourceFilter(mask) || hasTraceSpanSearchFilter(mask)
  );
}

/** Returns whether a mask excludes a span through query matching or an inclusion miss. */
export function hasTraceSpanSearchFilter(mask: TraceSpanFilterMask): boolean {
  return (mask & TRACE_SPAN_FILTER_MASK_SEARCH) !== 0;
}

/** Returns whether a mask marks spans removed by topology contraction. */
export function hasTraceSpanTopologyFilter(mask: TraceSpanFilterMask): boolean {
  return (mask & TRACE_SPAN_FILTER_MASK_TOPOLOGY) !== 0;
}

/** Returns whether a mask includes an exact string-column filter match. */
export function hasTraceSpanStringColumnFilter(mask: TraceSpanFilterMask): boolean {
  return (mask & TRACE_SPAN_FILTER_MASK_STRING_COLUMN) !== 0;
}

/** Returns whether a mask includes a selected-timing minimum-duration filter match. */
export function hasTraceSpanDurationFilter(mask: TraceSpanFilterMask): boolean {
  return (mask & TRACE_SPAN_FILTER_MASK_DURATION) !== 0;
}

/** Extracts the Arrow type map used by canonical same-process-dependency tables. */
export type ArrowTraceSameProcessDependencyTableTypeMap =
  ArrowTraceSameProcessDependencyTable extends arrow.Table<infer TTypeMap> ? TTypeMap : never;
/** Dependency-id keyed same-process-dependency table lookup. */
export type TraceGraphSameProcessDependencyLookup =
  MappedArrowTable<ArrowTraceSameProcessDependencyTableTypeMap>;

/** Configures the overlapping-parent topology filter used by filtered TraceGraph views. */
export type TraceGraphOverlappingParentSpanFilter = {
  /** Maximum child-span duration eligible for topology filtering. */
  maxChildDurationMs: number;
};

/** Configures the similar-duration linear-chain topology filter for filtered TraceGraph views. */
export type TraceGraphSimilarDurationChainSpanFilter = {
  /** Maximum relative duration delta allowed against the store-backed terminal span. */
  maxRelativeDurationDelta: number;
};

/** Configures minimum-duration filtering for one named span timing projection. */
export type TraceGraphDurationSpanFilter = {
  /** Timing projection whose duration is compared, falling back to the primary projection. */
  readonly timingKey: string;
  /** Minimum inclusive span duration in milliseconds. */
  readonly minDurationMs: number;
};

/** Configures exact-value filtering for one string-valued Arrow span column. */
export type TraceGraphStringColumnSpanFilter = {
  /** Arrow span-table column whose scalar values are checked. */
  readonly columnName: string;
  /** Exact non-empty string values hidden from the graph. */
  readonly excludedValues: readonly string[];
  /** Whether null, missing, non-string, and empty values are hidden. */
  readonly excludeMissingValue: boolean;
  /** Exact non-empty string values retained by allowlist mode, or undefined when inactive. */
  readonly includedValues?: readonly string[];
  /** Whether allowlist mode retains null, missing, non-string, and empty values. */
  readonly includeMissingValue?: boolean;
};

/** Counts filtered spans by the first active filter stage that removed them. */
export type TraceGraphFilteredSpanCountsByFilter = {
  /** Number of spans first removed by text, search, or minimum-duration span filters. */
  readonly spanFilterCount: number;
  /** Number of spans first removed by exact string-column filters. */
  readonly stringColumnSpanFilterCount: number;
  /** Number of spans first removed by the overlapping-parent topology filter. */
  readonly overlappingParentSpanFilterCount: number;
  /** Number of spans first removed by the similar-duration parent-chain topology filter. */
  readonly similarDurationChainSpanFilterCount: number;
};

/** Describes a visible child dependency reachable from a block after filtering. */
export type TraceGraphChildDependency = {
  /** Holds the stitched or direct dependency edge. */
  dependency: TraceDependency;
  /** Points at the visible child block reached by the dependency. */
  childBlock: TraceSpan;
};

/** Controls whether dependency lookups use the visible stitched graph or the raw source graph. */
export type TraceGraphDependencyLookupOptions = {
  /** When true, resolve dependencies from the unfiltered source graph. */
  includeHidden?: boolean;
};

/** Stores one span-ref dependency traversal keyed only by canonical visible refs. */
export type TraceSpanDependencySelection = {
  /** Origin span ref requested by the caller. */
  originSpanRef: SpanRef;
  /** Ordered visible parent span refs reached by walking incoming dependencies. */
  parentSpanRefs: SpanRef[];
  /** Ordered visible child span refs reached by walking outgoing dependencies. */
  childSpanRefs: SpanRef[];
  /** Ordered visible span refs reached by the traversal, including the origin span. */
  spanRefs: SpanRef[];
  /** Visible same-process dependency refs reached while walking incoming dependencies. */
  parentSameProcessDependencyRefs: SameProcessDependencyRef[];
  /** Visible cross-process dependency refs reached while walking incoming dependencies. */
  parentCrossProcessDependencyRefs: CrossProcessDependencyRef[];
  /** Visible same-process dependency refs reached while walking outgoing dependencies. */
  childSameProcessDependencyRefs: SameProcessDependencyRef[];
  /** Visible cross-process dependency refs reached while walking outgoing dependencies. */
  childCrossProcessDependencyRefs: CrossProcessDependencyRef[];
  /** Ordered visible same-process dependency refs reached by the full traversal. */
  visibleSameProcessDependencyRefs: SameProcessDependencyRef[];
  /** Ordered visible cross-process dependency refs reached by the full traversal. */
  visibleCrossProcessDependencyRefs: CrossProcessDependencyRef[];
};

/** Direction of a selected dependency relative to the selected origin span. */
export type TraceSelectedDependencyDirection = 'incoming' | 'outgoing';

/** Carries the minimal selected same-process-dependency fields needed by deck overlay rendering. */
export type TraceGraphSelectedSameProcessDependencySource = {
  /** Stable selected visible same-process dependency ref. */
  dependencyRef: SameProcessDependencyRef;
  /** Owning process ref used to group overlays by rank layer. */
  processRef: ProcessRef;
  /** Direction of this selected dependency relative to the selected origin span. */
  selectedDirection: TraceSelectedDependencyDirection;
  /** Wait duration used for selected-overlay coloring. */
  waitTimeMs: number;
  /** Whether the overlay should render arrowheads in both directions. */
  bidirectional: boolean;
  /** Selection-owned curvature prepared when hidden ordinary arrows have no routing markers. */
  preparedArcHeight?: number;
};

/** Carries the minimal selected cross-process-dependency fields needed by deck overlay rendering. */
export type TraceGraphSelectedCrossProcessDependencySource = {
  /** Stable selected visible cross-process dependency ref. */
  dependencyRef: CrossProcessDependencyRef;
  /** Direction of this selected dependency relative to the selected origin span. */
  selectedDirection: TraceSelectedDependencyDirection;
  /** Wait duration used for selected-overlay coloring. */
  waitTimeMs: number;
  /** Whether the overlay should render arrowheads in both directions. */
  bidirectional: boolean;
};

/** Carries one visible path block plus its exact runtime span ref. */
export type TraceGraphPathBlockSource = {
  /** Stable visible span ref used for runtime geometry and traversal. */
  spanRef: SpanRef;
  /** Stable visible block id kept as compatibility metadata. */
  spanId: TraceSpanId;
  /** Exact visible span source resolved for the current filtered graph. */
  span: TraceSpanDetailSource;
};

/** Carries one visible path same-process dependency plus its canonical runtime ref. */
export type TraceGraphPathSameProcessDependencySource = {
  /** Stable visible same-process dependency ref used for runtime geometry and traversal. */
  dependencyRef: SameProcessDependencyRef;
  /** Exact visible same-process dependency source resolved for the current filtered graph. */
  dependency: TraceSameProcessDependencySource;
  /** Optional engine-prepared path used when curved vertical RPC routing is active. */
  preparedPath?: Float32Array;
  /** Optional engine-prepared arc height paired with the prepared dependency path. */
  arcHeight?: number;
};

/** Carries one visible path cross-process dependency plus its canonical runtime ref. */
export type TraceGraphPathCrossProcessDependencySource = {
  /** Stable visible cross-process dependency ref used for runtime geometry and traversal. */
  dependencyRef: CrossProcessDependencyRef;
  /** Exact visible cross-process dependency source resolved for the current filtered graph. */
  dependency: TraceCrossProcessDependencyRenderSource;
  /** Optional engine-prepared path used when curved vertical RPC routing is active. */
  preparedPath?: Float32Array;
  /** Optional engine-prepared arc height paired with the prepared dependency path. */
  arcHeight?: number;
};

/** Union describing any visible dependency used by a runtime path overlay. */
export type TraceGraphPathDependencySource =
  TraceGraphPathSameProcessDependencySource | TraceGraphPathCrossProcessDependencySource;

/** Describes one recursive descendant row reachable from a block. */
export type TraceGraphDescendantEntry = {
  /** Holds the stitched or direct dependency edge used to reach the descendant. */
  dependency: TraceDependency;
  /** Points at the descendant block reached by the dependency walk. */
  childBlock: TraceSpan;
  /** Stores the one-based tree depth of the descendant row. */
  depth: number;
  /** Points at the immediate parent block that produced this descendant entry. */
  parentSpanId: TraceSpanId;
};

/** Configures recursive descendant traversal from one block. */
export type TraceGraphDescendantOptions = TraceGraphDependencyLookupOptions & {
  /** Caps the number of descendant rows returned. */
  limit?: number;
  /** Restricts the traversal to dependencies carrying at least one of these keywords. */
  keywords?: ReadonlySet<string>;
  /**
   * When false, allow a bounded traversal for caller-specific responsiveness.
   *
   * The default is true, preserving exact truncation metadata.
   */
  computeExactTruncatedCount?: boolean;
  /**
   * Limits descendant nodes visited when computeExactTruncatedCount is false.
   *
   * The default is unbounded and this limit is ignored when exact truncation is enabled.
   */
  maxTraversalNodes?: number;
};

/** Captures one bounded recursive descendant traversal result. */
export type TraceGraphDescendantResult = {
  /** Descendant rows in traversal order, truncated to the requested limit. */
  entries: TraceGraphDescendantEntry[];
  /** Whether additional descendants were omitted after applying the cap. */
  isTruncated: boolean;
  /** Counts how many descendant rows were omitted by the cap. */
  truncatedCount: number;
  /** Indicates whether truncatedCount is an exact count or a bounded estimate. */
  truncationCountIsExact: boolean;
  /** Echoes the applied traversal cap. */
  limit: number;
};

/** Captures generic search metadata for a visible block. */
export type TraceGraphVisibleSpanSearchRecord = {
  /** Identifies the exact visible span included in search results. */
  spanRef: SpanRef;
  /** Identifies the visible block included in search results. */
  spanId: TraceSpanId;
  /** Stores the visible block name shown in search results. */
  blockName: string;
  /** Stores the resolved process name for the block. */
  processName: string;
  /** Stores the resolved thread name for the block. */
  threadName: string;
  /** Carries the primary timing used for duration and timestamp searches. */
  primaryTiming: ReturnType<typeof getPrimaryTiming>;
  /** Flattens block keywords for generic search consumers. */
  keywordsText: string;
  /** Provides normalized block-name search text for graph-owned search consumers. */
  searchText: string;
};

/** Resolves filter provenance and visible navigation affordances for one exact span ref. */
export type TraceGraphSpanFilterNavigation = {
  /** Preserves the exact span's active filter provenance for UI presentation. */
  filterMask: TraceSpanFilterMask;
  /** Optional explicit user-facing reason when the span is hidden outside generic filters. */
  reasonLabel?: string;
  /** First visible descendant reachable through the source parent-child walk, when available. */
  visibleDescendantSpanRef: SpanRef | null;
  /** Nearest visible ancestor used by filtered-view rewiring, when available. */
  visibleAncestorSpanRef: SpanRef | null;
};

/** Captures search metadata for any matched span plus its filter provenance. */
export type TraceGraphSpanSearchRecord = TraceGraphVisibleSpanSearchRecord & {
  /** Preserves the matched span's active filter provenance for search-result rendering. */
  filterMask: TraceSpanFilterMask;
  /** Preserves the full matched span visibility reason for result copy and selection behavior. */
  filterReason: TraceGraphSpanFilterReason;
};

/** Visible lane-count metadata inferred from explicit block lane values. */
export type TraceGraphVisibleLaneLayoutInfo = {
  /** Thread refs to visible lane counts. */
  threadLaneLayoutMapByRef?: ReadonlyMap<ThreadRef, { laneCount: number }>;
  /** Count of visible spans with an explicit non-negative lane. */
  explicitLaneValueCount: number;
  /** Count of visible threads with explicit lane data. */
  threadsWithLaneDataCount: number;
};

/** Ref-native entity sources and grouped entity views for one runtime graph. */
export type TraceGraphEntitySourceCache = {
  /** Process sources by canonical process ref. */
  processSourcesByRef: ReadonlyMap<ProcessRef, TraceProcessSource>;
  /** Thread sources by canonical thread ref. */
  threadSourcesByRef: ReadonlyMap<ThreadRef, TraceThreadSource>;
  /** Thread sources grouped by owning canonical process ref. */
  threadSourcesByProcessRef: ReadonlyMap<ProcessRef, readonly TraceThreadSource[]>;
  /** Graph-global event sources in canonical event order. */
  eventSources?: readonly TraceEventSource[];
  /** Instant sources in canonical order. */
  instantSources?: readonly TraceInstantSource[];
  /** Instant sources grouped by canonical thread ref. */
  instantSourcesByThreadRef?: ReadonlyMap<ThreadRef, readonly TraceInstantSource[]>;
  /** Counter sources in canonical order. */
  counterSources?: readonly TraceCounterSource[];
  /** Counter sources grouped by canonical thread ref. */
  counterSourcesByThreadRef?: ReadonlyMap<ThreadRef, readonly TraceCounterSource[]>;
  /** Counter extents by canonical thread ref. */
  counterExtentByThreadRef?: ReadonlyMap<ThreadRef, { min: number; max: number }>;
};

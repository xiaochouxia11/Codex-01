import * as arrow from 'apache-arrow';

import { getArrowTraceChunkSpanTableRowIndex } from './ingestion/arrow-trace';
import { traceDependencyKeywordFlagsHasParent } from './ingestion/trace-dependency-arrow-fields';
import { getArrowTraceSpanField, getTraceGraphProcessSpanRowIndex } from './trace-graph-accessors';
import {
  bindTraceSpanDurationFilterColumns,
  getTraceSpanDurationFilterMatchMask,
} from './trace-graph/trace-graph-span-duration-filter';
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
import {
  TRACE_SPAN_FILTER_MASK_NONE,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_SEARCH,
  TRACE_SPAN_FILTER_MASK_SOURCE,
  TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
  TRACE_SPAN_FILTER_MASK_TOPOLOGY,
} from './trace-graph/trace-graph-types';
import {
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
  isSpanRef,
} from './trace-graph/trace-id-encoder';
import { haveSameTraceDatasetProcessOwners } from './trace-process-order';
import { buildTraceViewParentDependencyProjection } from './trace-visible-parent-dependency-projection';

import type {
  ArrowTraceSameProcessDependencyTable,
  ArrowTraceSpanTable,
  TraceProcessSpanRefTable,
} from './ingestion/arrow-trace';
import type { TraceChunk } from './trace-chunk';
import type { TraceDataset } from './trace-dataset';
import type { TraceGraphSpanAccessorSource } from './trace-graph-accessors';
import type { TraceGraph } from './trace-graph/trace-graph';
import type { CompiledTraceSpanFilterPlan } from './trace-graph/trace-graph-span-filters';
import type { CompiledTraceSpanSearchFilter } from './trace-graph/trace-graph-span-search-filters';
import type {
  TraceGraphDurationSpanFilter,
  TraceGraphFilteredSpanCountsByFilter,
  TraceGraphOverlappingParentSpanFilter,
  TraceGraphSimilarDurationChainSpanFilter,
  TraceGraphStringColumnSpanFilter,
  TraceSpanFilterMask,
  TraceSpanSearchFilter,
  TraceSpanSearchScope,
} from './trace-graph/trace-graph-types';
import type { SpanRef, TraceProcessId, TraceSpanTiming } from './trace-graph/trace-types';
import type { TraceViewParentDependencyProjection } from './trace-visible-parent-dependency-projection';

/**
 * Immutable row projection for one canonical dataset chunk.
 *
 * Canonical datasets own every row in every selected chunk. Null typed columns mean this view
 * adds no row-level projection for the chunk.
 */
export type TraceViewChunkSnapshot = {
  /** Stable store chunk slot encoded by the chunk's span refs. */
  readonly chunkIndex: number;
  /** Number of canonical Arrow rows owned by the chunk. */
  readonly rowCount: number;
  /** Number of canonical rows hidden by this visibility view. */
  readonly filteredSpanCount: number;
  /**
   * Text/source/topology provenance mask aligned by chunk-local row, or null when no active
   * canonical row in the chunk matched.
   */
  readonly filterMaskByRow: Readonly<Uint8Array> | null;
};

/** Sparse representative metadata for spans contracted by topology filtering. */
export type TraceTopologySpanGroup = {
  /** Visible canonical span representing the contracted topology group. */
  readonly representativeSpanRef: SpanRef;
  /** Visible representative plus contracted members reopenable by topology expansion. */
  readonly representedSpanCount: number;
  /** At most two topology-only contracted spans available for bounded tooltip previews. */
  readonly previewSpanRefs?: readonly SpanRef[];
  /** Whether this group's topology-contracted members are currently expanded. */
  readonly isExpanded: boolean;
};

/** Compact, snapshot-owned members that support one group's local visibility updates. */
export type TraceTopologySpanGroupMembers = {
  /** Stable position of this representative in its snapshot-owned topology group array. */
  readonly groupIndex: number;
  /** Exact packed canonical refs, stored densely without per-member objects or lookup maps. */
  readonly spanRefs: Float64Array;
  /** First topology filter owning each member: one for overlap and two for similar duration. */
  readonly filterStages: Uint8Array;
};

/**
 * Immutable, cache-free visibility projection over one canonical TraceDataset.
 *
 * The view retains the dataset identity and stores only chunk-local typed columns for chunks that
 * actually lose rows. It does not create compatibility span objects, per-span maps, reuse keys, or
 * hidden retained state.
 */
export type TraceViewSnapshot = {
  /** Canonical dataset retained by identity for downstream columnar consumers. */
  readonly dataset: TraceDataset;
  /** Stable process identities hidden without changing canonical Arrow ownership. */
  readonly hiddenProcessIds: readonly string[];
  /** Normalized literal-prefix and explicit-regex filters represented by this view. */
  readonly spanFilters: readonly string[];
  /** Immutable text-filter matchers prepared once for snapshot scans and missing-row provenance. */
  readonly compiledSpanFilterPlan: Readonly<CompiledTraceSpanFilterPlan>;
  /** Normalized omnibox-compatible inclusion queries represented by this view. */
  readonly spanSearchFilters: readonly string[];
  /** Normalized span fields checked by this view's omnibox-compatible inclusion queries. */
  readonly spanSearchScope: TraceSpanSearchScope;
  /** Whether search/prefix allowlisting is active, including an explicit empty allowlist. */
  readonly spanSearchInclusionActive: boolean;
  /** Independently scoped omnibox-compatible inclusion queries represented by this view. */
  readonly scopedSpanSearchFilters: readonly TraceSpanSearchFilter[];
  /** Independently scoped omnibox-compatible queries whose matching spans are hidden. */
  readonly excludedSpanSearchFilters: readonly TraceSpanSearchFilter[];
  /** Normalized literal-prefix and explicit-regex filters whose matching spans are retained. */
  readonly includedSpanFilters: readonly string[];
  /** Immutable prefix/regex inclusion matchers prepared once for scans and missing-row provenance. */
  readonly compiledIncludedSpanFilterPlan: Readonly<CompiledTraceSpanFilterPlan>;
  /** Primary timing statuses retained by this view, or an empty array when all statuses remain. */
  readonly spanStatuses: readonly TraceSpanTiming['status'][];
  /** Normalized exact-value Arrow string-column filters represented by this view. */
  readonly stringColumnFilters: readonly TraceGraphStringColumnSpanFilter[];
  /** Optional caller-owned formatter invoked only for one requested filtered span. */
  readonly spanFilterReasonFormatter?: TraceSpanFilterReasonFormatter;
  /** Normalized selected-timing minimum-duration filter, or null when disabled. */
  readonly durationSpanFilter: TraceGraphDurationSpanFilter | null;
  /** Normalized overlapping-parent topology filter, or null when disabled. */
  readonly overlappingParentSpanFilter: TraceGraphOverlappingParentSpanFilter | null;
  /** Normalized similar-duration-chain topology filter, or null when disabled. */
  readonly similarDurationChainSpanFilter: TraceGraphSimilarDurationChainSpanFilter | null;
  /** Sparse topology contraction groups attached to their visible representatives. */
  readonly topologySpanGroups: readonly TraceTopologySpanGroup[];
  /** Optional compact ownership retained only by callers that enable interactive expansion. */
  readonly topologySpanGroupMembersByRepresentative?: ReadonlyMap<
    SpanRef,
    TraceTopologySpanGroupMembers
  >;
  /** Typed parent dependencies projected across hidden canonical parent-chain spans. */
  readonly parentDependencyProjection: TraceViewParentDependencyProjection | null;
  /** Chunk projections sorted by stable chunk slot for deterministic columnar traversal. */
  readonly chunks: readonly TraceViewChunkSnapshot[];
  /** Number of active canonical rows hidden by this visibility view. */
  readonly filteredSpanCount: number;
  /** Counts hidden rows by the first filter stage that removed them. */
  readonly filteredSpanCountsByFilter: TraceGraphFilteredSpanCountsByFilter;
};

/** Caller-owned formatter for one exact filtered span without retaining per-row descriptions. */
export type TraceSpanFilterReasonFormatter = (params: {
  /** Existing graph providing constant-work access to the selected span's scalar columns. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Exact selected or bounded-search span to explain. */
  readonly spanRef: SpanRef;
  /** Existing compact filter provenance for the requested span. */
  readonly filterMask: TraceSpanFilterMask;
  /** Optional existing explanation that the formatter should preserve. */
  readonly reasonLabel?: string;
}) => string | undefined;

/**
 * Visibility-filter inputs for building one immutable TraceViewSnapshot.
 */
export type TraceViewSnapshotOptions = {
  /** Stable process identities excluded from the visible graph without unloading their spans. */
  readonly hiddenProcessIds?: readonly string[];
  /** Comma/newline/semicolon-separated literal prefixes or explicit /regex/flags filters. */
  readonly spanFilters?: readonly string[];
  /** Omnibox-compatible inclusion queries matched against the configured span-search scope. */
  readonly spanSearchFilters?: readonly string[];
  /** Span fields checked by inclusion queries; defaults to every searchable span field. */
  readonly spanSearchScope?: TraceSpanSearchScope;
  /** Enables search/prefix allowlisting even when its current selection contains no filters. */
  readonly spanSearchInclusionActive?: boolean;
  /** Independently scoped inclusion queries OR-unioned with legacy and prefix inclusions. */
  readonly scopedSpanSearchFilters?: readonly TraceSpanSearchFilter[];
  /** Independently scoped queries that hide matching spans regardless of inclusion matches. */
  readonly excludedSpanSearchFilters?: readonly TraceSpanSearchFilter[];
  /** Literal-prefix or explicit-regex name/source inclusions OR-unioned with search queries. */
  readonly includedSpanFilters?: readonly string[];
  /** Primary timing statuses retained by this view; omitted or empty retains every status. */
  readonly spanStatuses?: readonly TraceSpanTiming['status'][];
  /** Exact-value filters for arbitrary string-valued Arrow span columns. */
  readonly stringColumnFilters?: readonly TraceGraphStringColumnSpanFilter[];
  /** Optional app-owned explanation invoked only when an exact filtered span is requested. */
  readonly spanFilterReasonFormatter?: TraceSpanFilterReasonFormatter;
  /** Removes spans whose selected timing projection is shorter than the minimum duration. */
  readonly durationSpanFilter?: TraceGraphDurationSpanFilter;
  /** Filters short same-process children that overlap their only local parent span. */
  readonly overlappingParentSpanFilter?: TraceGraphOverlappingParentSpanFilter;
  /** Filters same-process linear parent chains whose spans have similar durations. */
  readonly similarDurationChainSpanFilter?: TraceGraphSimilarDurationChainSpanFilter;
  /** Caller-owned representatives whose topology-contracted members remain visible. */
  readonly expandedTopologySpanRefs?: ReadonlySet<SpanRef>;
  /** Retains compact group membership so mounted engines can toggle groups incrementally. */
  readonly retainTopologySpanGroupMembers?: boolean;
};

/** Complete scoped-search replacement applied while preserving every other snapshot filter. */
export type TraceViewSnapshotSearchFilterReplacement = {
  /** Whether scoped inclusion filtering remains active, including an explicit empty allowlist. */
  readonly spanSearchInclusionActive: boolean;
  /** Independently scoped inclusion queries that remain active. */
  readonly scopedSpanSearchFilters: readonly TraceSpanSearchFilter[];
  /** Independently scoped queries whose matching spans remain hidden. */
  readonly excludedSpanSearchFilters: readonly TraceSpanSearchFilter[];
};

/**
 * Build one cache-free visibility projection directly from canonical dataset Arrow columns.
 *
 * Only name and source columns are read. Literal-prefix filters compare borrowed Arrow
 * Utf8 bytes without decoding row strings; explicit regex filters keep the checked string path.
 * Topology filters scan only canonical dependency refs/flags and primary timing columns. Unfiltered
 * chunks retain no per-span arrays and matching chunks receive one combined provenance mask.
 */
export function buildTraceViewSnapshot(
  dataset: TraceDataset,
  options: TraceViewSnapshotOptions = {},
): TraceViewSnapshot {
  const hiddenProcessIds = Array.from(
    new Set((options.hiddenProcessIds ?? []).filter((processId) => processId.length > 0)),
  );
  const spanFilters = normalizeTraceSpanFilters(options.spanFilters);
  const spanSearchFilters = normalizeTraceSpanFilters(options.spanSearchFilters);
  const spanSearchScope = options.spanSearchScope ?? 'all-fields';
  const scopedSpanSearchFilters = normalizeTraceViewScopedSpanSearchFilters(
    options.scopedSpanSearchFilters,
  );
  const excludedSpanSearchFilters = normalizeTraceViewScopedSpanSearchFilters(
    options.excludedSpanSearchFilters,
  );
  const includedSpanFilters = normalizeTraceSpanFilters(options.includedSpanFilters);
  const spanStatuses = normalizeTraceViewSpanStatuses(options.spanStatuses);
  const compiledSpanSearchFilters = buildCompiledTraceSpanSearchFilters(
    [...spanSearchFilters, ...scopedSpanSearchFilters],
    spanSearchScope,
  );
  const compiledExcludedSpanSearchFilters =
    buildCompiledTraceSpanSearchFilters(excludedSpanSearchFilters);
  const stringColumnFilters = normalizeTraceViewStringColumnFilters(options.stringColumnFilters);
  const compiledStringColumnFilters = compileTraceViewStringColumnFilters(stringColumnFilters);
  const durationSpanFilter = normalizeTraceViewDurationSpanFilter(options.durationSpanFilter);
  const overlappingParentSpanFilter = normalizeTraceViewOverlappingParentSpanFilter(
    options.overlappingParentSpanFilter,
  );
  const similarDurationChainSpanFilter = normalizeTraceViewSimilarDurationChainSpanFilter(
    options.similarDurationChainSpanFilter,
  );
  const filterPlan = buildCompiledTraceSpanFilterPlan(spanFilters);
  const includedSpanFilterPlan = buildCompiledTraceSpanFilterPlan(includedSpanFilters);
  const hasTextFilters = hasCompiledTraceSpanFilters(filterPlan);
  const hasIncludedTextFilters = hasCompiledTraceSpanFilters(includedSpanFilterPlan);
  const spanSearchInclusionActive =
    options.spanSearchInclusionActive === true ||
    compiledSpanSearchFilters.length > 0 ||
    hasIncludedTextFilters;
  const literalPrefixBytes =
    hasTextFilters && filterPlan.regexMatchers.length === 0
      ? buildTraceViewLiteralPrefixBytes(filterPlan.literalPrefixes)
      : null;
  const includedLiteralPrefixBytes =
    hasIncludedTextFilters && includedSpanFilterPlan.regexMatchers.length === 0
      ? buildTraceViewLiteralPrefixBytes(includedSpanFilterPlan.literalPrefixes)
      : null;
  const mutableChunks = [...dataset.chunks]
    .sort((left, right) => left.chunkIndex - right.chunkIndex)
    .map((chunk) =>
      createMutableTraceViewChunkSnapshot({
        chunk,
        hasTextFilters,
        hasIncludedTextFilters,
        literalPrefixBytes,
        includedLiteralPrefixBytes,
        includedSpanFilterPlan,
        compiledSpanSearchFilters,
        compiledExcludedSpanSearchFilters,
      }),
    );
  assertUniqueTraceViewChunkIndexes(mutableChunks);
  const mutableChunkByIndex = buildMutableTraceViewChunkIndex(mutableChunks);
  markMutableTraceViewActiveRows(dataset, mutableChunkByIndex);
  const filteredSpanCountsByFilter: {
    -readonly [Key in keyof TraceGraphFilteredSpanCountsByFilter]: number;
  } = {
    spanFilterCount: 0,
    stringColumnSpanFilterCount: 0,
    overlappingParentSpanFilterCount: 0,
    similarDurationChainSpanFilterCount: 0,
  };

  if (hiddenProcessIds.length > 0) {
    const hiddenProcessRefs = new Set(
      hiddenProcessIds.flatMap((processId) => {
        const processRef = dataset.ownerRefSnapshot.processRefById.get(processId as TraceProcessId);
        return processRef == null ? [] : [processRef];
      }),
    );
    for (const mutableChunk of mutableChunks) {
      filteredSpanCountsByFilter.stringColumnSpanFilterCount += scanTraceViewHiddenProcessChunk({
        mutableChunk,
        hiddenProcessRefs,
      });
    }
  }

  if (hasTextFilters) {
    for (const mutableChunk of mutableChunks) {
      filteredSpanCountsByFilter.spanFilterCount +=
        mutableChunk.literalUtf8Columns && literalPrefixBytes
          ? scanTraceViewLiteralUtf8Chunk({
              mutableChunk,
              literalPrefixBytes,
            })
          : scanTraceViewCheckedTextChunk({
              mutableChunk,
              filterPlan,
            });
    }
  }
  if (compiledExcludedSpanSearchFilters.length > 0) {
    for (const mutableChunk of mutableChunks) {
      filteredSpanCountsByFilter.spanFilterCount +=
        scanTraceViewExcludedSearchFilterChunk(mutableChunk);
    }
  }
  if (spanSearchInclusionActive) {
    for (const mutableChunk of mutableChunks) {
      filteredSpanCountsByFilter.spanFilterCount += scanTraceViewSearchFilterChunk(mutableChunk);
    }
  }
  if (spanStatuses.length > 0) {
    for (const mutableChunk of mutableChunks) {
      filteredSpanCountsByFilter.stringColumnSpanFilterCount += scanTraceViewStatusChunk({
        mutableChunk,
        spanStatuses,
      });
    }
  }
  if (durationSpanFilter) {
    for (const mutableChunk of mutableChunks) {
      filteredSpanCountsByFilter.spanFilterCount += scanTraceViewDurationFilterChunk({
        mutableChunk,
        filter: durationSpanFilter,
      });
    }
  }
  if (compiledStringColumnFilters.length > 0) {
    for (const mutableChunk of mutableChunks) {
      filteredSpanCountsByFilter.stringColumnSpanFilterCount += scanTraceViewStringColumnChunk({
        mutableChunk,
        filters: compiledStringColumnFilters,
      });
    }
  }
  const topologySpanGroupMembersByRepresentative = options.retainTopologySpanGroupMembers
    ? new Map<SpanRef, TraceTopologySpanGroupMembers>()
    : undefined;
  const topologySpanGroups =
    overlappingParentSpanFilter || similarDurationChainSpanFilter
      ? applyTraceViewTopologyFilters({
          dataset,
          mutableChunkByIndex,
          overlappingParentSpanFilter,
          similarDurationChainSpanFilter,
          expandedTopologySpanRefs: options.expandedTopologySpanRefs ?? null,
          topologySpanGroupMembersByRepresentative,
          filteredSpanCountsByFilter,
        })
      : [];

  const chunks = mutableChunks.map(finalizeTraceViewChunkSnapshot);
  const filteredSpanCount = chunks.reduce(
    (filteredCount, chunk) => filteredCount + chunk.filteredSpanCount,
    0,
  );
  const parentDependencyProjection =
    filteredSpanCount > 0 ? buildTraceViewParentDependencyProjection({ dataset, chunks }) : null;

  return {
    dataset,
    hiddenProcessIds,
    spanFilters,
    compiledSpanFilterPlan: filterPlan,
    spanSearchFilters,
    spanSearchScope,
    spanSearchInclusionActive,
    scopedSpanSearchFilters,
    excludedSpanSearchFilters,
    includedSpanFilters,
    compiledIncludedSpanFilterPlan: includedSpanFilterPlan,
    spanStatuses,
    stringColumnFilters,
    ...(options.spanFilterReasonFormatter
      ? { spanFilterReasonFormatter: options.spanFilterReasonFormatter }
      : {}),
    durationSpanFilter,
    overlappingParentSpanFilter,
    similarDurationChainSpanFilter,
    topologySpanGroups,
    ...(topologySpanGroupMembersByRepresentative
      ? { topologySpanGroupMembersByRepresentative }
      : {}),
    parentDependencyProjection,
    chunks,
    filteredSpanCount,
    filteredSpanCountsByFilter,
  };
}

/**
 * Rebind one immutable visibility snapshot when a dataset changes only event or process-order metadata.
 *
 * Direct canonical owner identities prove that span masks, parent projections, topology groups,
 * and every projected dependency ref remain valid. Changed span or dependency owners rebuild the
 * snapshot from its normalized filters instead of retaining stale projected endpoints.
 */
export function rebindTraceViewSnapshotDataset(
  snapshot: Readonly<TraceViewSnapshot>,
  dataset: TraceDataset,
): TraceViewSnapshot {
  if (snapshot.dataset === dataset) {
    return snapshot as TraceViewSnapshot;
  }
  if (haveSameTraceDatasetProcessOwners(snapshot.dataset, dataset)) {
    return { ...snapshot, dataset };
  }

  return rebuildTraceViewSnapshot(snapshot, dataset, snapshot.hiddenProcessIds);
}

/** Rebuilds one visibility snapshot with a replacement set of hidden process identities. */
export function replaceTraceViewSnapshotHiddenProcessIds(
  snapshot: Readonly<TraceViewSnapshot>,
  hiddenProcessIds: readonly string[],
): TraceViewSnapshot {
  const normalizedHiddenProcessIds = Array.from(
    new Set(hiddenProcessIds.filter((processId) => processId.length > 0)),
  );
  if (
    normalizedHiddenProcessIds.length === snapshot.hiddenProcessIds.length &&
    normalizedHiddenProcessIds.every(
      (processId, index) => processId === snapshot.hiddenProcessIds[index],
    )
  ) {
    return snapshot as TraceViewSnapshot;
  }

  return rebuildTraceViewSnapshot(snapshot, snapshot.dataset, normalizedHiddenProcessIds);
}

/** Rebuilds one snapshot with replacement scoped search filters and all other filters preserved. */
export function replaceTraceViewSnapshotSearchFilters(
  snapshot: Readonly<TraceViewSnapshot>,
  replacement: Readonly<TraceViewSnapshotSearchFilterReplacement>,
): TraceViewSnapshot {
  const scopedSpanSearchFilters = normalizeTraceViewScopedSpanSearchFilters(
    replacement.scopedSpanSearchFilters,
  );
  const excludedSpanSearchFilters = normalizeTraceViewScopedSpanSearchFilters(
    replacement.excludedSpanSearchFilters,
  );
  if (
    replacement.spanSearchInclusionActive === snapshot.spanSearchInclusionActive &&
    areTraceSpanSearchFiltersEqual(scopedSpanSearchFilters, snapshot.scopedSpanSearchFilters) &&
    areTraceSpanSearchFiltersEqual(excludedSpanSearchFilters, snapshot.excludedSpanSearchFilters)
  ) {
    return snapshot as TraceViewSnapshot;
  }

  return rebuildTraceViewSnapshot(snapshot, snapshot.dataset, snapshot.hiddenProcessIds, {
    spanSearchInclusionActive: replacement.spanSearchInclusionActive,
    scopedSpanSearchFilters,
    excludedSpanSearchFilters,
  });
}

/** Rebuilds normalized snapshot filters against one dataset and hidden-process selection. */
function rebuildTraceViewSnapshot(
  snapshot: Readonly<TraceViewSnapshot>,
  dataset: TraceDataset,
  hiddenProcessIds: readonly string[],
  searchFilterReplacement?: Readonly<TraceViewSnapshotSearchFilterReplacement>,
): TraceViewSnapshot {
  const expandedTopologySpanRefs = new Set(
    snapshot.topologySpanGroups
      .filter((topologySpanGroup) => topologySpanGroup.isExpanded)
      .map((topologySpanGroup) => topologySpanGroup.representativeSpanRef),
  );
  return buildTraceViewSnapshot(dataset, {
    hiddenProcessIds,
    spanFilters: snapshot.spanFilters,
    spanSearchFilters: snapshot.spanSearchFilters,
    spanSearchScope: snapshot.spanSearchScope,
    spanSearchInclusionActive:
      searchFilterReplacement?.spanSearchInclusionActive ?? snapshot.spanSearchInclusionActive,
    scopedSpanSearchFilters:
      searchFilterReplacement?.scopedSpanSearchFilters ?? snapshot.scopedSpanSearchFilters,
    excludedSpanSearchFilters:
      searchFilterReplacement?.excludedSpanSearchFilters ?? snapshot.excludedSpanSearchFilters,
    includedSpanFilters: snapshot.includedSpanFilters,
    spanStatuses: snapshot.spanStatuses,
    stringColumnFilters: snapshot.stringColumnFilters,
    ...(snapshot.spanFilterReasonFormatter
      ? { spanFilterReasonFormatter: snapshot.spanFilterReasonFormatter }
      : {}),
    ...(snapshot.durationSpanFilter ? { durationSpanFilter: snapshot.durationSpanFilter } : {}),
    ...(snapshot.overlappingParentSpanFilter
      ? { overlappingParentSpanFilter: snapshot.overlappingParentSpanFilter }
      : {}),
    ...(snapshot.similarDurationChainSpanFilter
      ? { similarDurationChainSpanFilter: snapshot.similarDurationChainSpanFilter }
      : {}),
    ...(expandedTopologySpanRefs.size > 0 ? { expandedTopologySpanRefs } : {}),
    ...(snapshot.topologySpanGroupMembersByRepresentative
      ? { retainTopologySpanGroupMembers: true }
      : {}),
  });
}

/** Compares normalized scoped filters without allocating serialized reuse keys. */
function areTraceSpanSearchFiltersEqual(
  left: readonly TraceSpanSearchFilter[],
  right: readonly TraceSpanSearchFilter[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (filter, index) =>
        filter.query === right[index]?.query && filter.searchScope === right[index]?.searchScope,
    )
  );
}

/** Toggles one prepared topology group while sharing every untouched visibility chunk and group. */
export function toggleTraceViewSnapshotTopologySpanGroup(
  snapshot: Readonly<TraceViewSnapshot>,
  representativeSpanRef: SpanRef,
): TraceViewSnapshot | null {
  const members = snapshot.topologySpanGroupMembersByRepresentative?.get(representativeSpanRef);
  const groupIndex = members?.groupIndex ?? -1;
  const group = snapshot.topologySpanGroups[groupIndex];
  if (!group || !members) {
    return null;
  }

  const nextChunks = [...snapshot.chunks];
  const changedChunksByIndex = new Map<number, TraceViewChunkSnapshot>();
  const filteredSpanCountsByFilter = { ...snapshot.filteredSpanCountsByFilter };
  const shouldExpand = !group.isExpanded;
  let filteredSpanCountDelta = 0;
  for (let memberIndex = 0; memberIndex < members.spanRefs.length; memberIndex += 1) {
    const memberSpanRef = members.spanRefs[memberIndex] as SpanRef;
    const chunkIndex = getSpanRefChunkIndex(memberSpanRef);
    const originalChunkIndex = findTraceViewChunkSnapshotIndex(snapshot.chunks, chunkIndex);
    const originalChunk = snapshot.chunks[originalChunkIndex];
    if (!originalChunk) {
      continue;
    }
    let nextChunk = changedChunksByIndex.get(chunkIndex);
    if (!nextChunk) {
      nextChunk = {
        ...originalChunk,
        filterMaskByRow: originalChunk.filterMaskByRow
          ? Uint8Array.from(originalChunk.filterMaskByRow)
          : new Uint8Array(originalChunk.rowCount),
      };
      changedChunksByIndex.set(chunkIndex, nextChunk);
      nextChunks[originalChunkIndex] = nextChunk;
    }
    const rowIndex = getSpanRefRowIndex(memberSpanRef);
    const filterMaskByRow = nextChunk.filterMaskByRow as Uint8Array;
    const previousMask = filterMaskByRow[rowIndex] ?? TRACE_SPAN_FILTER_MASK_NONE;
    const nextMask = shouldExpand
      ? previousMask & ~TRACE_SPAN_FILTER_MASK_TOPOLOGY
      : previousMask | TRACE_SPAN_FILTER_MASK_TOPOLOGY;
    if (previousMask === nextMask) {
      continue;
    }
    filterMaskByRow[rowIndex] = nextMask;
    const visibilityDelta = shouldExpand ? -1 : 1;
    nextChunk = {
      ...nextChunk,
      filteredSpanCount: nextChunk.filteredSpanCount + visibilityDelta,
    };
    changedChunksByIndex.set(chunkIndex, nextChunk);
    nextChunks[originalChunkIndex] = nextChunk;
    filteredSpanCountDelta += visibilityDelta;
    const filterCountKey =
      members.filterStages[memberIndex] === 1
        ? 'overlappingParentSpanFilterCount'
        : 'similarDurationChainSpanFilterCount';
    filteredSpanCountsByFilter[filterCountKey] += visibilityDelta;
  }

  for (const [chunkIndex, changedChunk] of changedChunksByIndex) {
    if (changedChunk.filteredSpanCount === 0 && changedChunk.filterMaskByRow) {
      const originalChunkIndex = findTraceViewChunkSnapshotIndex(snapshot.chunks, chunkIndex);
      nextChunks[originalChunkIndex] = { ...changedChunk, filterMaskByRow: null };
    }
  }

  const topologySpanGroups = [...snapshot.topologySpanGroups];
  topologySpanGroups[groupIndex] = { ...group, isExpanded: shouldExpand };
  const filteredSpanCount = snapshot.filteredSpanCount + filteredSpanCountDelta;
  return {
    ...snapshot,
    chunks: nextChunks,
    topologySpanGroups,
    filteredSpanCount,
    filteredSpanCountsByFilter,
    parentDependencyProjection:
      filteredSpanCount > 0
        ? buildTraceViewParentDependencyProjection({
            dataset: snapshot.dataset,
            chunks: nextChunks,
          })
        : null,
  };
}

/** Return whether a view hides any active canonical span rows. */
export function hasTraceViewSnapshotFilters(snapshot: Readonly<TraceViewSnapshot>): boolean {
  return snapshot.filteredSpanCount > 0;
}

/** Return whether a view has active topology-filter settings. */
export function hasTraceViewSnapshotTopologyFilters(
  snapshot: Readonly<TraceViewSnapshot>,
): boolean {
  return (
    snapshot.overlappingParentSpanFilter != null || snapshot.similarDurationChainSpanFilter != null
  );
}

/**
 * Borrow one chunk-local combined filter mask for dense columnar consumers.
 *
 * The returned typed array remains owned by the immutable snapshot. A null result means every
 * active canonical row in the chunk is visible to the snapshot.
 */
export function getTraceViewChunkFilterMask(
  snapshot: Readonly<TraceViewSnapshot>,
  chunkIndex: number,
): Readonly<Uint8Array> | null {
  return findTraceViewChunkSnapshot(snapshot.chunks, chunkIndex)?.filterMaskByRow ?? null;
}

/**
 * Read one combined view-filter provenance mask from a canonical packed span ref.
 *
 * The lookup binary-searches the tiny chunk projection list and reads the packed canonical
 * chunk-local row directly; it does not rediscover the dataset chunk, create a span-ref map, or
 * retain a second visibility index.
 */
export function getTraceViewSpanFilterMask(
  snapshot: Readonly<TraceViewSnapshot>,
  spanRef: SpanRef,
): TraceSpanFilterMask {
  const chunkIndex = getSpanRefChunkIndex(spanRef);
  const chunkSnapshot = findTraceViewChunkSnapshot(snapshot.chunks, chunkIndex);
  if (!chunkSnapshot?.filterMaskByRow) {
    return TRACE_SPAN_FILTER_MASK_NONE;
  }
  const rowIndex = getSpanRefRowIndex(spanRef);
  return rowIndex < 0 || rowIndex >= chunkSnapshot.rowCount
    ? TRACE_SPAN_FILTER_MASK_NONE
    : (chunkSnapshot.filterMaskByRow[rowIndex] ?? TRACE_SPAN_FILTER_MASK_NONE);
}

type ArrowReadableColumn<T> = {
  /** Read one nullable Arrow column value by row index. */
  get(index: number): T | null | undefined;
  /** Public Arrow data pages exposed by Utf8 vectors when direct-buffer reads are available. */
  readonly data?: readonly TraceViewArrowUtf8DataPage[];
};

type CompiledTraceViewStringColumnFilter = {
  /** Normalized filter retained by the immutable snapshot. */
  readonly filter: TraceGraphStringColumnSpanFilter;
  /** Build-local exact-value lookup discarded after snapshot construction. */
  readonly excludedValueSet: ReadonlySet<string>;
  /** Build-local allowlist lookup, or null when inclusion mode is inactive. */
  readonly includedValueSet: ReadonlySet<string> | null;
};

type TraceViewFilterColumns = {
  /** Narrow Arrow name column used by text filters. */
  readonly name: ArrowReadableColumn<string> | null;
  /** Narrow optional Arrow source column used when source filtering is enabled. */
  readonly source: ArrowReadableColumn<string> | null;
};

type TraceViewArrowUtf8DataPage = {
  /** Number of logical rows represented by this public Arrow data page. */
  readonly length: number;
  /** Arrow row offset; direct literal scans accept only offset-zero pages. */
  readonly offset: number;
  /** Number of null rows represented by the page. */
  readonly nullCount: number;
  /** Borrowed Utf8 value offsets. */
  readonly valueOffsets?: unknown;
  /** Borrowed contiguous Utf8 value bytes. */
  readonly values?: unknown;
  /** Borrowed Arrow validity bitmap when the page contains nulls. */
  readonly nullBitmap?: unknown;
  /** Actual Arrow data type used to validate dictionary-backed name pages. */
  readonly type?: arrow.DataType;
  /** Optional Arrow dictionary retaining the canonical UTF-8 value bytes. */
  readonly dictionary?: arrow.Vector<arrow.Utf8>;
};

type TraceViewUtf8Page = {
  /** Inclusive chunk-local row represented by this borrowed Utf8 page. */
  readonly rowStart: number;
  /** Exclusive chunk-local row represented by this borrowed Utf8 page. */
  readonly rowEnd: number;
  /** Borrowed Utf8 value offsets aligned to page-local row zero. */
  readonly valueOffsets: Int32Array | Uint32Array;
  /** Borrowed contiguous Utf8 value bytes. */
  readonly values: Uint8Array;
  /** Borrowed validity bitmap, or null when every page row is valid. */
  readonly nullBitmap: Uint8Array | null;
  /** Optional compact integer indices into the dictionary-owned UTF-8 value offsets. */
  readonly dictionaryIndices?:
    Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array;
};

type TraceViewUtf8Pages = {
  /** Borrowed offset-zero Utf8 pages in chunk-local row order. */
  readonly pages: readonly TraceViewUtf8Page[];
  /** Whether every row in every borrowed page is null. */
  readonly allRowsNull: boolean;
};

type TraceViewLiteralUtf8Columns = {
  /** Borrowed name Utf8 pages used by literal-prefix matching. */
  readonly name: TraceViewUtf8Pages;
  /** Borrowed source Utf8 pages, or null when no source column exists. */
  readonly source: TraceViewUtf8Pages | null;
};

type MutableTraceViewUtf8Cursor = {
  /** Borrowed Utf8 pages traversed by this build-local cursor. */
  readonly pages: readonly TraceViewUtf8Page[];
  /** Current page ordinal advanced monotonically with row scans. */
  pageIndex: number;
  /** Current borrowed page, or null when the cursor exhausted its pages. */
  page: TraceViewUtf8Page | null;
};

type MutableTraceViewChunkSnapshot = {
  /** Canonical dataset chunk retained only while this snapshot is built. */
  readonly chunk: TraceChunk;
  /** Stable store chunk slot encoded by the chunk's span refs. */
  readonly chunkIndex: number;
  /** Number of canonical Arrow rows owned by the chunk. */
  readonly rowCount: number;
  /**
   * Build-local active-row mask for row-selected datasets, or null when every chunk row is active.
   */
  activeRowMaskByRow: Uint8Array | null;
  /** Narrow Arrow columns retained only during the build scan. */
  readonly filterColumns: TraceViewFilterColumns | null;
  /** Build-local borrowed Utf8 columns for literal-prefix scans, or null for checked fallback. */
  readonly literalUtf8Columns: TraceViewLiteralUtf8Columns | null;
  /** Build-local omnibox-compatible row matcher, or null when no custom search filters exist. */
  readonly spanSearchMatcher: ((rowIndex: number) => boolean) | null;
  /** Build-local omnibox-compatible exclusion matcher, or null when no exclusions exist. */
  readonly excludedSpanSearchMatcher: ((rowIndex: number) => boolean) | null;
  /** Build-local name/source prefix-or-regex inclusion matcher, or null when disabled. */
  readonly includedSpanMatcher: ((rowIndex: number) => boolean) | null;
  /** Number of canonical rows hidden by this text-filter view. */
  filteredSpanCount: number;
  /** Text/source provenance mask allocated only after the first matching canonical row. */
  filterMaskByRow: Uint8Array | null;
};

/** Return whether a compiled filter plan has any literal or regexp matcher. */
function hasCompiledTraceSpanFilters(filterPlan: Readonly<CompiledTraceSpanFilterPlan>): boolean {
  return filterPlan.literalPrefixes.length > 0 || filterPlan.regexMatchers.length > 0;
}

/** Normalizes independently scoped queries while preserving each query's own field scope. */
function normalizeTraceViewScopedSpanSearchFilters(
  filters: readonly TraceSpanSearchFilter[] | undefined,
): readonly TraceSpanSearchFilter[] {
  return (filters ?? []).flatMap((filter) =>
    normalizeTraceSpanFilters([filter.query]).map((query) => ({
      query,
      searchScope: filter.searchScope,
    })),
  );
}

/** Create one mutable chunk accumulator without eagerly allocating any per-span typed columns. */
function createMutableTraceViewChunkSnapshot(params: {
  /** Canonical dataset chunk represented by the mutable projection. */
  readonly chunk: TraceChunk;
  /** Whether the current snapshot has any compiled text filters. */
  readonly hasTextFilters: boolean;
  /** Whether the current snapshot includes spans matching name/source prefix or regex filters. */
  readonly hasIncludedTextFilters: boolean;
  /** Direct Utf8 literal prefixes, or null when the checked path is required. */
  readonly literalPrefixBytes: readonly Uint8Array[] | null;
  /** Direct Utf8 inclusion prefixes, or null when the checked inclusion path is required. */
  readonly includedLiteralPrefixBytes: readonly Uint8Array[] | null;
  /** Build-local inclusion prefix/regex plan shared by every chunk in this snapshot. */
  readonly includedSpanFilterPlan: Readonly<CompiledTraceSpanFilterPlan>;
  /** Build-local search predicates shared by every chunk in this snapshot. */
  readonly compiledSpanSearchFilters: readonly CompiledTraceSpanSearchFilter[];
  /** Build-local search exclusion predicates shared by every chunk in this snapshot. */
  readonly compiledExcludedSpanSearchFilters: readonly CompiledTraceSpanSearchFilter[];
}): MutableTraceViewChunkSnapshot {
  const filterColumns =
    params.hasTextFilters || params.hasIncludedTextFilters
      ? readArrowTraceSpanFilterColumns(params.chunk.spanTable)
      : null;
  const literalUtf8Columns =
    filterColumns && (params.literalPrefixBytes || params.includedLiteralPrefixBytes)
      ? buildTraceViewLiteralUtf8Columns({
          columns: filterColumns,
          rowCount: params.chunk.metadata.rowCount,
        })
      : null;
  return {
    chunk: params.chunk,
    chunkIndex: params.chunk.chunkIndex,
    rowCount: params.chunk.metadata.rowCount,
    activeRowMaskByRow: null,
    filterColumns,
    literalUtf8Columns,
    spanSearchMatcher:
      params.compiledSpanSearchFilters.length > 0
        ? buildTraceChunkSpanSearchFilterMatcher(params.chunk, params.compiledSpanSearchFilters)
        : null,
    excludedSpanSearchMatcher:
      params.compiledExcludedSpanSearchFilters.length > 0
        ? buildTraceChunkSpanSearchFilterMatcher(
            params.chunk,
            params.compiledExcludedSpanSearchFilters,
          )
        : null,
    includedSpanMatcher: params.hasIncludedTextFilters
      ? buildTraceViewIncludedSpanMatcher({
          filterColumns,
          literalUtf8Columns,
          includedLiteralPrefixBytes: params.includedLiteralPrefixBytes,
          includedSpanFilterPlan: params.includedSpanFilterPlan,
        })
      : null,
    filteredSpanCount: 0,
    filterMaskByRow: null,
  };
}

/** Hides query-matching spans without materializing Arrow rows or weakening existing exclusions. */
function scanTraceViewExcludedSearchFilterChunk(
  mutableChunk: MutableTraceViewChunkSnapshot,
): number {
  const matchesExcludedSearchFilter = mutableChunk.excludedSpanSearchMatcher;
  if (!matchesExcludedSearchFilter) {
    return 0;
  }

  let filteredSpanCount = 0;
  for (let rowIndex = 0; rowIndex < mutableChunk.rowCount; rowIndex += 1) {
    if (
      !traceViewChunkRowIsActive(mutableChunk, rowIndex) ||
      !matchesExcludedSearchFilter(rowIndex)
    ) {
      continue;
    }
    if (addTraceViewFilteredRow(mutableChunk, rowIndex, TRACE_SPAN_FILTER_MASK_SEARCH)) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/** Retains union-matching rows and hides every row when an active allowlist is empty. */
function scanTraceViewSearchFilterChunk(mutableChunk: MutableTraceViewChunkSnapshot): number {
  const matchesSearchFilter = mutableChunk.spanSearchMatcher;
  const matchesIncludedSpanFilter = mutableChunk.includedSpanMatcher;

  let filteredSpanCount = 0;
  for (let rowIndex = 0; rowIndex < mutableChunk.rowCount; rowIndex += 1) {
    if (
      !traceViewChunkRowIsActive(mutableChunk, rowIndex) ||
      matchesIncludedSpanFilter?.(rowIndex) ||
      matchesSearchFilter?.(rowIndex)
    ) {
      continue;
    }
    if (addTraceViewFilteredRow(mutableChunk, rowIndex, TRACE_SPAN_FILTER_MASK_SEARCH)) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/** Hides canonical rows whose primary timing status is outside the retained status set. */
function scanTraceViewStatusChunk(params: {
  /** Mutable canonical chunk projection receiving lazy status-filter masks. */
  readonly mutableChunk: MutableTraceViewChunkSnapshot;
  /** Primary timing statuses retained by the current view. */
  readonly spanStatuses: readonly TraceSpanTiming['status'][];
}): number {
  const statusCodeColumn = params.mutableChunk.chunk.spanTable.getChild('status_code');
  if (!statusCodeColumn) {
    return 0;
  }
  const allowedStatusCodes = new Set(params.spanStatuses.map(getTraceViewSpanStatusCode));
  let filteredSpanCount = 0;
  for (let rowIndex = 0; rowIndex < params.mutableChunk.rowCount; rowIndex += 1) {
    if (
      !traceViewChunkRowIsActive(params.mutableChunk, rowIndex) ||
      allowedStatusCodes.has(statusCodeColumn.get(rowIndex) as number)
    ) {
      continue;
    }
    if (
      addTraceViewFilteredRow(params.mutableChunk, rowIndex, TRACE_SPAN_FILTER_MASK_STRING_COLUMN)
    ) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/** Hides canonical rows by numeric process owner without materializing span or Arrow row objects. */
function scanTraceViewHiddenProcessChunk(params: {
  /** Mutable chunk receiving process-visibility masks. */
  readonly mutableChunk: MutableTraceViewChunkSnapshot;
  /** Stable encoded process refs explicitly hidden by the current track selection. */
  readonly hiddenProcessRefs: ReadonlySet<number>;
}): number {
  if (params.hiddenProcessRefs.size === 0) {
    return 0;
  }
  const processRefColumn = params.mutableChunk.chunk.spanTable.getChild('process_ref');
  if (!processRefColumn) {
    return 0;
  }

  let filteredSpanCount = 0;
  for (let rowIndex = 0; rowIndex < params.mutableChunk.rowCount; rowIndex += 1) {
    if (!traceViewChunkRowIsActive(params.mutableChunk, rowIndex)) {
      continue;
    }
    const processRef = processRefColumn.get(rowIndex);
    if (
      typeof processRef === 'number' &&
      params.hiddenProcessRefs.has(processRef) &&
      addTraceViewFilteredRow(params.mutableChunk, rowIndex, TRACE_SPAN_FILTER_MASK_STRING_COLUMN)
    ) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/** Returns stable unique supported primary timing statuses in caller order. */
function normalizeTraceViewSpanStatuses(
  spanStatuses: readonly TraceSpanTiming['status'][] | undefined,
): TraceSpanTiming['status'][] {
  return [
    ...new Set(
      (spanStatuses ?? []).filter(
        (status): status is TraceSpanTiming['status'] =>
          status === 'finished' || status === 'not-finished' || status === 'not-started',
      ),
    ),
  ];
}

/** Encodes one primary timing status into the canonical Arrow status-code value. */
function getTraceViewSpanStatusCode(status: TraceSpanTiming['status']): number {
  if (status === 'not-started') {
    return 0;
  }
  if (status === 'not-finished') {
    return 1;
  }
  return 2;
}

/** Scans direct Arrow timing columns and writes duration provenance only for hidden spans. */
function scanTraceViewDurationFilterChunk(params: {
  /** Mutable canonical chunk projection receiving lazy duration-filter masks. */
  readonly mutableChunk: MutableTraceViewChunkSnapshot;
  /** Normalized timing selection and minimum visible span duration. */
  readonly filter: Readonly<TraceGraphDurationSpanFilter>;
}): number {
  const columns = bindTraceSpanDurationFilterColumns({
    spanTable: params.mutableChunk.chunk.spanTable,
    spanSidecarTable: params.mutableChunk.chunk.spanSidecarTable,
    timingKey: params.filter.timingKey,
  });
  let filteredSpanCount = 0;
  for (let rowIndex = 0; rowIndex < params.mutableChunk.rowCount; rowIndex += 1) {
    if (!traceViewChunkRowIsActive(params.mutableChunk, rowIndex)) {
      continue;
    }
    const filterMask = getTraceSpanDurationFilterMatchMask({
      columns,
      rowIndex,
      minDurationMs: params.filter.minDurationMs,
    });
    if (addTraceViewFilteredRow(params.mutableChunk, rowIndex, filterMask)) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/** Reject duplicate canonical chunk slots before scanning dense chunk rows. */
function assertUniqueTraceViewChunkIndexes(
  mutableChunks: readonly MutableTraceViewChunkSnapshot[],
): void {
  const chunkIndexes = new Set<number>();
  for (const mutableChunk of mutableChunks) {
    if (chunkIndexes.has(mutableChunk.chunkIndex)) {
      throw new Error(
        'TraceViewSnapshot received duplicate dataset chunk ' + mutableChunk.chunkIndex + '.',
      );
    }
    chunkIndexes.add(mutableChunk.chunkIndex);
  }
}

/** Normalize one optional overlapping-parent filter into immutable snapshot input. */
function normalizeTraceViewOverlappingParentSpanFilter(
  filter: TraceGraphOverlappingParentSpanFilter | undefined,
): TraceGraphOverlappingParentSpanFilter | null {
  if (!filter || !Number.isFinite(filter.maxChildDurationMs) || filter.maxChildDurationMs < 0) {
    return null;
  }
  return { maxChildDurationMs: filter.maxChildDurationMs };
}

/** Normalizes an optional selected-timing duration filter into immutable snapshot input. */
function normalizeTraceViewDurationSpanFilter(
  filter: TraceGraphDurationSpanFilter | undefined,
): TraceGraphDurationSpanFilter | null {
  if (!filter) {
    return null;
  }
  const timingKey = filter.timingKey.trim();
  if (!timingKey || !Number.isFinite(filter.minDurationMs) || filter.minDurationMs <= 0) {
    return null;
  }
  return { timingKey, minDurationMs: filter.minDurationMs };
}

/** Normalize one optional similar-duration-chain filter into immutable snapshot input. */
function normalizeTraceViewSimilarDurationChainSpanFilter(
  filter: TraceGraphSimilarDurationChainSpanFilter | undefined,
): TraceGraphSimilarDurationChainSpanFilter | null {
  if (
    !filter ||
    !Number.isFinite(filter.maxRelativeDurationDelta) ||
    filter.maxRelativeDurationDelta < 0
  ) {
    return null;
  }
  return { maxRelativeDurationDelta: filter.maxRelativeDurationDelta };
}

/** Normalize exact string-column filters and discard inactive definitions. */
function normalizeTraceViewStringColumnFilters(
  filters: readonly TraceGraphStringColumnSpanFilter[] | undefined,
): readonly TraceGraphStringColumnSpanFilter[] {
  return (filters ?? []).flatMap((filter) => {
    const columnName = filter.columnName.trim();
    const excludedValues = Array.from(
      new Set(filter.excludedValues.filter((value) => value.length > 0)),
    );
    const includedValues =
      filter.includedValues === undefined
        ? undefined
        : Array.from(new Set(filter.includedValues.filter((value) => value.length > 0)));
    return columnName &&
      (filter.excludeMissingValue || excludedValues.length > 0 || includedValues !== undefined)
      ? [
          {
            columnName,
            excludedValues,
            excludeMissingValue: filter.excludeMissingValue,
            ...(includedValues === undefined
              ? {}
              : {
                  includedValues,
                  includeMissingValue: filter.includeMissingValue === true,
                }),
          },
        ]
      : [];
  });
}

/** Compile normalized exact-value filters into build-local membership sets. */
function compileTraceViewStringColumnFilters(
  filters: readonly TraceGraphStringColumnSpanFilter[],
): readonly CompiledTraceViewStringColumnFilter[] {
  return filters.map((filter) => ({
    filter,
    excludedValueSet: new Set(filter.excludedValues),
    includedValueSet: filter.includedValues === undefined ? null : new Set(filter.includedValues),
  }));
}

/** Build one discarded chunk-slot lookup for mask writes during one snapshot build. */
function buildMutableTraceViewChunkIndex(
  mutableChunks: readonly MutableTraceViewChunkSnapshot[],
): ReadonlyMap<number, MutableTraceViewChunkSnapshot> {
  return new Map(mutableChunks.map((mutableChunk) => [mutableChunk.chunkIndex, mutableChunk]));
}

/**
 * Mark active rows for row-selected datasets without retaining another per-span view index.
 *
 * Full datasets leave the build-local mask null so dense text scans keep their straight-line
 * zero-allocation loop. Window datasets allocate only one temporary byte mask per touched chunk.
 */
function markMutableTraceViewActiveRows(
  dataset: TraceDataset,
  mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>,
): void {
  if (!dataset.spanRefs) {
    return;
  }

  for (const mutableChunk of mutableChunkByIndex.values()) {
    mutableChunk.activeRowMaskByRow = new Uint8Array(mutableChunk.rowCount);
  }
  for (const spanRef of dataset.spanRefs) {
    const mutableChunk = mutableChunkByIndex.get(getSpanRefChunkIndex(spanRef));
    if (!mutableChunk) {
      continue;
    }
    const rowIndex = getArrowTraceChunkSpanTableRowIndex(
      mutableChunk.chunk,
      getSpanRefRowIndex(spanRef),
    );
    if (rowIndex == null || rowIndex < 0 || rowIndex >= mutableChunk.rowCount) {
      continue;
    }
    mutableChunk.activeRowMaskByRow![rowIndex] = 1;
  }
}

/** Return whether one canonical chunk row participates in the active dataset view. */
function traceViewChunkRowIsActive(
  mutableChunk: Readonly<MutableTraceViewChunkSnapshot>,
  rowIndex: number,
): boolean {
  return mutableChunk.activeRowMaskByRow == null || mutableChunk.activeRowMaskByRow[rowIndex] === 1;
}

/**
 * Narrow dataset-backed source used while deriving topology visibility masks.
 *
 * The topology pass needs only canonical chunks, process-local span refs, dependency refs/flags,
 * and primary timing columns. It deliberately does not materialize span ids or broad row objects.
 */
type TraceViewTopologySource = TraceGraphSpanAccessorSource & {
  /** Process-local same-process dependency tables scanned for parent edges. */
  readonly sameProcessDependencyTableMap: Readonly<
    Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>
  >;
};

/** Compact parent-edge topology columns aligned to one process-local span-ref table. */
type TraceViewProcessTopologyColumns = {
  /** Saturating count of parent dependencies ending at each process-local span row. */
  readonly parentCountByRow: Uint8Array;
  /** Saturating count of parent dependencies starting at each process-local span row. */
  readonly childCountByRow: Uint8Array;
  /** Unique parent span ref for each child row, or NaN when no parent edge was seen. */
  readonly uniqueParentRefByRow: Float64Array;
};

/** First-stage counter names owned by the two existing topology filter passes. */
type TraceViewTopologyFilterCountKey =
  'overlappingParentSpanFilterCount' | 'similarDurationChainSpanFilterCount';

/** Build-local ownership and first-stage provenance for one contracted span. */
type TraceViewTopologyContraction = {
  /** Immediate owner of the span under the topology rule that contracted it. */
  readonly ownerSpanRef: SpanRef;
  /** First topology stage that hid the span, or null when another filter already hid it. */
  readonly firstHiddenFilterCountKey: TraceViewTopologyFilterCountKey | null;
};

/** Build the narrow accessor source required by topology filtering from one canonical dataset. */
function buildTraceViewTopologySource(dataset: TraceDataset): TraceViewTopologySource {
  return {
    chunks: dataset.chunks,
    ...(dataset.spanRefs ? { spanRefs: dataset.spanRefs } : {}),
    processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
    processes: dataset.processes,
    processSpanTableMap: dataset.processSpanTableMap,
    ...(dataset.spanSidecarTableMap ? { spanSidecarTableMap: dataset.spanSidecarTableMap } : {}),
    ...(dataset.crossProcessEndpointsBySpanRef
      ? { crossProcessEndpointsBySpanRef: dataset.crossProcessEndpointsBySpanRef }
      : {}),
    sameProcessDependencyTableMap: dataset.sameProcessDependencyTableMap,
  };
}

/**
 * Apply topology stages after text filtering while retaining only chunk-local output masks.
 *
 * The typed parent columns and any cycle-guard sets are build-local and discarded before the
 * immutable snapshot is returned.
 */
function applyTraceViewTopologyFilters(params: {
  /** Canonical dataset whose dependency/timing columns define topology. */
  readonly dataset: TraceDataset;
  /** Discarded chunk-slot lookup used to OR mask bits by packed span ref. */
  readonly mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>;
  /** Normalized overlapping-parent filter, or null when disabled. */
  readonly overlappingParentSpanFilter: TraceGraphOverlappingParentSpanFilter | null;
  /** Normalized similar-duration-chain filter, or null when disabled. */
  readonly similarDurationChainSpanFilter: TraceGraphSimilarDurationChainSpanFilter | null;
  /** Caller-owned representatives whose contracted members should remain visible. */
  readonly expandedTopologySpanRefs: ReadonlySet<SpanRef> | null;
  /** Optional interactive ownership populated once while contractions are already available. */
  readonly topologySpanGroupMembersByRepresentative?: Map<SpanRef, TraceTopologySpanGroupMembers>;
  /** Mutable first-stage attribution counters for the snapshot being built. */
  readonly filteredSpanCountsByFilter: {
    -readonly [Key in keyof TraceGraphFilteredSpanCountsByFilter]: number;
  };
}): readonly TraceTopologySpanGroup[] {
  const topologySource = buildTraceViewTopologySource(params.dataset);
  const topologyContractionBySpanRef = new Map<SpanRef, TraceViewTopologyContraction>();
  for (const process of params.dataset.processes) {
    const processId = process.processId as TraceProcessId;
    const processSpanTable = params.dataset.processSpanTableMap[processId];
    const dependencyTable = params.dataset.sameProcessDependencyTableMap[processId];
    if (!processSpanTable || !dependencyTable || processSpanTable.numRows === 0) {
      continue;
    }
    const topologyColumns = buildTraceViewProcessTopologyColumns({
      topologySource,
      processId,
      processSpanTable,
      dependencyTable,
    });
    if (params.overlappingParentSpanFilter) {
      params.filteredSpanCountsByFilter.overlappingParentSpanFilterCount +=
        filterTraceViewOverlappingParentSpansForProcess({
          topologySource,
          processId,
          processSpanTable,
          topologyColumns,
          mutableChunkByIndex: params.mutableChunkByIndex,
          topologyContractionBySpanRef,
          overlappingParentSpanFilter: params.overlappingParentSpanFilter,
        });
    }
    if (params.similarDurationChainSpanFilter) {
      updateTraceViewVisibleTopologyChildCounts({
        topologySource,
        processId,
        processSpanTable,
        topologyColumns,
        mutableChunkByIndex: params.mutableChunkByIndex,
      });
      params.filteredSpanCountsByFilter.similarDurationChainSpanFilterCount +=
        filterTraceViewSimilarDurationSpanChainsForProcess({
          topologySource,
          processId,
          processSpanTable,
          topologyColumns,
          mutableChunkByIndex: params.mutableChunkByIndex,
          topologyContractionBySpanRef,
          similarDurationChainSpanFilter: params.similarDurationChainSpanFilter,
        });
    }
  }
  return buildTraceViewTopologySpanGroups({
    topologyContractionBySpanRef,
    mutableChunkByIndex: params.mutableChunkByIndex,
    expandedTopologySpanRefs: params.expandedTopologySpanRefs,
    topologySpanGroupMembersByRepresentative: params.topologySpanGroupMembersByRepresentative,
    filteredSpanCountsByFilter: params.filteredSpanCountsByFilter,
  });
}

/**
 * Scan canonical parent dependency refs into compact process-local topology columns.
 *
 * Counts saturate at two because topology semantics distinguish only zero, unique, and branching.
 */
function buildTraceViewProcessTopologyColumns(params: {
  /** Narrow dataset-backed source used for process-row binary search. */
  readonly topologySource: TraceViewTopologySource;
  /** Process whose ref table and dependency table are aligned. */
  readonly processId: TraceProcessId;
  /** Process-local active span-ref table. */
  readonly processSpanTable: TraceProcessSpanRefTable;
  /** Canonical same-process dependency table for the process. */
  readonly dependencyTable: ArrowTraceSameProcessDependencyTable;
}): TraceViewProcessTopologyColumns {
  const parentCountByRow = new Uint8Array(params.processSpanTable.numRows);
  const childCountByRow = new Uint8Array(params.processSpanTable.numRows);
  const uniqueParentRefByRow = new Float64Array(params.processSpanTable.numRows);
  uniqueParentRefByRow.fill(Number.NaN);
  const keywordFlagsColumn = params.dependencyTable.getChild('keywordFlags');
  const startSpanRefColumn = params.dependencyTable.getChild('startSpanRef');
  const endSpanRefColumn = params.dependencyTable.getChild('endSpanRef');

  for (
    let dependencyRowIndex = 0;
    dependencyRowIndex < params.dependencyTable.numRows;
    dependencyRowIndex += 1
  ) {
    if (!traceDependencyKeywordFlagsHasParent(keywordFlagsColumn?.get(dependencyRowIndex))) {
      continue;
    }
    const parentSpanRef = normalizeTraceViewSpanRef(startSpanRefColumn?.get(dependencyRowIndex));
    const childSpanRef = normalizeTraceViewSpanRef(endSpanRefColumn?.get(dependencyRowIndex));
    if (parentSpanRef == null || childSpanRef == null) {
      continue;
    }
    const parentProcessRowIndex = getTraceGraphProcessSpanRowIndex(
      params.topologySource,
      params.processId,
      parentSpanRef,
    );
    const childProcessRowIndex = getTraceGraphProcessSpanRowIndex(
      params.topologySource,
      params.processId,
      childSpanRef,
    );
    if (parentProcessRowIndex == null || childProcessRowIndex == null) {
      continue;
    }
    parentCountByRow[childProcessRowIndex] = incrementTraceViewTopologyCount(
      parentCountByRow[childProcessRowIndex] ?? 0,
    );
    childCountByRow[parentProcessRowIndex] = incrementTraceViewTopologyCount(
      childCountByRow[parentProcessRowIndex] ?? 0,
    );
    uniqueParentRefByRow[childProcessRowIndex] = parentSpanRef;
  }

  return { parentCountByRow, childCountByRow, uniqueParentRefByRow };
}

/** Return a saturating topology edge count that preserves only 0, 1, and 2+. */
function incrementTraceViewTopologyCount(count: number): number {
  return count >= 2 ? 2 : count + 1;
}

/** Recompute visible child degrees without changing raw canonical parent counts. */
function updateTraceViewVisibleTopologyChildCounts(params: {
  /** Narrow dataset-backed source used to resolve process-local parent rows. */
  readonly topologySource: TraceViewTopologySource;
  /** Process whose currently visible parent-child edges are counted. */
  readonly processId: TraceProcessId;
  /** Process-local active span-ref table. */
  readonly processSpanTable: TraceProcessSpanRefTable;
  /** Existing raw parent columns whose child-degree column is reused in place. */
  readonly topologyColumns: TraceViewProcessTopologyColumns;
  /** Build-local chunk masks reflecting all earlier visibility filter stages. */
  readonly mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>;
}): void {
  params.topologyColumns.childCountByRow.fill(0);
  for (
    let childProcessRowIndex = 0;
    childProcessRowIndex < params.processSpanTable.numRows;
    childProcessRowIndex += 1
  ) {
    if (params.topologyColumns.parentCountByRow[childProcessRowIndex] !== 1) {
      continue;
    }
    const childSpanRef = getTraceViewProcessSpanRefAtRow(
      params.processSpanTable,
      childProcessRowIndex,
    );
    const parentSpanRef = normalizeTraceViewSpanRef(
      params.topologyColumns.uniqueParentRefByRow[childProcessRowIndex],
    );
    if (
      childSpanRef == null ||
      parentSpanRef == null ||
      getMutableTraceViewSpanFilterMask(params.mutableChunkByIndex, childSpanRef) !==
        TRACE_SPAN_FILTER_MASK_NONE ||
      getMutableTraceViewSpanFilterMask(params.mutableChunkByIndex, parentSpanRef) !==
        TRACE_SPAN_FILTER_MASK_NONE
    ) {
      continue;
    }
    const parentProcessRowIndex = getTraceGraphProcessSpanRowIndex(
      params.topologySource,
      params.processId,
      parentSpanRef,
    );
    if (parentProcessRowIndex != null) {
      params.topologyColumns.childCountByRow[parentProcessRowIndex] =
        incrementTraceViewTopologyCount(
          params.topologyColumns.childCountByRow[parentProcessRowIndex] ?? 0,
        );
    }
  }
}

/** Filter short children that overlap their only local parent, preserving first-stage counts. */
function filterTraceViewOverlappingParentSpansForProcess(params: {
  /** Narrow dataset-backed timing source. */
  readonly topologySource: TraceViewTopologySource;
  /** Process whose process-local rows are scanned. */
  readonly processId: TraceProcessId;
  /** Process-local active span-ref table. */
  readonly processSpanTable: TraceProcessSpanRefTable;
  /** Build-local parent-edge columns aligned to the process table. */
  readonly topologyColumns: TraceViewProcessTopologyColumns;
  /** Discarded chunk-slot lookup receiving topology mask bits. */
  readonly mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>;
  /** Build-local sparse topology contraction ownership indexed by hidden span ref. */
  readonly topologyContractionBySpanRef: Map<SpanRef, TraceViewTopologyContraction>;
  /** Maximum eligible child duration. */
  readonly overlappingParentSpanFilter: TraceGraphOverlappingParentSpanFilter;
}): number {
  let filteredSpanCount = 0;
  for (
    let childProcessRowIndex = 0;
    childProcessRowIndex < params.processSpanTable.numRows;
    childProcessRowIndex += 1
  ) {
    if (params.topologyColumns.parentCountByRow[childProcessRowIndex] !== 1) {
      continue;
    }
    const childSpanRef = getTraceViewProcessSpanRefAtRow(
      params.processSpanTable,
      childProcessRowIndex,
    );
    const parentSpanRef = normalizeTraceViewSpanRef(
      params.topologyColumns.uniqueParentRefByRow[childProcessRowIndex],
    );
    if (childSpanRef == null || parentSpanRef == null) {
      continue;
    }
    if (
      !shouldFilterTraceViewOverlappingParentSpan({
        topologySource: params.topologySource,
        childSpanRef,
        parentSpanRef,
        overlappingParentSpanFilter: params.overlappingParentSpanFilter,
      })
    ) {
      continue;
    }
    if (
      recordTraceViewTopologyContraction({
        mutableChunkByIndex: params.mutableChunkByIndex,
        topologyContractionBySpanRef: params.topologyContractionBySpanRef,
        contractedSpanRef: childSpanRef,
        ownerSpanRef: parentSpanRef,
        filterCountKey: 'overlappingParentSpanFilterCount',
      })
    ) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/**
 * Filter non-terminal predecessors in similar-duration non-branching parent chains.
 *
 * Walks start only from actual terminal spans, so cyclic parent components retain their visible
 * representatives. Every predecessor is compared with the terminal duration, preventing
 * adjacent-pair drift from hiding spans outside the configured terminal-relative tolerance.
 * Non-branching chains remain disjoint, keeping partial snapshot rebuilds linear in the number
 * of process spans and parent dependencies.
 */
function filterTraceViewSimilarDurationSpanChainsForProcess(params: {
  /** Narrow dataset-backed timing source. */
  readonly topologySource: TraceViewTopologySource;
  /** Process whose process-local rows are scanned. */
  readonly processId: TraceProcessId;
  /** Process-local active span-ref table. */
  readonly processSpanTable: TraceProcessSpanRefTable;
  /** Build-local parent-edge columns aligned to the process table. */
  readonly topologyColumns: TraceViewProcessTopologyColumns;
  /** Discarded chunk-slot lookup receiving topology mask bits. */
  readonly mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>;
  /** Build-local sparse topology contraction ownership indexed by hidden span ref. */
  readonly topologyContractionBySpanRef: Map<SpanRef, TraceViewTopologyContraction>;
  /** Maximum relative duration delta for collapsible predecessors. */
  readonly similarDurationChainSpanFilter: TraceGraphSimilarDurationChainSpanFilter;
}): number {
  const initiallyVisibleCandidateByRow = new Uint8Array(params.processSpanTable.numRows);
  for (
    let candidateProcessRowIndex = 0;
    candidateProcessRowIndex < params.processSpanTable.numRows;
    candidateProcessRowIndex += 1
  ) {
    const candidateSpanRef = getTraceViewProcessSpanRefAtRow(
      params.processSpanTable,
      candidateProcessRowIndex,
    );
    if (
      candidateSpanRef != null &&
      getMutableTraceViewSpanFilterMask(params.mutableChunkByIndex, candidateSpanRef) ===
        TRACE_SPAN_FILTER_MASK_NONE
    ) {
      initiallyVisibleCandidateByRow[candidateProcessRowIndex] = 1;
    }
  }

  const visitedChainRow = new Uint8Array(params.processSpanTable.numRows);
  let filteredSpanCount = 0;
  for (
    let terminalProcessRowIndex = 0;
    terminalProcessRowIndex < params.processSpanTable.numRows;
    terminalProcessRowIndex += 1
  ) {
    const terminalSpanRef = getTraceViewProcessSpanRefAtRow(
      params.processSpanTable,
      terminalProcessRowIndex,
    );
    if (
      terminalSpanRef == null ||
      initiallyVisibleCandidateByRow[terminalProcessRowIndex] !== 1 ||
      params.topologyColumns.childCountByRow[terminalProcessRowIndex] !== 0 ||
      visitedChainRow[terminalProcessRowIndex] === 1
    ) {
      continue;
    }
    const terminalDurationMs = getFiniteTraceViewSpanDurationMs(
      params.topologySource,
      terminalSpanRef,
    );
    if (terminalDurationMs == null) {
      continue;
    }

    let candidateProcessRowIndex = terminalProcessRowIndex;
    visitedChainRow[candidateProcessRowIndex] = 1;
    while (params.topologyColumns.parentCountByRow[candidateProcessRowIndex] === 1) {
      const parentSpanRef = normalizeTraceViewSpanRef(
        params.topologyColumns.uniqueParentRefByRow[candidateProcessRowIndex],
      );
      if (parentSpanRef == null) {
        break;
      }
      const parentProcessRowIndex = getTraceGraphProcessSpanRowIndex(
        params.topologySource,
        params.processId,
        parentSpanRef,
      );
      if (
        parentProcessRowIndex == null ||
        initiallyVisibleCandidateByRow[parentProcessRowIndex] !== 1 ||
        params.topologyColumns.childCountByRow[parentProcessRowIndex] !== 1 ||
        visitedChainRow[parentProcessRowIndex] === 1
      ) {
        break;
      }
      const parentDurationMs = getFiniteTraceViewSpanDurationMs(
        params.topologySource,
        parentSpanRef,
      );
      if (
        parentDurationMs == null ||
        !areTraceViewSpanDurationsSimilar({
          leftDurationMs: parentDurationMs,
          rightDurationMs: terminalDurationMs,
          maxRelativeDurationDelta: params.similarDurationChainSpanFilter.maxRelativeDurationDelta,
        })
      ) {
        break;
      }
      if (
        recordTraceViewTopologyContraction({
          mutableChunkByIndex: params.mutableChunkByIndex,
          topologyContractionBySpanRef: params.topologyContractionBySpanRef,
          contractedSpanRef: parentSpanRef,
          ownerSpanRef: terminalSpanRef,
          filterCountKey: 'similarDurationChainSpanFilterCount',
        })
      ) {
        filteredSpanCount += 1;
      }
      visitedChainRow[parentProcessRowIndex] = 1;
      candidateProcessRowIndex = parentProcessRowIndex;
    }
  }
  return filteredSpanCount;
}

/** Record sparse contraction ownership while preserving existing first-stage filter attribution. */
function recordTraceViewTopologyContraction(params: {
  /** Discarded chunk-slot lookup receiving the topology provenance mask. */
  readonly mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>;
  /** Build-local ownership indexed only by spans contracted by topology filtering. */
  readonly topologyContractionBySpanRef: Map<SpanRef, TraceViewTopologyContraction>;
  /** Canonical span hidden by the current topology rule. */
  readonly contractedSpanRef: SpanRef;
  /** Canonical span representing the contracted span before transitive resolution. */
  readonly ownerSpanRef: SpanRef;
  /** Counter belonging to the topology stage performing this contraction. */
  readonly filterCountKey: TraceViewTopologyFilterCountKey;
}): boolean {
  const newlyFiltered = addTraceViewFilteredSpanRef(
    params.mutableChunkByIndex,
    params.contractedSpanRef,
    TRACE_SPAN_FILTER_MASK_TOPOLOGY,
  );
  if (
    !newlyFiltered &&
    (getMutableTraceViewSpanFilterMask(params.mutableChunkByIndex, params.contractedSpanRef) &
      TRACE_SPAN_FILTER_MASK_TOPOLOGY) ===
      0
  ) {
    return false;
  }
  if (!params.topologyContractionBySpanRef.has(params.contractedSpanRef)) {
    params.topologyContractionBySpanRef.set(params.contractedSpanRef, {
      ownerSpanRef: params.ownerSpanRef,
      firstHiddenFilterCountKey: newlyFiltered ? params.filterCountKey : null,
    });
  }
  return newlyFiltered;
}

/** Resolve reopenable contraction groups and reopen only caller-expanded representatives. */
function buildTraceViewTopologySpanGroups(params: {
  /** Build-local ownership indexed only by spans contracted by topology filtering. */
  readonly topologyContractionBySpanRef: ReadonlyMap<SpanRef, TraceViewTopologyContraction>;
  /** Discarded chunk-slot lookup used to inspect and clear topology provenance masks. */
  readonly mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>;
  /** Caller-owned representatives whose contracted members should remain visible. */
  readonly expandedTopologySpanRefs: ReadonlySet<SpanRef> | null;
  /** Optional compact member ownership retained only for interactive snapshot consumers. */
  readonly topologySpanGroupMembersByRepresentative?: Map<SpanRef, TraceTopologySpanGroupMembers>;
  /** Mutable first-stage attribution counters for the snapshot being built. */
  readonly filteredSpanCountsByFilter: {
    -readonly [Key in keyof TraceGraphFilteredSpanCountsByFilter]: number;
  };
}): readonly TraceTopologySpanGroup[] {
  const resolvedRepresentativeBySpanRef = new Map<SpanRef, SpanRef | null>();
  const representedSpanCountByRepresentative = new Map<SpanRef, number>();
  const previewSpanRefsByRepresentative = new Map<SpanRef, SpanRef[]>();
  const memberRefsByRepresentative = params.topologySpanGroupMembersByRepresentative
    ? new Map<SpanRef, SpanRef[]>()
    : undefined;
  const memberStagesByRepresentative = params.topologySpanGroupMembersByRepresentative
    ? new Map<SpanRef, number[]>()
    : undefined;

  for (const contractedSpanRef of params.topologyContractionBySpanRef.keys()) {
    const representativeSpanRef = resolveTraceViewTopologyRepresentative({
      contractedSpanRef,
      topologyContractionBySpanRef: params.topologyContractionBySpanRef,
      resolvedRepresentativeBySpanRef,
    });
    if (
      representativeSpanRef == null ||
      !isMutableTraceViewSpanVisible(params.mutableChunkByIndex, representativeSpanRef) ||
      getMutableTraceViewSpanFilterMask(params.mutableChunkByIndex, contractedSpanRef) !==
        TRACE_SPAN_FILTER_MASK_TOPOLOGY
    ) {
      continue;
    }
    representedSpanCountByRepresentative.set(
      representativeSpanRef,
      (representedSpanCountByRepresentative.get(representativeSpanRef) ?? 1) + 1,
    );
    const previewSpanRefs = previewSpanRefsByRepresentative.get(representativeSpanRef);
    if (!previewSpanRefs) {
      previewSpanRefsByRepresentative.set(representativeSpanRef, [contractedSpanRef]);
    } else if (previewSpanRefs.length < 2) {
      previewSpanRefs.push(contractedSpanRef);
    }
    if (memberRefsByRepresentative && memberStagesByRepresentative) {
      const contraction = params.topologyContractionBySpanRef.get(contractedSpanRef);
      const memberRefs = memberRefsByRepresentative.get(representativeSpanRef);
      const memberStages = memberStagesByRepresentative.get(representativeSpanRef);
      const filterStage =
        contraction?.firstHiddenFilterCountKey === 'overlappingParentSpanFilterCount' ? 1 : 2;
      if (memberRefs && memberStages) {
        memberRefs.push(contractedSpanRef);
        memberStages.push(filterStage);
      } else {
        memberRefsByRepresentative.set(representativeSpanRef, [contractedSpanRef]);
        memberStagesByRepresentative.set(representativeSpanRef, [filterStage]);
      }
    }
  }

  if (memberRefsByRepresentative && memberStagesByRepresentative) {
    let groupIndex = 0;
    for (const [representativeSpanRef, memberRefs] of memberRefsByRepresentative) {
      params.topologySpanGroupMembersByRepresentative?.set(representativeSpanRef, {
        groupIndex,
        spanRefs: Float64Array.from(memberRefs),
        filterStages: Uint8Array.from(
          memberStagesByRepresentative.get(representativeSpanRef) ?? [],
        ),
      });
      groupIndex += 1;
    }
  }

  if (params.expandedTopologySpanRefs?.size) {
    for (const [contractedSpanRef, contraction] of params.topologyContractionBySpanRef) {
      const representativeSpanRef = resolvedRepresentativeBySpanRef.get(contractedSpanRef);
      if (
        representativeSpanRef == null ||
        !representedSpanCountByRepresentative.has(representativeSpanRef) ||
        !params.expandedTopologySpanRefs.has(representativeSpanRef)
      ) {
        continue;
      }
      clearExpandedTraceViewTopologyFilter({
        mutableChunkByIndex: params.mutableChunkByIndex,
        contractedSpanRef,
        contraction,
        filteredSpanCountsByFilter: params.filteredSpanCountsByFilter,
      });
    }
  }

  return Array.from(
    representedSpanCountByRepresentative,
    ([representativeSpanRef, representedSpanCount]) => ({
      representativeSpanRef,
      representedSpanCount,
      previewSpanRefs: previewSpanRefsByRepresentative.get(representativeSpanRef) ?? [],
      isExpanded: params.expandedTopologySpanRefs?.has(representativeSpanRef) ?? false,
    }),
  );
}

/** Resolve one ownership chain to a visible-candidate representative without retaining members. */
function resolveTraceViewTopologyRepresentative(params: {
  /** Canonical contracted span whose ownership chain is resolved. */
  readonly contractedSpanRef: SpanRef;
  /** Build-local ownership indexed only by spans contracted by topology filtering. */
  readonly topologyContractionBySpanRef: ReadonlyMap<SpanRef, TraceViewTopologyContraction>;
  /** Build-local path-compression results discarded before snapshot finalization. */
  readonly resolvedRepresentativeBySpanRef: Map<SpanRef, SpanRef | null>;
}): SpanRef | null {
  if (params.resolvedRepresentativeBySpanRef.has(params.contractedSpanRef)) {
    return params.resolvedRepresentativeBySpanRef.get(params.contractedSpanRef) ?? null;
  }

  const ownershipPath: SpanRef[] = [];
  const visitedSpanRefs = new Set<SpanRef>();
  let currentSpanRef = params.contractedSpanRef;
  let representativeSpanRef: SpanRef | null;

  while (true) {
    if (params.resolvedRepresentativeBySpanRef.has(currentSpanRef)) {
      representativeSpanRef = params.resolvedRepresentativeBySpanRef.get(currentSpanRef) ?? null;
      break;
    }
    if (visitedSpanRefs.has(currentSpanRef)) {
      representativeSpanRef = null;
      break;
    }
    const contraction = params.topologyContractionBySpanRef.get(currentSpanRef);
    if (!contraction) {
      representativeSpanRef = currentSpanRef;
      params.resolvedRepresentativeBySpanRef.set(currentSpanRef, currentSpanRef);
      break;
    }
    ownershipPath.push(currentSpanRef);
    visitedSpanRefs.add(currentSpanRef);
    currentSpanRef = contraction.ownerSpanRef;
  }

  for (const contractedSpanRef of ownershipPath) {
    params.resolvedRepresentativeBySpanRef.set(contractedSpanRef, representativeSpanRef);
  }
  return representativeSpanRef;
}

/** Return whether one representative exists, participates in the dataset, and remains visible. */
function isMutableTraceViewSpanVisible(
  mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>,
  spanRef: SpanRef,
): boolean {
  const rowAddress = getMutableTraceViewRowAddress(mutableChunkByIndex, spanRef);
  return (
    rowAddress != null &&
    traceViewChunkRowIsActive(rowAddress.mutableChunk, rowAddress.rowIndex) &&
    (rowAddress.mutableChunk.filterMaskByRow?.[rowAddress.rowIndex] ??
      TRACE_SPAN_FILTER_MASK_NONE) === TRACE_SPAN_FILTER_MASK_NONE
  );
}

/** Clear only one expanded member's topology bit and restore first-stage filtered-span counts. */
function clearExpandedTraceViewTopologyFilter(params: {
  /** Discarded chunk-slot lookup used to clear one canonical row's topology provenance bit. */
  readonly mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>;
  /** Canonical member reopened by its caller-expanded representative. */
  readonly contractedSpanRef: SpanRef;
  /** Build-local first-stage attribution retained while contraction ownership is resolved. */
  readonly contraction: TraceViewTopologyContraction;
  /** Mutable first-stage attribution counters for the snapshot being built. */
  readonly filteredSpanCountsByFilter: {
    -readonly [Key in keyof TraceGraphFilteredSpanCountsByFilter]: number;
  };
}): void {
  const rowAddress = getMutableTraceViewRowAddress(
    params.mutableChunkByIndex,
    params.contractedSpanRef,
  );
  const filterMaskByRow = rowAddress?.mutableChunk.filterMaskByRow;
  if (!rowAddress || !filterMaskByRow) {
    return;
  }
  const previousFilterMask = filterMaskByRow[rowAddress.rowIndex] ?? TRACE_SPAN_FILTER_MASK_NONE;
  if ((previousFilterMask & TRACE_SPAN_FILTER_MASK_TOPOLOGY) === 0) {
    return;
  }
  const nextFilterMask = previousFilterMask & ~TRACE_SPAN_FILTER_MASK_TOPOLOGY;
  filterMaskByRow[rowAddress.rowIndex] = nextFilterMask;
  if (nextFilterMask !== TRACE_SPAN_FILTER_MASK_NONE) {
    return;
  }
  rowAddress.mutableChunk.filteredSpanCount -= 1;
  if (params.contraction.firstHiddenFilterCountKey) {
    params.filteredSpanCountsByFilter[params.contraction.firstHiddenFilterCountKey] -= 1;
  }
}

/** Return whether one short child overlaps its only local parent in primary time. */
function shouldFilterTraceViewOverlappingParentSpan(params: {
  /** Narrow dataset-backed timing source. */
  readonly topologySource: TraceViewTopologySource;
  /** Exact child span ref under evaluation. */
  readonly childSpanRef: SpanRef;
  /** Exact parent span ref under evaluation. */
  readonly parentSpanRef: SpanRef;
  /** Maximum eligible child duration. */
  readonly overlappingParentSpanFilter: TraceGraphOverlappingParentSpanFilter;
}): boolean {
  const childDurationMs = getFiniteTraceViewTimingField(
    params.topologySource,
    params.childSpanRef,
    'durationMs',
  );
  if (
    childDurationMs == null ||
    childDurationMs > params.overlappingParentSpanFilter.maxChildDurationMs
  ) {
    return false;
  }
  const childStartTimeMs = getFiniteTraceViewTimingField(
    params.topologySource,
    params.childSpanRef,
    'startTimeMs',
  );
  const childEndTimeMs = getFiniteTraceViewTimingField(
    params.topologySource,
    params.childSpanRef,
    'endTimeMs',
  );
  const parentStartTimeMs = getFiniteTraceViewTimingField(
    params.topologySource,
    params.parentSpanRef,
    'startTimeMs',
  );
  const parentEndTimeMs = getFiniteTraceViewTimingField(
    params.topologySource,
    params.parentSpanRef,
    'endTimeMs',
  );
  if (
    childStartTimeMs == null ||
    childEndTimeMs == null ||
    parentStartTimeMs == null ||
    parentEndTimeMs == null
  ) {
    return false;
  }
  if (childDurationMs === 0) {
    return childStartTimeMs >= parentStartTimeMs && childStartTimeMs <= parentEndTimeMs;
  }
  return Math.min(childEndTimeMs, parentEndTimeMs) > Math.max(childStartTimeMs, parentStartTimeMs);
}

/** Read one finite primary timing scalar without touching sidecars or display metadata. */
function getFiniteTraceViewTimingField(
  topologySource: Readonly<TraceViewTopologySource>,
  spanRef: SpanRef,
  fieldName: 'durationMs' | 'startTimeMs' | 'endTimeMs',
): number | null {
  const value = getArrowTraceSpanField(topologySource, spanRef, fieldName);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Read one finite non-negative primary duration used by similar-duration filtering. */
function getFiniteTraceViewSpanDurationMs(
  topologySource: Readonly<TraceViewTopologySource>,
  spanRef: SpanRef,
): number | null {
  const durationMs = getFiniteTraceViewTimingField(topologySource, spanRef, 'durationMs');
  return durationMs != null && durationMs >= 0 ? durationMs : null;
}

/** Return whether two durations remain within the configured relative delta. */
function areTraceViewSpanDurationsSimilar(params: {
  /** First duration to compare. */
  readonly leftDurationMs: number;
  /** Second duration to compare. */
  readonly rightDurationMs: number;
  /** Maximum relative delta allowed between the compared durations. */
  readonly maxRelativeDurationDelta: number;
}): boolean {
  if (params.leftDurationMs === 0 || params.rightDurationMs === 0) {
    return params.leftDurationMs === params.rightDurationMs;
  }
  const largestDurationMs = Math.max(params.leftDurationMs, params.rightDurationMs);
  return (
    Math.abs(params.leftDurationMs - params.rightDurationMs) <=
    largestDurationMs * params.maxRelativeDurationDelta
  );
}

/** Read one finite packed span ref from a process-local span-ref table row. */
function getTraceViewProcessSpanRefAtRow(
  processSpanTable: TraceProcessSpanRefTable,
  processRowIndex: number,
): SpanRef | null {
  return normalizeTraceViewSpanRef(processSpanTable.getChild('span_ref')?.get(processRowIndex));
}

/** Normalize one Arrow numeric cell into a packed span ref. */
function normalizeTraceViewSpanRef(value: unknown): SpanRef | null {
  return typeof value === 'number' && isSpanRef(value) ? value : null;
}

/** OR a mask into the chunk-local row addressed by one packed span ref. */
function addTraceViewFilteredSpanRef(
  mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>,
  spanRef: SpanRef,
  filterMask: TraceSpanFilterMask,
): boolean {
  const rowAddress = getMutableTraceViewRowAddress(mutableChunkByIndex, spanRef);
  return rowAddress
    ? addTraceViewFilteredRow(rowAddress.mutableChunk, rowAddress.rowIndex, filterMask)
    : false;
}

/** Read the current build-local mask addressed by one packed span ref. */
function getMutableTraceViewSpanFilterMask(
  mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>,
  spanRef: SpanRef,
): TraceSpanFilterMask {
  const rowAddress = getMutableTraceViewRowAddress(mutableChunkByIndex, spanRef);
  return (
    rowAddress?.mutableChunk.filterMaskByRow?.[rowAddress.rowIndex] ?? TRACE_SPAN_FILTER_MASK_NONE
  );
}

/** Resolve one packed span ref into its mutable chunk-local canonical table row. */
function getMutableTraceViewRowAddress(
  mutableChunkByIndex: ReadonlyMap<number, MutableTraceViewChunkSnapshot>,
  spanRef: SpanRef,
): { mutableChunk: MutableTraceViewChunkSnapshot; rowIndex: number } | null {
  const mutableChunk = mutableChunkByIndex.get(getSpanRefChunkIndex(spanRef));
  if (!mutableChunk) {
    return null;
  }
  const rowIndex = getArrowTraceChunkSpanTableRowIndex(
    mutableChunk.chunk,
    getSpanRefRowIndex(spanRef),
  );
  return rowIndex == null || rowIndex < 0 || rowIndex >= mutableChunk.rowCount
    ? null
    : { mutableChunk, rowIndex };
}

/** Read the name and source columns allowed in dataset-native text filtering. */
function readArrowTraceSpanFilterColumns(table: ArrowTraceSpanTable): TraceViewFilterColumns {
  const readableTable = table as unknown as {
    /** Resolve one nullable Arrow child column by canonical field name. */
    getChild<T>(name: string): ArrowReadableColumn<T> | null | undefined;
  };
  return {
    name: readableTable.getChild<string>('name') ?? null,
    source: readableTable.getChild<string>('source') ?? null,
  };
}

/** Encode normalized literal prefixes once for one build-local direct Utf8 scan. */
function buildTraceViewLiteralPrefixBytes(
  literalPrefixes: readonly string[],
): readonly Uint8Array[] {
  const textEncoder = new TextEncoder();
  return literalPrefixes.map((literalPrefix) => textEncoder.encode(literalPrefix));
}

/**
 * Build borrowed Utf8 pages for one literal-only chunk scan.
 *
 * Unsupported or sliced Arrow vectors return null so the caller can preserve checked string
 * semantics without row-local fallback branches inside the direct loop.
 */
function buildTraceViewLiteralUtf8Columns(params: {
  /** Narrow text columns bound once for the current chunk. */
  readonly columns: TraceViewFilterColumns;
  /** Number of canonical chunk-local rows expected from every bound column. */
  readonly rowCount: number;
}): TraceViewLiteralUtf8Columns | null {
  const name = buildTraceViewUtf8Pages(params.columns.name, params.rowCount);
  if (!name) {
    return null;
  }

  if (!params.columns.source) {
    return { name, source: null };
  }
  const source = buildTraceViewUtf8Pages(params.columns.source, params.rowCount);
  return source ? { name, source } : null;
}

/**
 * Build offset-zero borrowed Utf8 pages from one Arrow vector without copying its byte buffers.
 */
function buildTraceViewUtf8Pages(
  column: ArrowReadableColumn<string> | null,
  rowCount: number,
): TraceViewUtf8Pages | null {
  const dataPages = column?.data;
  if (!dataPages || (rowCount > 0 && dataPages.length === 0)) {
    return null;
  }

  const pages: TraceViewUtf8Page[] = [];
  let rowStart = 0;
  let allRowsNull = rowCount > 0;
  for (const dataPage of dataPages) {
    if (
      !Number.isInteger(dataPage.length) ||
      dataPage.length < 0 ||
      dataPage.offset !== 0 ||
      !Number.isInteger(dataPage.nullCount) ||
      dataPage.nullCount < 0 ||
      dataPage.nullCount > dataPage.length
    ) {
      return null;
    }

    const rowEnd = rowStart + dataPage.length;
    if (dataPage.nullCount === dataPage.length) {
      rowStart = rowEnd;
      continue;
    }

    const dictionaryData = getTraceViewUtf8DictionaryData(dataPage);
    const dictionaryIndices = dictionaryData ? getTraceViewDictionaryIndices(dataPage) : undefined;
    const valueOffsets = dictionaryData?.valueOffsets ?? dataPage.valueOffsets;
    const values = dictionaryData?.values ?? dataPage.values;
    const expectedValueCount = dictionaryData?.length ?? dataPage.length;
    if (
      !(valueOffsets instanceof Int32Array || valueOffsets instanceof Uint32Array) ||
      !(values instanceof Uint8Array) ||
      valueOffsets.length < expectedValueCount + 1 ||
      (dictionaryData && (!dictionaryIndices || dictionaryIndices.length < dataPage.length))
    ) {
      return null;
    }

    const nullBitmap =
      dataPage.nullCount === 0
        ? null
        : dataPage.nullBitmap instanceof Uint8Array
          ? dataPage.nullBitmap
          : null;
    if (dataPage.nullCount > 0 && !nullBitmap) {
      return null;
    }

    pages.push({
      rowStart,
      rowEnd,
      valueOffsets,
      values,
      nullBitmap,
      ...(dictionaryIndices ? { dictionaryIndices } : {}),
    });
    rowStart = rowEnd;
    allRowsNull = false;
  }

  return rowStart === rowCount ? { pages, allRowsNull } : null;
}

/** Validates one dictionary-owned UTF-8 page for direct literal-prefix scans. */
function getTraceViewUtf8DictionaryData(
  dataPage: TraceViewArrowUtf8DataPage,
): TraceViewArrowUtf8DataPage | null {
  if (!(dataPage.type instanceof arrow.Dictionary)) {
    return null;
  }
  const dictionary = dataPage.dictionary;
  if (!(dictionary?.type instanceof arrow.Utf8) || dictionary.data.length !== 1) {
    return null;
  }
  const dictionaryData = dictionary.data[0];
  return dictionaryData && dictionaryData.offset === 0 && dictionaryData.nullCount === 0
    ? dictionaryData
    : null;
}

/** Validates one compact dictionary index buffer without decoding its string values. */
function getTraceViewDictionaryIndices(
  dataPage: TraceViewArrowUtf8DataPage,
): TraceViewUtf8Page['dictionaryIndices'] {
  const values = dataPage.values;
  return values instanceof Int8Array ||
    values instanceof Uint8Array ||
    values instanceof Int16Array ||
    values instanceof Uint16Array ||
    values instanceof Int32Array ||
    values instanceof Uint32Array
    ? values
    : undefined;
}

/** Binds one Arrow-backed prefix-or-regex inclusion matcher without retaining per-row data. */
function buildTraceViewIncludedSpanMatcher(params: {
  /** Narrow Arrow name/source columns already bound for this snapshot chunk. */
  readonly filterColumns: TraceViewFilterColumns | null;
  /** Borrowed direct Utf8 pages when both relevant columns support zero-copy matching. */
  readonly literalUtf8Columns: TraceViewLiteralUtf8Columns | null;
  /** Build-local encoded inclusion prefixes, or null for explicit-regex matching. */
  readonly includedLiteralPrefixBytes: readonly Uint8Array[] | null;
  /** Compiled name/source inclusion plan used by checked Arrow string reads. */
  readonly includedSpanFilterPlan: Readonly<CompiledTraceSpanFilterPlan>;
}): (rowIndex: number) => boolean {
  if (params.literalUtf8Columns && params.includedLiteralPrefixBytes) {
    const nameCursor = createMutableTraceViewUtf8Cursor(params.literalUtf8Columns.name);
    const sourceCursor =
      params.literalUtf8Columns.source && !params.literalUtf8Columns.source.allRowsNull
        ? createMutableTraceViewUtf8Cursor(params.literalUtf8Columns.source)
        : null;
    const includedLiteralPrefixBytes = params.includedLiteralPrefixBytes;
    return (rowIndex: number): boolean =>
      traceViewUtf8RowStartsWithAnyPrefix(nameCursor, rowIndex, includedLiteralPrefixBytes) ||
      (sourceCursor != null &&
        traceViewUtf8RowStartsWithAnyPrefix(sourceCursor, rowIndex, includedLiteralPrefixBytes));
  }

  const columns = params.filterColumns;
  return (rowIndex: number): boolean => {
    const name = columns?.name?.get(rowIndex) ?? null;
    const source = columns?.source?.get(rowIndex) ?? null;
    return (
      (typeof name === 'string' &&
        name.length > 0 &&
        getTraceSpanNameFilterMatchMask({
          spanName: name,
          filterPlan: params.includedSpanFilterPlan,
        }) !== TRACE_SPAN_FILTER_MASK_NONE) ||
      getTraceSpanSourceFilterMatchMask({
        source,
        filterPlan: params.includedSpanFilterPlan,
      }) !== TRACE_SPAN_FILTER_MASK_NONE
    );
  };
}

/**
 * Scan one literal-only chunk through borrowed Utf8 pages and write lazy provenance masks.
 */
function scanTraceViewLiteralUtf8Chunk(params: {
  /** Mutable chunk projection receiving lazy filter masks. */
  readonly mutableChunk: MutableTraceViewChunkSnapshot;
  /** Build-local encoded literal prefixes tested without Utf8 decoding. */
  readonly literalPrefixBytes: readonly Uint8Array[];
}): number {
  const literalUtf8Columns = params.mutableChunk.literalUtf8Columns;
  if (!literalUtf8Columns) {
    return 0;
  }

  const nameCursor = createMutableTraceViewUtf8Cursor(literalUtf8Columns.name);
  const sourceCursor =
    literalUtf8Columns.source && !literalUtf8Columns.source.allRowsNull
      ? createMutableTraceViewUtf8Cursor(literalUtf8Columns.source)
      : null;
  let filteredSpanCount = 0;
  for (let rowIndex = 0; rowIndex < params.mutableChunk.rowCount; rowIndex += 1) {
    if (!traceViewChunkRowIsActive(params.mutableChunk, rowIndex)) {
      continue;
    }
    let filterMask = TRACE_SPAN_FILTER_MASK_NONE;
    if (traceViewUtf8RowStartsWithAnyPrefix(nameCursor, rowIndex, params.literalPrefixBytes)) {
      filterMask |= TRACE_SPAN_FILTER_MASK_REGEXP;
    }
    if (
      sourceCursor &&
      traceViewUtf8RowStartsWithAnyPrefix(sourceCursor, rowIndex, params.literalPrefixBytes)
    ) {
      filterMask |= TRACE_SPAN_FILTER_MASK_SOURCE;
    }
    if (filterMask === TRACE_SPAN_FILTER_MASK_NONE) {
      continue;
    }
    if (addTraceViewFilteredRow(params.mutableChunk, rowIndex, filterMask)) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/** Scan one chunk through checked Arrow string reads for explicit regex or unsupported vectors. */
function scanTraceViewCheckedTextChunk(params: {
  /** Mutable chunk projection receiving lazy filter masks. */
  readonly mutableChunk: MutableTraceViewChunkSnapshot;
  /** Compiled matcher plan built once for this snapshot. */
  readonly filterPlan: Readonly<CompiledTraceSpanFilterPlan>;
}): number {
  const columns = params.mutableChunk.filterColumns;
  if (!columns) {
    return 0;
  }

  let filteredSpanCount = 0;
  for (let rowIndex = 0; rowIndex < params.mutableChunk.rowCount; rowIndex += 1) {
    if (!traceViewChunkRowIsActive(params.mutableChunk, rowIndex)) {
      continue;
    }
    const name = columns.name?.get(rowIndex) ?? null;
    const source = columns.source?.get(rowIndex) ?? null;
    const nameFilterMask =
      typeof name === 'string' && name.length > 0
        ? getTraceSpanNameFilterMatchMask({
            spanName: name,
            filterPlan: params.filterPlan,
          })
        : TRACE_SPAN_FILTER_MASK_NONE;
    const sourceFilterMask = getTraceSpanSourceFilterMatchMask({
      source,
      filterPlan: params.filterPlan,
    });
    const filterMask = nameFilterMask | sourceFilterMask;
    if (filterMask === TRACE_SPAN_FILTER_MASK_NONE) {
      continue;
    }
    if (addTraceViewFilteredRow(params.mutableChunk, rowIndex, filterMask)) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/** Scan exact string-column exclusions or allowlists and write lazy provenance masks. */
function scanTraceViewStringColumnChunk(params: {
  /** Mutable chunk projection receiving lazy filter masks. */
  readonly mutableChunk: MutableTraceViewChunkSnapshot;
  /** Build-local exact string-column filters. */
  readonly filters: readonly CompiledTraceViewStringColumnFilter[];
}): number {
  const readableTable = params.mutableChunk.chunk.spanTable as unknown as {
    /** Resolve one nullable Arrow child column by canonical field name. */
    getChild<T>(name: string): ArrowReadableColumn<T> | null | undefined;
  };
  const columnFilters = params.filters.map((compiledFilter) => ({
    ...compiledFilter,
    column: readableTable.getChild<unknown>(compiledFilter.filter.columnName) ?? null,
  }));

  let filteredSpanCount = 0;
  for (let rowIndex = 0; rowIndex < params.mutableChunk.rowCount; rowIndex += 1) {
    if (!traceViewChunkRowIsActive(params.mutableChunk, rowIndex)) {
      continue;
    }
    let matchesFilter = false;
    for (const { column, excludedValueSet, includedValueSet, filter } of columnFilters) {
      const value = column?.get(rowIndex);
      const hasStringValue = typeof value === 'string' && value.length > 0;
      const matchesExclusion = hasStringValue
        ? excludedValueSet.has(value)
        : filter.excludeMissingValue;
      const missesInclusion =
        includedValueSet != null &&
        (hasStringValue ? !includedValueSet.has(value) : filter.includeMissingValue !== true);
      if (matchesExclusion || missesInclusion) {
        matchesFilter = true;
        break;
      }
    }
    if (
      matchesFilter &&
      addTraceViewFilteredRow(params.mutableChunk, rowIndex, TRACE_SPAN_FILTER_MASK_STRING_COLUMN)
    ) {
      filteredSpanCount += 1;
    }
  }
  return filteredSpanCount;
}

/** Create one monotonic build-local cursor over borrowed Utf8 pages. */
function createMutableTraceViewUtf8Cursor(
  utf8Pages: TraceViewUtf8Pages,
): MutableTraceViewUtf8Cursor {
  return {
    pages: utf8Pages.pages,
    pageIndex: 0,
    page: utf8Pages.pages[0] ?? null,
  };
}

/** Return whether one borrowed Utf8 row begins with any encoded literal prefix. */
function traceViewUtf8RowStartsWithAnyPrefix(
  cursor: MutableTraceViewUtf8Cursor,
  rowIndex: number,
  literalPrefixBytes: readonly Uint8Array[],
): boolean {
  let page = cursor.page;
  while (page && rowIndex >= page.rowEnd) {
    cursor.pageIndex += 1;
    page = cursor.pages[cursor.pageIndex] ?? null;
    cursor.page = page;
  }
  if (!page || rowIndex < page.rowStart) {
    return false;
  }

  const pageRowIndex = rowIndex - page.rowStart;
  if (!isTraceViewUtf8PageRowValid(page, pageRowIndex)) {
    return false;
  }
  const valueIndex = page.dictionaryIndices ? page.dictionaryIndices[pageRowIndex] : pageRowIndex;
  if (valueIndex === undefined || valueIndex < 0) {
    return false;
  }
  const start = page.valueOffsets[valueIndex];
  const end = page.valueOffsets[valueIndex + 1];
  if (start === undefined || end === undefined || start < 0 || end < start) {
    return false;
  }

  for (const literalPrefix of literalPrefixBytes) {
    if (traceViewUtf8BytesStartWith(page.values, start, end, literalPrefix)) {
      return true;
    }
  }
  return false;
}

/** Return whether one page-local row is valid according to a borrowed Arrow bitmap. */
function isTraceViewUtf8PageRowValid(page: TraceViewUtf8Page, pageRowIndex: number): boolean {
  if (!page.nullBitmap) {
    return true;
  }
  const byte = page.nullBitmap[pageRowIndex >> 3];
  return byte !== undefined && (byte & (1 << (pageRowIndex & 7))) !== 0;
}

/** Return whether one borrowed Utf8 byte range starts with an encoded prefix. */
function traceViewUtf8BytesStartWith(
  values: Uint8Array,
  start: number,
  end: number,
  literalPrefix: Uint8Array,
): boolean {
  if (end - start < literalPrefix.length || end > values.length) {
    return false;
  }
  for (let byteIndex = 0; byteIndex < literalPrefix.length; byteIndex += 1) {
    if (values[start + byteIndex] !== literalPrefix[byteIndex]) {
      return false;
    }
  }
  return true;
}

/**
 * OR one nonzero filter mask into a lazily allocated chunk-local mask column.
 *
 * @returns Whether this row transitioned from visible to filtered in this stage.
 */
function addTraceViewFilteredRow(
  mutableChunk: MutableTraceViewChunkSnapshot,
  rowIndex: number,
  filterMask: TraceSpanFilterMask,
): boolean {
  if (
    filterMask === TRACE_SPAN_FILTER_MASK_NONE ||
    rowIndex < 0 ||
    rowIndex >= mutableChunk.rowCount ||
    !traceViewChunkRowIsActive(mutableChunk, rowIndex)
  ) {
    return false;
  }
  mutableChunk.filterMaskByRow ??= new Uint8Array(mutableChunk.rowCount);
  const previousFilterMask = mutableChunk.filterMaskByRow[rowIndex] ?? TRACE_SPAN_FILTER_MASK_NONE;
  mutableChunk.filterMaskByRow[rowIndex] = previousFilterMask | filterMask;
  if (previousFilterMask === TRACE_SPAN_FILTER_MASK_NONE) {
    mutableChunk.filteredSpanCount += 1;
    return true;
  }
  return false;
}

/** Drop transient Arrow columns and mutable counters from one finalized chunk projection. */
function finalizeTraceViewChunkSnapshot(
  mutableChunk: MutableTraceViewChunkSnapshot,
): TraceViewChunkSnapshot {
  return {
    chunkIndex: mutableChunk.chunkIndex,
    rowCount: mutableChunk.rowCount,
    filteredSpanCount: mutableChunk.filteredSpanCount,
    filterMaskByRow: mutableChunk.filteredSpanCount > 0 ? mutableChunk.filterMaskByRow : null,
  };
}

/** Find one sorted chunk projection by stable chunk slot without retaining a lookup map. */
function findTraceViewChunkSnapshot(
  chunks: readonly TraceViewChunkSnapshot[],
  chunkIndex: number,
): TraceViewChunkSnapshot | null {
  return chunks[findTraceViewChunkSnapshotIndex(chunks, chunkIndex)] ?? null;
}

/** Finds one sorted chunk position without allocating or scanning unrelated chunk projections. */
function findTraceViewChunkSnapshotIndex(
  chunks: readonly TraceViewChunkSnapshot[],
  chunkIndex: number,
): number {
  let low = 0;
  let high = chunks.length - 1;
  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2);
    const chunk = chunks[middle];
    if (!chunk) {
      return -1;
    }
    if (chunk.chunkIndex === chunkIndex) {
      return middle;
    }
    if (chunk.chunkIndex < chunkIndex) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return -1;
}

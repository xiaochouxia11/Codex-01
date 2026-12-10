import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceDependencyRef } from '../trace-graph/trace-id-encoder';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { TraceRefSource } from '../trace-ref-source';

/** Default maximum matched dependency candidates retained by one prepared deck layer. */
export const DEFAULT_MAX_DEPENDENCY_EDGES_PER_LAYER = 20_000;

/** Hard upper bound accepted for one prepared dependency layer. */
export const MAX_DEPENDENCY_EDGES_PER_LAYER = 100_000;

/** Maximum normalized dependency keyword filters retained by one render policy. */
export const MAX_DEPENDENCY_RENDER_KEYWORDS = 16;

/** Maximum characters retained in one normalized dependency keyword. */
export const MAX_DEPENDENCY_RENDER_KEYWORD_LENGTH = 80;

/** Exact dependency aggregation strategy applied after bounded sampling. */
export type TraceDependencyAggregationMode = 'none' | 'exact';

/** Normalized immutable policy used while preparing one dependency render snapshot. */
export type TraceDependencyRenderPolicy = {
  /** Whether keyword matches are included, excluded, or ignored. */
  readonly dependencyDisplayMode: 'all' | 'include' | 'exclude';
  /** Deduplicated uppercase keyword filters. */
  readonly dependencyKeywords: readonly string[];
  /** Minimum finite wait retained by the renderer, in milliseconds. */
  readonly minDependencyWaitTimeMs: number;
  /** Exact aggregation strategy applied after bounded sampling. */
  readonly dependencyAggregationMode: TraceDependencyAggregationMode;
  /** Maximum matched candidates sampled for one prepared deck layer. */
  readonly maxDependencyEdgesPerLayer: number;
};

/** Bounded degradation evidence for one prepared dependency source or scene. */
export type TraceDependencyRenderStats = {
  /** Visible dependency candidates supplied before render-policy filtering. */
  readonly inputDependencyCount: number;
  /** Candidates retained by keyword and wait filtering. */
  readonly matchedDependencyCount: number;
  /** Matched candidates retained by deterministic bounded sampling. */
  readonly sampledDependencyCount: number;
  /** Sampled candidates represented by another exact aggregate row. */
  readonly aggregatedDependencyCount: number;
  /** Final dependency rows emitted to the deck layer. */
  readonly renderedDependencyCount: number;
  /** Matched candidates omitted by the per-layer sampling bound. */
  readonly omittedDependencyCount: number;
};

/** Prepared dependency refs plus explicit render-policy evidence. */
export type TracePreparedDependencyRenderSource<TRef extends TraceDependencyRef> = {
  /** Original or bounded immutable dependency-ref source. */
  readonly dependencyRefs: TraceRefSource<TRef> & {
    /** Optional sampled-edge multiplicities aligned with materialized refs. */
    readonly aggregateCounts?: Uint32Array;
    /** Optional packed refs owned by a bounded filtered or sampled source. */
    readonly materializedRefs?: Float64Array;
  };
  /** Counts describing filtering, sampling, aggregation, and omission. */
  readonly stats: TraceDependencyRenderStats;
};

/** Scalar graph access required by dependency render-policy preparation. */
export type TraceDependencyRenderGraph = Pick<
  TraceGraph,
  | 'getDependencyBidirectional'
  | 'getDependencyEndSpan'
  | 'getDependencyHasKeyword'
  | 'getDependencyIsParent'
  | 'getDependencyStartSpan'
  | 'getDependencyWaitMode'
  | 'getDependencyWaitTimeMs'
>;

/** Builds one normalized bounded dependency render policy from viewer settings. */
export function buildTraceDependencyRenderPolicy(
  settings: Pick<
    TraceVisSettings,
    | 'dependencyAggregationMode'
    | 'dependencyDisplayMode'
    | 'dependencyKeywords'
    | 'maxDependencyEdgesPerLayer'
    | 'minDependencyWaitTimeMs'
  >,
): TraceDependencyRenderPolicy {
  return Object.freeze({
    dependencyDisplayMode:
      settings.dependencyDisplayMode === 'include' || settings.dependencyDisplayMode === 'exclude'
        ? settings.dependencyDisplayMode
        : 'all',
    dependencyKeywords: normalizeTraceDependencyRenderKeywords(settings.dependencyKeywords),
    minDependencyWaitTimeMs: normalizeNonNegativeFiniteNumber(settings.minDependencyWaitTimeMs, 0),
    dependencyAggregationMode: settings.dependencyAggregationMode === 'exact' ? 'exact' : 'none',
    maxDependencyEdgesPerLayer: normalizeDependencyEdgeLimit(settings.maxDependencyEdgesPerLayer),
  });
}

/** Normalizes and bounds user-facing dependency keyword filters. */
export function normalizeTraceDependencyRenderKeywords(
  keywords: readonly string[] | null | undefined,
): readonly string[] {
  if (!Array.isArray(keywords) || keywords.length === 0) {
    return Object.freeze([]);
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const keyword of keywords) {
    if (typeof keyword !== 'string') {
      continue;
    }
    const value = keyword.trim().toUpperCase().slice(0, MAX_DEPENDENCY_RENDER_KEYWORD_LENGTH);
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    normalized.push(value);
    if (normalized.length >= MAX_DEPENDENCY_RENDER_KEYWORDS) {
      break;
    }
  }
  return Object.freeze(normalized);
}

/**
 * Filters, deterministically samples, and optionally aggregates one visible dependency source.
 *
 * The no-op path returns the exact source identity. Any retained materialization is bounded by
 * `maxDependencyEdgesPerLayer`; exact aggregation runs only over that bounded sample.
 */
export function prepareTraceDependencyRenderSource<TRef extends TraceDependencyRef>(params: {
  /** Visible dependency refs after graph and row visibility rules. */
  readonly dependencyRefs: TraceRefSource<TRef>;
  /** Graph scalar accessors used only during this prepared-state build. */
  readonly graph: TraceDependencyRenderGraph;
  /** Normalized render policy shared by sibling process and cross-process layers. */
  readonly policy: TraceDependencyRenderPolicy;
}): TracePreparedDependencyRenderSource<TRef> {
  const { dependencyRefs, graph, policy } = params;
  const hasKeywordFilter =
    policy.dependencyDisplayMode !== 'all' && policy.dependencyKeywords.length > 0;
  const hasWaitFilter = policy.minDependencyWaitTimeMs > 0;
  if (
    !hasKeywordFilter &&
    !hasWaitFilter &&
    policy.dependencyAggregationMode === 'none' &&
    dependencyRefs.length <= policy.maxDependencyEdgesPerLayer
  ) {
    return {
      dependencyRefs,
      stats: freezeTraceDependencyRenderStats({
        inputDependencyCount: dependencyRefs.length,
        matchedDependencyCount: dependencyRefs.length,
        sampledDependencyCount: dependencyRefs.length,
        aggregatedDependencyCount: 0,
        renderedDependencyCount: dependencyRefs.length,
        omittedDependencyCount: 0,
      }),
    };
  }

  const collected = collectMatchedDependencyRefs({ dependencyRefs, graph, policy });
  const sampledRefs =
    collected.matchedDependencyCount <= policy.maxDependencyEdgesPerLayer
      ? collected.retainedRefs
      : collectEvenlySampledMatchedDependencyRefs({
          dependencyRefs,
          graph,
          policy,
          matchedDependencyCount: collected.matchedDependencyCount,
        });
  const aggregated =
    policy.dependencyAggregationMode === 'exact'
      ? aggregateExactDependencyRefs(sampledRefs, graph)
      : { refs: sampledRefs, aggregateCounts: undefined, aggregatedDependencyCount: 0 };
  const canReuseSource =
    collected.matchedDependencyCount === dependencyRefs.length &&
    sampledRefs.length === dependencyRefs.length &&
    aggregated.aggregatedDependencyCount === 0;
  const preparedSource = canReuseSource
    ? dependencyRefs
    : buildTypedDependencyRefSource(aggregated.refs, aggregated.aggregateCounts);

  return {
    dependencyRefs: preparedSource,
    stats: freezeTraceDependencyRenderStats({
      inputDependencyCount: dependencyRefs.length,
      matchedDependencyCount: collected.matchedDependencyCount,
      sampledDependencyCount: sampledRefs.length,
      aggregatedDependencyCount: aggregated.aggregatedDependencyCount,
      renderedDependencyCount: aggregated.refs.length,
      omittedDependencyCount: collected.matchedDependencyCount - sampledRefs.length,
    }),
  };
}

/** Combines prepared dependency render evidence without inspecting any dependency rows. */
export function combineTraceDependencyRenderStats(
  stats: readonly (TraceDependencyRenderStats | null | undefined)[],
): TraceDependencyRenderStats {
  const combined = {
    inputDependencyCount: 0,
    matchedDependencyCount: 0,
    sampledDependencyCount: 0,
    aggregatedDependencyCount: 0,
    renderedDependencyCount: 0,
    omittedDependencyCount: 0,
  };
  for (const value of stats) {
    if (!value) {
      continue;
    }
    combined.inputDependencyCount += value.inputDependencyCount;
    combined.matchedDependencyCount += value.matchedDependencyCount;
    combined.sampledDependencyCount += value.sampledDependencyCount;
    combined.aggregatedDependencyCount += value.aggregatedDependencyCount;
    combined.renderedDependencyCount += value.renderedDependencyCount;
    combined.omittedDependencyCount += value.omittedDependencyCount;
  }
  return freezeTraceDependencyRenderStats(combined);
}

/** Returns a capped line-width multiplier for one exact aggregate count. */
export function getTraceDependencyAggregateLineWidth(
  aggregateCount: number | null | undefined,
  baseWidth = 1,
): number {
  const safeBaseWidth = Number.isFinite(baseWidth) && baseWidth > 0 ? baseWidth : 1;
  if (!Number.isSafeInteger(aggregateCount) || (aggregateCount ?? 0) <= 1) {
    return safeBaseWidth;
  }
  return safeBaseWidth * (1 + Math.min(3, Math.log2(aggregateCount as number)));
}

type MatchedDependencyRefs<TRef extends TraceDependencyRef> = {
  readonly matchedDependencyCount: number;
  readonly retainedRefs: readonly TRef[];
};

type AggregatedDependencyRefs<TRef extends TraceDependencyRef> = {
  readonly refs: readonly TRef[];
  readonly aggregateCounts?: Uint32Array;
  readonly aggregatedDependencyCount: number;
};

type DependencyAggregateGroup<TRef extends TraceDependencyRef> = {
  ref: TRef;
  count: number;
  representativeWaitTimeMs: number;
};

function collectMatchedDependencyRefs<TRef extends TraceDependencyRef>(params: {
  dependencyRefs: TraceRefSource<TRef>;
  graph: TraceDependencyRenderGraph;
  policy: TraceDependencyRenderPolicy;
}): MatchedDependencyRefs<TRef> {
  const retainedRefs: TRef[] = [];
  let matchedDependencyCount = 0;
  for (const dependencyRef of params.dependencyRefs) {
    if (!dependencyMatchesRenderPolicy(dependencyRef, params.graph, params.policy)) {
      continue;
    }
    if (retainedRefs.length < params.policy.maxDependencyEdgesPerLayer) {
      retainedRefs.push(dependencyRef);
    }
    matchedDependencyCount += 1;
  }
  return { matchedDependencyCount, retainedRefs };
}

function collectEvenlySampledMatchedDependencyRefs<TRef extends TraceDependencyRef>(params: {
  dependencyRefs: TraceRefSource<TRef>;
  graph: TraceDependencyRenderGraph;
  policy: TraceDependencyRenderPolicy;
  matchedDependencyCount: number;
}): readonly TRef[] {
  const sampleCount = params.policy.maxDependencyEdgesPerLayer;
  const sampledRefs: TRef[] = [];
  let matchedIndex = 0;
  let sampleIndex = 0;
  let nextMatchedIndex = getEvenSampleSourceIndex(
    sampleIndex,
    sampleCount,
    params.matchedDependencyCount,
  );
  for (const dependencyRef of params.dependencyRefs) {
    if (!dependencyMatchesRenderPolicy(dependencyRef, params.graph, params.policy)) {
      continue;
    }
    if (matchedIndex === nextMatchedIndex) {
      sampledRefs.push(dependencyRef);
      sampleIndex += 1;
      if (sampleIndex >= sampleCount) {
        break;
      }
      nextMatchedIndex = getEvenSampleSourceIndex(
        sampleIndex,
        sampleCount,
        params.matchedDependencyCount,
      );
    }
    matchedIndex += 1;
  }
  return sampledRefs;
}

function getEvenSampleSourceIndex(
  sampleIndex: number,
  sampleCount: number,
  sourceCount: number,
): number {
  if (sampleCount <= 1) {
    return Math.floor((sourceCount - 1) / 2);
  }
  return Math.round((sampleIndex * (sourceCount - 1)) / (sampleCount - 1));
}

function dependencyMatchesRenderPolicy(
  dependencyRef: TraceDependencyRef,
  graph: TraceDependencyRenderGraph,
  policy: TraceDependencyRenderPolicy,
): boolean {
  if (policy.minDependencyWaitTimeMs > 0) {
    const waitTimeMs = graph.getDependencyWaitTimeMs(dependencyRef);
    if (!Number.isFinite(waitTimeMs) || (waitTimeMs ?? 0) < policy.minDependencyWaitTimeMs) {
      return false;
    }
  }
  if (policy.dependencyDisplayMode === 'all' || policy.dependencyKeywords.length === 0) {
    return true;
  }
  const hasMatch = policy.dependencyKeywords.some((keyword) =>
    keyword === 'PARENT'
      ? graph.getDependencyIsParent(dependencyRef)
      : graph.getDependencyHasKeyword(dependencyRef, keyword),
  );
  return policy.dependencyDisplayMode === 'include' ? hasMatch : !hasMatch;
}

function aggregateExactDependencyRefs<TRef extends TraceDependencyRef>(
  refs: readonly TRef[],
  graph: TraceDependencyRenderGraph,
): AggregatedDependencyRefs<TRef> {
  if (refs.length < 2) {
    return { refs, aggregatedDependencyCount: 0 };
  }
  const groups: DependencyAggregateGroup<TRef>[] = [];
  const groupsByStart = new Map<number, Map<number, Map<number, DependencyAggregateGroup<TRef>>>>();
  for (const ref of refs) {
    const startSpanRef = graph.getDependencyStartSpan(ref);
    const endSpanRef = graph.getDependencyEndSpan(ref);
    if (startSpanRef == null || endSpanRef == null) {
      groups.push({ ref, count: 1, representativeWaitTimeMs: getFiniteWaitTime(graph, ref) });
      continue;
    }
    const semantics = getDependencySemanticCode(graph, ref);
    let groupsByEnd = groupsByStart.get(startSpanRef);
    if (!groupsByEnd) {
      groupsByEnd = new Map();
      groupsByStart.set(startSpanRef, groupsByEnd);
    }
    let groupsBySemantics = groupsByEnd.get(endSpanRef);
    if (!groupsBySemantics) {
      groupsBySemantics = new Map();
      groupsByEnd.set(endSpanRef, groupsBySemantics);
    }
    const existingGroup = groupsBySemantics.get(semantics);
    const waitTimeMs = getFiniteWaitTime(graph, ref);
    if (existingGroup) {
      existingGroup.count += 1;
      if (waitTimeMs > existingGroup.representativeWaitTimeMs) {
        existingGroup.ref = ref;
        existingGroup.representativeWaitTimeMs = waitTimeMs;
      }
      continue;
    }
    const group = { ref, count: 1, representativeWaitTimeMs: waitTimeMs };
    groupsBySemantics.set(semantics, group);
    groups.push(group);
  }
  const aggregatedDependencyCount = refs.length - groups.length;
  if (aggregatedDependencyCount === 0) {
    return { refs, aggregatedDependencyCount: 0 };
  }
  return {
    refs: groups.map((group) => group.ref),
    aggregateCounts: Uint32Array.from(groups, (group) => group.count),
    aggregatedDependencyCount,
  };
}

function getDependencySemanticCode(
  graph: TraceDependencyRenderGraph,
  ref: TraceDependencyRef,
): number {
  const waitMode = graph.getDependencyWaitMode(ref);
  const waitModeCode =
    waitMode === 'end-to-start'
      ? 1
      : waitMode === 'end-to-end'
        ? 2
        : waitMode === 'start-to-start'
          ? 3
          : waitMode === 'child-start-to-child-start'
            ? 4
            : 0;
  return (
    waitModeCode |
    (graph.getDependencyIsParent(ref) ? 1 << 3 : 0) |
    (graph.getDependencyHasKeyword(ref, 'SUBMIT') ? 1 << 4 : 0) |
    (graph.getDependencyBidirectional(ref) === true ? 1 << 5 : 0)
  );
}

function getFiniteWaitTime(graph: TraceDependencyRenderGraph, ref: TraceDependencyRef): number {
  const waitTimeMs = graph.getDependencyWaitTimeMs(ref);
  return Number.isFinite(waitTimeMs) ? (waitTimeMs as number) : 0;
}

function buildTypedDependencyRefSource<TRef extends TraceDependencyRef>(
  refs: readonly TRef[],
  aggregateCounts?: Uint32Array,
): TracePreparedDependencyRenderSource<TRef>['dependencyRefs'] {
  const values = Float64Array.from(refs);
  return Object.freeze({
    length: values.length,
    materializedRefs: values,
    ...(aggregateCounts ? { aggregateCounts } : {}),
    at(index: number): TRef | undefined {
      return Number.isSafeInteger(index) && index >= 0 && index < values.length
        ? (values[index] as TRef)
        : undefined;
    },
    *[Symbol.iterator](): Iterator<TRef> {
      for (const value of values) {
        yield value as TRef;
      }
    },
  });
}

function normalizeDependencyEdgeLimit(value: number | null | undefined): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_MAX_DEPENDENCY_EDGES_PER_LAYER;
  }
  return Math.max(1, Math.min(MAX_DEPENDENCY_EDGES_PER_LAYER, Math.round(value as number)));
}

function normalizeNonNegativeFiniteNumber(
  value: number | null | undefined,
  fallback: number,
): number {
  return Number.isFinite(value) ? Math.max(0, value as number) : fallback;
}

function freezeTraceDependencyRenderStats(
  stats: TraceDependencyRenderStats,
): TraceDependencyRenderStats {
  return Object.freeze(stats);
}

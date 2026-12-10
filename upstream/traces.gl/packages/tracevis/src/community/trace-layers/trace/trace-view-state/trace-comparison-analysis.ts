import { iterateTraceGraphSpanRefs } from '../trace-graph-accessors';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { SpanRef } from '../trace-graph/trace-types';

/** Stable schema version for public trace-comparison analysis results. */
export const TRACE_COMPARISON_ANALYSIS_VERSION = 1;
/** Default number of peer spans inspected by one explicit match request. */
export const DEFAULT_TRACE_COMPARISON_MATCH_SCAN_LIMIT = 1_000_000;
/** Hard maximum number of peer spans inspected by one explicit match request. */
export const MAX_TRACE_COMPARISON_MATCH_SCAN_LIMIT = 5_000_000;
/** Default number of adapter-defined aggregate groups retained in one analysis. */
export const DEFAULT_TRACE_COMPARISON_AGGREGATE_GROUP_LIMIT = 64;
/** Hard maximum number of adapter-defined aggregate groups retained in one analysis. */
export const MAX_TRACE_COMPARISON_AGGREGATE_GROUP_LIMIT = 256;

/** Stable role assigned to one trace participating in comparison analysis. */
export type TraceComparisonAnalysisRole = 'primary' | 'comparison';

/** One graph and its stable host-owned identity supplied to comparison analysis. */
export type TraceComparisonAnalysisTrace = {
  /** Stable host-owned trace identity. */
  readonly id: string;
  /** Optional human-readable trace label. */
  readonly label?: string;
  /** Runtime graph scanned by the analysis. */
  readonly traceGraph: TraceGraph;
};

/** One adapter-defined aggregate group returned for a canonical span. */
export type TraceComparisonAggregateGroup = {
  /** Stable exact group identity shared across both trace roles. */
  readonly id: string;
  /** Optional human-readable label; the id is used when omitted. */
  readonly label?: string;
};

/** Host-defined semantics for matching individual spans and grouping aggregate metrics. */
export type TraceComparisonMatchingAdapter = {
  /** Stable adapter identifier included in structured analysis results. */
  readonly id: string;
  /** Human-readable adapter label included in viewer surfaces. */
  readonly label: string;
  /**
   * Returns an exact key for one canonical span, or null when the span is not matchable.
   *
   * Keys must be non-empty strings no longer than 256 characters. A key is considered a match
   * only when it occurs exactly once in the peer trace within a complete bounded scan.
   */
  readonly getSpanMatchKey: (
    role: TraceComparisonAnalysisRole,
    traceGraph: TraceGraph,
    spanRef: SpanRef,
  ) => string | null;
  /**
   * Returns a bounded aggregate group for one canonical span, or null to leave it ungrouped.
   *
   * When omitted, every inspected span contributes to one `all-spans` group.
   */
  readonly getAggregateGroup?: (
    role: TraceComparisonAnalysisRole,
    traceGraph: TraceGraph,
    spanRef: SpanRef,
  ) => TraceComparisonAggregateGroup | string | null;
};

/** Outcome of one bounded adapter-defined peer-span lookup. */
export type TraceComparisonSpanMatchStatus =
  | 'matched'
  | 'unresolved'
  | 'missing-key'
  | 'ambiguous'
  | 'truncated'
  | 'unavailable'
  | 'invalid-adapter';

/** Immutable result of one explicit adapter-defined peer-span lookup. */
export type TraceComparisonSpanMatch = {
  /** Stable structured-result schema version. */
  readonly version: typeof TRACE_COMPARISON_ANALYSIS_VERSION;
  /** Match outcome. */
  readonly status: TraceComparisonSpanMatchStatus;
  /** Stable bounded adapter identifier. */
  readonly adapterId: string;
  /** Bounded human-readable adapter label. */
  readonly adapterLabel: string;
  /** Role that owns the source span. */
  readonly sourceRole: TraceComparisonAnalysisRole;
  /** Role searched for an exact peer. */
  readonly targetRole: TraceComparisonAnalysisRole;
  /** Source graph-local span ref. */
  readonly sourceSpanRef: SpanRef;
  /** Unique target graph-local span ref, or null when no exact match was proven. */
  readonly targetSpanRef: SpanRef | null;
  /** Validated adapter key for the source span, or null when unavailable. */
  readonly matchKey: string | null;
  /** Number of target spans whose adapter key was inspected. */
  readonly inspectedSpanCount: number;
  /** Normalized hard work limit applied to the peer scan. */
  readonly scanLimit: number;
  /** Bounded safe error text for invalid adapter semantics. */
  readonly error: string | null;
};

/** Inputs for one explicit bounded adapter-defined peer-span lookup. */
export type ResolveTraceComparisonSpanMatchOptions = {
  /** Role that owns the source span. */
  readonly sourceRole: TraceComparisonAnalysisRole;
  /** Source trace containing the selected span. */
  readonly sourceTrace: TraceComparisonAnalysisTrace;
  /** Peer trace to scan, or null when comparison is unavailable. */
  readonly targetTrace?: TraceComparisonAnalysisTrace | null;
  /** Source graph-local span ref. */
  readonly sourceSpanRef: SpanRef;
  /** Adapter defining exact cross-trace span identity. */
  readonly adapter: TraceComparisonMatchingAdapter;
  /** Optional bounded peer-span inspection limit. */
  readonly maxInspectedSpans?: number;
};

/** Scalar metrics accumulated for one trace or adapter-defined group. */
export type TraceComparisonAggregateMetrics = {
  /** Number of canonical spans contributing to the metrics. */
  readonly spanCount: number;
  /** Saturating sum of non-negative finite span durations in milliseconds. */
  readonly durationMs: number;
  /**
   * Number of canonical outgoing dependencies, or null when sparse adjacency is unavailable.
   */
  readonly dependencyCount: number | null;
};

/** Signed candidate-minus-baseline metric deltas. */
export type TraceComparisonAggregateMetricDeltas = {
  /** Signed comparison-minus-primary span count. */
  readonly spanCount: number;
  /** Signed comparison-minus-primary duration in milliseconds. */
  readonly durationMs: number;
  /** Signed comparison-minus-primary dependency count, or null when either side is unavailable. */
  readonly dependencyCount: number | null;
};

/** Candidate-to-baseline ratios for aggregate metrics. */
export type TraceComparisonAggregateMetricRatios = {
  /** Comparison span count divided by primary span count, or null for a zero baseline. */
  readonly spanCount: number | null;
  /** Comparison duration divided by primary duration, or null for a zero baseline. */
  readonly durationMs: number | null;
  /** Comparison dependency count divided by primary count, or null when unavailable or zero. */
  readonly dependencyCount: number | null;
};

/** Semantic presence/change classification for one aggregate group. */
export type TraceComparisonAggregateChange = 'added' | 'removed' | 'changed' | 'unchanged';

/** One adapter-defined aggregate with primary, comparison, delta, and ratio metrics. */
export type TraceComparisonAggregateDelta = {
  /** Stable exact adapter-defined group id. */
  readonly id: string;
  /** Bounded human-readable group label. */
  readonly label: string;
  /** Primary-trace metrics. */
  readonly primary: TraceComparisonAggregateMetrics;
  /** Comparison-trace metrics. */
  readonly comparison: TraceComparisonAggregateMetrics;
  /** Signed comparison-minus-primary metrics. */
  readonly delta: TraceComparisonAggregateMetricDeltas;
  /** Candidate-to-baseline ratios. */
  readonly ratio: TraceComparisonAggregateMetricRatios;
  /** Whether the group was added, removed, changed, or remained equal. */
  readonly change: TraceComparisonAggregateChange;
};

/** Scan evidence for one role in an aggregate analysis. */
export type TraceComparisonAggregateScan = {
  /** Stable role scanned. */
  readonly role: TraceComparisonAnalysisRole;
  /** Number of canonical spans inspected. */
  readonly inspectedSpanCount: number;
  /** Graph-owned total canonical span count. */
  readonly totalSpanCount: number;
  /** Normalized hard work limit applied to the scan. */
  readonly scanLimit: number;
  /** Whether the scan stopped before every canonical span was inspected. */
  readonly truncated: boolean;
  /** Number of inspected spans for which the adapter returned no group. */
  readonly ungroupedSpanCount: number;
};

/** Metrics accumulated after the retained adapter-defined group limit was reached. */
export type TraceComparisonAggregateOverflow = {
  /** Primary metrics omitted from individual group rows. */
  readonly primary: TraceComparisonAggregateMetrics;
  /** Comparison metrics omitted from individual group rows. */
  readonly comparison: TraceComparisonAggregateMetrics;
};

/** Outcome of one bounded adapter-defined aggregate comparison. */
export type TraceComparisonAggregateAnalysisStatus =
  'ready' | 'truncated' | 'unavailable' | 'invalid-adapter';

/** Immutable bounded aggregate comparison result. */
export type TraceComparisonAggregateAnalysis = {
  /** Stable structured-result schema version. */
  readonly version: typeof TRACE_COMPARISON_ANALYSIS_VERSION;
  /** Analysis outcome. */
  readonly status: TraceComparisonAggregateAnalysisStatus;
  /** Stable bounded adapter identifier. */
  readonly adapterId: string;
  /** Bounded human-readable adapter label. */
  readonly adapterLabel: string;
  /** Total metrics over every inspected primary span. */
  readonly primary: TraceComparisonAggregateMetrics;
  /** Total metrics over every inspected comparison span. */
  readonly comparison: TraceComparisonAggregateMetrics;
  /** Signed comparison-minus-primary total metrics. */
  readonly delta: TraceComparisonAggregateMetricDeltas;
  /** Candidate-to-baseline total ratios. */
  readonly ratio: TraceComparisonAggregateMetricRatios;
  /** Deterministically ranked retained aggregate groups. */
  readonly groups: readonly TraceComparisonAggregateDelta[];
  /** Metrics routed beyond the retained group limit, or null when no overflow occurred. */
  readonly overflow: TraceComparisonAggregateOverflow | null;
  /** Primary scan evidence. */
  readonly primaryScan: TraceComparisonAggregateScan;
  /** Comparison scan evidence, or null when no peer trace was supplied. */
  readonly comparisonScan: TraceComparisonAggregateScan | null;
  /** Whether total metrics include every canonical span in both traces. */
  readonly totalsComplete: boolean;
  /** Whether every grouped metric is represented by an individual group row. */
  readonly groupsComplete: boolean;
  /** Normalized maximum number of retained adapter-defined groups. */
  readonly groupLimit: number;
  /** Bounded safe error text for invalid adapter semantics. */
  readonly error: string | null;
};

/** Inputs for one bounded adapter-defined aggregate comparison. */
export type BuildTraceComparisonAggregateAnalysisOptions = {
  /** Primary baseline trace. */
  readonly primary: TraceComparisonAnalysisTrace;
  /** Comparison candidate trace, or null when unavailable. */
  readonly comparison?: TraceComparisonAnalysisTrace | null;
  /** Adapter defining individual match keys and aggregate groups. */
  readonly adapter: TraceComparisonMatchingAdapter;
  /** Optional maximum canonical spans inspected independently in each trace. */
  readonly maxInspectedSpansPerTrace?: number;
  /** Optional maximum adapter-defined groups retained in structured output. */
  readonly maxGroups?: number;
};

/**
 * Resolves one adapter-defined span key against the peer trace under an explicit work bound.
 *
 * A match is returned only after the complete bounded peer scan proves that the key is unique.
 * No lookup or graph-sized state survives the call.
 */
export function resolveTraceComparisonSpanMatch(
  options: ResolveTraceComparisonSpanMatchOptions,
): TraceComparisonSpanMatch {
  const metadata = buildAdapterMetadata(options.adapter);
  const targetRole = getPeerRole(options.sourceRole);
  const scanLimit = normalizePositiveLimit(
    options.maxInspectedSpans,
    DEFAULT_TRACE_COMPARISON_MATCH_SCAN_LIMIT,
    MAX_TRACE_COMPARISON_MATCH_SCAN_LIMIT,
  );
  const base = {
    version: TRACE_COMPARISON_ANALYSIS_VERSION,
    ...metadata,
    sourceRole: options.sourceRole,
    targetRole,
    sourceSpanRef: options.sourceSpanRef,
    scanLimit,
  } as const;
  if (!options.sourceTrace.traceGraph.getSpanDetailSource(options.sourceSpanRef)) {
    return {
      ...base,
      status: 'unresolved',
      targetSpanRef: null,
      matchKey: null,
      inspectedSpanCount: 0,
      error: null,
    };
  }
  if (!options.targetTrace) {
    return {
      ...base,
      status: 'unavailable',
      targetSpanRef: null,
      matchKey: null,
      inspectedSpanCount: 0,
      error: null,
    };
  }

  let matchKey: string | null;
  try {
    matchKey = normalizeMatchKey(
      options.adapter.getSpanMatchKey(
        options.sourceRole,
        options.sourceTrace.traceGraph,
        options.sourceSpanRef,
      ),
    );
  } catch (error) {
    return createInvalidMatch(base, null, 0, error);
  }
  if (matchKey == null) {
    return {
      ...base,
      status: 'missing-key',
      targetSpanRef: null,
      matchKey: null,
      inspectedSpanCount: 0,
      error: null,
    };
  }

  let inspectedSpanCount = 0;
  let targetSpanRef: SpanRef | null = null;
  try {
    for (const candidateSpanRef of iterateTraceGraphSpanRefs(options.targetTrace.traceGraph)) {
      if (inspectedSpanCount >= scanLimit) {
        return {
          ...base,
          status: 'truncated',
          targetSpanRef: null,
          matchKey,
          inspectedSpanCount,
          error: null,
        };
      }
      inspectedSpanCount += 1;
      const candidateKey = normalizeMatchKey(
        options.adapter.getSpanMatchKey(
          targetRole,
          options.targetTrace.traceGraph,
          candidateSpanRef,
        ),
      );
      if (candidateKey !== matchKey) {
        continue;
      }
      if (targetSpanRef != null) {
        return {
          ...base,
          status: 'ambiguous',
          targetSpanRef: null,
          matchKey,
          inspectedSpanCount,
          error: null,
        };
      }
      targetSpanRef = candidateSpanRef;
    }
  } catch (error) {
    return createInvalidMatch(base, matchKey, inspectedSpanCount, error);
  }
  return {
    ...base,
    status: targetSpanRef == null ? 'unresolved' : 'matched',
    targetSpanRef,
    matchKey,
    inspectedSpanCount,
    error: null,
  };
}

/**
 * Streams canonical spans once per trace into bounded adapter-defined aggregate groups.
 *
 * Canonical rather than visible refs make totals independent of viewer filtering. Temporary group
 * state is capped by `maxGroups`, no span refs are retained, and overflow remains explicit.
 */
export function buildTraceComparisonAggregateAnalysis(
  options: BuildTraceComparisonAggregateAnalysisOptions,
): TraceComparisonAggregateAnalysis {
  const metadata = buildAdapterMetadata(options.adapter);
  const scanLimit = normalizePositiveLimit(
    options.maxInspectedSpansPerTrace,
    DEFAULT_TRACE_COMPARISON_MATCH_SCAN_LIMIT,
    MAX_TRACE_COMPARISON_MATCH_SCAN_LIMIT,
  );
  const groupLimit = normalizePositiveLimit(
    options.maxGroups,
    DEFAULT_TRACE_COMPARISON_AGGREGATE_GROUP_LIMIT,
    MAX_TRACE_COMPARISON_AGGREGATE_GROUP_LIMIT,
  );
  if (!options.comparison) {
    return createUnavailableAggregateAnalysis(
      metadata,
      options.primary.traceGraph,
      scanLimit,
      groupLimit,
    );
  }

  const dependencyAvailability = {
    primary: hasSparseDependencyAdjacency(options.primary.traceGraph),
    comparison: hasSparseDependencyAdjacency(options.comparison.traceGraph),
  };
  const groups = new Map<string, MutableAggregateGroup>();
  const overflow = createMutableRoleMetricsPair(dependencyAvailability);
  try {
    const primaryScan = scanAggregateRole({
      role: 'primary',
      trace: options.primary,
      adapter: options.adapter,
      scanLimit,
      groupLimit,
      groups,
      overflow,
      dependencyAvailability,
    });
    const comparisonScan = scanAggregateRole({
      role: 'comparison',
      trace: options.comparison,
      adapter: options.adapter,
      scanLimit,
      groupLimit,
      groups,
      overflow,
      dependencyAvailability,
    });
    const primary = freezeMetrics(primaryScan.metrics);
    const comparison = freezeMetrics(comparisonScan.metrics);
    const hasOverflow = hasAnyMetrics(overflow.primary) || hasAnyMetrics(overflow.comparison);
    const totalsComplete = !primaryScan.scan.truncated && !comparisonScan.scan.truncated;
    const groupsComplete = totalsComplete && !hasOverflow;
    return {
      version: TRACE_COMPARISON_ANALYSIS_VERSION,
      ...metadata,
      status: groupsComplete ? 'ready' : 'truncated',
      primary,
      comparison,
      delta: buildMetricDeltas(primary, comparison),
      ratio: buildMetricRatios(primary, comparison),
      groups: [...groups.values()].map(freezeAggregateGroup).sort(compareAggregateDeltas),
      overflow: hasOverflow
        ? {
            primary: freezeMetrics(overflow.primary),
            comparison: freezeMetrics(overflow.comparison),
          }
        : null,
      primaryScan: primaryScan.scan,
      comparisonScan: comparisonScan.scan,
      totalsComplete,
      groupsComplete,
      groupLimit,
      error: null,
    };
  } catch (error) {
    return createInvalidAggregateAnalysis(metadata, scanLimit, groupLimit, error);
  }
}

const MAX_ADAPTER_TEXT_LENGTH = 120;
const MAX_MATCH_KEY_LENGTH = 256;
const MAX_GROUP_LABEL_LENGTH = 160;
const MAX_SAFE_ERROR_LENGTH = 240;

type AdapterMetadata = Pick<TraceComparisonAggregateAnalysis, 'adapterId' | 'adapterLabel'>;

type MutableAggregateMetrics = {
  /** Saturating canonical span count accumulated for this bucket. */
  spanCount: number;
  /** Saturating finite duration accumulated for this bucket. */
  durationMs: number;
  /** Saturating outgoing dependency count, or null when adjacency is unavailable. */
  dependencyCount: number | null;
};

type MutableAggregateGroup = {
  /** Exact collision-sensitive adapter group id. */
  readonly id: string;
  /** Bounded display label chosen for the group. */
  label: string;
  /** Mutable primary metrics owned by the current invocation. */
  readonly primary: MutableAggregateMetrics;
  /** Mutable comparison metrics owned by the current invocation. */
  readonly comparison: MutableAggregateMetrics;
};

type MutableRoleMetricsPair = {
  /** Mutable primary metrics owned by the current invocation. */
  readonly primary: MutableAggregateMetrics;
  /** Mutable comparison metrics owned by the current invocation. */
  readonly comparison: MutableAggregateMetrics;
};

type AggregateRoleScanResult = {
  /** Mutable totals accumulated by the completed role scan. */
  readonly metrics: MutableAggregateMetrics;
  /** Immutable bounded work evidence for the role scan. */
  readonly scan: TraceComparisonAggregateScan;
};

type AggregateRoleScanOptions = {
  /** Stable role scanned. */
  readonly role: TraceComparisonAnalysisRole;
  /** Trace whose canonical refs are scanned. */
  readonly trace: TraceComparisonAnalysisTrace;
  /** Adapter invoked once for each inspected canonical ref. */
  readonly adapter: TraceComparisonMatchingAdapter;
  /** Maximum canonical refs inspected in this role. */
  readonly scanLimit: number;
  /** Maximum individual groups retained across both roles. */
  readonly groupLimit: number;
  /** Bounded group accumulators shared across both role scans. */
  readonly groups: Map<string, MutableAggregateGroup>;
  /** Overflow accumulators shared across both role scans. */
  readonly overflow: MutableRoleMetricsPair;
  /** Exact outgoing dependency count availability by role. */
  readonly dependencyAvailability: Readonly<Record<TraceComparisonAnalysisRole, boolean>>;
};

/** Builds bounded display metadata for adapter-owned strings. */
function buildAdapterMetadata(adapter: TraceComparisonMatchingAdapter): AdapterMetadata {
  return {
    adapterId: boundText(adapter.id, MAX_ADAPTER_TEXT_LENGTH),
    adapterLabel: boundText(adapter.label, MAX_ADAPTER_TEXT_LENGTH),
  };
}

/** Streams one role and mutates only bounded aggregate accumulators owned by this invocation. */
function scanAggregateRole(options: AggregateRoleScanOptions): AggregateRoleScanResult {
  const dependencyCountAvailable = options.dependencyAvailability[options.role];
  const metrics = createMutableMetrics(dependencyCountAvailable);
  let inspectedSpanCount = 0;
  let ungroupedSpanCount = 0;
  let truncated = false;
  for (const spanRef of iterateTraceGraphSpanRefs(options.trace.traceGraph)) {
    if (inspectedSpanCount >= options.scanLimit) {
      truncated = true;
      break;
    }
    inspectedSpanCount += 1;
    const contribution = buildSpanMetrics(
      options.trace.traceGraph,
      spanRef,
      dependencyCountAvailable,
    );
    addMetrics(metrics, contribution);
    const group = normalizeAggregateGroup(
      options.adapter.getAggregateGroup
        ? options.adapter.getAggregateGroup(options.role, options.trace.traceGraph, spanRef)
        : { id: 'all-spans', label: 'All spans' },
    );
    if (!group) {
      ungroupedSpanCount += 1;
      continue;
    }
    let aggregate = options.groups.get(group.id);
    if (!aggregate && options.groups.size < options.groupLimit) {
      aggregate = {
        id: group.id,
        label: group.label,
        ...createMutableRoleMetricsPair(options.dependencyAvailability),
      };
      options.groups.set(group.id, aggregate);
    }
    if (!aggregate) {
      addMetrics(options.overflow[options.role], contribution);
      continue;
    }
    if (aggregate.label === aggregate.id && group.label !== group.id) {
      aggregate.label = group.label;
    }
    addMetrics(aggregate[options.role], contribution);
  }
  return {
    metrics,
    scan: {
      role: options.role,
      inspectedSpanCount,
      totalSpanCount: options.trace.traceGraph.stats.spanCount,
      scanLimit: options.scanLimit,
      truncated,
      ungroupedSpanCount,
    },
  };
}

/** Reads one canonical span's aggregate contribution exactly once. */
function buildSpanMetrics(
  traceGraph: TraceGraph,
  spanRef: SpanRef,
  dependencyCountAvailable: boolean,
): MutableAggregateMetrics {
  const durationMs = traceGraph.getSpanDurationMs(spanRef);
  return {
    spanCount: 1,
    durationMs:
      durationMs != null && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0,
    dependencyCount: dependencyCountAvailable
      ? traceGraph.getSpanOutgoingDependencyRefs(spanRef).length
      : null,
  };
}

/** Adds one already-read span or aggregate contribution to an accumulator. */
function addMetrics(metrics: MutableAggregateMetrics, contribution: MutableAggregateMetrics): void {
  metrics.spanCount = saturatingSafeIntegerAdd(metrics.spanCount, contribution.spanCount);
  metrics.durationMs = saturatingFiniteAdd(metrics.durationMs, contribution.durationMs);
  if (metrics.dependencyCount != null && contribution.dependencyCount != null) {
    metrics.dependencyCount = saturatingSafeIntegerAdd(
      metrics.dependencyCount,
      contribution.dependencyCount,
    );
  }
}

/** Materializes one immutable aggregate row with signed deltas and finite ratios. */
function freezeAggregateGroup(group: MutableAggregateGroup): TraceComparisonAggregateDelta {
  const primary = freezeMetrics(group.primary);
  const comparison = freezeMetrics(group.comparison);
  const delta = buildMetricDeltas(primary, comparison);
  return {
    id: group.id,
    label: group.label,
    primary,
    comparison,
    delta,
    ratio: buildMetricRatios(primary, comparison),
    change: classifyAggregateChange(primary, comparison, delta),
  };
}

/** Builds signed candidate-minus-baseline metric deltas. */
function buildMetricDeltas(
  primary: TraceComparisonAggregateMetrics,
  comparison: TraceComparisonAggregateMetrics,
): TraceComparisonAggregateMetricDeltas {
  return {
    spanCount: comparison.spanCount - primary.spanCount,
    durationMs: comparison.durationMs - primary.durationMs,
    dependencyCount:
      primary.dependencyCount == null || comparison.dependencyCount == null
        ? null
        : comparison.dependencyCount - primary.dependencyCount,
  };
}

/** Builds finite candidate-to-baseline ratios, returning null for unsupported divisions. */
function buildMetricRatios(
  primary: TraceComparisonAggregateMetrics,
  comparison: TraceComparisonAggregateMetrics,
): TraceComparisonAggregateMetricRatios {
  return {
    spanCount: finiteRatio(comparison.spanCount, primary.spanCount),
    durationMs: finiteRatio(comparison.durationMs, primary.durationMs),
    dependencyCount:
      primary.dependencyCount == null || comparison.dependencyCount == null
        ? null
        : finiteRatio(comparison.dependencyCount, primary.dependencyCount),
  };
}

/** Classifies one aggregate without treating an absent group as an unchanged zero row. */
function classifyAggregateChange(
  primary: TraceComparisonAggregateMetrics,
  comparison: TraceComparisonAggregateMetrics,
  delta: TraceComparisonAggregateMetricDeltas,
): TraceComparisonAggregateChange {
  if (primary.spanCount === 0 && comparison.spanCount > 0) {
    return 'added';
  }
  if (comparison.spanCount === 0 && primary.spanCount > 0) {
    return 'removed';
  }
  return delta.spanCount !== 0 ||
    delta.durationMs !== 0 ||
    (delta.dependencyCount != null && delta.dependencyCount !== 0)
    ? 'changed'
    : 'unchanged';
}

/** Ranks the largest absolute duration regressions first with stable lexical tie breaking. */
function compareAggregateDeltas(
  left: TraceComparisonAggregateDelta,
  right: TraceComparisonAggregateDelta,
): number {
  const durationOrder = Math.abs(right.delta.durationMs) - Math.abs(left.delta.durationMs);
  if (durationOrder !== 0) {
    return durationOrder;
  }
  const countOrder = Math.abs(right.delta.spanCount) - Math.abs(left.delta.spanCount);
  return countOrder !== 0
    ? countOrder
    : compareText(left.label, right.label) || compareText(left.id, right.id);
}

/** Compares bounded public labels with deterministic code-point ordering. */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Creates a structured invalid-adapter match response without stack or nested-cause detail. */
function createInvalidMatch(
  base: Omit<
    TraceComparisonSpanMatch,
    'status' | 'targetSpanRef' | 'matchKey' | 'inspectedSpanCount' | 'error'
  >,
  matchKey: string | null,
  inspectedSpanCount: number,
  error: unknown,
): TraceComparisonSpanMatch {
  return {
    ...base,
    status: 'invalid-adapter',
    targetSpanRef: null,
    matchKey,
    inspectedSpanCount,
    error: getSafeErrorText(error),
  };
}

/** Creates an unavailable aggregate result when no comparison trace is mounted. */
function createUnavailableAggregateAnalysis(
  metadata: AdapterMetadata,
  primaryGraph: TraceGraph,
  scanLimit: number,
  groupLimit: number,
): TraceComparisonAggregateAnalysis {
  const empty = freezeMetrics(createMutableMetrics(hasSparseDependencyAdjacency(primaryGraph)));
  return {
    version: TRACE_COMPARISON_ANALYSIS_VERSION,
    status: 'unavailable',
    ...metadata,
    primary: empty,
    comparison: empty,
    delta: buildMetricDeltas(empty, empty),
    ratio: buildMetricRatios(empty, empty),
    groups: [],
    overflow: null,
    primaryScan: {
      role: 'primary',
      inspectedSpanCount: 0,
      totalSpanCount: primaryGraph.stats.spanCount,
      scanLimit,
      truncated: false,
      ungroupedSpanCount: 0,
    },
    comparisonScan: null,
    totalsComplete: false,
    groupsComplete: false,
    groupLimit,
    error: null,
  };
}

/** Creates an invalid-adapter aggregate result without exposing partial accumulators. */
function createInvalidAggregateAnalysis(
  metadata: AdapterMetadata,
  scanLimit: number,
  groupLimit: number,
  error: unknown,
): TraceComparisonAggregateAnalysis {
  const empty = freezeMetrics(createMutableMetrics(false));
  return {
    version: TRACE_COMPARISON_ANALYSIS_VERSION,
    status: 'invalid-adapter',
    ...metadata,
    primary: empty,
    comparison: empty,
    delta: buildMetricDeltas(empty, empty),
    ratio: buildMetricRatios(empty, empty),
    groups: [],
    overflow: null,
    primaryScan: {
      role: 'primary',
      inspectedSpanCount: 0,
      totalSpanCount: 0,
      scanLimit,
      truncated: false,
      ungroupedSpanCount: 0,
    },
    comparisonScan: null,
    totalsComplete: false,
    groupsComplete: false,
    groupLimit,
    error: getSafeErrorText(error),
  };
}

/** Normalizes one exact adapter-owned match key without introducing collisions by truncation. */
function normalizeMatchKey(value: string | null): string | null {
  if (value == null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new Error('Trace comparison match keys must be strings or null.');
  }
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > MAX_MATCH_KEY_LENGTH) {
    throw new Error(
      `Trace comparison match keys must contain 1-${MAX_MATCH_KEY_LENGTH} characters.`,
    );
  }
  return normalized;
}

/** Normalizes one adapter group without truncating its collision-sensitive id. */
function normalizeAggregateGroup(
  value: TraceComparisonAggregateGroup | string | null,
): { readonly id: string; readonly label: string } | null {
  if (value == null) {
    return null;
  }
  const id = (typeof value === 'string' ? value : value.id).trim();
  if (id.length === 0 || id.length > MAX_MATCH_KEY_LENGTH) {
    throw new Error(
      `Trace comparison group ids must contain 1-${MAX_MATCH_KEY_LENGTH} characters.`,
    );
  }
  const label = typeof value === 'string' ? id : (value.label ?? id);
  return { id, label: boundText(label, MAX_GROUP_LABEL_LENGTH) };
}

/** Creates zero metrics with explicit dependency-count availability. */
function createMutableMetrics(dependencyCountAvailable: boolean): MutableAggregateMetrics {
  return { spanCount: 0, durationMs: 0, dependencyCount: dependencyCountAvailable ? 0 : null };
}

/** Creates primary/comparison mutable metric buckets. */
function createMutableRoleMetricsPair(
  dependencyCountAvailable: Readonly<Record<TraceComparisonAnalysisRole, boolean>> = {
    primary: true,
    comparison: true,
  },
): MutableRoleMetricsPair {
  return {
    primary: createMutableMetrics(dependencyCountAvailable.primary),
    comparison: createMutableMetrics(dependencyCountAvailable.comparison),
  };
}

/** Copies mutable metrics into their immutable public shape. */
function freezeMetrics(metrics: MutableAggregateMetrics): TraceComparisonAggregateMetrics {
  return {
    spanCount: metrics.spanCount,
    durationMs: metrics.durationMs,
    dependencyCount: metrics.dependencyCount,
  };
}

/** Returns whether one metrics bucket contains any inspected contribution. */
function hasAnyMetrics(metrics: MutableAggregateMetrics): boolean {
  return metrics.spanCount > 0 || metrics.durationMs > 0 || (metrics.dependencyCount ?? 0) > 0;
}

/** Returns whether exact per-span outgoing dependency incidence is available. */
function hasSparseDependencyAdjacency(traceGraph: TraceGraph): boolean {
  return traceGraph.traceDataset.outgoingDependencyAdjacency !== undefined;
}

/** Adds finite non-negative values while saturating before IEEE-754 overflow. */
function saturatingFiniteAdd(left: number, right: number): number {
  return left > Number.MAX_VALUE - right ? Number.MAX_VALUE : left + right;
}

/** Adds non-negative integer counts while retaining safe-integer JSON precision. */
function saturatingSafeIntegerAdd(left: number, right: number): number {
  return left > Number.MAX_SAFE_INTEGER - right ? Number.MAX_SAFE_INTEGER : left + right;
}

/** Returns one finite non-negative ratio or null when the baseline is zero. */
function finiteRatio(comparison: number, primary: number): number | null {
  if (primary === 0) {
    return null;
  }
  const ratio = comparison / primary;
  return Number.isFinite(ratio) ? ratio : Number.MAX_VALUE;
}

/** Normalizes a positive integer limit against a default and hard maximum. */
function normalizePositiveLimit(
  value: number | undefined,
  fallback: number,
  maximum: number,
): number {
  return value == null || !Number.isFinite(value)
    ? fallback
    : Math.min(maximum, Math.max(1, Math.floor(value)));
}

/** Returns the stable peer role. */
function getPeerRole(role: TraceComparisonAnalysisRole): TraceComparisonAnalysisRole {
  return role === 'primary' ? 'comparison' : 'primary';
}

/** Bounds one adapter-owned display string. */
function boundText(value: string, maximumLength: number): string {
  const normalized = String(value);
  return normalized.length <= maximumLength
    ? normalized
    : `${normalized.slice(0, maximumLength - 1)}…`;
}

/** Removes line-oriented detail and bounds adapter failures for structured output. */
function getSafeErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return boundText(message.replace(/\s+/g, ' ').trim(), MAX_SAFE_ERROR_LENGTH);
}

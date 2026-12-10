import {
  TRACE_SPAN_FILTER_MASK_DURATION,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_SEARCH,
  TRACE_SPAN_FILTER_MASK_SOURCE,
  TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
  TRACE_SPAN_FILTER_MASK_TOPOLOGY,
} from './trace-graph-types';
import { isCrossProcessDependencyRef } from './trace-id-encoder';
import { buildTraceSpanInvestigationEvidence } from './trace-span-investigation-evidence';

import type { TraceGraph } from './trace-graph';
import type { TraceGraphSpanFilterState } from './trace-graph-types';
import type {
  TraceSpanInvestigationConfidence,
  TraceSpanInvestigationEvidence,
  TraceSpanInvestigationSeverity,
  TraceSpanInvestigationSpanSummary,
} from './trace-span-investigation-evidence';
import type { SpanRef } from './trace-types';

const DEFAULT_INVESTIGATION_DOSSIER_DEPTH = 4;
const MAX_INVESTIGATION_DOSSIER_DEPTH = 8;
const DEFAULT_INVESTIGATION_DOSSIER_DEPENDENCIES = 8;
const MAX_INVESTIGATION_DOSSIER_DEPENDENCIES = 20;
const MAX_INVESTIGATION_DOSSIER_HYPOTHESES = 5;
const MAX_INVESTIGATION_DOSSIER_TEXT_LENGTH = 256;

/** Safe graph-owned filter category without private filter expressions or span attributes. */
export type TraceSpanInvestigationFilterCategory =
  'text' | 'topology' | 'source' | 'attribute' | 'search' | 'duration';

/** Bounded exact-span visibility evidence retained for one causal-chain hop. */
export type TraceSpanInvestigationDossierVisibility = {
  /** Existing graph/store visibility classification for the exact loaded span. */
  readonly state: TraceGraphSpanFilterState;
  /** Whether existing graph-owned filters currently hide the exact span. */
  readonly isFiltered: boolean;
  /** Safe categories represented by the graph's compact filter provenance mask. */
  readonly filterCategories: readonly TraceSpanInvestigationFilterCategory[];
};

/** One bounded exact span on the strongest observed upstream investigation chain. */
export type TraceSpanInvestigationDossierHop = {
  /** Safe span summary with an optional exact graph-generation-bound selector. */
  readonly span: TraceSpanInvestigationSpanSummary;
  /** Evidence relationship used to reach this span from the preceding chain entry. */
  readonly relationship: 'selected' | 'incoming_dependency' | 'dominating_child';
  /** Exact safe dependency identifier joining this hop to its predecessor, when present. */
  readonly dependencyId?: string;
  /** Finite non-negative wait observed on an incoming dependency, when present. */
  readonly waitTimeMs?: number;
  /** Finite child-to-parent duration ratio for a dominating-child transition. */
  readonly durationShare?: number;
  /** Whether the observed joining dependency crosses a process boundary. */
  readonly isCrossProcess: boolean;
  /** Safe current graph-owned visibility and filter-provenance evidence. */
  readonly visibility: TraceSpanInvestigationDossierVisibility;
};

/** One confidence-graded observation, explicitly not a proven root-cause determination. */
export type TraceSpanInvestigationHypothesis = {
  /** Stable evidence category inferred only from the bounded observed causal neighborhood. */
  readonly kind:
    | 'incoming_dependency_wait'
    | 'cross_process_wait'
    | 'dominant_child'
    | 'hidden_dependency'
    | 'no_clear_causal_chain';
  /** Relative importance suggested by the observed finite timing evidence. */
  readonly severity: TraceSpanInvestigationSeverity;
  /** Conservative confidence in the observed heuristic, never a causality guarantee. */
  readonly confidence: TraceSpanInvestigationConfidence;
  /** Concise bounded model-safe explanation grounded in observed scalar graph fields. */
  readonly evidence: string;
  /** Optional exact safe span associated with this bounded observation. */
  readonly span?: TraceSpanInvestigationSpanSummary;
};

/** Framework-neutral bounded multi-hop evidence for one exact mounted trace span. */
export type TraceSpanInvestigationDossier = {
  /** Stable public dossier schema version. */
  readonly version: 1;
  /** Exact safe selected or explicitly requested investigation anchor. */
  readonly selectedSpan: TraceSpanInvestigationSpanSummary;
  /** Existing bounded first-hop parent, child, dependency, timing, and signal evidence. */
  readonly evidence: TraceSpanInvestigationEvidence;
  /** At most eight exact safe anchor, dependency, and dominant-child observations. */
  readonly causalChain: readonly TraceSpanInvestigationDossierHop[];
  /** At most five conservative confidence-graded observations, never proven root causes. */
  readonly hypotheses: readonly TraceSpanInvestigationHypothesis[];
  /** Sum of finite observed incoming dependency waits along the retained chain. */
  readonly totalWaitTimeMs: number;
  /** Number of observed retained dependency edges crossing process boundaries. */
  readonly crossProcessHopCount: number;
  /** Number of distinct exact loaded spans inspected on the retained chain. */
  readonly inspectedSpanCount: number;
  /** Effective safe maximum number of retained chain entries including the selected anchor. */
  readonly maxDepth: number;
  /** Whether a bounded dependency neighborhood or maximum depth omitted further evidence. */
  readonly truncated: boolean;
  /** Whether an observed exact dependency edge revisited an already-inspected span ref. */
  readonly cycleDetected: boolean;
};

/** Inputs used to prepare one bounded framework-neutral causal investigation dossier. */
export type BuildTraceSpanInvestigationDossierParams = {
  /** Graph that owns every exact loaded span and dependency ref visited by this request. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Exact loaded anchor span ref resolved by the mounted graph-owning controller. */
  readonly spanRef: SpanRef;
  /** Maximum retained chain entries including the anchor; defaults to four and caps at eight. */
  readonly maxDepth?: number;
  /** Maximum dependency rows considered at each explicit directional neighborhood. */
  readonly dependencyLimit?: number;
  /** Active representative timing key shared by every explicitly inspected chain span. */
  readonly timingKey?: string | null;
  /** Whether to compare same-name peers once for the selected anchor, never for later hops. */
  readonly includePeerComparison?: boolean;
  /** Builds opaque exact selectors bound to the graph generation captured for this dossier. */
  readonly getSpanSelector?: (spanRef: SpanRef) => string;
};

/**
 * Builds bounded upstream-wait and dominant-child evidence without graph-wide traversal.
 *
 * Only canonical local dependency refs and scalar Arrow-backed span/dependency accessors are
 * consumed. Runtime refs, private attributes, raw trace payloads, and filter expressions never
 * enter the returned dossier; each confidence-graded conclusion remains an observed hypothesis.
 */
export function buildTraceSpanInvestigationDossier(
  params: BuildTraceSpanInvestigationDossierParams,
): TraceSpanInvestigationDossier | null {
  const maxDepth = normalizeDossierLimit(
    params.maxDepth,
    DEFAULT_INVESTIGATION_DOSSIER_DEPTH,
    MAX_INVESTIGATION_DOSSIER_DEPTH,
  );
  const dependencyLimit = normalizeDossierLimit(
    params.dependencyLimit,
    DEFAULT_INVESTIGATION_DOSSIER_DEPENDENCIES,
    MAX_INVESTIGATION_DOSSIER_DEPENDENCIES,
  );
  const initialEvidence = buildTraceSpanInvestigationEvidence({
    traceGraph: params.traceGraph,
    spanRef: params.spanRef,
    dependencyLimit,
    timingKey: params.timingKey,
    includePeerComparison: params.includePeerComparison === true,
    getSpanSelector: params.getSpanSelector,
  });
  if (!initialEvidence) {
    return null;
  }

  const causalChain: TraceSpanInvestigationDossierHop[] = [];
  const visitedSpanRefs = new Set<SpanRef>();
  let currentSpanRef = params.spanRef;
  let currentEvidence = initialEvidence;
  let currentTransition: TraceSpanInvestigationDossierTransition | null = null;
  let truncated = false;
  let cycleDetected = false;

  while (causalChain.length < maxDepth) {
    visitedSpanRefs.add(currentSpanRef);
    causalChain.push({
      span: currentEvidence.selectedSpan,
      relationship: currentTransition?.relationship ?? 'selected',
      ...(currentTransition?.dependencyId ? { dependencyId: currentTransition.dependencyId } : {}),
      ...(currentTransition?.waitTimeMs == null
        ? {}
        : { waitTimeMs: currentTransition.waitTimeMs }),
      ...(currentTransition?.durationShare == null
        ? {}
        : { durationShare: currentTransition.durationShare }),
      isCrossProcess: currentTransition?.isCrossProcess ?? false,
      visibility: buildDossierSpanVisibility(params.traceGraph, currentSpanRef),
    });
    truncated ||= Object.values(currentEvidence.truncated).some(Boolean);

    const nextTransition = findDossierSpanTransition({
      traceGraph: params.traceGraph,
      spanRef: currentSpanRef,
      selectedSpan: currentEvidence.selectedSpan,
      timingKey: params.timingKey,
      dependencyLimit,
      visitedSpanRefs,
    });
    cycleDetected ||= nextTransition.cycleDetected;
    truncated ||= nextTransition.truncated;
    if (!nextTransition.transition) {
      break;
    }
    if (causalChain.length >= maxDepth) {
      truncated = true;
      break;
    }

    const nextEvidence = buildTraceSpanInvestigationEvidence({
      traceGraph: params.traceGraph,
      spanRef: nextTransition.transition.spanRef,
      dependencyLimit,
      timingKey: params.timingKey,
      getSpanSelector: params.getSpanSelector,
    });
    if (!nextEvidence) {
      break;
    }
    currentSpanRef = nextTransition.transition.spanRef;
    currentTransition = nextTransition.transition;
    currentEvidence = nextEvidence;
  }

  const totalWaitTimeMs = causalChain.reduce((total, hop) => total + (hop.waitTimeMs ?? 0), 0);
  const crossProcessHopCount = causalChain.filter((hop) => hop.isCrossProcess).length;
  return {
    version: 1,
    selectedSpan: initialEvidence.selectedSpan,
    evidence: initialEvidence,
    causalChain,
    hypotheses: buildDossierHypotheses(causalChain, totalWaitTimeMs),
    totalWaitTimeMs,
    crossProcessHopCount,
    inspectedSpanCount: visitedSpanRefs.size,
    maxDepth,
    truncated,
    cycleDetected,
  };
}

/** One exact local dependency transition retained only during explicit dossier preparation. */
type TraceSpanInvestigationDossierTransition = {
  /** Exact graph-owned span ref at the other end of the bounded local edge. */
  readonly spanRef: SpanRef;
  /** Safe evidence category represented by this retained transition. */
  readonly relationship: 'incoming_dependency' | 'dominating_child';
  /** Safe stable external dependency identifier. */
  readonly dependencyId: string;
  /** Finite positive wait when this transition follows an incoming blocking candidate. */
  readonly waitTimeMs?: number;
  /** Finite child-to-parent duration share when this transition follows a dominant child. */
  readonly durationShare?: number;
  /** Whether the exact graph-owned dependency crosses a process boundary. */
  readonly isCrossProcess: boolean;
};

/** Finds the strongest non-parent wait, then falls back to a bounded dominant direct child. */
function findDossierSpanTransition(params: {
  /** Mounted graph owning the local directional dependency rows. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Exact current span whose immediate directional neighborhoods are inspected. */
  readonly spanRef: SpanRef;
  /** Existing bounded selected-span timing summary for dominance comparisons. */
  readonly selectedSpan: TraceSpanInvestigationSpanSummary;
  /** Requested timing projection currently represented by the selected span when available. */
  readonly timingKey?: string | null;
  /** Safe maximum rows retained for each local directional dependency slice. */
  readonly dependencyLimit: number;
  /** Exact refs visited by this request, used only for cycle detection. */
  readonly visitedSpanRefs: ReadonlySet<SpanRef>;
}): {
  /** Strongest retained upstream-wait or dominant-child transition, when available. */
  readonly transition?: TraceSpanInvestigationDossierTransition;
  /** Whether a retained edge points at an already-visited exact span ref. */
  readonly cycleDetected: boolean;
  /** Whether local dependency slices omitted additional evidence. */
  readonly truncated: boolean;
} {
  const incoming = params.traceGraph.getSpanDirectionalDependencyRefSlice(
    params.spanRef,
    'incoming',
    params.dependencyLimit,
    { sortByWaitTime: true },
  );
  let cycleDetected = false;
  for (const dependencyRef of incoming.dependencyRefs) {
    if (params.traceGraph.getDependencyIsParent(dependencyRef)) {
      continue;
    }
    const waitTimeMs = params.traceGraph.getDependencyWaitTimeMs(dependencyRef);
    const spanRef = params.traceGraph.getDependencyStartSpan(dependencyRef);
    const dependencyId = params.traceGraph.getDependencyId(dependencyRef);
    if (
      waitTimeMs == null ||
      !Number.isFinite(waitTimeMs) ||
      waitTimeMs <= 0 ||
      spanRef == null ||
      dependencyId == null ||
      params.traceGraph.getSpanId(spanRef) == null
    ) {
      continue;
    }
    if (params.visitedSpanRefs.has(spanRef)) {
      cycleDetected = true;
      continue;
    }
    return {
      transition: {
        spanRef,
        relationship: 'incoming_dependency',
        dependencyId: truncateDossierText(String(dependencyId)),
        waitTimeMs,
        isCrossProcess: isCrossProcessDependencyRef(dependencyRef),
      },
      cycleDetected,
      truncated: incoming.truncated,
    };
  }

  const parentDurationMs = params.selectedSpan.durationMs;
  if (parentDurationMs == null || !Number.isFinite(parentDurationMs) || parentDurationMs <= 0) {
    return { cycleDetected, truncated: incoming.truncated };
  }
  const outgoing = params.traceGraph.getSpanDirectionalDependencyRefSlice(
    params.spanRef,
    'outgoing',
    params.dependencyLimit,
    { sortByWaitTime: true },
  );
  let dominantChild: TraceSpanInvestigationDossierTransition | undefined;
  for (const dependencyRef of outgoing.dependencyRefs) {
    if (!params.traceGraph.getDependencyIsParent(dependencyRef)) {
      continue;
    }
    const spanRef = params.traceGraph.getDependencyEndSpan(dependencyRef);
    const dependencyId = params.traceGraph.getDependencyId(dependencyRef);
    if (spanRef == null || dependencyId == null || params.traceGraph.getSpanId(spanRef) == null) {
      continue;
    }
    if (params.visitedSpanRefs.has(spanRef)) {
      cycleDetected = true;
      continue;
    }
    const durationMs = getComparableDossierChildDurationMs(
      params.traceGraph,
      params.spanRef,
      spanRef,
      params.timingKey,
    );
    if (durationMs == null || !Number.isFinite(durationMs) || durationMs < parentDurationMs / 2) {
      continue;
    }
    const durationShare = durationMs / parentDurationMs;
    if (dominantChild != null && durationShare <= (dominantChild.durationShare ?? 0)) {
      continue;
    }
    dominantChild = {
      spanRef,
      relationship: 'dominating_child',
      dependencyId: truncateDossierText(String(dependencyId)),
      durationShare,
      isCrossProcess: isCrossProcessDependencyRef(dependencyRef),
    };
  }
  return {
    ...(dominantChild ? { transition: dominantChild } : {}),
    cycleDetected,
    truncated: incoming.truncated || outgoing.truncated,
  };
}

/** Reads a child duration using the exact alternate projection represented by its parent. */
function getComparableDossierChildDurationMs(
  traceGraph: Readonly<TraceGraph>,
  parentSpanRef: SpanRef,
  childSpanRef: SpanRef,
  requestedTimingKey?: string | null,
): number | null {
  const parentPrimaryTimingKey = traceGraph.getSpanPrimaryTimingKey(parentSpanRef);
  const parentUsesAlternateTiming =
    requestedTimingKey != null &&
    requestedTimingKey !== parentPrimaryTimingKey &&
    traceGraph.getSpanGeometrySource(parentSpanRef, requestedTimingKey)?.timings[
      requestedTimingKey
    ] != null;
  if (!parentUsesAlternateTiming) {
    return traceGraph.getSpanDurationMs(childSpanRef);
  }
  return (
    traceGraph.getSpanGeometrySource(childSpanRef, requestedTimingKey)?.timings[requestedTimingKey]
      ?.durationMs ?? null
  );
}

/** Reads safe scalar filter provenance without exposing source values or filter expressions. */
function buildDossierSpanVisibility(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
): TraceSpanInvestigationDossierVisibility {
  const filterReason = traceGraph.spanFilterReason(spanRef);
  const filterCategories: TraceSpanInvestigationFilterCategory[] = [];
  if (filterReason.filterMask & TRACE_SPAN_FILTER_MASK_REGEXP) filterCategories.push('text');
  if (filterReason.filterMask & TRACE_SPAN_FILTER_MASK_TOPOLOGY) filterCategories.push('topology');
  if (filterReason.filterMask & TRACE_SPAN_FILTER_MASK_SOURCE) filterCategories.push('source');
  if (filterReason.filterMask & TRACE_SPAN_FILTER_MASK_STRING_COLUMN) {
    filterCategories.push('attribute');
  }
  if (filterReason.filterMask & TRACE_SPAN_FILTER_MASK_SEARCH) filterCategories.push('search');
  if (filterReason.filterMask & TRACE_SPAN_FILTER_MASK_DURATION) filterCategories.push('duration');
  return { state: filterReason.state, isFiltered: filterReason.isFiltered, filterCategories };
}

/** Builds conservative confidence-graded statements from retained finite chain observations. */
function buildDossierHypotheses(
  causalChain: readonly TraceSpanInvestigationDossierHop[],
  totalWaitTimeMs: number,
): readonly TraceSpanInvestigationHypothesis[] {
  const hypotheses: TraceSpanInvestigationHypothesis[] = [];
  const anchorDurationMs = causalChain[0]?.span.durationMs;
  const strongestWait = causalChain.reduce<TraceSpanInvestigationDossierHop | undefined>(
    (strongest, hop) => ((hop.waitTimeMs ?? 0) > (strongest?.waitTimeMs ?? 0) ? hop : strongest),
    undefined,
  );
  if (strongestWait?.waitTimeMs) {
    const waitDominatesAnchor =
      anchorDurationMs != null && anchorDurationMs > 0 && totalWaitTimeMs >= anchorDurationMs / 2;
    hypotheses.push({
      kind: 'incoming_dependency_wait',
      severity: waitDominatesAnchor ? 'high' : 'medium',
      confidence: waitDominatesAnchor ? 'high' : 'medium',
      evidence: truncateDossierText(
        `Observed upstream dependency waits total ${formatDossierDuration(totalWaitTimeMs)} across the retained causal chain.`,
      ),
      span: strongestWait.span,
    });
  }

  const crossProcessHop = causalChain.find((hop) => hop.isCrossProcess);
  if (crossProcessHop) {
    hypotheses.push({
      kind: 'cross_process_wait',
      severity: crossProcessHop.waitTimeMs ? 'high' : 'medium',
      confidence: 'medium',
      evidence: truncateDossierText(
        crossProcessHop.waitTimeMs
          ? `A retained dependency crosses process boundaries with an observed wait of ${formatDossierDuration(crossProcessHop.waitTimeMs)}.`
          : 'A retained dominating-child relationship crosses process boundaries.',
      ),
      span: crossProcessHop.span,
    });
  }

  const dominantChild = causalChain.find((hop) => hop.relationship === 'dominating_child');
  if (dominantChild) {
    hypotheses.push({
      kind: 'dominant_child',
      severity: (dominantChild.durationShare ?? 0) >= 0.8 ? 'high' : 'medium',
      confidence: 'medium',
      evidence: truncateDossierText(
        `A retained direct child occupies ${Math.round((dominantChild.durationShare ?? 0) * 100)}% of its parent duration.`,
      ),
      span: dominantChild.span,
    });
  }

  const hiddenHop = causalChain.find((hop) => hop.visibility.isFiltered);
  if (hiddenHop) {
    hypotheses.push({
      kind: 'hidden_dependency',
      severity: 'medium',
      confidence: 'high',
      evidence: truncateDossierText(
        hiddenHop.visibility.filterCategories.length > 0
          ? `An observed causal span is hidden by ${hiddenHop.visibility.filterCategories.join(', ')} filtering.`
          : 'An observed causal span is hidden by the current graph view.',
      ),
      span: hiddenHop.span,
    });
  }

  if (hypotheses.length === 0) {
    hypotheses.push({
      kind: 'no_clear_causal_chain',
      severity: 'low',
      confidence: 'high',
      evidence: 'The bounded local graph does not show a positive upstream wait or dominant child.',
    });
  }
  return hypotheses.slice(0, MAX_INVESTIGATION_DOSSIER_HYPOTHESES);
}

/** Normalizes one explicit request limit to a finite supported positive integer. */
function normalizeDossierLimit(
  requestedLimit: number | undefined,
  defaultLimit: number,
  maximumLimit: number,
): number {
  return Number.isFinite(requestedLimit)
    ? Math.min(maximumLimit, Math.max(1, Math.floor(requestedLimit!)))
    : defaultLimit;
}

/** Truncates untrusted trace labels and formatted evidence to the fixed safe text budget. */
function truncateDossierText(text: string): string {
  return text.length <= MAX_INVESTIGATION_DOSSIER_TEXT_LENGTH
    ? text
    : `${text.slice(0, MAX_INVESTIGATION_DOSSIER_TEXT_LENGTH - 1)}…`;
}

/** Formats one finite observed duration without exposing raw trace attributes or source values. */
function formatDossierDuration(durationMs: number): string {
  return `${Math.round(durationMs * 1000) / 1000} ms`;
}

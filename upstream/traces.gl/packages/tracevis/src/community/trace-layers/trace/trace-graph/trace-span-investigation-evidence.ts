import { isCrossProcessDependencyRef } from './trace-id-encoder';
import { buildTraceSpanPeerComparison } from './trace-span-peer-comparison';

import type { TraceGraph } from './trace-graph';
import type { TraceDependencyRef } from './trace-id-encoder';
import type { TraceSpanPeerComparison } from './trace-span-peer-comparison';
import type { SpanRef, TraceDependency } from './trace-types';

const DEFAULT_INVESTIGATION_DEPENDENCY_LIMIT = 8;
const MAX_INVESTIGATION_DEPENDENCY_LIMIT = 20;
const MAX_INVESTIGATION_STRING_LENGTH = 256;
/** Safe severity bucket for one bounded slow-span signal. */
export type TraceSpanInvestigationSeverity = 'low' | 'medium' | 'high';

/** Safe confidence bucket for one evidence-backed slow-span signal. */
export type TraceSpanInvestigationConfidence = 'low' | 'medium' | 'high';

/** Bounded model-safe summary of one span referenced by investigation evidence. */
export type TraceSpanInvestigationSpanSummary = {
  /** Stable external span identifier. */
  readonly spanId: string;
  /** Opaque exact selector scoped to the mounted graph revision, when supplied by its host. */
  readonly spanSelector?: string;
  /** Human-readable span label. */
  readonly name: string;
  /** Human-readable owning process label. */
  readonly processName: string;
  /** Stable owning thread identifier. */
  readonly threadId: string;
  /** Absolute span start time in milliseconds when finite. */
  readonly startTimeMs?: number;
  /** Absolute span end time in milliseconds when finite. */
  readonly endTimeMs?: number;
  /** Primary span duration in milliseconds when finite. */
  readonly durationMs?: number;
};

/** Bounded model-safe summary of one dependency touching the selected span. */
export type TraceSpanInvestigationDependencySummary = {
  /** Stable external dependency identifier used to distinguish repeated peer edges. */
  readonly dependencyId: string;
  /** Direction relative to the selected span. */
  readonly direction: 'incoming' | 'outgoing';
  /** Whether the edge crosses process boundaries. */
  readonly isCrossProcess: boolean;
  /** Whether the edge is marked as a parent-child relationship. */
  readonly isParent: boolean;
  /** Wait mode used to derive the dependency wait time. */
  readonly waitMode: TraceDependency['waitMode'];
  /** Finite non-negative dependency wait in milliseconds. */
  readonly waitTimeMs: number;
  /** Safe summary of the span at the other end of the edge. */
  readonly peerSpan: TraceSpanInvestigationSpanSummary;
};

/** One bounded, evidence-backed clue about why a selected span may be slow. */
export type TraceSpanInvestigationSignal = {
  /** Stable signal kind suitable for downstream UI and automation routing. */
  readonly kind:
    | 'waiting_on_incoming_dependency'
    | 'cross_process_wait'
    | 'dominated_by_child'
    | 'many_dependencies'
    | 'no_clear_local_cause';
  /** Relative importance inferred from local timing evidence only. */
  readonly severity: TraceSpanInvestigationSeverity;
  /** Confidence in the local heuristic, not a causal guarantee. */
  readonly confidence: TraceSpanInvestigationConfidence;
  /** Concise evidence statement safe to show users or models. */
  readonly evidence: string;
};

/** Bounded timing ratios and extrema used by the investigation UI and Codex. */
export type TraceSpanInvestigationTimingSummary = {
  /** Selected span primary duration in milliseconds when finite. */
  readonly durationMs?: number;
  /** Selected duration divided by direct parent duration when both are finite. */
  readonly parentDurationShare?: number;
  /** Largest retained direct-child duration in milliseconds when finite. */
  readonly longestChildDurationMs?: number;
  /** Largest retained incoming dependency wait in milliseconds. */
  readonly inboundWaitMs?: number;
  /** Largest retained outgoing dependency wait in milliseconds. */
  readonly outboundWaitMs?: number;
};

/** Truncation state for every bounded investigation collection. */
export type TraceSpanInvestigationTruncation = {
  /** Whether additional incoming dependency rows were omitted. */
  readonly incomingDependencies: boolean;
  /** Whether additional outgoing dependency rows were omitted. */
  readonly outgoingDependencies: boolean;
  /** Whether additional direct children were omitted. */
  readonly children: boolean;
};

/** Framework-neutral bounded evidence for investigating one selected span. */
export type TraceSpanInvestigationEvidence = {
  /** Versioned evidence schema for downstream adapters. */
  readonly version: 1;
  /** Safe summary of the selected span. */
  readonly selectedSpan: TraceSpanInvestigationSpanSummary;
  /** Safe summary of the nearest retained parent, when present. */
  readonly parent?: TraceSpanInvestigationSpanSummary;
  /** Bounded direct-child summaries derived from parent dependencies, longest duration first. */
  readonly children: readonly TraceSpanInvestigationSpanSummary[];
  /** Bounded incoming dependencies ordered by wait time. */
  readonly incomingDependencies: readonly TraceSpanInvestigationDependencySummary[];
  /** Bounded outgoing dependencies ordered by wait time. */
  readonly outgoingDependencies: readonly TraceSpanInvestigationDependencySummary[];
  /** Local timing evidence derived from the retained neighborhood. */
  readonly timing: TraceSpanInvestigationTimingSummary;
  /** Optional bounded same-name peer comparison prepared only after an explicit request. */
  readonly peerComparison?: TraceSpanPeerComparison;
  /** Evidence-backed local heuristics, never an asserted root cause. */
  readonly signals: readonly TraceSpanInvestigationSignal[];
  /** Per-section truncation flags for omitted evidence. */
  readonly truncated: TraceSpanInvestigationTruncation;
};

/** Inputs for building bounded investigation evidence from one exact graph span. */
export type BuildTraceSpanInvestigationEvidenceParams = {
  /** Graph that owns the exact selected span ref. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Exact selected span ref to investigate. */
  readonly spanRef: SpanRef;
  /** Maximum retained rows per directional dependency section. */
  readonly dependencyLimit?: number;
  /** Active representative timing key used by the selected-span inspector, when available. */
  readonly timingKey?: string | null;
  /** Builds an opaque graph-revision-bound selector for each retained exact span ref. */
  readonly getSpanSelector?: (spanRef: SpanRef) => string;
  /** Explicitly enables one bounded same-name peer comparison; recursive dossiers omit it. */
  readonly includePeerComparison?: boolean;
};

/**
 * Builds bounded local evidence for one selected span without exposing raw trace objects.
 *
 * The builder intentionally reports evidence and heuristics rather than claiming a root cause.
 * Only scalar span and dependency accessors are used, so bounded evidence never decodes span
 * user-data sidecars or materializes full dependency/card objects.
 */
export function buildTraceSpanInvestigationEvidence(
  params: BuildTraceSpanInvestigationEvidenceParams,
): TraceSpanInvestigationEvidence | null {
  const selectedSpanSummary = buildSpanSummary(
    params.traceGraph,
    params.spanRef,
    params.timingKey,
    params.getSpanSelector,
  );
  if (!selectedSpanSummary) {
    return null;
  }

  const dependencyLimit = normalizeDependencyLimit(params.dependencyLimit);
  const incomingSlice = params.traceGraph.getSpanDirectionalDependencyRefSlice(
    params.spanRef,
    'incoming',
    dependencyLimit,
    { sortByWaitTime: true },
  );
  const outgoingSlice = params.traceGraph.getSpanDirectionalDependencyRefSlice(
    params.spanRef,
    'outgoing',
    dependencyLimit,
    { sortByWaitTime: true },
  );
  const incomingDependencies = buildDependencySummaries({
    traceGraph: params.traceGraph,
    dependencyRefs: incomingSlice.dependencyRefs,
    direction: 'incoming',
    timingKey: params.timingKey,
    getSpanSelector: params.getSpanSelector,
  });
  const outgoingDependencies = buildDependencySummaries({
    traceGraph: params.traceGraph,
    dependencyRefs: outgoingSlice.dependencyRefs,
    direction: 'outgoing',
    timingKey: params.timingKey,
    getSpanSelector: params.getSpanSelector,
  });
  const parent = incomingDependencies.find((dependency) => dependency.isParent)?.peerSpan;
  const children = outgoingDependencies
    .filter((dependency) => dependency.isParent)
    .map((dependency) => dependency.peerSpan)
    .sort((left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0));
  const timing = buildTimingSummary({
    selectedSpan: selectedSpanSummary,
    parent,
    children,
    incomingDependencies,
    outgoingDependencies,
  });
  const truncated = {
    incomingDependencies: incomingSlice.truncated,
    outgoingDependencies: outgoingSlice.truncated,
    children:
      outgoingSlice.truncated &&
      hasOmittedParentDependency({
        traceGraph: params.traceGraph,
        spanRef: params.spanRef,
        retainedDependencyRefs: outgoingSlice.dependencyRefs,
      }),
  };
  const peerComparisonTimingKey = params.includePeerComparison
    ? resolvePeerComparisonTimingKey(params.traceGraph, params.spanRef, params.timingKey)
    : undefined;

  return {
    version: 1,
    selectedSpan: selectedSpanSummary,
    ...(parent ? { parent } : {}),
    children,
    incomingDependencies,
    outgoingDependencies,
    timing,
    ...(params.includePeerComparison
      ? {
          peerComparison: buildTraceSpanPeerComparison({
            traceGraph: params.traceGraph,
            spanRef: params.spanRef,
            timingKey: peerComparisonTimingKey,
            buildSpanSummary: (spanRef) =>
              buildSpanSummary(
                params.traceGraph,
                spanRef,
                peerComparisonTimingKey,
                params.getSpanSelector,
              ),
          }),
        }
      : {}),
    signals: buildInvestigationSignals({
      timing,
      incomingDependencies,
      outgoingDependencies,
      children,
      truncated,
    }),
    truncated,
  };
}

/** Resolves one selected-owned timing projection shared by every retained comparison peer. */
function resolvePeerComparisonTimingKey(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  requestedTimingKey?: string | null,
): string | null | undefined {
  const primaryTimingKey = traceGraph.getSpanPrimaryTimingKey(spanRef);
  if (!requestedTimingKey || requestedTimingKey === primaryTimingKey) {
    return requestedTimingKey;
  }
  return traceGraph.getSpanGeometrySource(spanRef, requestedTimingKey)?.timings[requestedTimingKey]
    ? requestedTimingKey
    : primaryTimingKey;
}

/** Normalizes an optional caller limit into the safe supported range. */
function normalizeDependencyLimit(limit: number | undefined): number {
  if (!Number.isFinite(limit)) {
    return DEFAULT_INVESTIGATION_DEPENDENCY_LIMIT;
  }
  return Math.min(MAX_INVESTIGATION_DEPENDENCY_LIMIT, Math.max(1, Math.floor(limit!)));
}

/** Builds one safe span summary using scalar graph accessors instead of detail-sidecar decoding. */
function buildSpanSummary(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  timingKey?: string | null,
  getSpanSelector?: (spanRef: SpanRef) => string,
): TraceSpanInvestigationSpanSummary | null {
  const spanId = traceGraph.getSpanId(spanRef);
  if (spanId == null) {
    return null;
  }
  const primaryTimingKey = traceGraph.getSpanPrimaryTimingKey(spanRef);
  const representativeTiming =
    timingKey && timingKey !== primaryTimingKey
      ? traceGraph.getSpanGeometrySource(spanRef, timingKey)?.timings[timingKey]
      : undefined;
  const startTimeMs = representativeTiming?.startTimeMs ?? traceGraph.getSpanStartTimeMs(spanRef);
  const endTimeMs = representativeTiming?.endTimeMs ?? traceGraph.getSpanEndTimeMs(spanRef);
  const durationMs = representativeTiming?.durationMs ?? traceGraph.getSpanDurationMs(spanRef);
  return {
    spanId: truncateInvestigationString(String(spanId)),
    ...(getSpanSelector ? { spanSelector: getSpanSelector(spanRef) } : {}),
    name: truncateInvestigationString(traceGraph.getSpanName(spanRef) ?? ''),
    processName: truncateInvestigationString(traceGraph.getSpanRankName(spanRef) ?? ''),
    threadId: truncateInvestigationString(String(traceGraph.getSpanStreamId(spanRef) ?? '')),
    ...(isFiniteNumber(startTimeMs) ? { startTimeMs } : {}),
    ...(isFiniteNumber(endTimeMs) ? { endTimeMs } : {}),
    ...(isFiniteNumber(durationMs) ? { durationMs } : {}),
  };
}

/** Builds bounded safe dependency rows directly from canonical runtime dependency refs. */
function buildDependencySummaries(params: {
  /** Graph that owns the canonical dependency refs. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Wait-ranked bounded dependency refs in the requested direction. */
  readonly dependencyRefs: readonly TraceDependencyRef[];
  /** Direction of each dependency relative to the selected span. */
  readonly direction: 'incoming' | 'outgoing';
  /** Active representative timing key shared by selected and peer spans. */
  readonly timingKey?: string | null;
  /** Builds an opaque graph-revision-bound selector for each retained exact span ref. */
  readonly getSpanSelector?: (spanRef: SpanRef) => string;
}): TraceSpanInvestigationDependencySummary[] {
  const summaries: TraceSpanInvestigationDependencySummary[] = [];
  for (const dependencyRef of params.dependencyRefs) {
    const peerSpanRef =
      params.direction === 'incoming'
        ? params.traceGraph.getDependencyStartSpan(dependencyRef)
        : params.traceGraph.getDependencyEndSpan(dependencyRef);
    const dependencyId = params.traceGraph.getDependencyId(dependencyRef);
    const waitMode = params.traceGraph.getDependencyWaitMode(dependencyRef);
    if (peerSpanRef == null || dependencyId == null || waitMode == null) {
      continue;
    }
    const peerSpan = buildSpanSummary(
      params.traceGraph,
      peerSpanRef,
      params.timingKey,
      params.getSpanSelector,
    );
    if (!peerSpan) {
      continue;
    }
    summaries.push({
      dependencyId: truncateInvestigationString(String(dependencyId)),
      direction: params.direction,
      isCrossProcess: isCrossProcessDependencyRef(dependencyRef),
      isParent: params.traceGraph.getDependencyIsParent(dependencyRef),
      waitMode,
      waitTimeMs: normalizeWaitTimeMs(
        params.traceGraph.getDependencyWaitTimeMs(dependencyRef) ?? 0,
      ),
      peerSpan,
    });
  }
  return summaries;
}

/** Returns whether wait-ranked truncation omitted any canonical direct-child dependency. */
function hasOmittedParentDependency(params: {
  /** Graph that owns the outgoing dependency neighborhood. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Selected span whose direct outgoing dependency refs are inspected. */
  readonly spanRef: SpanRef;
  /** Bounded outgoing dependency refs retained in the returned evidence. */
  readonly retainedDependencyRefs: readonly TraceDependencyRef[];
}): boolean {
  const retainedDependencyRefs = new Set(params.retainedDependencyRefs);
  for (const dependencyRef of params.traceGraph.getSpanOutgoingDependencyRefs(params.spanRef)) {
    if (
      !retainedDependencyRefs.has(dependencyRef) &&
      params.traceGraph.getDependencyIsParent(dependencyRef)
    ) {
      return true;
    }
  }
  return false;
}

/** Builds finite local timing evidence from bounded neighborhood summaries. */
function buildTimingSummary(params: {
  /** Safe selected span summary. */
  readonly selectedSpan: TraceSpanInvestigationSpanSummary;
  /** Optional safe parent summary. */
  readonly parent?: TraceSpanInvestigationSpanSummary;
  /** Bounded safe direct-child summaries. */
  readonly children: readonly TraceSpanInvestigationSpanSummary[];
  /** Bounded safe incoming dependencies. */
  readonly incomingDependencies: readonly TraceSpanInvestigationDependencySummary[];
  /** Bounded safe outgoing dependencies. */
  readonly outgoingDependencies: readonly TraceSpanInvestigationDependencySummary[];
}): TraceSpanInvestigationTimingSummary {
  const durationMs = params.selectedSpan.durationMs;
  const parentDurationMs = params.parent?.durationMs;
  const longestChildDurationMs = maxFinite(params.children.map((child) => child.durationMs));
  const inboundWaitMs = maxFinite(params.incomingDependencies.map((entry) => entry.waitTimeMs));
  const outboundWaitMs = maxFinite(params.outgoingDependencies.map((entry) => entry.waitTimeMs));
  return {
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(durationMs !== undefined && parentDurationMs !== undefined && parentDurationMs > 0
      ? { parentDurationShare: durationMs / parentDurationMs }
      : {}),
    ...(longestChildDurationMs !== undefined ? { longestChildDurationMs } : {}),
    ...(inboundWaitMs !== undefined ? { inboundWaitMs } : {}),
    ...(outboundWaitMs !== undefined ? { outboundWaitMs } : {}),
  };
}

/** Builds conservative local heuristics from bounded timing and dependency evidence. */
function buildInvestigationSignals(params: {
  /** Bounded timing evidence. */
  readonly timing: TraceSpanInvestigationTimingSummary;
  /** Bounded safe incoming dependencies. */
  readonly incomingDependencies: readonly TraceSpanInvestigationDependencySummary[];
  /** Bounded safe outgoing dependencies. */
  readonly outgoingDependencies: readonly TraceSpanInvestigationDependencySummary[];
  /** Bounded safe direct-child summaries. */
  readonly children: readonly TraceSpanInvestigationSpanSummary[];
  /** Per-section truncation state. */
  readonly truncated: TraceSpanInvestigationTruncation;
}): TraceSpanInvestigationSignal[] {
  const signals: TraceSpanInvestigationSignal[] = [];
  const durationMs = params.timing.durationMs;
  const inboundWaitMs = params.timing.inboundWaitMs ?? 0;
  const longestChildDurationMs = params.timing.longestChildDurationMs ?? 0;
  if (
    inboundWaitMs > 0 &&
    (durationMs === undefined || durationMs <= 0 || inboundWaitMs >= durationMs * 0.25)
  ) {
    signals.push({
      kind: 'waiting_on_incoming_dependency',
      severity:
        durationMs !== undefined && durationMs > 0 && inboundWaitMs >= durationMs * 0.5
          ? 'high'
          : 'medium',
      confidence: 'medium',
      evidence: `Largest retained inbound dependency wait is ${formatDurationMs(inboundWaitMs)}.`,
    });
  }
  const crossProcessWaitMs = maxFinite(
    [...params.incomingDependencies, ...params.outgoingDependencies]
      .filter((entry) => entry.isCrossProcess)
      .map((entry) => entry.waitTimeMs),
  );
  if (crossProcessWaitMs !== undefined && crossProcessWaitMs > 0) {
    signals.push({
      kind: 'cross_process_wait',
      severity:
        durationMs !== undefined && durationMs > 0 && crossProcessWaitMs >= durationMs * 0.25
          ? 'high'
          : 'medium',
      confidence: 'medium',
      evidence: `Largest retained cross-process dependency wait is ${formatDurationMs(crossProcessWaitMs)}.`,
    });
  }
  if (durationMs !== undefined && durationMs > 0 && longestChildDurationMs >= durationMs * 0.5) {
    signals.push({
      kind: 'dominated_by_child',
      severity: longestChildDurationMs >= durationMs * 0.8 ? 'high' : 'medium',
      confidence: 'medium',
      evidence: `Longest retained direct child occupies ${formatPercent(longestChildDurationMs / durationMs)} of the selected span duration.`,
    });
  }
  if (
    params.truncated.incomingDependencies ||
    params.truncated.outgoingDependencies ||
    params.truncated.children
  ) {
    signals.push({
      kind: 'many_dependencies',
      severity: 'low',
      confidence: 'high',
      evidence: 'Additional dependency evidence was omitted by the investigation limit.',
    });
  }
  if (signals.length === 0) {
    signals.push({
      kind: 'no_clear_local_cause',
      severity: 'low',
      confidence: 'high',
      evidence: 'The bounded local dependency neighborhood does not show a dominant wait or child.',
    });
  }
  return signals;
}

/** Returns the largest finite number in a possibly sparse list. */
function maxFinite(values: readonly (number | undefined)[]): number | undefined {
  let maximum: number | undefined;
  for (const value of values) {
    if (isFiniteNumber(value) && (maximum === undefined || value > maximum)) {
      maximum = value;
    }
  }
  return maximum;
}

/** Returns a finite non-negative wait time for model-safe evidence. */
function normalizeWaitTimeMs(value: number): number {
  return isFiniteNumber(value) && value > 0 ? value : 0;
}

/** Returns whether one optional value is a finite number. */
function isFiniteNumber(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value);
}

/** Truncates one model-visible string to the shared bounded context size. */
function truncateInvestigationString(value: string): string {
  return value.length <= MAX_INVESTIGATION_STRING_LENGTH
    ? value
    : `${value.slice(0, MAX_INVESTIGATION_STRING_LENGTH - 1)}…`;
}

/** Formats a finite duration for concise evidence text. */
function formatDurationMs(durationMs: number): string {
  return `${Math.round(durationMs * 1000) / 1000} ms`;
}

/** Formats one ratio as a rounded human-readable percentage. */
function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

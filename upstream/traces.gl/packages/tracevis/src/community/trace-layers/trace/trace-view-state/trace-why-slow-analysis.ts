import {
  advanceTraceAnalysisSessionSnapshot,
  createTraceAnalysisSessionSnapshot,
} from './trace-analysis-session';

import type { TraceSpanInvestigationDossier } from '../trace-graph/trace-span-investigation-dossier';
import type {
  TraceAnalysisAction,
  TraceAnalysisFinding,
  TraceAnalysisPlanStep,
  TraceAnalysisSessionSnapshot,
} from './trace-analysis-session';

/** Inputs for projecting one bounded span dossier into a durable why-slow analysis session. */
export type BuildTraceWhySlowAnalysisSessionOptions = {
  /** Host-owned mounted-document session identifier. */
  readonly sessionId: string;
  /** Positive host-owned request generation. */
  readonly generation: number;
  /** Generic mounted source family. */
  readonly sourceKind: string;
  /** Mounted engine revision captured for stale-session detection. */
  readonly engineRevision: number;
  /** Optional mounted graph revision captured for exact-selector validity. */
  readonly graphRevision?: number;
  /** Already-prepared bounded local evidence. */
  readonly dossier: TraceSpanInvestigationDossier;
};

/**
 * Projects bounded local evidence into one completed, renderer-neutral why-slow session.
 *
 * The projection never reads a graph, performs navigation, or executes a suggested action. Facts
 * and conservative hypotheses remain distinguishable through their source and confidence fields.
 */
export function buildTraceWhySlowAnalysisSession(
  options: BuildTraceWhySlowAnalysisSessionOptions,
): TraceAnalysisSessionSnapshot | null {
  const findings = buildFindings(options.dossier);
  const actions = buildActions(options.dossier);
  const limitations = buildLimitations(options.dossier);
  const steps = buildSteps(options.dossier, findings);
  const initial = createTraceAnalysisSessionSnapshot({
    sessionId: options.sessionId,
    generation: options.generation,
    scope: {
      sourceKind: options.sourceKind,
      engineRevision: options.engineRevision,
      ...(options.graphRevision === undefined ? {} : { graphRevision: options.graphRevision }),
      selectedSpanId: options.dossier.selectedSpan.spanId,
      ...(options.dossier.selectedSpan.spanSelector === undefined
        ? {}
        : { spanSelector: options.dossier.selectedSpan.spanSelector }),
    },
    steps,
    findings,
    actions,
    limitations,
    truncated: {
      findings: options.dossier.truncated,
      limitations: options.dossier.truncated,
    },
  });
  if (!initial) return null;
  return advanceTraceAnalysisSessionSnapshot(initial, {
    expectedGeneration: options.generation,
    status: 'completed',
  });
}

/** Builds bounded hypothesis and peer-baseline findings from one prepared dossier. */
function buildFindings(dossier: TraceSpanInvestigationDossier): TraceAnalysisFinding[] {
  const timingMetrics = [
    ...(dossier.evidence.timing.durationMs === undefined
      ? []
      : [
          {
            label: 'selected duration',
            value: dossier.evidence.timing.durationMs,
            unit: 'ms',
          },
        ]),
    ...(dossier.totalWaitTimeMs > 0
      ? [{ label: 'retained causal wait', value: dossier.totalWaitTimeMs, unit: 'ms' }]
      : []),
    { label: 'inspected spans', value: dossier.inspectedSpanCount },
    { label: 'cross-process hops', value: dossier.crossProcessHopCount },
  ];
  const findings: TraceAnalysisFinding[] = [
    {
      id: 'selected_timing',
      source: 'local_graph',
      kind: 'selected_span_timing',
      classification: 'observation',
      severity: dossier.totalWaitTimeMs > 0 ? 'medium' : 'low',
      confidence: dossier.truncated || dossier.cycleDetected ? 'medium' : 'high',
      summary: `Inspected ${dossier.inspectedSpanCount} exact loaded span${dossier.inspectedSpanCount === 1 ? '' : 's'} around ${dossier.selectedSpan.name}.`,
      metrics: timingMetrics,
    },
  ];
  findings.push(
    ...dossier.hypotheses.map<TraceAnalysisFinding>((hypothesis, index) => ({
      id: `local_${index}`,
      source: 'local_graph',
      kind: hypothesis.kind,
      classification: 'hypothesis',
      severity: hypothesis.severity,
      confidence: hypothesis.confidence,
      summary: hypothesis.evidence,
      ...(dossier.totalWaitTimeMs > 0 && index === 0
        ? { metrics: [{ label: 'observed wait', value: dossier.totalWaitTimeMs, unit: 'ms' }] }
        : {}),
    })),
  );
  const peers = dossier.evidence.peerComparison;
  if (
    peers?.status === 'ready' &&
    peers.selectedDurationMs != null &&
    peers.medianDurationMs != null &&
    peers.slowdownRatio != null
  ) {
    findings.push({
      id: 'peer_baseline',
      source: 'peer_comparison',
      kind: 'same_name_peer_slowdown',
      classification: 'observation',
      severity: peers.slowdownRatio >= 2 ? 'high' : peers.slowdownRatio >= 1.25 ? 'medium' : 'low',
      confidence: peers.truncated ? 'low' : peers.sampleCount >= 4 ? 'high' : 'medium',
      summary: `${dossier.selectedSpan.name} took ${formatRatio(peers.slowdownRatio)}× the retained same-name peer median.`,
      metrics: [
        { label: 'selected duration', value: peers.selectedDurationMs, unit: 'ms' },
        { label: 'peer median', value: peers.medianDurationMs, unit: 'ms' },
        { label: 'slowdown', value: peers.slowdownRatio, unit: '×' },
        ...(peers.percentile == null
          ? []
          : [{ label: 'selected percentile', value: peers.percentile, unit: '%' }]),
      ],
    });
  }
  return findings;
}

/** Builds a compact inspectable plan whose evidence ids point at retained findings. */
function buildSteps(
  dossier: TraceSpanInvestigationDossier,
  findings: readonly TraceAnalysisFinding[],
): TraceAnalysisPlanStep[] {
  const localEvidenceIds = findings
    .filter((finding) => finding.source === 'local_graph')
    .map((finding) => finding.id);
  const peerEvidenceIds = findings
    .filter((finding) => finding.source === 'peer_comparison')
    .map((finding) => finding.id);
  return [
    {
      id: 'local_evidence',
      label: 'Inspect bounded local evidence',
      status: 'completed',
      summary: `Inspected ${dossier.inspectedSpanCount} exact loaded span${dossier.inspectedSpanCount === 1 ? '' : 's'}.`,
      evidenceIds: localEvidenceIds,
    },
    {
      id: 'peer_baseline',
      label: 'Compare same-name peers',
      status: peerEvidenceIds.length > 0 ? 'completed' : 'unavailable',
      ...(peerEvidenceIds.length > 0
        ? { summary: 'Compared finite completed same-name peers under explicit bounds.' }
        : { limitation: 'A usable same-name peer baseline is unavailable.' }),
      evidenceIds: peerEvidenceIds,
    },
    {
      id: 'causal_chain',
      label: 'Inspect bounded causal chain',
      status: dossier.causalChain.length > 1 ? 'completed' : 'unavailable',
      ...(dossier.causalChain.length > 1
        ? { summary: `Retained ${dossier.causalChain.length} causal-chain observations.` }
        : { limitation: 'No stronger local causal chain was observed.' }),
      evidenceIds: localEvidenceIds,
    },
  ];
}

/** Suggests only existing allowlisted commands and never executes them. */
function buildActions(dossier: TraceSpanInvestigationDossier): TraceAnalysisAction[] {
  const spanArgs = {
    spanId: dossier.selectedSpan.spanId,
    ...(dossier.selectedSpan.spanSelector === undefined
      ? {}
      : { spanSelector: dossier.selectedSpan.spanSelector }),
  };
  return [
    {
      id: 'zoom_selected',
      commandId: 'tracevis.trace.zoomToSpan',
      args: spanArgs,
      label: 'Zoom to selected span',
    },
    {
      id: 'inspect_dependencies',
      commandId: 'tracevis.trace.getDependencyPaths',
      args: spanArgs,
      label: 'Inspect dependency paths',
    },
    {
      id: 'inspect_critical_path',
      commandId: 'tracevis.trace.getCriticalPath',
      args: spanArgs,
      label: 'Inspect critical path',
    },
  ];
}

/** Makes partial or cyclic evidence explicit without exposing graph internals. */
function buildLimitations(dossier: TraceSpanInvestigationDossier): string[] {
  const limitations: string[] = [];
  if (dossier.truncated) {
    limitations.push('The bounded local investigation omitted additional causal evidence.');
  }
  if (dossier.cycleDetected) {
    limitations.push('A dependency cycle ended the retained causal-chain traversal.');
  }
  if (dossier.evidence.peerComparison?.status !== 'ready') {
    limitations.push('A usable same-name peer baseline is unavailable.');
  } else if (dossier.evidence.peerComparison.truncated) {
    limitations.push('The same-name peer comparison is a bounded partial sample.');
  }
  return limitations;
}

/** Formats a finite ratio without implying more precision than the bounded evidence supports. */
function formatRatio(value: number): string {
  return value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

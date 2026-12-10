import { describe, expect, it } from 'vitest';

import { buildTraceWhySlowAnalysisSession } from './trace-why-slow-analysis';

import type { TraceSpanInvestigationDossier } from '../trace-graph/trace-span-investigation-dossier';

describe('bounded why-slow analysis sessions', () => {
  it('projects local hypotheses, a peer baseline, plan steps, and allowlisted actions', () => {
    const session = buildTraceWhySlowAnalysisSession({
      sessionId: 'analysis_1',
      generation: 1,
      sourceKind: 'chrome-trace',
      engineRevision: 7,
      graphRevision: 3,
      dossier: createDossier(),
    });

    expect(session).toMatchObject({
      status: 'completed',
      scope: {
        sourceKind: 'chrome-trace',
        engineRevision: 7,
        graphRevision: 3,
        selectedSpanId: 'selected',
        spanSelector: 'candidate:3:2',
      },
      steps: [
        { id: 'local_evidence', status: 'completed' },
        { id: 'peer_baseline', status: 'completed', evidenceIds: ['peer_baseline'] },
        { id: 'causal_chain', status: 'completed' },
      ],
      findings: [
        {
          id: 'selected_timing',
          source: 'local_graph',
          kind: 'selected_span_timing',
          classification: 'observation',
        },
        { id: 'local_0', source: 'local_graph', kind: 'incoming_dependency_wait' },
        {
          id: 'peer_baseline',
          source: 'peer_comparison',
          kind: 'same_name_peer_slowdown',
          severity: 'high',
        },
      ],
      actions: [
        { commandId: 'tracevis.trace.zoomToSpan' },
        { commandId: 'tracevis.trace.getDependencyPaths' },
        { commandId: 'tracevis.trace.getCriticalPath' },
      ],
    });
    expect(JSON.stringify(session)).not.toContain('spanRef');
  });

  it('reports unavailable peer evidence and bounded traversal limitations honestly', () => {
    const dossier = createDossier();
    const session = buildTraceWhySlowAnalysisSession({
      sessionId: 'analysis_2',
      generation: 2,
      sourceKind: 'chrome-trace',
      engineRevision: 8,
      dossier: {
        ...dossier,
        causalChain: dossier.causalChain.slice(0, 1),
        truncated: true,
        cycleDetected: true,
        evidence: { ...dossier.evidence, peerComparison: undefined },
      },
    });

    expect(session).toMatchObject({
      status: 'completed',
      steps: [
        { id: 'local_evidence', status: 'completed' },
        { id: 'peer_baseline', status: 'unavailable' },
        { id: 'causal_chain', status: 'unavailable' },
      ],
      truncated: { findings: true, limitations: true },
    });
    expect(session?.limitations).toEqual(
      expect.arrayContaining([
        expect.stringContaining('omitted additional'),
        expect.stringContaining('cycle'),
        expect.stringContaining('peer baseline'),
      ]),
    );
  });
});

/** Builds one complete scalar-only dossier fixture. */
function createDossier(): TraceSpanInvestigationDossier {
  const selectedSpan = {
    spanId: 'selected',
    spanSelector: 'candidate:3:2',
    name: 'render frame',
    processName: 'renderer',
    threadId: 'main',
    startTimeMs: 10,
    endTimeMs: 30,
    durationMs: 20,
  };
  return {
    version: 1,
    selectedSpan,
    evidence: {
      version: 1,
      selectedSpan,
      children: [],
      incomingDependencies: [],
      outgoingDependencies: [],
      timing: {
        durationMs: 20,
        inboundWaitMs: 4,
        outboundWaitMs: 0,
      },
      peerComparison: {
        status: 'ready',
        sampleCount: 5,
        evaluatedRowCount: 6,
        filteredPeerCount: 0,
        invalidPeerCount: 0,
        truncated: false,
        selectedDurationMs: 20,
        medianDurationMs: 8,
        p95DurationMs: 11,
        percentile: 100,
        slowdownRatio: 2.5,
      },
      signals: [],
      truncated: { children: false, incomingDependencies: false, outgoingDependencies: false },
    },
    causalChain: [
      {
        span: selectedSpan,
        relationship: 'selected',
        isCrossProcess: false,
        visibility: { state: 'visible', isFiltered: false, filterCategories: [] },
      },
      {
        span: { ...selectedSpan, spanId: 'parent', name: 'prepare frame' },
        relationship: 'incoming_dependency',
        dependencyId: 'parent-selected',
        waitTimeMs: 4,
        isCrossProcess: false,
        visibility: { state: 'visible', isFiltered: false, filterCategories: [] },
      },
    ],
    hypotheses: [
      {
        kind: 'incoming_dependency_wait',
        severity: 'medium',
        confidence: 'high',
        evidence: 'Observed 4 ms of incoming dependency wait.',
      },
    ],
    totalWaitTimeMs: 4,
    crossProcessHopCount: 0,
    inspectedSpanCount: 2,
    maxDepth: 4,
    truncated: false,
    cycleDetected: false,
  };
}

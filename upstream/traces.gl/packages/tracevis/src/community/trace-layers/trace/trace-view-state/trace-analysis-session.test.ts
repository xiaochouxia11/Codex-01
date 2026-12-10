import { describe, expect, it } from 'vitest';

import {
  advanceTraceAnalysisSessionSnapshot,
  createTraceAnalysisSessionSnapshot,
  markTraceAnalysisSessionStale,
  markTraceAnalysisSessionSuperseded,
  MAX_TRACE_ANALYSIS_ACTION_COUNT,
  MAX_TRACE_ANALYSIS_FINDING_COUNT,
  MAX_TRACE_ANALYSIS_LIMITATION_COUNT,
  MAX_TRACE_ANALYSIS_PLAN_STEP_COUNT,
  normalizeTraceAnalysisSessionSnapshot,
} from './trace-analysis-session';

import type {
  CreateTraceAnalysisSessionSnapshotOptions,
  TraceAnalysisFinding,
  TraceAnalysisPlanStep,
} from './trace-analysis-session';

describe('trace analysis session snapshots', () => {
  it('creates and advances one immutable bounded running session', () => {
    const initial = createTraceAnalysisSessionSnapshot(createOptions());
    expect(initial).toMatchObject({
      version: 1,
      sessionId: 'analysis_1',
      generation: 1,
      status: 'running',
      steps: [{ id: 'local_evidence', status: 'running', evidenceIds: [] }],
      findings: [],
      actions: [],
      limitations: [],
      truncated: { steps: false, findings: false, actions: false, limitations: false },
    });

    const finding = createFinding('wait_1');
    const next = advanceTraceAnalysisSessionSnapshot(initial!, {
      expectedGeneration: 1,
      status: 'completed',
      steps: [
        {
          id: 'local_evidence',
          label: 'Local evidence',
          status: 'completed',
          summary: 'Observed one bounded wait.',
          evidenceIds: [finding.id],
        },
      ],
      findings: [finding],
      actions: [
        {
          id: 'inspect_wait',
          commandId: 'tracevis.trace.followEvidence',
          args: { spanId: 'span-1', depth: 2 },
          label: 'Inspect the bounded wait',
        },
      ],
    });
    expect(next).toMatchObject({
      status: 'completed',
      findings: [{ id: 'wait_1', metrics: [{ label: 'wait', value: 12, unit: 'ms' }] }],
      actions: [{ id: 'inspect_wait', args: { spanId: 'span-1', depth: 2 } }],
    });
    expect(initial).toMatchObject({ status: 'running', findings: [], actions: [] });
    expect(advanceTraceAnalysisSessionSnapshot(next!, { expectedGeneration: 1 })).toBeNull();
  });

  it('marks exact sessions stale or superseded without reopening them', () => {
    const initial = createTraceAnalysisSessionSnapshot(createOptions())!;
    const stale = markTraceAnalysisSessionStale(initial);
    const superseded = markTraceAnalysisSessionSuperseded(initial);

    expect(stale).toMatchObject({
      status: 'stale',
      limitations: ['The mounted trace source or selected span changed.'],
    });
    expect(superseded).toMatchObject({
      status: 'superseded',
      limitations: ['A newer explicit analysis session replaced this session.'],
    });
    expect(advanceTraceAnalysisSessionSnapshot(stale!, { expectedGeneration: 1 })).toBeNull();
    expect(advanceTraceAnalysisSessionSnapshot(superseded!, { expectedGeneration: 1 })).toBeNull();
  });

  it('retains the terminal reason when earlier limitations already fill the bound', () => {
    const initial = createTraceAnalysisSessionSnapshot({
      ...createOptions(),
      limitations: Array.from(
        { length: MAX_TRACE_ANALYSIS_LIMITATION_COUNT },
        (_, index) => 'Existing limitation ' + index,
      ),
    })!;

    const stale = markTraceAnalysisSessionStale(initial);

    expect(stale?.limitations).toHaveLength(MAX_TRACE_ANALYSIS_LIMITATION_COUNT);
    expect(stale?.limitations[0]).toBe('The mounted trace source or selected span changed.');
    expect(stale?.truncated.limitations).toBe(true);
  });

  it('bounds scalar collections and preserves honest truncation flags', () => {
    const steps = Array.from({ length: MAX_TRACE_ANALYSIS_PLAN_STEP_COUNT + 1 }, (_, index) =>
      createStep(`step_${index}`),
    );
    const findings = Array.from({ length: MAX_TRACE_ANALYSIS_FINDING_COUNT + 1 }, (_, index) =>
      createFinding(`finding_${index}`),
    );
    const actions = Array.from({ length: MAX_TRACE_ANALYSIS_ACTION_COUNT + 1 }, (_, index) => ({
      id: `action_${index}`,
      commandId: 'tracevis.trace.followEvidence',
      args: { spanId: 'span-1' },
      label: `Action ${index}`,
    }));
    const limitations = Array.from(
      { length: MAX_TRACE_ANALYSIS_LIMITATION_COUNT + 1 },
      (_, index) => `Limitation ${index}`,
    );
    const snapshot = createTraceAnalysisSessionSnapshot({
      ...createOptions(),
      steps,
      findings,
      actions,
      limitations,
    });

    expect(snapshot).toMatchObject({
      steps: expect.arrayContaining([expect.objectContaining({ id: 'step_0' })]),
      truncated: { steps: true, findings: true, actions: true, limitations: true },
    });
    expect(snapshot?.steps).toHaveLength(MAX_TRACE_ANALYSIS_PLAN_STEP_COUNT);
    expect(snapshot?.findings).toHaveLength(MAX_TRACE_ANALYSIS_FINDING_COUNT);
    expect(snapshot?.actions).toHaveLength(MAX_TRACE_ANALYSIS_ACTION_COUNT);
    expect(snapshot?.limitations).toHaveLength(MAX_TRACE_ANALYSIS_LIMITATION_COUNT);
  });

  it('rejects malformed identities, private extensions, nonfinite metrics, and hostile JSON', () => {
    expect(
      createTraceAnalysisSessionSnapshot({
        ...createOptions(),
        sessionId: ' analysis_1',
      }),
    ).toBeNull();
    expect(
      createTraceAnalysisSessionSnapshot({
        ...createOptions(),
        scope: { ...createOptions().scope, selectedSpanId: 'span\nprivate' },
      }),
    ).toBeNull();
    expect(
      createTraceAnalysisSessionSnapshot({
        ...createOptions(),
        findings: [
          {
            ...createFinding('bad_metric'),
            metrics: [{ label: 'wait', value: Number.NaN }],
          },
        ],
      }),
    ).toBeNull();
    expect(
      createTraceAnalysisSessionSnapshot({
        ...createOptions(),
        limitations: ['x'.repeat(513)],
      }),
    ).toBeNull();
    expect(
      createTraceAnalysisSessionSnapshot({
        ...createOptions(),
        actions: [
          {
            id: 'bad_action',
            commandId: 'tracevis.trace.followEvidence',
            args: { callback: () => undefined },
            label: 'Bad action',
          },
        ],
      } as unknown as CreateTraceAnalysisSessionSnapshotOptions),
    ).toBeNull();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(
      createTraceAnalysisSessionSnapshot({
        ...createOptions(),
        actions: [
          {
            id: 'cyclic_action',
            commandId: 'tracevis.trace.followEvidence',
            args: cyclic,
            label: 'Cyclic action',
          },
        ],
      } as unknown as CreateTraceAnalysisSessionSnapshotOptions),
    ).toBeNull();
    expect(
      normalizeTraceAnalysisSessionSnapshot({
        ...createTraceAnalysisSessionSnapshot(createOptions()),
        traceGraph: { private: true },
      }),
    ).toBeNull();
  });
});

/** Creates one valid minimum running-session input. */
function createOptions(): CreateTraceAnalysisSessionSnapshotOptions {
  return {
    sessionId: 'analysis_1',
    generation: 1,
    scope: {
      sourceKind: 'synthetic-runtime',
      engineRevision: 7,
      graphRevision: 3,
      selectedSpanId: 'span-1',
      spanSelector: 'selector-1',
    },
    steps: [createStep('local_evidence')],
  };
}

/** Creates one valid bounded query-plan step. */
function createStep(id: string): TraceAnalysisPlanStep {
  return {
    id,
    label: 'Local evidence',
    status: 'running',
    evidenceIds: [],
  };
}

/** Creates one valid bounded scalar finding. */
function createFinding(id: string): TraceAnalysisFinding {
  return {
    id,
    source: 'trace',
    kind: 'incoming_wait',
    severity: 'medium',
    confidence: 'high',
    summary: 'Observed one bounded wait.',
    metrics: [{ label: 'wait', value: 12, unit: 'ms' }],
  };
}

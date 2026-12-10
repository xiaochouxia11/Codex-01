import { describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from './trace-graph-test-fixtures';
import { buildTraceSpanInvestigationDossier } from './trace-span-investigation-dossier';

import type { SpanRef, TraceSpanId } from './trace-types';

describe('bounded trace span investigation dossiers', () => {
  it('follows exact multi-hop upstream waits across processes without decoding private data', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'main',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    const blocker = createBlockForProcess({
      spanId: 'remote-blocker',
      processId: 'rank-b',
      threadId: 'worker',
      startTimeMs: 5,
      endTimeMs: 65,
    });
    const upstream = createBlockForProcess({
      spanId: 'upstream',
      processId: 'rank-b',
      threadId: 'worker',
      startTimeMs: 5,
      endTimeMs: 35,
    });
    selected.userData = { token: 'must-not-be-decoded' };
    blocker.userData = { signedUrl: 'must-not-be-decoded' };
    const remoteWait = createCrossProcessDependency(
      'remote-wait',
      'remote-endpoint',
      blocker.spanId,
      selected.spanId,
      1,
      0,
      'rpc',
    );
    remoteWait.waitTimeMs = 35;
    const upstreamWait = createSameProcessDependency(
      'upstream-wait',
      upstream.spanId,
      blocker.spanId,
    );
    upstreamWait.waitTimeMs = 12;
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'main',
            spans: [selected],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'worker',
            spans: [blocker, upstream],
            sameProcessDependencies: [upstreamWait],
          }),
        ],
        [remoteWait],
      ),
    );
    const getSpanDetailSource = vi.spyOn(traceGraph, 'getSpanDetailSource');
    const getSpanUserData = vi.spyOn(traceGraph, 'getSpanUserData');
    const getDependencySource = vi.spyOn(traceGraph, 'getDependencySource');

    const dossier = buildTraceSpanInvestigationDossier({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
      getSpanSelector: (spanRef) => `candidate:9:${String(spanRef)}`,
    });

    expect(dossier).toMatchObject({
      version: 1,
      selectedSpan: { spanId: 'selected', spanSelector: expect.stringMatching(/^candidate:9:/) },
      causalChain: [
        { relationship: 'selected', span: { spanId: 'selected' }, isCrossProcess: false },
        {
          relationship: 'incoming_dependency',
          span: { spanId: 'remote-blocker' },
          dependencyId: 'remote-wait',
          waitTimeMs: 35,
          isCrossProcess: true,
        },
        {
          relationship: 'incoming_dependency',
          span: { spanId: 'upstream' },
          dependencyId: 'upstream-wait',
          waitTimeMs: 12,
          isCrossProcess: false,
        },
      ],
      totalWaitTimeMs: 47,
      crossProcessHopCount: 1,
      inspectedSpanCount: 3,
      maxDepth: 4,
      truncated: false,
      cycleDetected: false,
    });
    expect(dossier?.hypotheses.map((hypothesis) => hypothesis.kind)).toEqual([
      'incoming_dependency_wait',
      'cross_process_wait',
    ]);
    expect(getSpanDetailSource).not.toHaveBeenCalled();
    expect(getSpanUserData).not.toHaveBeenCalled();
    expect(getDependencySource).not.toHaveBeenCalled();
    expect(JSON.stringify(dossier)).not.toContain('must-not-be-decoded');
    expect(JSON.stringify(dossier)).not.toContain('spanRef');
  });

  it('compares an explicitly requested dossier anchor once without rescanning later causal hops', () => {
    const selected = createBlockForProcess({
      spanId: 'selected-peer',
      processId: 'rank-a',
      threadId: 'main',
      name: 'repeated operation',
      startTimeMs: 0,
      endTimeMs: 90,
    });
    const blocker = createBlockForProcess({
      spanId: 'blocking-peer',
      processId: 'rank-a',
      threadId: 'main',
      name: 'repeated operation',
      startTimeMs: 0,
      endTimeMs: 40,
    });
    const upstream = createBlockForProcess({
      spanId: 'upstream-peer',
      processId: 'rank-a',
      threadId: 'main',
      name: 'repeated operation',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const blockerDependency = createSameProcessDependency(
      'blocking-peer-dependency',
      blocker.spanId,
      selected.spanId,
    );
    blockerDependency.waitTimeMs = 25;
    const upstreamDependency = createSameProcessDependency(
      'upstream-peer-dependency',
      upstream.spanId,
      blocker.spanId,
    );
    upstreamDependency.waitTimeMs = 12;
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'main',
            spans: [selected, blocker, upstream],
            sameProcessDependencies: [blockerDependency, upstreamDependency],
          }),
        ],
        [],
      ),
    );
    const spanRef = traceGraph.getSpanRefById(selected.spanId)!;
    const statusReads = vi.spyOn(traceGraph, 'getSpanStatus');

    const ordinaryDossier = buildTraceSpanInvestigationDossier({ traceGraph, spanRef });

    expect(ordinaryDossier?.evidence).not.toHaveProperty('peerComparison');
    expect(statusReads).not.toHaveBeenCalled();

    const peerDossier = buildTraceSpanInvestigationDossier({
      traceGraph,
      spanRef,
      includePeerComparison: true,
      getSpanSelector: (candidateRef) => `candidate:7:${String(candidateRef)}`,
    });

    expect(peerDossier).toMatchObject({
      inspectedSpanCount: 3,
      evidence: {
        peerComparison: {
          status: 'ready',
          sampleCount: 2,
          selectedDurationMs: 90,
          medianDurationMs: 25,
          p95DurationMs: 38.5,
          percentile: 100,
          slowdownRatio: 3.6,
          fasterPeer: {
            spanId: 'upstream-peer',
            spanSelector: expect.stringMatching(/^candidate:7:/),
          },
        },
      },
    });
    expect(statusReads).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(peerDossier)).not.toContain('spanRef');
  });

  it('ignores topological parents as blockers and follows dominating children to real waits', () => {
    const parent = createBlockForProcess({
      spanId: 'parent',
      processId: 'rank-a',
      threadId: 'main',
      startTimeMs: 0,
      endTimeMs: 200,
    });
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'main',
      startTimeMs: 20,
      endTimeMs: 120,
    });
    const child = createBlockForProcess({
      spanId: 'dominant-child',
      processId: 'rank-a',
      threadId: 'main',
      startTimeMs: 25,
      endTimeMs: 105,
    });
    const blocker = createBlockForProcess({
      spanId: 'child-blocker',
      processId: 'rank-b',
      threadId: 'worker',
    });
    const parentEdge = createSameProcessDependency(
      'topology-parent',
      parent.spanId,
      selected.spanId,
      ['PARENT'],
    );
    parentEdge.waitTimeMs = 90;
    const childEdge = createSameProcessDependency('topology-child', selected.spanId, child.spanId, [
      'PARENT',
    ]);
    const blockerEdge = createCrossProcessDependency(
      'real-wait',
      'real-wait-endpoint',
      blocker.spanId,
      child.spanId,
      1,
      0,
      'rpc',
    );
    blockerEdge.waitTimeMs = 25;
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'main',
            spans: [parent, selected, child],
            sameProcessDependencies: [parentEdge, childEdge],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'worker',
            spans: [blocker],
          }),
        ],
        [blockerEdge],
      ),
    );

    const dossier = buildTraceSpanInvestigationDossier({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
    });

    expect(dossier?.causalChain).toMatchObject([
      { relationship: 'selected', span: { spanId: 'selected' } },
      { relationship: 'dominating_child', span: { spanId: 'dominant-child' }, durationShare: 0.8 },
      { relationship: 'incoming_dependency', span: { spanId: 'child-blocker' }, waitTimeMs: 25 },
    ]);
    expect(dossier?.hypotheses.map((hypothesis) => hypothesis.kind)).toContain('dominant_child');
    expect(dossier?.totalWaitTimeMs).toBe(25);
  });

  it('uses one active alternate timing projection for every dominant-child candidate', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'main',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    selected.timings.mean = {
      status: 'finished',
      startTimeMs: 0,
      endTimeMs: 100,
      durationMs: 100,
      durationMsAsString: '100ms',
    };
    const primaryHeavyChild = createBlockForProcess({
      spanId: 'primary-heavy-child',
      processId: 'rank-a',
      threadId: 'main',
      startTimeMs: 0,
      endTimeMs: 90,
    });
    primaryHeavyChild.timings.mean = {
      status: 'finished',
      startTimeMs: 0,
      endTimeMs: 10,
      durationMs: 10,
      durationMsAsString: '10ms',
    };
    const missingMeanChild = createBlockForProcess({
      spanId: 'missing-mean-child',
      processId: 'rank-a',
      threadId: 'main',
      startTimeMs: 0,
      endTimeMs: 80,
    });
    const meanHeavyChild = createBlockForProcess({
      spanId: 'mean-heavy-child',
      processId: 'rank-a',
      threadId: 'main',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    meanHeavyChild.timings.mean = {
      status: 'finished',
      startTimeMs: 0,
      endTimeMs: 75,
      durationMs: 75,
      durationMsAsString: '75ms',
    };
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'main',
            spans: [selected, primaryHeavyChild, missingMeanChild, meanHeavyChild],
            sameProcessDependencies: [primaryHeavyChild, missingMeanChild, meanHeavyChild].map(
              (child) =>
                createSameProcessDependency(
                  `parent-${String(child.spanId)}`,
                  selected.spanId,
                  child.spanId,
                  ['PARENT'],
                ),
            ),
          }),
        ],
        [],
      ),
    );

    const dossier = buildTraceSpanInvestigationDossier({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
      timingKey: 'mean',
      maxDepth: 2,
    });

    expect(dossier?.causalChain).toMatchObject([
      { relationship: 'selected', span: { spanId: 'selected', durationMs: 100 } },
      {
        relationship: 'dominating_child',
        span: { spanId: 'mean-heavy-child', durationMs: 75 },
        durationShare: 0.75,
      },
    ]);
  });

  it('keeps duplicated stable span identifiers distinct through exact graph-owned refs', () => {
    const selected = createBlockForProcess({
      spanId: 'duplicate',
      processId: 'rank-a',
      threadId: 'main',
      name: 'selected duplicate',
    });
    const blocker = createBlockForProcess({
      spanId: 'duplicate',
      processId: 'rank-b',
      threadId: 'worker',
      name: 'blocking duplicate',
    });
    const dependency = createCrossProcessDependency(
      'duplicate-edge',
      'duplicate-endpoint',
      blocker.spanId,
      selected.spanId,
      1,
      0,
      'rpc',
    );
    dependency.waitTimeMs = 8;
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'main',
            spans: [selected],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'worker',
            spans: [blocker],
          }),
        ],
        [dependency],
      ),
    );
    const selectedSpanRef = traceGraph.getProcessScopedSpanRef(
      traceGraph.getProcessRefs()[0]!,
      selected.spanId,
    )!;

    const dossier = buildTraceSpanInvestigationDossier({
      traceGraph,
      spanRef: selectedSpanRef,
      getSpanSelector: (spanRef) => `candidate:4:${String(spanRef)}`,
    });

    expect(dossier).toMatchObject({
      causalChain: [
        { span: { spanId: 'duplicate', name: 'selected duplicate' } },
        { span: { spanId: 'duplicate', name: 'blocking duplicate' } },
      ],
      cycleDetected: false,
      inspectedSpanCount: 2,
    });
    expect(dossier?.causalChain[0]?.span.spanSelector).not.toBe(
      dossier?.causalChain[1]?.span.spanSelector,
    );
  });

  it('caps depth explicitly and detects cycles by exact span refs', () => {
    const spans = ['first', 'second', 'third'].map((spanId) =>
      createBlockForProcess({
        spanId,
        processId: 'rank-a',
        threadId: 'main',
        startTimeMs: 0,
        endTimeMs: 10,
      }),
    );
    const edges = [
      createSameProcessDependency('second-first', spans[1]!.spanId, spans[0]!.spanId),
      createSameProcessDependency('third-second', spans[2]!.spanId, spans[1]!.spanId),
      createSameProcessDependency('first-third', spans[0]!.spanId, spans[2]!.spanId),
    ];
    edges.forEach((edge, index) => {
      edge.waitTimeMs = 10 - index;
    });
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'main',
            spans,
            sameProcessDependencies: edges,
          }),
        ],
        [],
      ),
    );
    const spanRef = traceGraph.getSpanRefById('first' as TraceSpanId)!;

    expect(buildTraceSpanInvestigationDossier({ traceGraph, spanRef, maxDepth: 8 })).toMatchObject({
      causalChain: { length: 3 },
      inspectedSpanCount: 3,
      cycleDetected: true,
    });
    expect(buildTraceSpanInvestigationDossier({ traceGraph, spanRef, maxDepth: 2 })).toMatchObject({
      causalChain: { length: 2 },
      maxDepth: 2,
      truncated: true,
    });
    expect(
      buildTraceSpanInvestigationDossier({ traceGraph, spanRef, maxDepth: 200 }),
    ).toMatchObject({ maxDepth: 8 });
    expect(buildTraceSpanInvestigationDossier({ traceGraph, spanRef: 999_999 as SpanRef })).toBe(
      null,
    );
  });

  it('reports hidden causal spans through safe graph-owned filter categories only', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'main',
      name: 'keep selected',
    });
    const blocker = createBlockForProcess({
      spanId: 'hidden-blocker',
      processId: 'rank-a',
      threadId: 'main',
      name: 'private operation',
    });
    const dependency = createSameProcessDependency('hidden-edge', blocker.spanId, selected.spanId);
    dependency.waitTimeMs = 5;
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'main',
            spans: [selected, blocker],
            sameProcessDependencies: [dependency],
          }),
        ],
        [],
      ),
      { spanSearchFilters: ['keep'] },
    );

    const dossier = buildTraceSpanInvestigationDossier({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
    });

    expect(dossier?.causalChain[1]).toMatchObject({
      span: { spanId: 'hidden-blocker' },
      visibility: { state: 'filtered', isFiltered: true, filterCategories: ['search'] },
    });
    expect(dossier?.hypotheses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'hidden_dependency',
          confidence: 'high',
          span: {
            spanId: 'hidden-blocker',
            name: 'private operation',
            processName: 'rank-a',
            threadId: 'main',
            startTimeMs: 0,
            endTimeMs: 1,
            durationMs: 1,
          },
        }),
      ]),
    );
  });

  it('returns conservative no-cause evidence for spans with no positive causal neighbors', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'main',
    });
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'main',
            spans: [selected],
          }),
        ],
        [],
      ),
    );

    expect(
      buildTraceSpanInvestigationDossier({
        traceGraph,
        spanRef: traceGraph.getSpanRefById(selected.spanId)!,
      }),
    ).toMatchObject({
      causalChain: { length: 1 },
      hypotheses: [{ kind: 'no_clear_causal_chain', confidence: 'high', severity: 'low' }],
      totalWaitTimeMs: 0,
      crossProcessHopCount: 0,
    });
  });
});

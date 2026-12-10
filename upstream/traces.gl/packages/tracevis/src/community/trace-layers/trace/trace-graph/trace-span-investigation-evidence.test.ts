import { describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from './trace-graph-test-fixtures';
import { buildTraceSpanInvestigationEvidence } from './trace-span-investigation-evidence';

import type { TraceSpanId } from './trace-types';

describe('trace span investigation evidence', () => {
  it('builds bounded safe evidence for dependency wait and child-dominated spans', () => {
    const parent = createBlockForProcess({
      spanId: 'parent',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'selected-op',
      startTimeMs: 20,
      endTimeMs: 80,
    });
    const child = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 25,
      endTimeMs: 75,
    });
    const predecessor = createBlockForProcess({
      spanId: 'predecessor',
      processId: 'rank-b',
      threadId: 'thread-b',
      startTimeMs: 0,
      endTimeMs: 20,
    });
    const parentDependency = createSameProcessDependency(
      'parent-selected',
      parent.spanId,
      selected.spanId,
      ['PARENT'],
    );
    const childDependency = createSameProcessDependency(
      'selected-child',
      selected.spanId,
      child.spanId,
      ['PARENT'],
    );
    const crossDependency = createCrossProcessDependency(
      'cross-selected',
      'cross-endpoint',
      predecessor.spanId,
      selected.spanId,
      1,
      0,
      'rpc',
    );
    crossDependency.waitTimeMs = 30;
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [parent, selected, child],
            sameProcessDependencies: [parentDependency, childDependency],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'thread-b',
            spans: [predecessor],
          }),
        ],
        [crossDependency],
      ),
    );
    const selectedSpanRef = traceGraph.getSpanRefById('selected' as TraceSpanId);

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: selectedSpanRef!,
      getSpanSelector: (spanRef) => `candidate:7:${String(spanRef)}`,
    });

    expect(evidence).toMatchObject({
      version: 1,
      selectedSpan: {
        spanId: 'selected',
        name: 'selected-op',
        processName: 'rank-a',
        threadId: 'thread-a',
        durationMs: 60,
      },
      parent: { spanId: 'parent', durationMs: 100 },
      children: [{ spanId: 'child', durationMs: 50 }],
      timing: {
        durationMs: 60,
        parentDurationShare: 0.6,
        longestChildDurationMs: 50,
        inboundWaitMs: 30,
      },
    });
    expect(evidence?.signals.map((signal) => signal.kind)).toEqual(
      expect.arrayContaining([
        'waiting_on_incoming_dependency',
        'cross_process_wait',
        'dominated_by_child',
      ]),
    );
    expect(JSON.stringify(evidence)).not.toContain('spanRef');
    expect(evidence?.incomingDependencies).toEqual(
      expect.arrayContaining([expect.objectContaining({ dependencyId: 'cross-selected' })]),
    );
    expect(evidence?.selectedSpan.spanSelector).toBe(`candidate:7:${String(selectedSpanRef)}`);
    expect(evidence?.parent?.spanSelector).toBe(
      `candidate:7:${String(traceGraph.getSpanRefById(parent.spanId))}`,
    );
    expect(evidence?.children[0]?.spanSelector).toBe(
      `candidate:7:${String(traceGraph.getSpanRefById(child.spanId))}`,
    );
    expect(
      evidence?.incomingDependencies.find(
        (dependency) => dependency.dependencyId === 'cross-selected',
      )?.peerSpan.spanSelector,
    ).toBe(`candidate:7:${String(traceGraph.getSpanRefById(predecessor.spanId))}`);
  });

  it('orders bounded direct children by duration without changing dependency wait ranking', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    const shortChild = createBlockForProcess({
      spanId: 'short-child',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 10,
      endTimeMs: 20,
    });
    const longChild = createBlockForProcess({
      spanId: 'long-child',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 10,
      endTimeMs: 90,
    });
    const shortDependency = createSameProcessDependency(
      'short-dependency',
      selected.spanId,
      shortChild.spanId,
      ['PARENT'],
    );
    const longDependency = createSameProcessDependency(
      'long-dependency',
      selected.spanId,
      longChild.spanId,
      ['PARENT'],
    );
    shortDependency.waitTimeMs = 30;
    longDependency.waitTimeMs = 1;
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [selected, shortChild, longChild],
            sameProcessDependencies: [shortDependency, longDependency],
          }),
        ],
        [],
      ),
    );

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
    });

    expect(evidence?.children.map((child) => child.spanId)).toEqual(['long-child', 'short-child']);
    expect(evidence?.outgoingDependencies.map((dependency) => dependency.dependencyId)).toEqual([
      'short-dependency',
      'long-dependency',
    ]);
  });

  it('reads span and dependency summaries without materializing detail-sidecar objects', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'thread-a',
    });
    const predecessor = createBlockForProcess({
      spanId: 'predecessor',
      processId: 'rank-a',
      threadId: 'thread-a',
    });
    selected.userData = { privatePayload: 'must-not-be-decoded' };
    predecessor.userData = { privatePayload: 'must-not-be-decoded' };
    const dependency = createSameProcessDependency('incoming', predecessor.spanId, selected.spanId);
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [predecessor, selected],
            sameProcessDependencies: [dependency],
          }),
        ],
        [],
      ),
    );
    const getSpanDetailSource = vi.spyOn(traceGraph, 'getSpanDetailSource');
    const getSpanUserData = vi.spyOn(traceGraph, 'getSpanUserData');
    const getDependencySource = vi.spyOn(traceGraph, 'getDependencySource');

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
    });

    expect(evidence?.incomingDependencies).toHaveLength(1);
    expect(getSpanDetailSource).not.toHaveBeenCalled();
    expect(getSpanUserData).not.toHaveBeenCalled();
    expect(getDependencySource).not.toHaveBeenCalled();
    expect(JSON.stringify(evidence)).not.toContain('privatePayload');
  });

  it('classifies cross-process topology parents through the canonical graph predicate', () => {
    const parent = createBlockForProcess({
      spanId: 'parent',
      processId: 'rank-b',
      threadId: 'thread-b',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 10,
      endTimeMs: 90,
    });
    const child = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-b',
      threadId: 'thread-b',
      startTimeMs: 20,
      endTimeMs: 70,
    });
    const parentDependency = createCrossProcessDependency(
      'remote-parent',
      'remote-parent-endpoint',
      parent.spanId,
      selected.spanId,
      1,
      0,
      'parent',
    );
    const childDependency = createCrossProcessDependency(
      'remote-child',
      'remote-child-endpoint',
      selected.spanId,
      child.spanId,
      0,
      1,
      'parent',
    );
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [selected],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'thread-b',
            spans: [parent, child],
          }),
        ],
        [parentDependency, childDependency],
      ),
    );

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
    });

    expect(evidence?.parent?.spanId).toBe('parent');
    expect(evidence?.children.map((entry) => entry.spanId)).toEqual(['child']);
    expect(evidence?.incomingDependencies[0]?.isParent).toBe(true);
    expect(evidence?.outgoingDependencies[0]?.isParent).toBe(true);
  });

  it('reports omitted direct children displaced by higher-wait non-parent dependencies', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 0,
      endTimeMs: 50,
    });
    const successors = ['first', 'second', 'child'].map((spanId) =>
      createBlockForProcess({ spanId, processId: 'rank-a', threadId: 'thread-a' }),
    );
    const dependencies = successors.map((successor, index) => {
      const dependency = createSameProcessDependency(
        `outgoing-${successor.spanId}`,
        selected.spanId,
        successor.spanId,
        index === 2 ? ['parent'] : [],
      );
      dependency.waitTimeMs = 30 - index * 10;
      return dependency;
    });
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [selected, ...successors],
            sameProcessDependencies: dependencies,
          }),
        ],
        [],
      ),
    );

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
      dependencyLimit: 2,
    });

    expect(evidence?.children).toEqual([]);
    expect(evidence?.truncated.outgoingDependencies).toBe(true);
    expect(evidence?.truncated.children).toBe(true);
  });

  it('does not claim high wait severity when selected-span duration is unavailable', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'thread-a',
    });
    const predecessor = createBlockForProcess({
      spanId: 'predecessor',
      processId: 'rank-b',
      threadId: 'thread-b',
    });
    const dependency = createCrossProcessDependency(
      'remote-wait',
      'remote-wait-endpoint',
      predecessor.spanId,
      selected.spanId,
      1,
      0,
      'rpc',
    );
    dependency.waitTimeMs = 30;
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [selected],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'thread-b',
            spans: [predecessor],
          }),
        ],
        [dependency],
      ),
    );
    const selectedSpanRef = traceGraph.getSpanRefById(selected.spanId)!;
    const originalDuration = traceGraph.getSpanDurationMs.bind(traceGraph);
    vi.spyOn(traceGraph, 'getSpanDurationMs').mockImplementation((spanRef) =>
      spanRef === selectedSpanRef ? Number.NaN : originalDuration(spanRef),
    );

    const evidence = buildTraceSpanInvestigationEvidence({ traceGraph, spanRef: selectedSpanRef });

    expect(evidence?.timing.durationMs).toBeUndefined();
    expect(evidence?.signals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'waiting_on_incoming_dependency', severity: 'medium' }),
        expect.objectContaining({ kind: 'cross_process_wait', severity: 'medium' }),
      ]),
    );
  });

  it('uses the active representative timing without decoding span user data', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    selected.timings.mean = {
      status: 'finished',
      startTimeMs: 10,
      endTimeMs: 25,
      durationMs: 15,
      durationMsAsString: '15ms',
    };
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [selected],
          }),
        ],
        [],
      ),
    );
    const getSpanDetailSource = vi.spyOn(traceGraph, 'getSpanDetailSource');

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
      timingKey: 'mean',
    });

    expect(evidence?.selectedSpan).toMatchObject({
      startTimeMs: 10,
      endTimeMs: 25,
      durationMs: 15,
    });
    expect(evidence?.timing.durationMs).toBe(15);
    expect(getSpanDetailSource).not.toHaveBeenCalled();
  });

  it('caps dependency evidence and reports truncation without exposing raw data', () => {
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const predecessors = Array.from({ length: 4 }, (_, index) =>
      createBlockForProcess({
        spanId: `predecessor-${index}`,
        processId: 'rank-a',
        threadId: 'thread-a',
        startTimeMs: index,
        endTimeMs: index + 1,
      }),
    );
    const dependencies = predecessors.map((predecessor, index) => {
      const dependency = createSameProcessDependency(
        `incoming-${index}`,
        predecessor.spanId,
        selected.spanId,
      );
      dependency.waitTimeMs = index + 1;
      return dependency;
    });
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [...predecessors, selected],
            sameProcessDependencies: dependencies,
          }),
        ],
        [],
      ),
    );
    const selectedSpanRef = traceGraph.getSpanRefById('selected' as TraceSpanId);

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: selectedSpanRef!,
      dependencyLimit: 2,
    });

    expect(evidence?.incomingDependencies).toHaveLength(2);
    expect(evidence?.truncated.incomingDependencies).toBe(true);
    expect(evidence?.signals.map((signal) => signal.kind)).toContain('many_dependencies');
    expect(JSON.stringify(evidence)).not.toContain('userData');
  });

  it('prepares safe same-name peer evidence only when explicitly requested', () => {
    const selected = createBlockForProcess({
      spanId: 'selected-peer-anchor',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'same-operation',
      startTimeMs: 0,
      endTimeMs: 20,
    });
    const faster = createBlockForProcess({
      spanId: 'faster-peer',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'same-operation',
      startTimeMs: 0,
      endTimeMs: 5,
    });
    const slower = createBlockForProcess({
      spanId: 'slower-peer',
      processId: 'rank-b',
      threadId: 'thread-b',
      name: 'same-operation',
      startTimeMs: 0,
      endTimeMs: 40,
    });
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [selected, faster],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'thread-b',
            spans: [slower],
          }),
        ],
        [],
      ),
    );
    const selectedSpanRef = traceGraph.getSpanRefById(selected.spanId)!;

    const ordinaryEvidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: selectedSpanRef,
    });
    const peerEvidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: selectedSpanRef,
      includePeerComparison: true,
      getSpanSelector: (spanRef) => `revision:9:${String(spanRef)}`,
    });

    expect(ordinaryEvidence).not.toHaveProperty('peerComparison');
    expect(peerEvidence?.peerComparison).toMatchObject({
      status: 'ready',
      sampleCount: 2,
      evaluatedRowCount: 3,
      selectedDurationMs: 20,
      medianDurationMs: 22.5,
      p95DurationMs: 38.25,
      percentile: 50,
      fasterPeer: {
        spanId: 'faster-peer',
        spanSelector: `revision:9:${String(traceGraph.getSpanRefById(faster.spanId))}`,
      },
      slowerPeer: {
        spanId: 'slower-peer',
        spanSelector: `revision:9:${String(traceGraph.getSpanRefById(slower.spanId))}`,
      },
    });
    expect(JSON.stringify(peerEvidence)).not.toContain('spanRef');
    expect(JSON.stringify(peerEvidence)).not.toContain('userData');
  });

  it('falls back once to the selected primary timing for generic Chrome trace peer evidence', () => {
    const selected = createBlockForProcess({
      spanId: 'selected-primary',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'generic-operation',
      startTimeMs: 0,
      endTimeMs: 20,
    });
    const faster = createBlockForProcess({
      spanId: 'faster-primary',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'generic-operation',
      startTimeMs: 0,
      endTimeMs: 5,
    });
    const slower = createBlockForProcess({
      spanId: 'slower-primary',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'generic-operation',
      startTimeMs: 0,
      endTimeMs: 35,
    });
    faster.timings.latest = {
      status: 'finished',
      startTimeMs: 0,
      endTimeMs: 80,
      durationMs: 80,
      durationMsAsString: '80ms',
    };
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [selected, faster, slower],
          }),
        ],
        [],
      ),
    );

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
      timingKey: 'latest',
      includePeerComparison: true,
    });

    expect(evidence?.selectedSpan.durationMs).toBe(20);
    expect(evidence?.peerComparison).toMatchObject({
      status: 'ready',
      sampleCount: 2,
      invalidPeerCount: 0,
      selectedDurationMs: 20,
      medianDurationMs: 20,
      slowdownRatio: 1,
      fasterPeer: { spanId: 'faster-primary', durationMs: 5 },
      slowerPeer: { spanId: 'slower-primary', durationMs: 35 },
    });
  });

  it('preserves the active representative timing when explicitly preparing peer evidence', () => {
    const selected = createBlockForProcess({
      spanId: 'selected-representative',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'representative-operation',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    const peer = createBlockForProcess({
      spanId: 'representative-peer',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'representative-operation',
      startTimeMs: 0,
      endTimeMs: 200,
    });
    const missingRepresentative = createBlockForProcess({
      spanId: 'missing-representative-peer',
      processId: 'rank-a',
      threadId: 'thread-a',
      name: 'representative-operation',
      startTimeMs: 0,
      endTimeMs: 1,
    });
    selected.timings.mean = {
      status: 'finished',
      startTimeMs: 0,
      endTimeMs: 12,
      durationMs: 12,
      durationMsAsString: '12ms',
    };
    peer.timings.mean = {
      status: 'finished',
      startTimeMs: 0,
      endTimeMs: 4,
      durationMs: 4,
      durationMsAsString: '4ms',
    };
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [selected, peer, missingRepresentative],
          }),
        ],
        [],
      ),
    );

    const evidence = buildTraceSpanInvestigationEvidence({
      traceGraph,
      spanRef: traceGraph.getSpanRefById(selected.spanId)!,
      timingKey: 'mean',
      includePeerComparison: true,
    });

    expect(evidence?.selectedSpan.durationMs).toBe(12);
    expect(evidence?.peerComparison).toMatchObject({
      sampleCount: 1,
      invalidPeerCount: 1,
      selectedDurationMs: 12,
      medianDurationMs: 4,
      p95DurationMs: 4,
      slowdownRatio: 3,
      fasterPeer: { spanId: 'representative-peer', durationMs: 4 },
    });
    expect(evidence?.peerComparison?.fasterPeer).not.toHaveProperty('spanSelector');
  });

  it('returns null when the selected ref does not resolve', () => {
    const traceGraph = createRuntimeTraceGraph(buildJSONTrace([], []));

    expect(
      buildTraceSpanInvestigationEvidence({
        traceGraph,
        spanRef: 123 as never,
      }),
    ).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import { TraceGraph } from '../trace-graph/trace-graph';
import { createRuntimeTraceGraph } from '../trace-graph/trace-graph-test-fixtures';
import {
  createTraceCollapseRuntimeState,
  reduceTraceCollapseRuntimeState,
} from './trace-collapse-runtime';

import type {
  TraceProcess,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../trace-graph/trace-types';

describe('trace collapse runtime', () => {
  it('retains both thread collapses across input synchronization', () => {
    const graph = createGraph('thread-sequence', ['A', 'B']);
    const inputs = { traceGraphs: [graph], defaultExpandProcess: true };
    let state = createTraceCollapseRuntimeState(inputs);
    const [first, second] = graph.getThreadRefs();
    for (const threadRef of [first!, second!]) {
      state = reduceTraceCollapseRuntimeState(state, {
        type: 'toggleThread',
        graphIndex: 0,
        threadRef,
      });
      state = reduceTraceCollapseRuntimeState(state, { type: 'syncInputs', inputs });
    }
    expect(state.collapseState.graphs[0]!.collapsedThreadRefs).toEqual(new Set([first, second]));
    state = reduceTraceCollapseRuntimeState(state, {
      type: 'toggleThread',
      graphIndex: 0,
      threadRef: second!,
    });
    state = reduceTraceCollapseRuntimeState(state, { type: 'syncInputs', inputs });
    expect(state.collapseState.graphs[0]!.collapsedThreadRefs).toEqual(new Set([first]));
    expect(state.collapseState.graphs[0]!.expandedThreadRefs).toEqual(new Set([second]));
  });

  it('moves thread overrides with their dataset and clears them for a replacement dataset', () => {
    const first = createGraph('first-owner', ['A']);
    const second = createGraph('second-owner', ['A']);
    const threadRef = first.getThreadRefs()[0]!;
    let state = createTraceCollapseRuntimeState({
      traceGraphs: [first, second],
      defaultExpandProcess: true,
    });
    state = reduceTraceCollapseRuntimeState(state, {
      type: 'toggleThread',
      graphIndex: 0,
      threadRef,
    });
    state = reduceTraceCollapseRuntimeState(state, {
      type: 'syncInputs',
      inputs: { traceGraphs: [second, first], defaultExpandProcess: true },
    });
    expect(state.collapseState.graphs[0]!.collapsedThreadRefs.size).toBe(0);
    expect(state.collapseState.graphs[1]!.collapsedThreadRefs).toEqual(new Set([threadRef]));
    const replacement = createGraph('replacement', ['A']);
    state = reduceTraceCollapseRuntimeState(state, {
      type: 'syncInputs',
      inputs: { traceGraphs: [replacement], defaultExpandProcess: true },
    });
    expect(state.collapseState.graphs[0]!.collapsedThreadRefs.size).toBe(0);
  });

  it('preserves explicit process overrides across input syncs', () => {
    const graph = createGraph('primary', ['A', 'B']);
    const processARef = getRequiredProcessRef(graph, 'A');
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [graph],
      primaryTraceGraph: graph,
      defaultExpandProcess: false,
    });

    const expandedA = reduceTraceCollapseRuntimeState(runtime, {
      type: 'toggleProcess',
      traceGraphs: [graph],
      graphIndex: 0,
      processRef: processARef,
    });
    const synced = reduceTraceCollapseRuntimeState(expandedA, {
      type: 'syncInputs',
      inputs: {
        traceGraphs: [graph],
        primaryTraceGraph: graph,
        defaultExpandProcess: false,
        defaultExpandedProcessIds: ['B'],
      },
    });

    expect(synced.collapseState.graphs[0]?.collapsedProcessRefs.has(processARef)).toBe(false);
    expect(synced.serializedExpandedProcessIds).toEqual(['A', 'B']);
    expect(synced.serializedCollapsedProcessIds).toEqual([]);
  });

  it('expands the process that owns the selected span during sync', () => {
    const graph = createGraph('primary', ['A', 'B']);
    const processARef = getRequiredProcessRef(graph, 'A');
    const processBRef = getRequiredProcessRef(graph, 'B');
    const spanBRef = getRequiredSpanRef(graph, 'B');

    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [graph],
      primaryTraceGraph: graph,
      defaultExpandProcess: false,
      selectedSpanRefs: [spanBRef],
    });

    expect(runtime.collapseState.graphs[0]?.collapsedProcessRefs.has(processARef)).toBe(true);
    expect(runtime.collapseState.graphs[0]?.collapsedProcessRefs.has(processBRef)).toBe(false);
    expect(runtime.appliedExpansionSpanRefs).toEqual([spanBRef]);
    expect(runtime.serializedExpandedProcessIds).toEqual(['B']);
    expect(runtime.serializedCollapsedProcessIds).toEqual(['A']);
  });

  it('compares applied selection refs directly without retaining a serialized key', () => {
    const graph = createGraph('primary', ['A', 'B']);
    const spanBRef = getRequiredSpanRef(graph, 'B');
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [graph],
      primaryTraceGraph: graph,
      defaultExpandProcess: false,
      selectedSpanRefs: [spanBRef],
    });

    const synced = reduceTraceCollapseRuntimeState(runtime, {
      type: 'syncInputs',
      inputs: {
        traceGraphs: [graph],
        primaryTraceGraph: graph,
        defaultExpandProcess: false,
        selectedSpanRefs: [spanBRef],
      },
    });

    expect(synced).toBe(runtime);
    expect('selectedExpansionSpanRefsKey' in synced).toBe(false);
  });

  it('prunes stale graph refs and stale process overrides during sync', () => {
    const graphAB = createGraph('primary', ['A', 'B']);
    const graphB = createGraph('primary-next', ['B']);
    const processARef = getRequiredProcessRef(graphAB, 'A');
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [graphAB],
      primaryTraceGraph: graphAB,
      defaultExpandProcess: false,
    });
    const expandedA = reduceTraceCollapseRuntimeState(runtime, {
      type: 'toggleProcess',
      traceGraphs: [graphAB],
      graphIndex: 0,
      processRef: processARef,
    });

    const synced = reduceTraceCollapseRuntimeState(expandedA, {
      type: 'syncInputs',
      inputs: {
        traceGraphs: [graphB],
        primaryTraceGraph: graphB,
        defaultExpandProcess: true,
      },
    });

    expect(synced.collapseState.graphs).toHaveLength(1);
    expect(synced.processExpansionOverrides.has(graphAB)).toBe(false);
    expect(synced.serializedExpandedProcessIds).toEqual(['B']);
  });

  it('preserves explicit expansion across same-trace incremental graph revisions', () => {
    const initialGraph = createGraph('primary', ['A', 'B']);
    const nextGraph = createGraphRevision(initialGraph);
    const initialProcessARef = getRequiredProcessRef(initialGraph, 'A');
    const nextProcessARef = getRequiredProcessRef(nextGraph, 'A');
    const nextProcessBRef = getRequiredProcessRef(nextGraph, 'B');
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [initialGraph],
      primaryTraceGraph: initialGraph,
      defaultExpandProcess: false,
    });
    const expandedA = reduceTraceCollapseRuntimeState(runtime, {
      type: 'toggleProcess',
      traceGraphs: [initialGraph],
      graphIndex: 0,
      processRef: initialProcessARef,
    });

    const synced = reduceTraceCollapseRuntimeState(expandedA, {
      type: 'syncInputs',
      inputs: {
        traceGraphs: [nextGraph],
        primaryTraceGraph: nextGraph,
        defaultExpandProcess: false,
      },
    });

    expect(synced.processExpansionOverrides.has(initialGraph)).toBe(false);
    expect(synced.processExpansionOverrides.get(nextGraph)?.get(nextProcessARef)).toBe(true);
    expect(synced.collapseState.graphs[0]?.collapsedProcessRefs.has(nextProcessARef)).toBe(false);
    expect(synced.collapseState.graphs[0]?.collapsedProcessRefs.has(nextProcessBRef)).toBe(true);
    expect(synced.serializedExpandedProcessIds).toEqual(['A']);
  });

  it('preserves explicit collapse across same-trace incremental graph revisions', () => {
    const initialGraph = createGraph('primary', ['A', 'B']);
    const nextGraph = createGraphRevision(initialGraph);
    const initialProcessARef = getRequiredProcessRef(initialGraph, 'A');
    const nextProcessARef = getRequiredProcessRef(nextGraph, 'A');
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [initialGraph],
      primaryTraceGraph: initialGraph,
      defaultExpandProcess: true,
    });
    const collapsedA = reduceTraceCollapseRuntimeState(runtime, {
      type: 'toggleProcess',
      traceGraphs: [initialGraph],
      graphIndex: 0,
      processRef: initialProcessARef,
    });

    const synced = reduceTraceCollapseRuntimeState(collapsedA, {
      type: 'syncInputs',
      inputs: {
        traceGraphs: [nextGraph],
        primaryTraceGraph: nextGraph,
        defaultExpandProcess: true,
      },
    });

    expect(synced.processExpansionOverrides.has(initialGraph)).toBe(false);
    expect(synced.processExpansionOverrides.get(nextGraph)?.get(nextProcessARef)).toBe(false);
    expect(synced.collapseState.graphs[0]?.collapsedProcessRefs.has(nextProcessARef)).toBe(true);
    expect(synced.serializedExpandedProcessIds).toEqual(['B']);
    expect(synced.serializedCollapsedProcessIds).toEqual(['A']);
  });

  it('does not transfer overrides to an unrelated graph with the same name', () => {
    const initialGraph = createGraph('primary', ['A']);
    const unrelatedGraph = createGraph('primary', ['A']);
    const initialProcessARef = getRequiredProcessRef(initialGraph, 'A');
    const unrelatedProcessARef = getRequiredProcessRef(unrelatedGraph, 'A');
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [initialGraph],
      primaryTraceGraph: initialGraph,
      defaultExpandProcess: false,
    });
    const expandedA = reduceTraceCollapseRuntimeState(runtime, {
      type: 'toggleProcess',
      traceGraphs: [initialGraph],
      graphIndex: 0,
      processRef: initialProcessARef,
    });

    const synced = reduceTraceCollapseRuntimeState(expandedA, {
      type: 'syncInputs',
      inputs: {
        traceGraphs: [unrelatedGraph],
        primaryTraceGraph: unrelatedGraph,
        defaultExpandProcess: false,
      },
    });

    expect(synced.processExpansionOverrides.has(initialGraph)).toBe(false);
    expect(synced.processExpansionOverrides.has(unrelatedGraph)).toBe(false);
    expect(synced.collapseState.graphs[0]?.collapsedProcessRefs.has(unrelatedProcessARef)).toBe(
      true,
    );
    expect(synced.serializedExpandedProcessIds).toEqual([]);
  });

  it('updates collapse state and process overrides for expand all and collapse all', () => {
    const graph = createGraph('primary', ['A', 'B']);
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [graph],
      primaryTraceGraph: graph,
      defaultExpandProcess: false,
    });

    const expanded = reduceTraceCollapseRuntimeState(runtime, {
      type: 'setAllProcessesExpanded',
      traceGraphs: [graph],
      expand: true,
    });
    expect(expanded.collapseState.graphs[0]?.collapsedProcessRefs.size).toBe(0);
    expect([...expanded.processExpansionOverrides.get(graph)!.values()]).toEqual([true, true]);
    expect(expanded.serializedCollapsedProcessIds).toEqual([]);

    const collapsed = reduceTraceCollapseRuntimeState(expanded, {
      type: 'setAllProcessesExpanded',
      traceGraphs: [graph],
      expand: false,
    });
    expect(collapsed.collapseState.graphs[0]?.collapsedProcessRefs.size).toBe(2);
    expect([...collapsed.processExpansionOverrides.get(graph)!.values()]).toEqual([false, false]);
    expect(collapsed.serializedCollapsedProcessIds).toEqual(['A', 'B']);
  });

  it('keeps thread expanded overrides exclusive with collapsed overrides', () => {
    const graph = createGraph('primary', ['A']);
    const threadRef = graph.getThreadRefs()[0]!;
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [graph],
      primaryTraceGraph: graph,
      defaultExpandProcess: true,
    });

    const collapsed = reduceTraceCollapseRuntimeState(runtime, {
      type: 'toggleThread',
      graphIndex: 0,
      threadRef,
    });
    const expanded = reduceTraceCollapseRuntimeState(collapsed, {
      type: 'toggleThread',
      graphIndex: 0,
      threadRef,
    });

    expect(expanded.collapseState.graphs[0]?.collapsedThreadRefs.has(threadRef)).toBe(false);
    expect(expanded.collapseState.graphs[0]?.expandedThreadRefs.has(threadRef)).toBe(true);
  });

  it('keeps duplicate process ids independent across graph indexes', () => {
    const graphA = createGraph('left', ['0']);
    const graphB = createGraph('right', ['0']);
    const processARef = getRequiredProcessRef(graphA, '0');
    const processBRef = getRequiredProcessRef(graphB, '0');
    const runtime = createTraceCollapseRuntimeState({
      traceGraphs: [graphA, graphB],
      primaryTraceGraph: graphA,
      defaultExpandProcess: false,
    });

    const expandedSecondGraph = reduceTraceCollapseRuntimeState(runtime, {
      type: 'toggleProcess',
      traceGraphs: [graphA, graphB],
      graphIndex: 1,
      processRef: processBRef,
    });

    expect(expandedSecondGraph.collapseState.graphs[0]?.collapsedProcessRefs.has(processARef)).toBe(
      true,
    );
    expect(expandedSecondGraph.collapseState.graphs[1]?.collapsedProcessRefs.has(processBRef)).toBe(
      false,
    );
  });
});

function createGraph(name: string, processIds: readonly string[]): TraceGraph {
  return createRuntimeTraceGraph(
    buildJSONTrace(
      processIds.map((processId, index) => createRank(processId, index)),
      [],
      { name },
    ),
  );
}

/** Rewrap one trace with a provable dataset revision relationship for collapse-runtime tests. */
function createGraphRevision(previousGraph: TraceGraph): TraceGraph {
  return new TraceGraph({
    traceDataset: {
      ...previousGraph.traceDataset,
      revision: previousGraph.traceDataset.revision + 1,
    },
  });
}

function createRank(processId: string, index: number): TraceProcess {
  const thread: TraceThread = {
    type: 'trace-thread',
    name: `${processId}-stream`,
    threadId: `${processId}-stream` as TraceThreadId,
    processId,
  };
  const span: TraceSpan = {
    type: 'trace-span',
    spanId: `${processId}-span` as TraceSpanId,
    threadId: thread.threadId,
    processName: processId,
    name: `${processId}-span`,
    keywords: [],
    primaryTimingKey: 'test',
    timings: {
      test: {
        status: 'finished',
        startTimeMs: index,
        endTimeMs: index + 1,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
  return {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: index,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [span],
    spanMap: { [span.spanId]: span },
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  };
}

function getRequiredProcessRef(traceGraph: TraceGraph, processId: string) {
  const processIndex = traceGraph.processes.findIndex((process) => process.processId === processId);
  const processRef = processIndex >= 0 ? (traceGraph.getProcessRefs()[processIndex] ?? null) : null;
  if (processRef == null) {
    throw new Error(`Expected process ref for ${processId}`);
  }
  return processRef;
}

function getRequiredSpanRef(traceGraph: TraceGraph, processId: string) {
  const spanRef = traceGraph.getSpanRefById(`${processId}-span` as TraceSpanId) ?? null;
  if (spanRef == null) {
    throw new Error(`Expected span ref for ${processId}`);
  }
  return spanRef;
}

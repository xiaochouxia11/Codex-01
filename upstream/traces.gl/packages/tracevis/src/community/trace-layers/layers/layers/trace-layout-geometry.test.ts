import { describe, expect, it } from 'vitest';

import {
  buildJSONTrace,
  buildTraceLayout,
  buildTraceLayoutGeometryDerivationContext,
  TraceGraph,
} from '../../trace';
import { createRuntimeTraceGraph } from '../../trace/trace-graph/trace-graph-test-fixtures';
import { getCrossProcessDependencyBounds } from './layer-bounds-utils';
import {
  getTraceLayoutPathDependencyGeometry,
  getTraceLayoutSelectedCrossProcessDependencyGeometry,
  getTraceLayoutSelectedSameProcessDependencyGeometry,
  getTraceLayoutSpanGeometryBySpanRef,
  getTraceLayoutVisibleCrossProcessDependencyGeometry,
  getTraceLayoutVisibleSameProcessDependencyGeometry,
} from './trace-layout-geometry';

import type {
  TraceCrossProcessDependency,
  TraceDependencyId,
  TraceGraphPathDependencySource,
  TraceProcess,
  TraceSameProcessDependency,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
  TraceVisSettings,
} from '../../trace';

const settings: TraceVisSettings = {
  showDependencies: true,
  sameProcessDependencyMode: 'all',
  showCrossProcessDependencies: true,
  showInstants: false,
  showCounters: false,
  showGlobalEvents: false,
  transitions: false,
  showPathsOnly: false,
  showOverview: true,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  dependencyOpacity: 0.1,
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
  selectedThreadNames: [],
  sortThreads: false,
  lineRoutingMode: 'straight',
  layoutDensity: 'comfortable',
  processLayoutMode: 'interleaved',
  trackAggregationMode: 'separate-threads',
  traceOffsetMs: 0,
  traceScale: 1,
  traceColorSchemeId: 'processes',
  traceRunSummaryAggregationKey: 'latest',
  showEmptyProcesses: false,
};

describe('trace-layout-geometry', () => {
  it('derives span, same-process dependency, cross-process dependency, and path geometry from lane layout', () => {
    const graph = createGeometryTraceGraph();
    const layout = buildTraceLayout({ traceGraph: graph, settings });
    const sameProcessDependencyRef = Array.from(
      graph.iterateVisibleSameProcessDependencyRefsByProcess(graph.getProcessRefs()[0]!),
    ).at(0)!;
    const crossProcessDependencyRef = Array.from(
      graph.iterateVisibleCrossProcessDependencyRefs(),
    ).at(0)!;
    const startSpanRef = graph.getSpanRefById('rank-a-parent' as TraceSpanId)!;
    const crossProcessDependency = graph.getDependencySource(crossProcessDependencyRef);
    if (crossProcessDependency?.type !== 'trace-cross-process-dependency') {
      throw new Error('Expected cross-process dependency render source');
    }

    const blockGeometry = getTraceLayoutSpanGeometryBySpanRef({
      traceLayout: layout,
      spanRef: startSpanRef,
    });
    const localGeometry = getTraceLayoutVisibleSameProcessDependencyGeometry({
      traceLayout: layout,
      dependencyRef: sameProcessDependencyRef,
    });
    const crossGeometry = getTraceLayoutVisibleCrossProcessDependencyGeometry({
      traceLayout: layout,
      dependencyRef: crossProcessDependencyRef,
    });
    const selectedLocalGeometry = getTraceLayoutSelectedSameProcessDependencyGeometry({
      traceLayout: layout,
      dependencyRef: sameProcessDependencyRef,
    });
    const selectedCrossGeometry = getTraceLayoutSelectedCrossProcessDependencyGeometry({
      traceLayout: layout,
      dependencyRef: crossProcessDependencyRef,
    });
    const pathGeometry = getTraceLayoutPathDependencyGeometry({
      traceLayout: layout,
      source: {
        dependency: crossProcessDependency,
        dependencyRef: crossProcessDependencyRef,
      } as TraceGraphPathDependencySource,
    });

    expect(blockGeometry?.[3]).toBeGreaterThan(blockGeometry?.[1] ?? 0);
    expect(Array.from(localGeometry ?? [])).toEqual(Array.from(selectedLocalGeometry ?? []));
    expect(Array.from(crossGeometry ?? [])).toEqual(Array.from(selectedCrossGeometry ?? []));
    expect(Array.from(pathGeometry ?? [])).toEqual(Array.from(crossGeometry ?? []));
  });

  it('resolves the same cross-process dependency bounds from bare and wrapped refs', () => {
    const graph = createGeometryTraceGraph();
    const layout = buildTraceLayout({ traceGraph: graph, settings });
    const dependencyRef = Array.from(graph.iterateVisibleCrossProcessDependencyRefs()).at(0)!;

    const boundsFromRef = getCrossProcessDependencyBounds([dependencyRef], layout);
    const boundsFromWrappedRef = getCrossProcessDependencyBounds([{ dependencyRef }], layout);

    expect(boundsFromRef).not.toBeNull();
    expect(boundsFromWrappedRef).toEqual(boundsFromRef);
    expect(getCrossProcessDependencyBounds([{}, { dependencyRef }], layout)).toEqual(boundsFromRef);
    expect(getCrossProcessDependencyBounds([{}], layout)).toBeNull();
  });

  it.each([
    { childStartTimeMs: 5, expectedSourceTimeMs: 10 },
    { childStartTimeMs: 10, expectedSourceTimeMs: 10 },
    { childStartTimeMs: 15, expectedSourceTimeMs: 15 },
    { childStartTimeMs: 20, expectedSourceTimeMs: 20 },
    { childStartTimeMs: 25, expectedSourceTimeMs: 20 },
  ])(
    'clamps same- and cross-process RPC arrows to displayed parent bounds: %o',
    ({ childStartTimeMs, expectedSourceTimeMs }) => {
      const graph = createRpcGeometryTraceGraph({ childStartTimeMs });
      const layout = buildTraceLayout({ traceGraph: graph, settings });
      const sameProcessDependencyRef = Array.from(
        graph.iterateVisibleSameProcessDependencyRefsByProcess(graph.getProcessRefs()[0]!),
      )[0]!;
      const crossProcessDependencyRef = Array.from(
        graph.iterateVisibleCrossProcessDependencyRefs(),
      )[0]!;
      const disabledContext = buildTraceLayoutGeometryDerivationContext(layout, {
        renderRpcDependenciesVertically: false,
      });
      const enabledContext = buildTraceLayoutGeometryDerivationContext(layout, {
        renderRpcDependenciesVertically: true,
      });
      const originTimeMs = enabledContext.minTimeMs;

      for (const dependencyRef of [sameProcessDependencyRef, crossProcessDependencyRef]) {
        const getGeometry =
          dependencyRef === sameProcessDependencyRef
            ? getTraceLayoutSelectedSameProcessDependencyGeometry
            : getTraceLayoutSelectedCrossProcessDependencyGeometry;
        const disabledGeometry = getGeometry({
          traceLayout: layout,
          dependencyRef,
          context: disabledContext,
        });
        const enabledGeometry = getGeometry({
          traceLayout: layout,
          dependencyRef,
          context: enabledContext,
        });

        expect(disabledGeometry?.[0]).toBe(10 - originTimeMs);
        expect(disabledGeometry?.[2]).toBe(childStartTimeMs - originTimeMs);
        expect(enabledGeometry?.[0]).toBe(expectedSourceTimeMs - originTimeMs);
        expect(enabledGeometry?.[2]).toBe(childStartTimeMs - originTimeMs);
      }
    },
  );

  it('uses unfinished-parent display extents and clamps finished zero-duration parents', () => {
    for (const parentStatus of ['not-finished', 'finished'] as const) {
      const graph = createRpcGeometryTraceGraph({
        childStartTimeMs: 15,
        parentEndTimeMs: 10,
        parentStatus,
      });
      const layout = buildTraceLayout({ traceGraph: graph, settings });
      const context = buildTraceLayoutGeometryDerivationContext(layout, {
        renderRpcDependenciesVertically: true,
      });
      const dependencyRef = Array.from(
        graph.iterateVisibleSameProcessDependencyRefsByProcess(graph.getProcessRefs()[0]!),
      )[0]!;
      const geometry = getTraceLayoutSelectedSameProcessDependencyGeometry({
        traceLayout: layout,
        dependencyRef,
        context,
      });

      expect(geometry?.[0]).toBe((parentStatus === 'not-finished' ? 15 : 10) - context.minTimeMs);
      expect(geometry?.[2]).toBe(15 - context.minTimeMs);
    }
  });
});

function createGeometryTraceGraph(): TraceGraph {
  const rankA = createProcess('rank-a', 0, ['rank-a-parent', 'rank-a-child']);
  const rankB = createProcess('rank-b', 1, ['rank-b-child']);
  const sameProcessDependencyId = 'local-parent-child' as TraceDependencyId;
  const sameProcessDependency: TraceSameProcessDependency = {
    type: 'trace-same-process-dependency',
    dependencyId: sameProcessDependencyId,
    startSpanId: rankA.spans[0]!.spanId,
    endSpanId: rankA.spans[1]!.spanId,
    keywords: new Set(['PARENT']),
    waitMode: 'start-to-start',
    bidirectional: false,
    waitTimeMs: 1,
  };
  rankA.spans[0]!.sameProcessDependencyIds = [sameProcessDependencyId];
  rankA.spans[0]!.sameProcessDependencies = [sameProcessDependency];
  rankA.sameProcessDependencies = [sameProcessDependency];
  const crossProcessDependency: TraceCrossProcessDependency = {
    type: 'trace-cross-process-dependency',
    dependencyId: 'cross-parent-child' as TraceDependencyId,
    endpointId: 'cross-parent-child:endpoint' as TraceCrossProcessDependency['endpointId'],
    startRankNum: 0,
    endRankNum: 1,
    startSpanId: rankA.spans[1]!.spanId,
    endSpanId: rankB.spans[0]!.spanId,
    waitMode: 'end-to-start',
    bidirectional: false,
    topology: 'cross',
    waitTimeMs: 1,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set(),
  };
  return createRuntimeTraceGraph(
    buildJSONTrace([rankA, rankB], [crossProcessDependency], { name: 'trace-layout-geometry' }),
  );
}

/** Builds equivalent same- and cross-process marked RPC edges around configurable parent bounds. */
function createRpcGeometryTraceGraph(params: {
  /** Absolute start timestamp shared by both RPC child spans. */
  readonly childStartTimeMs: number;
  /** Optional displayed source end timestamp; defaults to twenty milliseconds. */
  readonly parentEndTimeMs?: number;
  /** Optional parent completion status used to exercise unfinished and zero-width display extents. */
  readonly parentStatus?: 'finished' | 'not-finished';
}): TraceGraph {
  const rankA = createProcess('rpc-parent-rank', 0, ['rpc-parent', 'rpc-local-child']);
  const rankB = createProcess('rpc-child-rank', 1, ['rpc-remote-child']);
  const parent = rankA.spans[0]!;
  const localChild = rankA.spans[1]!;
  const remoteChild = rankB.spans[0]!;
  parent.timings.primary = {
    status: params.parentStatus ?? 'finished',
    startTimeMs: 10,
    endTimeMs: params.parentEndTimeMs ?? 20,
    durationMs: (params.parentEndTimeMs ?? 20) - 10,
    durationMsAsString: 'parent',
  };
  for (const child of [localChild, remoteChild]) {
    child.timings.primary = {
      status: 'finished',
      startTimeMs: params.childStartTimeMs,
      endTimeMs: params.childStartTimeMs + 1,
      durationMs: 1,
      durationMsAsString: '1ms',
    };
  }
  const sameProcessDependencyId = 'rpc-local-parent-child' as TraceDependencyId;
  const sameProcessDependency: TraceSameProcessDependency = {
    type: 'trace-same-process-dependency',
    dependencyId: sameProcessDependencyId,
    startSpanId: parent.spanId,
    endSpanId: localChild.spanId,
    keywords: new Set(['PARENT']),
    waitMode: 'child-start-to-child-start',
    bidirectional: false,
    waitTimeMs: 0,
  };
  parent.sameProcessDependencyIds = [sameProcessDependencyId];
  parent.sameProcessDependencies = [sameProcessDependency];
  rankA.sameProcessDependencies = [sameProcessDependency];
  const crossProcessDependency: TraceCrossProcessDependency = {
    type: 'trace-cross-process-dependency',
    dependencyId: 'rpc-cross-parent-child' as TraceDependencyId,
    endpointId: 'rpc-cross-parent-child:endpoint' as TraceCrossProcessDependency['endpointId'],
    startRankNum: 0,
    endRankNum: 1,
    startSpanId: parent.spanId,
    endSpanId: remoteChild.spanId,
    waitMode: 'child-start-to-child-start',
    bidirectional: false,
    topology: 'parent',
    waitTimeMs: 0,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set(['PARENT']),
  };
  return createRuntimeTraceGraph(
    buildJSONTrace([rankA, rankB], [crossProcessDependency], { name: 'rpc-dependency-geometry' }),
  );
}

function createProcess(
  processId: string,
  rankNum: number,
  spanNames: readonly string[],
): TraceProcess {
  const thread = {
    type: 'trace-thread',
    name: `${processId}-thread`,
    threadId: `${processId}-thread` as TraceThreadId,
    processId,
  } satisfies TraceThread;
  const spans = spanNames.map((spanName, index) => createSpan(spanName, thread, index));
  return {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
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

function createSpan(name: string, thread: TraceThread, index: number): TraceSpan {
  return {
    type: 'trace-span',
    spanId: name as TraceSpanId,
    threadId: thread.threadId,
    processName: thread.processId,
    name,
    keywords: [],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
        status: 'finished',
        startTimeMs: index * 2,
        endTimeMs: index * 2 + 1,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
}

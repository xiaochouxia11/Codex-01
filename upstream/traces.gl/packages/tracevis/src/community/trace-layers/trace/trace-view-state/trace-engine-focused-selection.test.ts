import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import { DEFAULT_TRACE_STYLE } from '../trace-style/trace-style';
import { TraceEngine } from './trace-engine';

import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { SpanRef, TracePath, TraceSpanId } from '../trace-graph/trace-types';

const FOCUS_TRACE_VIS_SETTINGS: TraceVisSettings = {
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

describe('TraceEngine focused immediate dependency selection', () => {
  it('keeps unfocused selections limited to immediate visible dependencies', () => {
    const graph = createImmediateFocusTraceGraph();
    const selectedSpanRef = getFocusSpanRef(graph, 'selected-rank-b');
    const engine = createImmediateFocusTraceEngine(graph);

    engine.dispatch({ type: 'selectSpan', spanRef: selectedSpanRef });

    expect(engine.getFocusedSpanRef()).toBeNull();
    expect(engine.getFocusedSelectionSpanRefs()).toEqual([]);
    expect(engine.getSnapshot().extendedSelectionSpanRefs).toEqual([]);
    expect([...engine.getSnapshot().selectedSameProcessDependencyRefs!]).toHaveLength(1);
    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toHaveLength(1);
    expect(engine.getSerializedExpandedProcessIds()).toEqual(['rank-b']);
  });

  it('focuses transitive DATA ancestors and descendants across every process rank', () => {
    const graph = createImmediateFocusTraceGraph();
    const selectedSpanRef = getFocusSpanRef(graph, 'selected-rank-b');
    const ancestorSpanRef = getFocusSpanRef(graph, 'ancestor-rank-a');
    const parentSpanRef = getFocusSpanRef(graph, 'parent-rank-a');
    const localChildSpanRef = getFocusSpanRef(graph, 'child-rank-b');
    const remoteChildSpanRef = getFocusSpanRef(graph, 'child-rank-c');
    const remoteGrandchildSpanRef = getFocusSpanRef(graph, 'grandchild-rank-c');
    const unrelatedSpanRef = getFocusSpanRef(graph, 'unrelated-rank-b');
    const engine = createImmediateFocusTraceEngine(graph);

    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.size).toBe(3);

    engine.dispatch({ type: 'selectSpan', spanRef: selectedSpanRef, isExtendedSelection: true });

    expect(engine.getFocusedSelectionSpanRefs()).toEqual([
      selectedSpanRef,
      parentSpanRef,
      ancestorSpanRef,
      localChildSpanRef,
      remoteChildSpanRef,
      remoteGrandchildSpanRef,
    ]);
    expect(engine.getSnapshot().extendedSelectionSpanRefs).toEqual([
      parentSpanRef,
      ancestorSpanRef,
      localChildSpanRef,
      remoteChildSpanRef,
      remoteGrandchildSpanRef,
    ]);
    expect(engine.getFocusedSelectionSpanRefs()).not.toContain(unrelatedSpanRef);
    expect([...engine.getSnapshot().selectedSameProcessDependencyRefs!]).toHaveLength(3);
    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toHaveLength(2);
    expect(engine.getSerializedExpandedProcessIds()).toEqual(['rank-a', 'rank-b', 'rank-c']);
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.size).toBe(0);
    const foregroundScenes = engine.getSnapshot().traceViewState.renderSnapshot.foregroundScenes;
    expect(foregroundScenes).not.toHaveLength(0);
    for (const scene of foregroundScenes) {
      expect(scene.laneFoldToolbarRows).toEqual([]);
    }
    expect(
      engine
        .getSnapshot()
        .traceViewState.renderSnapshot.foregroundScenes[0]?.rows.map(({ row }) => ({
          processId: row.processId,
          isCollapsed: row.isCollapsed,
        })),
    ).toEqual([
      { processId: 'rank-a', isCollapsed: false },
      { processId: 'rank-b', isCollapsed: false },
      { processId: 'rank-c', isCollapsed: false },
    ]);
  });

  it('terminates cyclic visible dependency traversal without duplicating focused spans', () => {
    const graph = createImmediateFocusTraceGraph({ includeDependencyCycle: true });
    const selectedSpanRef = getFocusSpanRef(graph, 'selected-rank-b');
    const engine = createImmediateFocusTraceEngine(graph);

    engine.dispatch({ type: 'selectSpan', spanRef: selectedSpanRef, isExtendedSelection: true });

    const focusedSpanRefs = engine.getFocusedSelectionSpanRefs();
    expect(focusedSpanRefs[0]).toBe(selectedSpanRef);
    expect(new Set(focusedSpanRefs).size).toBe(focusedSpanRefs.length);
    expect(focusedSpanRefs).toHaveLength(6);
  });
});

describe('TraceEngine focused filtered parent dependency selection', () => {
  it('renders remote visible ancestors and descendants reached through hidden parent bridges', () => {
    const graph = createFilteredParentBridgeTraceGraph();
    const selectedSpanRef = getFocusSpanRef(graph, 'selected-client');
    const ancestorSpanRef = getFocusSpanRef(graph, 'visible-ancestor');
    const actorSpanRef = getFocusSpanRef(graph, 'visible-actor');
    const actorChildSpanRef = getFocusSpanRef(graph, 'visible-actor-child');
    const hiddenBridgeSpanRefs = [
      getFocusSpanRef(graph, 'hidden-runtime-incoming'),
      getFocusSpanRef(graph, 'hidden-runtime-daemon'),
      getFocusSpanRef(graph, 'hidden-runtime-worker'),
    ];
    const unrelatedSpanRef = getFocusSpanRef(graph, 'unrelated-client');
    const engine = new TraceEngine({
      traceGraph: graph,
      traceStyle: DEFAULT_TRACE_STYLE,
      paths: [] as TracePath[],
      settings: FOCUS_TRACE_VIS_SETTINGS,
      defaultExpandProcess: false,
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });

    expect(hiddenBridgeSpanRefs.every((spanRef) => !graph.isSpanVisible(spanRef))).toBe(true);
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.size).toBe(3);

    engine.dispatch({ type: 'selectSpan', spanRef: selectedSpanRef, isExtendedSelection: true });

    expect(engine.getFocusedSelectionSpanRefs()).toEqual([
      selectedSpanRef,
      ancestorSpanRef,
      actorSpanRef,
      actorChildSpanRef,
    ]);
    expect(engine.getSnapshot().extendedSelectionSpanRefs).toEqual([
      ancestorSpanRef,
      actorSpanRef,
      actorChildSpanRef,
    ]);
    expect(engine.getFocusedSelectionSpanRefs()).not.toContain(unrelatedSpanRef);
    for (const hiddenBridgeSpanRef of hiddenBridgeSpanRefs) {
      expect(engine.getFocusedSelectionSpanRefs()).not.toContain(hiddenBridgeSpanRef);
    }
    expect(engine.getSerializedExpandedProcessIds()).toEqual([
      'rank-ancestor',
      'rank-client',
      'rank-actor',
    ]);
    expect(
      engine
        .getSnapshot()
        .traceViewState.renderSnapshot.foregroundScenes[0]?.rows.map(({ row }) => ({
          processId: row.processId,
          isCollapsed: row.isCollapsed,
        })),
    ).toEqual([
      { processId: 'rank-ancestor', isCollapsed: false },
      { processId: 'rank-client', isCollapsed: false },
      { processId: 'rank-actor', isCollapsed: false },
    ]);
  });
});

/** Builds one collapsed engine using the immediate-visible selection policy. */
function createImmediateFocusTraceEngine(traceGraph: TraceGraph): TraceEngine {
  return new TraceEngine({
    traceGraph,
    traceStyle: DEFAULT_TRACE_STYLE,
    paths: [] as TracePath[],
    settings: FOCUS_TRACE_VIS_SETTINGS,
    defaultExpandProcess: false,
    selectionPolicy: { type: 'immediate-visible-dependencies' },
  });
}

/** Builds a three-rank DATA dependency chain with unrelated visible process spans. */
function createImmediateFocusTraceGraph(
  options: {
    /** Whether to add a back-edge that closes a descendant dependency cycle. */
    readonly includeDependencyCycle?: boolean;
  } = {},
): TraceGraph {
  const ancestorSpan = createBlockForProcess({
    spanId: 'ancestor-rank-a',
    processId: 'rank-a',
    threadId: 'thread-a',
  });
  const parentSpan = createBlockForProcess({
    spanId: 'parent-rank-a',
    processId: 'rank-a',
    threadId: 'thread-a',
  });
  const selectedSpan = createBlockForProcess({
    spanId: 'selected-rank-b',
    processId: 'rank-b',
    threadId: 'thread-b',
  });
  const localChildSpan = createBlockForProcess({
    spanId: 'child-rank-b',
    processId: 'rank-b',
    threadId: 'thread-b',
  });
  const unrelatedSpan = createBlockForProcess({
    spanId: 'unrelated-rank-b',
    processId: 'rank-b',
    threadId: 'thread-b',
  });
  const remoteChildSpan = createBlockForProcess({
    spanId: 'child-rank-c',
    processId: 'rank-c',
    threadId: 'thread-c',
  });
  const remoteGrandchildSpan = createBlockForProcess({
    spanId: 'grandchild-rank-c',
    processId: 'rank-c',
    threadId: 'thread-c',
  });
  const descendantDependencies = [
    createSameProcessDependency(
      'dep-child-grandchild-rank-c',
      remoteChildSpan.spanId,
      remoteGrandchildSpan.spanId,
      ['DATA'],
    ),
  ];
  if (options.includeDependencyCycle) {
    descendantDependencies.push(
      createSameProcessDependency(
        'dep-grandchild-child-rank-c',
        remoteGrandchildSpan.spanId,
        remoteChildSpan.spanId,
        ['DATA'],
      ),
    );
  }

  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-a',
          rankNum: 0,
          threadId: 'thread-a',
          spans: [ancestorSpan, parentSpan],
          sameProcessDependencies: [
            createSameProcessDependency(
              'dep-ancestor-parent-rank-a',
              ancestorSpan.spanId,
              parentSpan.spanId,
              ['DATA'],
            ),
          ],
        }),
        createProcess({
          processId: 'rank-b',
          rankNum: 1,
          threadId: 'thread-b',
          spans: [selectedSpan, localChildSpan, unrelatedSpan],
          sameProcessDependencies: [
            createSameProcessDependency(
              'dep-selected-child-rank-b',
              selectedSpan.spanId,
              localChildSpan.spanId,
              ['DATA'],
            ),
          ],
        }),
        createProcess({
          processId: 'rank-c',
          rankNum: 2,
          threadId: 'thread-c',
          spans: [remoteChildSpan, remoteGrandchildSpan],
          sameProcessDependencies: descendantDependencies,
        }),
      ],
      [
        createCrossProcessDependency(
          'dep-parent-selected-rank-a-b',
          'endpoint-parent-selected-rank-a-b',
          parentSpan.spanId,
          selectedSpan.spanId,
          0,
          1,
          'cross',
          ['DATA'],
        ),
        createCrossProcessDependency(
          'dep-child-rank-b-child-rank-c',
          'endpoint-child-rank-b-child-rank-c',
          localChildSpan.spanId,
          remoteChildSpan.spanId,
          1,
          2,
          'cross',
          ['DATA'],
        ),
      ],
      { name: 'trace-engine-focused-immediate-selection' },
    ),
  );
}

/** Builds filtered parent bridges between visible ancestor, client, and remote actor spans. */
function createFilteredParentBridgeTraceGraph(): TraceGraph {
  const ancestorSpan = createBlockForProcess({
    spanId: 'visible-ancestor',
    processId: 'rank-ancestor',
    threadId: 'thread-ancestor',
  });
  const selectedSpan = createBlockForProcess({
    spanId: 'selected-client',
    processId: 'rank-client',
    threadId: 'thread-client',
  });
  const hiddenIncomingSpan = createBlockForProcess({
    spanId: 'hidden-runtime-incoming',
    processId: 'rank-client',
    threadId: 'thread-client',
  });
  const hiddenDaemonSpan = createBlockForProcess({
    spanId: 'hidden-runtime-daemon',
    processId: 'rank-client',
    threadId: 'thread-client',
  });
  const hiddenWorkerSpan = createBlockForProcess({
    spanId: 'hidden-runtime-worker',
    processId: 'rank-client',
    threadId: 'thread-client',
  });
  const unrelatedSpan = createBlockForProcess({
    spanId: 'unrelated-client',
    processId: 'rank-client',
    threadId: 'thread-client',
  });
  const actorSpan = createBlockForProcess({
    spanId: 'visible-actor',
    processId: 'rank-actor',
    threadId: 'thread-actor',
  });
  const actorChildSpan = createBlockForProcess({
    spanId: 'visible-actor-child',
    processId: 'rank-actor',
    threadId: 'thread-actor',
  });

  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-ancestor',
          rankNum: 0,
          threadId: 'thread-ancestor',
          spans: [ancestorSpan],
        }),
        createProcess({
          processId: 'rank-client',
          rankNum: 1,
          threadId: 'thread-client',
          spans: [
            selectedSpan,
            hiddenIncomingSpan,
            hiddenDaemonSpan,
            hiddenWorkerSpan,
            unrelatedSpan,
          ],
          sameProcessDependencies: [
            createSameProcessDependency(
              'dep-hidden-incoming-selected',
              hiddenIncomingSpan.spanId,
              selectedSpan.spanId,
              ['PARENT'],
            ),
            createSameProcessDependency(
              'dep-selected-hidden-daemon',
              selectedSpan.spanId,
              hiddenDaemonSpan.spanId,
              ['PARENT'],
            ),
            createSameProcessDependency(
              'dep-hidden-daemon-hidden-worker',
              hiddenDaemonSpan.spanId,
              hiddenWorkerSpan.spanId,
              ['PARENT'],
            ),
            createSameProcessDependency(
              'dep-hidden-worker-hidden-daemon-cycle',
              hiddenWorkerSpan.spanId,
              hiddenDaemonSpan.spanId,
              ['PARENT'],
            ),
            createSameProcessDependency(
              'dep-selected-unrelated-data',
              selectedSpan.spanId,
              unrelatedSpan.spanId,
              ['DATA'],
            ),
          ],
        }),
        createProcess({
          processId: 'rank-actor',
          rankNum: 2,
          threadId: 'thread-actor',
          spans: [actorSpan, actorChildSpan],
          sameProcessDependencies: [
            createSameProcessDependency(
              'dep-actor-actor-child',
              actorSpan.spanId,
              actorChildSpan.spanId,
              ['PARENT'],
            ),
          ],
        }),
      ],
      [
        createCrossProcessDependency(
          'dep-ancestor-hidden-incoming',
          'endpoint-ancestor-hidden-incoming',
          ancestorSpan.spanId,
          hiddenIncomingSpan.spanId,
          0,
          1,
          'parent',
          ['PARENT'],
        ),
        createCrossProcessDependency(
          'dep-hidden-worker-actor',
          'endpoint-hidden-worker-actor',
          hiddenWorkerSpan.spanId,
          actorSpan.spanId,
          1,
          2,
          'parent',
          ['PARENT'],
        ),
      ],
      { name: 'trace-engine-filtered-parent-bridges' },
    ),
    { spanFilters: ['hidden-runtime-'] },
  );
}

/** Resolves one required process-aware runtime span ref by fixture span id. */
function getFocusSpanRef(traceGraph: TraceGraph, spanId: string): SpanRef {
  const spanRef = traceGraph.getSpanRefById(spanId as TraceSpanId);
  if (spanRef == null) {
    throw new Error(`Expected span ref for ${spanId}`);
  }
  return spanRef;
}

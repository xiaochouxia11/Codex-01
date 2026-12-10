import { describe, expect, it, vi } from 'vitest';

import { buildTraceProcessSpanRefTables } from '../ingestion/arrow-trace';
import { buildJSONTrace } from '../ingestion/json-trace';
import { log } from '../log';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  createDatasetRuntimeTraceGraphForTest,
  createRuntimeTraceGraph,
  createTraceDatasetFromJSONTraceForTest,
} from '../trace-graph/trace-graph-test-fixtures';
import {
  getTraceLayoutSpanLaneIndex,
  getTraceLayoutSpanVisibility,
  hasTraceLayoutSpanLaneIndex,
} from '../trace-layout/trace-layout';
import { estimateTraceLayoutSize } from '../trace-layout/trace-layout-size';
import { applyTraceDatasetProcessOrder } from '../trace-process-order';
import { DEFAULT_TRACE_STYLE } from '../trace-style/trace-style';
import { buildTraceViewSnapshot, rebindTraceViewSnapshotDataset } from '../trace-view-snapshot';
import { TraceEngine } from './trace-engine';

import type { TraceDataset } from '../trace-dataset';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type {
  SpanRef,
  TraceCounter,
  TraceCounterId,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceEventId,
  TraceInstant,
  TraceInstantId,
  TracePath,
  TraceProcess,
  TraceSameProcessDependency,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../trace-graph/trace-types';

const EMPTY_TRACE_PATHS: TracePath[] = [];

/** Materializes one prepared span source only at assertion boundaries. */
function getPreparedSpanRefs(source: Iterable<SpanRef> | undefined): SpanRef[] | undefined {
  return source ? Array.from(source) : undefined;
}

/** Returns the explicit render owners retained by the current immutable engine snapshot. */
function getPreparedRenderState(engine: TraceEngine) {
  return engine.getSnapshot().traceViewState.renderSnapshot;
}

const defaultTraceVisSettings: TraceVisSettings = {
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

describe('TraceEngine', () => {
  it('syncs immutable graph snapshots and keeps renderer reads on the latest graph', () => {
    const graphA = createDependencyTraceGraph('trace-engine-graph-a');
    const graphB = createDependencyTraceGraph('trace-engine-graph-b');
    const engine = createTraceEngine(graphA);
    const previousExpansionState = engine.getSnapshot().traceViewState.baseLayoutExpansionState;

    const update = engine.sync({
      ...createTraceEngineInputs(graphA),
      traceGraph: graphB,
    });

    expect(update?.reason).toBe('sync');
    expect(engine.getSnapshot().traceGraph).toBe(graphB);
    expect(engine.getSnapshot().traceGraphs).toEqual([graphB]);
    expect(engine.getSnapshot().traceViewState.baseLayoutExpansionState).not.toBe(
      previousExpansionState,
    );
  });

  it('keeps thread toggles scoped to their refs after process reordering', () => {
    const graph = createCrossProcessParentChainTraceGraph('thread-collapse-reordered-rows');
    const dataset = applyTraceDatasetProcessOrder(graph.traceDataset, ['rank-b', 'rank-a']);
    const reorderedGraph = new TraceGraph(
      { traceDataset: dataset },
      rebindTraceViewSnapshotDataset(graph.traceViewSnapshot, dataset),
    );
    const engine = new TraceEngine(
      createTraceEngineInputs(reorderedGraph, {
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode: 'separate-threads',
          enableLaneFolding: true,
          maxVisibleLanesPerThread: 1,
          maxVisibleLanesUnlimited: false,
        },
      }),
    );
    const threadRefs = engine.getActiveLayouts()[0]!.renderRows.flatMap((row) => row.threadRefs);
    const initialState = threadRefs.map(
      (ref) => engine.getActiveLayouts()[0]!.threadLayoutMapByRef.get(ref)?.lanes?.isCollapsed,
    );
    for (const [index, threadRef] of threadRefs.entries()) {
      engine.dispatch({ type: 'toggleThread', graphIndex: 0, threadRef });
      const collapsed = engine.getActiveLayouts()[0]!.threadLayoutMapByRef.get(threadRef)
        ?.lanes?.isCollapsed;
      expect(collapsed).toBe(true);
      expect(
        getPreparedRenderState(engine).foregroundScenes[0]!.laneFoldToolbarRows.some(
          (toolbar) => toolbar.threadRef === threadRef,
        ),
      ).toBe(false);
      for (const [otherIndex, otherRef] of threadRefs.entries()) {
        if (otherIndex !== index) {
          expect(
            engine.getActiveLayouts()[0]!.threadLayoutMapByRef.get(otherRef)?.lanes?.isCollapsed,
          ).toBe(initialState[otherIndex]);
        }
      }
      engine.dispatch({ type: 'toggleThread', graphIndex: 0, threadRef });
      expect(
        engine.getActiveLayouts()[0]!.threadLayoutMapByRef.get(threadRef)?.lanes?.isCollapsed,
      ).toBe(false);
    }
    for (const [index, threadRef] of threadRefs.entries()) {
      engine.dispatch({ type: 'toggleThread', graphIndex: 0, threadRef });
      engine.sync(
        createTraceEngineInputs(reorderedGraph, { settings: engine.getSnapshot().settings }),
      );
      for (const collapsedRef of threadRefs.slice(0, index + 1)) {
        expect(
          engine.getActiveLayouts()[0]!.threadLayoutMapByRef.get(collapsedRef)?.lanes?.isCollapsed,
        ).toBe(true);
      }
    }
  });

  it('reorders process bands without rebuilding their existing span lane assignments', () => {
    const graph = createCrossProcessParentChainTraceGraph('trace-engine-process-reoffset');
    const engine = createTraceEngine(graph);
    const previousLayout = engine.getActiveLayouts()[0];
    const previousLaneColumns = previousLayout?.spanLaneColumnsByChunkIndex;
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const remoteSpanRef = getRequiredSpanRef(graph, 'remote');
    const previousChildLane = previousLayout
      ? getTraceLayoutSpanLaneIndex(previousLayout, childSpanRef)
      : undefined;
    const previousRemoteLane = previousLayout
      ? getTraceLayoutSpanLaneIndex(previousLayout, remoteSpanRef)
      : undefined;
    const orderedDataset = applyTraceDatasetProcessOrder(graph.traceDataset, ['rank-b', 'rank-a']);
    const reorderedGraph = new TraceGraph(
      { traceDataset: orderedDataset },
      rebindTraceViewSnapshotDataset(graph.traceViewSnapshot, orderedDataset),
    );

    const update = engine.sync(createTraceEngineInputs(reorderedGraph));
    const reorderedLayout = engine.getActiveLayouts()[0];

    expect(update?.reason).toBe('sync');
    expect(reorderedLayout?.renderRows.map((row) => row.processId)).toEqual(['rank-b', 'rank-a']);
    expect(engine.getPreparedTrackStates()[0]?.arrangement.trackOrder).toEqual([
      'rank-b',
      'rank-a',
    ]);
    expect(engine.getPreparedTrackStates()[0]?.rows.map((row) => row.id)).toEqual([
      'rank-b',
      'rank-a',
    ]);
    expect(engine.getThreadNameOptions()).toEqual([
      { label: 'rank-a-thread', value: 'rank-a-thread' },
      { label: 'rank-b-thread', value: 'rank-b-thread' },
    ]);
    expect(reorderedLayout?.spanLaneColumnsByChunkIndex).toBe(previousLaneColumns);
    expect(
      reorderedLayout ? getTraceLayoutSpanLaneIndex(reorderedLayout, childSpanRef) : undefined,
    ).toBe(previousChildLane);
    expect(
      reorderedLayout ? getTraceLayoutSpanLaneIndex(reorderedLayout, remoteSpanRef) : undefined,
    ).toBe(previousRemoteLane);
    expect(orderedDataset.chunks).toBe(graph.traceDataset.chunks);
    expect(orderedDataset.ownerRefSnapshot).toBe(graph.traceDataset.ownerRefSnapshot);
  });

  it('hides and restores process bands without rerunning retained span lane assignment', () => {
    const graph = createCrossProcessParentChainTraceGraph('trace-engine-process-visibility');
    const engine = createTraceEngine(graph);
    const previousLaneColumns = engine.getActiveLayouts()[0]?.spanLaneColumnsByChunkIndex;
    const hiddenGraph = new TraceGraph(
      { traceDataset: graph.traceDataset },
      buildTraceViewSnapshot(graph.traceDataset, { hiddenProcessIds: ['rank-b'] }),
    );

    engine.sync(createTraceEngineInputs(hiddenGraph));

    expect(engine.getActiveLayouts()[0]?.renderRows.map((row) => row.processId)).toEqual([
      'rank-a',
    ]);
    expect(engine.getActiveLayouts()[0]?.spanLaneColumnsByChunkIndex).toBe(previousLaneColumns);
    expect(engine.getPreparedTrackStates()[0]?.rows).toEqual([
      expect.objectContaining({ id: 'rank-a', isHidden: false, isVisible: true }),
      expect.objectContaining({ id: 'rank-b', isHidden: true, isVisible: false }),
    ]);
    expect(engine.getPreparedTrackStates()[0]?.visibleTrackIds).toEqual(['rank-a']);

    const restoredGraph = new TraceGraph(
      { traceDataset: graph.traceDataset },
      buildTraceViewSnapshot(graph.traceDataset),
    );
    engine.sync(createTraceEngineInputs(restoredGraph));

    expect(engine.getActiveLayouts()[0]?.renderRows.map((row) => row.processId)).toEqual([
      'rank-a',
      'rank-b',
    ]);
    expect(engine.getActiveLayouts()[0]?.spanLaneColumnsByChunkIndex).toBe(previousLaneColumns);
    expect(engine.getPreparedTrackStates()[0]?.visibleTrackIds).toEqual(['rank-a', 'rank-b']);
    expect(restoredGraph.traceDataset.chunks).toBe(graph.traceDataset.chunks);
  });

  it('updates prepared process track collapse without materializing trace span rows', () => {
    const graph = createDependencyTraceGraph('trace-engine-prepared-track-collapse');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const engine = createTraceEngine(graph);

    expect(engine.getPreparedTrackStates()[0]?.arrangement.collapsedTrackIds).toEqual([]);

    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });

    const collapsedTrackState = engine.getPreparedTrackStates()[0];
    expect(collapsedTrackState?.arrangement.collapsedTrackIds).toEqual(['rank-a']);
    expect(collapsedTrackState?.rows[0]).toEqual(
      expect.objectContaining({
        id: 'rank-a',
        processRef,
        isCollapsed: true,
        isVisible: true,
      }),
    );
    expect(collapsedTrackState?.rows[0]).not.toHaveProperty('spans');

    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });

    expect(engine.getPreparedTrackStates()[0]?.arrangement.collapsedTrackIds).toEqual([]);
  });

  it('owns marker projections in the render snapshot with the engine event-row default', () => {
    const graph = createGlobalEventTraceGraph('trace-engine-render-snapshot');
    const engine = createTraceEngine(graph, {
      settings: {
        ...defaultTraceVisSettings,
        showGlobalEvents: true,
      },
    });
    const traceViewState = engine.getSnapshot().traceViewState;
    const derivedData = traceViewState.renderSnapshot.derivedDataByGraph[0];
    const event = derivedData?.globalEvents.visibleEvents[0];

    expect(traceViewState.renderSnapshot.derivedDataByGraph).toHaveLength(
      traceViewState.activeLayouts.length,
    );
    if (!event) {
      throw new Error('Expected one derived global event');
    }
    expect(derivedData?.globalEvents.positionMap.get(event.eventRef)?.[1]).toBe(0);
  });

  it('counts owned marker projections in retained render diagnostics', () => {
    const graph = createGlobalEventTraceGraph('trace-engine-marker-retained-size');
    const hiddenEngine = createTraceEngine(graph);
    const visibleEngine = createTraceEngine(graph, {
      settings: {
        ...defaultTraceVisSettings,
        showGlobalEvents: true,
        showInstants: true,
        showCounters: true,
      },
    });
    const derivedData =
      visibleEngine.getSnapshot().traceViewState.renderSnapshot.derivedDataByGraph[0];
    const hiddenBytes = hiddenEngine.getDiagnostics({
      includeRetainedSizeEstimates: true,
    }).traceDeckInputsSizeBytes;
    const visibleBytes = visibleEngine.getDiagnostics({
      includeRetainedSizeEstimates: true,
    }).traceDeckInputsSizeBytes;

    expect(derivedData?.globalEvents.visibleEvents).toHaveLength(1);
    expect(derivedData?.instants.visibleInstants).toHaveLength(1);
    expect(derivedData?.counters.counterPoints).toHaveLength(2);
    expect(visibleBytes).toBeGreaterThan(hiddenBytes ?? 0);
  });

  it('rebuilds binary geometry from native timing projections', () => {
    const graph = createAggregationTraceGraph('trace-engine-native-timing-aggregation');
    const engine = createTraceEngine(graph, { layoutTimingKey: 'envelope' });
    const initialRow = getPreparedRenderState(engine).foregroundScenes[0]?.rows[0];
    const initialBlockPosition = getBinaryAttributeValue(
      initialRow?.binaryBlockData,
      'getPosition',
    );
    const initialBlockFillColor = getBinaryAttributeValue(
      initialRow?.binaryBlockData,
      'getFillColor',
    );
    const initialDependencySourcePosition = getBinaryAttributeValue(
      initialRow?.binaryDependencyLineData,
      'getSourcePosition',
    );

    const update = engine.sync({
      ...createTraceEngineInputs(graph, { layoutTimingKey: 'latest_start' }),
    });
    const refreshedRow = getPreparedRenderState(engine).foregroundScenes[0]?.rows[0];
    const refreshedBlockPosition = getBinaryAttributeValue(
      refreshedRow?.binaryBlockData,
      'getPosition',
    );
    const refreshedBlockFillColor = getBinaryAttributeValue(
      refreshedRow?.binaryBlockData,
      'getFillColor',
    );
    const refreshedDependencySourcePosition = getBinaryAttributeValue(
      refreshedRow?.binaryDependencyLineData,
      'getSourcePosition',
    );

    expect(update?.reason).toBe('sync');
    expect(engine.getSnapshot().traceGraph).toBe(graph);
    expect(refreshedBlockPosition).not.toBe(initialBlockPosition);
    expect(refreshedBlockPosition?.[0]).not.toBe(initialBlockPosition?.[0]);
    expect(refreshedDependencySourcePosition).not.toBe(initialDependencySourcePosition);
    expect(refreshedDependencySourcePosition?.[0]).not.toBe(initialDependencySourcePosition?.[0]);
    expect(refreshedBlockFillColor).not.toBe(initialBlockFillColor);
    expect(refreshedBlockFillColor).toEqual(initialBlockFillColor);
  });

  it('keeps current base layouts for non-layout sync inputs', () => {
    const graph = createDependencyTraceGraph('trace-engine-owned-base-layouts');
    const engine = createTraceEngine(graph);
    const baseLayout = engine.getActiveLayouts()[0];
    const renderState = getPreparedRenderState(engine);

    const update = engine.sync({
      ...createTraceEngineInputs(graph),
      settings: {
        ...defaultTraceVisSettings,
        dependencyOpacity: 0.5,
      },
    });

    expect(update?.reason).toBe('sync');
    expect(engine.getActiveLayouts()[0]).toBe(baseLayout);
    expect(getPreparedRenderState(engine).foregroundScenes).not.toBe(renderState.foregroundScenes);
    expect(getPreparedRenderState(engine).foregroundScenes[0]?.rows[0]).not.toBe(
      renderState.foregroundScenes[0]?.rows[0],
    );
  });

  it('rebuilds RPC dependency geometry without rebuilding its existing base layout', () => {
    const process = createProcessWithSameProcessDependency('rank-a', 0);
    const dependency = process.sameProcessDependencies[0];
    if (!dependency) {
      throw new Error('Expected one RPC parent dependency');
    }
    dependency.waitMode = 'child-start-to-child-start';
    const graph = createRuntimeTraceGraph(
      buildJSONTrace([process], [], { name: 'trace-engine-vertical-rpc-dependencies' }),
    );
    const initialSettings = {
      ...defaultTraceVisSettings,
      renderRpcDependenciesVertically: false,
    } satisfies TraceVisSettings;
    const engine = createTraceEngine(graph, { settings: initialSettings });
    const previousState = engine.getSnapshot().traceViewState;
    const previousScenes = previousState.renderSnapshot.foregroundScenes;
    const previousDependencyData = previousScenes[0]?.rows[0]?.binaryDependencyLineData;

    const update = engine.sync(
      createTraceEngineInputs(graph, {
        settings: { ...initialSettings, renderRpcDependenciesVertically: true },
      }),
    );
    const nextState = engine.getSnapshot().traceViewState;
    const nextScenes = nextState.renderSnapshot.foregroundScenes;
    const nextDependencyData = nextScenes[0]?.rows[0]?.binaryDependencyLineData;

    expect(update?.reason).toBe('sync');
    expect(nextState.baseLayouts).toBe(previousState.baseLayouts);
    expect(nextState.activeLayouts).toBe(previousState.activeLayouts);
    expect(nextScenes).not.toBe(previousScenes);
    const previousSource = getBinaryAttributeValue(
      previousDependencyData,
      'getSourcePosition',
    )?.[0];
    const previousTarget = getBinaryAttributeValue(
      previousDependencyData,
      'getTargetPosition',
    )?.[0];
    const nextSource = getBinaryAttributeValue(nextDependencyData, 'getSourcePosition')?.[0];
    const nextTarget = getBinaryAttributeValue(nextDependencyData, 'getTargetPosition')?.[0];
    expect(previousSource).not.toBe(previousTarget);
    expect(nextSource).toBe(nextTarget);
    expect(nextTarget).toBe(previousTarget);
  });

  it('hides the overview without rebuilding foreground layouts or prepared render data', () => {
    const graph = createDependencyTraceGraph('trace-engine-hide-overview');
    const inputs = createTraceEngineInputs(graph);
    const engine = new TraceEngine(inputs);
    const previousState = engine.getSnapshot().traceViewState;
    const previousRenderState = previousState.renderSnapshot;
    const previousBinaryBlockData =
      previousRenderState.foregroundScenes[0]?.rows[0]?.binaryBlockData;
    const probeSpy = vi.spyOn(log, 'probe');
    probeSpy.mockClear();

    const update = engine.sync({
      ...inputs,
      settings: { ...defaultTraceVisSettings, showOverview: false },
    });

    const nextSnapshot = engine.getSnapshot();
    const nextState = nextSnapshot.traceViewState;
    const nextRenderState = nextState.renderSnapshot;
    expect(update?.reason).toBe('sync');
    expect(nextSnapshot.isOverviewEnabled).toBe(false);
    expect(nextSnapshot.shouldPrepareOverviewData).toBe(false);
    expect(nextState.baseLayouts).toBe(previousState.baseLayouts);
    expect(nextState.activeLayouts).toBe(previousState.activeLayouts);
    expect(nextState.baseLayoutExpansionState).toBe(previousState.baseLayoutExpansionState);
    expect(nextRenderState.foregroundScenes).toBe(previousRenderState.foregroundScenes);
    expect(nextRenderState.foregroundScenes[0]?.rows[0]?.binaryBlockData).toBe(
      previousBinaryBlockData,
    );
    expect(nextRenderState.pathData).toBe(previousRenderState.pathData);
    expect(nextRenderState.derivedDataByGraph).toBe(previousRenderState.derivedDataByGraph);
    expect(nextRenderState.overviewScenes).toEqual([]);
    expect(
      probeSpy.mock.calls.find(([, message]) => message === 'TraceEngine interaction')?.[2],
    ).toEqual(
      expect.objectContaining({
        outcome: 'overview-only',
        didBuild: false,
        baseLayoutsIdentityPreserved: true,
        activeLayoutsIdentityPreserved: true,
        foregroundScenesIdentityPreserved: true,
        pathDataIdentityPreserved: true,
      }),
    );
    probeSpy.mockRestore();
  });

  it.each(['density', 'icicle'] as const)(
    'restores the prepared %s overview without rebuilding foreground or minimap data',
    (collapsedActivityAggregation) => {
      const graph = createDependencyTraceGraph(
        `trace-engine-restore-${collapsedActivityAggregation}`,
      );
      const inputs = {
        ...createTraceEngineInputs(graph),
        collapsedActivityAggregation,
      };
      const engine = new TraceEngine(inputs);
      const initialState = engine.getSnapshot().traceViewState;
      const initialRenderState = initialState.renderSnapshot;
      expect(initialRenderState.overviewScenes).toHaveLength(1);

      engine.sync({
        ...inputs,
        settings: { ...defaultTraceVisSettings, showOverview: false },
      });
      engine.sync(inputs);

      const restoredState = engine.getSnapshot().traceViewState;
      const restoredRenderState = restoredState.renderSnapshot;
      expect(engine.getSnapshot().isOverviewEnabled).toBe(true);
      expect(restoredState.baseLayouts).toBe(initialState.baseLayouts);
      expect(restoredState.activeLayouts).toBe(initialState.activeLayouts);
      expect(restoredState.baseLayoutExpansionState).toBe(initialState.baseLayoutExpansionState);
      expect(restoredRenderState.foregroundScenes).toBe(initialRenderState.foregroundScenes);
      expect(restoredRenderState.overviewScenes).toBe(initialRenderState.overviewScenes);
      expect(restoredRenderState.pathData).toBe(initialRenderState.pathData);
      expect(restoredRenderState.derivedDataByGraph).toBe(initialRenderState.derivedDataByGraph);

      engine.sync({
        ...inputs,
        settings: { ...defaultTraceVisSettings, showOverview: false },
      });
      engine.sync(inputs);

      expect(getPreparedRenderState(engine).overviewScenes).toBe(initialRenderState.overviewScenes);
      expect(getPreparedRenderState(engine).foregroundScenes).toBe(
        initialRenderState.foregroundScenes,
      );
    },
  );

  it('prepares the first overview from retained layout roots without rebuilding foreground data', () => {
    const graph = createDependencyTraceGraph('trace-engine-lazy-overview');
    const hiddenInputs = createTraceEngineInputs(graph, {
      settings: { ...defaultTraceVisSettings, showOverview: false },
    });
    const engine = new TraceEngine(hiddenInputs);
    const previousState = engine.getSnapshot().traceViewState;
    const previousRenderState = previousState.renderSnapshot;

    expect(previousState.baseLayouts[0]?.minimapLayout).toBeUndefined();
    expect(previousState.baseLayoutExpansionState?.minimapLayouts).toBeUndefined();
    expect(previousRenderState.overviewScenes).toEqual([]);

    const update = engine.sync({
      ...hiddenInputs,
      settings: defaultTraceVisSettings,
    });

    const nextSnapshot = engine.getSnapshot();
    const nextState = nextSnapshot.traceViewState;
    const nextRenderState = nextState.renderSnapshot;
    expect(update?.reason).toBe('sync');
    expect(nextSnapshot.isOverviewEnabled).toBe(true);
    expect(nextSnapshot.shouldPrepareOverviewData).toBe(true);
    expect(nextState.baseLayouts[0]?.minimapLayout).toBeDefined();
    expect(nextState.baseLayoutExpansionState?.minimapLayouts?.[0]).toBe(
      nextState.baseLayouts[0]?.minimapLayout,
    );
    expect(nextState.baseLayoutExpansionState?.graphs).toBe(
      previousState.baseLayoutExpansionState?.graphs,
    );
    expect(nextState.baseLayouts[0]?.renderRows).toBe(previousState.baseLayouts[0]?.renderRows);
    expect(nextRenderState.foregroundScenes).toBe(previousRenderState.foregroundScenes);
    expect(nextRenderState.foregroundScenes[0]?.rows[0]?.binaryBlockData).toBe(
      previousRenderState.foregroundScenes[0]?.rows[0]?.binaryBlockData,
    );
    expect(nextRenderState.pathData).toBe(previousRenderState.pathData);
    expect(nextRenderState.derivedDataByGraph).toBe(previousRenderState.derivedDataByGraph);
    expect(nextRenderState.overviewScenes).toHaveLength(1);

    engine.sync(hiddenInputs);
    engine.sync({ ...hiddenInputs, settings: defaultTraceVisSettings });

    expect(engine.getSnapshot().traceViewState.baseLayouts).toBe(nextState.baseLayouts);
    expect(getPreparedRenderState(engine).overviewScenes).toBe(nextRenderState.overviewScenes);
  });

  it('preserves prepared overview scenes for comparison traces across visibility toggles', () => {
    const graph = createDependencyTraceGraph('trace-engine-overview-comparison-primary');
    const secondaryGraph = createDependencyTraceGraph('trace-engine-overview-comparison-secondary');
    const inputs = createTraceEngineInputs(graph, { secondaryTraceGraph: secondaryGraph });
    const engine = new TraceEngine(inputs);
    const initialRenderState = getPreparedRenderState(engine);
    expect(initialRenderState.overviewScenes).toHaveLength(2);

    engine.sync({
      ...inputs,
      settings: { ...defaultTraceVisSettings, showOverview: false },
    });
    engine.sync(inputs);

    expect(getPreparedRenderState(engine).foregroundScenes).toBe(
      initialRenderState.foregroundScenes,
    );
    expect(getPreparedRenderState(engine).overviewScenes).toBe(initialRenderState.overviewScenes);
    expect(getPreparedRenderState(engine).derivedDataByGraph).toBe(
      initialRenderState.derivedDataByGraph,
    );
  });

  it('updates hidden comparison overview transforms before restoring the minimap', () => {
    const graph = createDependencyTraceGraph('trace-engine-hidden-overview-transform-primary');
    const secondaryGraph = createDependencyTraceGraph(
      'trace-engine-hidden-overview-transform-secondary',
    );
    const inputs = createTraceEngineInputs(graph, { secondaryTraceGraph: secondaryGraph });
    const engine = new TraceEngine(inputs);
    const hiddenSettings = { ...defaultTraceVisSettings, showOverview: false };

    engine.sync({ ...inputs, settings: hiddenSettings });
    engine.sync({
      ...inputs,
      settings: { ...hiddenSettings, traceOffsetMs: 12.5, traceScale: 1.5 },
    });
    engine.sync({
      ...inputs,
      settings: { ...defaultTraceVisSettings, traceOffsetMs: 12.5, traceScale: 1.5 },
    });

    const secondaryOverviewScene = getPreparedRenderState(engine).overviewScenes[1];
    expect(secondaryOverviewScene?.modelMatrix?.transformAsPoint([0, 0, 0])?.[0]).toBe(12.5);
  });

  it('prepares a disabled overview during focused selection and restores it after focus clears', () => {
    const graph = createDependencyTraceGraph('trace-engine-focused-lazy-overview');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const hiddenInputs = createTraceEngineInputs(graph, {
      settings: { ...defaultTraceVisSettings, showOverview: false },
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });
    const engine = new TraceEngine(hiddenInputs);
    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef, isExtendedSelection: true });
    const focusedInputs = { ...hiddenInputs, selectedSpanRefs: [parentSpanRef] };
    engine.sync(focusedInputs);
    const focusedRenderState = getPreparedRenderState(engine);

    engine.sync({
      ...focusedInputs,
      settings: defaultTraceVisSettings,
    });

    const focusedSnapshot = engine.getSnapshot();
    expect(focusedSnapshot.shouldPrepareOverviewData).toBe(true);
    expect(focusedSnapshot.isOverviewEnabled).toBe(false);
    expect(focusedSnapshot.traceViewState.baseLayouts[0]?.minimapLayout).toBeDefined();
    expect(focusedSnapshot.traceViewState.activeLayouts[0]?.minimapLayout).toBeDefined();
    expect(getPreparedRenderState(engine).foregroundScenes).toBe(
      focusedRenderState.foregroundScenes,
    );
    expect(getPreparedRenderState(engine).overviewScenes).toEqual([]);

    engine.dispatch({ type: 'clearSelection' });

    expect(engine.getSnapshot().isOverviewEnabled).toBe(true);
    expect(getPreparedRenderState(engine).overviewScenes).toHaveLength(1);
  });

  it('rebuilds render data when overview visibility changes with another render setting', () => {
    const graph = createDependencyTraceGraph('trace-engine-overview-render-invalidation');
    const engine = createTraceEngine(graph);
    const previousRenderState = getPreparedRenderState(engine);

    engine.sync({
      ...createTraceEngineInputs(graph),
      settings: {
        ...defaultTraceVisSettings,
        showOverview: false,
        dependencyOpacity: 0.5,
      },
    });

    expect(getPreparedRenderState(engine).foregroundScenes).not.toBe(
      previousRenderState.foregroundScenes,
    );
    expect(getPreparedRenderState(engine).overviewScenes).toEqual([]);
  });

  it('updates only secondary scene matrices for comparison transform syncs', () => {
    const graph = createDependencyTraceGraph('trace-engine-transform-primary');
    const secondaryGraph = createDependencyTraceGraph('trace-engine-transform-secondary');
    const engine = createTraceEngine(graph, { secondaryTraceGraph: secondaryGraph });
    const previousTraceViewState = engine.getSnapshot().traceViewState;
    const previousRenderState = previousTraceViewState.renderSnapshot;
    const previousSecondaryRow = previousRenderState.foregroundScenes[1]?.rows[0];

    const update = engine.sync({
      ...createTraceEngineInputs(graph, { secondaryTraceGraph: secondaryGraph }),
      settings: {
        ...defaultTraceVisSettings,
        dependencyKeywords: [],
        selectedThreadNames: [],
        traceOffsetMs: 12.5,
        traceScale: 1.5,
      },
    });
    const nextTraceViewState = engine.getSnapshot().traceViewState;
    const nextRenderState = nextTraceViewState.renderSnapshot;
    const nextSecondaryScene = nextRenderState.foregroundScenes[1];

    expect(update?.reason).toBe('sync');
    expect(nextTraceViewState.baseLayouts).toBe(previousTraceViewState.baseLayouts);
    expect(nextTraceViewState.activeLayouts).toBe(previousTraceViewState.activeLayouts);
    expect(nextRenderState.pathData).toBe(previousRenderState.pathData);
    expect(nextRenderState.derivedDataByGraph).toBe(previousRenderState.derivedDataByGraph);
    expect(nextRenderState.foregroundScenes[0]).toBe(previousRenderState.foregroundScenes[0]);
    expect(nextSecondaryScene).not.toBe(previousRenderState.foregroundScenes[1]);
    expect(nextSecondaryScene?.rows).toBe(previousRenderState.foregroundScenes[1]?.rows);
    expect(nextSecondaryScene?.processRowActions).toBe(
      previousRenderState.foregroundScenes[1]?.processRowActions,
    );
    expect(nextSecondaryScene?.processRowActions).toBe(
      nextRenderState.foregroundScenes[0]?.processRowActions,
    );
    expect(nextSecondaryScene?.rows[0]).toBe(previousSecondaryRow);
    expect(nextSecondaryScene?.rows[0]?.binaryBlockData).toBe(
      previousSecondaryRow?.binaryBlockData,
    );
    expect(nextRenderState.overviewScenes[0]).toBe(previousRenderState.overviewScenes[0]);
    expect(nextRenderState.overviewScenes[1]?.rows).toBe(
      previousRenderState.overviewScenes[1]?.rows,
    );
    expect(nextSecondaryScene?.modelMatrix?.transformAsPoint([0, 0, 0])?.[0]).toBe(12.5);
  });

  it('keeps current base layouts when normal selection changes without focus', () => {
    const graph = createDependencyTraceGraph('trace-engine-layout-reuse');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const engine = createTraceEngine(graph);
    const baseLayout = engine.getActiveLayouts()[0];
    const renderState = getPreparedRenderState(engine);

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef });

    expect(engine.getFocusedSelectionSpanRefs()).toEqual([]);
    expect(engine.getActiveLayouts()[0]).toBe(baseLayout);
    const nextRenderState = getPreparedRenderState(engine);
    expect(nextRenderState.foregroundScenes).toBe(renderState.foregroundScenes);
    expect(nextRenderState.overviewScenes).toBe(renderState.overviewScenes);
    expect(nextRenderState.pathData).toBe(renderState.pathData);
  });

  it('keeps controlled normal selection sync overlay-only', () => {
    const graph = createDependencyTraceGraph('trace-engine-controlled-selection-reuse');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const engine = createTraceEngine(graph);
    const baseLayout = engine.getActiveLayouts()[0];
    const renderState = getPreparedRenderState(engine);

    engine.sync({
      ...createTraceEngineInputs(graph),
      selectedSpanRefs: [parentSpanRef],
    });

    expect(engine.getFocusedSelectionSpanRefs()).toEqual([]);
    expect(engine.getActiveLayouts()[0]).toBe(baseLayout);
    const nextRenderState = getPreparedRenderState(engine);
    expect(nextRenderState.foregroundScenes).toBe(renderState.foregroundScenes);
    expect(nextRenderState.overviewScenes).toBe(renderState.overviewScenes);
    expect(nextRenderState.pathData).toBe(renderState.pathData);
  });

  it('does not accept an unrelated default-selection echo', () => {
    const graph = createDependencyTraceGraph('trace-engine-default-selection-navigation');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const inputs = createTraceEngineInputs(graph);
    const engine = new TraceEngine(inputs);
    const previousSnapshot = engine.getSnapshot();

    const update = engine.sync({
      ...inputs,
      selectedSpanRefs: [parentSpanRef],
      defaultSelectedSpanRefs: [childSpanRef],
    });

    expect(update?.reason).toBe('sync');
    expect(engine.getSnapshot()).not.toBe(previousSnapshot);
  });

  it('emits interaction outcomes, phase timings, and render identity flags', () => {
    const graph = createDependencyTraceGraph('trace-engine-probe-enabled');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const inputs = createTraceEngineInputs(graph);
    const engine = new TraceEngine(inputs);
    const probeSpy = vi.spyOn(log, 'probe');
    probeSpy.mockClear();
    const echoedSelectionInputs = {
      ...inputs,
      selectedSpanRefs: [parentSpanRef],
      defaultSelectedSpanRefs: [parentSpanRef],
    };

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef });
    engine.sync(echoedSelectionInputs);
    engine.sync(echoedSelectionInputs);
    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef, isExtendedSelection: true });
    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });

    const interactionProbeCalls = probeSpy.mock.calls.filter(
      ([, message]) => message === 'TraceEngine interaction',
    );
    expect(interactionProbeCalls).toHaveLength(5);
    expect(interactionProbeCalls[0]?.[2]).toEqual(
      expect.objectContaining({
        operation: 'dispatch',
        actionType: 'selectSpan',
        reason: 'selectSpan',
        outcome: 'overlay-only',
        didBuild: false,
        revisionChanged: true,
        baseLayoutsIdentityPreserved: true,
        renderSnapshotIdentityPreserved: true,
        foregroundScenesIdentityPreserved: true,
        overviewScenesIdentityPreserved: true,
        pathDataIdentityPreserved: true,
        selectionDurationMs: expect.any(Number),
        collapseRuntimeDurationMs: expect.any(Number),
        snapshotBuildDurationMs: expect.any(Number),
        durationMs: expect.any(Number),
      }),
    );
    expect(interactionProbeCalls[0]?.[2]).not.toHaveProperty('buildPhaseTimings');
    expect(interactionProbeCalls[1]?.[2]).toEqual(
      expect.objectContaining({
        operation: 'sync',
        reason: 'sync',
        outcome: 'host-echo',
        didBuild: false,
        revisionChanged: false,
        snapshotIdentityPreserved: true,
        traceViewStateIdentityPreserved: true,
        selectionDurationMs: null,
        collapseRuntimeDurationMs: null,
        snapshotBuildDurationMs: null,
        durationMs: expect.any(Number),
      }),
    );
    expect(interactionProbeCalls[1]?.[2]).not.toHaveProperty('buildPhaseTimings');
    expect(interactionProbeCalls[2]?.[2]).toEqual(
      expect.objectContaining({
        operation: 'sync',
        outcome: 'inputs-equal',
        didBuild: false,
        revisionChanged: false,
        snapshotIdentityPreserved: true,
        traceViewStateIdentityPreserved: true,
        selectionDurationMs: null,
        collapseRuntimeDurationMs: null,
        snapshotBuildDurationMs: null,
        durationMs: expect.any(Number),
      }),
    );
    expect(interactionProbeCalls[2]?.[2]).not.toHaveProperty('buildPhaseTimings');
    expect(interactionProbeCalls[3]?.[2]).toEqual(
      expect.objectContaining({
        operation: 'dispatch',
        actionType: 'selectSpan',
        outcome: 'focused-relayout',
        didBuild: true,
        baseLayoutsIdentityPreserved: true,
        activeLayoutsIdentityPreserved: false,
        selectionDurationMs: expect.any(Number),
        collapseRuntimeDurationMs: expect.any(Number),
        snapshotBuildDurationMs: expect.any(Number),
        buildPhaseTimings: expect.any(Object),
      }),
    );
    expect(interactionProbeCalls[4]?.[2]).toEqual(
      expect.objectContaining({
        operation: 'dispatch',
        actionType: 'toggleProcess',
        outcome: 'base-relayout',
        didBuild: true,
        baseLayoutsIdentityPreserved: false,
        selectionDurationMs: null,
        collapseRuntimeDurationMs: expect.any(Number),
        snapshotBuildDurationMs: expect.any(Number),
        buildPhaseTimings: expect.any(Object),
      }),
    );
    probeSpy.mockRestore();
  });

  it('accepts focused selection host echoes without rebuilding or notifying', () => {
    const graph = createDependencyTraceGraph('trace-engine-focused-selection-echo');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const inputs = createTraceEngineInputs(graph, {
      selectionPolicy: { type: 'dependency-chain' },
    });
    const engine = new TraceEngine(inputs);
    const listener = vi.fn();
    engine.subscribe(listener);

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef, isExtendedSelection: true });
    const snapshot = engine.getSnapshot();
    const renderState = getPreparedRenderState(engine);
    listener.mockClear();

    const update = engine.sync({
      ...inputs,
      selectedSpanRefs: [parentSpanRef],
    });

    expect(update).toBeNull();
    expect(engine.getSnapshot()).toBe(snapshot);
    expect(getPreparedRenderState(engine)).toBe(renderState);
    expect(engine.getSnapshot().revision).toBe(snapshot.revision);
    expect(listener).not.toHaveBeenCalled();
  });

  it('rebuilds render data when selection expands a collapsed process', () => {
    const graph = createDependencyTraceGraph('trace-engine-selection-expands-process');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const engine = createTraceEngine(graph, { defaultExpandProcess: false });
    const baseLayout = engine.getActiveLayouts()[0];
    const renderState = getPreparedRenderState(engine);

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef });

    expect(engine.getActiveLayouts()[0]).not.toBe(baseLayout);
    expect(getPreparedRenderState(engine).foregroundScenes).not.toBe(renderState.foregroundScenes);
  });

  it('enters focused relayout on focus selection and restores base layouts when cleared', () => {
    const graph = createDependencyTraceGraph('trace-engine-focus');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });
    const baseLayout = engine.getActiveLayouts()[0];
    const baseMinimapLayout = baseLayout?.minimapLayout?.traceLayout;
    if (!baseMinimapLayout) {
      throw new Error('Expected base minimap layout.');
    }

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef, isExtendedSelection: true });

    const focusedSnapshot = engine.getSnapshot();
    expect(engine.getFocusedSelectionSpanRefs()).toEqual([parentSpanRef, childSpanRef]);
    expect(engine.getActiveLayouts()[0]).not.toBe(baseLayout);
    expect(engine.getActiveLayouts()[0]?.minimapLayout?.traceLayout).toBe(baseMinimapLayout);
    expect(focusedSnapshot.isOverviewEnabled).toBe(false);
    expect(focusedSnapshot.shouldPrepareOverviewData).toBe(true);
    expect(getPreparedRenderState(engine).overviewScenes).toEqual([]);

    engine.dispatch({ type: 'clearSelection' });

    const clearedSnapshot = engine.getSnapshot();
    expect(engine.getFocusedSelectionSpanRefs()).toEqual([]);
    expect(engine.getActiveLayouts()[0]).toBe(baseLayout);
    expect(clearedSnapshot.isOverviewEnabled).toBe(true);
    expect(getPreparedRenderState(engine).overviewScenes).toHaveLength(1);
  });

  it('keeps focus latched across plain selection and toggles focus for the current selection', () => {
    const graph = createDependencyTraceGraph('trace-engine-latched-focus');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const sameProcessDependencyRef = Array.from(
      graph.iterateVisibleSameProcessDependencyRefsByProcess(graph.getProcessRefs()[0]!),
    )[0];
    if (sameProcessDependencyRef == null) {
      throw new Error('Expected same-process dependency ref');
    }
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });
    const baseLayout = engine.getActiveLayouts()[0];

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef, isExtendedSelection: true });
    const focusedTraceViewState = engine.getSnapshot().traceViewState;

    engine.dispatch({ type: 'selectSpan', spanRef: childSpanRef });

    expect(engine.getSelectedSpanRefs()).toEqual([childSpanRef]);
    expect(engine.getFocusedSpanRef()).toBe(parentSpanRef);
    expect(engine.getFocusedSelectionSpanRefs()).toEqual([parentSpanRef, childSpanRef]);
    expect(engine.getSnapshot().traceViewState).toBe(focusedTraceViewState);
    expect(
      engine
        .getSnapshot()
        .selectedSameProcessDependencyDirectionByRef.get(sameProcessDependencyRef),
    ).toBe('outgoing');

    engine.dispatch({ type: 'toggleFocusedSelection' });

    expect(engine.getSelectedSpanRefs()).toEqual([childSpanRef]);
    expect(engine.getFocusedSpanRef()).toBe(childSpanRef);
    expect(engine.getFocusedSelectionSpanRefs()[0]).toBe(childSpanRef);
    expect(engine.getActiveLayouts()[0]).not.toBe(baseLayout);
    expect(
      engine
        .getSnapshot()
        .selectedSameProcessDependencyDirectionByRef.get(sameProcessDependencyRef),
    ).toBe('incoming');

    engine.dispatch({ type: 'toggleFocusedSelection' });

    expect(engine.getSelectedSpanRefs()).toEqual([childSpanRef]);
    expect(engine.getFocusedSpanRef()).toBeNull();
    expect(engine.getFocusedSelectionSpanRefs()).toEqual([]);
    expect(engine.getActiveLayouts()[0]).toBe(baseLayout);
  });

  it('retains explicit cross-process dependencies across plain selection while focus is latched', () => {
    const graph = createCrossProcessParentChainTraceGraph('trace-engine-latched-cross-dependency');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const remoteSpanRef = getRequiredSpanRef(graph, 'remote');
    const crossProcessDependencyRef = Array.from(
      graph.iterateVisibleCrossProcessDependencyRefs(),
    )[0];
    if (crossProcessDependencyRef == null) {
      throw new Error('Expected cross-process dependency ref');
    }
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });

    engine.dispatch({
      type: 'selectSpan',
      spanRef: parentSpanRef,
      selectedCrossProcessDependencyRefs: [crossProcessDependencyRef],
      selectedCrossProcessDependencyDirectionByRef: new Map([
        [crossProcessDependencyRef, 'outgoing'],
      ]),
      isExtendedSelection: true,
    });

    engine.dispatch({ type: 'selectSpan', spanRef: childSpanRef });

    expect(engine.getFocusedSpanRef()).toBe(parentSpanRef);
    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toEqual([
      crossProcessDependencyRef,
    ]);
    expect(
      engine
        .getSnapshot()
        .selectedCrossProcessDependencyDirectionByRef.get(crossProcessDependencyRef),
    ).toBe('outgoing');
    expect(engine.getFocusedSelectionSpanRefs()).toContain(remoteSpanRef);

    engine.dispatch({ type: 'toggleFocusedSelection' });

    expect(engine.getFocusedSpanRef()).toBe(childSpanRef);
    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toEqual([
      crossProcessDependencyRef,
    ]);
    expect(
      engine
        .getSnapshot()
        .selectedCrossProcessDependencyDirectionByRef.get(crossProcessDependencyRef),
    ).toBe('outgoing');
    expect(engine.getFocusedSelectionSpanRefs()).toContain(remoteSpanRef);
  });

  it('clears latched focus independently of the current selected span', () => {
    const graph = createDependencyTraceGraph('trace-engine-explicit-clear-focus');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef, isExtendedSelection: true });
    engine.dispatch({ type: 'selectSpan', spanRef: childSpanRef });
    expect(engine.getFocusedSpanRef()).toBe(parentSpanRef);
    expect(engine.getSelectedSpanRefs()).toEqual([childSpanRef]);

    engine.dispatch({ type: 'clearFocusedSelection' });

    expect(engine.getFocusedSpanRef()).toBeNull();
    expect(engine.getSelectedSpanRefs()).toEqual([childSpanRef]);
  });

  it('retains explicit cross-process dependencies across controlled selection while focus is latched', () => {
    const graph = createCrossProcessParentChainTraceGraph(
      'trace-engine-latched-controlled-cross-dependency',
    );
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const remoteSpanRef = getRequiredSpanRef(graph, 'remote');
    const crossProcessDependencyRef = Array.from(
      graph.iterateVisibleCrossProcessDependencyRefs(),
    )[0];
    if (crossProcessDependencyRef == null) {
      throw new Error('Expected cross-process dependency ref');
    }
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });

    engine.dispatch({
      type: 'selectSpan',
      spanRef: parentSpanRef,
      selectedCrossProcessDependencyRefs: [crossProcessDependencyRef],
      selectedCrossProcessDependencyDirectionByRef: new Map([
        [crossProcessDependencyRef, 'outgoing'],
      ]),
      isExtendedSelection: true,
    });

    engine.dispatch({ type: 'setSelection', selectedSpanRefs: [childSpanRef] });

    expect(engine.getFocusedSpanRef()).toBe(parentSpanRef);
    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toEqual([
      crossProcessDependencyRef,
    ]);
    expect(
      engine
        .getSnapshot()
        .selectedCrossProcessDependencyDirectionByRef.get(crossProcessDependencyRef),
    ).toBe('outgoing');
    expect(engine.getFocusedSelectionSpanRefs()).toContain(remoteSpanRef);

    engine.dispatch({ type: 'toggleFocusedSelection' });

    expect(engine.getFocusedSpanRef()).toBe(childSpanRef);
    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toEqual([
      crossProcessDependencyRef,
    ]);
    expect(
      engine
        .getSnapshot()
        .selectedCrossProcessDependencyDirectionByRef.get(crossProcessDependencyRef),
    ).toBe('outgoing');

    engine.dispatch({
      type: 'setSelection',
      selectedSpanRefs: [childSpanRef],
      selectedCrossProcessDependencyRefs: [],
    });

    expect(engine.getSnapshot().selectedCrossProcessDependencyRefs).toBeUndefined();
    expect(engine.getFocusedSelectionSpanRefs()).not.toContain(remoteSpanRef);
  });

  it('retains explicit cross-process dependencies alongside focused parent chains', () => {
    const graph = createCrossProcessParentChainTraceGraph('trace-engine-focused-cross-dependency');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const grandparentSpanRef = getRequiredSpanRef(graph, 'grandparent');
    const remoteSpanRef = getRequiredSpanRef(graph, 'remote');
    const crossProcessDependencyRef = Array.from(
      graph.iterateVisibleCrossProcessDependencyRefs(),
    )[0];
    if (crossProcessDependencyRef == null) {
      throw new Error('Expected cross-process dependency ref');
    }
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });

    engine.dispatch({
      type: 'selectSpan',
      spanRef: childSpanRef,
      selectedCrossProcessDependencyRefs: [crossProcessDependencyRef],
      isExtendedSelection: true,
    });

    expect([...engine.getSnapshot().selectedSameProcessDependencyRefs!]).toHaveLength(2);
    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toEqual([
      crossProcessDependencyRef,
    ]);
    expect(
      engine
        .getSnapshot()
        .selectedCrossProcessDependencyDirectionByRef.get(crossProcessDependencyRef),
    ).toBe('incoming');
    expect(engine.getFocusedSelectionSpanRefs()).toEqual([
      childSpanRef,
      parentSpanRef,
      grandparentSpanRef,
      remoteSpanRef,
    ]);
  });

  it('focuses transitive parent ancestors and descendants across three process ranks', () => {
    const graph = createTransitiveCrossProcessParentChainTraceGraph(
      'trace-engine-transitive-cross-process-parent-focus',
    );
    const selectedSpanRef = getRequiredSpanRef(graph, 'selected-rank-b');
    const ancestorSpanRef = getRequiredSpanRef(graph, 'ancestor-rank-a');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent-rank-a');
    const localChildSpanRef = getRequiredSpanRef(graph, 'child-rank-b');
    const remoteChildSpanRef = getRequiredSpanRef(graph, 'child-rank-c');
    const remoteGrandchildSpanRef = getRequiredSpanRef(graph, 'grandchild-rank-c');
    const engine = createTraceEngine(graph, {
      defaultExpandProcess: false,
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });
    const collapsedLayout = engine.getActiveLayouts()[0];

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
    expect([...engine.getSnapshot().selectedSameProcessDependencyRefs!]).toHaveLength(3);
    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toHaveLength(2);
    expect(engine.getSerializedExpandedProcessIds()).toEqual(['rank-a', 'rank-b', 'rank-c']);
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.size).toBe(0);
    expect(engine.getActiveLayouts()[0]).not.toBe(collapsedLayout);
    expect(
      getPreparedRenderState(engine).foregroundScenes[0]?.rows.map(({ row }) => ({
        processId: row.processId,
        isCollapsed: row.isCollapsed,
      })),
    ).toEqual([
      { processId: 'rank-a', isCollapsed: false },
      { processId: 'rank-b', isCollapsed: false },
      { processId: 'rank-c', isCollapsed: false },
    ]);
  });

  it('preserves explicit cross-process dependency directions when focused selection toggles', () => {
    const graph = createCrossProcessParentChainTraceGraph('trace-engine-focus-cross-direction');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const remoteSpanRef = getRequiredSpanRef(graph, 'remote');
    const crossProcessDependencyRef = Array.from(
      graph.iterateVisibleCrossProcessDependencyRefs(),
    )[0];
    if (crossProcessDependencyRef == null) {
      throw new Error('Expected cross-process dependency ref');
    }
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });

    engine.dispatch({
      type: 'setSelection',
      selectedSpanRefs: [childSpanRef],
      selectedCrossProcessDependencyRefs: [crossProcessDependencyRef],
      selectedCrossProcessDependencyDirectionByRef: new Map([
        [crossProcessDependencyRef, 'outgoing'],
      ]),
    });

    expect(
      engine
        .getSnapshot()
        .selectedCrossProcessDependencyDirectionByRef.get(crossProcessDependencyRef),
    ).toBe('outgoing');

    engine.dispatch({ type: 'toggleFocusedSelection' });

    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toEqual([
      crossProcessDependencyRef,
    ]);
    expect(
      engine
        .getSnapshot()
        .selectedCrossProcessDependencyDirectionByRef.get(crossProcessDependencyRef),
    ).toBe('outgoing');
    expect(engine.getFocusedSelectionSpanRefs()).toContain(remoteSpanRef);

    engine.dispatch({ type: 'toggleFocusedSelection' });

    expect([...engine.getSnapshot().selectedCrossProcessDependencyRefs!]).toEqual([
      crossProcessDependencyRef,
    ]);
    expect(
      engine
        .getSnapshot()
        .selectedCrossProcessDependencyDirectionByRef.get(crossProcessDependencyRef),
    ).toBe('outgoing');
  });

  it('selects immediate visible dependency overlays from engine actions', () => {
    const graph = createDependencyTraceGraph('trace-engine-immediate');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const visibleDependencyRef = Array.from(
      graph.iterateVisibleSameProcessDependencyRefsByProcess(processRef),
    ).at(0);
    if (visibleDependencyRef == null) {
      throw new Error('Expected visible dependency ref');
    }
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'immediate-visible-dependencies' },
    });
    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef });

    expect([...engine.getSnapshot().selectedSameProcessDependencyRefs!]).toEqual([
      visibleDependencyRef,
    ]);
    expect(
      engine.getSnapshot().selectedSameProcessDependencyDirectionByRef.get(visibleDependencyRef),
    ).toBe('outgoing');
  });

  it('caps unfiltered immediate visible dependency overlays before card materialization', () => {
    const graph = createRuntimeTraceGraph(
      buildJSONTrace([createProcessWithManyImmediateDependencies('rank-a', 0, 101)], [], {
        name: 'trace-engine-immediate-cap',
      }),
    );
    const selectedSpanRef = getRequiredSpanRef(graph, 'selected');
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'immediate-visible-dependencies' },
    });
    engine.dispatch({ type: 'selectSpan', spanRef: selectedSpanRef });

    const snapshot = engine.getSnapshot();
    const selectedDependencyRefs = [...(snapshot.selectedSameProcessDependencyRefs ?? [])];
    expect(selectedDependencyRefs).toHaveLength(200);
    expect(
      selectedDependencyRefs.filter(
        (dependencyRef) =>
          snapshot.selectedSameProcessDependencyDirectionByRef.get(dependencyRef) === 'incoming',
      ),
    ).toHaveLength(100);
    expect(
      selectedDependencyRefs.filter(
        (dependencyRef) =>
          snapshot.selectedSameProcessDependencyDirectionByRef.get(dependencyRef) === 'outgoing',
      ),
    ).toHaveLength(100);
  });

  it('caps stitched immediate parent overlays whose original endpoints are filtered', () => {
    const graph = createRuntimeTraceGraph(
      buildJSONTrace([createProcessWithFilteredIncomingDependencies('rank-a', 0, 101)], [], {
        name: 'trace-engine-filtered-immediate-cap',
      }),
      { spanFilters: ['filtered-'] },
    );
    const selectedSpanRef = getRequiredSpanRef(graph, 'selected');
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'immediate-visible-dependencies' },
    });
    engine.dispatch({ type: 'selectSpan', spanRef: selectedSpanRef });

    const snapshot = engine.getSnapshot();
    const selectedDependencyRefs = [...(snapshot.selectedSameProcessDependencyRefs ?? [])];
    expect(selectedDependencyRefs).toHaveLength(100);
    expect(
      selectedDependencyRefs.every(
        (dependencyRef) =>
          snapshot.selectedSameProcessDependencyDirectionByRef.get(dependencyRef) === 'incoming',
      ),
    ).toBe(true);
  });

  it('renders every parent-chain dependency overlay without entering focused layout', () => {
    const graph = createParentChainTraceGraph('trace-engine-chain');
    const grandparentSpanRef = getRequiredSpanRef(graph, 'grandparent');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const visibleDependencyRefs = Array.from(
      graph.iterateVisibleSameProcessDependencyRefsByProcess(graph.getProcessRefs()[0]!),
    );
    expect(visibleDependencyRefs).toHaveLength(2);
    const visibleDirectionalRefsSpy = vi.spyOn(graph, 'getVisibleDirectionalDependencyRefSlice');
    const incomingParentRefsSpy = vi.spyOn(graph, 'getSpanIncomingParentDependencyRefs');
    const outgoingRefsSpy = vi.spyOn(graph, 'getSpanOutgoingDependencyRefs');
    const engine = createTraceEngine(graph, {
      selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
    });

    engine.dispatch({ type: 'selectSpan', spanRef: childSpanRef });

    expect(engine.getSnapshot().extendedSelectionSpanRefs).toEqual([]);
    const selectedDependencyRefs = [
      ...(engine.getSnapshot().selectedSameProcessDependencyRefs ?? []),
    ];
    expect(selectedDependencyRefs).toHaveLength(2);
    expect(selectedDependencyRefs).toEqual(expect.arrayContaining(visibleDependencyRefs));
    expect(engine.getFocusedSpanRef()).toBeNull();
    expect(incomingParentRefsSpy).toHaveBeenCalled();
    expect(outgoingRefsSpy).toHaveBeenCalled();
    expect(visibleDirectionalRefsSpy).not.toHaveBeenCalled();

    engine.dispatch({ type: 'selectSpan', spanRef: childSpanRef, isExtendedSelection: true });

    expect(engine.getSnapshot().extendedSelectionSpanRefs).toEqual([
      parentSpanRef,
      grandparentSpanRef,
    ]);
    expect(engine.getFocusedSelectionSpanRefs()).toEqual([
      childSpanRef,
      parentSpanRef,
      grandparentSpanRef,
    ]);
  });

  it('owns process and thread collapse interactions', () => {
    const graph = createDependencyTraceGraph('trace-engine-collapse');
    const processRef = graph.getProcessRefs()[0];
    const threadRef = graph.getThreadRefs()[0];
    if (processRef == null || threadRef == null) {
      throw new Error('Expected process and thread refs');
    }
    const engine = createTraceEngine(graph);

    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.has(processRef)).toBe(
      true,
    );

    engine.dispatch({ type: 'toggleThread', graphIndex: 0, threadRef });
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedThreadRefs.has(threadRef)).toBe(
      true,
    );
  });

  it.each(['separate-threads', 'combine-threads'] as const)(
    'reveals and hides process lanes in ten-lane increments (%s)',
    (trackAggregationMode) => {
      const graph = createRuntimeTraceGraph(
        buildJSONTrace(
          [
            createOverlappingLaneProcess('rank-a', 0, 28),
            createOverlappingLaneProcess('rank-b', 1, 15),
          ],
          [],
          { name: 'trace-engine-adjust-process-lanes' },
        ),
      );
      const [processRef, unrelatedProcessRef] = graph.getProcessRefs();
      if (processRef == null || unrelatedProcessRef == null) {
        throw new Error('Expected independent target and unrelated processes');
      }
      const threadRef = graph.getThreadRefsByProcessRef(processRef)[0];
      const unrelatedThreadRef = graph.getThreadRefsByProcessRef(unrelatedProcessRef)[0];
      if (threadRef == null || unrelatedThreadRef == null) {
        throw new Error('Expected canonical target and unrelated threads');
      }
      const engine = createTraceEngine(graph, {
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode,
          maxVisibleLanesPerThread: 8,
          maxVisibleLanesUnlimited: false,
        },
      });
      const initialLayout = engine.getActiveLayouts()[0];
      const initialVisibleLaneCount =
        initialLayout?.threadLayoutMapByRef.get(threadRef)?.lanes?.renderedLaneCount;
      const unrelatedVisibleLaneCount =
        initialLayout?.threadLayoutMapByRef.get(unrelatedThreadRef)?.lanes?.renderedLaneCount;
      if (initialVisibleLaneCount == null || unrelatedVisibleLaneCount == null) {
        throw new Error('Expected capped initial lane counts');
      }

      const update = engine.dispatch({
        type: 'adjustLaneFold',
        graphIndex: 0,
        processRef,
        mode: 'reveal-process-lanes',
        laneCount: 10,
      });
      expect(update.reason).toBe('adjustLaneFold');
      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes
          ?.visibleLaneIndices,
      ).toHaveLength(Math.min(28, initialVisibleLaneCount + 10));

      engine.dispatch({
        type: 'adjustLaneFold',
        graphIndex: 0,
        processRef,
        mode: 'reveal-process-lanes',
        laneCount: 10,
      });
      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes
          ?.visibleLaneIndices,
      ).toHaveLength(Math.min(28, initialVisibleLaneCount + 20));

      engine.dispatch({
        type: 'adjustLaneFold',
        graphIndex: 0,
        processRef,
        mode: 'hide-process-lanes',
        laneCount: 10,
      });
      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes
          ?.visibleLaneIndices,
      ).toHaveLength(Math.min(28, initialVisibleLaneCount + 20) - 10);
      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(unrelatedThreadRef)?.lanes
          ?.visibleLaneIndices,
      ).toBeUndefined();
      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(unrelatedThreadRef)?.lanes
          ?.renderedLaneCount,
      ).toBe(unrelatedVisibleLaneCount);
    },
  );

  it('adjusts one separate thread without changing its neighboring thread', () => {
    const process = createOverlappingLaneProcess('rank-a', 0, 24);
    const otherThread = {
      ...createThread('rank-a'),
      threadId: 'rank-a-other-thread' as TraceThreadId,
      name: 'rank-a-other-thread',
    } satisfies TraceThread;
    const otherSpans = Array.from({ length: 18 }, (_, index) =>
      createSpan(`other-lane-${index}`, otherThread, { startTimeMs: 0, endTimeMs: 10 }),
    );
    process.threads.push(otherThread);
    process.threadMap[otherThread.threadId] = otherThread;
    process.spans.push(...otherSpans);
    for (const span of otherSpans) {
      process.spanMap[span.spanId] = span;
    }
    const graph = createRuntimeTraceGraph(
      buildJSONTrace([process], [], { name: 'trace-engine-adjust-one-thread' }),
    );
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected canonical process ref');
    }
    const [threadRef, otherThreadRef] = graph.getThreadRefsByProcessRef(processRef);
    if (threadRef == null || otherThreadRef == null) {
      throw new Error('Expected independent canonical thread refs');
    }
    const engine = createTraceEngine(graph, {
      settings: {
        ...defaultTraceVisSettings,
        trackAggregationMode: 'separate-threads',
        maxVisibleLanesPerThread: 8,
        maxVisibleLanesUnlimited: false,
      },
    });

    engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: 0,
      processRef,
      mode: 'unfold-process',
    });
    const unrelatedVisibleLanes = engine
      .getActiveLayouts()[0]
      ?.threadLayoutMapByRef.get(otherThreadRef)?.lanes?.visibleLaneIndices;
    engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: 0,
      processRef,
      threadRef,
      mode: 'hide-thread-lanes',
      laneCount: 10,
    });

    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toHaveLength(14);
    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(otherThreadRef)?.lanes
        ?.visibleLaneIndices,
    ).toEqual(unrelatedVisibleLanes);

    engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: 0,
      processRef,
      threadRef,
      mode: 'reveal-thread-lanes',
      laneCount: 10,
    });
    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toHaveLength(24);
  });

  it.each(['separate-threads', 'combine-threads'] as const)(
    'keeps incremental folds scoped to the owning comparison graph (%s)',
    (trackAggregationMode) => {
      const sharedThreadId = 'shared-adjustment-thread' as TraceThreadId;
      const primaryGraph = createRuntimeTraceGraph(
        buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 24, sharedThreadId)], [], {
          name: 'trace-engine-primary-lane-adjustment',
        }),
      );
      const comparisonGraph = createRuntimeTraceGraph(
        buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 24, sharedThreadId)], [], {
          name: 'trace-engine-comparison-lane-adjustment',
        }),
      );
      const processRef = primaryGraph.getProcessRefs()[0];
      const primaryThreadRef = primaryGraph.getThreadRefs()[0];
      const comparisonThreadRef = comparisonGraph.getThreadRefs()[0];
      if (processRef == null || primaryThreadRef == null || comparisonThreadRef == null) {
        throw new Error('Expected graph-owned adjustment refs');
      }
      const engine = createTraceEngine(primaryGraph, {
        secondaryTraceGraph: comparisonGraph,
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode,
          maxVisibleLanesPerThread: 8,
          maxVisibleLanesUnlimited: false,
        },
      });

      engine.dispatch({
        type: 'adjustLaneFold',
        graphIndex: 0,
        processRef,
        mode: 'reveal-process-lanes',
        laneCount: 10,
      });

      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(primaryThreadRef)?.lanes
          ?.visibleLaneIndices,
      ).toBeDefined();
      expect(
        engine.getActiveLayouts()[1]?.threadLayoutMapByRef.get(comparisonThreadRef)?.lanes
          ?.visibleLaneIndices,
      ).toBeUndefined();
    },
  );

  it.each(['separate-threads', 'combine-threads'] as const)(
    'unfolds only the selected process beyond the overview lane limit (%s)',
    (trackAggregationMode) => {
      const sharedThreadId = 'shared-thread' as TraceThreadId;
      const graph = createRuntimeTraceGraph(
        buildJSONTrace(
          [
            createProcessWithParentChain('rank-a', 0, sharedThreadId),
            createProcessWithParentChain('rank-b', 1, sharedThreadId),
          ],
          [],
          { name: 'trace-engine-unfold-one-process' },
        ),
      );
      const [firstProcessRef, secondProcessRef] = graph.getProcessRefs();
      if (firstProcessRef == null || secondProcessRef == null) {
        throw new Error('Expected two process refs');
      }
      const firstSpanRef = graph.getProcessScopedSpanRef(
        firstProcessRef,
        'grandparent' as TraceSpanId,
      );
      const firstThreadRef = graph.getThreadRefsByProcessRef(firstProcessRef)[0];
      const secondThreadRef = graph.getThreadRefsByProcessRef(secondProcessRef)[0];
      if (firstSpanRef == null || firstThreadRef == null || secondThreadRef == null) {
        throw new Error('Expected process-scoped span and thread refs');
      }
      const engine = createTraceEngine(graph, {
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode,
          maxVisibleLanesPerThread: 2,
          maxVisibleLanesUnlimited: false,
        },
      });

      const initialLayout = engine.getActiveLayouts()[0];
      expect(
        initialLayout?.threadLayoutMapByRef.get(firstThreadRef)?.lanes?.renderedLaneCount,
      ).toBe(1);
      expect(
        initialLayout?.threadLayoutMapByRef.get(secondThreadRef)?.lanes?.renderedLaneCount,
      ).toBe(1);

      const update = engine.dispatch({
        type: 'setSpanLaneFold',
        graphIndex: 0,
        spanRef: firstSpanRef,
        mode: 'unfold-process',
      });
      const unfoldedLayout = engine.getActiveLayouts()[0];

      expect(update.reason).toBe('setSpanLaneFold');
      expect(
        unfoldedLayout?.threadLayoutMapByRef.get(firstThreadRef)?.lanes?.visibleLaneIndices,
      ).toEqual([0, 1, 2]);
      expect(unfoldedLayout?.threadLayoutMapByRef.get(firstThreadRef)?.overflowSpanCount).toBe(0);
      expect(
        unfoldedLayout?.threadLayoutMapByRef.get(firstThreadRef)?.overflowLabel,
      ).toBeUndefined();
      expect(
        unfoldedLayout?.threadLayoutMapByRef.get(secondThreadRef)?.lanes?.visibleLaneIndices,
      ).toBeUndefined();
      expect(
        unfoldedLayout?.threadLayoutMapByRef.get(secondThreadRef)?.lanes?.renderedLaneCount,
      ).toBe(1);
    },
  );

  it('preserves lane folds across compatible host graph replacements', () => {
    const graph = createRuntimeTraceGraph(
      buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 4)], [], {
        name: 'trace-engine-compatible-lane-fold-replacement',
      }),
    );
    const processRef = graph.getProcessRefs()[0];
    const threadRef = graph.getThreadRefs()[0];
    if (processRef == null || threadRef == null) {
      throw new Error('Expected lane-fold process and thread refs');
    }
    const engine = createTraceEngine(graph, {
      settings: {
        ...defaultTraceVisSettings,
        maxVisibleLanesPerThread: 1,
        maxVisibleLanesUnlimited: false,
      },
    });

    engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: 0,
      processRef,
      mode: 'reveal-process-lanes',
      laneCount: 1,
    });
    const replacementGraph = new TraceGraph(
      { traceDataset: graph.traceDataset },
      buildTraceViewSnapshot(graph.traceDataset),
    );
    engine.sync(createTraceEngineInputs(replacementGraph));

    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toEqual([0, 1]);
  });

  it('preserves an existing target fold when a stale owner maps to the same graph', () => {
    const primaryGraph = createRuntimeTraceGraph(
      buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 4)], [], {
        name: 'trace-engine-lane-fold-replacement-collision',
      }),
    );
    const comparisonGraph = new TraceGraph(
      { traceDataset: primaryGraph.traceDataset },
      buildTraceViewSnapshot(primaryGraph.traceDataset),
    );
    const processRef = primaryGraph.getProcessRefs()[0];
    const threadRef = primaryGraph.getThreadRefs()[0];
    if (processRef == null || threadRef == null) {
      throw new Error('Expected lane-fold process and thread refs');
    }
    const settings = {
      ...defaultTraceVisSettings,
      processLayoutMode: 'interleaved',
      maxVisibleLanesPerThread: 1,
      maxVisibleLanesUnlimited: false,
    } satisfies TraceVisSettings;
    const engine = createTraceEngine(primaryGraph, {
      secondaryTraceGraph: comparisonGraph,
      settings,
    });

    engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: 0,
      processRef,
      mode: 'reveal-process-lanes',
      laneCount: 1,
    });
    engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: 1,
      processRef,
      mode: 'reveal-process-lanes',
      laneCount: 2,
    });
    engine.sync(createTraceEngineInputs(comparisonGraph, { settings }));

    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toEqual([0, 1, 2]);
  });

  it('drops lane folds when a host graph replacement uses a different dataset', () => {
    const graph = createRuntimeTraceGraph(
      buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 4)], [], {
        name: 'trace-engine-original-lane-fold-dataset',
      }),
    );
    const replacementGraph = createRuntimeTraceGraph(
      buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 4)], [], {
        name: 'trace-engine-replacement-lane-fold-dataset',
      }),
    );
    const processRef = graph.getProcessRefs()[0];
    const replacementThreadRef = replacementGraph.getThreadRefs()[0];
    if (processRef == null || replacementThreadRef == null) {
      throw new Error('Expected lane-fold process and thread refs');
    }
    const settings = {
      ...defaultTraceVisSettings,
      maxVisibleLanesPerThread: 1,
      maxVisibleLanesUnlimited: false,
    } satisfies TraceVisSettings;
    const engine = createTraceEngine(graph, { settings });

    engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: 0,
      processRef,
      mode: 'reveal-process-lanes',
      laneCount: 1,
    });
    engine.sync(createTraceEngineInputs(replacementGraph, { settings }));

    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(replacementThreadRef)?.lanes
        ?.visibleLaneIndices,
    ).toBeUndefined();
  });

  it.each(['separate-threads', 'combine-threads'] as const)(
    'does not apply a primary fold to a comparison graph with the same thread ID (%s)',
    (trackAggregationMode) => {
      const sharedThreadId = 'comparison-thread' as TraceThreadId;
      const primaryGraph = createRuntimeTraceGraph(
        buildJSONTrace([createProcessWithParentChain('rank-a', 0, sharedThreadId)], [], {
          name: 'trace-engine-primary-thread-fold',
        }),
      );
      const comparisonGraph = createRuntimeTraceGraph(
        buildJSONTrace([createProcessWithParentChain('rank-a', 0, sharedThreadId)], [], {
          name: 'trace-engine-comparison-thread-fold',
        }),
      );
      const primarySpanRef = getRequiredSpanRef(primaryGraph, 'grandparent');
      const primaryThreadRef = primaryGraph.getThreadRefBySpanRef(primarySpanRef);
      const comparisonThreadRef = comparisonGraph.getThreadRefs()[0];
      if (primaryThreadRef == null || comparisonThreadRef == null) {
        throw new Error('Expected primary and comparison thread refs');
      }
      const engine = createTraceEngine(primaryGraph, {
        secondaryTraceGraph: comparisonGraph,
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode,
          maxVisibleLanesPerThread: 2,
          maxVisibleLanesUnlimited: false,
        },
      });

      engine.dispatch({
        type: 'setSpanLaneFold',
        graphIndex: 0,
        spanRef: primarySpanRef,
        mode: 'unfold-process',
      });

      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(primaryThreadRef)?.lanes
          ?.visibleLaneIndices,
      ).toEqual([0, 1, 2]);
      expect(
        engine.getActiveLayouts()[1]?.threadLayoutMapByRef.get(comparisonThreadRef)?.lanes
          ?.visibleLaneIndices,
      ).toBeUndefined();
      expect(
        engine.getActiveLayouts()[1]?.threadLayoutMapByRef.get(comparisonThreadRef)?.lanes
          ?.renderedLaneCount,
      ).toBe(1);
    },
  );

  it.each(['separate-threads', 'combine-threads'] as const)(
    'folds an unfolded process at the selected span depth (%s)',
    (trackAggregationMode) => {
      const graph = createParentChainTraceGraph('trace-engine-fold-process-below-span');
      const spanRef = getRequiredSpanRef(graph, 'parent');
      const threadRef = graph.getThreadRefBySpanRef(spanRef);
      if (threadRef == null) {
        throw new Error('Expected selected span thread ref');
      }
      const engine = createTraceEngine(graph, {
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode,
          maxVisibleLanesPerThread: 2,
          maxVisibleLanesUnlimited: false,
        },
      });

      engine.dispatch({
        type: 'setSpanLaneFold',
        graphIndex: 0,
        spanRef,
        mode: 'unfold-process',
      });
      const unfoldedLayout = engine.getActiveLayouts()[0];
      if (!unfoldedLayout) {
        throw new Error('Expected unfolded trace layout');
      }
      const selectedLaneIndex = getTraceLayoutSpanLaneIndex(unfoldedLayout, spanRef);
      if (selectedLaneIndex == null) {
        throw new Error('Expected selected span lane index');
      }

      engine.dispatch({
        type: 'setSpanLaneFold',
        graphIndex: 0,
        spanRef,
        mode: 'fold-process',
      });

      const foldedThreadLayout = engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef);
      expect(foldedThreadLayout?.lanes?.visibleLaneIndices).toEqual(
        Array.from({ length: selectedLaneIndex + 1 }, (_, laneIndex) => laneIndex),
      );
      expect(foldedThreadLayout?.overflowSpanCount).toBe(3 - (selectedLaneIndex + 1));
      expect(foldedThreadLayout?.overflowLabel?.text).toContain('hidden');
    },
  );

  it.each(['separate-threads', 'combine-threads'] as const)(
    'folds below a span while preserving selection and unrelated processes (%s)',
    (trackAggregationMode) => {
      const graph = createRuntimeTraceGraph(
        buildJSONTrace(
          [createProcessWithParentChain('rank-a', 0), createProcessWithParentChain('rank-b', 1)],
          [],
          { name: 'trace-engine-fold-process-preserves-selection' },
        ),
      );
      const [foldedProcessRef, unaffectedProcessRef] = graph.getProcessRefs();
      if (foldedProcessRef == null || unaffectedProcessRef == null) {
        throw new Error('Expected folded and unaffected process refs');
      }
      const foldedSpanRef = graph.getProcessScopedSpanRef(
        foldedProcessRef,
        'parent' as TraceSpanId,
      );
      const selectedSpanRef = graph.getProcessScopedSpanRef(
        unaffectedProcessRef,
        'grandparent' as TraceSpanId,
      );
      const foldedThreadRef = graph.getThreadRefsByProcessRef(foldedProcessRef)[0];
      const unaffectedThreadRef = graph.getThreadRefsByProcessRef(unaffectedProcessRef)[0];
      if (
        foldedSpanRef == null ||
        selectedSpanRef == null ||
        foldedThreadRef == null ||
        unaffectedThreadRef == null
      ) {
        throw new Error('Expected process-scoped span and thread refs');
      }
      const engine = new TraceEngine({
        ...createTraceEngineInputs(graph, {
          settings: { ...defaultTraceVisSettings, trackAggregationMode },
        }),
        selectedSpanRefs: [selectedSpanRef],
      });
      const initialLayout = engine.getActiveLayouts()[0];
      const clickedLaneIndex = initialLayout
        ? getTraceLayoutSpanLaneIndex(initialLayout, foldedSpanRef)
        : undefined;
      if (!initialLayout || clickedLaneIndex == null) {
        throw new Error('Expected the folded span lane');
      }
      const initialUnaffectedLanes =
        initialLayout.threadLayoutMapByRef.get(unaffectedThreadRef)?.lanes;

      const update = engine.dispatch({
        type: 'setSpanLaneFold',
        graphIndex: 0,
        spanRef: foldedSpanRef,
        mode: 'fold-process',
      });
      const foldedLayout = engine.getActiveLayouts()[0];
      const foldedThreadLayout = foldedLayout?.threadLayoutMapByRef.get(foldedThreadRef);
      const unaffectedLanes = foldedLayout?.threadLayoutMapByRef.get(unaffectedThreadRef)?.lanes;

      expect(update.reason).toBe('setSpanLaneFold');
      expect(foldedThreadLayout?.lanes?.visibleLaneIndices).toEqual(
        Array.from({ length: clickedLaneIndex + 1 }, (_, laneIndex) => laneIndex),
      );
      expect(foldedThreadLayout?.overflowSpanCount).toBeGreaterThan(0);
      expect(unaffectedLanes?.visibleLaneIndices).toEqual(
        initialUnaffectedLanes?.visibleLaneIndices,
      );
      expect(unaffectedLanes?.renderedLaneCount).toBe(initialUnaffectedLanes?.renderedLaneCount);
      expect(engine.getSelectedSpanRefs()).toEqual([selectedSpanRef]);
    },
  );

  it.each(
    (['separate-threads', 'combine-threads'] as const).flatMap((trackAggregationMode) =>
      (['fold-process', 'fold-thread'] as const).flatMap((foldMode) =>
        (['revealSpan', 'selectSpan', 'setSelection'] as const).map((navigationAction) => ({
          trackAggregationMode,
          foldMode,
          navigationAction,
        })),
      ),
    ),
  )(
    'reveals only the target lane after $foldMode via $navigationAction ($trackAggregationMode)',
    ({ trackAggregationMode, foldMode, navigationAction }) => {
      const graph = createRuntimeTraceGraph(
        buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 28)], [], {
          name: 'trace-engine-preserve-deeper-folded-lanes',
        }),
      );
      const foldSpanRef = getRequiredSpanRef(graph, 'rank-a-lane-2');
      const targetSpanRef = getRequiredSpanRef(graph, 'rank-a-lane-10');
      const threadRef = graph.getThreadRefBySpanRef(targetSpanRef);
      if (threadRef == null) {
        throw new Error('Expected folded navigation target thread');
      }
      const engine = createTraceEngine(graph, {
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode,
          maxVisibleLanesUnlimited: true,
        },
      });
      const initialLayout = engine.getActiveLayouts()[0];
      const foldLaneIndex = initialLayout
        ? getTraceLayoutSpanLaneIndex(initialLayout, foldSpanRef)
        : undefined;
      const targetLaneIndex = initialLayout
        ? getTraceLayoutSpanLaneIndex(initialLayout, targetSpanRef)
        : undefined;
      if (foldLaneIndex == null || targetLaneIndex == null) {
        throw new Error('Expected fold and navigation lane assignments');
      }

      engine.dispatch({
        type: 'setSpanLaneFold',
        graphIndex: 0,
        spanRef: foldSpanRef,
        mode: foldMode,
      });
      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes
          ?.visibleLaneIndices,
      ).toEqual(Array.from({ length: foldLaneIndex + 1 }, (_, laneIndex) => laneIndex));

      if (navigationAction === 'revealSpan') {
        engine.dispatch({ type: 'revealSpan', graphIndex: 0, spanRef: targetSpanRef });
      } else if (navigationAction === 'selectSpan') {
        engine.dispatch({ type: 'selectSpan', spanRef: targetSpanRef });
      } else {
        engine.dispatch({ type: 'setSelection', selectedSpanRefs: [targetSpanRef] });
      }

      const revealedLayout = engine.getActiveLayouts()[0];
      const revealedThreadLayout = revealedLayout?.threadLayoutMapByRef.get(threadRef);
      expect(revealedThreadLayout?.lanes?.visibleLaneIndices).toEqual(
        Array.from({ length: targetLaneIndex + 1 }, (_, laneIndex) => laneIndex),
      );
      expect(revealedThreadLayout?.overflowSpanCount).toBe(28 - (targetLaneIndex + 1));
      expect(
        revealedLayout
          ? getTraceLayoutSpanVisibility({ traceLayout: revealedLayout, spanRef: targetSpanRef })
              ?.visible
          : undefined,
      ).toBe(true);
      expect(engine.getSelectedSpanRefs()).toEqual(
        navigationAction === 'revealSpan' ? [] : [targetSpanRef],
      );
    },
  );

  it('folds the selected thread without refolding another unfolded thread', () => {
    const process = createProcessWithParentChain('rank-a', 0);
    const secondaryThread: TraceThread = {
      ...createThread('rank-a'),
      name: 'rank-a-secondary',
      threadId: 'rank-a-secondary' as TraceThreadId,
    };
    const secondaryParent = createSpan('secondary-parent', secondaryThread);
    const secondaryChild = createSpan('secondary-child', secondaryThread);
    const secondaryDependency = attachOutgoingSameProcessDependency(
      secondaryParent,
      createSameProcessDependencyForSpans(
        'dep-secondary-parent-child',
        secondaryParent,
        secondaryChild,
        ['PARENT'],
      ),
    );
    process.threads.push(secondaryThread);
    process.threadMap[secondaryThread.threadId] = secondaryThread;
    process.spans.push(secondaryParent, secondaryChild);
    process.spanMap[secondaryParent.spanId] = secondaryParent;
    process.spanMap[secondaryChild.spanId] = secondaryChild;
    process.sameProcessDependencies.push(secondaryDependency);
    const graph = createRuntimeTraceGraph(
      buildJSONTrace([process], [], { name: 'trace-engine-fold-one-thread' }),
    );
    const spanRef = getRequiredSpanRef(graph, 'parent');
    const selectedThreadRef = graph.getThreadRefBySpanRef(spanRef);
    const secondaryThreadRef = graph.getThreadRefBySpanRef(
      getRequiredSpanRef(graph, 'secondary-parent'),
    );
    if (selectedThreadRef == null || secondaryThreadRef == null) {
      throw new Error('Expected selected and secondary thread refs');
    }
    const engine = createTraceEngine(graph, {
      settings: {
        ...defaultTraceVisSettings,
        maxVisibleLanesPerThread: 2,
        maxVisibleLanesUnlimited: false,
      },
    });

    engine.dispatch({
      type: 'setSpanLaneFold',
      graphIndex: 0,
      spanRef,
      mode: 'unfold-process',
    });
    const secondaryVisibleLanes = engine
      .getActiveLayouts()[0]
      ?.threadLayoutMapByRef.get(secondaryThreadRef)?.lanes?.visibleLaneIndices;
    engine.dispatch({
      type: 'setSpanLaneFold',
      graphIndex: 0,
      spanRef,
      mode: 'fold-thread',
    });

    const foldedLayout = engine.getActiveLayouts()[0];
    const selectedLaneIndex = foldedLayout
      ? getTraceLayoutSpanLaneIndex(foldedLayout, spanRef)
      : undefined;
    expect(
      foldedLayout?.threadLayoutMapByRef.get(selectedThreadRef)?.lanes?.visibleLaneIndices,
    ).toEqual(Array.from({ length: (selectedLaneIndex ?? -1) + 1 }, (_, laneIndex) => laneIndex));
    expect(
      foldedLayout?.threadLayoutMapByRef.get(secondaryThreadRef)?.lanes?.visibleLaneIndices,
    ).toEqual(secondaryVisibleLanes);
    expect(secondaryVisibleLanes).toEqual([0, 1]);
  });

  it.each(['separate-threads', 'combine-threads'] as const)(
    'automatically reveals a deep-linked span beyond the eight-lane Overview cap (%s)',
    (trackAggregationMode) => {
      const graph = createRuntimeTraceGraph(
        buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 28)], [], {
          name: 'trace-engine-reveal-deep-linked-overview-span',
        }),
      );
      const spanRef = getRequiredSpanRef(graph, 'rank-a-lane-20');
      const threadRef = graph.getThreadRefBySpanRef(spanRef);
      if (threadRef == null) {
        throw new Error('Expected deep-linked Overview span thread ref');
      }
      const settings = {
        ...defaultTraceVisSettings,
        trackAggregationMode,
        maxVisibleLanesPerThread: 8,
        maxVisibleLanesUnlimited: false,
      };
      const cappedEngine = createTraceEngine(graph, { settings });
      const cappedLayout = cappedEngine.getActiveLayouts()[0];
      if (!cappedLayout) {
        throw new Error('Expected initial eight-lane Overview layout');
      }
      const selectedLaneIndex = getTraceLayoutSpanLaneIndex(cappedLayout, spanRef);
      if (selectedLaneIndex == null) {
        throw new Error('Expected generated lane for deep-linked Overview span');
      }

      expect(cappedLayout.threadLayoutMapByRef.get(threadRef)?.lanes?.renderedLaneCount).toBe(7);
      expect(getTraceLayoutSpanVisibility({ traceLayout: cappedLayout, spanRef })?.visible).toBe(
        false,
      );

      const deepLinkedEngine = new TraceEngine({
        ...createTraceEngineInputs(graph, { settings }),
        selectedSpanRefs: [spanRef],
      });
      const revealedLayout = deepLinkedEngine.getActiveLayouts()[0];
      if (!revealedLayout) {
        throw new Error('Expected revealed deep-linked Overview layout');
      }

      expect(deepLinkedEngine.getSelectedSpanRefs()).toEqual([spanRef]);
      expect(revealedLayout.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices).toEqual(
        Array.from({ length: selectedLaneIndex + 1 }, (_, laneIndex) => laneIndex),
      );
      expect(getTraceLayoutSpanVisibility({ traceLayout: revealedLayout, spanRef })?.visible).toBe(
        true,
      );
    },
  );

  it.each(['separate-threads', 'combine-threads'] as const)(
    'automatically reveals an Overview search selection beyond the eight-lane cap (%s)',
    (trackAggregationMode) => {
      const graph = createRuntimeTraceGraph(
        buildJSONTrace([createOverlappingLaneProcess('rank-a', 0, 28)], [], {
          name: 'trace-engine-reveal-searched-overview-span',
        }),
      );
      const spanRef = getRequiredSpanRef(graph, 'rank-a-lane-20');
      const threadRef = graph.getThreadRefBySpanRef(spanRef);
      if (threadRef == null) {
        throw new Error('Expected searched Overview span thread ref');
      }
      const engine = createTraceEngine(graph, {
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode,
          maxVisibleLanesPerThread: 8,
          maxVisibleLanesUnlimited: false,
        },
      });
      const cappedLayout = engine.getActiveLayouts()[0];
      if (!cappedLayout) {
        throw new Error('Expected initial eight-lane Overview layout');
      }
      const selectedLaneIndex = getTraceLayoutSpanLaneIndex(cappedLayout, spanRef);
      if (selectedLaneIndex == null) {
        throw new Error('Expected generated lane for searched Overview span');
      }

      expect(getTraceLayoutSpanVisibility({ traceLayout: cappedLayout, spanRef })?.visible).toBe(
        false,
      );

      engine.dispatch({ type: 'selectSpan', spanRef });
      const revealedLayout = engine.getActiveLayouts()[0];
      if (!revealedLayout) {
        throw new Error('Expected revealed searched Overview layout');
      }

      expect(engine.getSelectedSpanRefs()).toEqual([spanRef]);
      expect(revealedLayout.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices).toEqual(
        Array.from({ length: selectedLaneIndex + 1 }, (_, laneIndex) => laneIndex),
      );
      expect(getTraceLayoutSpanVisibility({ traceLayout: revealedLayout, spanRef })?.visible).toBe(
        true,
      );
    },
  );

  it.each(['separate-threads', 'combine-threads'] as const)(
    'reveals only enough overview lanes to select a hidden span (%s)',
    (trackAggregationMode) => {
      const graph = createParentChainTraceGraph('trace-engine-reveal-overview-span');
      const spanRef = getRequiredSpanRef(graph, 'child');
      const threadRef = graph.getThreadRefBySpanRef(spanRef);
      if (threadRef == null) {
        throw new Error('Expected hidden span thread ref');
      }
      const engine = createTraceEngine(graph, {
        settings: {
          ...defaultTraceVisSettings,
          trackAggregationMode,
          maxVisibleLanesPerThread: 2,
          maxVisibleLanesUnlimited: false,
        },
      });
      const initialLayout = engine.getActiveLayouts()[0];
      if (!initialLayout) {
        throw new Error('Expected capped trace layout');
      }
      const hiddenLaneIndex = getTraceLayoutSpanLaneIndex(initialLayout, spanRef);
      if (hiddenLaneIndex == null) {
        throw new Error('Expected hidden span lane index');
      }

      engine.dispatch({ type: 'selectSpan', spanRef });

      expect(engine.getSelectedSpanRefs()).toEqual([spanRef]);
      expect(
        engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes
          ?.visibleLaneIndices,
      ).toEqual(Array.from({ length: hiddenLaneIndex + 1 }, (_, laneIndex) => laneIndex));
    },
  );

  it.each(['separate-threads', 'combine-threads'] as const)(
    'keeps a selected matching span visible when filtering changes (%s)',
    (trackAggregationMode) => {
      const selectedProcess = createProcessWithParentChain('rank-a', 0);
      const selectedProcessThread = selectedProcess.threads[0];
      if (!selectedProcessThread) {
        throw new Error('Expected selected process thread');
      }
      const filteredSpan = createSpan('filter-only', selectedProcessThread);
      selectedProcess.spans.push(filteredSpan);
      selectedProcess.spanMap[filteredSpan.spanId] = filteredSpan;
      const sourceGraph = createRuntimeTraceGraph(
        buildJSONTrace([selectedProcess, createProcessWithParentChain('rank-b', 1)], [], {
          name: 'trace-engine-reveal-filtered-selection',
        }),
      );
      const firstProcessRef = sourceGraph.getProcessRefs()[0];
      if (firstProcessRef == null) {
        throw new Error('Expected selected process ref');
      }
      const selectedSpanRef = sourceGraph.getProcessScopedSpanRef(
        firstProcessRef,
        'child' as TraceSpanId,
      );
      if (selectedSpanRef == null) {
        throw new Error('Expected selected child span ref');
      }
      const settings = {
        ...defaultTraceVisSettings,
        trackAggregationMode,
        maxVisibleLanesPerThread: 2,
        maxVisibleLanesUnlimited: false,
      } satisfies TraceVisSettings;
      const engine = new TraceEngine({
        ...createTraceEngineInputs(sourceGraph, { settings }),
        selectedSpanRefs: [selectedSpanRef],
      });
      const filteredGraph = createDatasetRuntimeTraceGraphForTest(sourceGraph.traceDataset, {
        spanFilters: ['filter-only'],
      });
      const selectedThreadRef = filteredGraph.getThreadRefBySpanRef(selectedSpanRef);
      const secondProcessRef = filteredGraph.getProcessRefs()[1];
      const secondThreadRef =
        secondProcessRef == null
          ? undefined
          : filteredGraph.getThreadRefsByProcessRef(secondProcessRef)[0];
      if (selectedThreadRef == null || secondThreadRef == null) {
        throw new Error('Expected selected and untouched thread refs');
      }

      const update = engine.sync({
        ...createTraceEngineInputs(filteredGraph, { settings }),
        selectedSpanRefs: [selectedSpanRef],
      });

      const filteredLayout = engine.getActiveLayouts()[0];
      const selectedLaneIndex = filteredLayout
        ? getTraceLayoutSpanLaneIndex(filteredLayout, selectedSpanRef)
        : undefined;
      expect(update?.reason).toBe('sync');
      expect(filteredGraph.isSpanVisible(selectedSpanRef)).toBe(true);
      expect(engine.getSelectedSpanRefs()).toEqual([selectedSpanRef]);
      expect(
        filteredLayout?.threadLayoutMapByRef.get(selectedThreadRef)?.lanes?.visibleLaneIndices,
      ).toEqual(Array.from({ length: (selectedLaneIndex ?? -1) + 1 }, (_, index) => index));
      expect(
        filteredLayout?.threadLayoutMapByRef.get(secondThreadRef)?.lanes?.visibleLaneIndices,
      ).toBeUndefined();
    },
  );

  it('retains a filtered-out selected span without unfolding its process', () => {
    const sourceGraph = createParentChainTraceGraph('trace-engine-preserve-filtered-selection');
    const selectedSpanRef = getRequiredSpanRef(sourceGraph, 'child');
    const settings = {
      ...defaultTraceVisSettings,
      maxVisibleLanesPerThread: 2,
      maxVisibleLanesUnlimited: false,
    } satisfies TraceVisSettings;
    const engine = new TraceEngine({
      ...createTraceEngineInputs(sourceGraph, { settings }),
      selectedSpanRefs: [selectedSpanRef],
    });
    const filteredGraph = createDatasetRuntimeTraceGraphForTest(sourceGraph.traceDataset, {
      spanFilters: ['child'],
    });
    const threadRef = filteredGraph.getThreadRefBySpanRef(selectedSpanRef);
    if (threadRef == null) {
      throw new Error('Expected filtered selected span thread ref');
    }

    const update = engine.sync({
      ...createTraceEngineInputs(filteredGraph, { settings }),
      selectedSpanRefs: [selectedSpanRef],
    });

    expect(update?.reason).toBe('sync');
    expect(filteredGraph.isSpanVisible(selectedSpanRef)).toBe(false);
    expect(engine.getSelectedSpanRefs()).toEqual([selectedSpanRef]);
    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toBeUndefined();
  });

  it('keeps a selected span visible when switching thread aggregation layouts', () => {
    const graph = createParentChainTraceGraph('trace-engine-reveal-selection-layout-switch');
    const selectedSpanRef = getRequiredSpanRef(graph, 'child');
    const threadRef = graph.getThreadRefBySpanRef(selectedSpanRef);
    if (threadRef == null) {
      throw new Error('Expected selected span thread ref');
    }
    const separateSettings = {
      ...defaultTraceVisSettings,
      trackAggregationMode: 'separate-threads',
      maxVisibleLanesPerThread: 2,
      maxVisibleLanesUnlimited: false,
    } satisfies TraceVisSettings;
    const engine = new TraceEngine({
      ...createTraceEngineInputs(graph, { settings: separateSettings }),
      selectedSpanRefs: [selectedSpanRef],
    });

    const update = engine.sync({
      ...createTraceEngineInputs(graph, {
        settings: { ...separateSettings, trackAggregationMode: 'combine-threads' },
      }),
      selectedSpanRefs: [selectedSpanRef],
    });

    const layout = engine.getActiveLayouts()[0];
    const laneIndex = layout ? getTraceLayoutSpanLaneIndex(layout, selectedSpanRef) : undefined;
    expect(update?.reason).toBe('sync');
    expect(engine.getSelectedSpanRefs()).toEqual([selectedSpanRef]);
    expect(layout?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices).toEqual(
      Array.from({ length: (laneIndex ?? -1) + 1 }, (_, index) => index),
    );
  });

  it('re-reveals a folded selected span when the lane-ordering policy changes', () => {
    const thread = createThread('rank-a');
    const shortRoot = createSpan('short-root', thread, { startTimeMs: 0, endTimeMs: 3 });
    const longRoot = createSpan('long-root', thread, { startTimeMs: 1, endTimeMs: 10 });
    const overflowRoots = [
      createSpan('overflow-root-a', thread, { startTimeMs: 20, endTimeMs: 30 }),
      createSpan('overflow-root-b', thread, { startTimeMs: 21, endTimeMs: 29 }),
      createSpan('overflow-root-c', thread, { startTimeMs: 22, endTimeMs: 28 }),
    ];
    const graph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcessFromSpans({
            processId: 'rank-a',
            rankNum: 0,
            thread,
            spans: [shortRoot, longRoot, ...overflowRoots],
            sameProcessDependencies: [],
          }),
        ],
        [],
        { name: 'trace-engine-reveal-lane-order-change' },
      ),
    );
    const selectedSpanRef = getRequiredSpanRef(graph, 'long-root');
    const threadRef = graph.getThreadRefBySpanRef(selectedSpanRef);
    if (threadRef == null) {
      throw new Error('Expected selected span thread ref');
    }
    const settings = {
      ...defaultTraceVisSettings,
      laneOrderingPolicy: 'duration-bands',
      maxVisibleLanesPerThread: 2,
      maxVisibleLanesUnlimited: false,
    } satisfies TraceVisSettings;
    const engine = new TraceEngine({
      ...createTraceEngineInputs(graph, { settings }),
      selectedSpanRefs: [selectedSpanRef],
    });
    const initialLayout = engine.getActiveLayouts()[0];
    const processRef = graph.getProcessRefs()[0];
    const shallowSpanRef =
      initialLayout && processRef != null
        ? [...graph.iterateVisibleSpanRefsByProcess(processRef)].find(
            (spanRef) => getTraceLayoutSpanLaneIndex(initialLayout, spanRef) === 0,
          )
        : undefined;
    if (shallowSpanRef == null) {
      throw new Error('Expected a shallow span for the selected-thread fold');
    }
    engine.dispatch({
      type: 'setSpanLaneFold',
      graphIndex: 0,
      spanRef: shallowSpanRef,
      mode: 'fold-thread',
    });
    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toEqual([0]);

    const update = engine.sync({
      ...createTraceEngineInputs(graph, {
        settings: { ...settings, laneOrderingPolicy: 'legacy' },
      }),
      selectedSpanRefs: [selectedSpanRef],
    });

    const nextLayout = engine.getActiveLayouts()[0];
    const nextLaneIndex = nextLayout
      ? getTraceLayoutSpanLaneIndex(nextLayout, selectedSpanRef)
      : undefined;
    expect(update?.reason).toBe('sync');
    expect(nextLaneIndex).toBeGreaterThan(0);
    expect(nextLayout?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices).toContain(
      nextLaneIndex,
    );
  });

  it('keeps a selected span visible when the parent-direction policy changes', () => {
    const graph = createParentChainTraceGraph('trace-engine-reveal-parent-direction-change');
    const selectedSpanRef = getRequiredSpanRef(graph, 'child');
    const threadRef = graph.getThreadRefBySpanRef(selectedSpanRef);
    if (threadRef == null) {
      throw new Error('Expected selected span thread ref');
    }
    const settings = {
      ...defaultTraceVisSettings,
      laneOrderingPolicy: 'duration-bands',
      parentDirection: 'non-upward',
      maxVisibleLanesPerThread: 2,
      maxVisibleLanesUnlimited: false,
    } satisfies TraceVisSettings;
    const engine = new TraceEngine({
      ...createTraceEngineInputs(graph, { settings }),
      selectedSpanRefs: [selectedSpanRef],
    });

    const update = engine.sync({
      ...createTraceEngineInputs(graph, {
        settings: { ...settings, parentDirection: 'allow-upward' },
      }),
      selectedSpanRefs: [selectedSpanRef],
    });

    const nextLayout = engine.getActiveLayouts()[0];
    const nextLaneIndex = nextLayout
      ? getTraceLayoutSpanLaneIndex(nextLayout, selectedSpanRef)
      : undefined;
    expect(update?.reason).toBe('sync');
    expect(engine.getSelectedSpanRefs()).toEqual([selectedSpanRef]);
    expect(nextLayout?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices).toContain(
      nextLaneIndex,
    );
  });

  it('does not unfold a process when navigation targets a filtered-out span', () => {
    const sourceGraph = createParentChainTraceGraph('trace-engine-ignore-filtered-navigation');
    const selectedSpanRef = getRequiredSpanRef(sourceGraph, 'child');
    const filteredGraph = createDatasetRuntimeTraceGraphForTest(sourceGraph.traceDataset, {
      spanFilters: ['child'],
    });
    const processRef = filteredGraph.getProcessRefBySpanRef(selectedSpanRef);
    if (processRef == null) {
      throw new Error('Expected filtered span process ref');
    }
    const engine = createTraceEngine(filteredGraph, { defaultExpandProcess: false });

    engine.dispatch({ type: 'revealSpan', graphIndex: 0, spanRef: selectedSpanRef });

    expect(filteredGraph.isSpanVisible(selectedSpanRef)).toBe(false);
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.has(processRef)).toBe(
      true,
    );
    expect(engine.getSelectedSpanRefs()).toEqual([]);
  });

  it('opens a folded thread when navigation targets one of its hidden spans', () => {
    const graph = createParentChainTraceGraph('trace-engine-reveal-folded-thread');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const childSpanRef = getRequiredSpanRef(graph, 'child');
    const threadRef = graph.getThreadRefBySpanRef(childSpanRef);
    if (threadRef == null) {
      throw new Error('Expected folded span thread ref');
    }
    const engine = createTraceEngine(graph);
    engine.dispatch({
      type: 'setSpanLaneFold',
      graphIndex: 0,
      spanRef: parentSpanRef,
      mode: 'fold-thread',
    });
    engine.dispatch({ type: 'toggleThread', graphIndex: 0, threadRef });

    engine.dispatch({ type: 'revealSpan', graphIndex: 0, spanRef: childSpanRef });

    const revealedLayout = engine.getActiveLayouts()[0];
    const childLaneIndex = revealedLayout
      ? getTraceLayoutSpanLaneIndex(revealedLayout, childSpanRef)
      : undefined;
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedThreadRefs.has(threadRef)).toBe(
      false,
    );
    expect(revealedLayout?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices).toEqual(
      Array.from({ length: (childLaneIndex ?? -1) + 1 }, (_, laneIndex) => laneIndex),
    );
    expect(engine.getSelectedSpanRefs()).toEqual([]);
  });

  it('expands only the collapsed process containing a navigated span', () => {
    const graph = createRuntimeTraceGraph(
      buildJSONTrace(
        [createProcessWithParentChain('rank-a', 0), createProcessWithParentChain('rank-b', 1)],
        [],
        { name: 'trace-engine-reveal-collapsed-process' },
      ),
    );
    const [firstProcessRef, secondProcessRef] = graph.getProcessRefs();
    if (firstProcessRef == null || secondProcessRef == null) {
      throw new Error('Expected two process refs');
    }
    const spanRef = graph.getProcessScopedSpanRef(firstProcessRef, 'child' as TraceSpanId);
    if (spanRef == null) {
      throw new Error('Expected process-scoped navigation span');
    }
    const engine = createTraceEngine(graph, { defaultExpandProcess: false });

    engine.dispatch({ type: 'revealSpan', graphIndex: 0, spanRef });

    expect(
      engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.has(firstProcessRef),
    ).toBe(false);
    expect(
      engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.has(secondProcessRef),
    ).toBe(true);
    expect(engine.getSelectedSpanRefs()).toEqual([]);
  });

  it('restores the global overview limit when explicit lane folds are reset', () => {
    const graph = createParentChainTraceGraph('trace-engine-reset-overview-folds');
    const spanRef = getRequiredSpanRef(graph, 'parent');
    const threadRef = graph.getThreadRefBySpanRef(spanRef);
    if (threadRef == null) {
      throw new Error('Expected overview thread ref');
    }
    const engine = createTraceEngine(graph, {
      settings: {
        ...defaultTraceVisSettings,
        maxVisibleLanesPerThread: 2,
        maxVisibleLanesUnlimited: false,
      },
    });
    engine.dispatch({
      type: 'setSpanLaneFold',
      graphIndex: 0,
      spanRef,
      mode: 'unfold-process',
    });
    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toEqual([0, 1, 2]);

    engine.dispatch({ type: 'resetSpanLaneFolds' });

    const resetThreadLayout = engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef);
    expect(resetThreadLayout?.lanes?.visibleLaneIndices).toBeUndefined();
    expect(resetThreadLayout?.lanes?.renderedLaneCount).toBe(1);
    expect(resetThreadLayout?.overflowLabel?.text).toContain('hidden');
  });

  it('reprojects process collapse while preserving collapse-invariant render owners', () => {
    const graph = createDependencyTraceGraph('trace-engine-process-collapse-fast-path');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const engine = createTraceEngine(graph);
    const previousTraceViewState = engine.getSnapshot().traceViewState;
    const previousRenderState = previousTraceViewState.renderSnapshot;
    const previousMinimapLayout = previousTraceViewState.baseLayouts[0]?.minimapLayout;
    const previousLaneColumns = previousTraceViewState.baseLayouts[0]?.spanLaneColumnsByChunkIndex;

    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });

    const nextTraceViewState = engine.getSnapshot().traceViewState;
    const nextRenderState = nextTraceViewState.renderSnapshot;
    expect(nextTraceViewState.baseLayoutExpansionState).toBe(
      previousTraceViewState.baseLayoutExpansionState,
    );
    expect(nextTraceViewState.baseLayouts).not.toBe(previousTraceViewState.baseLayouts);
    expect(nextTraceViewState.activeLayouts).not.toBe(previousTraceViewState.activeLayouts);
    expect(nextRenderState.foregroundScenes).not.toBe(previousRenderState.foregroundScenes);
    expect(nextRenderState.overviewScenes).toBe(previousRenderState.overviewScenes);
    expect(nextRenderState.pathData).toBe(previousRenderState.pathData);
    expect(nextTraceViewState.baseLayouts[0]?.minimapLayout).toBe(previousMinimapLayout);
    expect(nextTraceViewState.baseLayouts[0]?.spanLaneColumnsByChunkIndex).toBe(
      previousLaneColumns,
    );

    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });
    expect(engine.getActiveLayouts()[0]?.spanLaneColumnsByChunkIndex).toBe(previousLaneColumns);
  });

  it('keeps icicle overview bands identical for startup and toggled process collapse', () => {
    const graph = createDependencyTraceGraph('trace-engine-collapse-invariant-icicle-overview');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const expandedEngine = new TraceEngine({
      ...createTraceEngineInputs(graph),
      collapsedActivityAggregation: 'icicle',
    });
    expandedEngine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });
    const toggledOverviewScenes = getPreparedRenderState(expandedEngine).overviewScenes;
    const initiallyCollapsedEngine = new TraceEngine({
      ...createTraceEngineInputs(graph, { defaultExpandProcess: false }),
      collapsedActivityAggregation: 'icicle',
    });
    const initialOverviewScenes = getPreparedRenderState(initiallyCollapsedEngine).overviewScenes;

    expect(toggledOverviewScenes).toHaveLength(1);
    expect(initialOverviewScenes).toHaveLength(1);
    expect(
      initialOverviewScenes.map((scene) => scene.rows.map((row) => row.collapsedActivityIntervals)),
    ).toEqual(
      toggledOverviewScenes.map((scene) => scene.rows.map((row) => row.collapsedActivityIntervals)),
    );
  });

  it('reprojects expand-all from retained roots while layout settings invalidate them', () => {
    const graph = createDependencyTraceGraph('trace-engine-process-expand-all-fast-path');
    const engine = createTraceEngine(graph, { defaultExpandProcess: false });
    const previousTraceViewState = engine.getSnapshot().traceViewState;
    const previousRenderState = previousTraceViewState.renderSnapshot;

    engine.dispatch({ type: 'setAllProcessesExpanded', expand: true });

    const expandedTraceViewState = engine.getSnapshot().traceViewState;
    expect(expandedTraceViewState.baseLayoutExpansionState).toBe(
      previousTraceViewState.baseLayoutExpansionState,
    );
    expect(expandedTraceViewState.renderSnapshot.overviewScenes).toBe(
      previousRenderState.overviewScenes,
    );
    expect(expandedTraceViewState.renderSnapshot.pathData).toBe(previousRenderState.pathData);

    engine.sync({
      ...createTraceEngineInputs(graph),
      settings: {
        ...defaultTraceVisSettings,
        layoutDensity: 'compact',
      },
    });

    expect(engine.getSnapshot().traceViewState.baseLayoutExpansionState).not.toBe(
      expandedTraceViewState.baseLayoutExpansionState,
    );
  });

  it('prunes thread collapse overrides when later layout filtering hides their threads', () => {
    const graph = createDependencyTraceGraph('trace-engine-thread-prune');
    const threadRef = graph.getThreadRefs()[0];
    if (threadRef == null) {
      throw new Error('Expected thread ref');
    }
    const engine = createTraceEngine(graph);

    engine.dispatch({ type: 'toggleThread', graphIndex: 0, threadRef });
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedThreadRefs.has(threadRef)).toBe(
      true,
    );

    const update = engine.sync({
      ...createTraceEngineInputs(graph),
      settings: {
        ...defaultTraceVisSettings,
        threadDisplayMode: 'selected',
        selectedThreadNames: ['not-present'],
      },
    });

    expect(update?.reason).toBe('sync');
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedThreadRefs.has(threadRef)).toBe(
      false,
    );
  });

  it('serializes expanded process ids for durable host persistence', () => {
    const graph = createDependencyTraceGraph('trace-engine-expanded-process-ids');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const engine = createTraceEngine(graph, { defaultExpandProcess: false });

    expect(engine.getSerializedExpandedProcessIds()).toEqual([]);

    const update = engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });

    expect(update.expandedProcessIdsChanged).toBe(true);
    expect(engine.getSerializedExpandedProcessIds()).toEqual(['rank-a']);
  });

  it('accepts expanded-process host echoes without rebuilding or notifying', () => {
    const graph = createDependencyTraceGraph('trace-engine-expanded-process-echo');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const inputs = createTraceEngineInputs(graph, { defaultExpandProcess: false });
    const engine = new TraceEngine(inputs);
    const listener = vi.fn();
    engine.subscribe(listener);

    const interactionUpdate = engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });
    const snapshot = engine.getSnapshot();
    const renderState = getPreparedRenderState(engine);
    listener.mockClear();

    const update = engine.sync({
      ...inputs,
      defaultExpandedProcessIds: interactionUpdate.serializedExpandedProcessIds,
    });

    expect(update).toBeNull();
    expect(engine.getSnapshot()).toBe(snapshot);
    expect(getPreparedRenderState(engine)).toBe(renderState);
    expect(engine.getSnapshot().revision).toBe(snapshot.revision);
    expect(listener).not.toHaveBeenCalled();
  });

  it('relayouts expanded topology groups without recollapsing manually expanded processes', () => {
    const sourceGraph = createDependencyTraceGraph('trace-engine-expanded-topology-group');
    const traceDataset = sourceGraph.traceDataset;
    const topologyFilterOptions = {
      overlappingParentSpanFilter: { maxChildDurationMs: 9 },
    };
    const collapsedGraph = new TraceGraph(
      { traceDataset },
      buildTraceViewSnapshot(traceDataset, topologyFilterOptions),
    );
    const processRef = collapsedGraph.getProcessRefs()[0];
    const threadRef = collapsedGraph.getThreadRefs()[0];
    if (processRef == null || threadRef == null) {
      throw new Error('Expected topology fixture process and thread refs');
    }
    const parentSpanRef = getRequiredSpanRef(collapsedGraph, 'parent');
    const childSpanRef = getRequiredSpanRef(collapsedGraph, 'child');
    const expandedGraph = new TraceGraph(
      { traceDataset },
      buildTraceViewSnapshot(traceDataset, {
        ...topologyFilterOptions,
        expandedTopologySpanRefs: new Set([parentSpanRef]),
      }),
    );
    const settings = {
      ...defaultTraceVisSettings,
      layoutDensity: 'flamegraph',
      trackAggregationMode: 'combine-threads',
    } satisfies TraceVisSettings;
    const engine = createTraceEngine(collapsedGraph, { defaultExpandProcess: false, settings });

    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });

    const initialRow = getPreparedRenderState(engine).foregroundScenes[0]?.rows[0];
    expect(collapsedGraph.spanIsFiltered(childSpanRef)).toBe(true);
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.has(processRef)).toBe(
      false,
    );
    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.laneCount,
    ).toBe(1);
    expect(initialRow?.binaryBlockData?.data.length).toBe(1);

    const update = engine.sync(
      createTraceEngineInputs(expandedGraph, { defaultExpandProcess: false, settings }),
    );

    const expandedRow = getPreparedRenderState(engine).foregroundScenes[0]?.rows[0];
    const expandedSpanRefs = getPreparedSpanRefs(expandedRow?.binaryBlockData?.spans);
    const childSpanIndex = expandedSpanRefs?.indexOf(childSpanRef) ?? -1;
    expect(update?.reason).toBe('sync');
    expect(expandedGraph.traceDataset).toBe(collapsedGraph.traceDataset);
    expect(expandedGraph.spanIsFiltered(childSpanRef)).toBe(false);
    expect(engine.getSnapshot().collapseState.graphs[0]?.collapsedProcessRefs.has(processRef)).toBe(
      false,
    );
    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.laneCount,
    ).toBe(2);
    expect(expandedSpanRefs).toEqual([parentSpanRef, childSpanRef]);
    expect(getBinarySpanHeight(expandedRow?.binaryBlockData, childSpanIndex)).toBeGreaterThan(0);
  });

  it('owns incremental topology expansion without rebuilding the host graph or filter snapshot', () => {
    const sourceGraph = createDependencyTraceGraph('trace-engine-incremental-topology-group');
    const topologySnapshot = buildTraceViewSnapshot(sourceGraph.traceDataset, {
      overlappingParentSpanFilter: { maxChildDurationMs: 9 },
      retainTopologySpanGroupMembers: true,
    });
    const collapsedGraph = sourceGraph.withTraceViewSnapshot(topologySnapshot);
    const parentSpanRef = getRequiredSpanRef(collapsedGraph, 'parent');
    const childSpanRef = getRequiredSpanRef(collapsedGraph, 'child');
    const engine = createTraceEngine(collapsedGraph, {
      settings: {
        ...defaultTraceVisSettings,
        layoutDensity: 'flamegraph',
        trackAggregationMode: 'combine-threads',
      },
    });

    const expandedUpdate = engine.dispatch({
      type: 'toggleTopologySpanGroup',
      graphIndex: 0,
      representativeSpanRef: parentSpanRef,
    });
    const expandedGraph = engine.getSnapshot().traceGraph;

    expect(expandedUpdate.reason).toBe('toggleTopologySpanGroup');
    expect(expandedGraph.traceDataset).toBe(collapsedGraph.traceDataset);
    expect(expandedGraph.chunks).toBe(collapsedGraph.chunks);
    expect(expandedGraph.traceViewSnapshot.topologySpanGroupMembersByRepresentative).toBe(
      collapsedGraph.traceViewSnapshot.topologySpanGroupMembersByRepresentative,
    );
    expect(collapsedGraph.spanIsFiltered(childSpanRef)).toBe(true);
    expect(expandedGraph.spanIsFiltered(childSpanRef)).toBe(false);

    engine.dispatch({
      type: 'toggleTopologySpanGroup',
      graphIndex: 0,
      representativeSpanRef: parentSpanRef,
    });

    expect(engine.getSnapshot().traceGraph.spanIsFiltered(childSpanRef)).toBe(true);
  });

  it('preserves an incremental lane unfold while expanding a topology group', () => {
    const process = appendSpanToProcess(
      appendSpanToProcess(createProcessWithSameProcessDependency('rank-a', 0), 'lane-2'),
      'lane-3',
    );
    const sourceGraph = createRuntimeTraceGraph(
      buildJSONTrace([process], [], { name: 'trace-engine-topology-preserves-lane-fold' }),
    );
    const topologySnapshot = buildTraceViewSnapshot(sourceGraph.traceDataset, {
      overlappingParentSpanFilter: { maxChildDurationMs: 9 },
      retainTopologySpanGroupMembers: true,
    });
    const collapsedGraph = sourceGraph.withTraceViewSnapshot(topologySnapshot);
    const parentSpanRef = getRequiredSpanRef(collapsedGraph, 'parent');
    const processRef = collapsedGraph.getProcessRefs()[0];
    const threadRef = collapsedGraph.getThreadRefBySpanRef(parentSpanRef);
    if (processRef == null || threadRef == null) {
      throw new Error('Expected topology fixture process and thread refs');
    }
    const engine = createTraceEngine(collapsedGraph, {
      settings: {
        ...defaultTraceVisSettings,
        layoutDensity: 'flamegraph',
        trackAggregationMode: 'combine-threads',
        maxVisibleLanesPerThread: 1,
        maxVisibleLanesUnlimited: false,
      },
    });

    engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: 0,
      processRef,
      mode: 'reveal-process-lanes',
      laneCount: 1,
    });
    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toEqual([0, 1]);

    engine.dispatch({
      type: 'toggleTopologySpanGroup',
      graphIndex: 0,
      representativeSpanRef: parentSpanRef,
    });

    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toEqual([0, 1]);

    engine.dispatch({
      type: 'toggleTopologySpanGroup',
      graphIndex: 0,
      representativeSpanRef: parentSpanRef,
    });

    expect(
      engine.getActiveLayouts()[0]?.threadLayoutMapByRef.get(threadRef)?.lanes?.visibleLaneIndices,
    ).toEqual([0, 1]);
  });

  it('preserves unrelated process label owners while expanding a topology group', () => {
    const sourceGraph = createCrossProcessParentChainTraceGraph(
      'trace-engine-incremental-topology-row-owners',
    );
    const topologySnapshot = buildTraceViewSnapshot(sourceGraph.traceDataset, {
      overlappingParentSpanFilter: { maxChildDurationMs: 9 },
      retainTopologySpanGroupMembers: true,
    });
    const collapsedGraph = sourceGraph.withTraceViewSnapshot(topologySnapshot);
    const parentSpanRef = getRequiredSpanRef(collapsedGraph, 'parent');
    const engine = createTraceEngine(collapsedGraph, {
      settings: {
        ...defaultTraceVisSettings,
        layoutDensity: 'flamegraph',
        trackAggregationMode: 'combine-threads',
      },
    });
    const previousRemoteRow = getPreparedRenderState(engine).foregroundScenes[0]?.rows.find(
      (row) => row.row.processId === 'rank-b',
    );

    engine.dispatch({
      type: 'toggleTopologySpanGroup',
      graphIndex: 0,
      representativeSpanRef: parentSpanRef,
    });

    const expandedRemoteRow = getPreparedRenderState(engine).foregroundScenes[0]?.rows.find(
      (row) => row.row.processId === 'rank-b',
    );
    expect(expandedRemoteRow?.binaryBlockData?.spans).toBe(
      previousRemoteRow?.binaryBlockData?.spans,
    );
    expect(expandedRemoteRow?.binaryBlockData?.data.attributes.getFillColor?.value).toBe(
      previousRemoteRow?.binaryBlockData?.data.attributes.getFillColor?.value,
    );
  });

  it('accepts selection and expansion host echoes when they arrive separately', () => {
    const graph = createDependencyTraceGraph('trace-engine-staggered-interaction-echo');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const inputs = createTraceEngineInputs(graph, { defaultExpandProcess: false });
    const engine = new TraceEngine(inputs);
    const listener = vi.fn();
    engine.subscribe(listener);

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef });
    const expansionUpdate = engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });
    const snapshot = engine.getSnapshot();
    const renderState = getPreparedRenderState(engine);
    listener.mockClear();

    const expansionEcho = engine.sync({
      ...inputs,
      defaultExpandedProcessIds: expansionUpdate.serializedExpandedProcessIds,
    });
    const selectionEcho = engine.sync({
      ...inputs,
      selectedSpanRefs: [parentSpanRef],
      defaultExpandedProcessIds: expansionUpdate.serializedExpandedProcessIds,
    });

    expect(expansionEcho).toBeNull();
    expect(selectionEcho).toBeNull();
    expect(engine.getSnapshot()).toBe(snapshot);
    expect(getPreparedRenderState(engine)).toBe(renderState);
    expect(engine.getSnapshot().revision).toBe(snapshot.revision);
    expect(listener).not.toHaveBeenCalled();
  });

  it('lane allocates later snapshot spans while one process remains collapsed before expansion', () => {
    const loadedProcess = appendSpanToProcess(
      createProcessWithSameProcessDependency('rank-a', 0),
      'later',
    );
    const fullTrace = buildJSONTrace([loadedProcess], [], {
      name: 'trace-engine-growing-process-view',
    });
    const fullTraceDataset = createTraceDatasetFromJSONTraceForTest(fullTrace);
    const fullTraceGraph = createRuntimeTraceGraph(fullTrace);
    const processRef = fullTraceGraph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const allSpanRefs = [...fullTraceGraph.iterateVisibleSpanRefsByProcess(processRef)];
    const laterSpanRef = getRequiredSpanRef(fullTraceGraph, 'later');
    const initialTraceGraph = createRawTraceGraphFromDataset(
      createTraceDatasetWithActiveSpanRefs(fullTraceDataset, allSpanRefs.slice(0, 2)),
    );
    const loadedTraceGraph = createRawTraceGraphFromDataset(
      createTraceDatasetWithActiveSpanRefs(fullTraceDataset, allSpanRefs),
    );
    const loadedProcessRef = loadedTraceGraph.getProcessRefs()[0];
    if (loadedProcessRef == null) {
      throw new Error('Expected loaded process ref');
    }
    const settings = {
      ...defaultTraceVisSettings,
      trackAggregationMode: 'combine-threads',
    } satisfies TraceVisSettings;
    const engine = createTraceEngine(initialTraceGraph, {
      defaultExpandProcess: false,
      settings,
    });

    engine.sync(
      createTraceEngineInputs(loadedTraceGraph, { defaultExpandProcess: false, settings }),
    );

    const collapsedRow = getPreparedRenderState(engine).foregroundScenes[0]?.rows[0];
    const laterSpanIndex = collapsedRow
      ? Array.from(collapsedRow.binaryBlockData?.spans ?? []).indexOf(laterSpanRef)
      : -1;
    expect(getPreparedSpanRefs(collapsedRow?.binaryBlockData?.spans)).toEqual(allSpanRefs);
    expect(laterSpanIndex).toBeGreaterThanOrEqual(0);
    expect(getBinarySpanHeight(collapsedRow?.binaryBlockData, laterSpanIndex)).toBe(0);

    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef: loadedProcessRef });

    const expandedRow = getPreparedRenderState(engine).foregroundScenes[0]?.rows[0];
    expect(hasTraceLayoutSpanLaneIndex(engine.getActiveLayouts()[0]!, laterSpanRef)).toBe(true);
    expect(getBinarySpanHeight(expandedRow?.binaryBlockData, laterSpanIndex)).toBeGreaterThan(0);
  });

  it('rebuilds positive binary span heights after toggling a default-collapsed expanded-by-default process', () => {
    const graph = createDependencyTraceGraph('trace-engine-default-collapsed-expand');
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected process ref');
    }
    const spanRef = Array.from(graph.iterateVisibleSpanRefsByProcess(processRef)).at(0);
    if (spanRef == null) {
      throw new Error('Expected span ref');
    }
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const engine = createTraceEngine(graph, {
      defaultExpandProcess: true,
      defaultCollapsedProcessIds: ['rank-a'],
    });
    const collapsedLayout = engine.getActiveLayouts()[0];

    expect(collapsedLayout).not.toHaveProperty('spanGeometryChunks');
    expect(collapsedLayout).not.toHaveProperty('sameProcessDependencyGeometryChunks');
    expect(collapsedLayout).not.toHaveProperty('crossProcessDependencyGeometryChunks');
    expect(collapsedLayout).not.toHaveProperty('spanVisibilityMapBySpanRef');
    expect(collapsedLayout).not.toHaveProperty('geometryCache');
    expect(
      getBinarySpanHeight(
        getPreparedRenderState(engine).foregroundScenes[0]?.rows[0]?.binaryBlockData,
        0,
      ),
    ).toBe(0);

    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });

    expect(
      getBinarySpanHeight(
        getPreparedRenderState(engine).foregroundScenes[0]?.rows[0]?.binaryBlockData,
        0,
      ),
    ).toBeGreaterThan(0);
    expect(
      warnSpy.mock.calls.some((call) =>
        String(call[0]).includes(
          'Expanded trace process row has invalid binary span or label geometry',
        ),
      ),
    ).toBe(false);
    warnSpy.mockRestore();
  });

  it('reports TraceEngine retained-state and build diagnostics', () => {
    const graph = createDependencyTraceGraph('trace-engine-diagnostics');
    const parentSpanRef = getRequiredSpanRef(graph, 'parent');
    const engine = createTraceEngine(graph);
    const unsubscribe = engine.subscribe(() => undefined);

    engine.dispatch({ type: 'selectSpan', spanRef: parentSpanRef });

    const diagnostics = engine.getDiagnostics();
    expect(diagnostics.lastUpdateReason).toBe('selectSpan');
    expect(diagnostics.listenerCount).toBe(1);
    expect(diagnostics.displayedGraphCount).toBe(1);
    expect(diagnostics.displayedSpanCount).toBe(graph.stats.spanCount);
    expect(diagnostics.selectedSpanCount).toBe(1);
    expect(diagnostics.activeLayoutCount).toBe(engine.getActiveLayouts().length);
    expect(diagnostics.traceEngineRetainedSizeBytes).toBeNull();
    expect(diagnostics.retainedSizeEstimateDurationMs).toBeNull();

    const retainedSizeDiagnostics = engine.getDiagnostics({ includeRetainedSizeEstimates: true });
    expect(retainedSizeDiagnostics.traceEngineRetainedSizeBytes).toBeGreaterThanOrEqual(
      retainedSizeDiagnostics.traceLayoutSizeBytes ?? 0,
    );
    expect(retainedSizeDiagnostics.retainedSizeEstimateDurationMs).toBeGreaterThanOrEqual(0);

    unsubscribe();
    expect(engine.getDiagnostics().listenerCount).toBe(0);
  });

  it('counts retained expanded roots in layout diagnostics', () => {
    const graph = createDependencyTraceGraph('trace-engine-expanded-root-retained-size');
    const engine = createTraceEngine(graph, { defaultExpandProcess: false });
    const traceViewState = engine.getSnapshot().traceViewState;
    const expansionLayouts = traceViewState.baseLayoutExpansionState?.graphs.map(
      ({ expandedLayout }) => expandedLayout,
    );
    if (!expansionLayouts) {
      throw new Error('Expected retained expanded layouts');
    }
    const activeOnlySizeBytes = estimateTraceLayoutSize(traceViewState.activeLayouts).totalBytes;
    const expectedSizeBytes = estimateTraceLayoutSize([
      ...traceViewState.activeLayouts,
      ...expansionLayouts,
    ]).totalBytes;

    const diagnostics = engine.getDiagnostics({ includeRetainedSizeEstimates: true });
    expect(diagnostics.traceLayoutSizeBytes).toBe(expectedSizeBytes);
    expect(expectedSizeBytes).toBeGreaterThan(activeOnlySizeBytes);
  });
});

/** Builds one mounted TraceEngine test fixture around the supplied graph. */
function createTraceEngine(
  traceGraph: TraceGraph,
  overrides: Partial<Parameters<typeof createTraceEngineInputs>[1]> = {},
): TraceEngine {
  return new TraceEngine(createTraceEngineInputs(traceGraph, overrides));
}

/** Builds the minimal TraceEngine input bundle used by engine tests. */
function createTraceEngineInputs(
  traceGraph: TraceGraph,
  overrides: {
    /** Trace settings used by the mounted engine fixture. */
    settings?: TraceVisSettings;
    /** Optional secondary graph displayed in comparison mode. */
    secondaryTraceGraph?: TraceGraph;
    /** Optional selection policy used by the mounted engine fixture. */
    selectionPolicy?: Parameters<TraceEngine['sync']>[0]['selectionPolicy'];
    /** Whether the mounted engine fixture expands processes by default. */
    defaultExpandProcess?: boolean;
    /** Process ids forced collapsed even when processes expand by default. */
    defaultCollapsedProcessIds?: readonly string[];
    /** Timing projection used for layout geometry. */
    layoutTimingKey?: string | null;
  } = {},
) {
  return {
    traceGraph,
    secondaryTraceGraph: overrides.secondaryTraceGraph,
    traceStyle: DEFAULT_TRACE_STYLE,
    paths: EMPTY_TRACE_PATHS,
    settings: overrides.settings ?? defaultTraceVisSettings,
    defaultExpandProcess: overrides.defaultExpandProcess ?? true,
    defaultCollapsedProcessIds: overrides.defaultCollapsedProcessIds,
    layoutTimingKey: overrides.layoutTimingKey,
    selectionPolicy: overrides.selectionPolicy,
  };
}

/** Builds one single-process dependency graph fixture with the supplied graph name. */
function createDependencyTraceGraph(name: string): TraceGraph {
  return createRuntimeTraceGraph(
    buildJSONTrace([createProcessWithSameProcessDependency('rank-a', 0)], [], { name }),
  );
}

/** Builds one single-process graph with two visible PARENT edges in one ancestor chain. */
function createParentChainTraceGraph(name: string): TraceGraph {
  return createRuntimeTraceGraph(
    buildJSONTrace([createProcessWithParentChain('rank-a', 0)], [], { name }),
  );
}

/** Builds one process whose simultaneous spans occupy independent generated lanes. */
function createOverlappingLaneProcess(
  processId: string,
  rankNum: number,
  laneCount: number,
  threadId?: TraceThreadId,
): TraceProcess {
  const thread = {
    ...createThread(processId),
    ...(threadId == null ? {} : { threadId }),
  } satisfies TraceThread;
  return createProcessFromSpans({
    processId,
    rankNum,
    thread,
    spans: Array.from({ length: laneCount }, (_, index) =>
      createSpan(`${processId}-lane-${index}`, thread, { startTimeMs: 0, endTimeMs: 10 }),
    ),
    sameProcessDependencies: [],
  });
}

/** Builds a local PARENT chain with an explicitly selected non-parent cross-process dependency. */
function createCrossProcessParentChainTraceGraph(name: string): TraceGraph {
  const parentProcess = createProcessWithParentChain('rank-a', 0);
  const remoteThread = createThread('rank-b');
  const remoteSpan = createSpan('remote', remoteThread);
  const remoteProcess = createProcessFromSpans({
    processId: 'rank-b',
    rankNum: 1,
    thread: remoteThread,
    spans: [remoteSpan],
    sameProcessDependencies: [],
  });
  const crossProcessDependencyId = 'dep-child-remote' as TraceDependencyId;
  const crossProcessDependency: TraceCrossProcessDependency = {
    type: 'trace-cross-process-dependency',
    dependencyId: crossProcessDependencyId,
    endpointId: `${crossProcessDependencyId}:endpoint` as TraceCrossProcessEndpointId,
    startRankNum: 0,
    endRankNum: 1,
    startSpanId: 'child' as TraceSpanId,
    endSpanId: remoteSpan.spanId,
    waitMode: 'start-to-start',
    bidirectional: false,
    topology: 'cross',
    waitTimeMs: 0,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set(['DATA']),
  };
  return createRuntimeTraceGraph(
    buildJSONTrace([parentProcess, remoteProcess], [crossProcessDependency], { name }),
  );
}

/** Builds a transitive parent chain with local and cross-rank ancestors and descendants. */
function createTransitiveCrossProcessParentChainTraceGraph(name: string): TraceGraph {
  const ancestorThread = createThread('rank-a');
  const ancestorSpan = createSpan('ancestor-rank-a', ancestorThread);
  const parentSpan = createSpan('parent-rank-a', ancestorThread);
  const ancestorDependency = attachOutgoingSameProcessDependency(
    ancestorSpan,
    createSameProcessDependencyForSpans('dep-ancestor-parent-rank-a', ancestorSpan, parentSpan, [
      'PARENT',
    ]),
  );
  const ancestorProcess = createProcessFromSpans({
    processId: 'rank-a',
    rankNum: 0,
    thread: ancestorThread,
    spans: [ancestorSpan, parentSpan],
    sameProcessDependencies: [ancestorDependency],
  });

  const selectedThread = createThread('rank-b');
  const selectedSpan = createSpan('selected-rank-b', selectedThread);
  const localChildSpan = createSpan('child-rank-b', selectedThread);
  const localChildDependency = attachOutgoingSameProcessDependency(
    selectedSpan,
    createSameProcessDependencyForSpans('dep-selected-child-rank-b', selectedSpan, localChildSpan, [
      'PARENT',
    ]),
  );
  const selectedProcess = createProcessFromSpans({
    processId: 'rank-b',
    rankNum: 1,
    thread: selectedThread,
    spans: [selectedSpan, localChildSpan],
    sameProcessDependencies: [localChildDependency],
  });

  const descendantThread = createThread('rank-c');
  const remoteChildSpan = createSpan('child-rank-c', descendantThread);
  const remoteGrandchildSpan = createSpan('grandchild-rank-c', descendantThread);
  const remoteChildDependency = attachOutgoingSameProcessDependency(
    remoteChildSpan,
    createSameProcessDependencyForSpans(
      'dep-child-grandchild-rank-c',
      remoteChildSpan,
      remoteGrandchildSpan,
      ['PARENT'],
    ),
  );
  const descendantProcess = createProcessFromSpans({
    processId: 'rank-c',
    rankNum: 2,
    thread: descendantThread,
    spans: [remoteChildSpan, remoteGrandchildSpan],
    sameProcessDependencies: [remoteChildDependency],
  });

  const crossProcessDependencies = [
    {
      type: 'trace-cross-process-dependency',
      dependencyId: 'dep-parent-rank-a-selected-rank-b' as TraceDependencyId,
      endpointId: 'dep-parent-rank-a-selected-rank-b:endpoint' as TraceCrossProcessEndpointId,
      startRankNum: 0,
      endRankNum: 1,
      startSpanId: parentSpan.spanId,
      endSpanId: selectedSpan.spanId,
      waitMode: 'start-to-start',
      bidirectional: false,
      topology: 'cross',
      waitTimeMs: 0,
      waiting: false,
      waitNotFinished: false,
      keywords: new Set(['PARENT']),
    },
    {
      type: 'trace-cross-process-dependency',
      dependencyId: 'dep-child-rank-b-child-rank-c' as TraceDependencyId,
      endpointId: 'dep-child-rank-b-child-rank-c:endpoint' as TraceCrossProcessEndpointId,
      startRankNum: 1,
      endRankNum: 2,
      startSpanId: localChildSpan.spanId,
      endSpanId: remoteChildSpan.spanId,
      waitMode: 'start-to-start',
      bidirectional: false,
      topology: 'cross',
      waitTimeMs: 0,
      waiting: false,
      waitNotFinished: false,
      keywords: new Set(['PARENT']),
    },
  ] satisfies TraceCrossProcessDependency[];

  return createRuntimeTraceGraph(
    buildJSONTrace(
      [ancestorProcess, selectedProcess, descendantProcess],
      crossProcessDependencies,
      {
        name,
      },
    ),
  );
}

/** Builds one dependency graph with global, instant, and counter marker fixtures. */
function createGlobalEventTraceGraph(name: string): TraceGraph {
  const process = createProcessWithSameProcessDependency('rank-a', 0);
  const threadId = process.threads[0]?.threadId;
  if (threadId == null) {
    throw new Error('Expected one marker fixture thread');
  }
  const instant: TraceInstant = {
    type: 'trace-instant',
    instantId: 'instant' as TraceInstantId,
    threadId,
    name: 'instant',
    atTimeMs: 2,
    scope: 't',
  };
  const counters: TraceCounter[] = [
    {
      type: 'trace-counter',
      counterId: 'counter-a' as TraceCounterId,
      threadId,
      name: 'counter',
      atTimeMs: 2,
      totalValue: 1,
      series: {},
    },
    {
      type: 'trace-counter',
      counterId: 'counter-b' as TraceCounterId,
      threadId,
      name: 'counter',
      atTimeMs: 3,
      totalValue: 2,
      series: {},
    },
  ];
  process.instants = [instant];
  process.instantMap = { [instant.instantId]: instant };
  process.threadInstantMap = { [threadId]: [instant] };
  process.counters = counters;
  process.counterMap = Object.fromEntries(counters.map((counter) => [counter.counterId, counter]));
  process.threadCounterMap = { [threadId]: counters };
  return createRuntimeTraceGraph(
    buildJSONTrace([process], [], {
      name,
      events: [
        {
          type: 'trace-event',
          eventId: 'event' as TraceEventId,
          name: 'event',
          atTimeMs: 2,
        },
      ],
    }),
  );
}

/** Builds one dependency graph with a native non-primary timing projection. */
function createAggregationTraceGraph(name: string): TraceGraph {
  const process = createProcessWithSameProcessDependency('rank-a', 0);
  for (const span of process.spans) {
    const primaryTiming = span.timings.primary;
    if (!primaryTiming) {
      throw new Error('Expected primary timing');
    }
    span.primaryTimingKey = 'envelope';
    span.timings = {
      envelope: primaryTiming,
      latest_start: {
        ...primaryTiming,
        startTimeMs: primaryTiming.startTimeMs + 20,
        endTimeMs: primaryTiming.endTimeMs + 20,
      },
    };
  }
  return createRuntimeTraceGraph(buildJSONTrace([process], [], { name }));
}

/** Builds one raw test TraceGraph from a deliberately narrowed dataset snapshot. */
function createRawTraceGraphFromDataset(
  traceDataset: TraceDataset,
  options?: Parameters<typeof createRuntimeTraceGraph>[1],
): TraceGraph {
  return createDatasetRuntimeTraceGraphForTest(traceDataset, options);
}

/** Builds one dataset snapshot whose visible process SpanRef views contain the provided refs. */
function createTraceDatasetWithActiveSpanRefs(
  traceDataset: TraceDataset,
  spanRefs: readonly SpanRef[],
): TraceDataset {
  return {
    ...traceDataset,
    spanRefs,
    processSpanTableMap: buildTraceProcessSpanRefTables(
      traceDataset.chunks,
      traceDataset.processes,
      {
        processIdsByIndex: traceDataset.ownerRefSnapshot.processIdsByIndex,
        spanRefs,
      },
    ),
    stats: {
      ...traceDataset.stats,
      spanCount: spanRefs.length,
    },
  };
}

/** Builds one process fixture containing a local parent-child dependency. */
function createProcessWithSameProcessDependency(processId: string, rankNum: number): TraceProcess {
  const thread: TraceThread = {
    type: 'trace-thread',
    name: `${processId}-thread`,
    threadId: `${processId}-thread` as TraceThreadId,
    processId,
  };
  const parentSpan = createSpan('parent', thread);
  const childSpan = createSpan('child', thread);
  const dependencyId = 'dep-parent-child' as TraceDependencyId;
  const dependency: TraceSameProcessDependency = {
    type: 'trace-same-process-dependency',
    dependencyId,
    startSpanId: parentSpan.spanId,
    endSpanId: childSpan.spanId,
    keywords: new Set(['PARENT']),
    waitMode: 'start-to-start',
    bidirectional: false,
    waitTimeMs: 1_000,
  };
  parentSpan.sameProcessDependencyIds = [dependencyId];
  parentSpan.sameProcessDependencies = [dependency];

  return {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [parentSpan, childSpan],
    spanMap: {
      [parentSpan.spanId]: parentSpan,
      [childSpan.spanId]: childSpan,
    },
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [dependency],
    remoteDependencies: [],
  };
}

/** Builds one process fixture containing a three-span local PARENT chain. */
function createProcessWithParentChain(
  processId: string,
  rankNum: number,
  threadId?: TraceThreadId,
): TraceProcess {
  const thread = { ...createThread(processId), ...(threadId ? { threadId } : {}) };
  const grandparentSpan = createSpan('grandparent', thread);
  const parentSpan = createSpan('parent', thread);
  const childSpan = createSpan('child', thread);
  const grandparentDependency = attachOutgoingSameProcessDependency(
    grandparentSpan,
    createSameProcessDependencyForSpans('dep-grandparent-parent', grandparentSpan, parentSpan, [
      'PARENT',
    ]),
  );
  const parentDependency = attachOutgoingSameProcessDependency(
    parentSpan,
    createSameProcessDependencyForSpans('dep-parent-child', parentSpan, childSpan, ['PARENT']),
  );

  return createProcessFromSpans({
    processId,
    rankNum,
    thread,
    spans: [grandparentSpan, parentSpan, childSpan],
    sameProcessDependencies: [grandparentDependency, parentDependency],
  });
}

/** Builds one process fixture with many immediate incoming and outgoing same process dependencies. */
function createProcessWithManyImmediateDependencies(
  processId: string,
  rankNum: number,
  dependencyCountPerDirection: number,
): TraceProcess {
  const thread = createThread(processId);
  const selectedSpan = createSpan('selected', thread);
  const incomingSpans = Array.from({ length: dependencyCountPerDirection }, (_entry, index) =>
    createSpan(`incoming-${index}`, thread),
  );
  const outgoingSpans = Array.from({ length: dependencyCountPerDirection }, (_entry, index) =>
    createSpan(`outgoing-${index}`, thread),
  );
  const sameProcessDependencies = [
    ...incomingSpans.map((span, index) =>
      attachOutgoingSameProcessDependency(
        span,
        createSameProcessDependencyForSpans(`dep-incoming-${index}`, span, selectedSpan),
      ),
    ),
    ...outgoingSpans.map((span, index) =>
      attachOutgoingSameProcessDependency(
        selectedSpan,
        createSameProcessDependencyForSpans(`dep-outgoing-${index}`, selectedSpan, span),
      ),
    ),
  ];

  return createProcessFromSpans({
    processId,
    rankNum,
    thread,
    spans: [selectedSpan, ...incomingSpans, ...outgoingSpans],
    sameProcessDependencies,
  });
}

/** Builds one process fixture whose filtered parents rewrite many incoming visible dependencies. */
function createProcessWithFilteredIncomingDependencies(
  processId: string,
  rankNum: number,
  dependencyCount: number,
): TraceProcess {
  const thread = createThread(processId);
  const selectedSpan = createSpan('selected', thread);
  const rootSpans = Array.from({ length: dependencyCount }, (_entry, index) =>
    createSpan(`root-${index}`, thread),
  );
  const filteredSpans = Array.from({ length: dependencyCount }, (_entry, index) =>
    createSpan(`filtered-${index}`, thread),
  );
  const sameProcessDependencies = rootSpans.flatMap((rootSpan, index) => {
    const filteredSpan = filteredSpans[index]!;
    return [
      attachOutgoingSameProcessDependency(
        rootSpan,
        createSameProcessDependencyForSpans(`dep-root-filtered-${index}`, rootSpan, filteredSpan, [
          'PARENT',
        ]),
      ),
      attachOutgoingSameProcessDependency(
        filteredSpan,
        createSameProcessDependencyForSpans(
          `dep-filtered-selected-${index}`,
          filteredSpan,
          selectedSpan,
          ['PARENT'],
        ),
      ),
    ];
  });

  return createProcessFromSpans({
    processId,
    rankNum,
    thread,
    spans: [selectedSpan, ...rootSpans, ...filteredSpans],
    sameProcessDependencies,
  });
}

/** Builds one test thread owned by the supplied process. */
function createThread(processId: string): TraceThread {
  return {
    type: 'trace-thread',
    name: `${processId}-thread`,
    threadId: `${processId}-thread` as TraceThreadId,
    processId,
  };
}

/** Builds one same-process dependency between the supplied test spans. */
function createSameProcessDependencyForSpans(
  dependencyId: string,
  startSpan: TraceSpan,
  endSpan: TraceSpan,
  keywords: readonly string[] = [],
): TraceSameProcessDependency {
  return {
    type: 'trace-same-process-dependency',
    dependencyId: dependencyId as TraceDependencyId,
    startSpanId: startSpan.spanId,
    endSpanId: endSpan.spanId,
    keywords: new Set(keywords),
    waitMode: 'start-to-start',
    bidirectional: false,
    waitTimeMs: 1_000,
  };
}

/** Records one outgoing dependency on its source span and returns the dependency. */
function attachOutgoingSameProcessDependency(
  startSpan: TraceSpan,
  dependency: TraceSameProcessDependency,
): TraceSameProcessDependency {
  startSpan.sameProcessDependencyIds.push(dependency.dependencyId);
  startSpan.sameProcessDependencies.push(dependency);
  return dependency;
}

/** Builds one process fixture from the supplied thread, spans, and same process dependencies. */
function createProcessFromSpans(params: {
  /** Stable process id used by graph lookup helpers. */
  processId: string;
  /** Rank number assigned to process metadata. */
  rankNum: number;
  /** Source thread owned by the process. */
  thread: TraceThread;
  /** Span rows owned by the process. */
  spans: TraceSpan[];
  /** Same-process dependency rows owned by the process. */
  sameProcessDependencies: TraceSameProcessDependency[];
}): TraceProcess {
  return {
    type: 'trace-process',
    processId: params.processId,
    name: params.processId,
    rankNum: params.rankNum,
    stepNum: 0,
    threads: [params.thread],
    threadMap: { [params.thread.threadId]: params.thread },
    spans: params.spans,
    spanMap: Object.fromEntries(params.spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: params.sameProcessDependencies,
    remoteDependencies: [],
  };
}

/** Returns one process copy with an additional span in its existing source thread. */
function appendSpanToProcess(process: TraceProcess, spanName: string): TraceProcess {
  const thread = process.threads[0];
  if (!thread) {
    throw new Error('Expected source thread');
  }
  const span = createSpan(spanName, thread);
  return {
    ...process,
    spans: [...process.spans, span],
    spanMap: {
      ...process.spanMap,
      [span.spanId]: span,
    },
  };
}

/** Builds one timed span fixture owned by the supplied test thread. */
function createSpan(
  name: string,
  thread: TraceThread,
  timing?: {
    /** Explicit test span start time in milliseconds. */
    readonly startTimeMs: number;
    /** Explicit test span end time in milliseconds. */
    readonly endTimeMs: number;
  },
): TraceSpan {
  const startTimeMs = timing?.startTimeMs ?? (name === 'parent' ? 0 : 1);
  const endTimeMs = timing?.endTimeMs ?? (name === 'parent' ? 10 : 9);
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
        startTimeMs,
        endTimeMs,
        durationMs: endTimeMs - startTimeMs,
        durationMsAsString: `${endTimeMs - startTimeMs}ms`,
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
}

/** Returns one required runtime span ref by external span id. */
function getRequiredSpanRef(traceGraph: TraceGraph, spanId: string): SpanRef {
  const spanRef = traceGraph.getSpanRefById(spanId as TraceSpanId);
  if (spanRef == null) {
    throw new Error(`Expected span ref for ${spanId}`);
  }
  return spanRef;
}

/** Returns one rendered binary span height or zero when geometry is absent. */
function getBinarySpanHeight(
  binaryBlockData:
    | {
        /** Binary layer payload containing packed attribute columns. */
        readonly data: {
          /** Packed binary attributes keyed by deck.gl attribute name. */
          readonly attributes: Readonly<
            Record<
              string,
              {
                // Packed binary attribute values.
                readonly value: Float32Array | Uint8Array | Uint32Array;
              }
            >
          >;
        };
      }
    | undefined,
  spanIndex: number,
): number {
  const sizes = binaryBlockData?.data.attributes.getSize?.value;
  return sizes instanceof Float32Array ? (sizes[spanIndex * 2 + 1] ?? 0) : 0;
}

/** Returns one packed binary attribute buffer from a prepared graph-scene row. */
function getBinaryAttributeValue(
  binaryData:
    | {
        /** Binary layer payload containing packed attribute columns. */
        readonly data: {
          /** Packed binary attributes keyed by deck.gl attribute name. */
          readonly attributes: Readonly<
            Record<
              string,
              {
                // Packed binary attribute values.
                readonly value: Float32Array | Uint8Array | Uint32Array;
              }
            >
          >;
        };
      }
    | undefined,
  attributeName: string,
): Float32Array | Uint8Array | Uint32Array | undefined {
  return binaryData?.data.attributes[attributeName]?.value;
}

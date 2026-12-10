import { describe, expect, it, vi } from 'vitest';

import { buildSyntheticArrowTraceFixture } from '../../trace/test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../../trace/trace-chunk-graph-assembler';
import { TraceGraph } from '../../trace/trace-graph/trace-graph';
import { buildTraceLayout } from '../../trace/trace-layout/trace-geometry-layout';
import { PROCESS_TRACE_COLOR_SCHEME } from '../../trace/trace-style/trace-color-scheme';
import { DEFAULT_TRACE_STYLE } from '../../trace/trace-style/trace-style';
import { TraceEngine } from '../../trace/trace-view-state/trace-engine';
import { buildTracePreparedGraphScenes } from '../../trace/trace-view-state/trace-prepared-scene';
import { buildTraceSelectedSameProcessDependencySourcesByProcessId } from '../../trace/trace-view-state/trace-view-selection';
import { DEFAULT_VIS_SETTINGS } from '../../trace/trace-view-state/trace-view-settings';
import { buildDeckLayersForTrace } from './deck-layers';
import { TraceProcessLayer } from './trace-process-layer';

import type { TraceVisSettings } from '../../trace/trace-graph/trace-settings';
import type { TraceLayout } from '../../trace/trace-layout/trace-layout';

const HIDDEN_DEPENDENCY_SETTINGS = {
  ...DEFAULT_VIS_SETTINGS,
  showDependencies: false,
  sameProcessDependencyMode: 'warnings',
  showCrossProcessDependencies: false,
  showOverview: false,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
  trackAggregationMode: 'separate-threads',
} satisfies TraceVisSettings;

describe('hidden trace dependencies', () => {
  it.each(['straight', 'curve'] as const)(
    'skips warning scans and retains no hidden %s same-process binary attributes',
    (lineRoutingMode) => {
      const { graph, layout, settings } = createHiddenDependencyFixture(
        lineRoutingMode,
        'warnings',
      );
      const processId = graph.processIdsByIndex[0];
      const dependencyTable = processId
        ? graph.sameProcessDependencyTableMap[processId]
        : undefined;
      if (!dependencyTable || dependencyTable.numRows === 0) {
        throw new Error('Expected canonical same-process warning dependency rows.');
      }
      const getDependencyColumn = vi.spyOn(dependencyTable, 'getChild');
      const iterateVisibleDependencies = vi.spyOn(
        graph,
        'iterateVisibleSameProcessDependencyRefsByProcess',
      );

      const scene = buildTracePreparedGraphScenes({
        sourceTraceGraphs: [graph],
        traceLayouts: [layout],
        settings,
        colorScheme: PROCESS_TRACE_COLOR_SCHEME,
        showCollapsedActivitySummary: false,
        getTraceModelMatrixForGraph: () => undefined,
      })[0];

      expect(graph.stats.sameProcessDependencyCount).toBeGreaterThan(0);
      expect(scene?.rows).toHaveLength(2);
      for (const row of scene?.rows ?? []) {
        expect(row.binaryDependencyLineData?.dependencies).toEqual([]);
        expect(row.binaryDependencyLineData?.data.length).toBe(0);
        expect(
          Object.values(row.binaryDependencyLineData?.data.attributes ?? {}).map(
            (attribute) => attribute.value.byteLength,
          ),
        ).toEqual([0, 0, 0]);
      }
      expect(getDependencyColumn).not.toHaveBeenCalledWith('keywordFlags');
      expect(getDependencyColumn).not.toHaveBeenCalledWith('waitTimeMs');
      expect(iterateVisibleDependencies).not.toHaveBeenCalled();
      getDependencyColumn.mockRestore();
      iterateVisibleDependencies.mockRestore();
    },
  );

  it('does not project or allocate cross-process edges while they are hidden', () => {
    const { graph, layout, settings } = createHiddenDependencyFixture('straight', 'all');

    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];

    expect(graph.stats.crossProcessDependencyCount).toBeGreaterThan(0);
    expect(scene?.crossProcessDependencyRefs).toHaveLength(0);
    expect(scene?.binaryCrossProcessDependencyLineData).toBeUndefined();
  });

  it.each([
    ['straight', 'legacy'],
    ['straight', 'grouped'],
    ['curve', 'legacy'],
    ['curve', 'grouped'],
  ] as const)(
    'keeps selected %s %s arrows without mounting or preparing hidden base arrows',
    (lineRoutingMode, selectionShape) => {
      const { graph, layout, settings } = createHiddenDependencyFixture(lineRoutingMode, 'all');
      const processRef = graph.getProcessRefs()[0];
      const dependencyRef =
        processRef == null ? undefined : graph.getSameProcessDependencyRefs(processRef).at(0);
      const selectedDependency =
        dependencyRef == null ? null : graph.getDependencySource(dependencyRef);
      const scene = buildTracePreparedGraphScenes({
        sourceTraceGraphs: [graph],
        traceLayouts: [layout],
        settings,
        colorScheme: PROCESS_TRACE_COLOR_SCHEME,
        showCollapsedActivitySummary: false,
        getTraceModelMatrixForGraph: () => undefined,
      })[0];
      if (
        !scene ||
        dependencyRef == null ||
        selectedDependency == null ||
        selectedDependency.type !== 'trace-same-process-dependency'
      ) {
        throw new Error('Expected one selected canonical same-process dependency.');
      }

      const layers = buildDeckLayersForTrace({
        scene,
        settings,
        selection:
          selectionShape === 'grouped'
            ? {
                selectedSameProcessDependencySourcesByProcessId:
                  buildTraceSelectedSameProcessDependencySourcesByProcessId(
                    graph,
                    new Set([dependencyRef]),
                    [],
                  ),
              }
            : { selectedDependencies: [selectedDependency] },
        handlers: { onSpanClick: () => undefined },
        stepNum: 0,
      });
      const processLayers = layers.filter(
        (layer): layer is TraceProcessLayer => layer instanceof TraceProcessLayer,
      );
      const selectedLayer = layers.find((layer) =>
        layer.id.endsWith('selected-same-process-dependency-overlays'),
      );

      expect(processLayers).toHaveLength(2);
      for (const processLayer of processLayers) {
        expect(
          processLayer.renderLayers()?.some((layer) => layer?.id.endsWith('dependency-lines')),
        ).toBe(false);
        expect(
          (processLayer.state as { visibleDependencyData?: unknown[] }).visibleDependencyData,
        ).toEqual([]);
      }
      expect(selectedLayer?.props.visible).toBe(true);
      expect(selectedLayer?.props.data).toHaveLength(1);
    },
  );

  it('restores and releases prepared arrows across mounted-engine visibility toggles', () => {
    const { graph, settings } = createHiddenDependencyFixture('straight', 'warnings');
    const processRef = graph.getProcessRefs()[0];
    const dependencyRef =
      processRef == null ? undefined : graph.getSameProcessDependencyRefs(processRef).at(0);
    const selectedSpanRef =
      dependencyRef == null ? null : graph.getDependencyStartSpan(dependencyRef);
    if (dependencyRef == null || selectedSpanRef == null) {
      throw new Error('Expected one selectable canonical same-process dependency.');
    }
    const inputs = {
      traceGraph: graph,
      traceStyle: DEFAULT_TRACE_STYLE,
      paths: [],
      settings,
      selectedSpanRefs: [selectedSpanRef],
      defaultExpandProcess: true,
    };
    const engine = new TraceEngine(inputs);

    expect(getPreparedDependencyRowCount(engine)).toBe(0);
    engine.dispatch({
      type: 'selectSpan',
      spanRef: selectedSpanRef,
      selectedSameProcessDependencyRefs: [dependencyRef],
    });
    expect(engine.getSnapshot().selectedSameProcessDependencyRefs?.has(dependencyRef)).toBe(true);

    engine.sync({ ...inputs, settings: { ...settings, showDependencies: true } });

    expect(getPreparedDependencyRowCount(engine)).toBe(graph.stats.sameProcessDependencyCount);
    expect(engine.getSnapshot().selectedSameProcessDependencyRefs?.has(dependencyRef)).toBe(true);

    engine.sync(inputs);

    expect(getPreparedDependencyRowCount(engine)).toBe(0);
    expect(engine.getSnapshot().selectedSameProcessDependencyRefs?.has(dependencyRef)).toBe(true);
    expect(graph.stats.sameProcessDependencyCount).toBeGreaterThan(0);
  });

  it('prepares selected curved routes only in engine publications and reuses them across hover renders', () => {
    const { graph, settings } = createHiddenDependencyFixture('curve', 'all');
    const processRef = graph.getProcessRefs()[0];
    const dependencyRef =
      processRef == null ? undefined : graph.getSameProcessDependencyRefs(processRef).at(0);
    const selectedSpanRef =
      dependencyRef == null ? null : graph.getDependencyStartSpan(dependencyRef);
    if (dependencyRef == null || selectedSpanRef == null) {
      throw new Error('Expected one selectable curved dependency.');
    }
    const inputs = {
      traceGraph: graph,
      traceStyle: DEFAULT_TRACE_STYLE,
      paths: [],
      settings,
      selectedSpanRefs: [selectedSpanRef],
      defaultExpandProcess: true,
    };
    const engine = new TraceEngine(inputs);
    const initialSnapshot = engine.getSnapshot();

    expect(Object.isFrozen(initialSnapshot.selectedSameProcessDependencySourcesByProcessId)).toBe(
      true,
    );
    expect(Object.isFrozen(initialSnapshot.selectedCrossProcessDependencySources)).toBe(true);

    const readDependencyWaitMode = vi.spyOn(graph, 'getDependencyWaitMode');
    engine.dispatch({
      type: 'selectSpan',
      spanRef: selectedSpanRef,
      selectedSameProcessDependencyRefs: [dependencyRef],
    });

    const selectedSnapshot = engine.getSnapshot();
    const preparedSources = selectedSnapshot.selectedSameProcessDependencySourcesByProcessId;
    const preparedSource = Object.values(preparedSources)[0]?.[0];
    const preparedSourceCount = Object.values(preparedSources).reduce(
      (count, sources) => count + (sources?.length ?? 0),
      0,
    );
    const selectedRefs = selectedSnapshot.selectedSameProcessDependencyRefs;
    const scene = selectedSnapshot.traceViewState.renderSnapshot.foregroundScenes[0];
    if (!preparedSource || !selectedRefs || !scene) {
      throw new Error('Expected one immutable engine-prepared selected dependency.');
    }

    const routePreparationWaitModeReads = preparedSourceCount * 2;
    expect(readDependencyWaitMode).toHaveBeenCalledTimes(routePreparationWaitModeReads);
    expect(preparedSource.preparedArcHeight).toBeDefined();
    expect(selectedRefs.has(dependencyRef)).toBe(true);
    expect(Object.keys(selectedRefs)).toEqual([]);
    expect(JSON.stringify(selectedRefs)).toBe('{}');
    readDependencyWaitMode.mockClear();
    const readDependencyProcess = vi.spyOn(graph, 'getSameProcessDependencyProcessRefByRef');

    for (let renderIndex = 0; renderIndex < 4; renderIndex += 1) {
      const selectedSources = buildTraceSelectedSameProcessDependencySourcesByProcessId(
        selectedSnapshot.primaryTraceGraph,
        selectedRefs,
        [],
        {
          selectedSameProcessDependencyDirectionByRef:
            selectedSnapshot.selectedSameProcessDependencyDirectionByRef,
        },
      );
      expect(selectedSources).toBe(preparedSources);
      const layers = buildDeckLayersForTrace({
        scene,
        settings,
        selection: { selectedSameProcessDependencySourcesByProcessId: selectedSources },
        handlers: { onSpanClick: () => undefined },
        stepNum: renderIndex,
        layerGroup: 'selection',
      });
      const selectedLayer = layers.find((layer) =>
        layer.id.endsWith('selected-same-process-dependency-overlays'),
      );
      const selectedLayerProps = selectedLayer?.props as
        | {
            readonly getArcHeight?: ((source: typeof preparedSource) => number) | number;
          }
        | undefined;
      const getArcHeight = selectedLayerProps?.getArcHeight;
      expect(typeof getArcHeight).toBe('function');
      if (typeof getArcHeight === 'function') {
        expect(getArcHeight(preparedSource)).toBe(preparedSource.preparedArcHeight);
      }
    }

    expect(readDependencyWaitMode).not.toHaveBeenCalled();
    expect(readDependencyProcess).not.toHaveBeenCalled();

    engine.sync({ ...inputs, layoutTopPadding: 12 });

    expect(readDependencyWaitMode).toHaveBeenCalledTimes(routePreparationWaitModeReads);
    expect(engine.getSnapshot().selectedSameProcessDependencySourcesByProcessId).not.toBe(
      preparedSources,
    );
    expect(engine.getSnapshot().selectedSameProcessDependencyRefs?.has(dependencyRef)).toBe(true);

    engine.dispatch({ type: 'clearSelection' });

    expect(engine.getSnapshot().selectedSameProcessDependencySourcesByProcessId).toBe(
      initialSnapshot.selectedSameProcessDependencySourcesByProcessId,
    );
    expect(engine.getSnapshot().selectedCrossProcessDependencySources).toBe(
      initialSnapshot.selectedCrossProcessDependencySources,
    );
  });

  it('rebuilds prepared selection conservatively for other graphs, directions, and clicked refs', () => {
    const { graph, settings } = createHiddenDependencyFixture('curve', 'all');
    const processRef = graph.getProcessRefs()[0];
    const dependencyRef =
      processRef == null ? undefined : graph.getSameProcessDependencyRefs(processRef).at(0);
    const selectedSpanRef =
      dependencyRef == null ? null : graph.getDependencyStartSpan(dependencyRef);
    if (dependencyRef == null || selectedSpanRef == null) {
      throw new Error('Expected one selectable dependency for ownership fallbacks.');
    }
    const engine = new TraceEngine({
      traceGraph: graph,
      traceStyle: DEFAULT_TRACE_STYLE,
      paths: [],
      settings,
      defaultExpandProcess: true,
    });
    engine.dispatch({
      type: 'selectSpan',
      spanRef: selectedSpanRef,
      selectedSameProcessDependencyRefs: [dependencyRef],
    });
    const snapshot = engine.getSnapshot();
    const selectedRefs = snapshot.selectedSameProcessDependencyRefs;
    if (!selectedRefs) {
      throw new Error('Expected engine-owned dependency refs.');
    }
    const preparedSources = snapshot.selectedSameProcessDependencySourcesByProcessId;

    const otherGraph = createHiddenDependencyFixture('curve', 'all').graph;
    const sourcesForOtherGraph = buildTraceSelectedSameProcessDependencySourcesByProcessId(
      otherGraph,
      selectedRefs,
      [],
      {
        selectedSameProcessDependencyDirectionByRef:
          snapshot.selectedSameProcessDependencyDirectionByRef,
      },
    );
    expect(sourcesForOtherGraph).not.toBe(preparedSources);

    const otherDirections = new Map([[dependencyRef, 'outgoing' as const]]);
    const sourcesForOtherDirections = buildTraceSelectedSameProcessDependencySourcesByProcessId(
      graph,
      selectedRefs,
      [],
      { selectedSameProcessDependencyDirectionByRef: otherDirections },
    );
    expect(sourcesForOtherDirections).not.toBe(preparedSources);
    expect(Object.values(sourcesForOtherDirections)[0]?.[0]?.selectedDirection).toBe('outgoing');

    const sourcesForClickedRefs = buildTraceSelectedSameProcessDependencySourcesByProcessId(
      graph,
      selectedRefs,
      [dependencyRef],
      {
        selectedSameProcessDependencyDirectionByRef:
          snapshot.selectedSameProcessDependencyDirectionByRef,
      },
    );
    expect(sourcesForClickedRefs).not.toBe(preparedSources);
    expect(Object.values(sourcesForClickedRefs)[0]).toHaveLength(1);
  });
});

/** Builds canonical SUBMIT warning edges whose base geometry must honor arrow visibility. */
function createHiddenDependencyFixture(
  lineRoutingMode: TraceVisSettings['lineRoutingMode'],
  sameProcessDependencyMode: TraceVisSettings['sameProcessDependencyMode'],
): {
  /** Canonical graph retaining original same-process edges for selected overlays. */
  readonly graph: TraceGraph;
  /** Prepared generated-lane layout used by the dependency renderer. */
  readonly layout: TraceLayout;
  /** Hidden-arrow settings matching the requested route and dependency modes. */
  readonly settings: TraceVisSettings;
} {
  const fixture = buildSyntheticArrowTraceFixture({
    identityKey:
      'hidden-same-process-dependencies-' + lineRoutingMode + '-' + sameProcessDependencyMode,
    processCount: 2,
    rowCount: 12,
    threadsPerProcess: 1,
    crossProcessDataEvery: 2,
  });
  for (const chunk of fixture.chunks) {
    const keywordFlags =
      chunk.resolvedSameProcessDependencyTable.getChild('keywordFlags')?.data[0]?.values;
    if (!(keywordFlags instanceof Uint8Array)) {
      throw new Error('Expected dense canonical same-process dependency keyword flags.');
    }
    keywordFlags.fill(1 << 1);
  }
  const traceDataset = buildTraceDatasetFromReadyTraceChunks({
    name: 'hidden-same-process-dependencies',
    ...fixture.materializationInputs,
  });
  const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
  const settings = {
    ...HIDDEN_DEPENDENCY_SETTINGS,
    lineRoutingMode,
    renderRpcDependenciesVertically: true,
    sameProcessDependencyMode,
  } satisfies TraceVisSettings;
  return {
    graph,
    layout: buildTraceLayout({ traceGraph: graph, settings }),
    settings,
  };
}

/** Counts only base same-process rows currently retained by the mounted immutable engine scene. */
function getPreparedDependencyRowCount(engine: TraceEngine): number {
  return engine
    .getSnapshot()
    .traceViewState.renderSnapshot.foregroundScenes.reduce(
      (total, scene) =>
        total +
        scene.rows.reduce(
          (count, row) => count + (row.binaryDependencyLineData?.data.length ?? 0),
          0,
        ),
      0,
    );
}

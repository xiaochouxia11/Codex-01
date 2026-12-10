import { describe, expect, it, vi } from 'vitest';

import { buildDeckLayersForTrace } from '../../layers/layers/deck-layers';
import { TraceCrossProcessDependencyLayer } from '../../layers/layers/trace-cross-process-dependency-layer';
import { TracePathLayer } from '../../layers/layers/trace-path-layer';
import { TraceProcessLayer } from '../../layers/layers/trace-process-layer';
import { buildArrowTraceSameProcessDependencyTableFromColumns } from '../ingestion/arrow-trace';
import { buildJSONTrace } from '../ingestion/json-trace';
import { buildSyntheticArrowTraceFixture } from '../test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import {
  encodeSpanRef,
  getCrossProcessDependencyRefIndex,
  getSameProcessDependencyRefProcessIndex,
  getSameProcessDependencyRefRowIndex,
} from '../trace-graph/trace-id-encoder';
import { buildTraceLayout } from '../trace-layout/trace-geometry-layout';
import { PROCESS_TRACE_COLOR_SCHEME } from '../trace-style/trace-color-scheme';
import { buildTraceArrowPrimaryEndpointPages } from './trace-arrow-endpoint-pages';
import { buildTraceDeckBinaryDependencyLineData } from './trace-deck-binary-data';
import { buildTracePreparedGraphScenes } from './trace-prepared-scene';
import { buildTracePreparedPathData } from './trace-prepared-scene-paths';
import { buildTraceDenseSameProcessDependencyRefSource } from './trace-ref-source';

import type {
  CrossProcessDependencyRef,
  SameProcessDependencyRef,
} from '../trace-graph/trace-id-encoder';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { SpanRef, TracePath } from '../trace-graph/trace-types';

const RPC_RENDER_SETTINGS: TraceVisSettings = {
  showDependencies: true,
  sameProcessDependencyMode: 'all',
  showCrossProcessDependencies: true,
  showInstants: false,
  showCounters: false,
  showGlobalEvents: false,
  transitions: false,
  showPathsOnly: false,
  showOverview: false,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  dependencyOpacity: 0.5,
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
  selectedThreadNames: [],
  sortThreads: false,
  lineRoutingMode: 'curve',
  renderRpcDependenciesVertically: true,
  layoutDensity: 'comfortable',
  processLayoutMode: 'interleaved',
  trackAggregationMode: 'separate-threads',
  traceOffsetMs: 0,
  traceScale: 1,
  traceColorSchemeId: 'processes',
  traceRunSummaryAggregationKey: 'latest',
  showEmptyProcesses: false,
};

describe('vertical RPC dependency rendering', () => {
  it('preserves trusted and generic Arrow parity across vertical, clamped, and ordinary edges', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'trusted-vertical-rpc-dependencies',
      processCount: 1,
      rowCount: 6,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'trusted-vertical-rpc-dependencies',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.processes[0]?.processId;
    if (!processId) {
      throw new Error('Expected one trusted RPC dependency process.');
    }
    const dependencyTable = buildArrowTraceSameProcessDependencyTableFromColumns({
      startSpanRef: [
        encodeSpanRef(0, 0),
        encodeSpanRef(0, 0),
        encodeSpanRef(0, 4),
        encodeSpanRef(0, 1),
      ],
      endSpanRef: [
        encodeSpanRef(0, 1),
        encodeSpanRef(0, 3),
        encodeSpanRef(0, 2),
        encodeSpanRef(0, 2),
      ],
      waitMode: [
        'child-start-to-child-start',
        'child-start-to-child-start',
        'child-start-to-child-start',
        'start-to-start',
      ],
      bidirectional: [false, false, false, false],
      waitTimeMs: [0, 0, 0, 0],
      keywords: [['PARENT'], ['PARENT'], ['PARENT'], []],
      hasParentKeyword: [true, true, true, false],
    });
    const graph = new TraceGraph({
      traceDataset: {
        ...traceDataset,
        sameProcessDependencyTableMap: {
          ...traceDataset.sameProcessDependencyTableMap,
          [processId]: dependencyTable,
        },
      },
      traceStore: fixture.traceStore,
    });
    const layout = buildTraceLayout({ traceGraph: graph, settings: RPC_RENDER_SETTINGS });
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    const processRef = graph.getProcessRefs()[0];
    if (!endpointPages || processRef == null) {
      throw new Error('Expected trusted RPC dependency endpoint pages.');
    }

    const waitModeSpy = vi.spyOn(graph, 'getDependencyWaitMode');
    const denseDependencyRefs = buildTraceDenseSameProcessDependencyRefSource(
      0,
      dependencyTable.numRows,
    );
    const trustedData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: RPC_RENDER_SETTINGS,
    });
    expect(waitModeSpy).not.toHaveBeenCalled();

    const genericData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: Array.from(denseDependencyRefs),
      traceLayout: layout,
      endpointPages: null,
      settings: RPC_RENDER_SETTINGS,
    });
    expect(Array.from(trustedData.data.attributes.getSourcePosition!.value)).toEqual(
      Array.from(genericData.data.attributes.getSourcePosition!.value),
    );
    expect(Array.from(trustedData.data.attributes.getTargetPosition!.value)).toEqual(
      Array.from(genericData.data.attributes.getTargetPosition!.value),
    );
    expect(Array.from(trustedData.verticalRpcDependencyFlags ?? [])).toEqual([1, 0, 0, 0]);
    expect(Array.from(genericData.verticalRpcDependencyFlags ?? [])).toEqual([1, 0, 0, 0]);

    const disabledData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: { ...RPC_RENDER_SETTINGS, renderRpcDependenciesVertically: false },
    });
    const straightData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: { ...RPC_RENDER_SETTINGS, lineRoutingMode: 'straight' },
    });
    expect(disabledData.verticalRpcDependencyFlags).toBeUndefined();
    expect(straightData.verticalRpcDependencyFlags).toBeUndefined();
    expect(disabledData.data.attributes.getSourcePosition!.value[0]).not.toBe(
      trustedData.data.attributes.getSourcePosition!.value[0],
    );
    expect(Array.from(straightData.data.attributes.getSourcePosition!.value)).toEqual(
      Array.from(trustedData.data.attributes.getSourcePosition!.value),
    );
  });

  it('flattens only genuinely vertical same/cross arrows, selection overlays, and critical paths', () => {
    const graph = createRpcRenderingTraceGraph();
    const layout = buildTraceLayout({ traceGraph: graph, settings: RPC_RENDER_SETTINGS });
    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings: RPC_RENDER_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];
    if (!scene) {
      throw new Error('Expected one prepared vertical-RPC scene.');
    }

    const processRef = graph.getProcessRefs()[0]!;
    const sameRefs = Array.from(graph.iterateVisibleSameProcessDependencyRefsByProcess(processRef));
    const crossRefs = Array.from(graph.iterateVisibleCrossProcessDependencyRefs());
    expect(sameRefs).toHaveLength(3);
    expect(crossRefs).toHaveLength(4);
    expect(scene.binaryCrossProcessDependencyLineData).toBeUndefined();
    expect(scene.verticalCrossProcessDependencyFlags).toBeInstanceOf(Uint8Array);
    expect(scene.verticalCrossProcessDependencyFlags?.byteLength).toBe(1);
    expect(scene.verticalSameProcessDependencyRowBitsByProcessIndex?.[0]?.byteLength).toBe(1);

    for (const [index, dependencyRef] of sameRefs.entries()) {
      const processIndex = getSameProcessDependencyRefProcessIndex(dependencyRef);
      const rowIndex = getSameProcessDependencyRefRowIndex(dependencyRef);
      const bits = scene.verticalSameProcessDependencyRowBitsByProcessIndex?.[processIndex];
      expect(((bits?.[rowIndex >> 3] ?? 0) & (1 << (rowIndex & 7))) !== 0).toBe(index === 0);
    }
    for (const [index, dependencyRef] of crossRefs.entries()) {
      const rowIndex = getCrossProcessDependencyRefIndex(dependencyRef);
      expect(
        ((scene.verticalCrossProcessDependencyFlags?.[rowIndex >> 3] ?? 0) &
          (1 << (rowIndex & 7))) !==
          0,
      ).toBe(index === 0);
    }

    const selectedSame = sameRefs.map((dependencyRef) => {
      const dependency = graph.getDependencySource(dependencyRef);
      if (dependency?.type !== 'trace-same-process-dependency') {
        throw new Error('Expected selected same-process RPC dependency.');
      }
      return dependency;
    });
    const selectedCross = crossRefs.map((dependencyRef) => {
      const dependency = graph.getDependencySource(dependencyRef);
      if (dependency?.type !== 'trace-cross-process-dependency') {
        throw new Error('Expected selected cross-process RPC dependency.');
      }
      return dependency;
    });
    const layers = buildDeckLayersForTrace({
      scene,
      stepNum: 0,
      selection: {
        selectedDependencies: selectedSame,
        selectedCrossProcessDependencies: selectedCross,
      },
      settings: RPC_RENDER_SETTINGS,
      handlers: { onSpanClick: () => undefined },
    });
    const processLayer = layers.find(
      (layer): layer is TraceProcessLayer => layer instanceof TraceProcessLayer,
    );
    const baseSame = processLayer
      ?.renderLayers()
      ?.find((layer) => layer?.id.endsWith('dependency-lines'));
    const baseSameData = Array.from((baseSame?.props.data ?? []) as Iterable<unknown>);
    expect(baseSameData.map((dependency) => getAccessorValue(baseSame, dependency))).toEqual([
      0, 0.3, 0.3,
    ]);
    expect(getArrowheadAccessorValue(baseSame, baseSameData[0], 0)).toBe(0);
    expect(getArrowheadAccessorValue(baseSame, baseSameData[1], 1)).toBe(0.3);

    const selectedSameLayer = layers.find((layer) =>
      layer?.id.endsWith('selected-same-process-dependency-overlays'),
    );
    expect(
      selectedSame.map((dependency) => getAccessorValue(selectedSameLayer, dependency)),
    ).toEqual([0, 0.3, 0.3]);
    expect(getArrowheadAccessorValue(selectedSameLayer, selectedSame[0], 0)).toBe(0);
    expect(getArrowheadAccessorValue(selectedSameLayer, selectedSame[1], 1)).toBe(0.3);

    const baseCrossLayer = layers.find(
      (layer): layer is TraceCrossProcessDependencyLayer =>
        layer instanceof TraceCrossProcessDependencyLayer &&
        layer.id.endsWith('cross-rank-dependencies'),
    );
    const baseCross = baseCrossLayer
      ?.renderLayers()
      ?.find((layer) => layer?.id.endsWith('routed-lines'));
    expect(crossRefs.map((dependencyRef) => getAccessorValue(baseCross, dependencyRef))).toEqual([
      0, 0.3, 0.3, 0.3,
    ]);
    expect(getArrowheadAccessorValue(baseCross, crossRefs[0], 0)).toBe(0);
    expect(getArrowheadAccessorValue(baseCross, crossRefs[1], 1)).toBe(0.3);

    const selectedCrossLayer = layers.find(
      (layer): layer is TraceCrossProcessDependencyLayer =>
        layer instanceof TraceCrossProcessDependencyLayer &&
        layer.id.endsWith('cross-rank-dependency-selection'),
    );
    const selectedCrossArrows = selectedCrossLayer
      ?.renderLayers()
      ?.find((layer) => layer?.id.endsWith('selected-lines'));
    expect(
      selectedCross.map((dependency) => getAccessorValue(selectedCrossArrows, dependency)),
    ).toEqual([0, 0.3, 0.3, 0.3]);
    expect(getArrowheadAccessorValue(selectedCrossArrows, selectedCross[0], 0)).toBe(0);
    expect(getArrowheadAccessorValue(selectedCrossArrows, selectedCross[1], 1)).toBe(0.3);

    const pathData = buildTracePreparedPathData({
      primaryTraceGraph: graph,
      paths: [createRpcPath(graph, sameRefs, crossRefs)],
      settings: RPC_RENDER_SETTINGS,
      traceLayout: layout,
    });
    expect(pathData.pathDependencySources.map((source) => source.arcHeight)).toEqual([
      0, 0.3, 0.3, 0, 0.3, 0.3, 0.3,
    ]);
    const pathLayer = new TracePathLayer({
      id: 'rpc-critical-path',
      blockSources: pathData.pathBlockSources,
      dependencySources: pathData.pathDependencySources,
      onSpanClick: () => undefined,
      rankIndex: 0,
      traceLayout: layout,
      settings: RPC_RENDER_SETTINGS,
      pathHighlightTrailLength: 1,
    });
    const pathArrows = pathLayer
      .renderLayers()
      ?.find((layer) => layer?.id.endsWith('dependency-lines'));
    expect(
      pathData.pathDependencySources.map((dependency) => getAccessorValue(pathArrows, dependency)),
    ).toEqual([0, 0.3, 0.3, 0, 0.3, 0.3, 0.3]);
  });

  it.each([
    { sameProcessDependencyMode: 'warnings' as const, showDependencies: true },
    { sameProcessDependencyMode: 'submit' as const, showDependencies: true },
    { sameProcessDependencyMode: 'warnings' as const, showDependencies: false },
    { sameProcessDependencyMode: 'all' as const, showDependencies: false },
  ])(
    'flattens selected RPC parents when base dependency visibility is filtered: %o',
    ({ sameProcessDependencyMode, showDependencies }) => {
      const graph = createRpcRenderingTraceGraph();
      const settings = { ...RPC_RENDER_SETTINGS, sameProcessDependencyMode, showDependencies };
      const layout = buildTraceLayout({ traceGraph: graph, settings });
      const scene = buildTracePreparedGraphScenes({
        sourceTraceGraphs: [graph],
        traceLayouts: [layout],
        settings,
        colorScheme: PROCESS_TRACE_COLOR_SCHEME,
        showCollapsedActivitySummary: false,
        getTraceModelMatrixForGraph: () => undefined,
      })[0];
      if (!scene) {
        throw new Error('Expected a prepared scene with filtered parent dependencies.');
      }
      expect(scene.rows[0]?.binaryDependencyLineData?.data.length).toBe(
        showDependencies && sameProcessDependencyMode === 'all' ? 3 : 0,
      );
      const selectedDependencies = Array.from(
        graph.iterateVisibleSameProcessDependencyRefsByProcess(graph.getProcessRefs()[0]!),
      ).map((dependencyRef) => {
        const dependency = graph.getDependencySource(dependencyRef);
        if (dependency?.type !== 'trace-same-process-dependency') {
          throw new Error('Expected a graph-visible selected same-process parent dependency.');
        }
        return dependency;
      });
      const layers = buildDeckLayersForTrace({
        scene,
        stepNum: 0,
        selection: { selectedDependencies },
        settings,
        handlers: { onSpanClick: () => undefined },
      });
      const selectedSameLayer = layers.find((layer) =>
        layer?.id.endsWith('selected-same-process-dependency-overlays'),
      );

      expect(
        Array.from((selectedSameLayer?.props.data ?? []) as Iterable<unknown>).map((dependency) =>
          getAccessorValue(selectedSameLayer, dependency),
        ),
      ).toEqual([0, 0.3, 0.3]);
    },
  );
});

/** Reads one arrow layer's scalar arc-height accessor without invoking graph lookups. */
function getAccessorValue(
  layer: { readonly props: Record<string, unknown> } | null | undefined,
  datum: unknown,
): number {
  const accessor = layer?.props.getArcHeight;
  if (typeof accessor === 'number') {
    return accessor;
  }
  if (typeof accessor !== 'function') {
    throw new Error('Expected one arrow layer with an arc-height accessor.');
  }
  return accessor(datum);
}

/** Reads the marker sublayer's wrapped arc-height accessor for one original dependency row. */
function getArrowheadAccessorValue(
  layer:
    | {
        /** Arrow-layer props forwarded to both the curve and marker sublayers. */
        readonly props: Record<string, unknown>;
      }
    | null
    | undefined,
  datum: unknown,
  index: number,
): number {
  const arrowLayer = layer as {
    /** Produces the curve and arrowhead sublayers for one dependency arrow layer. */
    readonly renderLayers?: () => readonly { readonly props: Record<string, unknown> }[];
  };
  const markerLayer = arrowLayer.renderLayers?.().at(-1);
  return getAccessorValue(markerLayer, {
    source: [0, 0],
    target: [0, 1],
    percentage: 1,
    __source: { object: datum, index },
  });
}

/** Creates same- and cross-process marked RPC arrows both inside and outside displayed parent bounds. */
function createRpcRenderingTraceGraph(): TraceGraph {
  const parent = createBlockForProcess({
    spanId: 'rpc-parent',
    processId: 'rpc-parent-process',
    threadId: 'rpc-parent-thread',
    startTimeMs: 10,
    endTimeMs: 20,
  });
  const localInside = createBlockForProcess({
    spanId: 'rpc-local-inside',
    processId: 'rpc-parent-process',
    threadId: 'rpc-parent-thread',
    startTimeMs: 15,
    endTimeMs: 16,
  });
  const localAfter = createBlockForProcess({
    spanId: 'rpc-local-after',
    processId: 'rpc-parent-process',
    threadId: 'rpc-parent-thread',
    startTimeMs: 25,
    endTimeMs: 26,
  });
  const localOrdinary = createBlockForProcess({
    spanId: 'rpc-local-ordinary',
    processId: 'rpc-parent-process',
    threadId: 'rpc-parent-thread',
    startTimeMs: 16,
    endTimeMs: 17,
  });
  const remoteInside = createBlockForProcess({
    spanId: 'rpc-remote-inside',
    processId: 'rpc-child-process',
    threadId: 'rpc-child-thread',
    startTimeMs: 15,
    endTimeMs: 16,
  });
  const remoteAfter = createBlockForProcess({
    spanId: 'rpc-remote-after',
    processId: 'rpc-child-process',
    threadId: 'rpc-child-thread',
    startTimeMs: 25,
    endTimeMs: 26,
  });
  const remoteBefore = createBlockForProcess({
    spanId: 'rpc-remote-before',
    processId: 'rpc-child-process',
    threadId: 'rpc-child-thread',
    startTimeMs: 5,
    endTimeMs: 6,
  });
  const remoteOrdinary = createBlockForProcess({
    spanId: 'rpc-remote-ordinary',
    processId: 'rpc-child-process',
    threadId: 'rpc-child-thread',
    startTimeMs: 16,
    endTimeMs: 17,
  });
  const localDependencies = [localInside, localAfter, localOrdinary].map((child, index) => {
    const dependency = createSameProcessDependency(
      'rpc-local-dependency-' + index,
      parent.spanId,
      child.spanId,
      index < 2 ? ['PARENT'] : [],
    );
    dependency.waitMode = index < 2 ? 'child-start-to-child-start' : 'start-to-start';
    return dependency;
  });
  const crossDependencies = [remoteInside, remoteAfter, remoteBefore, remoteOrdinary].map(
    (child, index) => {
      const dependency = createCrossProcessDependency(
        'rpc-cross-dependency-' + index,
        'rpc-cross-endpoint-' + index,
        parent.spanId,
        child.spanId,
        0,
        1,
        index < 3 ? 'parent' : 'cross',
        index < 3 ? ['PARENT'] : [],
      );
      dependency.waitMode = index < 3 ? 'child-start-to-child-start' : 'start-to-start';
      return dependency;
    },
  );
  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rpc-parent-process',
          rankNum: 0,
          threadId: 'rpc-parent-thread',
          spans: [parent, localInside, localAfter, localOrdinary],
          sameProcessDependencies: localDependencies,
        }),
        createProcess({
          processId: 'rpc-child-process',
          rankNum: 1,
          threadId: 'rpc-child-thread',
          spans: [remoteInside, remoteAfter, remoteBefore, remoteOrdinary],
        }),
      ],
      crossDependencies,
      { name: 'rpc-arrow-rendering' },
    ),
  );
}

/** Creates one critical path containing every visible RPC dependency from both categories. */
function createRpcPath(
  graph: TraceGraph,
  sameProcessDependencyRefs: readonly SameProcessDependencyRef[],
  crossProcessDependencyRefs: readonly CrossProcessDependencyRef[],
): TracePath {
  const spanRefs = new Set<SpanRef>();
  for (const dependencyRef of [...sameProcessDependencyRefs, ...crossProcessDependencyRefs]) {
    const startSpanRef = graph.getDependencyStartSpan(dependencyRef);
    const endSpanRef = graph.getDependencyEndSpan(dependencyRef);
    if (startSpanRef != null) {
      spanRefs.add(startSpanRef);
    }
    if (endSpanRef != null) {
      spanRefs.add(endSpanRef);
    }
  }
  return {
    type: 'trace-path',
    pathId: 'rpc-critical-path',
    spanRefSet: spanRefs,
    visibleSameProcessDependencyRefSet: new Set(sameProcessDependencyRefs),
    visibleCrossProcessDependencyRefSet: new Set(crossProcessDependencyRefs),
  };
}

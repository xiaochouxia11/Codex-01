import { Layer, LayerManager } from '@deck.gl/core';
import { FillStyleExtension } from '@deck.gl/extensions';
import { describe, expect, it, vi } from 'vitest';
import { FillStyleExtension as TraceFillStyleExtension } from 'traces.gl/infovis-layers';

import {
  buildJSONTrace,
  buildTraceLayouts,
  buildTracePreparedGraphScenes,
  buildTracePreparedProcessRows,
  DEFAULT_TRACE_COLOR_SCHEME,
  DEFAULT_TRACE_STYLE,
  DEFAULT_VIS_SETTINGS,
  TraceEngine,
} from '../../trace';
import {
  createBlockForProcess,
  createProcess,
  createRuntimeTraceGraph,
} from '../../trace/trace-graph/trace-graph-test-fixtures';
import { buildDeckLayersForTrace } from './deck-layers';
import { TraceProcessLayer } from './trace-process-layer';

import type {
  TracePreparedGraphScene,
  TraceProcessActivityInterval,
  TraceVisSettings,
} from '../../trace';
import type { FillStyleExtensionProps } from '@deck.gl/extensions';

describe('collapsed activity fill patterns', () => {
  it('forwards the public extension without a local implementation', () => {
    expect(TraceFillStyleExtension).toBe(FillStyleExtension);
  });

  it('owns pattern resources only while a renderable hatched overview exists', () => {
    const renderOverview = createOverviewFixture();
    const solid = renderOverview(false);
    const hatched = renderOverview(true);
    const nextHatched = renderOverview(true);
    const expanded = renderOverview(true, false);
    const empty = renderOverview(true, true, []);
    const hidden = renderOverview(true, true, undefined, false);
    expect(expanded).toBeUndefined();
    expect(empty).toBeUndefined();
    expect(hidden).toBeUndefined();
    expect(solid?.id).toBe('fill-pattern-test-collapsed-activity');
    expect(hatched?.id).toBe('fill-pattern-test-hatched-collapsed-activity');
    expect(nextHatched?.id).toBe(hatched?.id);

    const patternProps = getPatternProps(hatched);
    const nextPatternProps = getPatternProps(nextHatched);
    expect(nextPatternProps.fillPatternMapping).toBe(patternProps.fillPatternMapping);
    expect(nextPatternProps.getFillPattern).toBe(patternProps.getFillPattern);
    expect(nextHatched?.props.extensions).toBe(hatched?.props.extensions);
    expect(getPatternProps(renderOverview(false)).extensions).toBe(solid?.props.extensions);

    const liveTextures = new Set<object>();
    const createTexture = vi.fn(() => {
      const texture = { delete: () => liveTextures.delete(texture) };
      liveTextures.add(texture);
      return texture;
    });
    const manager = new LayerManager(
      { info: { shadingLanguage: 'glsl' }, createTexture } as never,
      {},
    );
    const onError = vi.fn();
    manager.setProps({ onError });
    const initialize = vi.spyOn(FillStyleExtension.prototype, 'initializeState');
    const finalize = vi.spyOn(FillStyleExtension.prototype, 'finalizeState');

    try {
      // Real layer matching and public extension lifecycle; only GPU work is replaced below.
      // Columns: layer, initialize calls, finalize calls, live textures, total texture creations.
      const stages = [
        [expanded, 0, 0, 0, 0],
        [empty, 0, 0, 0, 0],
        [hidden, 0, 0, 0, 0],
        [solid, 0, 0, 0, 0],
        [hatched, 1, 0, 2, 3],
        [nextHatched, 1, 0, 2, 3],
        [renderOverview(false), 1, 1, 0, 3],
        [renderOverview(true), 2, 1, 2, 6],
        [expanded, 2, 2, 0, 6],
        [renderOverview(true), 3, 2, 2, 9],
        [empty, 3, 3, 0, 9],
        [renderOverview(true), 4, 3, 2, 12],
        [hidden, 4, 4, 0, 12],
      ] as const;
      for (const [overview, initialized, finalized, live, created] of stages) {
        publishOverview(manager, overview);
        expect(onError).not.toHaveBeenCalled();
        expect(initialize).toHaveBeenCalledTimes(initialized);
        expect(finalize).toHaveBeenCalledTimes(finalized);
        expect(liveTextures.size).toBe(live);
        expect(createTexture).toHaveBeenCalledTimes(created);
      }
    } finally {
      manager.finalize();
      initialize.mockRestore();
      finalize.mockRestore();
    }
    expect(onError).not.toHaveBeenCalled();
    expect(liveTextures.size).toBe(0);
  });

  it('keeps one pattern owner while the production scene grows or shrinks', () => {
    const single = createPreparedOverviewFixture(1);
    const many = createPreparedOverviewFixture(32);
    const large = createPreparedOverviewFixture(256);
    const expanded = createPreparedOverviewFixture(32, false);
    const disabled = createPreparedOverviewFixture(32, true, false);
    const render = (fixture: typeof single, hatched = true) =>
      buildDeckLayersForTrace({
        scene: fixture.scene,
        settings: { ...fixture.settings, enableHatchedProcessOverviews: hatched },
        handlers: { onSpanClick: () => undefined },
        stepNum: 0,
        layerGroup: 'base',
      });
    const getOverview = (fixture: typeof single, hatched = true) => {
      const layers = render(fixture, hatched);
      const overviews = layers.filter((layer) => layer.id.endsWith('collapsed-activity'));
      expect(overviews.length).toBe(fixture.scene.collapsedActivityData ? 1 : 0);
      for (const layer of layers) {
        if (layer instanceof TraceProcessLayer) {
          expect(layer.props.collapsedActivityIntervals?.length ?? 0).toBe(0);
        }
      }
      return overviews[0];
    };
    const first = getOverview(single);
    const manyOverview = getOverview(many);
    const largeOverview = getOverview(large);
    const repeated = getOverview(large);
    expect(large.scene.collapsedActivityData?.processRows).toHaveLength(256);
    expect(repeated?.props.data).toBe(largeOverview?.props.data);
    expect(repeated?.props.parameters).toBe(largeOverview?.props.parameters);
    expect(repeated?.props.extensions).toBe(first?.props.extensions);
    expect(getPatternProps(repeated).fillPatternMapping).toBe(
      getPatternProps(first).fillPatternMapping,
    );
    expect(
      buildDeckLayersForTrace({
        scene: large.scene,
        settings: large.settings,
        handlers: { onSpanClick: () => undefined },
        stepNum: 0,
        layerGroup: 'selection',
      }).some((layer) => layer.id.endsWith('collapsed-activity')),
    ).toBe(false);

    const liveTextures = new Set<object>();
    const createTexture = vi.fn(() => {
      const texture = { delete: () => liveTextures.delete(texture) };
      liveTextures.add(texture);
      return texture;
    });
    const manager = new LayerManager(
      { info: { shadingLanguage: 'glsl' }, createTexture } as never,
      {},
    );
    const onError = vi.fn();
    manager.setProps({ onError });
    try {
      for (const overview of [first, manyOverview, largeOverview, repeated, manyOverview, first]) {
        publishOverview(manager, overview);
        expect(onError).not.toHaveBeenCalled();
        expect(liveTextures.size).toBe(2);
        expect(createTexture).toHaveBeenCalledTimes(3);
      }
      publishOverview(manager, getOverview(large, false));
      expect(liveTextures.size).toBe(0);
      publishOverview(manager, largeOverview);
      expect(liveTextures.size).toBe(2);
      publishOverview(manager, getOverview(expanded));
      expect(liveTextures.size).toBe(0);
      publishOverview(manager, largeOverview);
      expect(liveTextures.size).toBe(2);
      publishOverview(manager, getOverview(disabled));
      expect(liveTextures.size).toBe(0);
      expect(onError).not.toHaveBeenCalled();
    } finally {
      manager.finalize();
    }
    expect(liveTextures.size).toBe(0);
  });

  it('keeps independent pattern lifetimes for compared graph scenes', () => {
    const fixture = createPreparedOverviewFixture(32);
    const getOverview = (graphIndex: number) =>
      buildDeckLayersForTrace({
        scene: { ...fixture.scene, layerIdPrefix: `trace-graph-${graphIndex}` },
        settings: { ...fixture.settings, enableHatchedProcessOverviews: true },
        handlers: { onSpanClick: () => undefined },
        stepNum: 0,
        layerGroup: 'base',
      }).find((layer) => layer.id.endsWith('collapsed-activity'))!;
    const first = getOverview(0);
    const second = getOverview(1);
    const liveTextures = new Set<object>();
    const createTexture = vi.fn(() => {
      const texture = { delete: () => liveTextures.delete(texture) };
      liveTextures.add(texture);
      return texture;
    });
    const manager = new LayerManager(
      { info: { shadingLanguage: 'glsl' }, createTexture } as never,
      {},
    );
    const onError = vi.fn();
    manager.setProps({ onError });
    try {
      publishOverviews(manager, [first, second]);
      expect(liveTextures.size).toBe(4);
      expect(createTexture).toHaveBeenCalledTimes(6);
      publishOverviews(manager, [second]);
      expect(liveTextures.size).toBe(2);
      expect(createTexture).toHaveBeenCalledTimes(6);
      publishOverviews(manager, []);
      expect(liveTextures.size).toBe(0);
      expect(onError).not.toHaveBeenCalled();
    } finally {
      manager.finalize();
    }
    expect(liveTextures.size).toBe(0);
  });

  it('retains engine-owned activity through ordinary selection and clears it on expansion', () => {
    const fixture = createPreparedOverviewFixture(2);
    const graph = fixture.scene.layout.traceGraph;
    const engine = new TraceEngine({
      traceGraph: graph,
      traceStyle: DEFAULT_TRACE_STYLE,
      paths: [],
      settings: fixture.settings,
      defaultExpandProcess: false,
      showCollapsedActivitySummary: true,
    });
    const processRef = graph.getProcessRefs()[0]!;
    engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });
    const before = engine.getSnapshot().traceViewState.renderSnapshot.foregroundScenes[0]!;
    expect(before.collapsedActivityData?.data.length).toBeGreaterThan(0);
    const spanRef = Array.from(graph.iterateVisibleSpanRefsByProcess(processRef))[0]!;
    engine.dispatch({ type: 'selectSpan', spanRef });
    const selected = engine.getSnapshot().traceViewState.renderSnapshot.foregroundScenes[0]!;
    expect(selected.collapsedActivityData).toBe(before.collapsedActivityData);
    engine.dispatch({ type: 'clearSelection' });
    expect(
      engine.getSnapshot().traceViewState.renderSnapshot.foregroundScenes[0]!.collapsedActivityData,
    ).toBe(before.collapsedActivityData);
    engine.dispatch({ type: 'setAllProcessesExpanded', expand: true });
    expect(
      engine.getSnapshot().traceViewState.renderSnapshot.foregroundScenes[0]!.collapsedActivityData,
    ).toBeNull();
  });

  it('preserves interleaved process ordering for backwards-overlapping activity', () => {
    const fixture = createPreparedOverviewFixture(2);
    expect(fixture.scene.collapsedActivityData?.canBatchUpward).toBe(false);
    const layers = buildDeckLayersForTrace({
      scene: fixture.scene,
      settings: { ...fixture.settings, enableHatchedProcessOverviews: true },
      handlers: { onSpanClick: () => undefined },
      stepNum: 0,
      layerGroup: 'base',
      collapsedActivityDirection: 'up',
    });
    expect(layers.some((layer) => layer.id.endsWith('collapsed-activity'))).toBe(false);
    const processLayers = layers.filter((layer) => layer instanceof TraceProcessLayer);
    expect(processLayers).toHaveLength(2);
    for (const layer of processLayers) {
      expect(layer.props.collapsedActivityIntervals?.length).toBeGreaterThan(0);
      expect(layer.props.collapsedActivityDirection).toBe('up');
      expect(
        layer.renderLayers().some((sublayer) => sublayer.id.endsWith('collapsed-activity')),
      ).toBe(true);
    }
  });

  it.each(['comfortable', 'compact', 'flamegraph'] as const)(
    'batches ordinary downward overviews in the %s layout',
    (layoutDensity) => {
      const fixture = createPreparedOverviewFixture(3, true, true, layoutDensity);
      expect(fixture.scene.collapsedActivityData?.canBatchDownward).toBe(true);
      const layers = buildDeckLayersForTrace({
        scene: fixture.scene,
        settings: fixture.settings,
        handlers: { onSpanClick: () => undefined },
        stepNum: 0,
        layerGroup: 'base',
      });
      expect(layers.filter((layer) => layer.id.endsWith('collapsed-activity'))).toHaveLength(1);
    },
  );
});

/** Prepares real foreground scenes through the same entry point used by TraceEngine. */
function createPreparedOverviewFixture(
  processCount: number,
  collapsed = true,
  showCollapsedActivitySummary = true,
  layoutDensity: TraceVisSettings['layoutDensity'] = 'comfortable',
): { scene: TracePreparedGraphScene; settings: TraceVisSettings } {
  const processes = Array.from({ length: processCount }, (_, index) => {
    const processId = `process-${index}`;
    const threadId = `thread-${index}`;
    return createProcess({
      processId,
      threadId,
      rankNum: index,
      spans: [createBlockForProcess({ processId, threadId, spanId: `span-${index}` })],
    });
  });
  const graph = createRuntimeTraceGraph(buildJSONTrace(processes, [], { name: 'pattern-scene' }));
  const settings = {
    ...DEFAULT_VIS_SETTINGS,
    threadDisplayMode: 'all',
    showCrossProcessDependencies: false,
    sameProcessDependencyMode: 'all',
    layoutDensity,
    showDependencies: false,
    minSpanTimeMs: 0,
    spanLabelGlyphBudget: 0,
  } satisfies TraceVisSettings;
  const traceLayouts = buildTraceLayouts({
    traceGraphs: [graph],
    settings,
    collapseState: {
      graphs: [
        {
          collapsedProcessRefs: new Set(collapsed ? graph.getProcessRefs() : []),
          collapsedThreadRefs: new Set(),
          expandedThreadRefs: new Set(),
        },
      ],
    },
  });
  const scene = buildTracePreparedGraphScenes({
    sourceTraceGraphs: [graph],
    traceLayouts,
    settings,
    colorScheme: DEFAULT_TRACE_COLOR_SCHEME,
    showCollapsedActivitySummary,
    getTraceModelMatrixForGraph: () => undefined,
  })[0]!;
  return { scene, settings };
}

/** Builds a real one-process graph, prepared row, and renderable overview factory. */
function createOverviewFixture() {
  const processId = 'process-1';
  const threadId = 'thread-1';
  const process = createProcess({
    processId,
    threadId,
    rankNum: 0,
    spans: [createBlockForProcess({ processId, threadId, spanId: 'span-1' })],
  });
  const graph = createRuntimeTraceGraph(buildJSONTrace([process], [], { name: 'fill-pattern' }));
  const settings = {
    ...DEFAULT_VIS_SETTINGS,
    threadDisplayMode: 'all',
    showCrossProcessDependencies: false,
    sameProcessDependencyMode: 'all',
    layoutDensity: 'comfortable',
    showDependencies: false,
    minSpanTimeMs: 0,
    spanLabelGlyphBudget: 0,
  } satisfies TraceVisSettings;
  const layout = buildTraceLayouts({ traceGraphs: [graph], settings })[0]!;
  const row = buildTracePreparedProcessRows({ graph, layout, settings })[0]!;
  const activity: TraceProcessActivityInterval[] = [{ startX: 0, endX: 1, activity: 1 }];

  /** Renders the actual overview sublayer for one fill mode and canonical collapse state. */
  return function renderOverview(
    hatched: boolean,
    collapsed = true,
    intervals: readonly TraceProcessActivityInterval[] = activity,
    visible = true,
  ): Layer | undefined {
    const processLayout = { ...layout.processLayouts[0]!, isCollapsed: collapsed };
    const layer = new TraceProcessLayer({
      id: 'fill-pattern-test',
      visible,
      threads: process.threads,
      binaryBlockData: row.binaryBlockData,
      binaryDependencyLineData: row.binaryDependencyLineData,
      selectedDependencies: [],
      rankIndex: 0,
      rankProcessRef: row.row.processRef,
      processId,
      rankNum: 0,
      stepNum: 0,
      onSpanClick: () => undefined,
      collapsedActivityIntervals: intervals,
      traceLayout: {
        ...layout,
        processLayouts: [processLayout],
        processLayoutMapByRef: new Map([[processLayout.processRef, processLayout]]),
        renderRows: layout.renderRows.map((renderRow) => ({
          ...renderRow,
          isCollapsed: collapsed,
        })),
      },
      settings: { ...settings, enableHatchedProcessOverviews: hatched },
    });
    return layer.renderLayers().find((sublayer) => sublayer.id.endsWith('collapsed-activity'));
  };
}

/** Requires an actual generated overview before inspecting its public extension props. */
function getPatternProps(layer: Layer | undefined): Layer['props'] & FillStyleExtensionProps {
  if (!layer) throw new Error('Expected a rendered collapsed activity overview.');
  return layer.props as Layer['props'] & FillStyleExtensionProps;
}

/** Transfers generated identities and props to the real extension lifecycle without a GPU. */
function publishOverview(manager: LayerManager, overview: Layer | undefined): void {
  publishOverviews(manager, overview ? [overview] : []);
}

/** Publishes independent prepared graph views through real resource ownership and finalization. */
function publishOverviews(manager: LayerManager, overviews: readonly Layer[]): void {
  manager.setLayers(
    overviews.map((overview) => {
      const props = getPatternProps(overview);
      return new PatternLifecycleProbe({
        id: overview.id,
        data: props.data,
        extensions: props.extensions,
        fillPatternMapping: props.fillPatternMapping,
        getFillPattern: props.getFillPattern,
      });
    }),
  );
}

/** Runs deck.gl's real matching and extension hooks while replacing only GPU operations. */
class PatternLifecycleProbe extends Layer<FillStyleExtensionProps> {
  static override layerName = 'PatternLifecycleProbe';

  /** Supplies the attribute operations needed by the public fill extension. */
  protected override _getAttributeManager() {
    const attributes: Record<string, unknown> = {};
    return {
      attributes,
      /** Records the public extension's attribute definitions without GPU buffers. */
      add(definitions: object) {
        Object.assign(attributes, definitions);
      },
      /** No CPU attributes are uploaded by this lifecycle-only probe. */
      invalidate() {},
      /** No CPU attributes are uploaded by this lifecycle-only probe. */
      invalidateAll() {},
      /** The probe does not own GPU attribute buffers. */
      finalize() {},
    } as never;
  }

  /** Leaves model creation to the real rendering tests. */
  override initializeState() {}
  /** Leaves model changes to the real rendering tests. */
  override updateState() {}
  /** Prevents GPU attribute uploads while preserving extension update hooks. */
  protected override _updateAttributes() {}
  /** Prevents GPU model updates while preserving extension update hooks. */
  protected override _postUpdate() {}
  /** This lifecycle-only layer has no GPU model. */
  override getModels() {
    return [];
  }
}

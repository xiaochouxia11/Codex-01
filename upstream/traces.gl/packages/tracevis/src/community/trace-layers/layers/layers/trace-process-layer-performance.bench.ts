import { bench, describe } from 'vitest';

import { buildSyntheticArrowTraceFixture } from '../../trace/test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../../trace/trace-chunk-graph-assembler';
import { TraceGraph } from '../../trace/trace-graph/trace-graph';
import { buildTraceLayout } from '../../trace/trace-layout/trace-geometry-layout';
import { PROCESS_TRACE_COLOR_SCHEME } from '../../trace/trace-style/trace-color-scheme';
import { buildTracePreparedGraphScenes } from '../../trace/trace-view-state/trace-prepared-scene';
import {
  DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET,
  DEFAULT_VIS_SETTINGS,
  UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET,
} from '../../trace/trace-view-state/trace-view-settings';
import { buildDeckLayersForTrace } from './deck-layers';
import { TraceProcessLayer } from './trace-process-layer';

import type { TraceVisSettings } from '../../trace/trace-graph/trace-settings';
import type { TraceLayout } from '../../trace/trace-layout/trace-layout';
import type { TracePreparedGraphScene } from '../../trace/trace-view-state/trace-prepared-scene';

const RENDER_BENCHMARK_ROW_COUNT = Number.parseInt(
  process.env.TRACEVIS_RENDER_BENCHMARK_ROWS ?? '273917',
  10,
);
const RENDER_BENCHMARK_SETTINGS = {
  ...DEFAULT_VIS_SETTINGS,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  lineRoutingMode: 'straight',
  minSpanTimeMs: 0,
  sameProcessDependencyMode: 'all',
  showCrossProcessDependencies: true,
  showDependencies: true,
  showOverview: false,
  threadDisplayMode: 'all',
  trackAggregationMode: 'separate-threads',
} satisfies TraceVisSettings;

describe(`large trace rendering ownership (${RENDER_BENCHMARK_ROW_COUNT} spans)`, () => {
  let graph: TraceGraph | undefined;
  let layout: TraceLayout | undefined;

  /** Prepares one reusable H100-scale Arrow fixture before benchmark timing begins. */
  async function prepareRenderBenchmarkFixture(): Promise<void> {
    if (graph && layout) {
      return;
    }
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: `render-ownership-${RENDER_BENCHMARK_ROW_COUNT}`,
      rowCount: RENDER_BENCHMARK_ROW_COUNT,
      processCount: 12,
      threadsPerProcess: 1,
      crossProcessDataEvery: 3,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'render-ownership',
      ...fixture.materializationInputs,
    });
    graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    layout = buildTraceLayout({ traceGraph: graph, settings: RENDER_BENCHMARK_SETTINGS });
  }

  const options = {
    iterations: 1,
    time: 0,
    warmupIterations: 0,
    warmupTime: 0,
    setup: prepareRenderBenchmarkFixture,
  } as const;

  bench(
    'visible ordinary dependency preparation',
    async () => {
      const scene = prepareRenderBenchmarkScene(graph, layout, RENDER_BENCHMARK_SETTINGS);
      reportRenderBenchmarkScene('visible-dependencies', scene);
    },
    options,
  );

  bench(
    'hidden ordinary dependency preparation',
    async () => {
      const scene = prepareRenderBenchmarkScene(graph, layout, {
        ...RENDER_BENCHMARK_SETTINGS,
        showDependencies: false,
        showCrossProcessDependencies: false,
      });
      reportRenderBenchmarkScene('hidden-dependencies', scene);
    },
    options,
  );

  bench(
    'unlimited span-label preparation',
    async () => {
      const settings = {
        ...RENDER_BENCHMARK_SETTINGS,
        showDependencies: false,
        showCrossProcessDependencies: false,
        spanLabelGlyphBudget: UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET,
      } satisfies TraceVisSettings;
      const scene = prepareRenderBenchmarkScene(graph, layout, settings);
      reportRenderBenchmarkLabels('unlimited-labels', scene, settings);
    },
    options,
  );

  bench(
    'bounded span-label preparation',
    async () => {
      const settings = {
        ...RENDER_BENCHMARK_SETTINGS,
        showDependencies: false,
        showCrossProcessDependencies: false,
        spanLabelGlyphBudget: DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET,
      } satisfies TraceVisSettings;
      const scene = prepareRenderBenchmarkScene(graph, layout, settings);
      reportRenderBenchmarkLabels('bounded-labels', scene, settings);
    },
    options,
  );
});

/** Builds one foreground scene after asserting that its shared fixture setup completed. */
function prepareRenderBenchmarkScene(
  graph: TraceGraph | undefined,
  layout: TraceLayout | undefined,
  settings: TraceVisSettings,
): TracePreparedGraphScene {
  if (!graph || !layout) {
    throw new Error('Expected the shared Arrow rendering benchmark fixture.');
  }
  const scene = buildTracePreparedGraphScenes({
    sourceTraceGraphs: [graph],
    traceLayouts: [layout],
    settings,
    colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    showCollapsedActivitySummary: false,
    getTraceModelMatrixForGraph: () => undefined,
  })[0];
  if (!scene) {
    throw new Error('Expected one prepared rendering benchmark scene.');
  }
  return scene;
}

/** Emits bounded, reproducible dependency ownership counts for one benchmark scenario. */
function reportRenderBenchmarkScene(name: string, scene: TracePreparedGraphScene): void {
  let sameProcessDependencyCount = 0;
  let sameProcessDependencyBytes = 0;
  for (const row of scene.rows) {
    sameProcessDependencyCount += row.binaryDependencyLineData?.data.length ?? 0;
    for (const attribute of Object.values(row.binaryDependencyLineData?.data.attributes ?? {})) {
      sameProcessDependencyBytes += attribute.value.byteLength;
    }
  }
  process.stdout.write(
    `${JSON.stringify({
      type: 'tracevis-rendering-benchmark',
      name,
      spanCount: scene.layout.traceGraph.stats.spanCount,
      processCount: scene.rows.length,
      sameProcessDependencyCount,
      sameProcessDependencyBytes,
      crossProcessDependencyCount: scene.crossProcessDependencyRefs.length,
    })}\n`,
  );
}

/** Emits actual sampled label counts from process layers, not a theoretical budget estimate. */
function reportRenderBenchmarkLabels(
  name: string,
  scene: TracePreparedGraphScene,
  settings: TraceVisSettings,
): void {
  const layers = buildDeckLayersForTrace({
    scene,
    settings,
    selection: {},
    handlers: { onSpanClick: () => undefined },
    stepNum: 0,
  });
  let labelCount = 0;
  let glyphCapacity = 0;
  let dependencyLayerCount = 0;
  for (const layer of layers) {
    if (!(layer instanceof TraceProcessLayer)) {
      continue;
    }
    for (const child of layer.renderLayers() ?? []) {
      if (child?.id.includes('block-labels-')) {
        const data = child.props.data as { readonly length?: number } | undefined;
        const retainedRows = data?.length ?? 0;
        const state = layer.state as { spanLabelCharacterLimit?: number };
        labelCount += retainedRows;
        glyphCapacity += retainedRows * (state.spanLabelCharacterLimit ?? 0);
      }
      if (child?.id.endsWith('dependency-lines')) {
        dependencyLayerCount += 1;
      }
    }
  }
  process.stdout.write(
    `${JSON.stringify({
      type: 'tracevis-rendering-benchmark',
      name,
      spanCount: scene.layout.traceGraph.stats.spanCount,
      processCount: scene.rows.length,
      labelCount,
      glyphCapacity,
      dependencyLayerCount,
    })}\n`,
  );
}

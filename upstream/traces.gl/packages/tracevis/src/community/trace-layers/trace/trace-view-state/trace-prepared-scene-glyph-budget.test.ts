import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createProcess,
  createRuntimeTraceGraph,
} from '../trace-graph/trace-graph-test-fixtures';
import { buildTraceLayouts } from '../trace-layout/trace-geometry-layout';
import { PROCESS_TRACE_COLOR_SCHEME } from '../trace-style/trace-color-scheme';
import {
  buildTracePreparedGraphScenes,
  buildTracePreparedProcessRows,
} from './trace-prepared-scene';
import {
  DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET,
  UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET,
} from './trace-view-settings';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { TracePreparedGraphScene } from './trace-prepared-scene';

const GLYPH_BUDGET_TEST_SETTINGS: TraceVisSettings = {
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  dependencyOpacity: 1,
  layoutDensity: 'comfortable',
  lineRoutingMode: 'straight',
  minSpanTimeMs: 0,
  processLayoutMode: 'interleaved',
  sameProcessDependencyMode: 'all',
  showCounters: false,
  showCrossProcessDependencies: false,
  showDependencies: false,
  showEmptyProcesses: true,
  showInstants: false,
  showOverview: false,
  showPathsOnly: false,
  sortThreads: false,
  threadDisplayMode: 'all',
  traceColorSchemeId: 'processes',
  traceOffsetMs: 0,
  traceScale: 1,
  trackAggregationMode: 'separate-threads',
  transitions: false,
};

describe('foreground comparison-scene span-label glyph budgets', () => {
  it('fairly allocates one configured budget across every graph in stable graph and row order', () => {
    const graphs = [
      createGlyphBudgetGraph('primary', [1, 3]),
      createGlyphBudgetGraph('other', [6]),
    ];
    const scenes = buildGlyphBudgetScenes(graphs, {
      ...GLYPH_BUDGET_TEST_SETTINGS,
      spanLabelGlyphBudget: 120_000,
    });

    expect(scenes.map((scene) => scene.rows.map((row) => row.spanLabelGlyphBudget))).toEqual([
      [14_867, 36_409],
      [68_724],
    ]);
    expect(
      scenes.reduce(
        (total, scene) =>
          total + scene.rows.reduce((sum, row) => sum + (row.spanLabelGlyphBudget ?? 0), 0),
        0,
      ),
    ).toBe(120_000);
  });

  it('shares the default budget across comparison graphs instead of multiplying it', () => {
    const graphs = [createGlyphBudgetGraph('primary', [2]), createGlyphBudgetGraph('other', [2])];
    const scenes = buildGlyphBudgetScenes(graphs, GLYPH_BUDGET_TEST_SETTINGS);

    expect(scenes.map((scene) => scene.rows[0]?.spanLabelGlyphBudget)).toEqual([
      DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET / 2,
      DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET / 2,
    ]);
  });

  it.each([
    { requestedBudget: 0, effectiveBudget: 0 },
    { requestedBudget: -100, effectiveBudget: 0 },
    { requestedBudget: 35.8, effectiveBudget: 35 },
    { requestedBudget: Number.NaN, effectiveBudget: DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET },
    {
      requestedBudget: Number.POSITIVE_INFINITY,
      effectiveBudget: DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET,
    },
  ])(
    'normalizes a $requestedBudget-glyph global budget once',
    ({ requestedBudget, effectiveBudget }) => {
      const graphs = [createGlyphBudgetGraph('primary', [1]), createGlyphBudgetGraph('other', [3])];
      const scenes = buildGlyphBudgetScenes(graphs, {
        ...GLYPH_BUDGET_TEST_SETTINGS,
        spanLabelGlyphBudget: requestedBudget,
      });

      expect(
        scenes.reduce((total, scene) => total + (scene.rows[0]?.spanLabelGlyphBudget ?? 0), 0),
      ).toBe(effectiveBudget);
    },
  );

  it('distributes small budgets across more than two comparison graphs in stable order', () => {
    const graphs = ['first', 'second', 'third', 'fourth'].map((name) =>
      createGlyphBudgetGraph(name, [1]),
    );
    const scenes = buildGlyphBudgetScenes(graphs, {
      ...GLYPH_BUDGET_TEST_SETTINGS,
      spanLabelGlyphBudget: 3,
    });

    expect(scenes.map((scene) => scene.rows[0]?.spanLabelGlyphBudget)).toEqual([0, 1, 1, 1]);
  });

  it('keeps every renderable comparison row unlimited without numeric overflow', () => {
    const graphs = [
      createGlyphBudgetGraph('primary', [1, 3]),
      createGlyphBudgetGraph('other', [6]),
    ];
    const scenes = buildGlyphBudgetScenes(graphs, {
      ...GLYPH_BUDGET_TEST_SETTINGS,
      spanLabelGlyphBudget: UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET,
    });

    expect(scenes.map((scene) => scene.rows.map((row) => row.spanLabelGlyphBudget))).toEqual([
      [UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET, UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET],
      [UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET],
    ]);
  });

  it('excludes collapsed and empty rows before allocating the global comparison budget', () => {
    const graphs = [
      createGlyphBudgetGraph('primary', [9, 1, 1], 1),
      createGlyphBudgetGraph('other', [3]),
    ];
    const settings = { ...GLYPH_BUDGET_TEST_SETTINGS, spanLabelGlyphBudget: 100_000 };
    const scenes = buildGlyphBudgetScenes(graphs, settings, true);

    expect(scenes.map((scene) => scene.rows.map((row) => row.spanLabelGlyphBudget))).toEqual([
      [0, 27_048],
      [72_952],
    ]);
    expect(
      buildTracePreparedProcessRows({
        graph: graphs[0]!,
        layout: scenes[0]!.layout,
        settings,
        includeSpans: false,
      }).map((row) => row.spanLabelGlyphBudget),
    ).toEqual([0, 0]);
  });

  it('preserves exact standalone allocation for one foreground graph', () => {
    const graph = createGlyphBudgetGraph('primary', [1, 3, 6]);
    const settings = { ...GLYPH_BUDGET_TEST_SETTINGS, spanLabelGlyphBudget: 120_000 };
    const layout = buildTraceLayouts({ traceGraphs: [graph], settings })[0]!;
    const standaloneRows = buildTracePreparedProcessRows({ graph, layout, settings });
    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0]!;

    expect(scene.rows.map((row) => row.spanLabelGlyphBudget)).toEqual(
      standaloneRows.map((row) => row.spanLabelGlyphBudget),
    );
  });

  it('retains existing binary owners and effective budgets for unchanged comparison rows', () => {
    const graphs = [createGlyphBudgetGraph('primary', [1]), createGlyphBudgetGraph('other', [3])];
    const settings = { ...GLYPH_BUDGET_TEST_SETTINGS, spanLabelGlyphBudget: 100_000 };
    const initialScenes = buildGlyphBudgetScenes(graphs, settings);
    const nextScenes = buildGlyphBudgetScenes(graphs, settings, false, initialScenes);

    for (const [graphIndex, scene] of nextScenes.entries()) {
      expect(scene.rows[0]?.spanLabelGlyphBudget).toBe(
        initialScenes[graphIndex]?.rows[0]?.spanLabelGlyphBudget,
      );
      expect(scene.rows[0]?.binaryBlockData).toBe(
        initialScenes[graphIndex]?.rows[0]?.binaryBlockData,
      );
    }
  });
});

/** Builds one canonical runtime graph with the requested visible span count in each process. */
function createGlyphBudgetGraph(
  graphName: string,
  processSpanCounts: readonly number[],
  hiddenProcessIndex?: number,
): TraceGraph {
  return createRuntimeTraceGraph(
    buildJSONTrace(
      processSpanCounts.map((spanCount, processIndex) => {
        const processId = `${graphName}-rank-${processIndex}`;
        const threadId = `${processId}-thread`;
        return createProcess({
          processId,
          rankNum: processIndex,
          threadId,
          spans: Array.from({ length: spanCount }, (_, spanIndex) =>
            createBlockForProcess({
              spanId: `${processId}-span-${spanIndex}`,
              processId,
              threadId,
              startTimeMs: spanIndex,
              endTimeMs: spanIndex + 1,
            }),
          ),
        });
      }),
      [],
      { name: graphName },
    ),
    hiddenProcessIndex == null
      ? undefined
      : { spanFilters: [`${graphName}-rank-${hiddenProcessIndex}-span-`] },
  );
}

/** Prepares foreground comparison rows with optional first-row collapse and existing row ownership. */
function buildGlyphBudgetScenes(
  graphs: readonly TraceGraph[],
  settings: TraceVisSettings,
  collapseFirstProcess = false,
  previousScenes?: readonly TracePreparedGraphScene[],
): readonly TracePreparedGraphScene[] {
  const traceLayouts = buildTraceLayouts({
    traceGraphs: graphs,
    settings,
    ...(collapseFirstProcess
      ? {
          collapseState: {
            graphs: graphs.map((graph, index) => ({
              collapsedProcessRefs: new Set(index === 0 ? graph.getProcessRefs().slice(0, 1) : []),
              collapsedThreadRefs: new Set(),
              expandedThreadRefs: new Set(),
            })),
          },
        }
      : {}),
  });
  return buildTracePreparedGraphScenes({
    sourceTraceGraphs: graphs,
    traceLayouts,
    settings,
    colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    showCollapsedActivitySummary: false,
    getTraceModelMatrixForGraph: () => undefined,
    ...(previousScenes
      ? { previousScenes, changedProcessRefsByGraph: graphs.map(() => new Set()) }
      : {}),
  });
}

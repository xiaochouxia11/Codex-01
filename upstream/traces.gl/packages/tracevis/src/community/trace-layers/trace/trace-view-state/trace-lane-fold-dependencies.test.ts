import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import {
  fillTraceLayoutCrossProcessDependencyGeometry,
  fillTraceLayoutSameProcessDependencyGeometry,
  getTraceLayoutSpanVisibility,
} from '../trace-layout/trace-derived-geometry';
import { buildTraceLayout, buildTraceLayouts } from '../trace-layout/trace-geometry-layout';
import { PROCESS_TRACE_COLOR_SCHEME } from '../trace-style/trace-color-scheme';
import { buildTraceDeckBinaryDependencyLineData } from './trace-deck-binary-data';
import { buildTracePreparedGraphScenes } from './trace-prepared-scene';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { TraceDependencyId, TraceSpanId } from '../trace-graph/trace-types';
import type { TraceLayout } from '../trace-layout/trace-layout';
import type { TracePreparedGraphScene } from './trace-prepared-scene';

const FOLDED_DEPENDENCY_SETTINGS: TraceVisSettings = {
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
  dependencyOpacity: 1,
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
  maxVisibleLanesPerThread: 2,
  maxVisibleLanesUnlimited: false,
};

describe('folded lane dependency preparation', () => {
  it.each([
    ['ordinary', false],
    ['parent', true],
  ] as const)(
    'redirects incoming and outgoing %s same-process dependencies to the folding toolbar',
    (_dependencyKind, parentDependencies) => {
      const graph = createFoldedSameProcessTraceGraph(parentDependencies);
      const { layout, scene } = prepareFoldedDependencyScene(graph);
      const toolbar = scene.laneFoldToolbarRows[0];
      const lineData = scene.rows[0]?.binaryDependencyLineData;
      expect(toolbar).toBeDefined();
      expect(lineData).toBeDefined();

      const incomingIndex = getSameProcessDependencyOutputIndex(graph, scene, 'visible-to-folded');
      const outgoingIndex = getSameProcessDependencyOutputIndex(graph, scene, 'folded-to-visible');
      expect(incomingIndex).toBeGreaterThanOrEqual(0);
      expect(outgoingIndex).toBeGreaterThanOrEqual(0);

      expect(getDependencyPosition(lineData!, 'target', incomingIndex)[1]).toBeCloseTo(toolbar!.y);
      expect(getDependencyPosition(lineData!, 'source', outgoingIndex)[1]).toBeCloseTo(toolbar!.y);
      expect(getDependencyPosition(lineData!, 'target', incomingIndex)[0]).toBe(5);
      expect(getDependencyPosition(lineData!, 'source', outgoingIndex)[0]).toBe(5);

      const dependencyGeometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
      expect(
        fillTraceLayoutSameProcessDependencyGeometry({
          traceLayout: layout,
          dependencyRef: lineData!.dependencies.at(incomingIndex)!,
          target: dependencyGeometry,
        }),
      ).toBe(true);
      expect(dependencyGeometry.y2).toBe(toolbar!.y);

      const foldedSpanRef = graph.getSpanRefById('folded-a' as TraceSpanId);
      expect(foldedSpanRef).not.toBeNull();
      expect(
        getTraceLayoutSpanVisibility({ traceLayout: layout, spanRef: foldedSpanRef! })?.visible,
      ).toBe(false);
    },
  );

  it('does not render a same-process dependency when both endpoints are folded', () => {
    const graph = createFoldedSameProcessTraceGraph();
    const { scene } = prepareFoldedDependencyScene(graph);

    expect(getSameProcessDependencyOutputIndex(graph, scene, 'folded-to-folded')).toBe(-1);
    expect(scene.rows[0]?.binaryDependencyLineData?.data.length).toBe(2);
  });

  it('preserves the dense Arrow fast path when no dependency has two folded endpoints', () => {
    const graph = createFoldedSameProcessTraceGraph(false, false);
    const { scene } = prepareFoldedDependencyScene(graph);
    const lineData = scene.rows[0]?.binaryDependencyLineData;

    expect(lineData?.dependencies.denseProcessIndex).toBe(0);
    expect(lineData?.data.length).toBe(2);
    expect(getSameProcessDependencyOutputIndex(graph, scene, 'visible-to-folded')).toBe(0);
    expect(getSameProcessDependencyOutputIndex(graph, scene, 'folded-to-visible')).toBe(1);
  });

  it('streams compact folded dependency refs without repeated random-access scans', () => {
    const graph = createFoldedSameProcessTraceGraph();
    const { layout, scene } = prepareFoldedDependencyScene(graph);
    const preparedRefs = scene.rows[0]!.binaryDependencyLineData!.dependencies;
    const iteratorOnlyRefs = {
      length: preparedRefs.length,
      at(): never {
        throw new Error('Compact dependency preparation must stream refs in source order.');
      },
      *[Symbol.iterator]() {
        yield* preparedRefs;
      },
    };

    const lineData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: iteratorOnlyRefs,
      traceLayout: layout,
      settings: FOLDED_DEPENDENCY_SETTINGS,
    });

    expect(lineData.data.length).toBe(2);
    expect(getDependencyPosition(lineData, 'target', 0)[0]).toBe(5);
  });

  it('redirects explicitly folded lane endpoints without treating folding as a span filter', () => {
    const graph = createFoldedSameProcessTraceGraph();
    const { scene } = prepareFoldedDependencyScene(graph, { maxVisibleLanesUnlimited: true }, [0]);
    const lineData = scene.rows[0]?.binaryDependencyLineData;
    const toolbar = scene.laneFoldToolbarRows[0];
    const incomingIndex = getSameProcessDependencyOutputIndex(graph, scene, 'visible-to-folded');

    expect(graph.hasActiveSpanFilter()).toBe(false);
    expect(lineData?.data.length).toBe(2);
    expect(incomingIndex).toBeGreaterThanOrEqual(0);
    expect(getDependencyPosition(lineData!, 'target', incomingIndex)[1]).toBeCloseTo(toolbar!.y);
    expect(getSameProcessDependencyOutputIndex(graph, scene, 'folded-to-folded')).toBe(-1);
  });

  it('anchors explicitly folded combined-thread proxies to their canonical process toolbar', () => {
    const graph = createFoldedSameProcessTraceGraph();
    const { layout, scene } = prepareFoldedDependencyScene(
      graph,
      { maxVisibleLanesUnlimited: true, trackAggregationMode: 'combine-threads' },
      [0],
    );
    const threadRef = graph.getThreadRefsByProcessRef(graph.getProcessRefs()[0]!)[0]!;
    const proxyLayout = layout.threadLayoutMapByRef.get(threadRef);
    const canonicalLayout = layout.processLayouts[0]!.threadLayouts[0];
    const lineData = scene.rows[0]?.binaryDependencyLineData;
    const toolbar = scene.laneFoldToolbarRows[0];
    const incomingIndex = getSameProcessDependencyOutputIndex(graph, scene, 'visible-to-folded');

    expect(proxyLayout).not.toBe(canonicalLayout);
    expect(toolbar).toBeDefined();
    expect(incomingIndex).toBeGreaterThanOrEqual(0);
    expect(getDependencyPosition(lineData!, 'target', incomingIndex)[1]).toBeCloseTo(toolbar!.y);
    expect(getSameProcessDependencyOutputIndex(graph, scene, 'folded-to-folded')).toBe(-1);
  });

  it('restores original same-process endpoints when every lane is unfolded', () => {
    const graph = createFoldedSameProcessTraceGraph();
    const { scene } = prepareFoldedDependencyScene(graph, {
      maxVisibleLanesUnlimited: true,
    });
    const lineData = scene.rows[0]?.binaryDependencyLineData;
    const incomingIndex = getSameProcessDependencyOutputIndex(graph, scene, 'visible-to-folded');

    expect(lineData?.data.length).toBe(3);
    expect(getDependencyPosition(lineData!, 'target', incomingIndex)[1]).not.toBe(
      scene.laneFoldToolbarRows[0]?.y,
    );
    expect(getSameProcessDependencyOutputIndex(graph, scene, 'folded-to-folded')).toBeGreaterThan(
      -1,
    );
  });

  it.each(['separate-threads', 'combine-threads'] as const)(
    'redirects cross-process arrows to their owning folded toolbar (%s)',
    (trackAggregationMode) => {
      const graph = createFoldedCrossProcessTraceGraph();
      const { layout, scene } = prepareFoldedDependencyScene(graph, { trackAggregationMode });
      const lineData = scene.binaryCrossProcessDependencyLineData;
      expect(lineData).toBeDefined();

      for (const dependencyId of ['cross-visible-to-folded', 'cross-folded-to-visible'] as const) {
        const outputIndex = Array.from(lineData!.dependencies).findIndex(
          (dependencyRef) => graph.getDependencyId(dependencyRef) === dependencyId,
        );
        expect(outputIndex).toBeGreaterThanOrEqual(0);

        const dependencyRef = lineData!.dependencies.at(outputIndex)!;
        const foldedSpanRef =
          dependencyId === 'cross-visible-to-folded'
            ? graph.getDependencyEndSpan(dependencyRef)
            : graph.getDependencyStartSpan(dependencyRef);
        const foldedProcessRef = graph.getProcessRefBySpanRef(foldedSpanRef!);
        const toolbar = scene.laneFoldToolbarRows.find(
          (row) => row.processRef === foldedProcessRef,
        );
        expect(toolbar).toBeDefined();

        const position = getDependencyPosition(
          lineData!,
          dependencyId === 'cross-visible-to-folded' ? 'target' : 'source',
          outputIndex,
        );
        expect(position[1]).toBeCloseTo(toolbar!.y);
        expect(position[0]).toBe(5);

        const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
        expect(
          fillTraceLayoutCrossProcessDependencyGeometry({
            traceLayout: layout,
            dependencyRef,
            target: geometry,
          }),
        ).toBe(true);
        expect(dependencyId === 'cross-visible-to-folded' ? geometry.y2 : geometry.y1).toBe(
          toolbar!.y,
        );
      }
    },
  );

  it('compacts cross-process dependencies when both endpoints are folded', () => {
    const graph = createFoldedCrossProcessTraceGraph();
    const { scene } = prepareFoldedDependencyScene(graph);
    const lineData = scene.binaryCrossProcessDependencyLineData;

    expect(lineData?.data.length).toBe(3);
    expect(
      Array.from(lineData?.dependencies ?? []).map((dependencyRef) =>
        graph.getDependencyId(dependencyRef),
      ),
    ).toEqual(['cross-visible-to-folded', 'cross-folded-to-visible', 'cross-visible-to-visible']);
  });

  it('prepares folded endpoint geometry for routed cross-process dependencies', () => {
    const graph = createFoldedCrossProcessTraceGraph();
    const { layout, scene } = prepareFoldedDependencyScene(graph, {
      lineRoutingMode: 'curve',
    });
    const dependencyRef = Array.from(scene.crossProcessDependencyRefs).find(
      (ref) => graph.getDependencyId(ref) === 'cross-visible-to-folded',
    );
    expect(scene.binaryCrossProcessDependencyLineData).toBeUndefined();
    expect(dependencyRef).toBeDefined();

    const foldedSpanRef = graph.getDependencyEndSpan(dependencyRef!);
    const toolbar = scene.laneFoldToolbarRows.find(
      (row) => row.processRef === graph.getProcessRefBySpanRef(foldedSpanRef!),
    );
    const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
    expect(
      fillTraceLayoutCrossProcessDependencyGeometry({
        traceLayout: layout,
        dependencyRef: dependencyRef!,
        target: geometry,
      }),
    ).toBe(true);
    expect(geometry.x2).toBe(5);
    expect(geometry.y2).toBe(toolbar!.y);
  });
});

/** Creates overlapping same-thread spans and dependencies on both sides of the folding boundary. */
function createFoldedSameProcessTraceGraph(
  parentDependencies = false,
  includeBothFoldedDependency = true,
): TraceGraph {
  const spans = ['visible', 'folded-a', 'folded-b'].map((spanId, index) =>
    createBlockForProcess({
      spanId,
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 10 + index * 5,
      endTimeMs: 50 + index * 5,
    }),
  );
  const keywords = parentDependencies ? ['PARENT'] : [];
  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-a',
          rankNum: 0,
          threadId: 'thread-a',
          spans,
          sameProcessDependencies: [
            createSameProcessDependency(
              'visible-to-folded',
              spans[0]!.spanId,
              spans[1]!.spanId,
              keywords,
            ),
            createSameProcessDependency(
              'folded-to-visible',
              spans[1]!.spanId,
              spans[0]!.spanId,
              keywords,
            ),
            ...(includeBothFoldedDependency
              ? [
                  createSameProcessDependency(
                    'folded-to-folded',
                    spans[1]!.spanId,
                    spans[2]!.spanId,
                    keywords,
                  ),
                ]
              : []),
          ],
        }),
      ],
      [],
      { name: 'folded-same-process-dependencies' },
    ),
  );
}

/** Creates cross-process dependencies covering visible, folded, and both-folded endpoints. */
function createFoldedCrossProcessTraceGraph(): TraceGraph {
  const rankASpans = ['rank-a-visible', 'rank-a-folded', 'rank-a-extra-folded'].map(
    (spanId, index) =>
      createBlockForProcess({
        spanId,
        processId: 'rank-a',
        threadId: 'thread-a',
        startTimeMs: 10 + index * 5,
        endTimeMs: 50 + index * 5,
      }),
  );
  const rankBSpans = ['rank-b-visible', 'rank-b-folded', 'rank-b-extra-folded'].map(
    (spanId, index) =>
      createBlockForProcess({
        spanId,
        processId: 'rank-b',
        threadId: 'thread-b',
        startTimeMs: 10 + index * 5,
        endTimeMs: 50 + index * 5,
      }),
  );
  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-a',
          rankNum: 0,
          threadId: 'thread-a',
          spans: rankASpans,
        }),
        createProcess({
          processId: 'rank-b',
          rankNum: 1,
          threadId: 'thread-b',
          spans: rankBSpans,
        }),
      ],
      [
        createCrossProcessDependency(
          'cross-visible-to-folded',
          'cross-visible-to-folded:endpoint',
          rankASpans[0]!.spanId,
          rankBSpans[1]!.spanId,
          0,
          1,
          'cross',
        ),
        createCrossProcessDependency(
          'cross-folded-to-visible',
          'cross-folded-to-visible:endpoint',
          rankASpans[1]!.spanId,
          rankBSpans[0]!.spanId,
          0,
          1,
          'cross',
        ),
        createCrossProcessDependency(
          'cross-folded-to-folded',
          'cross-folded-to-folded:endpoint',
          rankASpans[1]!.spanId,
          rankBSpans[1]!.spanId,
          0,
          1,
          'cross',
        ),
        createCrossProcessDependency(
          'cross-visible-to-visible',
          'cross-visible-to-visible:endpoint',
          rankASpans[0]!.spanId,
          rankBSpans[0]!.spanId,
          0,
          1,
          'cross',
        ),
      ],
      { name: 'folded-cross-process-dependencies' },
    ),
  );
}

/** Builds one immutable foreground scene using the requested lane-fold settings. */
function prepareFoldedDependencyScene(
  graph: TraceGraph,
  settingsOverrides: Partial<TraceVisSettings> = {},
  explicitVisibleLaneIndices?: readonly number[],
): { readonly layout: TraceLayout; readonly scene: TracePreparedGraphScene } {
  const settings = { ...FOLDED_DEPENDENCY_SETTINGS, ...settingsOverrides };
  const threadRef = graph.getThreadRefsByProcessRef(graph.getProcessRefs()[0]!)[0];
  const layout =
    explicitVisibleLaneIndices && threadRef != null
      ? buildTraceLayouts({
          traceGraphs: [graph],
          settings,
          threadLaneLayoutOverrides: new Map([
            [
              graph,
              new Map([[threadRef, { visibleLaneIndices: [...explicitVisibleLaneIndices] }]]),
            ],
          ]),
        })[0]!
      : buildTraceLayout({ traceGraph: graph, settings });
  const scene = buildTracePreparedGraphScenes({
    sourceTraceGraphs: [graph],
    traceLayouts: [layout],
    settings,
    colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    showCollapsedActivitySummary: false,
    getTraceModelMatrixForGraph: () => undefined,
  })[0];
  if (!scene) {
    throw new Error('Expected one prepared folded dependency scene.');
  }
  return { layout, scene };
}

/** Resolves the original same-process dependency identity in prepared binary output order. */
function getSameProcessDependencyOutputIndex(
  graph: TraceGraph,
  scene: TracePreparedGraphScene,
  dependencyId: string,
): number {
  return Array.from(scene.rows[0]?.binaryDependencyLineData?.dependencies ?? []).findIndex(
    (dependencyRef) => graph.getDependencyId(dependencyRef) === (dependencyId as TraceDependencyId),
  );
}

/** Reads one prepared binary dependency endpoint without materializing graph or Arrow rows. */
function getDependencyPosition(
  lineData: NonNullable<
    | TracePreparedGraphScene['binaryCrossProcessDependencyLineData']
    | TracePreparedGraphScene['rows'][number]['binaryDependencyLineData']
  >,
  endpoint: 'source' | 'target',
  index: number,
): readonly [number, number, number] {
  const values =
    endpoint === 'source'
      ? lineData.data.attributes.getSourcePosition.value
      : lineData.data.attributes.getTargetPosition.value;
  return [values[index * 3]!, values[index * 3 + 1]!, values[index * 3 + 2]!];
}

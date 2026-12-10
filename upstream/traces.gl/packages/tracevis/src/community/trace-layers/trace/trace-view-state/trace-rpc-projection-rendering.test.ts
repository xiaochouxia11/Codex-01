import { describe, expect, it } from 'vitest';

import {
  getTraceLayoutSelectedCrossProcessDependencyGeometry,
  getTraceLayoutSelectedSameProcessDependencyGeometry,
} from '../../layers/layers/trace-layout-geometry';
import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import { buildTraceLayoutGeometryDerivationContext } from '../trace-layout/trace-derived-geometry';
import { buildTraceLayouts } from '../trace-layout/trace-geometry-layout';
import { PROCESS_TRACE_COLOR_SCHEME } from '../trace-style/trace-color-scheme';
import { buildTracePreparedGraphScenes } from './trace-prepared-scene';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type {
  TraceCrossProcessDependency,
  TraceSameProcessDependency,
  TraceSpan,
  TraceSpanId,
} from '../trace-graph/trace-types';
import type { TraceLayout } from '../trace-layout/trace-layout';
import type { TracePreparedGraphScene } from './trace-prepared-scene';

const RPC_PROJECTION_SETTINGS: TraceVisSettings = {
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
  renderRpcDependenciesVertically: true,
  maxVisibleLanesUnlimited: true,
};

describe('RPC dependency rendering across displayed trace projections', () => {
  it('clamps same- and cross-process arrows against the selected timing projection', () => {
    const parent = createRpcSpan('projected-parent', 'parent-rank', 10, 40);
    const localChild = createRpcSpan('projected-local-child', 'parent-rank', 20, 21);
    const remoteChild = createRpcSpan('projected-remote-child', 'child-rank', 20, 21);
    setAlternateTiming(parent, 100, 110);
    setAlternateTiming(localChild, 115, 116);
    setAlternateTiming(remoteChild, 115, 116);
    const graph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'parent-rank',
            rankNum: 0,
            threadId: 'parent-rank-thread',
            spans: [parent, localChild],
            sameProcessDependencies: [
              createRpcSameProcessDependency('projected-local', parent, localChild),
            ],
          }),
          createProcess({
            processId: 'child-rank',
            rankNum: 1,
            threadId: 'child-rank-thread',
            spans: [remoteChild],
          }),
        ],
        [createRpcCrossProcessDependency('projected-cross', parent, remoteChild)],
        { name: 'rpc-alternate-timing-projection' },
      ),
    );

    const { layout, scene, settings } = prepareRpcProjectionScene(graph, {}, 'p50');
    const context = buildTraceLayoutGeometryDerivationContext(layout, settings);
    const localLineData = scene.rows[0]?.binaryDependencyLineData;
    const crossLineData = scene.binaryCrossProcessDependencyLineData;
    const localDependencyRef = localLineData?.dependencies.at(0);
    const crossDependencyRef = crossLineData?.dependencies.at(0);

    expect(layout.layoutConfiguration?.timingKey).toBe('p50');
    expect(localDependencyRef).toBeDefined();
    expect(crossDependencyRef).toBeDefined();

    for (const [lineData, dependencyRef, getSelectedGeometry] of [
      [localLineData, localDependencyRef, getTraceLayoutSelectedSameProcessDependencyGeometry],
      [crossLineData, crossDependencyRef, getTraceLayoutSelectedCrossProcessDependencyGeometry],
    ] as const) {
      const sourceX = lineData!.data.attributes.getSourcePosition.value[0]!;
      const targetX = lineData!.data.attributes.getTargetPosition.value[0]!;
      const selectedGeometry = getSelectedGeometry({
        traceLayout: layout,
        dependencyRef: dependencyRef!,
        context,
      });

      expect(sourceX).toBe(110 - context.minTimeMs);
      expect(targetX).toBe(115 - context.minTimeMs);
      expect(selectedGeometry?.[0]).toBe(sourceX);
      expect(selectedGeometry?.[2]).toBe(targetX);
    }
  });

  it.each(['same-process', 'cross-process'] as const)(
    'clamps %s projected arrows against their visible ancestor, not the hidden parent',
    (dependencyKind) => {
      const graph = createProjectedAncestorRpcGraph(dependencyKind);
      const { layout, scene, settings } = prepareRpcProjectionScene(graph, {
        lineRoutingMode: 'curve',
      });
      const context = buildTraceLayoutGeometryDerivationContext(layout, settings);
      const dependencyRef =
        dependencyKind === 'same-process'
          ? scene.rows[0]?.binaryDependencyLineData?.dependencies.at(0)
          : Array.from(scene.crossProcessDependencyRefs)[0];

      expect(dependencyRef).toBeDefined();
      expect(graph.getDependencyStartSpan(dependencyRef!)).toBe(
        graph.getSpanRefById('visible-ancestor' as TraceSpanId),
      );
      expect(graph.getDependencyEndSpan(dependencyRef!)).toBe(
        graph.getSpanRefById('visible-child' as TraceSpanId),
      );
      expect(graph.getDependencyWaitMode(dependencyRef!)).toBe('child-start-to-child-start');

      const geometry =
        dependencyKind === 'same-process'
          ? getTraceLayoutSelectedSameProcessDependencyGeometry({
              traceLayout: layout,
              dependencyRef: dependencyRef!,
              context,
            })
          : getTraceLayoutSelectedCrossProcessDependencyGeometry({
              traceLayout: layout,
              dependencyRef: dependencyRef!,
              context,
            });

      expect(geometry?.[0]).toBe(20 - context.minTimeMs);
      expect(geometry?.[2]).toBe(30 - context.minTimeMs);
      if (dependencyKind === 'same-process') {
        expect(scene.rows[0]?.binaryDependencyLineData?.verticalRpcDependencyFlags?.[0]).toBe(0);
      } else {
        expect(scene.verticalCrossProcessDependencyFlags?.[0] ?? 0).toBe(0);
      }
    },
  );

  it.each(['straight', 'curve'] as const)(
    'keeps marked same- and cross-process arrows vertical when the child lane is folded (%s)',
    (lineRoutingMode) => {
      const graph = createFoldedRpcDependencyGraph();
      const { layout, scene, settings } = prepareRpcProjectionScene(graph, {
        lineRoutingMode,
        maxVisibleLanesPerThread: 2,
        maxVisibleLanesUnlimited: false,
      });
      const context = buildTraceLayoutGeometryDerivationContext(layout, settings);
      const localLineData = scene.rows[0]?.binaryDependencyLineData;
      const localDependencyRef = localLineData?.dependencies.at(0);
      const crossDependencyRef = Array.from(scene.crossProcessDependencyRefs)[0];

      expect(localDependencyRef).toBeDefined();
      expect(crossDependencyRef).toBeDefined();

      for (const [dependencyRef, getSelectedGeometry] of [
        [localDependencyRef, getTraceLayoutSelectedSameProcessDependencyGeometry],
        [crossDependencyRef, getTraceLayoutSelectedCrossProcessDependencyGeometry],
      ] as const) {
        const geometry = getSelectedGeometry({
          traceLayout: layout,
          dependencyRef: dependencyRef!,
          context,
        });
        const foldedSpanRef = graph.getDependencyEndSpan(dependencyRef!);
        const toolbar = scene.laneFoldToolbarRows.find(
          (row) => row.processRef === graph.getProcessRefBySpanRef(foldedSpanRef!),
        );

        expect(toolbar).toBeDefined();
        expect(geometry?.[0]).toBe(15 - context.minTimeMs);
        expect(geometry?.[2]).toBe(15 - context.minTimeMs);
        expect(geometry?.[3]).toBeCloseTo(toolbar!.y);
      }

      if (lineRoutingMode === 'curve') {
        expect(localLineData?.verticalRpcDependencyFlags?.[0]).toBe(1);
        expect(scene.verticalCrossProcessDependencyFlags?.[0]).toBe(1);
      } else {
        expect(
          scene.binaryCrossProcessDependencyLineData?.data.attributes.getSourcePosition.value[0],
        ).toBe(15 - context.minTimeMs);
      }
    },
  );
});

/** Builds an immutable foreground scene with optional timing-key and viewer-setting overrides. */
function prepareRpcProjectionScene(
  graph: TraceGraph,
  overrides: Partial<TraceVisSettings> = {},
  timingKey?: string,
): {
  /** Layout retaining canonical lanes and the active displayed timing projection. */
  readonly layout: TraceLayout;
  /** Engine-prepared scene containing immutable binary dependency geometry. */
  readonly scene: TracePreparedGraphScene;
  /** Active settings used by selected-overlay geometry derivation. */
  readonly settings: TraceVisSettings;
} {
  const settings = { ...RPC_PROJECTION_SETTINGS, ...overrides };
  const layout = buildTraceLayouts({
    traceGraphs: [graph],
    settings,
    ...(timingKey ? { timingKey } : {}),
  })[0];
  if (!layout) {
    throw new Error('Expected one RPC dependency trace layout.');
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
    throw new Error('Expected one RPC dependency prepared graph scene.');
  }
  return { layout, scene, settings };
}

/** Creates one finished RPC span owned by its process-specific fixture thread. */
function createRpcSpan(
  spanId: string,
  processId: string,
  startTimeMs: number,
  endTimeMs: number,
): TraceSpan {
  return createBlockForProcess({
    spanId,
    processId,
    threadId: `${processId}-thread`,
    startTimeMs,
    endTimeMs,
  });
}

/** Adds an alternate displayed timing projection without changing the span's primary timing. */
function setAlternateTiming(span: TraceSpan, startTimeMs: number, endTimeMs: number): void {
  span.timings.p50 = {
    status: 'finished',
    startTimeMs,
    endTimeMs,
    durationMs: endTimeMs - startTimeMs,
    durationMsAsString: `${endTimeMs - startTimeMs}ms`,
  };
}

/** Creates one explicitly marked parent dependency within a single process. */
function createRpcSameProcessDependency(
  dependencyId: string,
  parent: TraceSpan,
  child: TraceSpan,
): TraceSameProcessDependency {
  const dependency = createSameProcessDependency(dependencyId, parent.spanId, child.spanId, [
    'PARENT',
  ]);
  dependency.waitMode = 'child-start-to-child-start';
  return dependency;
}

/** Creates one explicitly marked parent dependency crossing from rank zero into rank one. */
function createRpcCrossProcessDependency(
  dependencyId: string,
  parent: TraceSpan,
  child: TraceSpan,
): TraceCrossProcessDependency {
  const dependency = createCrossProcessDependency(
    dependencyId,
    `${dependencyId}-endpoint`,
    parent.spanId,
    child.spanId,
    0,
    1,
    'parent',
    ['PARENT'],
  );
  dependency.waitMode = 'child-start-to-child-start';
  return dependency;
}

/** Builds a filtered parent chain where only the narrow visible ancestor can anchor the arrow. */
function createProjectedAncestorRpcGraph(
  dependencyKind: 'same-process' | 'cross-process',
): TraceGraph {
  const rootProcessId = dependencyKind === 'same-process' ? 'child-rank' : 'root-rank';
  const visibleRoot = createRpcSpan('visible-ancestor', rootProcessId, 10, 20);
  const hiddenParent = createRpcSpan('hidden-parent', 'child-rank', 12, 40);
  const visibleChild = createRpcSpan('visible-child', 'child-rank', 30, 31);
  const childDependencies = [
    createRpcSameProcessDependency('hidden-parent-to-child', hiddenParent, visibleChild),
  ];
  if (dependencyKind === 'same-process') {
    childDependencies.unshift(
      createRpcSameProcessDependency('visible-root-to-hidden-parent', visibleRoot, hiddenParent),
    );
  }
  const childProcess = createProcess({
    processId: 'child-rank',
    rankNum: dependencyKind === 'same-process' ? 0 : 1,
    threadId: 'child-rank-thread',
    spans:
      dependencyKind === 'same-process'
        ? [visibleRoot, hiddenParent, visibleChild]
        : [hiddenParent, visibleChild],
    sameProcessDependencies: childDependencies,
  });
  const rootProcess =
    dependencyKind === 'cross-process'
      ? createProcess({
          processId: 'root-rank',
          rankNum: 0,
          threadId: 'root-rank-thread',
          spans: [visibleRoot],
        })
      : undefined;
  return createRuntimeTraceGraph(
    buildJSONTrace(
      rootProcess ? [rootProcess, childProcess] : [childProcess],
      dependencyKind === 'cross-process'
        ? [
            createRpcCrossProcessDependency(
              'visible-root-to-hidden-parent',
              visibleRoot,
              hiddenParent,
            ),
          ]
        : [],
      { name: `rpc-projected-visible-ancestor-${dependencyKind}` },
    ),
    { spanFilters: ['hidden-parent'] },
  );
}

/** Builds equivalent local and remote RPC arrows whose overlapping child lanes are folded. */
function createFoldedRpcDependencyGraph(): TraceGraph {
  const parent = createRpcSpan('visible-parent', 'parent-rank', 10, 40);
  const localChild = createRpcSpan('folded-local-child', 'parent-rank', 15, 30);
  const localSibling = createRpcSpan('folded-local-sibling', 'parent-rank', 16, 29);
  const remoteVisible = createRpcSpan('visible-remote-span', 'child-rank', 10, 40);
  const remoteChild = createRpcSpan('folded-remote-child', 'child-rank', 15, 30);
  const remoteSibling = createRpcSpan('folded-remote-sibling', 'child-rank', 16, 29);
  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'parent-rank',
          rankNum: 0,
          threadId: 'parent-rank-thread',
          spans: [parent, localChild, localSibling],
          sameProcessDependencies: [
            createRpcSameProcessDependency('parent-to-folded-local-child', parent, localChild),
          ],
        }),
        createProcess({
          processId: 'child-rank',
          rankNum: 1,
          threadId: 'child-rank-thread',
          spans: [remoteVisible, remoteChild, remoteSibling],
        }),
      ],
      [createRpcCrossProcessDependency('parent-to-folded-remote-child', parent, remoteChild)],
      { name: 'rpc-folded-lane-dependencies' },
    ),
  );
}

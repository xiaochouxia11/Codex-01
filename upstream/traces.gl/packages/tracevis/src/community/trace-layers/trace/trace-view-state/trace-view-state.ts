import { getHeapUsageProbeFields, log as traceLog } from '../log';
import { cloneTraceGraphCollapseState } from '../trace-layout/trace-collapse-state';
import {
  buildTraceLayoutForSpanRefs,
  buildTraceLayoutsWithExpansionState,
  buildTraceLayoutsWithMinimap,
  rebuildTraceLayoutsForCollapse,
} from '../trace-layout/trace-geometry-layout';
import { estimateTraceLayoutSize } from '../trace-layout/trace-layout-size';
import { buildTraceGraphTrackState } from '../trace-track-model';
import { buildTraceThreadNameOptions } from '../utils/thread-name-options';
import {
  buildDerivedTraceData,
  buildTracePreparedGraphScenes,
  buildTracePreparedOverviewGraphScenes,
  estimateTracePreparedRenderDataSize,
} from './trace-prepared-scene';
import { buildTracePreparedPathData } from './trace-prepared-scene-paths';
import { estimateDerivedTraceDataSize } from './trace-prepared-scene-size';
import { getVisibleDependencyEndpointSpanRefs } from './trace-view-selection';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type {
  CrossProcessDependencyRef,
  ProcessRef,
  SameProcessDependencyRef,
} from '../trace-graph/trace-id-encoder';
import type {
  TraceProcessActivityAggregation,
  TraceVisSettings,
} from '../trace-graph/trace-settings';
import type { SpanRef, TracePath } from '../trace-graph/trace-types';
import type {
  ThreadLaneLayoutOverrides,
  TraceLayoutExpansionState,
} from '../trace-layout/trace-geometry-layout';
import type { TraceLayout, TraceLayoutCollapseState } from '../trace-layout/trace-layout';
import type { TraceColorScheme } from '../trace-style/trace-color-scheme';
import type { TracePreparedTrackState } from '../trace-track-model';
import type { TraceThreadNameOption } from '../utils/thread-name-options';
import type {
  DerivedTraceData,
  TracePreparedGraphScene,
  TracePreparedPathData,
  TraceSceneMode,
} from './trace-prepared-scene';
import type { Matrix4 } from '@math.gl/core';

/** Inputs used to build one TraceViewState snapshot. */
export type BuildTraceViewStateParams = {
  /**
   * Exact base layouts already owned by the caller for the supplied graph and layout inputs.
   * When omitted, TraceViewState builds a fresh base layout set.
   */
  readonly baseLayouts?: readonly TraceLayout[];
  /**
   * Exact current-owner expanded roots used to reproject a new process collapse state.
   *
   * When supplied without base layouts, TraceViewState rebuilds from these roots instead of
   * rerunning expanded lane assignment.
   */
  readonly baseLayoutExpansionState?: TraceLayoutExpansionState;
  /**
   * Exact previous render owners that are usually independent of process collapse state.
   *
   * Callers must supply this only when graph, paths, settings, overview enablement, and color
   * inputs are unchanged. Curved vertically routed dependency paths are rebuilt against the
   * active layout because their prepared endpoint geometry does depend on process collapse.
   */
  readonly collapseInvariantRenderSnapshot?: Pick<
    TraceRenderSnapshot,
    'overviewScenes' | 'pathData'
  >;
  /** Previous foreground scenes whose unaffected row text and binary owners remain reusable. */
  readonly previousForegroundScenes?: readonly TracePreparedGraphScene[];
  /** Processes with changed visibility, aligned with the foreground graph order. */
  readonly changedProcessRefsByGraph?: readonly ReadonlySet<ProcessRef>[];
  /** Filtered trace graphs currently displayed by the trace view. */
  readonly traceGraphs: readonly TraceGraph[];
  /** Source trace graphs represented by the view before comparison/layout slicing. */
  readonly sourceTraceGraphs: readonly TraceGraph[];
  /** Primary filtered trace graph used for path highlighting. */
  readonly primaryTraceGraph: TraceGraph;
  /** Trace paths that should be highlighted in render inputs. */
  readonly paths: readonly TracePath[];
  /** Full visualization settings used by layout and render-data builders. */
  readonly settings: TraceVisSettings;
  /** Active trace color scheme used by render-data builders. */
  readonly colorScheme: TraceColorScheme;
  /** Ref-native collapse state aligned to traceGraphs. */
  readonly collapseState: TraceLayoutCollapseState;
  /** Optional source-id or graph-owned canonical thread-ref lane visibility overrides. */
  readonly threadLaneLayoutOverrides?: ThreadLaneLayoutOverrides;
  /** Vertical inset applied to the first visible process row. */
  readonly layoutTopPadding?: number;
  /** Optional timing key recorded for prepared binary geometry derivation. */
  readonly layoutTimingKey?: string | null;
  /** Canonical minimum time paired with timing-key prepared geometry derivation. */
  readonly minTimeMs?: number;
  /** Whether minimap layouts should be attached to base layouts. */
  readonly buildMinimapLayouts: boolean;
  /** Span refs that should produce a compact focused layout. */
  readonly focusedSelectionSpanRefs: readonly SpanRef[];
  /** Whether collapsed process activity summaries should be projected for foreground rows. */
  readonly showCollapsedActivitySummary: boolean;
  /** Collapsed process activity aggregation algorithm. */
  readonly collapsedActivityAggregation?: TraceProcessActivityAggregation;
  /** Whether overview/minimap render inputs should be generated. */
  readonly isOverviewEnabled: boolean;
  /** Optional fixed trace-space Y position for graph-global event markers. */
  readonly globalEventYPosition?: number;
  /** Returns the model matrix for a graph index in comparison mode. */
  readonly getTraceModelMatrixForGraph: (graphIndex: number) => Matrix4 | undefined;
};

/** Phase timings captured while building one TraceViewState. */
export type TraceViewStateBuildPhaseTimings = {
  /** Total elapsed TraceViewState build time. */
  readonly totalDurationMs: number;
  /** Time spent building or accepting caller-owned base layouts. */
  readonly baseLayoutDurationMs: number;
  /** Time spent building focused-selection layouts. */
  readonly focusedLayoutDurationMs: number;
  /** Time spent building foreground, overview, path, and marker render inputs. */
  readonly preparedRenderDataDurationMs: number;
};

/** On-demand retained-size estimate for one prepared TraceViewState. */
export type TraceViewStateRetainedSizeEstimate = {
  /** Estimated retained byte size of current TraceViewState-owned render data. */
  readonly traceViewStateSizeBytes: number;
  /** Estimated retained byte size of current TraceLayout outputs. */
  readonly traceLayoutSizeBytes: number;
  /** Estimated retained byte size of current prepared deck input outputs. */
  readonly traceDeckInputsSizeBytes: number;
};

/** Inputs used to derive the render-facing trace view state build inputs. */
export type BuildTraceViewRenderInputsParams = {
  /** Primary filtered graph used to resolve dependency endpoints for focused selection. */
  readonly traceGraph: TraceGraph;
  /** Exact selected span refs controlled by the current view. */
  readonly selectedSpanRefs: readonly SpanRef[];
  /** Extra selected span refs visible only in focused or extended selection. */
  readonly extendedSelectionSpanRefs: readonly SpanRef[];
  /** Selected same-process dependency refs whose endpoints should remain visible. */
  readonly selectedSameProcessDependencyRefs?: ReadonlySet<SameProcessDependencyRef>;
  /** Selected cross-process dependency refs whose endpoints should remain visible. */
  readonly selectedCrossProcessDependencyRefs?: ReadonlySet<CrossProcessDependencyRef>;
  /** Whether the latest selection gesture requested focused extended-selection behavior. */
  readonly isExtendedSelection: boolean;
};

/** Derived inputs consumed by TraceViewState construction. */
export type TraceViewRenderInputs = {
  /** Span refs that should produce a compact focused layout. */
  readonly focusedSelectionSpanRefs: readonly SpanRef[];
};

/**
 * Immutable render-facing output owned by one TraceViewState build.
 *
 * Every collection is aligned to the active layout order so renderers can consume one graph
 * index without rebuilding graph-wide event, instant, or counter projections.
 */
export type TraceRenderSnapshot = {
  /** Foreground graph render snapshots aligned to active layouts. */
  readonly foregroundScenes: readonly TracePreparedGraphScene[];
  /** Overview/minimap graph render snapshots aligned to active layouts. */
  readonly overviewScenes: readonly TracePreparedGraphScene[];
  /** Critical-path render sources derived from the primary graph. */
  readonly pathData: TracePreparedPathData;
  /** Event, instant, and counter render data aligned to active layouts. */
  readonly derivedDataByGraph: readonly DerivedTraceData[];
};

/** Pure JS trace view state shared by React and non-React renderers. */
export type TraceViewState = {
  /** Full trace layouts built here or supplied by the exact current mounted owner. */
  readonly baseLayouts: readonly TraceLayout[];
  /** Exact expanded roots retained by the current base layout owner for process collapse reuse. */
  readonly baseLayoutExpansionState?: TraceLayoutExpansionState;
  /** Layouts currently consumed by renderers. */
  readonly activeLayouts: readonly TraceLayout[];
  /** Span refs used to produce active focused layouts. */
  readonly focusedSelectionSpanRefs: readonly SpanRef[];
  /** Metadata-only track rows and arrangement state aligned to each active trace graph. */
  readonly preparedTrackStates: readonly TracePreparedTrackState[];
  /** Sorted primary-trace thread names prepared for host filtering controls. */
  readonly threadNameOptions: readonly TraceThreadNameOption[];
  /** Exact render-facing output aligned to active layouts. */
  readonly renderSnapshot: TraceRenderSnapshot;
  /** Last build's phase timings, used only for performance attribution. */
  readonly buildPhaseTimings: TraceViewStateBuildPhaseTimings;
};

/** Builds focused-selection span refs for TraceViewState. */
export function buildTraceViewRenderInputs(
  params: BuildTraceViewRenderInputsParams,
): TraceViewRenderInputs {
  const focusedSelectionSpanRefs = buildFocusedSelectionSpanRefs(params);

  return {
    focusedSelectionSpanRefs,
  };
}

/**
 * Returns whether two settings bundles produce the same base-layout inputs.
 *
 * This deliberately compares direct fields instead of constructing a serialized reuse key.
 */
export function areTraceViewLayoutSettingsEqual(
  left: TraceVisSettings,
  right: TraceVisSettings,
): boolean {
  return (
    left.threadDisplayMode === right.threadDisplayMode &&
    areScalarArraysEqual(left.selectedThreadNames ?? [], right.selectedThreadNames ?? []) &&
    left.sortThreads === right.sortThreads &&
    left.maxVisibleLanesPerThread === right.maxVisibleLanesPerThread &&
    left.maxVisibleLanesUnlimited === right.maxVisibleLanesUnlimited &&
    left.overflowLabelSuffix === right.overflowLabelSuffix &&
    left.showCrossProcessDependencies === right.showCrossProcessDependencies &&
    left.sameProcessDependencyMode === right.sameProcessDependencyMode &&
    left.layoutDensity === right.layoutDensity &&
    left.laneOrderingPolicy === right.laneOrderingPolicy &&
    left.parentDirection === right.parentDirection &&
    left.processLayoutMode === right.processLayoutMode &&
    left.trackAggregationMode === right.trackAggregationMode &&
    left.spanFilter === right.spanFilter &&
    left.showEmptyProcesses === right.showEmptyProcesses &&
    left.showGlobalEvents === right.showGlobalEvents
  );
}

/** Builds immutable TraceViewState from fresh or explicitly caller-owned base layouts. */
export function buildTraceViewState(params: BuildTraceViewStateParams): TraceViewState {
  const buildStartTime = performance.now();
  const usesOwnedBaseLayouts = params.baseLayouts != null;
  const usesOwnedBaseLayoutExpansionState =
    params.baseLayouts == null && params.baseLayoutExpansionState != null;
  const usesCollapseInvariantRenderSnapshot = params.collapseInvariantRenderSnapshot != null;
  traceLog.probe(1, 'buildTraceViewState start', {
    graphCount: params.traceGraphs.length,
    usesOwnedBaseLayouts,
    usesOwnedBaseLayoutExpansionState,
    usesCollapseInvariantRenderSnapshot,
    focusedSelectionSpanCount: params.focusedSelectionSpanRefs.length,
    buildMinimapLayouts: params.buildMinimapLayouts,
    traceGraphSpanCount: params.traceGraphs.reduce((sum, graph) => sum + graph.stats.spanCount, 0),
    traceGraphSameProcessDependencyCount: params.traceGraphs.reduce(
      (sum, graph) => sum + graph.stats.sameProcessDependencyCount,
      0,
    ),
    traceGraphCrossProcessDependencyCount: params.traceGraphs.reduce(
      (sum, graph) => sum + graph.stats.crossProcessDependencyCount,
      0,
    ),
    ...getHeapUsageProbeFields(),
  })();
  const baseLayoutStartTime = performance.now();
  const baseLayoutBuildResult =
    params.baseLayouts != null
      ? undefined
      : params.baseLayoutExpansionState != null
        ? {
            layouts: rebuildTraceLayoutsForCollapse({
              expansionState: params.baseLayoutExpansionState,
              settings: params.settings,
              collapseState: params.collapseState,
              timingKey: params.layoutTimingKey,
            }),
            expansionState: params.baseLayoutExpansionState,
          }
        : buildTraceLayoutsWithExpansionState({
            traceGraphs: params.traceGraphs,
            topPadding: params.layoutTopPadding,
            settings: params.settings,
            collapseState: params.collapseState,
            threadLaneLayoutOverrides: params.threadLaneLayoutOverrides,
            timingKey: params.layoutTimingKey,
            minTimeMs: params.minTimeMs,
            buildMinimapLayouts: params.buildMinimapLayouts,
          });
  const baseLayouts = params.baseLayouts ?? baseLayoutBuildResult?.layouts ?? [];
  const baseLayoutExpansionState =
    params.baseLayoutExpansionState ?? baseLayoutBuildResult?.expansionState;
  const baseLayoutDurationMs = performance.now() - baseLayoutStartTime;
  const focusedLayoutStartTime = performance.now();
  const activeLayouts =
    params.focusedSelectionSpanRefs.length > 0
      ? baseLayouts.map((layout, graphIndex) =>
          buildTraceLayoutForSpanRefs({
            traceGraph: layout.traceGraph,
            traceLayout: layout,
            spanRefs: params.focusedSelectionSpanRefs,
            settings: {
              sameProcessDependencyMode: params.settings.sameProcessDependencyMode,
              layoutDensity: params.settings.layoutDensity,
              sortThreads: params.settings.sortThreads,
              maxVisibleLanesPerThread: params.settings.maxVisibleLanesPerThread,
              maxVisibleLanesUnlimited: params.settings.maxVisibleLanesUnlimited,
              trackAggregationMode: params.settings.trackAggregationMode,
              showEmptyProcesses: params.settings.showEmptyProcesses,
            },
            collapseState: {
              graphs: [cloneTraceGraphCollapseState(params.collapseState.graphs[graphIndex])],
            },
            timingKey: params.layoutTimingKey,
            minTimeMs: params.minTimeMs,
          }),
        )
      : baseLayouts;
  const focusedLayoutDurationMs = performance.now() - focusedLayoutStartTime;
  const preparedRenderDataStartTime = performance.now();
  const sceneMode: TraceSceneMode =
    params.focusedSelectionSpanRefs.length > 0 ? 'focused' : 'standard';
  const foregroundScenes = buildTracePreparedGraphScenes({
    sourceTraceGraphs: params.sourceTraceGraphs,
    traceLayouts: activeLayouts,
    settings: params.settings,
    colorScheme: params.colorScheme,
    showCollapsedActivitySummary: params.showCollapsedActivitySummary,
    collapsedActivityAggregation: params.collapsedActivityAggregation,
    getTraceModelMatrixForGraph: params.getTraceModelMatrixForGraph,
    sceneMode,
    previousScenes: params.previousForegroundScenes,
    changedProcessRefsByGraph: params.changedProcessRefsByGraph,
  });
  const overviewLayouts =
    params.collapsedActivityAggregation === 'icicle'
      ? buildTraceOverviewLayouts({
          baseLayouts,
          baseLayoutExpansionState,
        })
      : activeLayouts;
  const overviewScenes =
    params.collapseInvariantRenderSnapshot?.overviewScenes ??
    buildTracePreparedOverviewGraphScenes({
      isOverviewEnabled: params.isOverviewEnabled,
      sourceTraceGraphs: params.sourceTraceGraphs,
      traceLayouts: overviewLayouts,
      settings: params.settings,
      colorScheme: params.colorScheme,
      collapsedActivityAggregation: params.collapsedActivityAggregation,
      getTraceModelMatrixForGraph: params.getTraceModelMatrixForGraph,
    });
  const previousPathData = params.collapseInvariantRenderSnapshot?.pathData;
  const hasLayoutDependentPathData =
    previousPathData != null &&
    previousPathData.pathDependencySources.length > 0 &&
    params.settings.renderRpcDependenciesVertically === true &&
    params.settings.lineRoutingMode === 'curve';
  const pathData =
    (!hasLayoutDependentPathData ? previousPathData : undefined) ??
    buildTracePreparedPathData({
      primaryTraceGraph: params.primaryTraceGraph,
      paths: params.paths,
      settings: params.settings,
      traceLayout: activeLayouts[0],
    });
  const derivedDataByGraph = activeLayouts.map((traceLayout) =>
    buildDerivedTraceData({
      traceGraph: traceLayout.traceGraph,
      traceLayout,
      colorScheme: params.colorScheme,
      buildGlobalEvents: params.settings.showGlobalEvents,
      buildInstants: params.settings.showInstants,
      buildCounters: params.settings.showCounters,
      globalEventYPosition: params.globalEventYPosition,
    }),
  );
  const renderSnapshot: TraceRenderSnapshot = {
    foregroundScenes,
    overviewScenes,
    pathData,
    derivedDataByGraph,
  };
  const preparedTrackStates = params.traceGraphs.map((traceGraph, graphIndex) =>
    buildTraceGraphTrackState({
      traceGraph,
      collapsedProcessRefs: params.collapseState.graphs[graphIndex]?.collapsedProcessRefs,
    }),
  );
  const threadNameOptions = buildTraceThreadNameOptions(
    params.primaryTraceGraph.getThreadRefs().flatMap((threadRef) => {
      const thread = params.primaryTraceGraph.getThreadSourceByRef(threadRef);
      return thread ? [thread] : [];
    }),
  );
  const preparedRenderDataDurationMs = performance.now() - preparedRenderDataStartTime;
  const totalDurationMs = performance.now() - buildStartTime;
  const buildPhaseTimings: TraceViewStateBuildPhaseTimings = {
    totalDurationMs: roundTraceViewStateBuildDuration(totalDurationMs),
    baseLayoutDurationMs: roundTraceViewStateBuildDuration(baseLayoutDurationMs),
    focusedLayoutDurationMs: roundTraceViewStateBuildDuration(focusedLayoutDurationMs),
    preparedRenderDataDurationMs: roundTraceViewStateBuildDuration(preparedRenderDataDurationMs),
  };
  const slowestBuildPhase = getSlowestTraceViewStateBuildPhase(buildPhaseTimings);
  const nextState: TraceViewState = {
    baseLayouts,
    baseLayoutExpansionState,
    activeLayouts,
    focusedSelectionSpanRefs: params.focusedSelectionSpanRefs,
    preparedTrackStates,
    threadNameOptions,
    renderSnapshot,
    buildPhaseTimings,
  };
  if (totalDurationMs >= TRACE_VIEW_STATE_SLOW_BUILD_PROBE_THRESHOLD_MS) {
    traceLog.probe(
      0,
      `buildTraceViewState slow build: ${slowestBuildPhase.phaseName} ${slowestBuildPhase.durationMs}ms`,
      {
        graphCount: params.traceGraphs.length,
        usesOwnedBaseLayouts,
        buildPhaseTimings,
        slowestBuildPhaseName: slowestBuildPhase.phaseName,
        slowestBuildPhaseDurationMs: slowestBuildPhase.durationMs,
        ...getHeapUsageProbeFields(),
      },
    )();
  }
  traceLog.probe(0, 'buildTraceViewState done', {
    graphCount: params.traceGraphs.length,
    usesOwnedBaseLayouts,
    usesOwnedBaseLayoutExpansionState,
    usesCollapseInvariantRenderSnapshot,
    baseLayoutCount: baseLayouts.length,
    activeLayoutCount: activeLayouts.length,
    focusedSelectionSpanCount: params.focusedSelectionSpanRefs.length,
    baseLayoutDurationMs: buildPhaseTimings.baseLayoutDurationMs,
    focusedLayoutDurationMs: buildPhaseTimings.focusedLayoutDurationMs,
    preparedRenderDataDurationMs: buildPhaseTimings.preparedRenderDataDurationMs,
    slowestBuildPhaseName: slowestBuildPhase.phaseName,
    slowestBuildPhaseDurationMs: slowestBuildPhase.durationMs,
    durationMs: buildPhaseTimings.totalDurationMs,
    ...getHeapUsageProbeFields(),
  })();
  return nextState;
}

/** Updates minimap visibility without rebuilding foreground layouts or prepared trace data. */
export function updateTraceViewStateOverview(params: {
  /** Current immutable trace state whose foreground data remains valid. */
  readonly traceViewState: TraceViewState;
  /** Source graphs aligned with the current foreground layout order. */
  readonly sourceTraceGraphs: readonly TraceGraph[];
  /** Current visualization settings used only for minimap preparation. */
  readonly settings: TraceVisSettings;
  /** Current color scheme used to prepare collapsed minimap activity. */
  readonly colorScheme: TraceColorScheme;
  /** Optional aggregation algorithm for collapsed minimap activity. */
  readonly collapsedActivityAggregation?: TraceProcessActivityAggregation;
  /** Whether the minimap view should currently be visible. */
  readonly isOverviewEnabled: boolean;
  /** Whether the user's settings require prepared minimap layout artifacts. */
  readonly shouldPrepareOverviewData: boolean;
  /** Overview scenes already owned by the current trace snapshot. */
  readonly preparedOverviewScenes?: readonly TracePreparedGraphScene[];
  /** Optional timing projection already used by the foreground layouts. */
  readonly layoutTimingKey?: string | null;
  /** Returns the comparison transform for each displayed graph. */
  readonly getTraceModelMatrixForGraph: (graphIndex: number) => Matrix4 | undefined;
}): {
  /** Updated trace state preserving all foreground render-data owners. */
  readonly traceViewState: TraceViewState;
  /** Prepared minimap scenes owned only by the current trace snapshot. */
  readonly preparedOverviewScenes?: readonly TracePreparedGraphScene[];
} {
  const previousState = params.traceViewState;
  let baseLayouts = previousState.baseLayouts;
  let activeLayouts = previousState.activeLayouts;
  let baseLayoutExpansionState = previousState.baseLayoutExpansionState;

  if (params.shouldPrepareOverviewData && baseLayoutExpansionState) {
    const layoutsWithMinimap = buildTraceLayoutsWithMinimap({
      layouts: baseLayouts,
      expansionState: baseLayoutExpansionState,
      settings: params.settings,
      timingKey: params.layoutTimingKey,
    });
    baseLayouts = layoutsWithMinimap.layouts;
    baseLayoutExpansionState = layoutsWithMinimap.expansionState;
    activeLayouts =
      previousState.activeLayouts === previousState.baseLayouts
        ? baseLayouts
        : buildTraceLayoutsWithMinimap({
            layouts: previousState.activeLayouts,
            expansionState: baseLayoutExpansionState,
            settings: params.settings,
            timingKey: params.layoutTimingKey,
          }).layouts;
  }

  let preparedOverviewScenes =
    params.preparedOverviewScenes ??
    (previousState.renderSnapshot.overviewScenes.length > 0
      ? previousState.renderSnapshot.overviewScenes
      : undefined);
  if (params.isOverviewEnabled && !preparedOverviewScenes) {
    const overviewLayouts =
      params.collapsedActivityAggregation === 'icicle'
        ? buildTraceOverviewLayouts({ baseLayouts, baseLayoutExpansionState })
        : activeLayouts;
    preparedOverviewScenes = buildTracePreparedOverviewGraphScenes({
      isOverviewEnabled: true,
      sourceTraceGraphs: params.sourceTraceGraphs,
      traceLayouts: overviewLayouts,
      settings: params.settings,
      colorScheme: params.colorScheme,
      collapsedActivityAggregation: params.collapsedActivityAggregation,
      getTraceModelMatrixForGraph: params.getTraceModelMatrixForGraph,
    });
  }

  return {
    traceViewState: {
      ...previousState,
      baseLayouts,
      baseLayoutExpansionState,
      activeLayouts,
      renderSnapshot: {
        ...previousState.renderSnapshot,
        overviewScenes: params.isOverviewEnabled
          ? (preparedOverviewScenes ?? EMPTY_TRACE_VIEW_OVERVIEW_SCENES)
          : EMPTY_TRACE_VIEW_OVERVIEW_SCENES,
      },
    },
    preparedOverviewScenes,
  };
}

/** Estimates retained render-state bytes only when diagnostics explicitly request them. */
export function estimateTraceViewStateRetainedSize(
  traceViewState: TraceViewState,
): TraceViewStateRetainedSizeEstimate {
  const retainedExpansionLayouts =
    traceViewState.baseLayoutExpansionState?.graphs.map(({ expandedLayout }) => expandedLayout) ??
    [];
  const traceLayoutSizeBytes = estimateTraceLayoutSize([
    ...traceViewState.activeLayouts,
    ...retainedExpansionLayouts,
  ]).totalBytes;
  const traceDeckInputsSizeBytes = estimateTracePreparedRenderDataSize(
    traceViewState.renderSnapshot.foregroundScenes,
    traceViewState.renderSnapshot.overviewScenes,
    traceViewState.renderSnapshot.pathData,
  );
  const traceMarkerInputsSizeBytes = estimateDerivedTraceDataSize(
    traceViewState.renderSnapshot.derivedDataByGraph,
  );
  return {
    traceViewStateSizeBytes:
      traceLayoutSizeBytes + traceDeckInputsSizeBytes + traceMarkerInputsSizeBytes,
    traceLayoutSizeBytes,
    traceDeckInputsSizeBytes: traceDeckInputsSizeBytes + traceMarkerInputsSizeBytes,
  };
}

const EMPTY_TRACE_VIEW_SPAN_REFS: readonly SpanRef[] = [];
const EMPTY_TRACE_VIEW_OVERVIEW_SCENES: readonly TracePreparedGraphScene[] = [];
const TRACE_VIEW_STATE_SLOW_BUILD_PROBE_THRESHOLD_MS = 250;

/** Builds minimap owners with collapse-invariant expanded geometry for overview preparation. */
function buildTraceOverviewLayouts(params: {
  /** Base layouts carrying the stable all-collapsed minimap owners. */
  readonly baseLayouts: readonly TraceLayout[];
  /** Exact expanded roots whose geometry should drive icicle activity bands. */
  readonly baseLayoutExpansionState?: TraceLayoutExpansionState;
}): readonly TraceLayout[] {
  const expansionGraphs = params.baseLayoutExpansionState?.graphs;
  if (expansionGraphs == null || expansionGraphs.length !== params.baseLayouts.length) {
    return params.baseLayouts;
  }
  return expansionGraphs.map(({ expandedLayout }, graphIndex) => {
    const minimapLayout = params.baseLayouts[graphIndex]?.minimapLayout;
    return minimapLayout ? { ...expandedLayout, minimapLayout } : expandedLayout;
  });
}

/** Returns whether two scalar arrays contain the same values in source order. */
function areScalarArraysEqual<T extends string | number>(
  left: readonly T[],
  right: readonly T[],
): boolean {
  if (left === right) {
    return true;
  }
  return (
    left.length === right.length && left.every((value, valueIndex) => value === right[valueIndex])
  );
}

/**
 * Resolves the span refs that should keep focused-selection layouts compact and connected.
 */
function buildFocusedSelectionSpanRefs(
  params: Pick<
    BuildTraceViewRenderInputsParams,
    | 'traceGraph'
    | 'selectedSpanRefs'
    | 'extendedSelectionSpanRefs'
    | 'selectedSameProcessDependencyRefs'
    | 'selectedCrossProcessDependencyRefs'
    | 'isExtendedSelection'
  >,
): readonly SpanRef[] {
  if (params.selectedSpanRefs.length === 0) {
    return EMPTY_TRACE_VIEW_SPAN_REFS;
  }
  if (!params.isExtendedSelection && params.extendedSelectionSpanRefs.length === 0) {
    return EMPTY_TRACE_VIEW_SPAN_REFS;
  }

  const dependencyEndpointSpanRefs = getVisibleDependencyEndpointSpanRefs(params.traceGraph, {
    sameProcessDependencyRefs: params.selectedSameProcessDependencyRefs
      ? [...params.selectedSameProcessDependencyRefs]
      : undefined,
    crossProcessDependencyRefs: params.selectedCrossProcessDependencyRefs
      ? [...params.selectedCrossProcessDependencyRefs]
      : undefined,
  });
  return [
    ...new Set([
      ...params.selectedSpanRefs,
      ...params.extendedSelectionSpanRefs,
      ...dependencyEndpointSpanRefs,
    ]),
  ];
}

/**
 * Rounds TraceViewState timing fields so logs and state metadata remain compact.
 */
function roundTraceViewStateBuildDuration(durationMs: number): number {
  return Number(durationMs.toFixed(1));
}

/**
 * Returns the slowest attributed TraceViewState phase from one build.
 */
function getSlowestTraceViewStateBuildPhase(phaseTimings: TraceViewStateBuildPhaseTimings): {
  phaseName: keyof Omit<TraceViewStateBuildPhaseTimings, 'totalDurationMs'>;
  durationMs: number;
} {
  let phaseName: keyof Omit<TraceViewStateBuildPhaseTimings, 'totalDurationMs'> =
    'baseLayoutDurationMs';
  let durationMs = phaseTimings.baseLayoutDurationMs;
  for (const [candidatePhaseName, candidateDurationMs] of [
    ['focusedLayoutDurationMs', phaseTimings.focusedLayoutDurationMs],
    ['preparedRenderDataDurationMs', phaseTimings.preparedRenderDataDurationMs],
  ] as const) {
    if (candidateDurationMs > durationMs) {
      phaseName = candidatePhaseName;
      durationMs = candidateDurationMs;
    }
  }
  return { phaseName, durationMs };
}

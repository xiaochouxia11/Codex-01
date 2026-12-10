import { shouldShowSameProcessDependencyByMode } from '../trace-layout/same-process-dependency-filter';
import {
  buildTraceLayoutGeometryDerivationContext,
  fillTraceLayoutCrossProcessDependencyGeometry,
  fillTraceLayoutSameProcessDependencyGeometry,
} from '../trace-layout/trace-derived-geometry';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceGraphPathDependencySource } from '../trace-graph/trace-graph-types';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { TracePath } from '../trace-graph/trace-types';
import type { TraceLayout } from '../trace-layout/trace-layout';
import type {
  TraceOverviewLoadedContentBounds,
  TraceOverviewTimeRange,
  TracePreparedPathData,
  TraceViewBounds,
} from './trace-prepared-scene';

/** Builds overview viewport bounds from an optional absolute trace time range. */
export function buildTraceOverviewBounds(
  bounds: TraceViewBounds,
  overviewTimeRange: TraceOverviewTimeRange | undefined,
  originTimeMs: number,
): TraceViewBounds {
  if (!isValidTraceOverviewTimeRange(overviewTimeRange)) {
    return bounds;
  }

  return [
    [overviewTimeRange.startTimeMs - originTimeMs, bounds[0][1]],
    [overviewTimeRange.endTimeMs - originTimeMs, bounds[1][1]],
  ];
}

/** Builds the overview loaded-content bounds from an optional absolute trace time range. */
export function buildTraceOverviewLoadedContentBounds(
  overviewLoadedTimeRange: TraceOverviewTimeRange | undefined,
  originTimeMs: number,
): TraceOverviewLoadedContentBounds | undefined {
  if (!isValidTraceOverviewTimeRange(overviewLoadedTimeRange)) {
    return undefined;
  }

  return {
    minX: overviewLoadedTimeRange.startTimeMs - originTimeMs,
    maxX: overviewLoadedTimeRange.endTimeMs - originTimeMs,
  };
}

/** Builds the prepared path data used by path highlighting and same-process dependency filtering. */
export function buildTracePreparedPathData(params: {
  /** Primary graph used to resolve visible path blocks and dependencies. */
  readonly primaryTraceGraph: TraceGraph;
  /** Path definitions selected by the caller. */
  readonly paths: readonly TracePath[];
  /** Settings that decide which same-process dependencies remain visible. */
  readonly settings: Pick<
    TraceVisSettings,
    'sameProcessDependencyMode' | 'lineRoutingMode' | 'renderRpcDependenciesVertically'
  >;
  /** Optional active layout used to prepare curve-enabled RPC path-arrow metadata. */
  readonly traceLayout?: Readonly<TraceLayout>;
}): TracePreparedPathData {
  const result = params.primaryTraceGraph.getVisiblePathData(params.paths);
  const visibleDependencySources = result.pathDependencySources.filter((source) =>
    source.dependency.type === 'trace-same-process-dependency'
      ? shouldShowSameProcessDependencyByMode({
          keywords: source.dependency.keywords,
          waitTimeMs: source.dependency.waitTimeMs,
          mode: params.settings.sameProcessDependencyMode,
        })
      : true,
  );
  return {
    pathBlockSources: result.pathBlockSources,
    pathDependencySources:
      params.traceLayout &&
      params.settings.renderRpcDependenciesVertically === true &&
      params.settings.lineRoutingMode === 'curve'
        ? prepareTracePathDependencyRouting(
            visibleDependencySources,
            params.traceLayout,
            params.settings,
          )
        : visibleDependencySources,
  };
}

/** Prepares path geometry and per-edge curvature before critical-path deck layers are constructed. */
function prepareTracePathDependencyRouting(
  dependencies: readonly TraceGraphPathDependencySource[],
  traceLayout: Readonly<TraceLayout>,
  settings: Pick<TraceVisSettings, 'renderRpcDependenciesVertically'>,
): TraceGraphPathDependencySource[] {
  const context = buildTraceLayoutGeometryDerivationContext(traceLayout, settings);
  const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
  return dependencies.map((source) => {
    const hasGeometry =
      source.dependency.type === 'trace-cross-process-dependency'
        ? fillTraceLayoutCrossProcessDependencyGeometry({
            traceLayout,
            dependencyRef: source.dependencyRef,
            context,
            target: geometry,
          })
        : fillTraceLayoutSameProcessDependencyGeometry({
            traceLayout,
            dependencyRef: source.dependencyRef,
            context,
            target: geometry,
          });
    if (!hasGeometry) {
      return source;
    }
    return {
      ...source,
      preparedPath: new Float32Array([geometry.x1, geometry.y1, geometry.x2, geometry.y2]),
      arcHeight:
        source.dependency.waitMode === 'child-start-to-child-start' && geometry.x1 === geometry.x2
          ? 0
          : 0.3,
    };
  });
}

/** Returns whether an optional overview time range can be projected into relative bounds. */
function isValidTraceOverviewTimeRange(
  timeRange: TraceOverviewTimeRange | undefined,
): timeRange is Required<TraceOverviewTimeRange> {
  return (
    timeRange?.startTimeMs != null &&
    timeRange.endTimeMs != null &&
    Number.isFinite(timeRange.startTimeMs) &&
    Number.isFinite(timeRange.endTimeMs) &&
    timeRange.endTimeMs > timeRange.startTimeMs
  );
}

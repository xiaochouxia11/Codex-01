import { getVisibleSpanLaneSourcesByProcess } from '../trace-graph/trace-graph-visible-span-sources';
import { getPrimaryTiming } from '../trace-graph/trace-types';
import {
  clamp,
  COLLAPSED_ACTIVITY_FALLBACK_COLOR_RGB,
  COLLAPSED_ACTIVITY_ICICLE_TOTAL_HEIGHT,
  COLLAPSED_ACTIVITY_MIN_WIDTH_MS,
  DEFAULT_COLLAPSED_ACTIVITY_ICICLE_BAND_COUNT,
  toRgb,
} from '../trace-graph/utils/collapsed-activity';
import { layoutLanesByOverlap } from '../trace-layout/lane-layout';
import {
  buildTraceLayoutGeometryDerivationContext,
  fillTraceLayoutSpanGeometry,
} from '../trace-layout/trace-derived-geometry';
import {
  PERFETTO_TRACE_COLOR_SCHEME,
  PROCESS_TRACE_COLOR_SCHEME,
} from '../trace-style/trace-color-scheme';
import { createTraceGraphColorResolver } from '../trace-style/trace-colors';
import {
  appendTraceCollapsedDensityColumns,
  buildTraceCollapsedDensityContext,
} from './trace-collapsed-density';

import type { TraceSpanLaneSource } from '../trace-graph-accessors';
import type { TraceGraph } from '../trace-graph/trace-graph';
import type { ProcessRef } from '../trace-graph/trace-id-encoder';
import type {
  TraceProcessActivityAggregation,
  TraceVisSettings,
} from '../trace-graph/trace-settings';
import type { SpanRef } from '../trace-graph/trace-types';
import type { Slice } from '../trace-graph/utils/slice-mipmap';
import type { TraceLayoutGeometryDerivationContext } from '../trace-layout/trace-derived-geometry';
import type {
  TraceLayout,
  TraceLayoutRow,
  TraceProcessActivityInterval,
} from '../trace-layout/trace-layout';
import type { TraceColorScheme } from '../trace-style/trace-color-scheme';
import type {
  TraceCollapsedDensityBuildContext,
  TraceCollapsedDensityColumns,
} from './trace-collapsed-density';

/** Collapsed process activity intervals keyed by exact graph-local process refs. */
export type CollapsedActivityByProcessRef = ReadonlyMap<
  ProcessRef,
  readonly TraceProcessActivityInterval[]
>;

/** Optional aggregation settings for graph-owned collapsed process activity. */
export type BuildTraceGraphCollapsedActivityOptions = {
  /** Aggregation algorithm used to build collapsed process activity summaries. */
  readonly aggregation?: TraceProcessActivityAggregation;
};

/** Prepared-state inputs for summarizing the visible process rows of a runtime graph. */
export type BuildCollapsedActivityByTraceGraphRowsParams = {
  /** Runtime trace graph used to resolve visible spans after ingestion. */
  readonly graph: TraceGraph;
  /** Render rows whose visible process spans should be summarized. */
  readonly rows: readonly TraceLayoutRow[];
  /** Color scheme used to sample representative span colors. */
  readonly colorScheme: TraceColorScheme;
  /** Visualization settings that affect span coloring and summary density. */
  readonly settings: TraceVisSettings;
  /** Optional layout whose span geometry should drive icicle vertical bands. */
  readonly geometryLayout?: TraceLayout;
  /** Optional batch-scoped direct geometry lookup state for icicle aggregation. */
  readonly geometryContext?: TraceLayoutGeometryDerivationContext;
  /** Optional aggregation algorithm. Defaults to the legacy density summary. */
  readonly aggregation?: TraceProcessActivityAggregation;
};

/**
 * Builds collapsed-activity summaries from runtime trace-graph rows.
 */
export function buildCollapsedActivityByTraceGraphRows(
  params: BuildCollapsedActivityByTraceGraphRowsParams,
): CollapsedActivityByProcessRef {
  const aggregation = params.aggregation ?? 'density';
  const intervalsByProcessRef = new Map<ProcessRef, readonly TraceProcessActivityInterval[]>();
  const defaultWindowEnd = Math.max(0, params.graph.maxTimeMs - params.graph.minTimeMs);
  const geometryContext =
    aggregation === 'icicle'
      ? (params.geometryContext ??
        (params.geometryLayout
          ? buildTraceLayoutGeometryDerivationContext(params.geometryLayout)
          : undefined))
      : undefined;
  const colorResolver = createTraceGraphColorResolver({
    traceGraph: params.graph,
    colorScheme: params.colorScheme,
    settings: params.settings,
  });
  const densityContext =
    aggregation === 'density'
      ? buildTraceCollapsedDensityContext(params.graph, params.geometryLayout)
      : null;

  for (const row of params.rows) {
    if (aggregation === 'density' && densityContext) {
      intervalsByProcessRef.set(
        row.processRef,
        buildDensityCollapsedActivityForRow({
          graph: params.graph,
          row,
          colorScheme: params.colorScheme,
          colorResolver,
          context: densityContext,
        }),
      );
      continue;
    }

    const spans = getVisibleSpanLaneSourcesByProcess(params.graph, row.processRef);
    const spanColorMap = new Map<number, [number, number, number]>();
    spans.forEach((span, index) => {
      spanColorMap.set(
        index,
        toRgb(colorResolver.getSpanFillColor(span.spanRef, 'any')) ?? [
          ...COLLAPSED_ACTIVITY_FALLBACK_COLOR_RGB,
        ],
      );
    });

    const collapsedActivity = buildIcicleCollapsedActivityForRow({
      spans,
      spanColorMap,
      geometryLayout: params.geometryLayout,
      geometryContext,
      minTimeMs: params.graph.minTimeMs,
      defaultWindowEnd,
    });
    intervalsByProcessRef.set(row.processRef, collapsedActivity.intervals);
  }

  return intervalsByProcessRef;
}

/** Intermediate collapsed-activity intervals, slices, and aggregation diagnostics. */
type CollapsedActivityBuildResult = {
  /** Collapsed process activity intervals ready for layout/rendering. */
  readonly intervals: TraceProcessActivityInterval[];
  /** Intermediate span slices used for build diagnostics. */
  readonly slices: Slice[];
  /** Number of density buckets or explicit icicle rectangles produced for the row. */
  readonly bucketCount: number;
};

/**
 * Builds exact legacy foreground density intervals from shared Arrow-native primitive buckets.
 */
function buildDensityCollapsedActivityForRow(params: {
  /** Runtime graph whose immutable snapshot owns visible span refs and Arrow data. */
  readonly graph: TraceGraph;
  /** Process row whose representative thread depths define density bucket colors. */
  readonly row: TraceLayoutRow;
  /** Active color scheme used to preserve side-effectful custom styling-hook contracts. */
  readonly colorScheme: TraceColorScheme;
  /** Active trace color resolver preserving pure-builtin and custom-hook semantics. */
  readonly colorResolver: ReturnType<typeof createTraceGraphColorResolver>;
  /** Existing borrowed Arrow timing vectors and optional validated direct cursor. */
  readonly context: TraceCollapsedDensityBuildContext;
}): TraceProcessActivityInterval[] {
  const columns: TraceCollapsedDensityColumns = {
    starts: [],
    ends: [],
    representativeSpanRefs: [],
    activities: [],
  };
  appendTraceCollapsedDensityColumns({
    graph: params.graph,
    row: params.row,
    context: params.context,
    normalizeNullTimings: true,
    target: columns,
  });
  const customRepresentativeColors = buildCustomCollapsedDensityRepresentativeColors({
    graph: params.graph,
    row: params.row,
    colorScheme: params.colorScheme,
    colorResolver: params.colorResolver,
    representativeSpanRefs: columns.representativeSpanRefs,
  });
  const intervals: TraceProcessActivityInterval[] = [];
  let previousRepresentativeSpanRef: SpanRef | null = null;
  let previousRepresentativeColor: [number, number, number] | null = null;
  for (let index = 0; index < columns.starts.length; index += 1) {
    const spanRef = columns.representativeSpanRefs[index];
    if (spanRef == null) {
      continue;
    }
    if (spanRef !== previousRepresentativeSpanRef || previousRepresentativeColor === null) {
      previousRepresentativeSpanRef = spanRef;
      previousRepresentativeColor = customRepresentativeColors
        ? (customRepresentativeColors.get(spanRef) ?? [...COLLAPSED_ACTIVITY_FALLBACK_COLOR_RGB])
        : (toRgb(params.colorResolver.getSpanFillColor(spanRef, 'any')) ?? [
            ...COLLAPSED_ACTIVITY_FALLBACK_COLOR_RGB,
          ]);
    }
    intervals.push({
      startX: columns.starts[index]!,
      endX: columns.ends[index]!,
      activity: columns.activities?.[index] ?? 1,
      color: previousRepresentativeColor,
    });
  }
  return intervals;
}

/**
 * Preserves custom styling side effects once per visible span while retaining only bucket colors.
 *
 * The map is an invocation-local projection bounded by final representative buckets; it never
 * owns a graph, enters a cache, or survives the completed foreground interval construction.
 * Shared built-in process and Perfetto schemes are known pure and retain bucket-only resolution.
 */
function buildCustomCollapsedDensityRepresentativeColors(params: {
  /** Runtime graph whose canonical process-local ref iteration defines callback ordering. */
  readonly graph: TraceGraph;
  /** Visible process row whose custom hooks must run exactly once per source ref. */
  readonly row: TraceLayoutRow;
  /** Active scheme tested by exact built-in object identity, never by spoofable scheme id. */
  readonly colorScheme: TraceColorScheme;
  /** Existing resolver that preserves combined-style, fill-fallback, and keyword-hook ordering. */
  readonly colorResolver: ReturnType<typeof createTraceGraphColorResolver>;
  /** Final representative refs whose RGB values are the only custom colors retained. */
  readonly representativeSpanRefs: readonly (SpanRef | null)[];
}): ReadonlyMap<SpanRef, [number, number, number] | undefined> | null {
  if (
    params.colorScheme === PROCESS_TRACE_COLOR_SCHEME ||
    params.colorScheme === PERFETTO_TRACE_COLOR_SCHEME ||
    (!params.colorScheme.getSpanFillColorForRef &&
      !params.colorScheme.getSpanStyleForRef &&
      !params.colorScheme.getKeywordPresentation)
  ) {
    return null;
  }

  const representativeColors = new Map<SpanRef, [number, number, number] | undefined>();
  for (const representativeSpanRef of params.representativeSpanRefs) {
    if (representativeSpanRef != null) {
      representativeColors.set(representativeSpanRef, undefined);
    }
  }
  for (const spanRef of params.graph.iterateVisibleSpanRefsByProcess(params.row.processRef)) {
    const color = params.colorResolver.getSpanFillColor(spanRef, 'any');
    if (representativeColors.has(spanRef)) {
      representativeColors.set(spanRef, toRgb(color) ?? [...COLLAPSED_ACTIVITY_FALLBACK_COLOR_RGB]);
    }
  }
  return representativeColors;
}

/**
 * Builds compact icicle-like collapsed activity rectangles from visible span timing and lanes.
 */
function buildIcicleCollapsedActivityForRow(params: {
  /** Visible spans summarized by the current process row. */
  readonly spans: readonly TraceSpanLaneSource[];
  /** Render colors keyed by visible span ref for icicle rectangle color selection. */
  readonly spanColorMap: ReadonlyMap<number, [number, number, number]>;
  /** Optional layout whose span lane state drives icicle vertical bands. */
  readonly geometryLayout?: TraceLayout;
  /** Optional batch-scoped direct geometry lookup state for icicle aggregation. */
  readonly geometryContext?: TraceLayoutGeometryDerivationContext;
  /** Trace-local minimum time used by activity slicing. */
  readonly minTimeMs: number;
  /** Trace-local fallback activity window end. */
  readonly defaultWindowEnd: number;
}): CollapsedActivityBuildResult {
  const bandCount = DEFAULT_COLLAPSED_ACTIVITY_ICICLE_BAND_COUNT;
  const bandHeight = COLLAPSED_ACTIVITY_ICICLE_TOTAL_HEIGHT / bandCount;
  const spanBandMap = buildIcicleBandMap({
    spans: params.spans,
    geometryLayout: params.geometryLayout,
    geometryContext: params.geometryContext,
    bandCount,
  });
  const { slices, windowEnd } = buildCollapsedActivitySlices({
    spans: params.spans,
    minTimeMs: params.minTimeMs,
    defaultWindowEnd: params.defaultWindowEnd,
    getDepth: (_span, index) => spanBandMap.get(index) ?? 0,
  });
  const windowStart = 0;
  if (slices.length === 0 || !(windowEnd > windowStart)) {
    return {
      intervals: [],
      slices,
      bucketCount: 0,
    };
  }

  const intervals = slices
    .map<TraceProcessActivityInterval | null>((slice) => {
      const startX = clamp(slice.ts, windowStart, windowEnd);
      const endX = clamp(
        Math.max(slice.ts + slice.dur, startX + COLLAPSED_ACTIVITY_MIN_WIDTH_MS),
        windowStart,
        windowEnd,
      );
      if (!(endX > startX)) {
        return null;
      }
      return {
        startX,
        endX,
        activity: 1,
        color: params.spanColorMap.get(slice.id) ?? [...COLLAPSED_ACTIVITY_FALLBACK_COLOR_RGB],
        yOffset: slice.depth * bandHeight,
        height: bandHeight,
      } satisfies TraceProcessActivityInterval;
    })
    .filter((interval): interval is TraceProcessActivityInterval => Boolean(interval))
    .sort(
      (left, right) =>
        (left.yOffset ?? 0) - (right.yOffset ?? 0) ||
        left.startX - right.startX ||
        compareCollapsedActivityColors(left.color, right.color),
    )
    .reduce<TraceProcessActivityInterval[]>((next, interval) => {
      const previous = next[next.length - 1];
      if (
        previous &&
        previous.yOffset === interval.yOffset &&
        previous.height === interval.height &&
        previous.endX >= interval.startX - COLLAPSED_ACTIVITY_MIN_WIDTH_MS &&
        colorsAreEqual(previous.color, interval.color)
      ) {
        next[next.length - 1] = {
          ...previous,
          endX: Math.max(previous.endX, interval.endX),
          activity: previous.activity + interval.activity,
        };
        return next;
      }
      next.push(interval);
      return next;
    }, []);

  return {
    intervals,
    slices,
    bucketCount: intervals.length,
  };
}

/**
 * Converts visible spans into time slices with caller-provided vertical depth assignment.
 */
function buildCollapsedActivitySlices(params: {
  readonly spans: readonly TraceSpanLaneSource[];
  readonly minTimeMs: number;
  readonly defaultWindowEnd: number;
  readonly getDepth: (span: TraceSpanLaneSource, index: number) => number;
}): { slices: Slice[]; windowEnd: number } {
  let maxSliceEnd = 0;
  const slices = params.spans
    .map((span, index) => {
      const timing = getPrimaryTiming(span);
      if (!Number.isFinite(timing.startTimeMs) || !Number.isFinite(timing.endTimeMs)) {
        return null;
      }
      const ts = Math.min(timing.startTimeMs, timing.endTimeMs) - params.minTimeMs;
      const end = Math.max(timing.startTimeMs, timing.endTimeMs) - params.minTimeMs;
      if (!Number.isFinite(ts) || !Number.isFinite(end)) {
        return null;
      }
      const dur = Math.max(COLLAPSED_ACTIVITY_MIN_WIDTH_MS, end - ts);
      maxSliceEnd = Math.max(maxSliceEnd, ts + dur);
      return {
        id: index,
        ts,
        dur,
        depth: params.getDepth(span, index),
      } satisfies Slice;
    })
    .filter((slice): slice is Slice => Boolean(slice));
  return {
    slices,
    windowEnd: Math.max(params.defaultWindowEnd, maxSliceEnd),
  };
}

/**
 * Resolves a compact visual icicle band for each visible span in a process row.
 */
function buildIcicleBandMap(params: {
  /** Visible spans summarized by the current process row. */
  readonly spans: readonly TraceSpanLaneSource[];
  /** Optional layout whose span lane state drives icicle vertical bands. */
  readonly geometryLayout?: TraceLayout;
  /** Optional batch-scoped direct geometry lookup state for icicle aggregation. */
  readonly geometryContext?: TraceLayoutGeometryDerivationContext;
  /** Number of compact icicle bands available for the summary. */
  readonly bandCount: number;
}): ReadonlyMap<number, number> {
  const geometryBandMap = buildGeometryIcicleBandMap(params);
  if (geometryBandMap) {
    return geometryBandMap;
  }

  const laneAssignments = layoutLanesByOverlap(params.spans);
  return buildCompactBandMapFromAssignments(
    laneAssignments.map(({ lane }, index) => ({ index, value: lane })),
    params.bandCount,
  );
}

/**
 * Resolves compact visual icicle bands from current timing and lane state when available.
 */
function buildGeometryIcicleBandMap(params: {
  /** Visible spans summarized by the current process row. */
  readonly spans: readonly TraceSpanLaneSource[];
  /** Optional layout whose span lane state drives icicle vertical bands. */
  readonly geometryLayout?: TraceLayout;
  /** Optional batch-scoped direct geometry lookup state for icicle aggregation. */
  readonly geometryContext?: TraceLayoutGeometryDerivationContext;
  /** Number of compact icicle bands available for the summary. */
  readonly bandCount: number;
}): ReadonlyMap<number, number> | null {
  const geometryLayout = params.geometryLayout;
  if (!geometryLayout) {
    return null;
  }

  const centers: Array<{ index: number; y: number }> = [];
  const geometryScratch = { x1: 0, y1: 0, x2: 0, y2: 0 };
  params.spans.forEach((span, index) => {
    if (
      !fillTraceLayoutSpanGeometry({
        traceLayout: geometryLayout,
        spanRef: span.spanRef,
        target: geometryScratch,
        context: params.geometryContext,
      })
    ) {
      return;
    }
    const y0 = geometryScratch.y1;
    const y1 = geometryScratch.y2;
    if (!Number.isFinite(y0) || !Number.isFinite(y1)) {
      return;
    }
    const centerY = (y0 + y1) / 2;
    centers.push({ index, y: centerY });
  });

  if (centers.length === 0) {
    return null;
  }

  return buildCompactBandMapFromAssignments(
    centers.map(({ index, y }) => ({ index, value: y })),
    params.bandCount,
  );
}

/**
 * Packs occupied source lanes into adjacent output bands before quantizing large lane counts.
 */
function buildCompactBandMapFromAssignments(
  assignments: ReadonlyArray<{ readonly index: number; readonly value: number }>,
  bandCount: number,
): ReadonlyMap<number, number> {
  const finiteAssignments = assignments.filter(({ value }) => Number.isFinite(value));
  const sortedValues = [...new Set(finiteAssignments.map(({ value }) => value))].sort(
    (left, right) => left - right,
  );
  const sourceLaneToBand = new Map<number, number>();
  sortedValues.forEach((value, ordinal) => {
    sourceLaneToBand.set(value, compactOrdinalToBand(ordinal, sortedValues.length, bandCount));
  });

  const result = new Map<number, number>();
  finiteAssignments.forEach(({ index, value }) => {
    result.set(index, sourceLaneToBand.get(value) ?? 0);
  });
  return result;
}

/**
 * Maps an occupied lane ordinal into a compact output band.
 */
function compactOrdinalToBand(
  ordinal: number,
  occupiedLaneCount: number,
  bandCount: number,
): number {
  if (occupiedLaneCount <= 1 || bandCount <= 1) {
    return 0;
  }
  if (occupiedLaneCount <= bandCount) {
    return ordinal;
  }
  return Math.min(bandCount - 1, Math.floor((ordinal * bandCount) / occupiedLaneCount));
}

/**
 * Sorts collapsed activity colors deterministically for stable interval coalescing.
 */
function compareCollapsedActivityColors(
  left: Readonly<[number, number, number]> | undefined,
  right: Readonly<[number, number, number]> | undefined,
): number {
  return (
    (left?.[0] ?? 0) - (right?.[0] ?? 0) ||
    (left?.[1] ?? 0) - (right?.[1] ?? 0) ||
    (left?.[2] ?? 0) - (right?.[2] ?? 0)
  );
}

/**
 * Checks whether two collapsed activity colors are the same RGB triplet.
 */
function colorsAreEqual(
  left: Readonly<[number, number, number]> | undefined,
  right: Readonly<[number, number, number]> | undefined,
): boolean {
  return left?.[0] === right?.[0] && left?.[1] === right?.[1] && left?.[2] === right?.[2];
}

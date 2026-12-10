import { SELECTED_SPAN_BORDER_WIDTH_PX } from './span-selection-style';
import { Layer, PickingInfo } from '@deck.gl/core';
import { PathStyleExtension } from '@deck.gl/extensions';
import { PathLayer, PolygonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { Matrix4 } from '@math.gl/core';
import { AnimationLayer, BlockLayer, PathDirection, TimeAxisLayer } from 'traces.gl/infovis-layers';

import {
  buildTraceLayoutGeometryDerivationContext,
  CounterSparkline,
  DEFAULT_COUNTER_COLOR,
  DEFAULT_INSTANT_COLOR,
  DEFAULT_TRACE_FONT_FAMILY,
  DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET,
  fillTraceLayoutSpanGeometry,
  getLayoutDensityPreset,
  getSameProcessDependencyRefProcessIndex,
  getSameProcessDependencyRefRowIndex,
  getTraceLayoutProcessLayoutByRef,
  traceLog,
} from '../../trace';
import {
  createTraceGraphColorResolver,
  DEFAULT_TRACE_COLOR_SCHEME,
  getSelectedSameProcessDependencyLineColor,
  makeDeckColor,
  TRACE_COLOR,
} from '../../trace/trace-style/trace-colors';
import { prepareTraceLegacySelectedSameProcessDependencyRouting } from '../../trace/trace-view-state/trace-prepared-scene';
import { getTraceLegendThreadLabel, TraceLegendLayer } from '../layers/legend-layer';
import { TraceCrossProcessDependencyLayer } from '../layers/trace-cross-process-dependency-layer';
import { TracePathLayer } from '../layers/trace-path-layer';
import {
  TOPOLOGY_SPAN_GROUP_BADGE_LEFT_OFFSET_PX,
  TopologySpanGroupBadgeBackgroundLayer,
  TraceProcessLayer,
} from '../layers/trace-process-layer';
import { TraceSelectedSameProcessDependencyLayer } from '../layers/trace-selected-same-process-dependency-layer';
import { estimateTextLabelWidth } from './layer-bounds-utils';
import { TimeMeasureLayer } from './time-measure-layer';
import { buildTraceCollapsedActivityLayer } from './trace-collapsed-activity-layer';
import { getTraceLayoutSelectedSameProcessDependencyGeometry } from './trace-layout-geometry';
import { ViewportHighlightLayer } from './viewport-highlight-layer';

import type {
  CrossProcessDependencyRef,
  DerivedTraceData,
  ProcessRef,
  SameProcessDependencyRef,
  SpanRef,
  ThreadRef,
  TraceColorScheme,
  TraceCounterSource,
  TraceCrossProcessDependency,
  TraceCrossProcessDependencyRenderSource,
  TraceDeckBinaryAttributeData,
  TraceDeckBinaryProcessActivityData,
  TraceDeckColor,
  TraceEventSource,
  TraceGraphPathBlockSource,
  TraceGraphPathDependencySource,
  TraceGraphSelectedCrossProcessDependencySource,
  TraceGraphSelectedSameProcessDependencySource,
  TraceInstantSource,
  TraceLayout,
  TraceLayoutBounds,
  TraceLayoutOverflowLabelDatum,
  TraceLayoutRow,
  TracePreparedGraphScene,
  TracePreparedMinimapSpanIndicator,
  TraceProcessInfo,
  TraceRefSource,
  TraceRenderSpan,
  TraceSameProcessDependencySource,
  TraceThread,
  TraceThreadId,
  TraceTopologySpanGroup,
  TraceVisSettings,
} from '../../trace';
import type { TraceTopologySpanGroupPickingObject } from '../layers/trace-process-layer';
import type { TimeMeasureLayerSelectionState } from './time-measure-layer';
import type { PathStyleExtensionProps } from '@deck.gl/extensions';
import type { Bounds, Tick, TimeAxisTickFormatter } from 'traces.gl/infovis-layers';

type OverviewEventMarkerDatum = {
  /** Stable marker identifier used by the minimap layer. */
  id: string;
  /** X position in minimap-local coordinates. */
  x: number;
  /** Y position in minimap-local coordinates. */
  y: number;
  /** Optional radius multiplier applied to the minimap marker size. */
  radiusScale?: number;
  /** Optional RGBA fill color for the minimap marker. */
  fillColor?: readonly [number, number, number, number];
  /** Optional RGBA stroke color for the minimap marker. */
  lineColor?: readonly [number, number, number, number];
  /** Tooltip payload returned on hover. */
  object: unknown;
};

type OverviewUnloadedIntervalDatum = {
  /** Full-height polygon covering an unloaded minimap time interval. */
  polygon: [number, number][];
  /** Center X coordinate for the unloaded interval label. */
  labelX: number;
  /** Center Y coordinate for the unloaded interval label. */
  labelY: number;
  /** User-facing label describing the interval state. */
  label: string;
};

type RowSeparatorDatum = {
  /** Render row whose rank layout owns the separator geometry. */
  row: TraceLayoutRow;
  /** Which precomputed separator edge to render for the row. */
  edge: 'top' | 'bottom';
  /** Whether this separator forms the outer top or bottom boundary of the timeline rows. */
  isOuterBoundary: boolean;
  /** Separator path clipped to the trace time extents. */
  path: Float32Array;
};

/**
 * Copies an immutable application color into the mutable tuple shape expected by TimeAxisLayer.
 * The axis layer is rebuilt only when its memoized inputs change, so this avoids exposing a
 * mutable color through TraceVis's public theme API without adding work to deck render passes.
 */
function toTimeAxisColor(
  color: readonly [number, number, number, number],
): [number, number, number, number] {
  return [color[0], color[1], color[2], color[3]];
}

type MinimapSpanIndicatorLineDatum = {
  /** Source indicator that owns this line segment. */
  readonly indicator: TracePreparedMinimapSpanIndicator;
  /** Full-height vertical path for the indicator hairline. */
  readonly path: [number, number][];
};

type MinimapSpanIndicatorWhiskerDatum = {
  /** Source indicator that owns this whisker segment. */
  readonly indicator: TracePreparedMinimapSpanIndicator;
  /** Horizontal path for the indicator duration whisker. */
  readonly path: [number, number][];
};

type MinimapSpanIndicatorWhiskerCapDatum = {
  /** Source indicator that owns this whisker book-end cap. */
  readonly indicator: TracePreparedMinimapSpanIndicator;
  /** X position of the whisker book-end cap in minimap-local coordinates. */
  readonly x: number;
};

type TimeAnchorLineDatum = {
  /** Stable marker identifier shared by the main and minimap anchor lines. */
  readonly id: string;
  /** Absolute anchor timestamp retained for shared hover payload resolution. */
  readonly timeMs: number;
  /** Optional caller-owned tooltip rendered when the anchor line is hovered. */
  readonly tooltip?: unknown;
  /** Optional caller-owned line color override. */
  readonly lineColor?: readonly [number, number, number, number];
  /** Full-height vertical line rendered in one trace viewport. */
  readonly path: [number, number][];
};

type SelectedSpanStartMarkerDatum = {
  /** Graph-local selected span ref used to project the marker onto the time axis. */
  readonly selectedSpanRef: SpanRef;
  /** Absolute span-start timestamp recognized by shared generic hover handling. */
  readonly timeMs: number;
  /** User-facing tooltip shown when the selected-span start marker is hovered. */
  readonly tooltip: string;
};

const TEXT_LAYER_CHARACTER_SET =
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~▸▾▼';
const RANK_LABEL_BACKGROUND_COLOR = [255, 255, 255, 220] as [number, number, number, number];
const RANK_LABEL_BACKGROUND_PADDING = [6, 4] as [number, number];
const LEGEND_LABEL_ANCHOR_X_PX = 150;
const LEGEND_STREAM_LABEL_LEFT_INSET_PX = 48;
const RANK_ROW_SEPARATOR_COLOR = [0, 0, 0, 160] as [number, number, number, number];
const SOLID_ROW_SEPARATOR_DASH_ARRAY = [0, 0] as [number, number];
const RANK_ROW_SEPARATOR_WIDTH_PX = 1;
const ROW_SEPARATOR_HORIZONTAL_EXTENT = 1e6;
const TIME_ANCHOR_VERTICAL_EXTENSION = 1e6;
const TIME_ANCHOR_DASH_ARRAY = [5, 4] as [number, number];
const NODENAME_BACKGROUND_COLOR = [0, 196, 0, 255] as [number, number, number, number];
const NODENAME_BACKGROUND_PADDING = [4, 2] as [number, number];
const RANK_LABEL_SIZE = 14;
const SYNTHETIC_LEGEND_THREAD_ID = 'all_threads' as TraceThreadId;
const COMBINED_THREAD_LABEL = 'all_threads';
const OVERVIEW_EVENT_MARKER_RADIUS_PX = 4.8;
const OVERVIEW_EVENT_MARKER_LINE_WIDTH_PX = 1;
const OVERVIEW_AXIS_LABEL_TOP_MARGIN_FRACTION = 0.18;
const OVERVIEW_EVENT_MARKER_Y_FRACTION = 0.07;
const OVERVIEW_UNLOADED_INTERVAL_TOP_INSET_FRACTION = 0.26;
const OVERVIEW_UNLOADED_INTERVAL_LABEL = 'Not loaded\nRight click to load';
const MAIN_TIMELINE_EVENT_MARKER_Y_OFFSET = 0.18;
const MINIMAP_SELECTED_SPAN_INDICATOR_DOT_RADIUS_PX = 4.5;
const MINIMAP_SELECTED_SPAN_INDICATOR_HOVER_DOT_RADIUS_PX = 3.8;
const MINIMAP_SELECTED_SPAN_INDICATOR_RING_RADIUS_PX = 7.5;
const MINIMAP_SELECTED_SPAN_INDICATOR_HOVER_RING_RADIUS_PX = 6.5;
const MINIMAP_SELECTED_SPAN_INDICATOR_TOP_CAP_RADIUS_PX = 3;
const MINIMAP_SELECTED_SPAN_INDICATOR_LINE_WIDTH_PX = 1.5;
const MINIMAP_SELECTED_SPAN_INDICATOR_RING_LINE_WIDTH_PX = 2;
const MINIMAP_SELECTED_SPAN_INDICATOR_WHISKER_WIDTH_PX = 2;
const MINIMAP_SELECTED_SPAN_INDICATOR_WHISKER_CAP_HEIGHT_PX = 12;
const DEFAULT_SPAN_WIDTH_MIN_PIXELS = 2;
const SELECTED_BLOCK_HIGHLIGHT_LINE_WIDTH_PX = SELECTED_SPAN_BORDER_WIDTH_PX;
const SELECTED_BLOCK_HIGHLIGHT_COLOR_IDLE = [255, 0, 0, 255] as [number, number, number, number];
const SELECTED_SPAN_START_MARKER_Y = -4;
const SELECTED_SPAN_START_MARKER_SIZE_PX = 12;
const SELECTED_SPAN_START_MARKER_TOOLTIP = 'Selected span start';
const SELECTED_THREAD_LABEL_BACKGROUND_PADDING = [4, 2] as [number, number];
const SELECTED_BLOCK_HIGHLIGHT_PARAMETERS = {
  blend: true,
  depthTest: true,
  depthWriteEnabled: true,
  depthCompare: 'less',
} as const;
const SELECTED_DEPENDENCY_OVERLAY_PARAMETERS = {
  blend: false,
  depthTest: true,
  depthWriteEnabled: true,
  depthCompare: 'always',
} as const;
const HOVERED_BLOCK_HIGHLIGHT_LINE_WIDTH_PX = 1.5;
const HOVERED_BLOCK_LABEL_LEFT_INSET_PX = 6;
const HOVERED_TOPOLOGY_BADGE_SIZE_PX = 10;
const HOVERED_TOPOLOGY_BADGE_TEXT_SIZE_PX = 8;
const HOVERED_TOPOLOGY_BADGE_GAP_PX = 4;
const HOVERED_TOPOLOGY_BADGE_PADDING = [2.5, 1] as [number, number];
const HOVERED_TOPOLOGY_BADGE_CUTOFF = [
  TOPOLOGY_SPAN_GROUP_BADGE_LEFT_OFFSET_PX + HOVERED_TOPOLOGY_BADGE_SIZE_PX,
  0,
] as [number, number];
const HIDDEN_HOVERED_BLOCK_LABEL_POSITION = [0, -1_000_000] as [number, number];
const SELECTED_SAME_PROCESS_DEPENDENCY_LINE_WIDTH_PX = 2;
const PATH_DEPENDENCY_MARKER_SIZE = 3;
const FORWARD_DEPENDENCY_MARKER_PLACEMENTS = [1];
const BIDIRECTIONAL_DEPENDENCY_MARKER_PLACEMENTS = [1];
const GLOBAL_EVENT_LABEL = 'Run Events';
const HEADER_TIME_AXIS_MAJOR_LABEL_PIXEL_OFFSET = [4, 2] as const;
const HEADER_TIME_AXIS_MINOR_LABEL_PIXEL_OFFSET = [4, 2] as const;
const HEADER_TIME_AXIS_MODEL_MATRIX = new Matrix4().translate([0, 0, 0]);
// The grid renders after base spans on their exact depth plane. A strict comparison lets span
// depth reject covered grid fragments without the zoom-sensitive synthetic z separation.
const HEADER_TIME_AXIS_OCCLUSION_PARAMETERS = {
  depthWriteEnabled: true,
  depthCompare: 'less',
} as const;
const EMPTY_SELECTED_SPAN_REFS: readonly SpanRef[] = [];
const EMPTY_SELECTED_SPAN_START_MARKERS: readonly SelectedSpanStartMarkerDatum[] = [];
const EMPTY_SELECTED_PROCESS_REFS: readonly ProcessRef[] = [];
const EMPTY_SELECTED_THREAD_REFS: readonly ThreadRef[] = [];
const EMPTY_TRACE_LAYOUT_OVERFLOW_LABELS: readonly TraceLayoutOverflowLabelDatum[] = [];
const EMPTY_SELECTED_SAME_PROCESS_DEPENDENCIES: readonly TraceSameProcessDependencySource[] = [];
const EMPTY_CROSS_PROCESS_DEPENDENCY_REFS: TraceRefSource<CrossProcessDependencyRef> =
  Object.freeze({
    length: 0,
    at: () => undefined,
    *[Symbol.iterator](): Iterator<CrossProcessDependencyRef> {},
  });

/** Aligns major and minor elapsed labels to the same baseline. */
function getHeaderTimeAxisLabelPixelOffset(tick: Tick): readonly [number, number] {
  return tick.type === 'major'
    ? HEADER_TIME_AXIS_MAJOR_LABEL_PIXEL_OFFSET
    : HEADER_TIME_AXIS_MINOR_LABEL_PIXEL_OFFSET;
}
const EMPTY_SELECTED_CROSS_PROCESS_DEPENDENCIES: readonly (
  TraceCrossProcessDependencyRenderSource | TraceCrossProcessDependency
)[] = [];
const EMPTY_MINIMAP_SPAN_INDICATORS: readonly TracePreparedMinimapSpanIndicator[] = [];
const EMPTY_ROW_SEPARATOR_LINE = new Float32Array();
const EMPTY_LAYER_UPDATE_TRIGGER = {};
const EMPTY_LAYER_UPDATE_TRIGGERS = [EMPTY_LAYER_UPDATE_TRIGGER];

type TraceDeckLayerGroup = 'all' | 'base' | 'selection';

type TraceSelectedSpanVisualTargets = {
  /** Selected spans that belong to the current graph scene. */
  readonly spanRefs: readonly SpanRef[];
  /** Distinct process rows that own selected spans in the current graph. */
  readonly processRefs: readonly ProcessRef[];
  /** Distinct thread rows that own selected spans in the current graph. */
  readonly threadRefs: readonly ThreadRef[];
};

/** Transient hover, selection, and highlight overlays for deck trace layers. */
export type TraceDeckLayerSelection = {
  /** Transient hovered span used for hover overlay rendering. */
  readonly hoveredSpan?: { rankIndex: number; block?: TraceRenderSpan } | null;
  /** Exact selected span refs used for selection-owned process, thread, and marker visuals. */
  readonly selectedSpanRefs?: readonly SpanRef[];
  /** Span refs rendered only by the animated outline overlay. Defaults to selectedSpanRefs. */
  readonly outlinedSpanRefs?: readonly SpanRef[];
  /** Legacy selected same-process dependency sources used for overlay rendering. */
  readonly selectedDependencies?: readonly TraceSameProcessDependencySource[];
  /** Legacy selected cross-process dependency sources used for overlay rendering. */
  readonly selectedCrossProcessDependencies?: readonly (
    TraceCrossProcessDependencyRenderSource | TraceCrossProcessDependency
  )[];
  /** Graph-native selected same-process dependency sources grouped by process id. */
  readonly selectedSameProcessDependencySourcesByProcessId?: Readonly<
    Partial<Record<string, readonly TraceGraphSelectedSameProcessDependencySource[]>>
  >;
  /** Graph-native selected cross-process dependency sources used for overlay rendering. */
  readonly selectedCrossProcessDependencySources?: readonly TraceGraphSelectedCrossProcessDependencySource[];
  /** Span refs highlighted by path or search state. */
  readonly highlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Optional block-only fade target that overrides highlightedSpanRefs for block rectangles. */
  readonly blockFadeHighlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Optional block-only non-match opacity multiplier. */
  readonly blockFadeOpacityMultiplier?: number;
};

/** Interaction callbacks used by deck trace layers. */
export type TraceDeckLayerHandlers = {
  /** Callback fired when a span block is clicked. */
  readonly onSpanClick: (
    info: PickingInfo,
    event?: { srcEvent?: { shiftKey?: boolean } },
  ) => boolean | void;
  /** Callback fired when a collapsed process activity row should toggle expansion. */
  readonly onToggleProcess?: (processId: string, processRef: TraceLayoutRow['processRef']) => void;
  /** Callback fired when a topology-contracted span count badge should toggle expansion. */
  readonly onToggleTopologySpanGroup?: (representativeSpanRef: SpanRef) => void;
};

/** Inputs for building deck.gl layers from one prepared graph scene. */
export type BuildDeckLayersForTraceParams = {
  /** Prepared graph scene that supplies stable layout, rows, model matrix, and dependencies. */
  readonly scene: TracePreparedGraphScene;
  /** Transient hover and selection overlays rendered over the stable prepared scene. */
  readonly selection?: TraceDeckLayerSelection;
  /** Active visualization settings used by trace process and dependency layers. */
  readonly settings: TraceVisSettings;
  /** Event handlers passed through to interactive trace layers. */
  readonly handlers: TraceDeckLayerHandlers;
  /** Step number attached to process layers for compatibility with existing picking payloads. */
  readonly stepNum: number;
  /** Active trace color scheme used by deck layers. */
  readonly colorScheme?: TraceColorScheme;
  /** CSS font stack used by deck text labels. */
  readonly fontFamily?: string;
  /** RGBA color used by horizontal process-row separator lines. */
  readonly rowSeparatorColor?: readonly [number, number, number, number];
  /** Theme wash behind the process containing the selected span. */
  readonly selectedProcessBackgroundColor?: readonly [number, number, number, number];
  /** Optional theme color used only for labels rendered outside span fills. */
  readonly outsideSpanLabelColor?: readonly [number, number, number, number];
  /** Whether solid row separators should be rendered for this trace layer group. */
  readonly showRowSeparators?: boolean;
  /** Whether legacy text-only lane overflow labels should be rendered. */
  readonly showOverflowLabels?: boolean;
  /** Whether the separator above the initial process row should be included. */
  readonly showInitialRowSeparator?: boolean;
  /** Whether the solid separator below the terminal row should be included. */
  readonly showTerminalRowSeparator?: boolean;
  /** Direction collapsed activity summaries grow relative to the row baseline. */
  readonly collapsedActivityDirection?: 'up' | 'down';
  /** Which subset of trace layers to build for React render stability. */
  readonly layerGroup?: TraceDeckLayerGroup;
};

type TraceDeckSelectedSameProcessDependencyDatum =
  | (TraceSameProcessDependencySource & {
      /** Exact visible same-process dependency ref used to resolve overlay geometry. */
      readonly dependencyRef: NonNullable<TraceSameProcessDependencySource['dependencyRef']>;
      /** Optional legacy selected-dependency direction; missing values render as incoming. */
      readonly selectedDirection?: TraceGraphSelectedSameProcessDependencySource['selectedDirection'];
    })
  | (TraceGraphSelectedSameProcessDependencySource & {
      /** Exact visible same-process dependency ref used to resolve overlay geometry. */
      readonly dependencyRef: NonNullable<
        TraceGraphSelectedSameProcessDependencySource['dependencyRef']
      >;
    });
const EMPTY_SELECTED_SAME_PROCESS_DEPENDENCY_OVERLAY_DATA: readonly TraceDeckSelectedSameProcessDependencyDatum[] =
  [];
const EMPTY_HOVERED_SPAN_OVERLAY_DATA: readonly TraceRenderSpan[] = [];
const EMPTY_CRITICAL_PATH_BLOCK_SOURCES: readonly TraceGraphPathBlockSource[] = [];
const EMPTY_CRITICAL_PATH_DEPENDENCY_SOURCES: readonly TraceGraphPathDependencySource[] = [];
const EMPTY_TRACE_EVENT_SOURCES: readonly TraceEventSource[] = [];
const EMPTY_TRACE_INSTANT_SOURCES: readonly TraceInstantSource[] = [];
const EMPTY_COUNTER_SPARKLINES: readonly CounterSparkline[] = [];
const EMPTY_TRACE_COUNTER_SOURCES: readonly TraceCounterSource[] = [];
const EMPTY_TRACE_RENDER_BINARY_ATTRIBUTE_DATA: TraceDeckBinaryAttributeData = {
  length: 0,
  attributes: {},
};
const EMPTY_CRITICAL_PATH_HIGHLIGHT_TRAIL: readonly {
  blockSource: TraceGraphPathBlockSource;
  age: number;
}[] = [];
const HIDDEN_EVENT_POSITION = [0, -1e6, 0] as [number, number, number];
const HIDDEN_EVENT_COLOR = [0, 0, 0, 0] as [number, number, number, number];
const EMPTY_COUNTER_SPARKLINE_PATH: [number, number, number][] = [];
const COMPARISON_OVERLAY_FALLBACK_POSITION: [number, number, number] = [0, 0, 0];
const COMPARISON_OVERLAY_FALLBACK_SIZE: [number, number] = [0, 0];
const COMPARISON_OVERLAY_FALLBACK_COLOR: [number, number, number, number] = [0, 0, 0, 0];
const COMPARISON_OVERLAY_LINE_WIDTH_PX = 2;

/** Returns inert geometry for comparison rows when binary attributes are absent. */
function getComparisonOverlayFallbackPosition(): [number, number, number] {
  return COMPARISON_OVERLAY_FALLBACK_POSITION;
}

/** Returns inert dimensions for comparison rows when binary attributes are absent. */
function getComparisonOverlayFallbackSize(): [number, number] {
  return COMPARISON_OVERLAY_FALLBACK_SIZE;
}

/** Returns a transparent color for comparison rows when binary attributes are absent. */
function getComparisonOverlayFallbackColor(): [number, number, number, number] {
  return COMPARISON_OVERLAY_FALLBACK_COLOR;
}

function getHiddenEventPosition(): [number, number, number] {
  return HIDDEN_EVENT_POSITION;
}

function getHiddenEventFillColor(): [number, number, number, number] {
  return HIDDEN_EVENT_COLOR;
}

function getHiddenEventRadius(): number {
  return 0;
}

function getGlobalEventRadius(): number {
  return OVERVIEW_EVENT_MARKER_RADIUS_PX;
}

function getTraceMarkerRadius(): number {
  return 4;
}

function getHiddenCounterSparklinePath(): [number, number, number][] {
  return EMPTY_COUNTER_SPARKLINE_PATH;
}

function getHiddenCounterSparklineColor(): [number, number, number, number] {
  return HIDDEN_EVENT_COLOR;
}

function getHiddenCounterSparklineWidth(): number {
  return 0;
}

function getCounterSparklinePath(item: CounterSparkline): [number, number, number][] {
  return item.path as [number, number, number][];
}

function getCounterSparklineColor(item: CounterSparkline): [number, number, number, number] {
  return [...item.color] as [number, number, number, number];
}

function getCounterSparklineWidth(): number {
  return 2;
}

function makeLayerId(prefix: string | undefined, id: string) {
  return prefix ? `${prefix}-${id}` : id;
}

export function buildDeckBackgroundLayersForTrace({
  processRows,
  traceLayout,
  layerIdPrefix,
  rankBackgroundColor,
  modelMatrix,
}: {
  processRows: ReadonlyArray<TraceLayoutRow>;
  traceLayout: Readonly<TraceLayout>;
  layerIdPrefix?: string;
  rankBackgroundColor?: Readonly<[number, number, number, number]>;
  modelMatrix?: Matrix4;
}) {
  return new PolygonLayer<TraceLayoutRow>({
    id: makeLayerId(layerIdPrefix, 'rank-background'),
    visible: Boolean(rankBackgroundColor),
    data: processRows,
    positionFormat: 'XY',
    getPolygon: (row) => {
      const rankLayout = getTraceLayoutProcessLayoutByRef(traceLayout, row.processRef);
      return rankLayout?.backgroundPolygonInfinite ?? [];
    },
    getFillColor: (rankBackgroundColor ?? HIDDEN_EVENT_COLOR) as [number, number, number, number],
    stroked: false,
    parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
    pickable: false,
    modelMatrix,
  });
}

/** Builds subtle horizontal row separators from precomputed trace layout geometry. */
export function buildDeckRowSeparatorLayerForTrace({
  traceLayout,
  layerIdPrefix,
  modelMatrix,
  color = RANK_ROW_SEPARATOR_COLOR,
  visible = true,
  showInitialSeparator = true,
  showTerminalSeparator = true,
}: {
  traceLayout: Readonly<TraceLayout>;
  layerIdPrefix?: string;
  modelMatrix?: Matrix4;
  /** RGBA color used by process-row separator lines. */
  color?: readonly [number, number, number, number];
  visible?: boolean;
  /** Whether the separator above the initial process row should be included. */
  showInitialSeparator?: boolean;
  /** Whether the solid separator below the terminal row should be included. */
  showTerminalSeparator?: boolean;
}) {
  const separatorRows = traceLayout.renderRows;
  const initialRow = separatorRows.find((row) =>
    getTraceLayoutProcessLayoutByRef(traceLayout, row.processRef),
  );
  const terminalRow = [...separatorRows]
    .reverse()
    .find((row) => getTraceLayoutProcessLayoutByRef(traceLayout, row.processRef));
  const getTraceTimeExtentSeparatorLine = (y: number | undefined): Float32Array => {
    const startX = Math.min(
      traceLayout.currentBounds[0]?.[0] ?? 0,
      -ROW_SEPARATOR_HORIZONTAL_EXTENT,
    );
    const endX = Math.max(traceLayout.currentBounds[1]?.[0] ?? 0, ROW_SEPARATOR_HORIZONTAL_EXTENT);
    if (
      !Number.isFinite(startX) ||
      !Number.isFinite(endX) ||
      typeof y !== 'number' ||
      !Number.isFinite(y)
    ) {
      return EMPTY_ROW_SEPARATOR_LINE;
    }
    return new Float32Array([startX, y, endX, y]);
  };
  const getTerminalSeparatorY = (
    rankLayout: Readonly<TraceLayout>['processLayouts'][number] | undefined,
  ) => {
    if (!rankLayout) {
      return undefined;
    }
    const polygon = rankLayout.backgroundPolygonInfinite;
    if (polygon.length >= 8) {
      const bottomY = Math.max(polygon[5]!, polygon[7]!);
      if (Number.isFinite(bottomY)) {
        return bottomY;
      }
    }
    return rankLayout.yOffset + rankLayout.yHeight;
  };
  const separatorData: RowSeparatorDatum[] = [
    ...separatorRows.flatMap((row) => {
      if (!showInitialSeparator && row === initialRow) {
        return [];
      }
      const rankLayout = getTraceLayoutProcessLayoutByRef(traceLayout, row.processRef);
      return [
        {
          row,
          edge: 'top' as const,
          isOuterBoundary: row === initialRow,
          path: getTraceTimeExtentSeparatorLine(rankLayout?.yOffset),
        },
      ];
    }),
    ...(terminalRow && showTerminalSeparator
      ? [
          {
            row: terminalRow,
            edge: 'bottom' as const,
            isOuterBoundary: true,
            path: getTraceTimeExtentSeparatorLine(
              getTerminalSeparatorY(
                getTraceLayoutProcessLayoutByRef(traceLayout, terminalRow.processRef),
              ),
            ),
          },
        ]
      : []),
  ];

  return new PathLayer<RowSeparatorDatum, PathStyleExtensionProps<RowSeparatorDatum>>({
    id: makeLayerId(layerIdPrefix, 'rank-row-separators'),
    visible,
    data: separatorData,
    positionFormat: 'XY',
    getPath: (datum) => datum.path,
    getColor: color,
    getWidth: RANK_ROW_SEPARATOR_WIDTH_PX,
    widthUnits: 'pixels',
    getDashArray: () => SOLID_ROW_SEPARATOR_DASH_ARRAY,
    dashJustified: false,
    extensions: [new PathStyleExtension({ dash: true })],
    pickable: false,
    parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
    modelMatrix,
  });
}

// Adapter boundary: functions in this file should translate prepared trace/deck scene data into
// deck.gl Layer instances. Avoid adding TraceGraph scans, TraceLayout rebuilds, geometry rebuilds,
// or React-hook-dependent caching here; compute those upstream in OSS trace/layout/scene helpers and
// pass columnar/preprojected data into these layer factories.

/** Returns base trace layers in their draw order. */
function buildBaseTraceLayers(layers: readonly (Layer | null | undefined)[]): Layer[] {
  return layers.filter((layer): layer is Layer => Boolean(layer));
}

/** Returns selection overlay trace layers in their draw order. */
function buildSelectionTraceLayers(layers: readonly (Layer | null | undefined)[]): Layer[] {
  return layers.filter((layer): layer is Layer => Boolean(layer));
}

/** Resolves only selected-span owners without scanning graph rows or materializing spans. */
function getSelectedSpanVisualTargets(
  selectedSpanRefs: readonly SpanRef[],
  traceLayout: Readonly<TraceLayout>,
): TraceSelectedSpanVisualTargets {
  if (selectedSpanRefs.length === 0) {
    return {
      spanRefs: EMPTY_SELECTED_SPAN_REFS,
      processRefs: EMPTY_SELECTED_PROCESS_REFS,
      threadRefs: EMPTY_SELECTED_THREAD_REFS,
    };
  }

  const spanRefs: SpanRef[] = [];
  const processRefs: ProcessRef[] = [];
  const threadRefs: ThreadRef[] = [];
  const seenProcessRefs = new Set<ProcessRef>();
  const seenThreadRefs = new Set<ThreadRef>();

  for (const spanRef of selectedSpanRefs) {
    const owners = traceLayout.traceGraph.getSpanOwnerRefs(spanRef);
    if (!owners || owners.processRef == null) {
      continue;
    }

    spanRefs.push(spanRef);
    if (!seenProcessRefs.has(owners.processRef)) {
      seenProcessRefs.add(owners.processRef);
      processRefs.push(owners.processRef);
    }
    if (owners.threadRef != null && !seenThreadRefs.has(owners.threadRef)) {
      seenThreadRefs.add(owners.threadRef);
      threadRefs.push(owners.threadRef);
    }
  }

  return { spanRefs, processRefs, threadRefs };
}

/** Shades selected process bands while preserving already-rendered span and grid pixels. */
function buildSelectedProcessBackgroundLayer({
  processRefs,
  traceLayout,
  layerIdPrefix,
  modelMatrix,
  color = TRACE_COLOR.SELECTED_PROCESS_BACKGROUND,
}: {
  /** Distinct graph-local process refs owning the current span selection. */
  processRefs: readonly ProcessRef[];
  /** Prepared trace layout containing the selected process background polygons. */
  traceLayout: Readonly<TraceLayout>;
  /** Optional id prefix identifying the graph that owns this selection layer. */
  layerIdPrefix?: string;
  /** Optional transform aligning process backgrounds with the current trace graph. */
  modelMatrix?: Matrix4;
  /** Theme color for the selected process wash. */
  color?: readonly [number, number, number, number];
}): Layer {
  return new PolygonLayer<ProcessRef>({
    id: makeLayerId(layerIdPrefix, 'selected-rank-background'),
    visible: processRefs.length > 0,
    data: processRefs,
    positionFormat: 'XY',
    getPolygon: (processRef) =>
      getTraceLayoutProcessLayoutByRef(traceLayout, processRef)?.backgroundPolygonInfinite ?? [],
    getFillColor: color,
    stroked: false,
    pickable: false,
    getPolygonOffset: null,
    parameters: {
      blend: true,
      depthWriteEnabled: false,
      depthCompare: 'less',
    },
    modelMatrix,
  });
}

/** Highlights the exact selected thread label when individual thread rows are displayed. */
function buildSelectedThreadLabelLayer({
  threadRefs,
  traceLayout,
  settings,
  layerIdPrefix,
  fontFamily,
}: {
  /** Distinct graph-local thread refs owning the current span selection. */
  threadRefs: readonly ThreadRef[];
  /** Prepared layout containing the exact selected thread-label positions. */
  traceLayout: Readonly<TraceLayout>;
  /** Viewer settings that determine whether thread rows are shown separately. */
  settings: TraceVisSettings;
  /** Optional id prefix identifying the graph that owns this selection layer. */
  layerIdPrefix?: string;
  /** CSS font stack shared with ordinary thread legend labels. */
  fontFamily: string;
}): Layer {
  const showThreadLabels = settings.trackAggregationMode === 'separate-threads';
  const fontSize = getLayoutDensityPreset(settings.layoutDensity).streamLabelFontSize;

  return new TextLayer<ThreadRef>({
    id: makeLayerId(layerIdPrefix, 'legend-selected-thread-label'),
    visible: showThreadLabels && threadRefs.length > 0,
    data: showThreadLabels ? threadRefs : EMPTY_SELECTED_THREAD_REFS,
    getPosition: (threadRef) => [0, getSelectedThreadLabelY(traceLayout, threadRef), 0],
    getPixelOffset: [LEGEND_STREAM_LABEL_LEFT_INSET_PX, 0],
    getText: (threadRef) => {
      const threadLayout = traceLayout.threadLayoutMapByRef.get(threadRef);
      const thread = traceLayout.traceGraph.getThreadSourceByRef(threadRef);
      const processLayout =
        thread == null
          ? undefined
          : getTraceLayoutProcessLayoutByRef(traceLayout, thread.processRef);
      return thread && threadLayout?.visible && processLayout?.isCollapsed !== true
        ? getTraceLegendThreadLabel(thread.name, threadLayout, thread.threadId).replace(
            /^[▸▾] /,
            '',
          )
        : '';
    },
    getTextAnchor: 'start',
    getAlignmentBaseline: 'center',
    getColor: TRACE_COLOR.THREAD_TEXT,
    getSize: fontSize / 16,
    sizeUnits: 'common',
    sizeMaxPixels: fontSize,
    wordBreak: 'break-word',
    maxWidth: 300,
    fontFamily,
    fontWeight: 500,
    background: true,
    getBackgroundColor: TRACE_COLOR.SELECTED_THREAD_LABEL_BACKGROUND,
    backgroundPadding: SELECTED_THREAD_LABEL_BACKGROUND_PADDING,
    backgroundBorderRadius: 3,
    pickable: false,
    parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
  });
}

/** Places a downward-pointing selection marker above each selected span's rendered start time. */
function buildSelectedSpanStartMarkerLayer({
  selectedSpanRefs,
  traceLayout,
  layerIdPrefix,
  modelMatrix,
  fontFamily,
}: {
  /** Graph-local selected span refs represented by time-axis markers. */
  selectedSpanRefs: readonly SpanRef[];
  /** Prepared layout used to project span starts into the current timeline. */
  traceLayout: Readonly<TraceLayout>;
  /** Optional id prefix identifying the graph that owns this selection layer. */
  layerIdPrefix?: string;
  /** Optional transform aligning the marker with a comparison graph's timeline. */
  modelMatrix?: Matrix4;
  /** CSS font stack used for the marker's triangle glyph. */
  fontFamily: string;
}): Layer {
  const hasSelectedSpans = selectedSpanRefs.length > 0;
  const geometryContext = hasSelectedSpans
    ? buildTraceLayoutGeometryDerivationContext(traceLayout)
    : undefined;
  const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
  const markerData = hasSelectedSpans
    ? selectedSpanRefs.map((selectedSpanRef) => ({
        selectedSpanRef,
        timeMs: traceLayout.traceGraph.getSpanStartTimeMs(selectedSpanRef) ?? 0,
        tooltip: SELECTED_SPAN_START_MARKER_TOOLTIP,
      }))
    : EMPTY_SELECTED_SPAN_START_MARKERS;

  return new TextLayer<SelectedSpanStartMarkerDatum>({
    id: makeLayerId(layerIdPrefix, 'header-selected-span-start'),
    visible: hasSelectedSpans,
    data: markerData,
    getPosition: ({ selectedSpanRef }) =>
      geometryContext &&
      fillTraceLayoutSpanGeometry({
        traceLayout,
        spanRef: selectedSpanRef,
        target: geometry,
        context: geometryContext,
      })
        ? [geometry.x1, SELECTED_SPAN_START_MARKER_Y]
        : HIDDEN_HOVERED_BLOCK_LABEL_POSITION,
    getText: () => '▼',
    getTextAnchor: 'middle',
    getAlignmentBaseline: 'bottom',
    getColor: TRACE_COLOR.SELECTED_SPAN_START_MARKER,
    getSize: SELECTED_SPAN_START_MARKER_SIZE_PX,
    sizeUnits: 'pixels',
    characterSet: TEXT_LAYER_CHARACTER_SET,
    fontFamily,
    fontWeight: 700,
    pickable: true,
    modelMatrix,
    parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
  });
}

/** Returns the same top-lane anchor used by the ordinary thread legend label. */
function getSelectedThreadLabelY(traceLayout: Readonly<TraceLayout>, threadRef: ThreadRef): number {
  const threadLayout = traceLayout.threadLayoutMapByRef.get(threadRef);
  if (!threadLayout) {
    return -1_000_000;
  }

  const laneYPositions = threadLayout.lanes?.laneYPositions;
  if (!laneYPositions || laneYPositions.length === 0) {
    return Number.isFinite(threadLayout.yPosition) ? threadLayout.yPosition : 0;
  }

  let minimumY = laneYPositions[0]!;
  for (let index = 1; index < laneYPositions.length; index += 1) {
    minimumY = Math.min(minimumY, laneYPositions[index]!);
  }
  return minimumY;
}

/** Builds selected same-process dependency line overlays without updating per-rank layers. */
function buildSelectedSameProcessDependencyOverlayLayer({
  selectedSameProcessDependencySourcesByProcessId,
  selectedDependencies,
  scene,
  traceLayout,
  settings,
  layerIdPrefix,
  modelMatrix,
}: {
  /** Selected dependency sources partitioned by process id when available. */
  selectedSameProcessDependencySourcesByProcessId?: Readonly<
    Partial<Record<string, readonly TraceGraphSelectedSameProcessDependencySource[]>>
  >;
  /** Flat selected dependency fallback sources. */
  selectedDependencies: readonly TraceSameProcessDependencySource[];
  /** Prepared graph scene carrying compact canonical-row RPC-routing bitsets. */
  scene: Readonly<TracePreparedGraphScene>;
  /** Prepared trace layout used to resolve selected dependency geometry. */
  traceLayout: Readonly<TraceLayout>;
  /** Trace viewer settings that choose selected dependency routing mode. */
  settings: TraceVisSettings;
  /** Optional id prefix identifying the graph/view that owns this overlay. */
  layerIdPrefix?: string;
  /** Optional transform applied to the trace scene. */
  modelMatrix?: Matrix4;
}): Layer {
  const data = getSelectedSameProcessDependencyOverlayData({
    selectedSameProcessDependencySourcesByProcessId,
    selectedDependencies,
  });
  const hasSelectedDependencies = data.length > 0;
  const geometryContext = hasSelectedDependencies
    ? buildTraceLayoutGeometryDerivationContext(traceLayout, settings)
    : undefined;
  const geometryUpdateTriggers = hasSelectedDependencies
    ? [traceLayout, settings.renderRpcDependenciesVertically]
    : EMPTY_LAYER_UPDATE_TRIGGERS;

  return new TraceSelectedSameProcessDependencyLayer<TraceDeckSelectedSameProcessDependencyDatum>({
    id: makeLayerId(layerIdPrefix, 'selected-same-process-dependency-overlays'),
    visible: hasSelectedDependencies,
    data,
    positionFormat: 'XY',
    getPath: (dependency) =>
      getTraceLayoutSelectedSameProcessDependencyGeometry({
        traceLayout,
        dependencyRef: dependency.dependencyRef,
        context: geometryContext,
      }) ?? [],
    getColor: (dependency) =>
      getSelectedSameProcessDependencyLineColor(
        dependency.waitTimeMs,
        dependency.selectedDirection,
      ),
    getMarkerColor: (dependency) =>
      getSelectedSameProcessDependencyLineColor(
        dependency.waitTimeMs,
        dependency.selectedDirection,
      ),
    getDirection: (dependency) =>
      dependency.bidirectional ? PathDirection.BOTH : PathDirection.FORWARD,
    getMarkerPlacements: (dependency) =>
      dependency.bidirectional
        ? BIDIRECTIONAL_DEPENDENCY_MARKER_PLACEMENTS
        : FORWARD_DEPENDENCY_MARKER_PLACEMENTS,
    getMarkerSize: [2, 1],
    getWidth: SELECTED_SAME_PROCESS_DEPENDENCY_LINE_WIDTH_PX,
    markerSizeScale: SELECTED_SAME_PROCESS_DEPENDENCY_LINE_WIDTH_PX * PATH_DEPENDENCY_MARKER_SIZE,
    widthUnits: 'pixels',
    pickable: true,
    mode: settings.lineRoutingMode === 'curve' ? 'arc' : 'line',
    getArcTilt: 90,
    getArcHeight:
      scene.verticalSameProcessDependencyRowBitsByProcessIndex ||
      settings.showDependencies === false
        ? (dependency) => {
            if ('preparedArcHeight' in dependency && dependency.preparedArcHeight != null) {
              return dependency.preparedArcHeight;
            }
            const dependencyRef = dependency.dependencyRef as SameProcessDependencyRef;
            const processIndex = getSameProcessDependencyRefProcessIndex(dependencyRef);
            const rowIndex = getSameProcessDependencyRefRowIndex(dependencyRef);
            const rowBits =
              scene.verticalSameProcessDependencyRowBitsByProcessIndex?.[processIndex];
            return ((rowBits?.[rowIndex >> 3] ?? 0) & (1 << (rowIndex & 7))) !== 0 ? 0 : 0.3;
          }
        : 0.3,
    rankIndex: 0,
    traceLayout,
    geometryContext,
    parameters: SELECTED_DEPENDENCY_OVERLAY_PARAMETERS,
    modelMatrix,
    updateTriggers: {
      getPath: geometryUpdateTriggers,
      getColor: geometryUpdateTriggers,
      getMarkerColor: geometryUpdateTriggers,
      getArcHeight: geometryUpdateTriggers,
    },
  });
}

/** Flattens selected same-process dependency sources to entries with visible dependency refs. */
function getSelectedSameProcessDependencyOverlayData({
  selectedSameProcessDependencySourcesByProcessId,
  selectedDependencies,
}: {
  /** Selected dependency sources partitioned by process id when available. */
  selectedSameProcessDependencySourcesByProcessId?: Readonly<
    Partial<Record<string, readonly TraceGraphSelectedSameProcessDependencySource[]>>
  >;
  /** Flat selected dependency fallback sources. */
  selectedDependencies: readonly TraceSameProcessDependencySource[];
}): readonly TraceDeckSelectedSameProcessDependencyDatum[] {
  if (selectedSameProcessDependencySourcesByProcessId) {
    const visibleSources: TraceDeckSelectedSameProcessDependencyDatum[] = [];
    for (const dependencies of Object.values(selectedSameProcessDependencySourcesByProcessId)) {
      for (const dependency of dependencies ?? []) {
        if (dependency.dependencyRef != null) {
          visibleSources.push(
            dependency as TraceGraphSelectedSameProcessDependencySource & {
              readonly dependencyRef: NonNullable<
                TraceGraphSelectedSameProcessDependencySource['dependencyRef']
              >;
            },
          );
        }
      }
    }
    if (visibleSources.length > 0) {
      return visibleSources;
    }
  }
  if (selectedDependencies.length === 0) {
    return EMPTY_SELECTED_SAME_PROCESS_DEPENDENCY_OVERLAY_DATA;
  }
  const visibleSources: TraceDeckSelectedSameProcessDependencyDatum[] = [];
  for (const dependency of selectedDependencies) {
    if (dependency.dependencyRef != null) {
      visibleSources.push(
        dependency as TraceSameProcessDependencySource & {
          readonly dependencyRef: NonNullable<TraceSameProcessDependencySource['dependencyRef']>;
        },
      );
    }
  }
  return visibleSources.length > 0
    ? visibleSources
    : EMPTY_SELECTED_SAME_PROCESS_DEPENDENCY_OVERLAY_DATA;
}

/** Builds a static selected-span outline without scheduling continuous full-canvas redraws. */
function buildSelectedSpanOverlayLayer({
  selectedSpanRefs,
  scene,
  layerIdPrefix,
  modelMatrix,
}: {
  /** Canonical selected span refs for this trace scene. */
  selectedSpanRefs: readonly SpanRef[];
  /** Prepared graph scene whose current layout owns selected-span geometry. */
  scene: Readonly<TracePreparedGraphScene>;
  /** Optional id prefix identifying the graph/view that owns this overlay. */
  layerIdPrefix?: string;
  /** Optional transform applied to the trace scene. */
  modelMatrix?: Matrix4;
}): Layer {
  const hasSelectedSpans = selectedSpanRefs.length > 0;
  const geometryUpdateTriggers = hasSelectedSpans ? [scene] : EMPTY_LAYER_UPDATE_TRIGGERS;
  const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
  const geometryContext = hasSelectedSpans
    ? buildTraceLayoutGeometryDerivationContext(scene.layout)
    : undefined;
  const fillSelectedSpanGeometry = (spanRef: SpanRef): boolean =>
    geometryContext != null &&
    fillTraceLayoutSpanGeometry({
      traceLayout: scene.layout,
      spanRef,
      target: geometry,
      context: geometryContext,
    });
  return new BlockLayer<SpanRef, { rankIndex: number }>({
    id: makeLayerId(layerIdPrefix, 'selected-block-overlays'),
    visible: hasSelectedSpans,
    data: selectedSpanRefs,
    positionFormat: 'XY',
    getPosition: (spanRef) =>
      fillSelectedSpanGeometry(spanRef) ? [geometry.x1, geometry.y1] : [0, 0],
    getSize: (spanRef) =>
      fillSelectedSpanGeometry(spanRef)
        ? [Math.max(0, geometry.x2 - geometry.x1), Math.max(0, geometry.y2 - geometry.y1)]
        : [0, 0],
    getFillColor: [0, 0, 0, 0],
    getLineColor: SELECTED_BLOCK_HIGHLIGHT_COLOR_IDLE,
    getLineWidth: SELECTED_BLOCK_HIGHLIGHT_LINE_WIDTH_PX,
    lineWidthUnits: 'pixels',
    strokeOffset: 0.5, // Center the outline on the block bounds.
    widthMinPixels: 0,
    heightMinPixels: 0,
    opacity: 1,
    pickable: false,
    parameters: SELECTED_BLOCK_HIGHLIGHT_PARAMETERS,
    modelMatrix,
    updateTriggers: {
      getPosition: geometryUpdateTriggers,
      getSize: geometryUpdateTriggers,
    },
    rankIndex: 0,
  });
}

/** Builds a static semantic comparison overlay from engine-prepared binary span geometry. */
function buildTraceComparisonOverlayLayer({
  scene,
  layerIdPrefix,
  modelMatrix,
}: {
  /** Prepared graph scene carrying optional role-local comparison geometry. */
  readonly scene: Readonly<TracePreparedGraphScene>;
  /** Optional id prefix identifying the graph that owns this overlay. */
  readonly layerIdPrefix?: string;
  /** Optional comparison transform applied to this graph scene. */
  readonly modelMatrix?: Matrix4;
}): Layer {
  const data = scene.comparisonOverlay?.data ?? EMPTY_TRACE_RENDER_BINARY_ATTRIBUTE_DATA;
  return new BlockLayer({
    id: makeLayerId(layerIdPrefix, 'comparison-visual-overlays'),
    visible: data.length > 0,
    data: data as never,
    positionFormat: 'XY',
    getPosition: getComparisonOverlayFallbackPosition,
    getSize: getComparisonOverlayFallbackSize,
    getFillColor: getComparisonOverlayFallbackColor,
    getLineColor: getComparisonOverlayFallbackColor,
    getLineWidth: COMPARISON_OVERLAY_LINE_WIDTH_PX,
    lineWidthUnits: 'pixels',
    strokeOffset: 0.5,
    widthMinPixels: 0,
    heightMinPixels: 0,
    pickable: false,
    parameters: SELECTED_BLOCK_HIGHLIGHT_PARAMETERS,
    modelMatrix,
  });
}

/** Builds the hovered-span fill and label overlays without changing per-rank base layers. */
function buildHoveredSpanOverlayLayers({
  outlinedSpanRefs,
  hoveredSpan,
  hoveredTopologySpanGroup,
  scene,
  layerIdPrefix,
  modelMatrix,
  onSpanClick,
  settings,
  colorScheme,
  fontFamily,
  outsideSpanLabelColor,
  onToggleTopologySpanGroup,
}: {
  /** Span refs whose selection outline requires extra above-label clearance. */
  outlinedSpanRefs: readonly SpanRef[];
  /** Hovered span payload and rank index from the current deck picking state. */
  hoveredSpan?: { rankIndex: number; block?: TraceRenderSpan } | null;
  /** Prepared topology group represented by the hovered span, when one exists. */
  hoveredTopologySpanGroup?: Readonly<TraceTopologySpanGroup>;
  /** Prepared graph scene whose current layout owns hovered-span geometry. */
  scene: Readonly<TracePreparedGraphScene>;
  /** Optional id prefix identifying the graph/view that owns this overlay. */
  layerIdPrefix?: string;
  /** Optional transform applied to the trace scene. */
  modelMatrix?: Matrix4;
  /** Click handler shared with base block layers. */
  onSpanClick: (info: PickingInfo, event?: { srcEvent?: { shiftKey?: boolean } }) => boolean | void;
  /** Trace settings used to match base span rendering. */
  settings: TraceVisSettings;
  /** Active trace color scheme used to preserve the base label contrast policy. */
  colorScheme: TraceColorScheme;
  /** CSS font stack used by the matching base span label. */
  fontFamily: string;
  /** Theme foreground for hovered labels outside span fills. */
  outsideSpanLabelColor?: readonly [number, number, number, number];
  /** Optional callback used by the foreground topology-group badge. */
  onToggleTopologySpanGroup?: (representativeSpanRef: SpanRef) => void;
}): Layer[] {
  const hoveredBlock = hoveredSpan?.block;
  const data = hoveredBlock ? [hoveredBlock] : EMPTY_HOVERED_SPAN_OVERLAY_DATA;
  const hasHoveredSpan = data.length > 0;
  const hoveredTopologySpanGroupData = hoveredTopologySpanGroup
    ? [
        {
          ...hoveredTopologySpanGroup,
          type: 'topology-span-group',
          traceGraph: scene.layout.traceGraph,
          colorScheme,
          traceSettings: settings,
        } satisfies TraceTopologySpanGroupPickingObject,
      ]
    : [];
  const geometryUpdateTriggers = hasHoveredSpan ? [scene] : EMPTY_LAYER_UPDATE_TRIGGERS;
  const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
  const geometryContext = hasHoveredSpan
    ? buildTraceLayoutGeometryDerivationContext(scene.layout)
    : undefined;
  const fillHoveredSpanGeometry = (spanRef: SpanRef): boolean =>
    geometryContext != null &&
    fillTraceLayoutSpanGeometry({
      traceLayout: scene.layout,
      spanRef,
      target: geometry,
      context: geometryContext,
    });
  const layoutDensityKey = settings.layoutDensity ?? 'comfortable';
  const { spanLabelFontSize, spanLabelPosition } = getLayoutDensityPreset(layoutDensityKey);
  const isInsideBlockText = spanLabelPosition === 'inside';
  const selectedLabelOffsetY =
    !isInsideBlockText && hoveredBlock && outlinedSpanRefs.includes(hoveredBlock.spanRef)
      ? -SELECTED_SPAN_BORDER_WIDTH_PX
      : 0;
  const blockNameTextSize = isInsideBlockText ? spanLabelFontSize : 10;
  const graphColorResolver = createTraceGraphColorResolver({
    traceGraph: scene.layout.traceGraph,
    colorScheme,
    settings,
    highlightedSpanRefs: undefined,
  });
  /** Returns the hovered label anchor from the same span geometry as the hover fill. */
  const getHoveredSpanLabelPosition = (span: TraceRenderSpan): [number, number] => {
    if (!fillHoveredSpanGeometry(span.spanRef)) {
      return HIDDEN_HOVERED_BLOCK_LABEL_POSITION;
    }
    return isInsideBlockText ? [geometry.x1, geometry.y1] : [geometry.x1, geometry.y1 + 0.025];
  };
  /** Returns the hovered label clip box matching the regular span-label policy. */
  const getHoveredSpanLabelContentBox = (
    span: TraceRenderSpan,
  ): [number, number, number, number] => {
    if (!fillHoveredSpanGeometry(span.spanRef)) {
      return [0, 0, 0, 0];
    }
    const width = Math.max(0, geometry.x2 - geometry.x1);
    return isInsideBlockText ? [0, -0.5, width, 2] : [0, -1, width, 2];
  };
  /** Returns the hovered label color without inheriting unrelated block-fade opacity. */
  const getHoveredSpanLabelColor = (span: TraceRenderSpan) =>
    !isInsideBlockText && outsideSpanLabelColor
      ? outsideSpanLabelColor
      : graphColorResolver.getSpanTextColor(
          span.spanRef,
          'any',
          isInsideBlockText ? 'inside' : 'outside',
        );
  /** Returns the foreground topology badge color. */
  const getHoveredTopologyLabelColor = (group: TraceTopologySpanGroupPickingObject) =>
    graphColorResolver.getSpanTextColor(
      group.representativeSpanRef,
      'any',
      isInsideBlockText ? 'inside' : 'outside',
    );

  const hoveredBlockOverlay = new BlockLayer<TraceRenderSpan, { rankIndex: number }>({
    id: makeLayerId(layerIdPrefix, 'hovered-block-overlay'),
    visible: hasHoveredSpan,
    data,
    positionFormat: 'XY',
    getPosition: (span) =>
      fillHoveredSpanGeometry(span.spanRef) ? [geometry.x1, geometry.y1] : [0, 0],
    getSize: (span) =>
      fillHoveredSpanGeometry(span.spanRef)
        ? [Math.max(0, geometry.x2 - geometry.x1), Math.max(0, geometry.y2 - geometry.y1)]
        : [0, 0],
    getFillColor: TRACE_COLOR.SPAN_FINISHED_FILL,
    getLineColor: TRACE_COLOR.SPAN_FINISHED_LINE,
    getLineWidth: HOVERED_BLOCK_HIGHLIGHT_LINE_WIDTH_PX,
    lineWidthUnits: 'pixels',
    widthMinPixels: settings.minSpanWidthPixels ?? DEFAULT_SPAN_WIDTH_MIN_PIXELS,
    heightMinPixels: 0,
    pickable: true,
    autoHighlight: true,
    highlightColor: TRACE_COLOR.SPAN_HIGHLIGHT as [number, number, number, number],
    parameters: {
      blend: false,
      depthWriteEnabled: false,
      depthCompare: 'always',
    },
    onClick: onSpanClick,
    modelMatrix,
    updateTriggers: {
      getPosition: geometryUpdateTriggers,
      getSize: geometryUpdateTriggers,
      getFillColor: EMPTY_LAYER_UPDATE_TRIGGERS,
      getLineColor: EMPTY_LAYER_UPDATE_TRIGGERS,
    },
    rankIndex: hoveredSpan?.rankIndex ?? 0,
  });

  const hoveredTopologyBadge = new TextLayer<TraceTopologySpanGroupPickingObject>({
    id: makeLayerId(layerIdPrefix, 'hovered-topology-span-group-expand-badges'),
    visible: hoveredTopologySpanGroupData.length > 0 && onToggleTopologySpanGroup != null,
    data: hoveredTopologySpanGroupData,
    modelMatrix,
    getPosition: (group) =>
      fillHoveredSpanGeometry(group.representativeSpanRef)
        ? [geometry.x1, (geometry.y1 + geometry.y2) / 2]
        : HIDDEN_HOVERED_BLOCK_LABEL_POSITION,
    getContentBox: (group) =>
      fillHoveredSpanGeometry(group.representativeSpanRef)
        ? [0, -2, geometry.x2 - geometry.x1, 4]
        : [0, 0, 0, 0],
    contentCutoffPixels: HOVERED_TOPOLOGY_BADGE_CUTOFF,
    getText: (group) => (group.isExpanded ? '-' : '+'),
    getColor: (group) => graphColorResolver.getSpanFillColor(group.representativeSpanRef, 'any'),
    getSize: HOVERED_TOPOLOGY_BADGE_TEXT_SIZE_PX,
    sizeUnits: 'pixels',
    getTextAnchor: 'start',
    getAlignmentBaseline: 'center',
    getPixelOffset: [TOPOLOGY_SPAN_GROUP_BADGE_LEFT_OFFSET_PX, 0],
    fontFamily,
    fontWeight: 600,
    background: true,
    getBackgroundColor: getHoveredTopologyLabelColor,
    backgroundPadding: HOVERED_TOPOLOGY_BADGE_PADDING,
    backgroundBorderRadius: 0,
    _subLayerProps: {
      background: {
        type: TopologySpanGroupBadgeBackgroundLayer,
      },
    },
    pickable: onToggleTopologySpanGroup != null,
    onClick: (info) => {
      const group = info.object;
      if (!group || !onToggleTopologySpanGroup) {
        return false;
      }
      onToggleTopologySpanGroup(group.representativeSpanRef);
      return true;
    },
    parameters: {
      blend: true,
      depthWriteEnabled: false,
      depthCompare: 'always',
    },
  });

  const hoveredBlockLabel = new TextLayer<TraceRenderSpan>({
    id: makeLayerId(layerIdPrefix, 'hovered-block-label'),
    visible: hasHoveredSpan,
    data,
    modelMatrix,
    updateTriggers: {
      getPosition: geometryUpdateTriggers,
      getContentBox: geometryUpdateTriggers,
      getText: [scene.layout.traceGraph],
      getColor: [colorScheme, settings, outsideSpanLabelColor],
    },
    getPosition: getHoveredSpanLabelPosition,
    getContentBox: getHoveredSpanLabelContentBox,
    contentCutoffPixels: isInsideBlockText ? [0, blockNameTextSize] : [56, blockNameTextSize],
    getText: (span) => {
      const spanName = scene.layout.traceGraph.getSpanName(span.spanRef) ?? '';
      return hoveredTopologySpanGroup
        ? `(${Math.max(0, hoveredTopologySpanGroup.representedSpanCount - 1)}) ${spanName}`
        : spanName;
    },
    getPixelOffset: hoveredTopologySpanGroup
      ? [
          onToggleTopologySpanGroup
            ? TOPOLOGY_SPAN_GROUP_BADGE_LEFT_OFFSET_PX +
              HOVERED_TOPOLOGY_BADGE_SIZE_PX +
              HOVERED_TOPOLOGY_BADGE_GAP_PX
            : 0,
          selectedLabelOffsetY,
        ]
      : isInsideBlockText
        ? [HOVERED_BLOCK_LABEL_LEFT_INSET_PX, 0]
        : [0, selectedLabelOffsetY],
    contentAlignHorizontal: 'start',
    getTextAnchor: 'start',
    getAlignmentBaseline: isInsideBlockText ? 'top' : 'bottom',
    getColor: getHoveredSpanLabelColor,
    getSize: blockNameTextSize,
    fontFamily,
    pickable: false,
    parameters: {
      blend: true,
      depthWriteEnabled: false,
      depthCompare: 'always',
    },
  });

  return [hoveredBlockOverlay, hoveredTopologyBadge, hoveredBlockLabel];
}

export function buildDeckLayersForTrace({
  scene,
  stepNum,
  selection,
  settings,
  handlers,
  colorScheme = DEFAULT_TRACE_COLOR_SCHEME,
  fontFamily = DEFAULT_TRACE_FONT_FAMILY,
  rowSeparatorColor = RANK_ROW_SEPARATOR_COLOR,
  selectedProcessBackgroundColor,
  outsideSpanLabelColor,
  showRowSeparators = !scene.layerIdPrefix?.startsWith('minimap'),
  showOverflowLabels = true,
  showInitialRowSeparator = true,
  showTerminalRowSeparator = true,
  collapsedActivityDirection = 'down',
  layerGroup = 'all',
}: BuildDeckLayersForTraceParams): Layer[] {
  const {
    layout: traceLayout,
    rows: processRows,
    crossProcessDependencyRefs,
    binaryCrossProcessDependencyLineData,
    verticalCrossProcessDependencyFlags,
    layerIdPrefix,
    rankBackgroundColor,
    modelMatrix,
  } = scene;
  const {
    hoveredSpan,
    selectedSpanRefs = EMPTY_SELECTED_SPAN_REFS,
    outlinedSpanRefs,
    selectedCrossProcessDependencies = EMPTY_SELECTED_CROSS_PROCESS_DEPENDENCIES,
    selectedDependencies = EMPTY_SELECTED_SAME_PROCESS_DEPENDENCIES,
    selectedCrossProcessDependencySources,
    selectedSameProcessDependencySourcesByProcessId,
    highlightedSpanRefs,
    blockFadeHighlightedSpanRefs,
    blockFadeOpacityMultiplier,
  } = selection ?? {};
  const { onSpanClick, onToggleProcess, onToggleTopologySpanGroup } = handlers;
  const shouldBuildBaseLayers = layerGroup !== 'selection';
  const shouldBuildSelectionLayers = layerGroup !== 'base';
  // Batching moves activity before the process layers. Preserve interleaved painter/picking
  // order when an upward or custom summary can reach an earlier process's content.
  const useSharedCollapsedActivity =
    scene.collapsedActivityData === null ||
    (scene.collapsedActivityData != null &&
      (collapsedActivityDirection === 'up'
        ? scene.collapsedActivityData.canBatchUpward
        : scene.collapsedActivityData.canBatchDownward));
  const hoveredTopologySpanGroup =
    !shouldBuildSelectionLayers || hoveredSpan?.block == null
      ? undefined
      : scene.topologySpanGroupByRepresentativeSpanRef?.get(hoveredSpan.block.spanRef);
  const buildStartTime = performance.now();
  traceLog.probe(1, 'deck-trace-layers buildDeckLayersForTrace start', {
    layerIdPrefix: layerIdPrefix ?? '',
    processRowCount: processRows.length,
    totalSpanCount: processRows.reduce(
      (sum, row) => sum + (row.binaryBlockData?.data.length ?? 0),
      0,
    ),
    totalSameProcessDependencyCount: processRows.reduce(
      (sum, row) => sum + (row.binaryDependencyLineData?.data.length ?? 0),
      0,
    ),
    crossProcessDependencyCount:
      binaryCrossProcessDependencyLineData?.data.length ?? crossProcessDependencyRefs.length,
    selectedSpanCount: selectedSpanRefs.length,
    selectedSameProcessDependencyCount: selectedDependencies.length,
    selectedCrossProcessDependencyCount: selectedCrossProcessDependencies.length,
  })();
  const stableSelectedSpanRefs =
    selectedSpanRefs.length > 0 ? selectedSpanRefs : EMPTY_SELECTED_SPAN_REFS;
  const stableOutlinedSpanRefs =
    outlinedSpanRefs == null
      ? stableSelectedSpanRefs
      : outlinedSpanRefs.length > 0
        ? outlinedSpanRefs
        : EMPTY_SELECTED_SPAN_REFS;
  const selectedSpanVisualTargets = shouldBuildSelectionLayers
    ? getSelectedSpanVisualTargets(stableSelectedSpanRefs, traceLayout)
    : undefined;
  const stableSelectedDependencies =
    selectedDependencies.length > 0
      ? shouldBuildSelectionLayers
        ? prepareTraceLegacySelectedSameProcessDependencyRouting({
            traceLayout,
            settings,
            sources: selectedDependencies,
          })
        : selectedDependencies
      : EMPTY_SELECTED_SAME_PROCESS_DEPENDENCIES;
  const stableSelectedCrossProcessDependencies =
    selectedCrossProcessDependencies.length > 0
      ? selectedCrossProcessDependencies
      : EMPTY_SELECTED_CROSS_PROCESS_DEPENDENCIES;
  const rankLayers = shouldBuildBaseLayers
    ? processRows.map(
        ({
          row,
          binaryBlockData,
          spanLabelGlyphBudget: preparedSpanLabelGlyphBudget,
          binaryDependencyLineData,
          collapsedActivityIntervals,
          overflowLabels,
          topologySpanGroups,
        }) => {
          if (binaryBlockData == null || binaryDependencyLineData == null) {
            throw new Error(
              'Foreground trace process rows require prepared binary block and dependency data.',
            );
          }
          const { threads, rankIndex, processId, rankNum, isCollapsed } = row;
          const rankLayout = getTraceLayoutProcessLayoutByRef(traceLayout, row.processRef);
          const effectiveIsCollapsed = rankLayout ? rankLayout.isCollapsed === true : isCollapsed;
          const layerThreads = getTraceLayerThreadsForRow({ processId, settings, threads });
          const spanLabelGlyphBudget = effectiveIsCollapsed
            ? 0
            : (preparedSpanLabelGlyphBudget ?? DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET);
          return new TraceProcessLayer({
            id: makeLayerId(layerIdPrefix, `rank-${processId}`),
            data: binaryBlockData.data,
            threads: layerThreads,
            binaryBlockData,
            binaryDependencyLineData,
            selectedSpanRefs: EMPTY_SELECTED_SPAN_REFS,
            outlinedLabelSpanRefs: stableOutlinedSpanRefs,
            selectedDependencies: EMPTY_SELECTED_SAME_PROCESS_DEPENDENCIES,
            rankIndex,
            processId,
            processName: row.name,
            rankNum,
            rankProcessRef: row.processRef,
            stepNum,
            onSpanClick,
            hoveredSpan: undefined,
            modelMatrix,
            settings,
            traceLayout,
            colorScheme,
            fontFamily,
            outsideSpanLabelColor,
            highlightedSpanRefs,
            blockFadeHighlightedSpanRefs,
            blockFadeOpacityMultiplier,
            rankBackgroundColor,
            isCollapsed: effectiveIsCollapsed,
            spanLabelPlacement: 'start',
            spanLabelGlyphBudget,
            updateTrigger: settings.trackAggregationMode === 'combine-threads' ? 1 : 0,
            collapsedActivityDirection,
            // Ordinary prepared scenes share one resource owner. Preserve legacy or overlapping
            // scene order without drawing the same activity through both paths.
            collapsedActivityIntervals: useSharedCollapsedActivity
              ? undefined
              : collapsedActivityIntervals,
            overflowLabels: showOverflowLabels
              ? overflowLabels
              : EMPTY_TRACE_LAYOUT_OVERFLOW_LABELS,
            topologySpanGroups,
            onToggleProcess,
            onToggleTopologySpanGroup,
          });
        },
      )
    : [];

  const selectedCrossProcessDependencyOverlaySources =
    selectedCrossProcessDependencySources ?? stableSelectedCrossProcessDependencies;
  const crossLayer = shouldBuildBaseLayers
    ? new TraceCrossProcessDependencyLayer({
        id: makeLayerId(layerIdPrefix, 'cross-rank-dependencies'),
        visible: settings.showCrossProcessDependencies,
        // traceGraph,
        colorScheme,
        crossProcessDependencyRefs,
        binaryCrossProcessDependencyLineData,
        verticalCrossProcessDependencyFlags,
        selectedCrossProcessDependencies: EMPTY_SELECTED_CROSS_PROCESS_DEPENDENCIES,
        settings,
        traceLayout,
        modelMatrix,
      })
    : null;
  const selectedCrossLayer = shouldBuildSelectionLayers
    ? new TraceCrossProcessDependencyLayer({
        id: makeLayerId(layerIdPrefix, 'cross-rank-dependency-selection'),
        colorScheme,
        crossProcessDependencyRefs: EMPTY_CROSS_PROCESS_DEPENDENCY_REFS,
        verticalCrossProcessDependencyFlags,
        selectedCrossProcessDependencies: selectedCrossProcessDependencyOverlaySources,
        settings,
        traceLayout,
        modelMatrix,
      })
    : null;
  const selectedSpanOverlayLayer = shouldBuildSelectionLayers
    ? buildSelectedSpanOverlayLayer({
        selectedSpanRefs: stableOutlinedSpanRefs,
        scene,
        layerIdPrefix,
        modelMatrix,
      })
    : null;
  const comparisonOverlayLayer = shouldBuildBaseLayers
    ? buildTraceComparisonOverlayLayer({ scene, layerIdPrefix, modelMatrix })
    : null;
  const selectedProcessBackgroundLayer = selectedSpanVisualTargets
    ? buildSelectedProcessBackgroundLayer({
        processRefs: selectedSpanVisualTargets.processRefs,
        traceLayout,
        layerIdPrefix,
        modelMatrix,
        color: selectedProcessBackgroundColor,
      })
    : null;
  const selectedThreadLabelLayer = selectedSpanVisualTargets
    ? buildSelectedThreadLabelLayer({
        threadRefs: selectedSpanVisualTargets.threadRefs,
        traceLayout,
        settings,
        layerIdPrefix,
        fontFamily,
      })
    : null;
  const selectedSpanStartMarkerLayer = selectedSpanVisualTargets
    ? buildSelectedSpanStartMarkerLayer({
        selectedSpanRefs: selectedSpanVisualTargets.spanRefs,
        traceLayout,
        layerIdPrefix,
        modelMatrix,
        fontFamily,
      })
    : null;
  const hoveredSpanOverlayLayers = shouldBuildSelectionLayers
    ? buildHoveredSpanOverlayLayers({
        outlinedSpanRefs: stableOutlinedSpanRefs,
        hoveredSpan,
        hoveredTopologySpanGroup,
        scene,
        layerIdPrefix,
        modelMatrix,
        onSpanClick,
        settings,
        colorScheme,
        fontFamily,
        outsideSpanLabelColor,
        onToggleTopologySpanGroup,
      })
    : [];
  const selectedSameProcessDependencyOverlayLayer = shouldBuildSelectionLayers
    ? buildSelectedSameProcessDependencyOverlayLayer({
        selectedSameProcessDependencySourcesByProcessId,
        selectedDependencies: stableSelectedDependencies,
        scene,
        traceLayout,
        settings,
        layerIdPrefix,
        modelMatrix,
      })
    : null;
  const rowSeparatorLayer = shouldBuildBaseLayers
    ? buildDeckRowSeparatorLayerForTrace({
        traceLayout,
        layerIdPrefix,
        modelMatrix,
        color: rowSeparatorColor,
        visible: showRowSeparators,
        showInitialSeparator: showInitialRowSeparator,
        showTerminalSeparator: showTerminalRowSeparator,
      })
    : null;

  logDeckLayerConstructionProbe({
    buildStartTime,
    crossProcessDependencyCount:
      binaryCrossProcessDependencyLineData?.data.length ?? crossProcessDependencyRefs.length,
    layerIdPrefix,
    processRowCount: processRows.length,
    rankLayerCount: rankLayers.length,
    selectedCrossProcessDependencyCount: selectedCrossProcessDependencyOverlaySources.length,
    selectedSameProcessDependencyProcessCount: selectedSameProcessDependencySourcesByProcessId
      ? Object.keys(selectedSameProcessDependencySourcesByProcessId).length
      : 0,
    selectedSpanCount: stableSelectedSpanRefs.length,
    totalSameProcessDependencyCount: processRows.reduce(
      (sum, row) => sum + (row.binaryDependencyLineData?.data.length ?? 0),
      0,
    ),
    totalSpanCount: processRows.reduce(
      (sum, row) => sum + (row.binaryBlockData?.data.length ?? 0),
      0,
    ),
  });

  // Keep base cross-rank edges behind spans so dense dependency fields do not obscure span bodies.
  // Selected cross-rank edges remain in the foreground selection layer below.
  const baseTraceLayers = buildBaseTraceLayers([
    crossLayer,
    shouldBuildBaseLayers
      ? buildTraceCollapsedActivityLayer({
          activity: useSharedCollapsedActivity ? scene.collapsedActivityData : null,
          layerIdPrefix,
          modelMatrix,
          direction: collapsedActivityDirection,
          settings,
          highlightedSpanRefs,
          onToggleProcess,
        })
      : null,
    ...rankLayers,
    comparisonOverlayLayer,
    rowSeparatorLayer,
  ]);
  const selectionTraceLayers = buildSelectionTraceLayers([
    selectedProcessBackgroundLayer,
    selectedThreadLabelLayer,
    selectedSpanStartMarkerLayer,
    ...hoveredSpanOverlayLayers,
    selectedSpanOverlayLayer,
    selectedSameProcessDependencyOverlayLayer,
    selectedCrossLayer,
  ]);

  return [...baseTraceLayers, ...selectionTraceLayers];
}

/**
 * Builds the lightweight minimap/process-summary activity layer from precomputed binary data.
 */
export function buildDeckLayerForTraceProcessActivitySummary({
  data,
  layerIdPrefix,
  modelMatrix,
  onProcessClick,
}: {
  /** Binary process activity rectangles projected by TraceViewState. */
  data: TraceDeckBinaryProcessActivityData | undefined;
  /** Optional deck layer id prefix for compare/minimap variants. */
  layerIdPrefix?: string;
  /** Optional model matrix that positions this graph relative to the primary graph. */
  modelMatrix?: Matrix4;
  /** Callback fired when one process activity summary interval is clicked. */
  onProcessClick?: (row: TraceLayoutRow) => void;
}): Layer[] {
  const summaryData = data?.data ?? EMPTY_TRACE_RENDER_BINARY_ATTRIBUTE_DATA;
  const hasSummaryData = summaryData.length > 0;

  return [
    new BlockLayer({
      id: makeLayerId(layerIdPrefix, 'process-activity-summary'),
      visible: hasSummaryData,
      data: summaryData as never,
      modelMatrix,
      positionFormat: 'XY',
      getPosition: () => [0, 0, 0],
      getSize: [0, 0],
      getFillColor: TRACE_COLOR.SPAN_FINISHED_FILL,
      getLineColor: [0, 0, 0, 0],
      getLineWidth: 0,
      heightMinPixels: 1,
      widthMinPixels: 0.75,
      pickable: true,
      onClick: onProcessClick
        ? ({ index }: PickingInfo) => {
            const processRowIndex =
              typeof index === 'number' ? data?.processRowIndices[index] : undefined;
            const processRow =
              typeof processRowIndex === 'number' ? data?.processRows[processRowIndex] : undefined;
            if (!processRow) {
              return false;
            }
            onProcessClick(processRow);
            return true;
          }
        : undefined,
      parameters: {
        blend: true,
        depthWriteEnabled: false,
        depthCompare: 'always',
      },
    }),
  ];
}

/**
 * Emits one compact probe for foreground TraceGraph deck-layer construction.
 */
function logDeckLayerConstructionProbe(params: {
  /** Timestamp captured before layer construction starts. */
  buildStartTime: number;
  /** Number of visible cross-process dependencies passed to the cross-process-dependency layer. */
  crossProcessDependencyCount: number;
  /** Optional id prefix identifying the graph/view that owns these layers. */
  layerIdPrefix: string | undefined;
  /** Number of rendered process rows passed to rank layers. */
  processRowCount: number;
  /** Number of TraceProcessLayer instances constructed. */
  rankLayerCount: number;
  /** Number of selected cross-process dependencies passed to the selection layer. */
  selectedCrossProcessDependencyCount: number;
  /** Number of process rows with selected same-process dependency overlays. */
  selectedSameProcessDependencyProcessCount: number;
  /** Number of selected span refs passed to row layers. */
  selectedSpanCount: number;
  /** Number of visible same-process dependencies passed to row layers. */
  totalSameProcessDependencyCount: number;
  /** Number of visible spans passed to row layers. */
  totalSpanCount: number;
}): void {
  traceLog.probe(1, 'deck-trace-layers buildDeckLayersForTrace done', {
    layerIdPrefix: params.layerIdPrefix ?? '',
    processRowCount: params.processRowCount,
    rankLayerCount: params.rankLayerCount,
    totalSpanCount: params.totalSpanCount,
    totalSameProcessDependencyCount: params.totalSameProcessDependencyCount,
    crossProcessDependencyCount: params.crossProcessDependencyCount,
    selectedSpanCount: params.selectedSpanCount,
    selectedCrossProcessDependencyCount: params.selectedCrossProcessDependencyCount,
    selectedSameProcessDependencyProcessCount: params.selectedSameProcessDependencyProcessCount,
    durationMs: performance.now() - params.buildStartTime,
  })();
}

export function buildDeckLayerForCriticalPath({
  pathBlockSources,
  pathDependencySources,
  pathHighlightTrail,
  pathHighlightSpanRefs,
  pathHighlightTrailLength,
  onSpanClick,
  traceLayout,
  settings,
  colorScheme = DEFAULT_TRACE_COLOR_SCHEME,
  highlightedSpanRefs,
  layerIdPrefix,
  modelMatrix,
}: {
  pathBlockSources: readonly TraceGraphPathBlockSource[];
  pathDependencySources: readonly TraceGraphPathDependencySource[];
  pathHighlightSpanRefs?: ReadonlySet<SpanRef>;
  pathHighlightTrail?: { blockSource: TraceGraphPathBlockSource; age: number }[];
  pathHighlightTrailLength: number;
  onSpanClick: (info: PickingInfo) => boolean | void;

  traceLayout: Readonly<TraceLayout>;
  settings: TraceVisSettings;
  colorScheme?: TraceColorScheme;
  highlightedSpanRefs?: ReadonlySet<SpanRef>;
  layerIdPrefix?: string;
  modelMatrix?: Matrix4;
}): Layer {
  return new TracePathLayer({
    id: makeLayerId(layerIdPrefix, 'critical-path'),
    visible:
      pathBlockSources.length > 0 ||
      pathDependencySources.length > 0 ||
      Boolean(pathHighlightTrail?.length),
    blockSources:
      pathBlockSources.length > 0 ? pathBlockSources : EMPTY_CRITICAL_PATH_BLOCK_SOURCES,
    dependencySources:
      pathDependencySources.length > 0
        ? pathDependencySources
        : EMPTY_CRITICAL_PATH_DEPENDENCY_SOURCES,
    settings,
    colorScheme,
    onSpanClick,
    modelMatrix,
    rankIndex: -1,
    traceLayout,
    highlightedSpanRefs,
    highlightedPathSpanRefs: pathHighlightSpanRefs,
    pathHighlightTrail:
      pathHighlightTrail && pathHighlightTrail.length > 0
        ? pathHighlightTrail
        : EMPTY_CRITICAL_PATH_HIGHLIGHT_TRAIL,
    pathHighlightTrailLength,
  });
}

export function buildDeckLayersForInstantsAndCounter({
  settings,
  layerIdPrefix,
  modelMatrix,
  derivedData,
}: {
  settings: TraceVisSettings;
  layerIdPrefix?: string;
  modelMatrix?: Matrix4;
  /** Snapshot-owned event, instant, and counter projections for this graph. */
  derivedData: DerivedTraceData;
}): Layer[] {
  const layers: Layer[] = [];

  const {
    positionMap: eventPositionMap,
    colorMap: eventColorMap,
    visibleEvents,
  } = derivedData.globalEvents;
  const eventData =
    settings.showGlobalEvents && visibleEvents.length > 0
      ? visibleEvents
      : EMPTY_TRACE_EVENT_SOURCES;
  const hasEventData = eventData.length > 0;
  const eventUpdateTriggers = hasEventData
    ? [eventPositionMap, eventColorMap]
    : EMPTY_LAYER_UPDATE_TRIGGERS;
  layers.push(
    new ScatterplotLayer<TraceEventSource>({
      id: makeLayerId(layerIdPrefix, 'trace-global-events'),
      data: eventData,
      visible: Boolean(settings.showGlobalEvents && hasEventData),
      positionFormat: 'XY',
      getPosition: hasEventData
        ? (event) => eventPositionMap.get(event.eventRef) ?? HIDDEN_EVENT_POSITION
        : getHiddenEventPosition,
      getFillColor: hasEventData
        ? (event) => {
            const color = eventColorMap.get(event.eventRef) ?? DEFAULT_COUNTER_COLOR;
            return [...color] as [number, number, number, number];
          }
        : getHiddenEventFillColor,
      getRadius: hasEventData ? getGlobalEventRadius : getHiddenEventRadius,
      radiusUnits: 'pixels',
      radiusMinPixels: 3,
      pickable: hasEventData,
      modelMatrix,
      parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
      updateTriggers: {
        getPosition: eventUpdateTriggers,
        getFillColor: eventUpdateTriggers,
        getRadius: hasEventData ? [OVERVIEW_EVENT_MARKER_RADIUS_PX] : EMPTY_LAYER_UPDATE_TRIGGERS,
      },
    }),
  );

  // instant layers
  const {
    positionMap: instantPositionMap,
    colorMap: instantColorMap,
    visibleInstants,
  } = derivedData.instants;
  const instantData =
    settings.showInstants && visibleInstants.length > 0
      ? visibleInstants
      : EMPTY_TRACE_INSTANT_SOURCES;
  const hasInstantData = instantData.length > 0;
  const instantUpdateTriggers = hasInstantData
    ? [instantPositionMap, instantColorMap]
    : EMPTY_LAYER_UPDATE_TRIGGERS;

  layers.push(
    new ScatterplotLayer<TraceInstantSource>({
      id: makeLayerId(layerIdPrefix, 'trace-instants'),
      data: instantData,
      visible: Boolean(settings.showInstants && hasInstantData),
      positionFormat: 'XY',
      getPosition: hasInstantData
        ? (instant) => instantPositionMap.get(instant.instantRef) ?? HIDDEN_EVENT_POSITION
        : getHiddenEventPosition,
      getFillColor: hasInstantData
        ? (instant) => {
            const color = instantColorMap.get(instant.instantRef) ?? DEFAULT_INSTANT_COLOR;
            return [...color] as [number, number, number, number];
          }
        : getHiddenEventFillColor,
      getRadius: hasInstantData ? getTraceMarkerRadius : getHiddenEventRadius,
      radiusUnits: 'pixels',
      radiusMinPixels: 3,
      pickable: hasInstantData,
      modelMatrix,
      parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
      updateTriggers: {
        getPosition: instantUpdateTriggers,
        getFillColor: instantUpdateTriggers,
        getRadius: hasInstantData ? [4] : EMPTY_LAYER_UPDATE_TRIGGERS,
      },
    }),
  );

  // counter layers
  const {
    colorMap: counterColorMap,
    counterPoints,
    positionMap: counterPositionMap,
    sparklineData,
  } = derivedData.counters;
  const sparklineLayerData =
    settings.showCounters && sparklineData.length > 0 ? sparklineData : EMPTY_COUNTER_SPARKLINES;
  const counterPointLayerData =
    settings.showCounters && counterPoints.length > 0 ? counterPoints : EMPTY_TRACE_COUNTER_SOURCES;
  const hasSparklineData = sparklineLayerData.length > 0;
  const hasCounterPointData = counterPointLayerData.length > 0;
  const sparklineUpdateTriggers = hasSparklineData
    ? [sparklineLayerData]
    : EMPTY_LAYER_UPDATE_TRIGGERS;
  const counterPointUpdateTriggers = hasCounterPointData
    ? [counterPositionMap, counterColorMap]
    : EMPTY_LAYER_UPDATE_TRIGGERS;
  layers.push(
    new PathLayer<CounterSparkline>({
      id: makeLayerId(layerIdPrefix, 'trace-counter-sparklines'),
      data: sparklineLayerData,
      visible: Boolean(settings.showCounters && hasSparklineData),
      positionFormat: 'XY',
      getPath: hasSparklineData ? getCounterSparklinePath : getHiddenCounterSparklinePath,
      getColor: hasSparklineData ? getCounterSparklineColor : getHiddenCounterSparklineColor,
      widthUnits: 'pixels',
      getWidth: hasSparklineData ? getCounterSparklineWidth : getHiddenCounterSparklineWidth,
      pickable: false,
      modelMatrix,
      parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
      updateTriggers: {
        getPath: sparklineUpdateTriggers,
        getColor: sparklineUpdateTriggers,
        getWidth: EMPTY_LAYER_UPDATE_TRIGGERS,
      },
    }),

    new ScatterplotLayer<TraceCounterSource>({
      id: makeLayerId(layerIdPrefix, 'trace-counter-points'),
      data: counterPointLayerData,
      visible: Boolean(settings.showCounters && hasCounterPointData),
      positionFormat: 'XY',
      getPosition: hasCounterPointData
        ? (counter) => counterPositionMap.get(counter.counterRef) ?? HIDDEN_EVENT_POSITION
        : getHiddenEventPosition,
      getFillColor: hasCounterPointData
        ? (counter) => {
            const color = counterColorMap.get(counter.counterRef) ?? DEFAULT_COUNTER_COLOR;
            return [...color] as [number, number, number, number];
          }
        : getHiddenEventFillColor,
      getRadius: hasCounterPointData ? getTraceMarkerRadius : getHiddenEventRadius,
      radiusUnits: 'pixels',
      radiusMinPixels: 3,
      pickable: hasCounterPointData,
      modelMatrix,
      parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
      updateTriggers: {
        getPosition: counterPointUpdateTriggers,
        getFillColor: counterPointUpdateTriggers,
        getRadius: hasCounterPointData ? [4] : EMPTY_LAYER_UPDATE_TRIGGERS,
      },
    }),
  );
  return layers;
}

export function buildDeckLayersForLegend({
  processRows,
  processInfoMap,
  processNamePrefixMap,
  graphName,
  renderProcessLabels = true,
  onProcessInfoClick,
  onToggleStream,
  traceLayout,
  settings,
  colorScheme,
  fontFamily = DEFAULT_TRACE_FONT_FAMILY,
  threadTextColor = TRACE_COLOR.THREAD_TEXT,
  layerIdPrefix,
}: {
  processRows: ReadonlyArray<TraceLayoutRow>;
  /** Extra per-process information keyed by trace process id. */
  processInfoMap: Record<string, TraceProcessInfo>;
  processNamePrefixMap?: Readonly<Record<string, string>>;
  graphName?: string;
  /** Whether process names are rendered by the deck legend instead of an HTML widget. */
  renderProcessLabels?: boolean;
  /** Callback fired when a process-info node label is clicked. */
  onProcessInfoClick?: (processId: string, processInfo?: TraceProcessInfo) => void;
  /** Callback fired when a thread legend label should toggle lane collapse. */
  onToggleStream?: (threadId: TraceThreadId, stream: TraceThread, threadRef: ThreadRef) => void;
  traceLayout: Readonly<TraceLayout>;
  settings: TraceVisSettings;
  colorScheme?: TraceColorScheme;
  /** CSS font stack used by legend text labels. */
  fontFamily?: string;
  /** RGBA color used by thread labels in the legend. */
  threadTextColor?: readonly [number, number, number, number];
  layerIdPrefix?: string;
  /**
   * Accepted for compatibility with timeline layer builders but intentionally ignored.
   * Legend X anchors stay fixed in the legend viewport while comparison transforms move timelines.
   */
  modelMatrix?: Matrix4;
}): Layer[] {
  void colorScheme;
  const legendLayers = processRows.flatMap((row) => {
    const { processId, processRef, threads, threadRefs, rankIndex, isCollapsed } = row;
    const rankLayout = getTraceLayoutProcessLayoutByRef(traceLayout, processRef);
    const effectiveIsCollapsed = rankLayout ? rankLayout.isCollapsed === true : isCollapsed;
    const legendThreads = getTraceLayerThreadsForRow({ processId, settings, threads });
    return new TraceLegendLayer({
      id: makeLayerId(layerIdPrefix, `legend-${processId}`),
      threads: legendThreads,
      traceLayout,
      settings,
      rankLabel: getLegendRankLabel({
        row,
        processNamePrefixMap,
        graphName,
      }),
      nodeNameLabel: String(processInfoMap?.[processId]?.node_name ?? ''),
      // modelMatrix: new Matrix4().translate([0, (maxRank - rankIndex) * rankSpacing, 0]),
      rankIndex,
      rankProcessRef: processRef,
      threadRefs,
      onToggleStream: onToggleStream,
      isCollapsed: effectiveIsCollapsed,
      fontFamily,
      threadTextColor,
    });
  });

  const hasNodeNameLabels = processRows.some(({ processId }) =>
    Boolean(processInfoMap[processId]?.node_name),
  );
  const nodeNameLabels = new TextLayer<TraceLayoutRow>({
    id: makeLayerId(layerIdPrefix, `legend-rank-node-name`),
    visible: hasNodeNameLabels,
    data: processRows,
    getPosition: (row) => {
      const rankLayout = getTraceLayoutProcessLayoutByRef(traceLayout, row.processRef);
      const labelY = getRankLabelRenderY(rankLayout);
      return [0, labelY, 0];
    },
    getText: ({ processId }) => {
      return String(processInfoMap?.[processId]?.node_name ?? '');
    },
    getTextAnchor: 'end',
    getAlignmentBaseline: 'center',
    getColor: [255, 255, 255, 255],
    getSize: 8,
    sizeUnits: 'pixels',
    sizeMaxPixels: 10,
    wordBreak: 'break-word',
    maxWidth: 350,
    fontFamily,
    fontWeight: 400,
    pickable: true,
    getPixelOffset: [LEGEND_LABEL_ANCHOR_X_PX - NODENAME_BACKGROUND_PADDING[0], 2],
    updateTriggers: {
      getPosition: [traceLayout],
    },

    onClick: ({ object }) => {
      const { processId } = object as TraceLayoutRow;
      if (processId) {
        onProcessInfoClick?.(processId, processInfoMap?.[processId]);
        return true;
      }
      return false;
    },

    // Badge styling
    background: true,
    getBackgroundColor: NODENAME_BACKGROUND_COLOR, // Solid green background
    backgroundPadding: NODENAME_BACKGROUND_PADDING, // Horizontal and vertical padding
    backgroundBorderRadius: 6,
    parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
  });

  const rankLabels = new TextLayer<TraceLayoutRow>({
    id: makeLayerId(layerIdPrefix, `legend-rank-label`),
    visible: renderProcessLabels,
    data: processRows,
    getPosition: (row) => {
      const rankLayout = getTraceLayoutProcessLayoutByRef(traceLayout, row.processRef);
      const labelY = getRankLabelRenderY(rankLayout);
      return [0, labelY, 0];
    },
    getText: (row) => {
      return getLegendRankLabel({
        row,
        processNamePrefixMap,
        graphName,
      });
    },
    getTextAnchor: 'start',
    getAlignmentBaseline: 'center',
    getColor: TRACE_COLOR.THREAD_TEXT,
    getPixelOffset: hasNodeNameLabels
      ? [LEGEND_LABEL_ANCHOR_X_PX + RANK_LABEL_BACKGROUND_PADDING[0], 3]
      : [32, 3],
    getSize: RANK_LABEL_SIZE / 8, // Starts shrinking at zoom <= 3
    sizeUnits: 'common',
    sizeMinPixels: RANK_LABEL_SIZE / 2,
    sizeMaxPixels: RANK_LABEL_SIZE,
    characterSet: TEXT_LAYER_CHARACTER_SET,
    fontFamily,
    fontWeight: 500,
    wordBreak: 'break-word',
    background: true,
    getBackgroundColor: RANK_LABEL_BACKGROUND_COLOR,
    backgroundPadding: RANK_LABEL_BACKGROUND_PADDING,
    pickable: true,
    updateTriggers: {
      getPosition: [traceLayout],
      getText: [processRows, traceLayout],
      getClipRect: [processRows],
    },
    parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
  });

  const globalEventRow = traceLayout.globalEventRow;
  const globalEventLabelLayer = new TextLayer<{ label: string }>({
    id: makeLayerId(layerIdPrefix, 'legend-global-event-label'),
    visible: Boolean(settings.showGlobalEvents && globalEventRow),
    data: [{ label: GLOBAL_EVENT_LABEL }],
    getPosition: () => [0, globalEventRow?.yPosition ?? 0, 0],
    getText: (datum) => datum.label,
    getTextAnchor: 'start',
    getAlignmentBaseline: 'center',
    getColor: TRACE_COLOR.THREAD_TEXT,
    getPixelOffset: hasNodeNameLabels
      ? [LEGEND_LABEL_ANCHOR_X_PX + RANK_LABEL_BACKGROUND_PADDING[0], 0]
      : [32, 0],
    getSize: RANK_LABEL_SIZE / 8,
    sizeUnits: 'common',
    sizeMinPixels: RANK_LABEL_SIZE / 2,
    sizeMaxPixels: RANK_LABEL_SIZE,
    characterSet: TEXT_LAYER_CHARACTER_SET,
    fontFamily,
    fontWeight: 500,
    wordBreak: 'break-word',
    background: true,
    getBackgroundColor: RANK_LABEL_BACKGROUND_COLOR,
    backgroundPadding: RANK_LABEL_BACKGROUND_PADDING,
    pickable: false,
    parameters: { depthWriteEnabled: false, depthCompare: 'always' },
    updateTriggers: {
      getPosition: [globalEventRow],
    },
  });

  return [...legendLayers, nodeNameLabels, rankLabels, globalEventLabelLayer];
}

/**
 * Measures every process, node, and thread label to estimate the initial legend width.
 * Uses one detached canvas per preparation pass, with a text heuristic for headless hosts.
 * No trace spans are traversed and no measurement state is retained after this call.
 */
export function estimateLegendViewWidth({
  processRows,
  processInfoMap,
  processNamePrefixMap,
  graphName,
  fontFamily = DEFAULT_TRACE_FONT_FAMILY,
  settings,
  traceLayout,
}: {
  /** Prepared process rows whose labels will be rendered in the legend. */
  processRows: ReadonlyArray<TraceLayoutRow>;
  /** Extra per-process information containing optional node-name badges. */
  processInfoMap: Readonly<Record<string, TraceProcessInfo>>;
  /** Optional per-process suffixes appended to rank labels. */
  processNamePrefixMap?: Readonly<Record<string, string>>;
  /** Optional graph name appended to rank labels. */
  graphName?: string;
  /** CSS font stack used by the rendered labels. */
  fontFamily?: string;
  /** Settings determining thread font size and aggregation. */
  settings?: TraceVisSettings;
  /** Prepared layout used to include thread lane indicators in measurement. */
  traceLayout?: Readonly<TraceLayout>;
}): number {
  if (processRows.length === 0) return LEGEND_LABEL_ANCHOR_X_PX;

  const context =
    typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  const measure = (label: string, fontSize: number, fontWeight = 500): number => {
    if (!context) return estimateTextLabelWidth(label, fontSize);
    context.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    return context.measureText(label).width;
  };
  const threadFontSize = settings
    ? getLayoutDensityPreset(settings.layoutDensity).streamLabelFontSize
    : 11;
  let preferredWidth = 0;
  for (const row of processRows) {
    // Reserve only the leading disclosure/drag gutter and text padding, not trailing actions.
    preferredWidth = Math.max(
      preferredWidth,
      measure(getLegendRankLabel({ row, processNamePrefixMap, graphName }), 11, 600) + 44,
    );
    const nodeName = processInfoMap[row.processId]?.node_name;
    if (nodeName) preferredWidth = Math.max(preferredWidth, measure(String(nodeName), 8) + 16);
    const threads = settings
      ? getTraceLayerThreadsForRow({ processId: row.processId, settings, threads: row.threads })
      : row.threads;
    for (let index = 0; index < threads.length; index++) {
      const thread = threads[index]!;
      const threadRef = row.threadRefs[index];
      const threadLayout =
        threadRef == null ? undefined : traceLayout?.threadLayoutMapByRef.get(threadRef);
      const label = getTraceLegendThreadLabel(thread.name, threadLayout, thread.threadId);
      // The disclosure icon occupies the fixed inset, not the rendered text width.
      // Match TraceLegendLayer's text accessor so folding does not enlarge the estimate.
      const renderedLabel = (threadLayout?.lanes?.laneCount ?? 0) > 1 ? label.slice(2) : label;
      preferredWidth = Math.max(
        preferredWidth,
        measure(renderedLabel, threadFontSize) + LEGEND_STREAM_LABEL_LEFT_INSET_PX + 8,
      );
    }
  }
  return Math.ceil(preferredWidth);
}

/** Returns the rendered process-label Y anchor inside the process band. */
function getRankLabelRenderY(
  rankLayout: Readonly<TraceLayout>['processLayouts'][number] | undefined,
) {
  return rankLayout?.labelY ?? 0;
}

/** Returns the process label string shared by legend estimation and deck text layers. */
function getLegendRankLabel({
  row,
  processNamePrefixMap,
  graphName,
}: {
  row: Pick<TraceLayoutRow, 'name' | 'processId'>;
  processNamePrefixMap?: Readonly<Record<string, string>>;
  graphName?: string;
}): string {
  const rankSuffix = processNamePrefixMap?.[row.processId] ?? graphName;
  const rankLabel = row.name?.trim() ? row.name : row.processId;
  return rankSuffix ? `${rankLabel} - ${rankSuffix}` : rankLabel;
}

/** Returns row threads that deck.gl layers need without forwarding every logical thread in combined rows. */
function getTraceLayerThreadsForRow(params: {
  /** Process id used to own a synthetic combined-thread label. */
  processId: string;
  /** Current trace settings. */
  settings: TraceVisSettings;
  /** Source row threads. */
  threads: readonly TraceThread[];
}): readonly TraceThread[] {
  if (params.settings.trackAggregationMode !== 'combine-threads') {
    return params.threads;
  }

  /*
   * Combine-threads renders one visual row per process. Forwarding tens of thousands of logical
   * source threads into every foreground and legend layer makes layer diffing and bounds work scale
   * with logical thread count even though the deck layers only need the single combined row.
   */
  return [
    {
      type: 'trace-thread',
      name: COMBINED_THREAD_LABEL,
      threadId: SYNTHETIC_LEGEND_THREAD_ID,
      processId: params.processId,
    } satisfies TraceThread,
  ];
}

export function buildDeckLayersForTimeMeasure({
  timeMeasureRange,
  layerIdPrefix,
  timeMeasureSelection,
  activeBoundaryColor = TRACE_COLOR.RESIZE_FOCUS,
  boundaryColor = TRACE_COLOR.THREAD_TEXT,
  previewBoundaryColor = TRACE_COLOR.DEPENDENCY_LINE,
  labelColor,
  labelBackgroundColor,
  fontFamily = DEFAULT_TRACE_FONT_FAMILY,
}: {
  timeMeasureRange: { startTimeMs: number; endTimeMs: number } | null;
  /** Renderer-owned, widget-independent provisional measurement interaction state. */
  timeMeasureSelection?: TimeMeasureLayerSelectionState;
  layerIdPrefix?: string;
  /** Theme-owned color used for the hovered or actively resized boundary. */
  activeBoundaryColor?: TraceDeckColor;
  /** Theme-owned color for committed measurement lines and ticks. */
  boundaryColor?: TraceDeckColor;
  /** Theme-owned color for the moving measurement cursor. */
  previewBoundaryColor?: TraceDeckColor;
  /** Optional app-owned duration-label text color. */
  labelColor?: TraceDeckColor;
  /** Optional app-owned duration-label fill color. */
  labelBackgroundColor?: TraceDeckColor;
  /** CSS font stack used by the time-measure overlay. */
  fontFamily?: string;
}): Layer[] {
  const visible = Boolean(timeMeasureRange || timeMeasureSelection);
  return [
    new TimeMeasureLayer({
      id: makeLayerId(layerIdPrefix, 'header-time-measure'),
      fontFamily,
      fontSize: 10,
      activeBoundaryColor,
      boundaryColor,
      previewBoundaryColor,
      labelColor,
      labelBackgroundColor,
      layerIdPrefix,
      timeMeasureRange,
      selectionState: timeMeasureSelection,
      visible,
      yMin: 0,
      yMax: 1e6,
    }),
  ];
}

/** Builds minimap pin + hairline layers for selected and hovered spans. */
export function buildDeckLayersForMinimapSpanIndicators({
  indicators = EMPTY_MINIMAP_SPAN_INDICATORS,
  bounds,
  layerIdPrefix,
  modelMatrix,
  fontFamily = DEFAULT_TRACE_FONT_FAMILY,
}: {
  /** Preprojected minimap span indicators to render. */
  indicators?: readonly TracePreparedMinimapSpanIndicator[];
  /** Minimap bounds used to make each indicator hairline span the activity area. */
  bounds: Bounds | TraceLayoutBounds;
  /** Optional deck layer id prefix for compare/minimap variants. */
  layerIdPrefix?: string;
  /** Optional transform aligning the indicator with minimap activity layers. */
  modelMatrix?: Matrix4;
  /** CSS font stack used by minimap indicator text. */
  fontFamily?: string;
}): Layer[] {
  const hasIndicators = indicators.length > 0;
  const minY = Math.min(bounds[0][1], bounds[1][1]);
  const maxY = Math.max(bounds[0][1], bounds[1][1]);
  const lineData: MinimapSpanIndicatorLineDatum[] = indicators.map((indicator) => ({
    indicator,
    path: [
      [indicator.x, minY],
      [indicator.x, maxY],
    ],
  }));
  const whiskerData: MinimapSpanIndicatorWhiskerDatum[] = indicators.flatMap((indicator) =>
    buildMinimapSpanIndicatorWhiskerPaths(indicator).map((path) => ({ indicator, path })),
  );
  const whiskerCapData: MinimapSpanIndicatorWhiskerCapDatum[] = indicators.flatMap((indicator) =>
    buildMinimapSpanIndicatorWhiskerCaps(indicator),
  );

  return [
    new PathLayer<MinimapSpanIndicatorLineDatum>({
      id: makeLayerId(layerIdPrefix, 'minimap-span-indicator-hairlines'),
      visible: hasIndicators,
      data: lineData,
      positionFormat: 'XY',
      getPath: (datum) => datum.path,
      getColor: (datum) => getMinimapSpanIndicatorBlackLineColor(datum.indicator),
      getWidth: () => MINIMAP_SELECTED_SPAN_INDICATOR_LINE_WIDTH_PX,
      widthUnits: 'pixels',
      pickable: false,
      modelMatrix,
      parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
    }),
    new ScatterplotLayer<TracePreparedMinimapSpanIndicator>({
      id: makeLayerId(layerIdPrefix, 'minimap-span-indicator-top-caps'),
      visible: hasIndicators,
      data: indicators,
      positionFormat: 'XY',
      getPosition: (indicator) => [indicator.x, minY],
      getRadius: () => MINIMAP_SELECTED_SPAN_INDICATOR_TOP_CAP_RADIUS_PX,
      radiusUnits: 'pixels',
      stroked: true,
      getLineColor: (indicator) => getMinimapSpanIndicatorDotLineColor(indicator),
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: 1,
      getFillColor: (indicator) => getMinimapSpanIndicatorBlackFillColor(indicator),
      pickable: false,
      modelMatrix,
      parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
    }),
    new PathLayer<MinimapSpanIndicatorWhiskerDatum>({
      id: makeLayerId(layerIdPrefix, 'minimap-span-indicator-whiskers'),
      visible: hasIndicators,
      data: whiskerData,
      positionFormat: 'XY',
      getPath: (datum) => datum.path,
      getColor: (datum) => getMinimapSpanIndicatorBlackLineColor(datum.indicator),
      getWidth: () => MINIMAP_SELECTED_SPAN_INDICATOR_WHISKER_WIDTH_PX,
      widthUnits: 'pixels',
      pickable: false,
      modelMatrix,
      parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
    }),
    new TextLayer<MinimapSpanIndicatorWhiskerCapDatum>({
      id: makeLayerId(layerIdPrefix, 'minimap-span-indicator-whisker-caps'),
      visible: hasIndicators,
      data: whiskerCapData,
      getPosition: (datum) => [datum.x, datum.indicator.y],
      getText: () => '|',
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
      getColor: (datum) => getMinimapSpanIndicatorBlackLineColor(datum.indicator),
      getSize: MINIMAP_SELECTED_SPAN_INDICATOR_WHISKER_CAP_HEIGHT_PX,
      sizeUnits: 'pixels',
      characterSet: TEXT_LAYER_CHARACTER_SET,
      fontFamily,
      fontWeight: 700,
      pickable: false,
      modelMatrix,
      parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
    }),
    new ScatterplotLayer<TracePreparedMinimapSpanIndicator>({
      id: makeLayerId(layerIdPrefix, 'minimap-span-indicator-dot-rings'),
      visible: hasIndicators,
      data: indicators,
      positionFormat: 'XY',
      getPosition: (indicator) => [indicator.x, indicator.y],
      getRadius: (indicator) =>
        indicator.kind === 'selected'
          ? MINIMAP_SELECTED_SPAN_INDICATOR_RING_RADIUS_PX
          : MINIMAP_SELECTED_SPAN_INDICATOR_HOVER_RING_RADIUS_PX,
      radiusUnits: 'pixels',
      filled: false,
      stroked: true,
      getLineColor: (indicator) => getMinimapSpanIndicatorRingColor(indicator),
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: MINIMAP_SELECTED_SPAN_INDICATOR_RING_LINE_WIDTH_PX,
      pickable: false,
      modelMatrix,
      parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
    }),
    new ScatterplotLayer<TracePreparedMinimapSpanIndicator>({
      id: makeLayerId(layerIdPrefix, 'minimap-span-indicator-dots'),
      visible: hasIndicators,
      data: indicators,
      positionFormat: 'XY',
      getPosition: (indicator) => [indicator.x, indicator.y],
      getRadius: (indicator) =>
        indicator.kind === 'selected'
          ? MINIMAP_SELECTED_SPAN_INDICATOR_DOT_RADIUS_PX
          : MINIMAP_SELECTED_SPAN_INDICATOR_HOVER_DOT_RADIUS_PX,
      radiusUnits: 'pixels',
      stroked: true,
      getLineColor: (indicator) => getMinimapSpanIndicatorDotLineColor(indicator),
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: 1.5,
      getFillColor: (indicator) => getMinimapSpanIndicatorBlackFillColor(indicator),
      pickable: false,
      modelMatrix,
      parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
    }),
  ];
}

/** Returns the horizontal whisker path for a minimap span duration marker. */
function buildMinimapSpanIndicatorWhiskerPaths(
  indicator: TracePreparedMinimapSpanIndicator,
): [number, number][][] {
  const range = getMinimapSpanIndicatorWhiskerRange(indicator);
  if (!range) {
    return [];
  }

  return [
    [
      [range.startX, indicator.y],
      [range.endX, indicator.y],
    ],
  ];
}

/** Returns pixel-sized whisker book-end cap inputs for a minimap span duration marker. */
function buildMinimapSpanIndicatorWhiskerCaps(
  indicator: TracePreparedMinimapSpanIndicator,
): MinimapSpanIndicatorWhiskerCapDatum[] {
  const range = getMinimapSpanIndicatorWhiskerRange(indicator);
  if (!range) {
    return [];
  }

  return [
    { indicator, x: range.startX },
    { indicator, x: range.endX },
  ];
}

/** Returns sorted whisker X bounds when the marker has a visible duration. */
function getMinimapSpanIndicatorWhiskerRange(
  indicator: TracePreparedMinimapSpanIndicator,
): { startX: number; endX: number } | null {
  const startX = Math.min(indicator.startX, indicator.endX);
  const endX = Math.max(indicator.startX, indicator.endX);
  if (!Number.isFinite(startX) || !Number.isFinite(endX) || endX <= startX) {
    return null;
  }

  return { startX, endX };
}

export function buildDeckLayersForGrid({
  minTimeMs,
  maxTimeMs,
  horizontalBounds,
  formatTick,
  layerIdPrefix,
  fontFamily = DEFAULT_TRACE_FONT_FAMILY,
  textColor = [0, 0, 0, 255] as const,
  gridColor = [0, 0, 0, 60] as const,
  axisLineColor = RANK_ROW_SEPARATOR_COLOR,
}: {
  minTimeMs: number;
  maxTimeMs: number;
  /** Bounds of all rendered graph content after comparison transforms. */
  horizontalBounds?: Bounds;
  formatTick?: TimeAxisTickFormatter;
  layerIdPrefix?: string;
  /** CSS font stack used by time-grid labels. */
  fontFamily?: string;
  /** RGBA color used by time-grid labels. */
  textColor?: readonly [number, number, number, number];
  /** RGBA color used by time-grid lines. */
  gridColor?: readonly [number, number, number, number];
  /** RGBA color used by the main timeline baseline. */
  axisLineColor?: readonly [number, number, number, number];
}): Layer[] {
  const headerAxisMinX = Math.min(minTimeMs, -ROW_SEPARATOR_HORIZONTAL_EXTENT);
  const horizontalMinX = Math.min(
    horizontalBounds?.[0][0] ?? minTimeMs,
    horizontalBounds?.[1][0] ?? minTimeMs,
  );
  const horizontalMaxX = Math.max(
    horizontalBounds?.[0][0] ?? maxTimeMs,
    horizontalBounds?.[1][0] ?? maxTimeMs,
  );
  const horizontalSpan = Math.max(horizontalMaxX - horizontalMinX, 0);
  // Extend by the full rendered range so the fixed line still covers the controller's
  // screen-space navigation margins, including transformed comparison traces.
  const mainTopAxisPath = new Float32Array([
    Math.min(horizontalMinX - horizontalSpan, -ROW_SEPARATOR_HORIZONTAL_EXTENT),
    0,
    Math.max(horizontalMaxX + horizontalSpan, ROW_SEPARATOR_HORIZONTAL_EXTENT),
    0,
  ]);
  return [
    new TimeAxisLayer({
      id: makeLayerId(layerIdPrefix, 'header-time-axis'),
      mode: 'duration',
      formatTick,
      // Deck's default layer-index polygon offset pulls later layers toward the camera on WebGL.
      // Keep this layer on the span plane so the v9 depth comparison above can reject it.
      getPolygonOffset: null,
      modelMatrix: HEADER_TIME_AXIS_MODEL_MATRIX,
      minX: minTimeMs,
      maxX: maxTimeMs,
      minY: 0,
      maxY: 1e6,
      tickCount: 5,
      minorTickCount: 2,
      minorGridOpacity: 0.2,
      fontFamily,
      fontSize: 10,
      coverage: 3,
      labelY: -4,
      textColor: toTimeAxisColor(textColor),
      gridColor: toTimeAxisColor(gridColor),
      parameters: HEADER_TIME_AXIS_OCCLUSION_PARAMETERS,
      _subLayerProps: {
        'axis-line': {
          parameters: HEADER_TIME_AXIS_OCCLUSION_PARAMETERS,
          // Draw through the fixed left navigation padding without generating pre-trace ticks.
          getSourcePosition: () => [headerAxisMinX, 0],
          updateTriggers: {
            getSourcePosition: [headerAxisMinX],
          },
        },
        'tick-marks': {
          parameters: HEADER_TIME_AXIS_OCCLUSION_PARAMETERS,
        },
        'tick-labels': {
          parameters: HEADER_TIME_AXIS_OCCLUSION_PARAMETERS,
          lineHeight: 1.5,
          getPixelOffset: getHeaderTimeAxisLabelPixelOffset,
        },
      },
    }),
    new PathLayer<Float32Array>({
      id: makeLayerId(layerIdPrefix, 'main-top-axis-line'),
      data: [mainTopAxisPath],
      positionFormat: 'XY',
      getPath: (path) => path,
      getColor: axisLineColor,
      getWidth: RANK_ROW_SEPARATOR_WIDTH_PX,
      widthUnits: 'pixels',
      pickable: false,
      parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
    }),
  ];
}

function getMinimapSpanIndicatorLineColor(
  indicator: TracePreparedMinimapSpanIndicator,
): readonly [number, number, number, number] {
  if (indicator.lineColor) {
    return indicator.lineColor;
  }
  return indicator.kind === 'selected' ? [37, 99, 235, 170] : [96, 165, 250, 120];
}

/** Returns the black vertical hairline color for a minimap span indicator. */
function getMinimapSpanIndicatorBlackLineColor(
  indicator: TracePreparedMinimapSpanIndicator,
): readonly [number, number, number, number] {
  return indicator.kind === 'selected' ? [0, 0, 0, 210] : [0, 0, 0, 145];
}

/** Returns the black cap and central dot fill color for a minimap span indicator. */
function getMinimapSpanIndicatorBlackFillColor(
  indicator: TracePreparedMinimapSpanIndicator,
): readonly [number, number, number, number] {
  return indicator.kind === 'selected' ? [0, 0, 0, 245] : [0, 0, 0, 205];
}

/** Returns the row-dot ring color, preserving the span hue while keeping the ring visible. */
function getMinimapSpanIndicatorRingColor(
  indicator: TracePreparedMinimapSpanIndicator,
): readonly [number, number, number, number] {
  const lineColor = getMinimapSpanIndicatorLineColor(indicator);
  return indicator.kind === 'selected'
    ? [lineColor[0], lineColor[1], lineColor[2], Math.max(lineColor[3], 220)]
    : [lineColor[0], lineColor[1], lineColor[2], Math.max(lineColor[3], 150)];
}

function getMinimapSpanIndicatorDotLineColor(
  indicator: TracePreparedMinimapSpanIndicator,
): readonly [number, number, number, number] {
  return indicator.kind === 'selected' ? [255, 255, 255, 245] : [255, 255, 255, 210];
}

/**
 * Builds matching vertical time-anchor lines for the main timeline and minimap.
 */
export function buildDeckLayersForTimeAnchor(params: {
  /** Caller-owned anchor marker, or null when no anchor should be rendered. */
  marker: {
    /** Stable marker identifier used by deck.gl diffing. */
    readonly id: string;
    /** Absolute anchor timestamp in milliseconds. */
    readonly timeMs: number;
    /** Optional tooltip payload surfaced by shared hover handling. */
    readonly tooltip?: unknown;
    /** Optional RGBA line color override. */
    readonly lineColor?: readonly [number, number, number, number];
  } | null;
  /** Absolute trace origin subtracted from the marker timestamp. */
  originTimeMs: number;
  /** Main timeline bounds that determine the line's vertical extent. */
  mainBounds: Bounds;
  /** Minimap bounds that determine the line's vertical extent. */
  overviewBounds: Bounds;
}): Layer[] {
  const { marker, originTimeMs, mainBounds, overviewBounds } = params;
  if (!marker || !Number.isFinite(marker.timeMs) || !Number.isFinite(originTimeMs)) {
    return [];
  }

  const x = marker.timeMs - originTimeMs;
  const buildLineDatum = (bounds: Bounds): TimeAnchorLineDatum => ({
    ...marker,
    path: [
      [x, bounds[0][1] - TIME_ANCHOR_VERTICAL_EXTENSION],
      [x, bounds[1][1] + TIME_ANCHOR_VERTICAL_EXTENSION],
    ],
  });
  const mainLineData = [buildLineDatum(mainBounds)];
  const overviewLineData = [buildLineDatum(overviewBounds)];
  const buildLayer = (id: string, data: TimeAnchorLineDatum[]) =>
    new PathLayer<TimeAnchorLineDatum, PathStyleExtensionProps<TimeAnchorLineDatum>>({
      id,
      data,
      getPath: (datum) => datum.path,
      getColor: (datum) => datum.lineColor ?? TRACE_COLOR.TIME_ANCHOR,
      getWidth: 2,
      widthUnits: 'pixels',
      widthMinPixels: 2,
      getDashArray: TIME_ANCHOR_DASH_ARRAY,
      dashJustified: false,
      extensions: [new PathStyleExtension({ dash: true })],
      pickable: true,
      parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
    });

  return [
    buildLayer('trace-time-anchor', mainLineData),
    buildLayer('minimap-time-anchor', overviewLineData),
  ];
}

export function buildOverviewLayers(params: {
  /** Data bounds used to position overview trace content and event markers. */
  bounds: Bounds;
  /** Optional visible bounds used by viewport-level axes, grids, and shading. */
  displayBounds?: Bounds;
  highlightViewportId: string;
  loadedContentBounds?: Readonly<{ minX: number; maxX: number }>;
  highlightViewportOffsetX?: number;
  formatTick?: TimeAxisTickFormatter;
  /** CSS font stack used by overview labels. */
  fontFamily?: string;
  /** RGBA color used by overview time-grid labels. */
  textColor?: readonly [number, number, number, number];
  /** RGBA color used by overview time-grid lines. */
  gridColor?: readonly [number, number, number, number];
  /** RGBA color used by the overview time-axis baseline. */
  axisLineColor?: readonly [number, number, number, number];
  eventMarkers?: ReadonlyArray<{
    id: string;
    x: number;
    radiusScale?: number;
    fillColor?: readonly [number, number, number, number];
    lineColor?: readonly [number, number, number, number];
    object: unknown;
  }>;
}): Layer[] {
  const {
    highlightViewportId,
    bounds,
    displayBounds = bounds,
    loadedContentBounds,
    highlightViewportOffsetX = 0,
    formatTick,
    fontFamily = DEFAULT_TRACE_FONT_FAMILY,
    textColor = [0, 0, 0, 255] as const,
    gridColor = [0, 0, 0, 60] as const,
    axisLineColor = [0, 0, 0, 90] as const,
    eventMarkers = [],
  } = params;
  const unloadedIntervalData = buildOverviewUnloadedIntervalData(
    displayBounds,
    loadedContentBounds,
  );
  const overviewMarkerData: OverviewEventMarkerDatum[] = eventMarkers.map((marker) => ({
    ...marker,
    y: bounds[0][1] + (bounds[1][1] - bounds[0][1]) * OVERVIEW_EVENT_MARKER_Y_FRACTION,
  }));
  const gridLayer = new TimeAxisLayer({
    id: 'minimap-time-grids',
    mode: 'duration',
    axisLine: false,
    tickLabels: true,
    formatTick,
    minX: displayBounds[0][0],
    maxX: displayBounds[1][0],
    minY: displayBounds[0][1],
    maxY: displayBounds[1][1],
    tickCount: 5,
    minorTickCount: 0,
    fontFamily,
    fontSize: 10,
    coverage: 3,
    labelY:
      displayBounds[0][1] +
      (displayBounds[1][1] - displayBounds[0][1]) * OVERVIEW_AXIS_LABEL_TOP_MARGIN_FRACTION,
    textColor: toTimeAxisColor(textColor),
    gridColor: toTimeAxisColor(gridColor),
  });
  const axisPath: [number, number][] = [
    [displayBounds[0][0], displayBounds[0][1]],
    [displayBounds[1][0], displayBounds[0][1]],
  ];
  const axisLayer = new PathLayer<[number, number][]>({
    id: 'minimap-time-axis',
    data: [axisPath],
    getPath: (path) => path,
    getColor: axisLineColor,
    getWidth: 1,
    widthUnits: 'pixels',
    pickable: false,
    parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
  });

  const viewportLayer = new ViewportHighlightLayer({
    id: 'minimap-viewport',
    highlightedViewportIds: [highlightViewportId],
    bounds: displayBounds,
    xOffset: highlightViewportOffsetX,
    getFillColor: makeDeckColor('#0f172a26'),
    getLineColor: makeDeckColor('#0f172a80'),
    lineWidthMinPixels: 2,
    pickable: false,
    parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
  });

  const hasUnloadedIntervals = unloadedIntervalData.length > 0;
  const unloadedIntervalsLayer = new PolygonLayer<OverviewUnloadedIntervalDatum>({
    id: 'minimap-unloaded-intervals',
    visible: hasUnloadedIntervals,
    data: unloadedIntervalData,
    positionFormat: 'XY',
    getPolygon: (interval) => interval.polygon,
    getFillColor: [15, 23, 42, 70] as const,
    stroked: false,
    pickable: false,
    parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
  });
  const unloadedIntervalLabelLayer = new TextLayer<OverviewUnloadedIntervalDatum>({
    id: 'minimap-unloaded-interval-labels',
    visible: hasUnloadedIntervals,
    data: unloadedIntervalData,
    getPosition: (interval) => [interval.labelX, interval.labelY],
    getText: (interval) => interval.label,
    getColor: [15, 23, 42, 215] as const,
    getTextAnchor: 'middle',
    getAlignmentBaseline: 'center',
    fontFamily,
    getSize: 11,
    pickable: false,
    parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
  });
  const eventMarkerLayer = new ScatterplotLayer<OverviewEventMarkerDatum>({
    id: 'minimap-model-timeline-events',
    visible: overviewMarkerData.length > 0,
    data: overviewMarkerData,
    getPosition: (datum) => [datum.x, datum.y],
    getRadius: (datum) => OVERVIEW_EVENT_MARKER_RADIUS_PX * (datum.radiusScale ?? 1),
    radiusUnits: 'pixels',
    stroked: true,
    getLineColor: (datum) => datum.lineColor ?? ([120, 53, 15, 220] as const),
    lineWidthUnits: 'pixels',
    lineWidthMinPixels: OVERVIEW_EVENT_MARKER_LINE_WIDTH_PX,
    getFillColor: (datum) => datum.fillColor ?? ([250, 204, 21, 230] as const),
    pickable: true,
    parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
  });

  return [
    viewportLayer,
    unloadedIntervalsLayer,
    gridLayer,
    axisLayer,
    unloadedIntervalLabelLayer,
    eventMarkerLayer,
  ];
}

/**
 * Builds a main-trace event row rendered above the first process lane.
 */
export function buildMainTimelineEventLayer(params: {
  bounds: Bounds;
  eventMarkers?: ReadonlyArray<{
    id: string;
    x: number;
    radiusScale?: number;
    fillColor?: readonly [number, number, number, number];
    lineColor?: readonly [number, number, number, number];
    object: unknown;
  }>;
}): Layer {
  const { bounds, eventMarkers = [] } = params;
  const markerData: OverviewEventMarkerDatum[] = eventMarkers.map((marker) => ({
    ...marker,
    y: bounds[0][1] + MAIN_TIMELINE_EVENT_MARKER_Y_OFFSET,
  }));

  return new ScatterplotLayer<OverviewEventMarkerDatum>({
    id: 'main-model-timeline-events',
    visible: markerData.length > 0,
    data: markerData,
    getPosition: (datum) => [datum.x, datum.y],
    getRadius: (datum) => OVERVIEW_EVENT_MARKER_RADIUS_PX * (datum.radiusScale ?? 1),
    radiusUnits: 'pixels',
    stroked: true,
    getLineColor: (datum) => datum.lineColor ?? ([120, 53, 15, 220] as const),
    lineWidthUnits: 'pixels',
    lineWidthMinPixels: OVERVIEW_EVENT_MARKER_LINE_WIDTH_PX,
    getFillColor: (datum) => datum.fillColor ?? ([250, 204, 21, 230] as const),
    pickable: true,
    parameters: { blend: false, depthWriteEnabled: false, depthCompare: 'always' },
  });
}

function buildOverviewUnloadedIntervalData(
  bounds: Bounds,
  loadedContentBounds?: Readonly<{ minX: number; maxX: number }>,
): OverviewUnloadedIntervalDatum[] {
  if (!loadedContentBounds) {
    return [];
  }

  const minX = bounds[0][0];
  const maxX = bounds[1][0];
  const minY = bounds[0][1];
  const maxY = bounds[1][1];
  const unloadedIntervalMinY = minY + (maxY - minY) * OVERVIEW_UNLOADED_INTERVAL_TOP_INSET_FRACTION;
  const loadedMinX = Math.min(loadedContentBounds.minX, loadedContentBounds.maxX);
  const loadedMaxX = Math.max(loadedContentBounds.minX, loadedContentBounds.maxX);
  const clampedLoadedMinX = Math.max(minX, Math.min(maxX, loadedMinX));
  const clampedLoadedMaxX = Math.max(minX, Math.min(maxX, loadedMaxX));
  const labelY = unloadedIntervalMinY + (maxY - unloadedIntervalMinY) / 2;
  const intervals: OverviewUnloadedIntervalDatum[] = [];

  if (clampedLoadedMinX > minX) {
    intervals.push({
      polygon: [
        [minX, unloadedIntervalMinY],
        [clampedLoadedMinX, unloadedIntervalMinY],
        [clampedLoadedMinX, maxY],
        [minX, maxY],
      ],
      labelX: minX + (clampedLoadedMinX - minX) / 2,
      labelY,
      label: OVERVIEW_UNLOADED_INTERVAL_LABEL,
    });
  }
  if (clampedLoadedMaxX < maxX) {
    intervals.push({
      polygon: [
        [clampedLoadedMaxX, unloadedIntervalMinY],
        [maxX, unloadedIntervalMinY],
        [maxX, maxY],
        [clampedLoadedMaxX, maxY],
      ],
      labelX: clampedLoadedMaxX + (maxX - clampedLoadedMaxX) / 2,
      labelY,
      label: OVERVIEW_UNLOADED_INTERVAL_LABEL,
    });
  }

  return intervals;
}

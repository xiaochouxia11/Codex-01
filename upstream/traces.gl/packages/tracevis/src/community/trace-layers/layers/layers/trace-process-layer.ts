import { SELECTED_SPAN_BORDER_WIDTH_PX } from './span-selection-style';
import { getProcessContentStartY } from '../../trace/trace-layout/trace-geometry-layout-computation';
import { CompositeLayer, FilterContext, Layer, LayerProps, PickingInfo } from '@deck.gl/core';
import { _MultiIconLayer, _TextBackgroundLayer, LineLayer, TextLayer } from '@deck.gl/layers';
import {
  BlockLayer,
  DependencyArrowLayer,
  FillStyleExtension,
  PathDirection,
} from 'traces.gl/infovis-layers';

import { FastTextLayer } from '../../../infovis-layers';
import {
  buildTraceLayoutGeometryDerivationContext,
  DEFAULT_TRACE_FONT_FAMILY,
  DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET,
  fillTraceLayoutSpanGeometry,
  getLayoutDensityPreset,
  getTraceDependencyAggregateLineWidth,
  getTraceGraphSpanNameUtf8,
  getTraceLayoutDependencyRenderSource,
  getTraceLayoutProcessLayoutByRef,
  shouldShowSameProcessDependencyByModeFields,
} from '../../trace';
import {
  createTraceGraphColorResolver,
  DEFAULT_TRACE_COLOR_SCHEME,
  getHighlightFadeMultiplier,
  TRACE_COLOR,
} from '../../trace/trace-style/trace-colors';
import {
  combineBounds,
  expandBounds,
  getProcessLayoutBounds,
  getStreamLayoutBounds,
} from './layer-bounds-utils';
import { TraceDeferredTextLayer } from './trace-deferred-text-layer';
import {
  applyDependencyLineOpacity,
  applyDependencyMarkerOpacity,
  getDependencyOpacityMultiplier,
  makeColorUpdateTriggers,
  makeGeometryUpdateTriggers,
  TRACE_SPAN_POSITION_TRANSITION,
} from './trace-layer-utils';
import {
  getTraceLayoutSpanGeometryBySpanRef,
  getTraceLayoutVisibleDependencyGeometry,
} from './trace-layout-geometry';

import type {
  ProcessLayout,
  SameProcessDependencyRef,
  SpanRef,
  TraceDeckBinaryBlockData,
  TraceDeckBinaryDependencyLineData,
  TraceDependencyRenderSource,
  TraceGraph,
  TraceGraphSelectedSameProcessDependencySource,
  TraceLayout,
  TraceLayoutGeometryDerivationContext,
  TraceLayoutOverflowLabelDatum,
  TraceLayoutRow,
  TraceProcessActivityInterval,
  TraceProcessInfoObject,
  TraceRenderSpan,
  TraceSameProcessDependencyRefSource,
  TraceSameProcessDependencySource,
  TraceThread,
  TraceTopologySpanGroup,
  TraceVisSettings,
} from '../../trace';
import type { TraceColorScheme } from '../../trace/trace-style/trace-colors';
import type { DependencyVisibilityOptions } from './trace-layer-utils';
import type { GetPickingInfoParams, UpdateParameters } from '@deck.gl/core';
import type { FillStyleExtensionProps, ProceduralPatternMapping } from 'traces.gl/infovis-layers';

const DEFAULT_SPAN_WIDTH_MIN_PIXELS = 2;
const SPAN_HEIGHT_MIN_PIXELS = 0;
const SPAN_LINE_WIDTH_PX = 1;
const INSIDE_BLOCK_LABEL_LEFT_INSET_PX = 8;
// The main trace view resets to this Y zoom. Anchoring the conversion here preserves the
// configured pixel font size on first render while common units scale on later zooms.
const SPAN_LABEL_REFERENCE_ZOOM_Y = 5.25;
/** Converts the existing pixel font size to common units at the initial trace-view Y zoom. */
export const SPAN_LABEL_FONT_SIZE_COMMON_UNIT_SCALE = 1 / 2 ** SPAN_LABEL_REFERENCE_ZOOM_Y;
// deck.gl's scalar common-unit projection uses min(zoomX, zoomY). OrthographicViewport stores
// the split-axis correction in commonUnitsPerWorldUnit, not in viewProjectionMatrix.
const SPAN_LABEL_Y_AXIS_COMMON_UNIT_GLSL = `
float trace_project_common_y_size_to_pixel(float size) {
  return size * project.scale * project.commonUnitsPerWorldUnit.y;
}
`;
const TRACE_SPAN_LABEL_MAX_CHARACTERS = 160;
const TRACE_SPAN_LABEL_IDEAL_CHARACTERS = 32;
const HOVERED_BLOCK_FILL_COLOR = TRACE_COLOR.SPAN_FINISHED_FILL;
const HOVERED_BLOCK_LINE_COLOR = TRACE_COLOR.SPAN_FINISHED_LINE;
const COLLAPSED_ACTIVITY_COLOR_RGB = [54, 54, 54] as const;
// const COLLAPSED_ACTIVITY_MIN_ALPHA = 90;
// const COLLAPSED_ACTIVITY_MAX_ALPHA = 235;
const COLLAPSED_ACTIVITY_MIN_WIDTH_PX = 0.1;
const COLLAPSED_ACTIVITY_MAX_WIDTH_PX = 0.8;
// The previous x-y stripe mask measured width along an unnormalized diagonal. Preserve its
// nominal direction and density while adopting deck.gl's pattern alignment and antialiasing.
const COLLAPSED_ACTIVITY_FILL_PATTERNS = {
  collapsedActivity: {
    type: 'hatch',
    angle: 45,
    strokeWidth: 3 / Math.SQRT2,
    gap: 3 / Math.SQRT2,
  },
} satisfies ProceduralPatternMapping;
/** Returns the stable named pattern used by collapsed process overviews. */
const getCollapsedActivityFillPattern = () => 'collapsedActivity';
const COLLAPSED_ACTIVITY_FILL_PATTERN_EXTENSIONS = [
  new FillStyleExtension({ proceduralPattern: true }),
];
const COLLAPSED_ACTIVITY_NO_FILL_PATTERN_EXTENSIONS: FillStyleExtension[] = [];
const SAME_PROCESS_DEPENDENCY_LINE_WIDTH_PX = 1;
const SAME_PROCESS_DEPENDENCY_OPACITY_MULTIPLIER = 0.75;
const WARNING_DEPENDENCY_MIN_VISIBILITY = 1;
const PATH_DEPENDENCY_MARKER_SIZE = 3;
const FORWARD_DEPENDENCY_MARKER_PLACEMENTS = [1];
const BIDIRECTIONAL_DEPENDENCY_MARKER_PLACEMENTS = [1];
/** Direction a collapsed activity summary grows from the process row activity origin. */
type CollapsedActivityDirection = 'up' | 'down';
type TraceRankSpanDatum = SpanRef | TraceRenderSpan;
/** Absolute geometry used to position and clip one span label. */
type TraceSpanLabelGeometry = readonly [x1: number, y1: number, x2: number, y2: number];

/** Projects stock TextLayer glyphs with traces.gl's independent vertical zoom. */
export class TraceSpanLabelMultiIconLayer extends _MultiIconLayer<any> {
  static layerName = 'TraceSpanLabelMultiIconLayer';

  /** Rewrites common-unit glyph sizing to use zoomY instead of deck.gl's scalar zoom. */
  override getShaders() {
    const shaders = super.getShaders();
    return {
      ...shaders,
      vs: rewriteSpanLabelCommonUnitVertexShader(shaders.vs, {
        sizeExpression: 'instanceSizes * icon.sizeScale',
        sizeUnitsExpression: 'icon.sizeUnits',
      }),
    };
  }
}

/** Projects FastTextLayer glyphs with traces.gl's independent vertical zoom. */
class TraceSpanLabelFastTextLayer<DataT = any> extends FastTextLayer<DataT> {
  static layerName = 'TraceSpanLabelFastTextLayer';

  /** Rewrites common-unit glyph sizing to use zoomY instead of deck.gl's scalar zoom. */
  override getShaders() {
    const shaders = super.getShaders();
    return {
      ...shaders,
      vs: rewriteSpanLabelCommonUnitVertexShader(shaders.vs, {
        sizeExpression: 'fastText.size * fastText.sizeScale',
        sizeUnitsExpression: 'fastText.sizeUnits',
      }),
    };
  }
}

/** Stock shader expressions replaced for split-axis common-unit projection. */
type SpanLabelCommonUnitShaderExpressions = {
  /** Scalar expression containing the label size before unit conversion. */
  readonly sizeExpression: string;
  /** Shader expression containing the deck.gl size-unit enum. */
  readonly sizeUnitsExpression: string;
};

/**
 * Rewrites deck.gl's scalar common-unit projection for vertically scaled trace labels.
 *
 * OrthographicViewport exposes independent X/Y zooms, but the scalar helper uses the lower axis
 * zoom. Labels are row-height features, so their glyph height must follow zoomY.
 */
function rewriteSpanLabelCommonUnitVertexShader(
  vertexShader: string,
  expressions: SpanLabelCommonUnitShaderExpressions,
): string {
  const scalarSizeProjection = `project_size_to_pixel(${expressions.sizeExpression}, ${expressions.sizeUnitsExpression})`;
  const yAxisSizeProjection = `
    ${expressions.sizeUnitsExpression} == UNIT_COMMON
      ? trace_project_common_y_size_to_pixel(${expressions.sizeExpression})
      : ${scalarSizeProjection}`;
  const shaderWithSizeProjection = vertexShader.replaceAll(
    scalarSizeProjection,
    yAxisSizeProjection,
  );
  const rewrittenShader = shaderWithSizeProjection.replace(
    'void main(void)',
    `${SPAN_LABEL_Y_AXIS_COMMON_UNIT_GLSL}\nvoid main(void)`,
  );
  if (rewrittenShader === vertexShader || shaderWithSizeProjection === vertexShader) {
    throw new Error('Unable to apply split-axis common-unit span label shader rewrite.');
  }
  return rewrittenShader;
}
/** Dependency ref type accepted by one foreground rank row. */
type TraceRankSameProcessDependencyRef = SameProcessDependencyRef;
const EMPTY_HOVERED_TRACE_RENDER_SPANS: readonly TraceRenderSpan[] = [];
const EMPTY_SELECTED_SPAN_REFS: readonly SpanRef[] = [];
const EMPTY_TRACE_SPAN_LABEL_REFS: readonly SpanRef[] = [];
const EMPTY_TRACE_PROCESS_ACTIVITY_INTERVALS: readonly TraceProcessActivityInterval[] = [];
const EMPTY_TRACE_LAYOUT_OVERFLOW_LABELS: readonly TraceLayoutOverflowLabelDatum[] = [];
const EMPTY_TRACE_TOPOLOGY_SPAN_GROUPS: readonly TraceTopologySpanGroup[] = [];
const EMPTY_TRACE_TOPOLOGY_SPAN_GROUP_REPRESENTATIVE_REFS: ReadonlySet<SpanRef> = new Set();
/** Horizontal inset shared by base and hovered topology group badges. */
export const TOPOLOGY_SPAN_GROUP_BADGE_LEFT_OFFSET_PX = 8;
const TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_SIZE_PX = 10;
const TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_TEXT_SIZE_PX = 8;
const TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_GAP_PX = 4;
const TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_PADDING = [2.5, 1] as [number, number];
const TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_CUTOFF = [
  TOPOLOGY_SPAN_GROUP_BADGE_LEFT_OFFSET_PX + TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_SIZE_PX,
  0,
] as [number, number];
const EMPTY_SPAN_LABEL_BOX = [0, 0, 0, 0] as [number, number, number, number];
const HIDDEN_SPAN_LABEL_POSITION = [0, -1_000_000] as [number, number];
const ZERO_TRACE_BLOCK_POSITION = [0, 0] as [number, number];
const ZERO_TRACE_BLOCK_SIZE = [0, 0] as [number, number];
const TRACE_PICKING_WARNING_REPEAT_MS = 1000;
let lastTracePickingWarningKey: string | null = null;
let lastTracePickingWarningAtMs = 0;
let lastTraceSpanLabelWarningKey: string | null = null;
let lastTraceSpanLabelWarningAtMs = 0;

/** Fixes the topology badge width and hides it when its visible span is too narrow. */
export class TopologySpanGroupBadgeBackgroundLayer extends _TextBackgroundLayer {
  static layerName = 'TopologySpanGroupBadgeBackgroundLayer';

  /** Adds the fixed badge width and width cutoff to deck.gl's text background shader. */
  getShaders() {
    const shaders = super.getShaders();
    const applyFixedBadgeWidth = /* glsl */ `
pixelOffset.x =
  instanceRects.x * instanceScale -
  textBackground.padding.x +
  uv.x * ${TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_SIZE_PX.toFixed(1)};
dimensions.x = ${TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_SIZE_PX.toFixed(1)};
`;
    const applyBadgeWidthCutoff = /* glsl */ `
  if (
    instanceClipRect.z >= 0.0 &&
    project_size_to_pixel(instanceClipRect.z) <
      ${TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_CUTOFF[0].toFixed(1)}
  ) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  }
`;
    const unclippedBadgeVertexShader = shaders.vs.replace(
      /vec2 xy = project_size_to_pixel\(instanceClipRect\.xy\);[\s\S]*?pixelOffset\.y = xy\.y \+ uv\.y \* wh\.y \+ mix\(-textBackground\.padding\.y, textBackground\.padding\.w, uv\.y\);\s*\}/,
      '',
    );
    const fixedWidthBadgeVertexShader = unclippedBadgeVertexShader.replace(
      'pixelOffset = rotate_by_angle(pixelOffset, instanceAngles);',
      `${applyFixedBadgeWidth}
pixelOffset = rotate_by_angle(pixelOffset, instanceAngles);`,
    );
    const badgeVertexShader = fixedWidthBadgeVertexShader.replace(
      'vFillColor = vec4',
      `${applyBadgeWidthCutoff}
vFillColor = vec4`,
    );
    if (
      unclippedBadgeVertexShader === shaders.vs ||
      fixedWidthBadgeVertexShader === unclippedBadgeVertexShader ||
      badgeVertexShader === fixedWidthBadgeVertexShader
    ) {
      throw new Error('Unable to install topology span group badge shader.');
    }
    return {
      ...shaders,
      vs: badgeVertexShader,
    };
  }
}

/** Returns the inert position accessor value overridden by prepared binary block attributes. */
function getTraceBinaryBlockPositionPlaceholder(): [number, number] {
  return ZERO_TRACE_BLOCK_POSITION;
}

/** Returns the inert size accessor value overridden by prepared binary block attributes. */
function getTraceBinaryBlockSizePlaceholder(): [number, number] {
  return ZERO_TRACE_BLOCK_SIZE;
}

/** Returns whether collapsed process activity should dim with selection state in this rank. */
function shouldFadeCollapsedActivity(params: {
  /** Layer id used to avoid dimming overview/minimap summaries. */
  readonly layerId?: string;
  /** Global selected span refs for the rendered trace scene. */
  readonly selectedSpanRefs: readonly SpanRef[];
  /** Highlighted span refs used by the shared span color resolver. */
  readonly highlightedSpanRefs?: ReadonlySet<SpanRef>;
}): boolean {
  const isMinimapLayer = params.layerId?.startsWith('minimap-') === true;
  if (isMinimapLayer) {
    return false;
  }
  return params.selectedSpanRefs.length > 0 || (params.highlightedSpanRefs?.size ?? 0) > 0;
}

/** Resolves collapsed process activity fill color with an alpha channel for selection fading. */
function getCollapsedActivityFillColor(
  interval: TraceProcessActivityInterval,
  opacityMultiplier: number,
): [number, number, number, number] {
  const color = interval.color ?? COLLAPSED_ACTIVITY_COLOR_RGB;
  const alpha = Math.round(255 * Math.max(0, Math.min(1, opacityMultiplier)));
  return [color[0], color[1], color[2], alpha];
}

/** Returns the shared Y origin for collapsed activity in one process row. */
function getCollapsedActivityOriginY(
  rankLayout: ProcessLayout,
  settings: Pick<TraceVisSettings, 'layoutDensity'>,
): number {
  // A collapsed summary shares its row with the label; only expanded rows reserve a header.
  if (rankLayout.isCollapsed) {
    return rankLayout.yOffset + getLayoutDensityPreset(settings.layoutDensity).overviewTopGap;
  }
  return getProcessContentStartY({
    yOffset: rankLayout.yOffset,
    layoutConfiguration: getLayoutDensityPreset(settings.layoutDensity),
  });
}

/** Returns the Y origin for one collapsed activity interval from the process row origin. */
function getCollapsedActivityIntervalY(params: {
  /** Process layout that owns the collapsed activity row. */
  readonly rankLayout: ProcessLayout;
  /** Trace settings that choose the collapsed activity row inset. */
  readonly settings: Pick<TraceVisSettings, 'layoutDensity'>;
  /** Activity interval to position. */
  readonly interval: TraceProcessActivityInterval;
}): number {
  return (
    getCollapsedActivityOriginY(params.rankLayout, params.settings) + (params.interval.yOffset ?? 0)
  );
}

/** Returns no-blend visibility options for same-process dependency warning states. */
function getSameProcessDependencyVisibilityOptions(
  traceLayout: Readonly<TraceLayout>,
  dependencyRef: TraceRankSameProcessDependencyRef,
): DependencyVisibilityOptions | undefined {
  return isSubmitWarningDependencyRef(traceLayout, dependencyRef)
    ? { minimumVisibility: WARNING_DEPENDENCY_MIN_VISIBILITY }
    : undefined;
}

/** Returns whether one same-process dependency ref should render with warning emphasis. */
function isSubmitWarningDependencyRef(
  traceLayout: Readonly<TraceLayout>,
  dependencyRef: TraceRankSameProcessDependencyRef,
): boolean {
  return shouldShowSameProcessDependencyByModeFields(
    'warnings',
    traceLayout.traceGraph.getDependencyHasKeyword(dependencyRef, 'SUBMIT'),
    traceLayout.traceGraph.getDependencyWaitTimeMs(dependencyRef) ?? 0,
  );
}

/** Resolves one same-process dependency line color without materializing a dependency source. */
function getSameProcessDependencyLineColorByRef(
  traceLayout: Readonly<TraceLayout>,
  dependencyRef: TraceRankSameProcessDependencyRef,
): readonly [number, number, number, number] {
  if (isSubmitWarningDependencyRef(traceLayout, dependencyRef)) {
    return TRACE_COLOR.WARNING_DEPENDENCY_LINE;
  }
  if (traceLayout.traceGraph.getDependencyHasKeyword(dependencyRef, 'SUBMIT')) {
    return TRACE_COLOR.SUBMIT_DEPENDENCY_LINE;
  }
  return TRACE_COLOR.DEPENDENCY_LINE;
}

/** Resolves the exact span ref carried by one render datum. */
function getTraceRenderSpanRef(span: TraceRankSpanDatum): SpanRef {
  return typeof span === 'number' ? span : span.spanRef;
}

/** Resolves one render span geometry by exact span ref. */
function getTraceRenderSpanGeometry(
  span: TraceRankSpanDatum,
  traceLayout: TraceLayout,
  context?: TraceLayoutGeometryDerivationContext,
) {
  return getTraceLayoutSpanGeometryBySpanRef({
    traceLayout,
    spanRef: getTraceRenderSpanRef(span),
    context,
  });
}

/** Returns label geometry from the same row-local binary block buffers used by rectangles. */
function getTraceBinaryBlockSpanLabelGeometry(params: {
  /** Binary block payload currently used by the row rectangle layer. */
  readonly binaryBlockData: TraceDeckBinaryBlockData;
  /** Binary row index containing the span label geometry. */
  readonly rowIndex: number | undefined;
}): TraceSpanLabelGeometry | null {
  const rowIndex = params.rowIndex;
  const positions = params.binaryBlockData.data.attributes.getPosition?.value;
  const sizes = params.binaryBlockData.data.attributes.getSize?.value;
  if (
    typeof rowIndex !== 'number' ||
    rowIndex < 0 ||
    rowIndex >= params.binaryBlockData.spans.length ||
    positions == null ||
    sizes == null
  ) {
    return null;
  }

  const positionIndex = rowIndex * 3;
  const sizeIndex = rowIndex * 2;
  const x = positions[positionIndex];
  const y = positions[positionIndex + 1];
  const width = sizes[sizeIndex];
  const height = sizes[sizeIndex + 1];
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }

  return [
    x as number,
    y as number,
    (x as number) + (width as number),
    (y as number) + (height as number),
  ];
}

/** Warns when expanded binary span-label rows would resolve to hidden text geometry. */
function debugWarnIfExpandedTraceProcessSpanLabelsHaveInvalidBinaryGeometry(params: {
  /** Process layer props owning the expanded span-label rows. */
  readonly props: Readonly<TraceProcessLayerProps>;
  /** Whether the process row is still collapsed and should hide labels. */
  readonly effectiveIsCollapsed: boolean;
  /** Bounded span refs retained by the actual expanded label layer. */
  readonly spanLabelSpans: TraceDeckBinaryBlockData['spans'];
  /** Original binary row index for each sampled span label, when sampling occurred. */
  readonly spanLabelSourceIndices?: Uint32Array;
}): void {
  const { binaryBlockData, traceLayout } = params.props;
  const binaryPositions = binaryBlockData.data.attributes.getPosition?.value;
  const binarySizes = binaryBlockData.data.attributes.getSize?.value;
  if (
    params.effectiveIsCollapsed ||
    binaryBlockData.spans.length === 0 ||
    params.spanLabelSpans.length === 0 ||
    !(binaryPositions instanceof Float32Array) ||
    !(binarySizes instanceof Float32Array)
  ) {
    return;
  }

  const invalidSpanLabelRows: {
    /** Span-label row index used by deck.gl objectInfo. */
    readonly spanIndex: number;
    /** Span ref passed through the label layer data array. */
    readonly spanRef: SpanRef;
    /** Current display text resolved for the label row. */
    readonly spanName: string;
    /** X coordinate read by the binary label position accessor. */
    readonly x: number | undefined;
    /** Y coordinate read by the binary label position accessor. */
    readonly y: number | undefined;
    /** Width read by the binary label clip accessor. */
    readonly width: number | undefined;
    /** Height read by the binary label geometry guard. */
    readonly height: number | undefined;
    /** Whether the label anchor can resolve to a finite trace position. */
    readonly labelPositionIsFinite: boolean;
    /** Whether the label clip rect keeps a non-empty content box. */
    readonly labelClipRectIsNonEmpty: boolean;
  }[] = [];
  let sampledSpanIndex = 0;
  for (const spanRef of params.spanLabelSpans) {
    const spanIndex = params.spanLabelSourceIndices?.[sampledSpanIndex] ?? sampledSpanIndex;
    sampledSpanIndex += 1;
    if (spanRef == null) {
      continue;
    }
    const x = binaryPositions[spanIndex * 3];
    const y = binaryPositions[spanIndex * 3 + 1];
    const width = binarySizes[spanIndex * 2];
    const height = binarySizes[spanIndex * 2 + 1];
    const spanName = traceLayout.traceGraph.getSpanName(spanRef) ?? '';
    const labelPositionIsFinite = Number.isFinite(x) && Number.isFinite(y);
    const labelClipRectIsNonEmpty =
      Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
    if (labelPositionIsFinite && labelClipRectIsNonEmpty && spanName.length > 0) {
      continue;
    }
    invalidSpanLabelRows.push({
      spanIndex,
      spanRef,
      spanName,
      x,
      y,
      width,
      height,
      labelPositionIsFinite,
      labelClipRectIsNonEmpty,
    });
  }
  if (invalidSpanLabelRows.length === 0) {
    return;
  }

  const firstInvalidRow = invalidSpanLabelRows[0]!;
  const warningKey = [
    params.props.id,
    binaryBlockData.spans.length,
    binaryBlockData.data.length,
    firstInvalidRow.spanIndex,
    firstInvalidRow.spanRef,
  ].join('|');
  const nowMs = performance.now();
  if (
    warningKey === lastTraceSpanLabelWarningKey &&
    nowMs - lastTraceSpanLabelWarningAtMs < TRACE_PICKING_WARNING_REPEAT_MS
  ) {
    return;
  }
  lastTraceSpanLabelWarningKey = warningKey;
  lastTraceSpanLabelWarningAtMs = nowMs;
  console.warn('[tracevis] Expanded trace process label input would hide span text', {
    layerId: params.props.id,
    processId: params.props.processId,
    processName: params.props.processName,
    rankNum: params.props.rankNum,
    rankIndex: params.props.rankIndex,
    spanCount: binaryBlockData.spans.length,
    binarySpanCount: binaryBlockData.spans.length,
    binarySpanRowCount: binaryBlockData.data.length,
    invalidSpanLabelRowCount: invalidSpanLabelRows.length,
    invalidSpanLabelRows: invalidSpanLabelRows.slice(0, 16),
    invalidSpanLabelRowsTruncated: invalidSpanLabelRows.length > 16,
  });
}

/** Computes row-local bounds directly from prepared binary block position and size columns. */
function getTraceBinaryBlockBounds(
  binaryBlockData: TraceDeckBinaryBlockData,
): [[number, number], [number, number]] | null {
  const positions = binaryBlockData.data.attributes.getPosition?.value;
  const sizes = binaryBlockData.data.attributes.getSize?.value;
  if (positions == null || sizes == null || binaryBlockData.data.length === 0) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let rowIndex = 0; rowIndex < binaryBlockData.data.length; rowIndex += 1) {
    const positionIndex = rowIndex * 3;
    const sizeIndex = rowIndex * 2;
    const x = positions[positionIndex];
    const y = positions[positionIndex + 1];
    const width = sizes[sizeIndex];
    const height = sizes[sizeIndex + 1];
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height)
    ) {
      continue;
    }

    minX = Math.min(minX, x as number, (x as number) + (width as number));
    minY = Math.min(minY, y as number, (y as number) + (height as number));
    maxX = Math.max(maxX, x as number, (x as number) + (width as number));
    maxY = Math.max(maxY, y as number, (y as number) + (height as number));
  }

  return Number.isFinite(minX) && Number.isFinite(minY)
    ? [
        [minX, minY],
        [maxX, maxY],
      ]
    : null;
}

/** Resolves one display span payload for deck picking without using color fallback paths. */
function getTraceRenderSpanDisplaySource(
  span: TraceRankSpanDatum,
  traceLayout: Readonly<TraceLayout>,
): TraceRenderSpan | null {
  return typeof span === 'number' ? traceLayout.traceGraph.getSpanDetailSource(span) : span;
}

/** Resolves the span label text without requiring prebuilt span objects. */
function getTraceRenderSpanName(span: SpanRef, traceLayout: Readonly<TraceLayout>): string {
  return traceLayout.traceGraph.getSpanName(span) ?? '';
}

/** Builds the inline label for one representative and its topology-contracted members. */
function getTraceTopologySpanGroupLabel(
  group: Readonly<TraceTopologySpanGroup>,
  traceLayout: Readonly<TraceLayout>,
): string {
  const hiddenSpanCount = Math.max(0, group.representedSpanCount - 1);
  return `(${hiddenSpanCount}) ${getTraceRenderSpanName(group.representativeSpanRef, traceLayout)}`;
}

/** Returns whether a picked sublayer toggles one topology-contracted span group. */
function isTopologySpanGroupInteractionLayerId(layerId: string | undefined): boolean {
  return layerId?.includes('topology-span-group-expand-badges') === true;
}

/** Builds the sparse representative membership used to suppress ordinary labels. */
function buildTraceTopologySpanGroupRepresentativeRefs(
  topologySpanGroups: readonly TraceTopologySpanGroup[],
): ReadonlySet<SpanRef> {
  if (topologySpanGroups.length === 0) {
    return EMPTY_TRACE_TOPOLOGY_SPAN_GROUP_REPRESENTATIVE_REFS;
  }
  const result = new Set<SpanRef>();
  for (const group of topologySpanGroups) {
    result.add(group.representativeSpanRef);
  }
  return result;
}

/** Returns whether mutable group state preserves the same sparse representatives. */
function hasSameTraceTopologySpanGroupRepresentativeRefs(
  topologySpanGroups: readonly TraceTopologySpanGroup[],
  representativeRefs: ReadonlySet<SpanRef>,
): boolean {
  if (topologySpanGroups.length !== representativeRefs.size) {
    return false;
  }
  return topologySpanGroups.every((group) => representativeRefs.has(group.representativeSpanRef));
}

/** Resolves the span label color for a ref-native rank-layer datum. */
function getTraceRenderSpanTextColor(params: {
  /** Exact span ref to color. */
  readonly span: SpanRef;
  /** Ref-native span color resolver. */
  readonly graphColorResolver: ReturnType<typeof createTraceGraphColorResolver>;
  /** Whether the label is drawn inside the span fill. */
  readonly isInsideBlockText: boolean;
  /** Optional theme color used only for labels rendered outside span fills. */
  readonly outsideSpanLabelColor?: readonly [number, number, number, number];
}): readonly [number, number, number, number] {
  if (!params.isInsideBlockText && params.outsideSpanLabelColor) {
    return params.outsideSpanLabelColor;
  }
  return params.graphColorResolver.getSpanTextColor(
    params.span,
    'any',
    params.isInsideBlockText ? 'inside' : 'outside',
  );
}

/** Applies the active block-only fade multiplier to one span label color. */
function getTraceRenderSpanTextColorWithBlockFade(params: {
  /** Exact span ref to color. */
  readonly span: SpanRef;
  /** Ref-native span color resolver without transient block-fade state. */
  readonly graphColorResolver: ReturnType<typeof createTraceGraphColorResolver>;
  /** Whether the label is drawn inside the span fill. */
  readonly isInsideBlockText: boolean;
  /** Optional theme color used only for labels rendered outside span fills. */
  readonly outsideSpanLabelColor?: readonly [number, number, number, number];
  /** Span refs that remain fully visible while other row spans fade. */
  readonly blockFadeHighlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Search matches that keep their original text colors while other labels use the muted color. */
  readonly colorOverrideHighlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Opacity assigned to labels outside blockFadeHighlightedSpanRefs. */
  readonly blockFadeOpacityMultiplier: number;
}): readonly [number, number, number, number] {
  const color =
    params.colorOverrideHighlightedSpanRefs &&
    !params.colorOverrideHighlightedSpanRefs.has(params.span)
      ? TRACE_COLOR.SPAN_SEARCH_NON_MATCH_TEXT
      : getTraceRenderSpanTextColor(params);
  if (
    !params.blockFadeHighlightedSpanRefs ||
    params.blockFadeHighlightedSpanRefs.has(params.span) ||
    params.blockFadeOpacityMultiplier >= 1
  ) {
    return color;
  }
  // Keep labels on the literal setting: dark glyphs retain enough contrast at lower alpha and
  // should not inherit the gentler rectangle curve used for filled span blocks.
  return [color[0], color[1], color[2], color[3] * params.blockFadeOpacityMultiplier] as const;
}

/** Applies the active block-only fade multiplier to one span fill color used by label glyphs. */
function getTraceRenderSpanFillColorWithBlockFade(params: {
  /** Exact span ref to color. */
  readonly span: SpanRef;
  /** Ref-native span color resolver without transient block-fade state. */
  readonly graphColorResolver: ReturnType<typeof createTraceGraphColorResolver>;
  /** Span refs that remain fully visible while other row spans fade. */
  readonly blockFadeHighlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Search matches that keep their original fill colors while other glyphs use the muted color. */
  readonly colorOverrideHighlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Opacity assigned to glyphs outside blockFadeHighlightedSpanRefs. */
  readonly blockFadeOpacityMultiplier: number;
}): readonly [number, number, number, number] {
  const color =
    params.colorOverrideHighlightedSpanRefs &&
    !params.colorOverrideHighlightedSpanRefs.has(params.span)
      ? TRACE_COLOR.SPAN_SEARCH_NON_MATCH
      : params.graphColorResolver.getSpanFillColor(params.span, 'any');
  if (
    !params.blockFadeHighlightedSpanRefs ||
    params.blockFadeHighlightedSpanRefs.has(params.span) ||
    params.blockFadeOpacityMultiplier >= 1
  ) {
    return color;
  }
  return [color[0], color[1], color[2], color[3] * params.blockFadeOpacityMultiplier] as const;
}

type TraceRankDependencyDatum = {
  /** Exact same-process dependency ref represented by this rendered row datum. */
  readonly dependencyRef: TraceRankSameProcessDependencyRef;
  /** Precomputed dependency path geometry consumed by deck.gl attribute generation. */
  readonly path: Float32Array;
  /** Precomputed line color after mode-specific warning and opacity handling. */
  readonly color: readonly [number, number, number, number];
  /** Precomputed marker color after mode-specific warning and opacity handling. */
  readonly markerColor: readonly [number, number, number, number];
  /** Direction enum consumed by the dependency arrow layer. */
  readonly direction: PathDirection;
  /** Marker placements for directional arrow heads. */
  readonly markerPlacements: number[];
  /** Prepared curve height, with zero reserved for genuinely vertical marked RPC arrows. */
  readonly arcHeight: number;
  /** Line width derived from the exact aggregate multiplicity for this prepared ref. */
  readonly width: number;
};

const EMPTY_TRACE_RANK_DEPENDENCY_DATA: readonly TraceRankDependencyDatum[] = [];

type TraceProcessLayerState = {
  /** Full-opacity visible spans used only by optional split-opacity base layers. */
  visibleFullOpacitySpans?: readonly TraceRankSpanDatum[];
  /** Faded visible spans used only by optional split-opacity base layers. */
  visibleFadedSpans?: readonly TraceRankSpanDatum[];
  /** Row-local dependency data precomputed once before deck.gl attribute generation. */
  visibleDependencyData: readonly TraceRankDependencyDatum[];
  /** Geometry trigger that produced visibleDependencyData. */
  visibleDependencyGeometryTrigger?: unknown;
  /** Hovered span retained as a stable single-item data array for the hover sublayer. */
  visibleHoveredBlockData: readonly TraceRenderSpan[];
  /** Hovered span retained for visibility decisions that should not allocate arrays in render. */
  visibleHoveredBlock?: TraceRenderSpan;
  /** Maximum collapsed-activity value used by the collapsed-process activity sublayer. */
  maxCollapsedActivity: number;
  /** Block binary data with optional transient per-row opacity and color-override attributes. */
  blockOpacityData: TraceDeckBinaryBlockData['data'];
  /** Reusable row-local opacity values retained only while block fading is active. */
  blockOpacityValues?: Float32Array;
  /** Row-local one-byte override selectors retained only while search highlighting is active. */
  blockColorOverrideValues?: Uint8Array;
  /** Monotonic trigger that invalidates only transient child block attributes. */
  blockOpacityVersion: number;
  /** Stable sparse representatives whose ordinary labels are suppressed. */
  topologySpanGroupRepresentativeRefs: ReadonlySet<SpanRef>;
  /** Number of source rows sampled evenly for ordinary span labels. */
  spanLabelRetainedRowCount: number;
  /** Maximum characters retained for each sampled ordinary span label. */
  spanLabelCharacterLimit: number;
  /** Bounded span-ref source handed to the ordinary label layer. */
  spanLabelSpans: TraceDeckBinaryBlockData['spans'];
  /** Original binary row index for each sampled label, omitted when label rows preserve identity. */
  spanLabelSourceIndices?: Uint32Array;
  /** Bounded label partitions rebuilt only when the sample or outlined selection changes. */
  outlinedLabels?: readonly SpanRef[];
  /** Sampled labels that do not need selection-border clearance. */
  ordinaryLabels?: TraceDeckBinaryBlockData['spans'];
  /** Exact source geometry indexes for the bounded partitioned label sample. */
  partitionedLabelSourceIndices?: ReadonlyMap<SpanRef, number>;
};

/** Resolves the block-only fade target while preserving legacy highlight behavior by default. */
function getTraceProcessBlockFadeSpanRefs(
  props: Readonly<TraceProcessLayerProps>,
): ReadonlySet<SpanRef> | undefined {
  return props.blockFadeHighlightedSpanRefs ?? props.highlightedSpanRefs;
}

/** Resolves and clamps the block-only non-match opacity multiplier. */
function getTraceProcessBlockFadeOpacityMultiplier(
  props: Readonly<TraceProcessLayerProps>,
): number {
  const opacityMultiplier =
    props.blockFadeOpacityMultiplier ?? getHighlightFadeMultiplier(props.settings);
  if (!Number.isFinite(opacityMultiplier)) {
    return 0.5;
  }
  return Math.max(0, Math.min(1, opacityMultiplier));
}

/**
 * Resolves the rectangle opacity used by transient block-only fading.
 *
 * Text remains legible at low alpha because its dark glyphs retain contrast, while a filled
 * rectangle at the same alpha can become nearly indistinguishable from the trace background.
 * Typeahead provides an explicit block-only target, so use the same perceptual square-root curve
 * already used for low-opacity dependency visibility without changing legacy SQL/selection fades.
 */
function getTraceProcessBlockAttributeOpacityMultiplier(
  props: Readonly<TraceProcessLayerProps>,
): number {
  const opacityMultiplier = getTraceProcessBlockFadeOpacityMultiplier(props);
  // Filled rectangles need more framebuffer alpha than text to retain comparable contrast against
  // the trace background. For the default 0.2 setting, sqrt raises block opacity to about 0.45.
  return props.blockFadeHighlightedSpanRefs == null
    ? opacityMultiplier
    : Math.sqrt(opacityMultiplier);
}

/** Builds transient block attributes without touching prepared geometry or color buffers. */
function buildTraceProcessBlockOpacityData(params: {
  /** Prepared row-local binary block data whose stable attributes are preserved. */
  readonly binaryBlockData: TraceDeckBinaryBlockData;
  /** Span refs that remain fully visible while other row spans fade. */
  readonly highlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Opacity assigned to row spans outside highlightedSpanRefs. */
  readonly fadeOpacityMultiplier: number;
  /** Search matches that preserve their original colors while other spans are overridden. */
  readonly colorOverrideHighlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Existing row-local values reused when their length still matches the binary row count. */
  readonly previousValues?: Float32Array;
  /** Existing one-byte override selectors reused while the row count remains unchanged. */
  readonly previousColorOverrideValues?: Uint8Array;
}): {
  /** Binary block data passed to the child BlockLayer. */
  readonly data: TraceDeckBinaryBlockData['data'];
  /** Reusable opacity values retained only while fading is active. */
  readonly values?: Float32Array;
  /** One-byte replacement-color selectors retained only while search highlighting is active. */
  readonly colorOverrideValues?: Uint8Array;
} {
  const shouldBuildOpacity = params.highlightedSpanRefs != null;
  const shouldBuildColorOverrides = params.colorOverrideHighlightedSpanRefs != null;
  if (!shouldBuildOpacity && !shouldBuildColorOverrides) {
    return { data: params.binaryBlockData.data };
  }

  const values = shouldBuildOpacity
    ? params.previousValues?.length === params.binaryBlockData.spans.length
      ? params.previousValues
      : new Float32Array(params.binaryBlockData.spans.length)
    : undefined;
  const colorOverrideValues = shouldBuildColorOverrides
    ? params.previousColorOverrideValues?.length === params.binaryBlockData.spans.length
      ? params.previousColorOverrideValues
      : new Uint8Array(params.binaryBlockData.spans.length)
    : undefined;
  values?.fill(params.fadeOpacityMultiplier);
  colorOverrideValues?.fill(1);
  if (hasSequentialMaskedTraceSpanSource(params.binaryBlockData.spans)) {
    let rowIndex = 0;
    for (const spanRef of params.binaryBlockData.spans) {
      if (values && spanRef != null && params.highlightedSpanRefs?.has(spanRef)) {
        values[rowIndex] = 1;
      }
      if (
        colorOverrideValues &&
        spanRef != null &&
        params.colorOverrideHighlightedSpanRefs?.has(spanRef)
      ) {
        colorOverrideValues[rowIndex] = 0;
      }
      rowIndex += 1;
    }
  } else {
    for (let rowIndex = 0; rowIndex < params.binaryBlockData.spans.length; rowIndex += 1) {
      const spanRef = params.binaryBlockData.spans.at(rowIndex);
      if (values && spanRef != null && params.highlightedSpanRefs?.has(spanRef)) {
        values[rowIndex] = 1;
      }
      if (
        colorOverrideValues &&
        spanRef != null &&
        params.colorOverrideHighlightedSpanRefs?.has(spanRef)
      ) {
        colorOverrideValues[rowIndex] = 0;
      }
    }
  }

  return {
    data: {
      length: params.binaryBlockData.data.length,
      attributes: {
        ...params.binaryBlockData.data.attributes,
        ...(values ? { getOpacity: { value: values, size: 1 } } : {}),
        ...(colorOverrideValues
          ? { getColorOverride: { value: colorOverrideValues, size: 1 } }
          : {}),
      },
    },
    values,
    colorOverrideValues,
  };
}

/** Returns true when one render span has non-zero geometry in the current layout. */
function isVisibleTraceRenderSpan(span: TraceRankSpanDatum, traceLayout: Readonly<TraceLayout>) {
  const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
  return (
    fillTraceLayoutSpanGeometry({
      traceLayout,
      spanRef: getTraceRenderSpanRef(span),
      target: geometry,
    }) &&
    geometry.x2 > geometry.x1 &&
    geometry.y2 > geometry.y1
  );
}

/** Returns true when a picked dependency datum carries a visible dependency ref. */
function isTraceRankDependencyDatum(value: unknown): value is TraceRankDependencyDatum {
  return (
    typeof value === 'object' &&
    value != null &&
    typeof (value as Partial<TraceRankDependencyDatum>).dependencyRef === 'number'
  );
}

/** Logs a malformed hover-picking row without flooding the console for one repeated target. */
function logTraceProcessPickingDataWarning(params: {
  /** Stable key for the hovered bad row, used only to suppress immediate repeats. */
  readonly key: string;
  /** Short machine-readable reason for the data mismatch. */
  readonly reason: string;
  /** Debug payload with render-row and source-ref context. */
  readonly details: Record<string, unknown>;
}): void {
  const nowMs = performance.now();
  if (
    params.key === lastTracePickingWarningKey &&
    nowMs - lastTracePickingWarningAtMs < TRACE_PICKING_WARNING_REPEAT_MS
  ) {
    return;
  }
  lastTracePickingWarningKey = params.key;
  lastTracePickingWarningAtMs = nowMs;
  console.warn('[tracevis] Hover picked rendered trace data with no matching source data', {
    reason: params.reason,
    ...params.details,
  });
}

/** Builds shared process-row context for hover-picking diagnostics. */
function getTraceProcessPickingContext(params: {
  /** Source sublayer id reported by deck.gl picking. */
  readonly sourceLayerId: string;
  /** Picked binary or object-data row index reported by deck.gl. */
  readonly pickedIndex: number;
  /** Process layer props that own the picked sublayer. */
  readonly props: Readonly<TraceProcessLayerProps>;
}): Record<string, unknown> {
  return {
    layerId: params.props.id,
    sourceLayerId: params.sourceLayerId,
    pickedIndex: params.pickedIndex,
    processId: params.props.processId,
    processName: params.props.processName,
    rankNum: params.props.rankNum,
    rankIndex: params.props.rankIndex,
  };
}

/** Builds dependency-specific context for hover-picking diagnostics. */
function getTraceDependencyPickingContext(params: {
  /** Dependency ref that failed source resolution. */
  readonly dependencyRef: TraceRankSameProcessDependencyRef;
  /** Process layer props whose trace graph owns the dependency ref. */
  readonly props: Readonly<TraceProcessLayerProps>;
}): Record<string, unknown> {
  const traceGraph = params.props.traceLayout.traceGraph;
  const dependencies = getTraceProcessLayerDependencies(params.props);
  return {
    dependencyRef: params.dependencyRef,
    dependencyId: traceGraph.getDependencyId(params.dependencyRef),
    startSpanRef: traceGraph.getDependencyStartSpan(params.dependencyRef),
    endSpanRef: traceGraph.getDependencyEndSpan(params.dependencyRef),
    startSpanId: traceGraph.getDependencyStartBlockId(params.dependencyRef),
    endSpanId: traceGraph.getDependencyEndBlockId(params.dependencyRef),
    binaryDependencyRefCount: dependencies.length,
    binaryDependencyRowCount: params.props.binaryDependencyLineData.data.length,
  };
}

/** Builds span-specific context for hover-picking diagnostics. */
function getTraceSpanPickingContext(params: {
  /** Span ref that failed source resolution. */
  readonly spanRef: SpanRef;
  /** Process layer props whose trace graph owns the span ref. */
  readonly props: Readonly<TraceProcessLayerProps>;
}): Record<string, unknown> {
  const traceGraph = params.props.traceLayout.traceGraph;
  return {
    spanRef: params.spanRef,
    spanId: traceGraph.getSpanId(params.spanRef),
    spanName: traceGraph.getSpanName(params.spanRef),
    binarySpanRefCount: params.props.binaryBlockData.spans.length,
    binarySpanRowCount: params.props.binaryBlockData.data.length,
  };
}

/** Returns whether straight dependency rendering should consume prepared binary line attributes. */
function shouldUseBinaryStraightDependencyLineData(params: {
  /** Active visualization settings that choose line or curve dependency routing. */
  readonly settings: TraceVisSettings;
}): boolean {
  return params.settings.lineRoutingMode === 'straight';
}

/** Returns dependency refs carried by the prepared row-local dependency payload. */
function getTraceProcessLayerDependencies(
  props: Readonly<TraceProcessLayerProps>,
): TraceSameProcessDependencyRefSource {
  return props.binaryDependencyLineData.dependencies;
}

/** Returns span refs carried by the prepared row-local block payload. */
function getTraceProcessLayerSpans(props: Readonly<TraceProcessLayerProps>) {
  return props.binaryBlockData.spans;
}

/** Normalizes one process row's label budget to a finite non-negative glyph count. */
function normalizeTraceSpanLabelGlyphBudget(glyphBudget: number | undefined): number {
  if (glyphBudget == null || !Number.isFinite(glyphBudget)) {
    return DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET;
  }
  return Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(glyphBudget)));
}

/** Builds a constant-size sampling plan whose worst-case glyph count fits the row budget. */
function buildTraceSpanLabelSamplingPlan(params: {
  /** Number of source span rows in this process layer. */
  readonly spanCount: number;
  /** Maximum glyph count deck.gl may expand for this row. */
  readonly glyphBudget: number;
}): {
  /** Number of source rows sampled evenly for labels. */
  readonly retainedRowCount: number;
  /** Maximum characters retained for each sampled label. */
  readonly characterLimit: number;
} {
  if (params.spanCount <= 0 || params.glyphBudget <= 0) {
    return { retainedRowCount: 0, characterLimit: 0 };
  }
  const retainedRowCount = Math.min(
    params.spanCount,
    Math.max(1, Math.floor(params.glyphBudget / TRACE_SPAN_LABEL_IDEAL_CHARACTERS)),
  );
  return {
    retainedRowCount,
    characterLimit: Math.min(
      TRACE_SPAN_LABEL_MAX_CHARACTERS,
      Math.floor(params.glyphBudget / retainedRowCount),
    ),
  };
}

/** Builds the bounded span-ref source consumed by stock and experimental text layers. */
function buildTraceSpanLabelSample(params: {
  /** Full prepared span-ref source for one process row. */
  readonly spans: TraceDeckBinaryBlockData['spans'];
  /** Number of evenly sampled rows retained for labels. */
  readonly retainedRowCount: number;
}): {
  /** Bounded label span refs, or the original source when every row is retained. */
  readonly spans: TraceDeckBinaryBlockData['spans'];
  /** Original source index per bounded row, omitted for the unchanged original source. */
  readonly sourceIndices?: Uint32Array;
} {
  if (params.retainedRowCount <= 0 || params.spans.length === 0) {
    return { spans: EMPTY_TRACE_SPAN_LABEL_REFS };
  }
  const useSequentialMaskedSource = hasSequentialMaskedTraceSpanSource(params.spans);
  if (params.retainedRowCount >= params.spans.length && !useSequentialMaskedSource) {
    return { spans: params.spans };
  }

  const sampledRowCount = Math.min(params.retainedRowCount, params.spans.length);
  const sampledSpans: SpanRef[] = [];
  const sampledSourceIndices = new Uint32Array(sampledRowCount);
  if (useSequentialMaskedSource) {
    let sourceIndex = 0;
    let sampleIndex = 0;
    let nextSampleSourceIndex = Math.ceil(params.spans.length / sampledRowCount) - 1;
    for (const spanRef of params.spans) {
      if (sourceIndex === nextSampleSourceIndex) {
        if (spanRef != null) {
          sampledSourceIndices[sampledSpans.length] = sourceIndex;
          sampledSpans.push(spanRef);
        }
        sampleIndex += 1;
        if (sampleIndex === sampledRowCount) {
          break;
        }
        nextSampleSourceIndex =
          Math.ceil(((sampleIndex + 1) * params.spans.length) / sampledRowCount) - 1;
      }
      sourceIndex += 1;
    }
  } else {
    for (let sampleIndex = 0; sampleIndex < sampledRowCount; sampleIndex += 1) {
      const sourceIndex =
        Math.ceil(((sampleIndex + 1) * params.spans.length) / sampledRowCount) - 1;
      const spanRef = params.spans.at(sourceIndex);
      if (spanRef == null) {
        continue;
      }
      sampledSourceIndices[sampledSpans.length] = sourceIndex;
      sampledSpans.push(spanRef);
    }
  }

  return {
    spans: sampledSpans,
    sourceIndices:
      sampledSpans.length === sampledSourceIndices.length
        ? sampledSourceIndices
        : sampledSourceIndices.slice(0, sampledSpans.length),
  };
}

/** Returns whether an unordered dense source must stream its borrowed visibility mask. */
function hasSequentialMaskedTraceSpanSource(spans: TraceDeckBinaryBlockData['spans']): boolean {
  return spans.denseRanges?.some((range) => range.filterMaskByRow != null) === true;
}

/** Truncates one label by Unicode code points without splitting a UTF-16 surrogate pair. */
function truncateTraceSpanLabel(label: string, characterLimit: number): string {
  if (characterLimit <= 0) {
    return '';
  }
  if (label.length <= characterLimit) {
    return label;
  }

  let endIndex = 0;
  for (let characterCount = 0; characterCount < characterLimit; characterCount += 1) {
    if (endIndex >= label.length) {
      return label;
    }
    const codeUnit = label.charCodeAt(endIndex);
    endIndex += 1;
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff && endIndex < label.length) {
      const nextCodeUnit = label.charCodeAt(endIndex);
      if (nextCodeUnit >= 0xdc00 && nextCodeUnit <= 0xdfff) {
        endIndex += 1;
      }
    }
  }
  return endIndex === label.length ? label : label.slice(0, endIndex);
}

/** Resolves one bounded label row back to its original prepared binary span index. */
function getTraceSpanLabelSourceIndex(params: {
  /** Label-layer row index supplied by deck.gl. */
  readonly labelIndex: number | undefined;
  /** Original span indexes retained when the label source was sampled. */
  readonly sourceIndices: Uint32Array | undefined;
  /** Expected span ref at the resolved source row. */
  readonly span: SpanRef;
  /** Prepared label refs, using a bounded ordinary array when source rows were sampled. */
  readonly sampledSpans: TraceDeckBinaryBlockData['spans'];
  /** Full prepared span source used by binary block geometry. */
  readonly spans: TraceDeckBinaryBlockData['spans'];
}): number {
  const candidateIndex =
    params.labelIndex == null
      ? undefined
      : (params.sourceIndices?.[params.labelIndex] ?? params.labelIndex);
  if (
    candidateIndex != null &&
    candidateIndex >= 0 &&
    candidateIndex < params.spans.length &&
    (params.sourceIndices == null
      ? params.spans.at(candidateIndex)
      : params.labelIndex == null
        ? undefined
        : params.sampledSpans.at(params.labelIndex)) === params.span
  ) {
    return candidateIndex;
  }
  return -1;
}

/** Caps a borrowed UTF-8 label view by Unicode code points without decoding or allocating. */
function capTraceSpanLabelUtf8View(
  out: Parameters<typeof getTraceGraphSpanNameUtf8>[2],
  characterLimit: number,
): void {
  if (characterLimit <= 0) {
    out.end = out.start;
    return;
  }

  const originalEnd = out.end;
  if (originalEnd - out.start <= characterLimit) {
    return;
  }

  let end = out.start;
  for (
    let characterCount = 0;
    characterCount < characterLimit && end < originalEnd;
    characterCount += 1
  ) {
    end += 1;
    while (end < originalEnd && (out.data[end] & 0xc0) === 0x80) {
      end += 1;
    }
  }
  out.end = end;
}

/** Builds deck-ready same-process dependency data so attribute accessors stay scalar/map-free. */
function getTraceRankDependencyData(params: {
  /** Same-process dependency-ref source for this rank row. */
  readonly dependencies: TraceSameProcessDependencyRefSource;
  /** Layout containing dependency geometry and the backing TraceGraph accessors. */
  readonly traceLayout: Readonly<TraceLayout>;
  /** Current opacity multiplier derived from trace settings. */
  readonly dependencyOpacityMultiplier: number;
  /** Prepared row-local dependency payload carrying optional vertical RPC routing markers. */
  readonly binaryDependencyLineData: TraceDeckBinaryDependencyLineData;
  /** Active settings used only to derive the current dependency geometry context. */
  readonly settings: TraceVisSettings;
}): readonly TraceRankDependencyDatum[] {
  const result: TraceRankDependencyDatum[] = [];
  const geometryContext = buildTraceLayoutGeometryDerivationContext(
    params.traceLayout,
    params.settings,
  );
  let rowIndex = 0;
  for (const dependencyRef of params.dependencies) {
    const currentRowIndex = rowIndex;
    rowIndex += 1;
    const path = getTraceLayoutVisibleDependencyGeometry({
      traceLayout: params.traceLayout,
      dependencyRef,
      context: geometryContext,
    });
    if (!path) {
      continue;
    }
    const visibilityOptions = getSameProcessDependencyVisibilityOptions(
      params.traceLayout,
      dependencyRef,
    );
    const baseColor = getSameProcessDependencyLineColorByRef(params.traceLayout, dependencyRef);
    const isBidirectional =
      params.traceLayout.traceGraph.getDependencyBidirectional(dependencyRef) === true;
    result.push({
      dependencyRef,
      path,
      color: applyDependencyLineOpacity(
        baseColor,
        params.dependencyOpacityMultiplier,
        visibilityOptions,
      ),
      markerColor: applyDependencyMarkerOpacity(
        baseColor,
        params.dependencyOpacityMultiplier,
        visibilityOptions,
      ),
      direction: isBidirectional ? PathDirection.BOTH : PathDirection.FORWARD,
      markerPlacements: isBidirectional
        ? [...BIDIRECTIONAL_DEPENDENCY_MARKER_PLACEMENTS]
        : [...FORWARD_DEPENDENCY_MARKER_PLACEMENTS],
      arcHeight:
        params.binaryDependencyLineData.verticalRpcDependencyFlags?.[currentRowIndex] === 1
          ? 0
          : 0.3,
      width: getTraceDependencyAggregateLineWidth(
        params.dependencies.aggregateCounts?.[currentRowIndex],
        SAME_PROCESS_DEPENDENCY_LINE_WIDTH_PX,
      ),
    });
  }
  return result;
}

/** Returns the maximum activity value for collapsed process rendering. */
function getMaxCollapsedActivity(
  collapsedActivityIntervals: ReadonlyArray<TraceProcessActivityInterval>,
) {
  return collapsedActivityIntervals.reduce(
    (max, interval) =>
      Number.isFinite(interval.activity) ? Math.max(max, interval.activity) : max,
    0,
  );
}

/**
 * Composite layer that renders the primitives for a single trace rank.
 *
 * Sublayer identifiers:
 * - `${id}-block-rectangles`: block polygons with hover styling.
 * - `${id}-block-rectangle-hovered`: hovered block highlight.
 * - `${id}-dependency-lines`: dependency lines + chevrons.
 * - `${id}-block-names`: block labels.
 */
export type TraceProcessLayerProps = LayerProps & {
  threads: readonly TraceThread[];
  /** Prepared row-local binary block attributes and exact span refs. */
  binaryBlockData: TraceDeckBinaryBlockData;
  /**
   * Prepared row-local dependency payload.
   *
   * Straight mode consumes binary line attributes; curve mode consumes its exact dependency refs.
   */
  binaryDependencyLineData: TraceDeckBinaryDependencyLineData;
  /** Exact selected span refs shared across the current trace scene. */
  selectedSpanRefs?: readonly SpanRef[];
  /** Outlined label refs, independent of activity fading or span fill selection. */
  outlinedLabelSpanRefs?: readonly SpanRef[];
  /** Selected dependency sources before rank-layer state narrows them to visible dependency refs. */
  selectedDependencies: readonly (
    TraceSameProcessDependencySource | TraceGraphSelectedSameProcessDependencySource
  )[];
  /** Hovered foreground span payload rendered above the normal row spans. */
  hoveredSpan?: TraceRenderSpan;
  onSpanClick: (info: PickingInfo, event?: { srcEvent?: { shiftKey?: boolean } }) => boolean | void;
  rankIndex: number;
  processId: string;
  /** User-facing process label shown in process tooltips. */
  processName?: string;
  rankNum: number;
  /** Canonical runtime process ref for the rendered rank when supplied by prepared rows. */
  rankProcessRef?: TraceLayoutRow['processRef'];
  stepNum: number;
  updateTrigger?: number;
  traceLayout: Readonly<TraceLayout>;
  settings: TraceVisSettings;
  colorScheme?: TraceColorScheme;
  /** Optional block-only fade target that overrides highlightedSpanRefs for block rectangles. */
  blockFadeHighlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Optional block-only non-match opacity multiplier. */
  blockFadeOpacityMultiplier?: number;
  highlightedSpanRefs?: ReadonlySet<SpanRef>;
  rankBackgroundColor?: Readonly<[number, number, number, number]>;
  isCollapsed?: boolean;
  spanLabelPlacement?: 'start' | 'center';
  /** Vertical direction for collapsed activity bars relative to collapsedActivityY. */
  collapsedActivityDirection?: CollapsedActivityDirection;
  collapsedActivityIntervals?: ReadonlyArray<TraceProcessActivityInterval>;
  /** Precomputed overflow and filtered-span labels for this row. */
  overflowLabels?: readonly TraceLayoutOverflowLabelDatum[];
  /** Sparse topology-contracted groups represented by visible spans in this row. */
  topologySpanGroups?: readonly TraceTopologySpanGroup[];
  /** Callback fired when the process row should toggle expansion. */
  onToggleProcess?: (processId: string, processRef: TraceLayoutRow['processRef']) => void;
  /** Callback fired when a topology-contracted inline span label is toggled. */
  onToggleTopologySpanGroup?: (representativeSpanRef: SpanRef) => void;
  /** CSS font stack used by deck text labels in this process row. */
  fontFamily?: string;
  /** Optional theme color used only for labels rendered outside span fills. */
  outsideSpanLabelColor?: readonly [number, number, number, number];
  /** Maximum label glyphs this process row may expand into deck.gl attributes. */
  spanLabelGlyphBudget?: number;
};

/** Lightweight deck picking payload used to render topology-group hover previews. */
export type TraceTopologySpanGroupPickingObject = TraceTopologySpanGroup & {
  /** Discriminator used by the shared deck hover normalization boundary. */
  readonly type: 'topology-span-group';
  /** Existing graph used to resolve the bounded hidden-span preview refs. */
  readonly traceGraph: TraceGraph;
  /** Existing trace color scheme used by preview span badges. */
  readonly colorScheme: TraceColorScheme;
  /** Existing trace settings used to resolve preview span badge colors. */
  readonly traceSettings: TraceVisSettings;
};

/** Enriches one topology group with the shared hover-tooltip dependencies. */
function createTraceTopologySpanGroupPickingObject(
  group: Readonly<TraceTopologySpanGroup>,
  props: Readonly<TraceProcessLayerProps>,
): TraceTopologySpanGroupPickingObject {
  return {
    ...group,
    type: 'topology-span-group',
    traceGraph: props.traceLayout.traceGraph,
    colorScheme: props.colorScheme ?? DEFAULT_TRACE_COLOR_SCHEME,
    traceSettings: props.settings,
  };
}

export class TraceProcessLayer extends CompositeLayer<TraceProcessLayerProps> {
  static layerName = 'TraceProcessLayer';

  static defaultProps: Required<Omit<TraceProcessLayerProps, keyof LayerProps>> = {
    threads: [],
    binaryBlockData: undefined!,
    binaryDependencyLineData: undefined!,
    selectedSpanRefs: [],
    outlinedLabelSpanRefs: [],
    selectedDependencies: [],
    hoveredSpan: undefined!,
    onSpanClick: () => false,
    rankIndex: 0,
    processId: '',
    processName: '',
    rankNum: 0,
    rankProcessRef: undefined!,
    stepNum: 0,
    updateTrigger: undefined!,
    traceLayout: undefined!,
    settings: undefined!,
    colorScheme: DEFAULT_TRACE_COLOR_SCHEME,
    blockFadeHighlightedSpanRefs: undefined!,
    blockFadeOpacityMultiplier: undefined!,
    highlightedSpanRefs: undefined!,
    rankBackgroundColor: undefined!,
    isCollapsed: false,
    spanLabelPlacement: 'start',
    collapsedActivityDirection: 'down',
    collapsedActivityIntervals: [],
    overflowLabels: [],
    topologySpanGroups: [],
    onToggleProcess: undefined!,
    onToggleTopologySpanGroup: undefined!,
    fontFamily: DEFAULT_TRACE_FONT_FAMILY,
    outsideSpanLabelColor: undefined!,
    spanLabelGlyphBudget: DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET,
  };

  override updateState({ props, oldProps }: UpdateParameters<this>) {
    const nextState: Partial<TraceProcessLayerState> = {};
    const dependencies = getTraceProcessLayerDependencies(props);
    const previousDependencies = oldProps.binaryDependencyLineData?.dependencies;
    const rankProcessRef = getTraceProcessLayerProcessRef(props);
    const previousRankProcessRef = getTraceProcessLayerProcessRef(oldProps);
    const geometryShapeTrigger = getTraceProcessLayerGeometryShapeTrigger(props.traceLayout);
    const previousGeometryShapeTrigger = getTraceProcessLayerGeometryShapeTrigger(
      oldProps.traceLayout,
    );
    const geometryShapeChanged = geometryShapeTrigger !== previousGeometryShapeTrigger;
    const rankLayout =
      rankProcessRef == null
        ? undefined
        : getTraceLayoutProcessLayoutByRef(props.traceLayout, rankProcessRef);
    const effectiveIsCollapsed = rankLayout
      ? rankLayout.isCollapsed === true
      : Boolean(props.isCollapsed);
    const previousRankLayout =
      previousRankProcessRef == null || oldProps.traceLayout == null
        ? undefined
        : getTraceLayoutProcessLayoutByRef(oldProps.traceLayout, previousRankProcessRef);
    const previousEffectiveIsCollapsed = previousRankLayout
      ? previousRankLayout.isCollapsed === true
      : Boolean(oldProps.isCollapsed);
    const blockFadeHighlightedSpanRefs = getTraceProcessBlockFadeSpanRefs(props);
    const previousBlockFadeHighlightedSpanRefs =
      oldProps.settings == null ? undefined : getTraceProcessBlockFadeSpanRefs(oldProps);
    const blockAttributeOpacityMultiplier = getTraceProcessBlockAttributeOpacityMultiplier(props);
    const previousBlockAttributeOpacityMultiplier =
      oldProps.settings == null
        ? Number.NaN
        : getTraceProcessBlockAttributeOpacityMultiplier(oldProps);
    const shouldBuildBlockOpacityData =
      !effectiveIsCollapsed &&
      blockFadeHighlightedSpanRefs != null &&
      (props.blockFadeHighlightedSpanRefs != null || blockFadeHighlightedSpanRefs.size > 0) &&
      blockAttributeOpacityMultiplier < 1;
    const shouldBuildBlockColorOverrideData =
      !effectiveIsCollapsed && props.blockFadeHighlightedSpanRefs != null;
    const previousShouldBuildBlockOpacityData =
      !previousEffectiveIsCollapsed &&
      previousBlockFadeHighlightedSpanRefs != null &&
      (oldProps.blockFadeHighlightedSpanRefs != null ||
        previousBlockFadeHighlightedSpanRefs.size > 0) &&
      previousBlockAttributeOpacityMultiplier < 1;
    const previousShouldBuildBlockColorOverrideData =
      !previousEffectiveIsCollapsed && oldProps.blockFadeHighlightedSpanRefs != null;
    if (
      props.binaryBlockData !== oldProps.binaryBlockData ||
      shouldBuildBlockOpacityData !== previousShouldBuildBlockOpacityData ||
      shouldBuildBlockColorOverrideData !== previousShouldBuildBlockColorOverrideData ||
      (shouldBuildBlockOpacityData &&
        (blockFadeHighlightedSpanRefs !== previousBlockFadeHighlightedSpanRefs ||
          blockAttributeOpacityMultiplier !== previousBlockAttributeOpacityMultiplier)) ||
      (shouldBuildBlockColorOverrideData &&
        props.blockFadeHighlightedSpanRefs !== oldProps.blockFadeHighlightedSpanRefs)
    ) {
      const previousState = this.state as Partial<TraceProcessLayerState>;
      const blockOpacityData = buildTraceProcessBlockOpacityData({
        binaryBlockData: props.binaryBlockData,
        highlightedSpanRefs: shouldBuildBlockOpacityData ? blockFadeHighlightedSpanRefs : undefined,
        fadeOpacityMultiplier: blockAttributeOpacityMultiplier,
        colorOverrideHighlightedSpanRefs: shouldBuildBlockColorOverrideData
          ? props.blockFadeHighlightedSpanRefs
          : undefined,
        previousValues: previousState.blockOpacityValues,
        previousColorOverrideValues: previousState.blockColorOverrideValues,
      });
      nextState.blockOpacityData = blockOpacityData.data;
      nextState.blockOpacityValues = blockOpacityData.values;
      nextState.blockColorOverrideValues = blockOpacityData.colorOverrideValues;
      nextState.blockOpacityVersion = (previousState.blockOpacityVersion ?? 0) + 1;
    }

    const shouldBuildVisibleDependencyData =
      props.settings.showDependencies !== false &&
      !shouldUseBinaryStraightDependencyLineData({
        settings: props.settings,
      });
    const previousVisibleDependencyGeometryTrigger = (this.state as Partial<TraceProcessLayerState>)
      .visibleDependencyGeometryTrigger;
    if (
      dependencies !== previousDependencies ||
      (!effectiveIsCollapsed &&
        geometryShapeTrigger !== previousVisibleDependencyGeometryTrigger) ||
      props.settings !== oldProps.settings ||
      props.binaryDependencyLineData !== oldProps.binaryDependencyLineData
    ) {
      nextState.visibleDependencyData = shouldBuildVisibleDependencyData
        ? getTraceRankDependencyData({
            dependencies,
            traceLayout: props.traceLayout,
            binaryDependencyLineData: props.binaryDependencyLineData,
            settings: props.settings,
            dependencyOpacityMultiplier:
              getDependencyOpacityMultiplier(props.settings) *
              SAME_PROCESS_DEPENDENCY_OPACITY_MULTIPLIER,
          })
        : EMPTY_TRACE_RANK_DEPENDENCY_DATA;
      nextState.visibleDependencyGeometryTrigger = geometryShapeTrigger;
    }

    if (props.hoveredSpan !== oldProps.hoveredSpan || geometryShapeChanged) {
      const visibleHoveredBlock =
        props.hoveredSpan && isVisibleTraceRenderSpan(props.hoveredSpan, props.traceLayout)
          ? props.hoveredSpan
          : undefined;
      nextState.visibleHoveredBlock = visibleHoveredBlock;
      nextState.visibleHoveredBlockData = visibleHoveredBlock
        ? [visibleHoveredBlock]
        : EMPTY_HOVERED_TRACE_RENDER_SPANS;
    }

    if (props.collapsedActivityIntervals !== oldProps.collapsedActivityIntervals) {
      nextState.maxCollapsedActivity = getMaxCollapsedActivity(
        props.collapsedActivityIntervals ?? [],
      );
    }

    const previousTopologySpanGroupRepresentativeRefs =
      (this.state as Partial<TraceProcessLayerState>).topologySpanGroupRepresentativeRefs ??
      EMPTY_TRACE_TOPOLOGY_SPAN_GROUP_REPRESENTATIVE_REFS;
    const topologySpanGroups = props.topologySpanGroups ?? EMPTY_TRACE_TOPOLOGY_SPAN_GROUPS;
    const topologySpanGroupRepresentativesChanged =
      props.topologySpanGroups !== oldProps.topologySpanGroups &&
      !hasSameTraceTopologySpanGroupRepresentativeRefs(
        topologySpanGroups,
        previousTopologySpanGroupRepresentativeRefs,
      );
    const topologySpanGroupRepresentativeRefs = topologySpanGroupRepresentativesChanged
      ? buildTraceTopologySpanGroupRepresentativeRefs(topologySpanGroups)
      : previousTopologySpanGroupRepresentativeRefs;
    if (topologySpanGroupRepresentativesChanged) {
      nextState.topologySpanGroupRepresentativeRefs = topologySpanGroupRepresentativeRefs;
    }

    const spanLabelGlyphBudget = effectiveIsCollapsed
      ? 0
      : normalizeTraceSpanLabelGlyphBudget(props.spanLabelGlyphBudget);
    const previousSpanLabelGlyphBudget = previousEffectiveIsCollapsed
      ? 0
      : normalizeTraceSpanLabelGlyphBudget(oldProps.spanLabelGlyphBudget);
    if (
      props.binaryBlockData !== oldProps.binaryBlockData ||
      spanLabelGlyphBudget !== previousSpanLabelGlyphBudget
    ) {
      const spanLabelSamplingPlan = buildTraceSpanLabelSamplingPlan({
        spanCount: props.binaryBlockData.spans.length,
        glyphBudget: spanLabelGlyphBudget,
      });
      const spanLabelSample = buildTraceSpanLabelSample({
        spans: props.binaryBlockData.spans,
        retainedRowCount: spanLabelSamplingPlan.retainedRowCount,
      });
      nextState.spanLabelRetainedRowCount = spanLabelSamplingPlan.retainedRowCount;
      nextState.spanLabelCharacterLimit = spanLabelSamplingPlan.characterLimit;
      nextState.spanLabelSpans = spanLabelSample.spans;
      nextState.spanLabelSourceIndices = spanLabelSample.sourceIndices;
    }

    if (
      nextState.spanLabelSpans ||
      props.outlinedLabelSpanRefs !== oldProps.outlinedLabelSpanRefs
    ) {
      // Partition only the glyph-budgeted sample, never the full trace; pan and zoom reuse it.
      const sample =
        nextState.spanLabelSpans ??
        (this.state as Partial<TraceProcessLayerState>)?.spanLabelSpans ??
        EMPTY_TRACE_SPAN_LABEL_REFS;
      const selected = new Set(props.outlinedLabelSpanRefs);
      const outlinedLabels: SpanRef[] = [];
      const ordinaryLabels: SpanRef[] = [];
      const sourceIndices =
        nextState.spanLabelSpans != null
          ? nextState.spanLabelSourceIndices
          : (this.state as Partial<TraceProcessLayerState>)?.spanLabelSourceIndices;
      const partitionedLabelSourceIndices = new Map<SpanRef, number>();
      let index = 0;
      if (selected.size > 0) {
        for (const ref of sample) {
          (selected.has(ref) ? outlinedLabels : ordinaryLabels).push(ref);
          partitionedLabelSourceIndices.set(ref, sourceIndices?.[index] ?? index);
          index++;
        }
      }
      nextState.outlinedLabels = outlinedLabels;
      nextState.ordinaryLabels = selected.size > 0 ? ordinaryLabels : sample;
      nextState.partitionedLabelSourceIndices =
        selected.size > 0 ? partitionedLabelSourceIndices : undefined;
    }

    if (previousEffectiveIsCollapsed && !effectiveIsCollapsed) {
      debugWarnIfExpandedTraceProcessSpanLabelsHaveInvalidBinaryGeometry({
        props,
        effectiveIsCollapsed,
        spanLabelSpans: nextState.spanLabelSpans ?? EMPTY_TRACE_SPAN_LABEL_REFS,
        spanLabelSourceIndices: nextState.spanLabelSourceIndices,
      });
    }

    if (Object.keys(nextState).length > 0) {
      this.setState(nextState);
    }
  }

  /** Initializes derived state for direct renderLayers calls outside deck.gl's lifecycle. */
  private ensureDerivedState() {
    if (this.state) {
      return;
    }

    this.state = {};
    this.updateState({
      props: this.props,
      oldProps: {} as TraceProcessLayerProps,
    } as UpdateParameters<this>);
  }

  override getBounds() {
    this.ensureDerivedState();
    const {
      traceLayout,
      isCollapsed,
      collapsedActivityIntervals = EMPTY_TRACE_PROCESS_ACTIVITY_INTERVALS,
    } = this.props;
    const settings = this.props.settings;
    const rankProcessRef = getTraceProcessLayerProcessRef(this.props);
    const rankLayout =
      rankProcessRef == null
        ? undefined
        : getTraceLayoutProcessLayoutByRef(traceLayout, rankProcessRef);
    const streamLayouts = rankLayout?.threadLayouts ?? [];
    const effectiveIsCollapsed = rankLayout
      ? rankLayout.isCollapsed === true
      : Boolean(isCollapsed);
    const baseBounds = combineBounds([
      getTraceBinaryBlockBounds(this.props.binaryBlockData),
      getStreamLayoutBounds(streamLayouts, traceLayout.currentBounds[1][0]),
      getProcessLayoutBounds(rankLayout),
    ]) as [[number, number], [number, number]];

    if (effectiveIsCollapsed && collapsedActivityIntervals.length > 0) {
      if (!rankLayout) {
        return expandBounds(baseBounds);
      }
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      collapsedActivityIntervals.forEach((interval) => {
        const { startX, endX } = interval;
        if (Number.isFinite(startX)) {
          minX = Math.min(minX, startX);
        }
        if (Number.isFinite(endX)) {
          maxX = Math.max(maxX, endX);
        }
        const y0 = getCollapsedActivityIntervalY({ rankLayout, settings, interval });
        const y1 =
          interval.height == null
            ? getCollapsedActivityOriginY(rankLayout, settings)
            : y0 + interval.height;
        if (Number.isFinite(y0) && Number.isFinite(y1)) {
          minY = Math.min(minY, y0, y1);
          maxY = Math.max(maxY, y0, y1);
        }
      });
      if (Number.isFinite(minX) && Number.isFinite(maxX)) {
        return expandBounds(
          combineBounds([
            baseBounds,
            [
              [minX, Number.isFinite(minY) ? minY : rankLayout.collapsedActivityY],
              [maxX, Number.isFinite(maxY) ? maxY : rankLayout.collapsedActivityY],
            ],
          ]) as [[number, number], [number, number]],
        );
      }
    }

    if (baseBounds) {
      return expandBounds(baseBounds);
    }
    return expandBounds(getProcessLayoutBounds(rankLayout));
  }

  /** By default layerFilter only apply to top-level layers
   * In this case we want TraceProcessLayer's sub layers to have per-view visibility as well
   */
  filterSubLayer(context: FilterContext): boolean {
    const layerFilter = this.context.deck?.props.layerFilter;
    if (layerFilter) {
      return layerFilter(context);
    }
    return true;
  }

  /** Handles summary and topology clicks on the owning composite layer where deck.gl dispatches events. */
  override onClick(info: PickingInfo, event: Parameters<Layer['onClick']>[1]): boolean {
    // deck.gl dispatches picked sublayer events to this composite, not its child onClick.
    if (info.sourceLayer?.id.endsWith('-collapsed-activity') && info.object) {
      const processRef = getTraceProcessLayerProcessRef(this.props);
      const layout =
        processRef == null
          ? undefined
          : getTraceLayoutProcessLayoutByRef(this.props.traceLayout, processRef);
      if (
        (layout?.isCollapsed ?? this.props.isCollapsed) &&
        processRef != null &&
        this.props.onToggleProcess
      ) {
        this.props.onToggleProcess(this.props.processId, processRef);
        return true;
      }
    }

    const topologySpanGroup = info.object as TraceTopologySpanGroup | null | undefined;
    if (
      isTopologySpanGroupInteractionLayerId(info.sourceLayer?.id) &&
      topologySpanGroup &&
      this.props.onToggleTopologySpanGroup
    ) {
      this.props.onToggleTopologySpanGroup(topologySpanGroup.representativeSpanRef);
      return true;
    }

    return super.onClick(info, event);
  }

  override getPickingInfo(
    params: GetPickingInfoParams,
  ): PickingInfo<
    | TraceDependencyRenderSource
    | TraceProcessActivityInterval
    | TraceProcessInfoObject
    | TraceLayoutOverflowLabelDatum
    | TraceRenderSpan
    | TraceTopologySpanGroupPickingObject
  > {
    const info = super.getPickingInfo(params) as PickingInfo<
      | TraceDependencyRenderSource
      | TraceProcessActivityInterval
      | TraceProcessInfoObject
      | TraceLayoutOverflowLabelDatum
      | TraceRenderSpan
      | SpanRef
      | SameProcessDependencyRef
      | TraceRankDependencyDatum
      | TraceTopologySpanGroup
      | TraceTopologySpanGroupPickingObject
    >;
    const sourceLayerId = params.sourceLayer?.id ?? '';
    if (isTopologySpanGroupInteractionLayerId(sourceLayerId) && info.object) {
      const topologySpanGroup = info.object as TraceTopologySpanGroup;
      info.object = createTraceTopologySpanGroupPickingObject(topologySpanGroup, this.props);
    } else if (
      sourceLayerId.includes('dependency-lines') &&
      info.object == null &&
      info.index >= 0
    ) {
      const dependencies = getTraceProcessLayerDependencies(this.props);
      const dependencyRef = dependencies.at(info.index);
      const source = dependencyRef
        ? getTraceLayoutDependencyRenderSource(this.props.traceLayout.traceGraph, dependencyRef)
        : null;
      if (dependencyRef == null) {
        logTraceProcessPickingDataWarning({
          key: `${this.props.id}:${sourceLayerId}:${info.index}:missing-binary-dependency-ref`,
          reason: 'missing-binary-dependency-ref',
          details: {
            ...getTraceProcessPickingContext({
              sourceLayerId,
              pickedIndex: info.index,
              props: this.props,
            }),
            binaryDependencyRefCount: dependencies.length,
            binaryDependencyRowCount: this.props.binaryDependencyLineData.data.length,
          },
        });
      } else if (source?.type !== 'trace-same-process-dependency') {
        logTraceProcessPickingDataWarning({
          key: `${this.props.id}:${sourceLayerId}:${info.index}:unresolved-dependency:${dependencyRef}`,
          reason: source == null ? 'missing-dependency-source' : 'unexpected-dependency-source',
          details: {
            ...getTraceProcessPickingContext({
              sourceLayerId,
              pickedIndex: info.index,
              props: this.props,
            }),
            ...getTraceDependencyPickingContext({ dependencyRef, props: this.props }),
            sourceType: source?.type,
          },
        });
      }
      info.object = source?.type === 'trace-same-process-dependency' ? source : undefined;
    } else if (
      sourceLayerId.includes('dependency-lines') &&
      isTraceRankDependencyDatum(info.object)
    ) {
      const dependency = getTraceLayoutDependencyRenderSource(
        this.props.traceLayout.traceGraph,
        info.object.dependencyRef,
      );
      if (dependency?.type !== 'trace-same-process-dependency') {
        logTraceProcessPickingDataWarning({
          key: `${this.props.id}:${sourceLayerId}:${info.index}:unresolved-dependency:${info.object.dependencyRef}`,
          reason: dependency == null ? 'missing-dependency-source' : 'unexpected-dependency-source',
          details: {
            ...getTraceProcessPickingContext({
              sourceLayerId,
              pickedIndex: info.index,
              props: this.props,
            }),
            ...getTraceDependencyPickingContext({
              dependencyRef: info.object.dependencyRef,
              props: this.props,
            }),
            sourceType: dependency?.type,
          },
        });
      }
      info.object = dependency?.type === 'trace-same-process-dependency' ? dependency : undefined;
    } else if (
      sourceLayerId.includes('block-rectangles') &&
      info.object == null &&
      info.index >= 0
    ) {
      const spanRef = this.props.binaryBlockData.spans.at(info.index);
      const source =
        spanRef != null ? getTraceRenderSpanDisplaySource(spanRef, this.props.traceLayout) : null;
      if (spanRef == null) {
        logTraceProcessPickingDataWarning({
          key: `${this.props.id}:${sourceLayerId}:${info.index}:missing-binary-span-ref`,
          reason: 'missing-binary-span-ref',
          details: {
            ...getTraceProcessPickingContext({
              sourceLayerId,
              pickedIndex: info.index,
              props: this.props,
            }),
            binarySpanRefCount: this.props.binaryBlockData.spans.length,
            binarySpanRowCount: this.props.binaryBlockData.data.length,
          },
        });
      } else if (!source) {
        logTraceProcessPickingDataWarning({
          key: `${this.props.id}:${sourceLayerId}:${info.index}:missing-span-source:${spanRef}`,
          reason: 'missing-span-source',
          details: {
            ...getTraceProcessPickingContext({
              sourceLayerId,
              pickedIndex: info.index,
              props: this.props,
            }),
            ...getTraceSpanPickingContext({ spanRef, props: this.props }),
          },
        });
      }
      info.object = source ?? undefined;
    }
    if (sourceLayerId.includes('collapsed-activity') && info.object) {
      const { processId, processName, rankNum } = this.props;
      const resolvedRankName = processName || processId;
      info.object = {
        type: 'trace-process-info',
        processId,
        rankNum,
        processName: resolvedRankName,
        copyText: JSON.stringify(
          {
            processId,
            rankNum,
            processName: resolvedRankName,
          },
          null,
          2,
        ),
      };
    }
    return info as PickingInfo<
      | TraceDependencyRenderSource
      | TraceProcessActivityInterval
      | TraceProcessInfoObject
      | TraceLayoutOverflowLabelDatum
      | TraceRenderSpan
      | TraceTopologySpanGroupPickingObject
    >;
  }

  /** Returns base trace sublayers in their draw order. */
  private buildBaseTraceLayers(layers: readonly (Layer | null | undefined)[]): Layer[] {
    return layers.filter((layer): layer is Layer => Boolean(layer));
  }

  renderLayers() {
    const {
      // streams,
      onSpanClick,
      rankIndex,
      settings,
      traceLayout,
      colorScheme,
      highlightedSpanRefs,
      selectedSpanRefs = EMPTY_SELECTED_SPAN_REFS,
      updateTrigger,
      binaryBlockData,
      binaryDependencyLineData,
      isCollapsed,
      spanLabelPlacement,
      collapsedActivityDirection,
      collapsedActivityIntervals = EMPTY_TRACE_PROCESS_ACTIVITY_INTERVALS,
      overflowLabels = EMPTY_TRACE_LAYOUT_OVERFLOW_LABELS,
      topologySpanGroups = EMPTY_TRACE_TOPOLOGY_SPAN_GROUPS,
      onToggleTopologySpanGroup,
      fontFamily,
    } = this.props;
    const spans = getTraceProcessLayerSpans(this.props);
    this.ensureDerivedState();
    const {
      maxCollapsedActivity = 0,
      visibleHoveredBlock,
      visibleHoveredBlockData = EMPTY_HOVERED_TRACE_RENDER_SPANS,
      visibleDependencyData = EMPTY_TRACE_RANK_DEPENDENCY_DATA,
      blockOpacityData = binaryBlockData.data,
      blockOpacityValues,
      blockOpacityVersion = 0,
      topologySpanGroupRepresentativeRefs = EMPTY_TRACE_TOPOLOGY_SPAN_GROUP_REPRESENTATIVE_REFS,
      spanLabelRetainedRowCount = 0,
      spanLabelCharacterLimit = 0,
      spanLabelSpans = EMPTY_TRACE_SPAN_LABEL_REFS,
      spanLabelSourceIndices,
    } = this.state as Partial<TraceProcessLayerState>;
    const rankProcessRef = getTraceProcessLayerProcessRef(this.props);
    const rankLayout =
      rankProcessRef == null
        ? undefined
        : getTraceLayoutProcessLayoutByRef(traceLayout, rankProcessRef);

    const effectiveIsCollapsed = rankLayout
      ? rankLayout.isCollapsed === true
      : Boolean(isCollapsed);

    const geometryShapeTrigger = getTraceProcessLayerGeometryShapeTrigger(traceLayout);
    const geometryUpdateTriggers = makeGeometryUpdateTriggers(
      settings,
      traceLayout,
      updateTrigger,
      geometryShapeTrigger,
    );
    const blockGeometryUpdateTriggers = makeGeometryUpdateTriggers(
      settings,
      traceLayout,
      updateTrigger,
      binaryBlockData,
    );
    const dependencyGeometryUpdateTriggers = makeGeometryUpdateTriggers(
      settings,
      traceLayout,
      updateTrigger,
      binaryDependencyLineData,
    );
    const geometryContext = visibleHoveredBlock
      ? buildTraceLayoutGeometryDerivationContext(traceLayout)
      : undefined;
    const spanLabelGeometryUpdateTriggers = makeGeometryUpdateTriggers(
      settings,
      traceLayout,
      updateTrigger,
      binaryBlockData,
    );
    const colorUpdateTriggers = [
      ...makeColorUpdateTriggers(settings, highlightedSpanRefs),
      colorScheme,
    ];
    const blockFadeHighlightedSpanRefs = getTraceProcessBlockFadeSpanRefs(this.props);
    const blockFadeOpacityMultiplier = getTraceProcessBlockFadeOpacityMultiplier(this.props);
    const spanLabelColorUpdateTriggers = [
      ...makeColorUpdateTriggers(settings, blockFadeHighlightedSpanRefs),
      colorScheme,
      blockFadeOpacityMultiplier,
      this.props.outsideSpanLabelColor,
    ];
    const minSpanWidthPixels = settings.minSpanWidthPixels ?? DEFAULT_SPAN_WIDTH_MIN_PIXELS;
    const graphColorResolver = createTraceGraphColorResolver({
      traceGraph: traceLayout.traceGraph,
      colorScheme,
      settings,
      highlightedSpanRefs: undefined,
    });
    const collapsedActivityOpacityMultiplier = shouldFadeCollapsedActivity({
      layerId: this.props.id,
      selectedSpanRefs,
      highlightedSpanRefs,
    })
      ? getHighlightFadeMultiplier(settings)
      : 1;
    const collapsedActivityOriginY = rankLayout
      ? getCollapsedActivityOriginY(rankLayout, settings)
      : 0;
    const layoutDensityKey = settings.layoutDensity ?? 'comfortable';
    const { spanLabelFontSize, spanLabelPosition } = getLayoutDensityPreset(layoutDensityKey);
    const isInsideBlockText = spanLabelPosition === 'inside';
    const blockBinaryModelMatrix = this.props.modelMatrix;
    const dependencyBinaryModelMatrix = this.props.modelMatrix;

    const showBaseDependencies =
      settings.showDependencies && !visibleHoveredBlock && !effectiveIsCollapsed;
    let dependencyLineLayer: Layer | boolean = settings.showDependencies !== false;
    dependencyLineLayer &&= !shouldUseBinaryStraightDependencyLineData({
      settings,
    })
      ? new DependencyArrowLayer<TraceRankDependencyDatum, { rankIndex: number }>(
          this.getSubLayerProps({
            id: 'dependency-lines',
            visible: showBaseDependencies,
          }),
          {
            data: visibleDependencyData,
            modelMatrix: dependencyBinaryModelMatrix,
            positionFormat: 'XY',
            updateTriggers: {
              getPath: dependencyGeometryUpdateTriggers,
              getColor: colorUpdateTriggers,
              getMarkerColor: colorUpdateTriggers,
              getArcHeight: dependencyGeometryUpdateTriggers,
            },
            ...(settings.transitions
              ? {
                  transitions: {
                    getPath: TRACE_SPAN_POSITION_TRANSITION,
                  },
                }
              : {}),
            getPath: (dependency: TraceRankDependencyDatum) => dependency.path,
            getColor: (dependency: TraceRankDependencyDatum) => dependency.color,
            getMarkerColor: (dependency: TraceRankDependencyDatum) => dependency.markerColor,
            getDirection: (dependency: TraceRankDependencyDatum) => dependency.direction,
            getMarkerPlacements: (dependency: TraceRankDependencyDatum) =>
              dependency.markerPlacements,
            getMarkerSize: [2, 1],
            getWidth: (dependency: TraceRankDependencyDatum) => dependency.width,
            markerSizeScale: SAME_PROCESS_DEPENDENCY_LINE_WIDTH_PX * PATH_DEPENDENCY_MARKER_SIZE,
            widthUnits: 'pixels',
            pickable: true,
            autoHighlight: true,
            highlightColor: TRACE_COLOR.DEPENDENCY_HIGHLIGHT as [number, number, number, number],
            mode: settings.lineRoutingMode === 'curve' ? 'arc' : 'line',
            getArcTilt: 90,
            getArcHeight: (dependency: TraceRankDependencyDatum) => dependency.arcHeight,
            rankIndex,
            parameters: {
              blend: false,
              depthWriteEnabled: false,
              depthCompare: 'always',
            },
          },
        )
      : new LineLayer<TraceRankDependencyDatum, { rankIndex: number }>({
          ...this.getSubLayerProps({
            id: 'dependency-lines',
            visible: showBaseDependencies,
          }),
          data: binaryDependencyLineData.data as never,
          modelMatrix: dependencyBinaryModelMatrix,
          positionFormat: 'XY',
          getSourcePosition: [0, 0, 0],
          getTargetPosition: [0, 0, 0],
          getColor: TRACE_COLOR.DEPENDENCY_LINE,
          getWidth: SAME_PROCESS_DEPENDENCY_LINE_WIDTH_PX,
          widthUnits: 'pixels',
          pickable: true,
          autoHighlight: true,
          highlightColor: TRACE_COLOR.DEPENDENCY_HIGHLIGHT as [number, number, number, number],
          updateTriggers: {
            getSourcePosition: dependencyGeometryUpdateTriggers,
            getTargetPosition: dependencyGeometryUpdateTriggers,
            getColor: colorUpdateTriggers,
            getWidth: [SAME_PROCESS_DEPENDENCY_LINE_WIDTH_PX],
          },
          parameters: {
            blend: false,
            depthWriteEnabled: false,
            depthCompare: 'always',
          },
          rankIndex,
        });

    const blockRectangleLayer = new BlockLayer<SpanRef, { rankIndex: number }>(
      this.getSubLayerProps({
        id: 'block-rectangles',
        visible: !visibleHoveredBlock && !effectiveIsCollapsed,
      }),
      {
        data: blockOpacityData as never,
        modelMatrix: blockBinaryModelMatrix,
        opacity: settings.showPathsOnly ? 0.25 : 1,
        positionFormat: 'XY',
        getPosition: getTraceBinaryBlockPositionPlaceholder,
        getSize: getTraceBinaryBlockSizePlaceholder,
        getFillColor: TRACE_COLOR.SPAN_FINISHED_FILL,
        getLineColor: TRACE_COLOR.SPAN_FINISHED_LINE,
        getOpacity: 1,
        overrideColor: TRACE_COLOR.SPAN_SEARCH_NON_MATCH,
        getColorOverride: 0,
        getLineWidth: SPAN_LINE_WIDTH_PX,
        updateTriggers: {
          getPosition: blockGeometryUpdateTriggers,
          getSize: blockGeometryUpdateTriggers,
          getFillColor: colorUpdateTriggers,
          getLineColor: colorUpdateTriggers,
          getOpacity: [blockOpacityVersion],
          getColorOverride: [blockOpacityVersion],
        },
        ...(settings.transitions
          ? {
              transitions: {
                getPosition: TRACE_SPAN_POSITION_TRANSITION,
                getSize: TRACE_SPAN_POSITION_TRANSITION,
              },
            }
          : {}),
        lineWidthUnits: 'pixels',
        widthMinPixels: minSpanWidthPixels,
        heightMinPixels: SPAN_HEIGHT_MIN_PIXELS,
        pickable: true,
        autoHighlight: true,
        highlightColor: TRACE_COLOR.SPAN_HIGHLIGHT as [number, number, number, number],
        parameters: {
          blend: blockOpacityValues != null,
          depthWriteEnabled: true,
          depthCompare: 'less-equal',
        },
        onClick: onSpanClick,
        rankIndex,
      },
    );

    const blockRectangleHoveredLayer = new BlockLayer<TraceRenderSpan, { rankIndex: number }>(
      this.getSubLayerProps({
        id: 'block-rectangle-hovered',
        visible: !!visibleHoveredBlock && !effectiveIsCollapsed,
      }),
      {
        data: visibleHoveredBlockData,
        positionFormat: 'XY',
        getPosition: (span: TraceRenderSpan) => {
          const bbox = getTraceRenderSpanGeometry(span, traceLayout, geometryContext);
          if (!bbox) {
            return [0, 0];
          }
          return [bbox[0], bbox[1]];
        },
        getSize: (span: TraceRenderSpan) => {
          const bbox = getTraceRenderSpanGeometry(span, traceLayout, geometryContext);
          if (!bbox) {
            return [0, 0];
          }
          return [bbox[2] - bbox[0], bbox[3] - bbox[1]];
        },
        getFillColor: HOVERED_BLOCK_FILL_COLOR,
        getLineColor: HOVERED_BLOCK_LINE_COLOR,
        getLineWidth: 1.5,
        updateTriggers: {
          getPosition: geometryUpdateTriggers,
          getSize: geometryUpdateTriggers,
          getFillColor: colorUpdateTriggers,
          getLineColor: colorUpdateTriggers,
          getLineWidth: colorUpdateTriggers,
        },
        ...(settings.transitions
          ? {
              transitions: {
                getPosition: TRACE_SPAN_POSITION_TRANSITION,
                getSize: TRACE_SPAN_POSITION_TRANSITION,
              },
            }
          : {}),
        lineWidthUnits: 'pixels',
        widthMinPixels: minSpanWidthPixels,
        heightMinPixels: SPAN_HEIGHT_MIN_PIXELS,
        pickable: true,
        autoHighlight: true,
        highlightColor: TRACE_COLOR.SPAN_HIGHLIGHT as [number, number, number, number],
        parameters: {
          blend: false,
          depthWriteEnabled: true,
          depthCompare: 'less-equal',
        },
        onClick: onSpanClick,
        rankIndex,
      },
    );

    const mergedOverflowLabelData = overflowLabels;

    const blockNameTextSize = isInsideBlockText ? spanLabelFontSize : 10;
    const blockNameTextSizeCommonUnits = blockNameTextSize * SPAN_LABEL_FONT_SIZE_COMMON_UNIT_SCALE;
    // If we are rendering text outside the block, we apply a minimum cutoff to avoid a cluttered view.
    const clipRectCutoffPixels: [number, number] = isInsideBlockText
      ? [0, blockNameTextSize]
      : [56, blockNameTextSize];
    const shouldRenderBlockLabels = !effectiveIsCollapsed;
    const spanLabelTextUpdateTriggers =
      topologySpanGroupRepresentativeRefs.size > 0
        ? [
            spanLabelSpans.length,
            updateTrigger ?? 0,
            topologySpanGroupRepresentativeRefs,
            spanLabelRetainedRowCount,
            spanLabelCharacterLimit,
          ]
        : [
            spanLabelSpans.length,
            updateTrigger ?? 0,
            spanLabelRetainedRowCount,
            spanLabelCharacterLimit,
          ];
    const blockLabelLayerProps = this.getSubLayerProps({
      id: `${settings.enableFastTextLayer === true ? 'fast-' : ''}block-labels-${isInsideBlockText ? 'inside' : 'above'}`,
      visible: shouldRenderBlockLabels,
    });
    const spanLabelModelMatrix = blockBinaryModelMatrix;
    /** Returns the anchor position for one span label. */
    const getSpanLabelPosition = (
      span: SpanRef,
      objectInfo?: { readonly index?: number },
    ): [number, number] => {
      const bbox = getTraceBinaryBlockSpanLabelGeometry({
        binaryBlockData,
        rowIndex:
          (this.state as TraceProcessLayerState).partitionedLabelSourceIndices?.get(span) ??
          getTraceSpanLabelSourceIndex({
            labelIndex: objectInfo?.index,
            sourceIndices: spanLabelSourceIndices,
            span,
            sampledSpans: spanLabelSpans,
            spans,
          }),
      });
      if (!bbox) {
        return HIDDEN_SPAN_LABEL_POSITION;
      }
      return isInsideBlockText ? [bbox[0], bbox[1]] : [bbox[0], bbox[1] + 0.025];
    };
    /** Returns the local content box used to hide labels that exceed their span. */
    const getSpanLabelContentBox = (
      span: SpanRef,
      objectInfo?: { readonly index?: number },
    ): [number, number, number, number] => {
      const bbox = getTraceBinaryBlockSpanLabelGeometry({
        binaryBlockData,
        rowIndex:
          (this.state as TraceProcessLayerState).partitionedLabelSourceIndices?.get(span) ??
          getTraceSpanLabelSourceIndex({
            labelIndex: objectInfo?.index,
            sourceIndices: spanLabelSourceIndices,
            span,
            sampledSpans: spanLabelSpans,
            spans,
          }),
      });
      if (!bbox) {
        return EMPTY_SPAN_LABEL_BOX;
      }
      const width = bbox[2] - bbox[0];
      return isInsideBlockText ? [0, -0.5, width, 2] : [0, -1, width, 2];
    };
    /** Returns the 16-bit clip rectangle consumed by the experimental fast text path. */
    const getSpanLabelClipRect = (
      span: SpanRef,
      objectInfo?: { readonly index?: number },
    ): [number, number, number, number] => {
      const bbox = getTraceBinaryBlockSpanLabelGeometry({
        binaryBlockData,
        rowIndex:
          (this.state as TraceProcessLayerState).partitionedLabelSourceIndices?.get(span) ??
          getTraceSpanLabelSourceIndex({
            labelIndex: objectInfo?.index,
            sourceIndices: spanLabelSourceIndices,
            span,
            sampledSpans: spanLabelSpans,
            spans,
          }),
      });
      if (!bbox) {
        return EMPTY_SPAN_LABEL_BOX;
      }
      return [0, -1, Math.min(32767, Math.max(0, bbox[2] - bbox[0])), 2];
    };
    /** Returns the resolved text color for one span label. */
    const getSpanLabelColor = (span: SpanRef) =>
      getTraceRenderSpanTextColorWithBlockFade({
        span,
        graphColorResolver,
        isInsideBlockText,
        outsideSpanLabelColor: this.props.outsideSpanLabelColor,
        blockFadeHighlightedSpanRefs,
        colorOverrideHighlightedSpanRefs: this.props.blockFadeHighlightedSpanRefs,
        blockFadeOpacityMultiplier,
      });
    /** Returns one label after applying topology suppression and the row's glyph budget. */
    const getSpanLabelText = (span: SpanRef): string => {
      if (topologySpanGroupRepresentativeRefs.has(span) || spanLabelCharacterLimit === 0) {
        return '';
      }
      return truncateTraceSpanLabel(
        getTraceRenderSpanName(span, traceLayout),
        spanLabelCharacterLimit,
      );
    };

    const blockNamesLayer =
      settings.enableFastTextLayer === true
        ? new TraceSpanLabelFastTextLayer<SpanRef>(blockLabelLayerProps, {
            data: isInsideBlockText
              ? spanLabelSpans
              : ((this.state as TraceProcessLayerState).ordinaryLabels ?? spanLabelSpans),
            modelMatrix: spanLabelModelMatrix,
            updateTriggers: {
              getText: spanLabelTextUpdateTriggers,
              getTextUtf8: spanLabelTextUpdateTriggers,
              getPosition: [...spanLabelGeometryUpdateTriggers, spanLabelPosition],
              getClipRect: [...spanLabelGeometryUpdateTriggers, spanLabelPosition],
              getColor: spanLabelColorUpdateTriggers,
            },
            pickable: false,
            getPosition: getSpanLabelPosition,
            getClipRect: getSpanLabelClipRect,
            getContentBox: getSpanLabelContentBox,
            contentCutoffPixels: clipRectCutoffPixels,
            getTextUtf8: (span: SpanRef, out) => {
              if (topologySpanGroupRepresentativeRefs.has(span) || spanLabelCharacterLimit === 0) {
                return false;
              }
              const resolved = getTraceGraphSpanNameUtf8(traceLayout.traceGraph, span, out);
              if (resolved) {
                capTraceSpanLabelUtf8View(out, spanLabelCharacterLimit);
              }
              return resolved;
            },
            singleLine: true,
            getText: getSpanLabelText,
            pixelOffset: isInsideBlockText ? [INSIDE_BLOCK_LABEL_LEFT_INSET_PX, 0] : [0, 0],
            getPixelOffset: isInsideBlockText ? [INSIDE_BLOCK_LABEL_LEFT_INSET_PX, 0] : [0, 0],
            contentAlignHorizontal: spanLabelPlacement === 'start' ? 'start' : 'center',
            textAnchor: spanLabelPlacement === 'start' ? 'start' : 'middle',
            alignmentBaseline: isInsideBlockText ? 'top' : 'bottom',
            getColor: getSpanLabelColor,
            size: blockNameTextSizeCommonUnits,
            sizeUnits: 'common',
            fontFamily,
            parameters: {
              blend: true,
              depthWriteEnabled: false,
              depthCompare: 'always',
            },
          })
        : new TraceDeferredTextLayer<SpanRef>(blockLabelLayerProps, {
            data: isInsideBlockText
              ? spanLabelSpans
              : ((this.state as TraceProcessLayerState).ordinaryLabels ?? spanLabelSpans),
            modelMatrix: spanLabelModelMatrix,
            updateTriggers: {
              getPath: blockGeometryUpdateTriggers,
              getText: spanLabelTextUpdateTriggers,
              getPosition: [...spanLabelGeometryUpdateTriggers, spanLabelPosition],
              getContentBox: [...spanLabelGeometryUpdateTriggers, spanLabelPosition],
              getColor: spanLabelColorUpdateTriggers,
            },
            fontFamily,
            ...(settings.transitions
              ? {
                  transitions: {
                    getPosition: TRACE_SPAN_POSITION_TRANSITION,
                    getContentBox: TRACE_SPAN_POSITION_TRANSITION,
                  },
                }
              : {}),
            getPosition: getSpanLabelPosition,
            getContentBox: getSpanLabelContentBox,
            contentCutoffPixels: clipRectCutoffPixels,
            getText: getSpanLabelText,
            getPixelOffset: isInsideBlockText ? [INSIDE_BLOCK_LABEL_LEFT_INSET_PX, 0] : [0, 0],
            contentAlignHorizontal: spanLabelPlacement === 'start' ? 'start' : 'center',
            getTextAnchor: spanLabelPlacement === 'start' ? 'start' : 'middle',
            getAlignmentBaseline: isInsideBlockText ? 'top' : 'bottom',
            getColor: getSpanLabelColor,
            getSize: blockNameTextSizeCommonUnits,
            sizeUnits: 'common',
            _subLayerProps: {
              characters: {
                type: TraceSpanLabelMultiIconLayer,
              },
            },
            pickable: false,
            parameters: {
              blend: true,
              depthWriteEnabled: false,
              depthCompare: 'always',
            },
          });

    const overflowLabelLayer = new TraceDeferredTextLayer<TraceLayoutOverflowLabelDatum>(
      this.getSubLayerProps({
        id: 'overflow-labels',
        visible: mergedOverflowLabelData.length > 0,
      }),
      {
        data: mergedOverflowLabelData,
        updateTriggers: {
          getPosition: [...geometryUpdateTriggers, effectiveIsCollapsed],
          getContentBox: [...geometryUpdateTriggers, effectiveIsCollapsed],
          getText: [mergedOverflowLabelData],
        },
        ...(settings.transitions
          ? {
              transitions: {
                getPosition: TRACE_SPAN_POSITION_TRANSITION,
                getContentBox: TRACE_SPAN_POSITION_TRANSITION,
              },
            }
          : {}),
        // Keep overflow notices out of the zoomed content-box alignment path, which distorts text.
        getPosition: (datum: TraceLayoutOverflowLabelDatum) => [0, datum.y],
        getContentBox: () => [0, 0, -1, -1],
        contentCutoffPixels: [0, 0],
        getText: (datum: TraceLayoutOverflowLabelDatum) => datum.text,
        contentAlignHorizontal: 'none',
        getTextAnchor: 'start',
        getAlignmentBaseline: 'center',
        getPixelOffset: [6, 0],
        getColor: TRACE_COLOR.THREAD_TEXT,
        getSize: 10,
        sizeUnits: 'pixels',
        sizeMaxPixels: 14,
        fontFamily,
        fontWeight: 500,
        wordBreak: 'break-word',
        maxWidth: 400,
        pickable: true,
        parameters: {
          blend: true,
          depthWriteEnabled: false,
          depthCompare: 'always',
        },
      },
    );

    /** Resolves the representative span geometry used by its topology badge and label. */
    const getTopologySpanGroupGeometry = (
      group: Readonly<TraceTopologySpanGroup>,
    ): TraceSpanLabelGeometry | null => {
      const bbox = getTraceRenderSpanGeometry(group.representativeSpanRef, traceLayout);
      return bbox ? [bbox[0], bbox[1], bbox[2], bbox[3]] : null;
    };
    const topologySpanGroupExpandBadgeLayer =
      topologySpanGroups.length > 0 && onToggleTopologySpanGroup != null
        ? new TextLayer<TraceTopologySpanGroup>(
            this.getSubLayerProps({
              id: 'topology-span-group-expand-badges',
              visible: !effectiveIsCollapsed,
            }),
            {
              data: topologySpanGroups,
              modelMatrix: spanLabelModelMatrix,
              getPosition: (group) => {
                const bbox = getTopologySpanGroupGeometry(group);
                if (!bbox) {
                  return HIDDEN_SPAN_LABEL_POSITION;
                }
                return [bbox[0], (bbox[1] + bbox[3]) / 2];
              },
              getContentBox: (group) => {
                const bbox = getTopologySpanGroupGeometry(group);
                if (!bbox) {
                  return EMPTY_SPAN_LABEL_BOX;
                }
                return [0, -2, bbox[2] - bbox[0], 4];
              },
              contentCutoffPixels: TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_CUTOFF,
              getText: (group) => (group.isExpanded ? '-' : '+'),
              getColor: (group) =>
                getTraceRenderSpanFillColorWithBlockFade({
                  span: group.representativeSpanRef,
                  graphColorResolver,
                  blockFadeHighlightedSpanRefs,
                  colorOverrideHighlightedSpanRefs: this.props.blockFadeHighlightedSpanRefs,
                  blockFadeOpacityMultiplier,
                }),
              getSize: TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_TEXT_SIZE_PX,
              sizeUnits: 'pixels',
              getTextAnchor: 'start',
              getAlignmentBaseline: 'center',
              getPixelOffset: [TOPOLOGY_SPAN_GROUP_BADGE_LEFT_OFFSET_PX, 0],
              fontFamily,
              fontWeight: 600,
              background: true,
              getBackgroundColor: (group) =>
                getTraceRenderSpanTextColorWithBlockFade({
                  span: group.representativeSpanRef,
                  graphColorResolver,
                  isInsideBlockText,
                  blockFadeHighlightedSpanRefs,
                  colorOverrideHighlightedSpanRefs: this.props.blockFadeHighlightedSpanRefs,
                  blockFadeOpacityMultiplier,
                }),
              backgroundPadding: TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_PADDING,
              backgroundBorderRadius: 0,
              _subLayerProps: {
                background: {
                  type: TopologySpanGroupBadgeBackgroundLayer,
                },
              },
              pickable: onToggleTopologySpanGroup != null,
              updateTriggers: {
                getPosition: [
                  ...spanLabelGeometryUpdateTriggers,
                  spanLabelPosition,
                  topologySpanGroups,
                ],
                getContentBox: [
                  ...spanLabelGeometryUpdateTriggers,
                  spanLabelPosition,
                  topologySpanGroups,
                ],
                getText: [topologySpanGroups],
                getColor: spanLabelColorUpdateTriggers,
                getBackgroundColor: spanLabelColorUpdateTriggers,
              },
              parameters: {
                blend: true,
                depthWriteEnabled: false,
                depthCompare: 'always',
              },
            },
          )
        : null;
    const topologySpanGroupLabelLayer =
      topologySpanGroups.length > 0
        ? new TextLayer<TraceTopologySpanGroup>(
            this.getSubLayerProps({
              id: 'topology-span-group-labels',
              visible: !effectiveIsCollapsed,
            }),
            {
              data: topologySpanGroups,
              modelMatrix: spanLabelModelMatrix,
              getPosition: (group) => {
                const bbox = getTopologySpanGroupGeometry(group);
                if (!bbox) {
                  return HIDDEN_SPAN_LABEL_POSITION;
                }
                return isInsideBlockText ? [bbox[0], bbox[1]] : [bbox[0], bbox[1] + 0.025];
              },
              getContentBox: (group) => {
                const bbox = getTopologySpanGroupGeometry(group);
                if (!bbox) {
                  return EMPTY_SPAN_LABEL_BOX;
                }
                const width = bbox[2] - bbox[0];
                return isInsideBlockText ? [0, -0.5, width, 2] : [0, -1, width, 2];
              },
              contentCutoffPixels: clipRectCutoffPixels,
              getText: (group) => getTraceTopologySpanGroupLabel(group, traceLayout),
              getColor: (group) =>
                getTraceRenderSpanTextColorWithBlockFade({
                  span: group.representativeSpanRef,
                  graphColorResolver,
                  isInsideBlockText,
                  blockFadeHighlightedSpanRefs,
                  colorOverrideHighlightedSpanRefs: this.props.blockFadeHighlightedSpanRefs,
                  blockFadeOpacityMultiplier,
                }),
              getSize: blockNameTextSize,
              contentAlignHorizontal: 'start',
              getTextAnchor: 'start',
              getAlignmentBaseline: isInsideBlockText ? 'top' : 'bottom',
              getPixelOffset: [
                onToggleTopologySpanGroup
                  ? TOPOLOGY_SPAN_GROUP_BADGE_LEFT_OFFSET_PX +
                    TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_SIZE_PX +
                    TOPOLOGY_SPAN_GROUP_EXPAND_BADGE_GAP_PX
                  : 0,
                0,
              ],
              fontFamily,
              pickable: false,
              updateTriggers: {
                getPosition: [
                  ...spanLabelGeometryUpdateTriggers,
                  spanLabelPosition,
                  topologySpanGroups,
                ],
                getContentBox: [
                  ...spanLabelGeometryUpdateTriggers,
                  spanLabelPosition,
                  topologySpanGroups,
                ],
                getText: [...spanLabelTextUpdateTriggers, topologySpanGroups],
                getColor: spanLabelColorUpdateTriggers,
              },
              parameters: {
                blend: true,
                depthWriteEnabled: false,
                depthCompare: 'always',
              },
            },
          )
        : null;

    const enableHatchedProcessOverviews = settings.enableHatchedProcessOverviews === true;
    // Hidden layers still initialize their extensions. Omit unused overviews entirely and give
    // each fill mode its own stable ID so deck.gl initializes/finalizes pattern textures on toggle.
    const collapsedActivityLayer =
      this.props.visible &&
      rankLayout &&
      effectiveIsCollapsed &&
      collapsedActivityIntervals.length > 0
        ? new BlockLayer<
            TraceProcessActivityInterval,
            FillStyleExtensionProps<TraceProcessActivityInterval>
          >(
            this.getSubLayerProps({
              id: enableHatchedProcessOverviews
                ? 'hatched-collapsed-activity'
                : 'collapsed-activity',
            }),
            {
              data: collapsedActivityIntervals,
              positionFormat: 'XY',
              getPosition: (interval) => [
                interval.startX,
                rankLayout
                  ? getCollapsedActivityIntervalY({ rankLayout, settings, interval })
                  : collapsedActivityOriginY,
              ],
              getSize: (interval) => {
                if (interval.height != null && Number.isFinite(interval.height)) {
                  return [interval.endX - interval.startX, interval.height];
                }
                const normalized =
                  maxCollapsedActivity > 0
                    ? Math.min(1, interval.activity / maxCollapsedActivity)
                    : 0;
                const h =
                  COLLAPSED_ACTIVITY_MIN_WIDTH_PX +
                  normalized * (COLLAPSED_ACTIVITY_MAX_WIDTH_PX - COLLAPSED_ACTIVITY_MIN_WIDTH_PX);
                return [
                  interval.endX - interval.startX,
                  collapsedActivityDirection === 'down' ? h : -h,
                ];
              },
              getFillColor: (interval) => {
                return getCollapsedActivityFillColor(interval, collapsedActivityOpacityMultiplier);
              },
              extensions: enableHatchedProcessOverviews
                ? COLLAPSED_ACTIVITY_FILL_PATTERN_EXTENSIONS
                : COLLAPSED_ACTIVITY_NO_FILL_PATTERN_EXTENSIONS,
              fillPatternSizeUnits: 'pixels',
              fillPatternMapping: COLLAPSED_ACTIVITY_FILL_PATTERNS,
              getFillPattern: getCollapsedActivityFillPattern,
              getFillPatternScale: 1,
              getLineWidth: 0,
              heightMinPixels: enableHatchedProcessOverviews ? 2 : SPAN_HEIGHT_MIN_PIXELS,
              pickable: true,
              parameters: {
                blend: true,
                depthWriteEnabled: true,
                depthCompare: 'less-equal',
              },
              updateTriggers: {
                getPosition: [collapsedActivityOriginY],
                getSize: [maxCollapsedActivity, collapsedActivityDirection],
                getFillColor: [collapsedActivityOpacityMultiplier],
              },
            },
          )
        : null;

    const baseTraceLayers = this.buildBaseTraceLayers([
      // backgroundColorLayer,
      collapsedActivityLayer,
      dependencyLineLayer || null,
      blockRectangleLayer,
      blockRectangleHoveredLayer,
      blockNamesLayer,
      !isInsideBlockText && ((this.state as TraceProcessLayerState).outlinedLabels?.length ?? 0) > 0
        ? blockNamesLayer.clone({
            id: `${blockNamesLayer.id}-selected`,
            data: (this.state as TraceProcessLayerState).outlinedLabels,
            pixelOffset: [0, -SELECTED_SPAN_BORDER_WIDTH_PX],
            getPixelOffset: [0, -SELECTED_SPAN_BORDER_WIDTH_PX],
          })
        : null,
      overflowLabelLayer,
      topologySpanGroupExpandBadgeLayer,
      topologySpanGroupLabelLayer,
    ]);
    return baseTraceLayers;
  }
}

/** Resolves one process layer row ref from prepared props or layout row metadata. */
function getTraceProcessLayerProcessRef(
  props: Partial<
    Pick<TraceProcessLayerProps, 'processId' | 'rankIndex' | 'rankProcessRef' | 'traceLayout'>
  >,
): TraceLayoutRow['processRef'] | undefined {
  if (props.rankProcessRef != null) {
    return props.rankProcessRef;
  }
  return (
    props.traceLayout?.renderRows.find((row) => row.processId === props.processId)?.processRef ??
    props.traceLayout?.processLayouts[props.rankIndex ?? -1]?.processRef
  );
}

/** Returns stable layout identity used by hover and curve geometry accessors. */
function getTraceProcessLayerGeometryShapeTrigger(
  traceLayout: Readonly<TraceLayout> | undefined,
): unknown {
  return traceLayout ?? '';
}

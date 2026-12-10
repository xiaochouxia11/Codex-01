import { CompositeLayer, LayerProps } from '@deck.gl/core';
import { LineLayer } from '@deck.gl/layers';
import { Matrix4 } from '@math.gl/core';
import { DependencyArrowLayer, PathDirection } from 'traces.gl/infovis-layers';

import {
  buildTraceLayoutGeometryDerivationContext,
  getCrossProcessDependencyRefIndex,
  getTraceDependencyAggregateLineWidth,
  getCrossRankDependencyLineColor,
  getSelectedCrossRankDependencyLineColor,
  getTraceLayoutDependencyRenderSource,
  isCrossProcessDependencyRef,
  TRACE_COLOR,
  TraceColorScheme,
} from '../../trace';
import { combineBounds, expandBounds, getCrossProcessDependencyBounds } from './layer-bounds-utils';
import {
  buildTraceHoveredDependencyEndpointOverlayLayer,
  getTraceHoveredDependencyEndpointSpanRefs,
  prepareTraceHoveredDependencyEndpointHighlights,
} from './trace-hovered-dependency-endpoints';
import {
  applyDependencyLineOpacity,
  applyDependencyMarkerOpacity,
  getDependencyOpacityMultiplier,
  makeColorUpdateTriggers,
  makeGeometryUpdateTriggers,
  TRACE_SPAN_POSITION_TRANSITION,
} from './trace-layer-utils';
import {
  getTraceLayoutSelectedCrossProcessDependencyGeometry,
  getTraceLayoutSpanGeometryBySpanRef,
  getTraceLayoutSpanVisibilityBySpanRef,
  getTraceLayoutVisibleCrossProcessDependencyGeometry,
} from './trace-layout-geometry';

import type {
  CrossProcessDependencyRef,
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessDependencyRefSource,
  TraceCrossProcessDependencyRenderSource,
  TraceDeckBinaryCrossProcessDependencyLineData,
  TraceGraphSelectedCrossProcessDependencySource,
  TraceLayout,
  TraceLayoutGeometryDerivationContext,
  TraceRefSource,
  TraceRenderSpan,
  TraceVisSettings,
} from '../../trace';
import type { TraceHoveredDependencyEndpoint } from './trace-hovered-dependency-endpoints';
import type { GetPickingInfoParams, Layer, PickingInfo, UpdateParameters } from '@deck.gl/core';

const CROSS_PROCESS_DEPENDENCY_LINE_WIDTH_PX = 1;
const CROSS_PROCESS_DEPENDENCY_OPACITY_MULTIPLIER = 0.75;
const SELECTED_CROSS_PROCESS_DEPENDENCY_LINE_WIDTH_PX = 2;
const PATH_DEPENDENCY_MARKER_SIZE = 3;
const FORWARD_DEPENDENCY_MARKER_PLACEMENTS = [1];
const BIDIRECTIONAL_DEPENDENCY_MARKER_PLACEMENTS = [1];
const SELECTED_CROSS_PROCESS_DEPENDENCY_PARAMETERS = {
  blend: false,
  depthTest: true,
  depthWriteEnabled: true,
  depthCompare: 'always',
} as const;
const EMPTY_SELECTED_CROSS_PROCESS_DEPENDENCIES: readonly TraceSelectedCrossProcessDependencySource[] =
  [];
const EMPTY_CROSS_PROCESS_DEPENDENCY_REFS: TraceCrossProcessDependencyRefSource = Object.freeze({
  length: 0,
  at: () => undefined,
  *[Symbol.iterator](): Iterator<CrossProcessDependencyRef> {},
});
const EMPTY_LAYER_UPDATE_TRIGGER = {};
const EMPTY_LAYER_UPDATE_TRIGGERS = [EMPTY_LAYER_UPDATE_TRIGGER];

type TraceSelectedCrossProcessDependencyCandidate =
  | TraceCrossProcessDependencyRenderSource
  | TraceCrossProcessDependency
  | TraceGraphSelectedCrossProcessDependencySource;

type TraceSelectedCrossProcessDependencySource = TraceSelectedCrossProcessDependencyCandidate & {
  /** Exact visible dependency ref used for selected-overlay geometry. */
  dependencyRef: CrossProcessDependencyRef;
  /** Optional selected-dependency direction; missing values render as incoming. */
  selectedDirection?: TraceGraphSelectedCrossProcessDependencySource['selectedDirection'];
};

type TraceCrossProcessDependencyLayerState = {
  /** Selected cross-process dependency sources that carry exact visible dependency refs. */
  visibleSelectedCrossProcessDependencies: readonly TraceSelectedCrossProcessDependencySource[];
  /** Canonical cross-process dependency currently hovered, when one exists. */
  hoveredDependencyRef?: CrossProcessDependencyRef | null;
  /** Unique source and destination span refs requested by the active dependency hover. */
  hoveredEndpointSpanRefs?: readonly SpanRef[];
  /** Immutable endpoint rectangles prepared once per hover or layout transition. */
  hoveredEndpointHighlights?: readonly TraceHoveredDependencyEndpoint[];
};

/**
 * Returns true when two selected cross-process dependencies produce the same selected-overlay geometry and
 * styling.
 */
function areSameSelectedCrossProcessDependency(
  previous: TraceSelectedCrossProcessDependencySource,
  next: TraceSelectedCrossProcessDependencySource,
): boolean {
  return (
    previous.dependencyRef === next.dependencyRef &&
    previous.selectedDirection === next.selectedDirection &&
    previous.waitTimeMs === next.waitTimeMs &&
    previous.bidirectional === next.bidirectional
  );
}

/** Returns true when two selected cross-process dependency arrays are equivalent for deck attributes. */
function areSameSelectedCrossProcessDependencies(
  previous: readonly TraceSelectedCrossProcessDependencySource[],
  next: readonly TraceSelectedCrossProcessDependencySource[],
): boolean {
  return (
    previous.length === next.length &&
    previous.every((dependency, index) =>
      areSameSelectedCrossProcessDependency(
        dependency,
        next[index] as TraceSelectedCrossProcessDependencySource,
      ),
    )
  );
}

/** Narrows cross-process dependency sources to entries that carry visible dependency refs. */
function hasCrossProcessDependencyRef(
  dependency: TraceSelectedCrossProcessDependencyCandidate,
): dependency is TraceSelectedCrossProcessDependencySource {
  return dependency.dependencyRef != null && isCrossProcessDependencyRef(dependency.dependencyRef);
}

/** Returns selected cross-process dependencies, preserving the original array when every item is visible. */
function getCrossProcessDependencyRefs(
  dependencies: Readonly<TraceSelectedCrossProcessDependencyCandidate[]>,
): readonly TraceSelectedCrossProcessDependencySource[] {
  if (dependencies.every(hasCrossProcessDependencyRef)) {
    return dependencies as readonly TraceSelectedCrossProcessDependencySource[];
  }
  return dependencies.filter(hasCrossProcessDependencyRef);
}

/** Returns the base color for a cross-process dependency ref, including hidden-endpoint styling. */
function getCrossProcessDependencyBaseLineColorByRef(
  traceLayout: Readonly<TraceLayout>,
  dependencyRef: CrossProcessDependencyRef,
  settings: TraceVisSettings,
  context: TraceLayoutGeometryDerivationContext,
) {
  return hasHiddenCrossProcessDependencyEndpointByRef(traceLayout, dependencyRef, context)
    ? TRACE_COLOR.CROSS_PROCESS_DEPENDENCY_HIDDEN_ENDPOINT_LINE
    : getCrossRankDependencyLineColor(
        { waitTimeMs: traceLayout.traceGraph.getDependencyWaitTimeMs(dependencyRef) ?? 0 },
        settings,
      );
}

/** Returns true when either endpoint span of one dependency ref is layout-hidden for the current view. */
function hasHiddenCrossProcessDependencyEndpointByRef(
  traceLayout: Readonly<TraceLayout>,
  dependencyRef: CrossProcessDependencyRef,
  context: TraceLayoutGeometryDerivationContext,
): boolean {
  const traceGraph = traceLayout.traceGraph;
  const startSpanRef = traceGraph.getDependencyStartSpan(dependencyRef);
  const endSpanRef = traceGraph.getDependencyEndSpan(dependencyRef);
  const startVisibility =
    startSpanRef != null
      ? getTraceLayoutSpanVisibilityBySpanRef({
          traceLayout,
          spanRef: startSpanRef,
          context,
        })
      : undefined;
  const endVisibility =
    endSpanRef != null
      ? getTraceLayoutSpanVisibilityBySpanRef({
          traceLayout,
          spanRef: endSpanRef,
          context,
        })
      : undefined;
  return startVisibility?.visible === false || endVisibility?.visible === false;
}

/** Resolves one ref-native base dependency path without materializing a dependency object. */
function getCrossProcessDependencyPathByRef(
  traceLayout: Readonly<TraceLayout>,
  dependencyRef: CrossProcessDependencyRef,
  context: TraceLayoutGeometryDerivationContext,
) {
  return (
    getTraceLayoutVisibleCrossProcessDependencyGeometry({
      traceLayout,
      dependencyRef,
      context,
    }) ?? []
  );
}

/** Resolves one picked base dependency ref back to the public render-source payload. */
function getPickedCrossProcessDependencySource(
  traceLayout: Readonly<TraceLayout>,
  dependencyRef: CrossProcessDependencyRef | undefined,
): TraceCrossProcessDependencyRenderSource | undefined {
  if (dependencyRef == null || !isCrossProcessDependencyRef(dependencyRef)) {
    return undefined;
  }
  const source = getTraceLayoutDependencyRenderSource(traceLayout.traceGraph, dependencyRef);
  return source?.type === 'trace-cross-process-dependency' ? source : undefined;
}

/**
 * Returns the dependency ref carried by one base-line pick payload.
 *
 * Binary deck layers can report a null object or an implementation-owned row wrapper, while
 * routed dependency sublayers usually report the raw ref. The stable picked row index is the
 * fallback for every base-line representation.
 */
function getPickedCrossProcessDependencyRef(
  object: unknown,
  index: number,
  dependencyRefs: TraceRefSource<CrossProcessDependencyRef>,
): CrossProcessDependencyRef | undefined {
  if (typeof object === 'number' && isCrossProcessDependencyRef(object)) {
    return object;
  }
  if (
    object != null &&
    typeof object === 'object' &&
    'dependencyRef' in object &&
    typeof object.dependencyRef === 'number' &&
    isCrossProcessDependencyRef(object.dependencyRef)
  ) {
    return object.dependencyRef;
  }
  return index >= 0 ? dependencyRefs.at(index) : undefined;
}

/**
 * Returns the endpoint span under a picked cross-rank line, when the pointer overlaps its block.
 *
 * Cross-rank lines render above blocks so end-to-end geometry stays visible. At the endpoints,
 * block hover must keep priority so consumers can derive multi-span communication highlighting.
 */
function getPickedCrossProcessEndpointSpanRef(
  traceLayout: Readonly<TraceLayout>,
  dependencyRef: CrossProcessDependencyRef | undefined,
  coordinate: readonly number[] | null | undefined,
  modelMatrix: Matrix4 | null | undefined,
): SpanRef | null {
  const localCoordinate = getTraceLayoutPickingCoordinate(coordinate, modelMatrix);
  const x = localCoordinate?.[0];
  const y = localCoordinate?.[1];
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    typeof y !== 'number' ||
    !Number.isFinite(y) ||
    dependencyRef == null
  ) {
    return null;
  }

  const traceGraph = traceLayout.traceGraph;
  const endpointSpanRefs = [
    traceGraph.getDependencyStartSpan(dependencyRef),
    traceGraph.getDependencyEndSpan(dependencyRef),
  ];
  for (const spanRef of endpointSpanRefs) {
    if (spanRef == null) {
      continue;
    }
    const bounds = getTraceLayoutSpanGeometryBySpanRef({ traceLayout, spanRef });
    if (bounds && x >= bounds[0] && x <= bounds[2] && y >= bounds[1] && y <= bounds[3]) {
      return spanRef;
    }
  }
  return null;
}

/**
 * Converts one deck.gl picking coordinate back into the layer's local trace-layout coordinates.
 */
function getTraceLayoutPickingCoordinate(
  coordinate: readonly number[] | null | undefined,
  modelMatrix: Matrix4 | null | undefined,
): readonly [number, number] | null {
  const x = coordinate?.[0];
  const y = coordinate?.[1];
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    typeof y !== 'number' ||
    !Number.isFinite(y)
  ) {
    return null;
  }
  if (!modelMatrix) {
    return [x, y];
  }

  const transformed = new Matrix4(modelMatrix).invert().transformAsPoint([x, y, 0]);
  return Number.isFinite(transformed[0]) && Number.isFinite(transformed[1])
    ? [transformed[0], transformed[1]]
    : null;
}

/**
 * Composite layer that renders cross-process dependencies.
 *
 * Sublayer identifiers:
 * - `${id}-straight-lines`: binary straight cross-process dependency segments.
 * - `${id}-routed-lines`: routed cross-process dependency polylines.
 * - `${id}-selected-lines`: highlighted selection overlay.
 */
export type TraceCrossProcessDependencyLayerProps = LayerProps & {
  /** Theme-owned colors used to style dependency lines and selection overlays. */
  colorScheme?: TraceColorScheme;
  /** Ref-native visible cross-process dependencies for the active graph. */
  crossProcessDependencyRefs: TraceCrossProcessDependencyRefSource;
  /** Optional compact binary payload used by straight base dependency lines. */
  binaryCrossProcessDependencyLineData?: TraceDeckBinaryCrossProcessDependencyLineData;
  /** Optional engine-prepared canonical-row bitset for vertical cross-process RPC arrows. */
  verticalCrossProcessDependencyFlags?: Uint8Array;
  /** Selected dependency sources before layer state narrows them to visible dependency refs. */
  selectedCrossProcessDependencies: readonly TraceSelectedCrossProcessDependencyCandidate[];
  /** Active trace visualization settings that control dependency visibility and styling. */
  settings: TraceVisSettings;
  /** Prepared layout used to resolve dependency endpoints into rendered geometry. */
  traceLayout: Readonly<TraceLayout>;
};

export class TraceCrossProcessDependencyLayer extends CompositeLayer<TraceCrossProcessDependencyLayerProps> {
  static layerName = 'TraceCrossProcessDependencyLayer';

  static defaultProps: Required<Omit<TraceCrossProcessDependencyLayerProps, keyof LayerProps>> = {
    crossProcessDependencyRefs: EMPTY_CROSS_PROCESS_DEPENDENCY_REFS,
    binaryCrossProcessDependencyLineData: undefined!,
    verticalCrossProcessDependencyFlags: undefined!,
    selectedCrossProcessDependencies: [],
    colorScheme: undefined!,
    settings: undefined!,
    traceLayout: undefined!,
  };

  override updateState({ props, oldProps, changeFlags }: UpdateParameters<this>) {
    if (changeFlags?.stateChanged || props.traceLayout !== oldProps.traceLayout) {
      const state = this.state as Partial<TraceCrossProcessDependencyLayerState>;
      const hoveredEndpointSpanRefs = state.hoveredEndpointSpanRefs ?? [];
      state.hoveredEndpointHighlights = prepareTraceHoveredDependencyEndpointHighlights({
        traceLayout: props.traceLayout,
        geometryContext:
          hoveredEndpointSpanRefs.length > 0
            ? buildTraceLayoutGeometryDerivationContext(props.traceLayout, props.settings)
            : undefined,
        spanRefs: hoveredEndpointSpanRefs,
      });
    }

    const previousVisibleSelectedCrossProcessDependencies =
      (this.state as Partial<TraceCrossProcessDependencyLayerState>)
        .visibleSelectedCrossProcessDependencies ?? EMPTY_SELECTED_CROSS_PROCESS_DEPENDENCIES;

    if (
      props.selectedCrossProcessDependencies === oldProps.selectedCrossProcessDependencies &&
      previousVisibleSelectedCrossProcessDependencies.length > 0
    ) {
      return;
    }

    const nextVisibleSelectedCrossProcessDependencies = getCrossProcessDependencyRefs(
      props.selectedCrossProcessDependencies,
    );
    if (
      areSameSelectedCrossProcessDependencies(
        previousVisibleSelectedCrossProcessDependencies,
        nextVisibleSelectedCrossProcessDependencies,
      )
    ) {
      return;
    }

    this.setState({
      visibleSelectedCrossProcessDependencies: nextVisibleSelectedCrossProcessDependencies,
    } satisfies TraceCrossProcessDependencyLayerState);
  }

  /** Initializes derived state for direct renderLayers calls outside deck.gl's lifecycle. */
  private ensureDerivedState() {
    if (this.state) {
      return;
    }

    this.state = {};
    this.updateState({
      props: this.props,
      oldProps: {} as TraceCrossProcessDependencyLayerProps,
    } as UpdateParameters<this>);
  }

  override getBounds() {
    this.ensureDerivedState();
    const { traceLayout, crossProcessDependencyRefs } = this.props;
    const { visibleSelectedCrossProcessDependencies = EMPTY_SELECTED_CROSS_PROCESS_DEPENDENCIES } =
      this.state as Partial<TraceCrossProcessDependencyLayerState>;
    return expandBounds(
      combineBounds([
        getCrossProcessDependencyBounds(crossProcessDependencyRefs, traceLayout),
        getCrossProcessDependencyBounds(visibleSelectedCrossProcessDependencies, traceLayout),
      ]),
    );
  }

  override getPickingInfo(
    params: GetPickingInfoParams,
  ): PickingInfo<
    | TraceCrossProcessDependencyRenderSource
    | TraceRenderSpan
    | TraceSelectedCrossProcessDependencySource
  > {
    const info = super.getPickingInfo(params) as PickingInfo<
      | TraceCrossProcessDependencyRenderSource
      | TraceRenderSpan
      | TraceSelectedCrossProcessDependencySource
      | CrossProcessDependencyRef
    >;
    const sourceLayerId = params.sourceLayer?.id ?? '';
    if (!sourceLayerId.includes('lines')) {
      return info as PickingInfo<
        | TraceCrossProcessDependencyRenderSource
        | TraceRenderSpan
        | TraceSelectedCrossProcessDependencySource
      >;
    }

    const dependencyRefs =
      this.props.binaryCrossProcessDependencyLineData?.dependencies ??
      this.props.crossProcessDependencyRefs;
    const dependencyRef = getPickedCrossProcessDependencyRef(
      info.object,
      info.index,
      dependencyRefs,
    );
    const endpointSpanRef = getPickedCrossProcessEndpointSpanRef(
      this.props.traceLayout,
      dependencyRef,
      info.coordinate,
      this.props.modelMatrix as Matrix4 | null | undefined,
    );
    const endpointSpan =
      endpointSpanRef != null
        ? this.props.traceLayout.traceGraph.getSpanDetailSource(endpointSpanRef)
        : null;
    if (endpointSpan) {
      info.object = endpointSpan;
      return info as PickingInfo<
        | TraceCrossProcessDependencyRenderSource
        | TraceRenderSpan
        | TraceSelectedCrossProcessDependencySource
      >;
    }
    const source = getPickedCrossProcessDependencySource(this.props.traceLayout, dependencyRef);
    if (source) {
      info.object = source;
    } else if (dependencyRef != null) {
      info.object = undefined;
    }
    return info as PickingInfo<
      | TraceCrossProcessDependencyRenderSource
      | TraceRenderSpan
      | TraceSelectedCrossProcessDependencySource
    >;
  }

  /** Tracks cross-process dependency hover without consuming the existing tooltip callback. */
  override onHover(info: PickingInfo, event: Parameters<Layer['onHover']>[1]): boolean {
    this.ensureDerivedState();
    const dependency =
      info.picked &&
      info.object != null &&
      typeof info.object === 'object' &&
      'type' in info.object &&
      info.object.type === 'trace-cross-process-dependency'
        ? (info.object as TraceCrossProcessDependencyRenderSource)
        : null;
    const hoveredDependencyRef = dependency?.dependencyRef ?? null;
    const state = this.state as Partial<TraceCrossProcessDependencyLayerState>;
    if (hoveredDependencyRef !== (state.hoveredDependencyRef ?? null)) {
      this.setState({
        hoveredDependencyRef,
        hoveredEndpointSpanRefs: getTraceHoveredDependencyEndpointSpanRefs(dependency),
      } satisfies Partial<TraceCrossProcessDependencyLayerState>);
    }

    super.onHover(info, event);
    return false;
  }

  /** Keeps selected cross-process arrows from clearing the active span selection when clicked. */
  override onClick(info: PickingInfo, event: Parameters<Layer['onClick']>[1]): boolean {
    return (
      (info.sourceLayer?.id.includes('selected-lines') === true &&
        info.object != null &&
        typeof info.object === 'object' &&
        'type' in info.object &&
        info.object.type === 'trace-cross-process-dependency') ||
      super.onClick(info, event)
    );
  }

  renderLayers() {
    this.ensureDerivedState();
    const {
      binaryCrossProcessDependencyLineData,
      crossProcessDependencyRefs,
      settings,
      traceLayout,
      verticalCrossProcessDependencyFlags,
    } = this.props;
    const {
      visibleSelectedCrossProcessDependencies = EMPTY_SELECTED_CROSS_PROCESS_DEPENDENCIES,
      hoveredEndpointHighlights = [],
    } = this.state as Partial<TraceCrossProcessDependencyLayerState>;

    const geometryUpdateTriggers = makeGeometryUpdateTriggers(settings, traceLayout);
    const colorUpdateTriggers = makeColorUpdateTriggers(settings);
    const crossDependencyCount =
      binaryCrossProcessDependencyLineData?.data.length ?? crossProcessDependencyRefs.length;
    const crossGeometryUpdateTriggers =
      crossDependencyCount > 0 ? geometryUpdateTriggers : EMPTY_LAYER_UPDATE_TRIGGERS;
    const crossColorUpdateTriggers =
      crossDependencyCount > 0
        ? [...colorUpdateTriggers, traceLayout]
        : EMPTY_LAYER_UPDATE_TRIGGERS;
    const selectedGeometryUpdateTriggers =
      visibleSelectedCrossProcessDependencies.length > 0
        ? geometryUpdateTriggers
        : EMPTY_LAYER_UPDATE_TRIGGERS;
    const selectedColorUpdateTriggers =
      visibleSelectedCrossProcessDependencies.length > 0
        ? colorUpdateTriggers
        : EMPTY_LAYER_UPDATE_TRIGGERS;
    const dependencyOpacityMultiplier =
      getDependencyOpacityMultiplier(settings) * CROSS_PROCESS_DEPENDENCY_OPACITY_MULTIPLIER;
    const geometryContext = buildTraceLayoutGeometryDerivationContext(traceLayout, settings);
    const useBinaryStraightLines =
      settings.lineRoutingMode === 'straight' && binaryCrossProcessDependencyLineData != null;
    const crossRankDependencyLineLayer = useBinaryStraightLines
      ? new LineLayer<CrossProcessDependencyRef>(
          this.getSubLayerProps({
            id: 'straight-lines',
            visible: settings.showCrossProcessDependencies && crossDependencyCount > 0,
          }),
          {
            data: binaryCrossProcessDependencyLineData.data as never,
            positionFormat: 'XY',
            getSourcePosition: (dependencyRef: CrossProcessDependencyRef) => {
              const path = getCrossProcessDependencyPathByRef(
                traceLayout,
                dependencyRef,
                geometryContext,
              );
              return [path[0] ?? 0, path[1] ?? 0, 0];
            },
            getTargetPosition: (dependencyRef: CrossProcessDependencyRef) => {
              const path = getCrossProcessDependencyPathByRef(
                traceLayout,
                dependencyRef,
                geometryContext,
              );
              return [path[path.length - 2] ?? 0, path[path.length - 1] ?? 0, 0];
            },
            getColor: (dependencyRef: CrossProcessDependencyRef) =>
              applyDependencyLineOpacity(
                getCrossProcessDependencyBaseLineColorByRef(
                  traceLayout,
                  dependencyRef,
                  settings,
                  geometryContext,
                ),
                dependencyOpacityMultiplier,
              ),
            getWidth: (_dependencyRef, info) =>
              getTraceDependencyAggregateLineWidth(
                binaryCrossProcessDependencyLineData.dependencies.aggregateCounts?.[info.index],
                CROSS_PROCESS_DEPENDENCY_LINE_WIDTH_PX,
              ),
            widthUnits: 'pixels',
            pickable: true,
            autoHighlight: true,
            highlightColor: TRACE_COLOR.DEPENDENCY_HIGHLIGHT as [number, number, number, number],
            updateTriggers: {
              getSourcePosition: [binaryCrossProcessDependencyLineData],
              getTargetPosition: [binaryCrossProcessDependencyLineData],
              getColor: [binaryCrossProcessDependencyLineData],
              getWidth: [CROSS_PROCESS_DEPENDENCY_LINE_WIDTH_PX],
            },
            parameters: {
              blend: false,
              depthWriteEnabled: false,
              depthCompare: 'always',
            },
          },
        )
      : new DependencyArrowLayer<CrossProcessDependencyRef>(
          this.getSubLayerProps({
            id: 'routed-lines',
            visible: settings.showCrossProcessDependencies && crossDependencyCount > 0,
          }),
          {
            data: crossProcessDependencyRefs,
            positionFormat: 'XY',
            getPath: (dependencyRef: CrossProcessDependencyRef) =>
              getCrossProcessDependencyPathByRef(traceLayout, dependencyRef, geometryContext),
            getColor: (dependencyRef: CrossProcessDependencyRef) =>
              applyDependencyLineOpacity(
                getCrossProcessDependencyBaseLineColorByRef(
                  traceLayout,
                  dependencyRef,
                  settings,
                  geometryContext,
                ),
                dependencyOpacityMultiplier,
              ),
            getMarkerColor: (dependencyRef: CrossProcessDependencyRef) =>
              applyDependencyMarkerOpacity(
                getCrossProcessDependencyBaseLineColorByRef(
                  traceLayout,
                  dependencyRef,
                  settings,
                  geometryContext,
                ),
                dependencyOpacityMultiplier,
              ),
            getWidth: (_dependencyRef, info) =>
              getTraceDependencyAggregateLineWidth(
                crossProcessDependencyRefs.aggregateCounts?.[info.index],
                CROSS_PROCESS_DEPENDENCY_LINE_WIDTH_PX,
              ),
            getMarkerSize: [2, 1],
            markerSizeScale: CROSS_PROCESS_DEPENDENCY_LINE_WIDTH_PX * PATH_DEPENDENCY_MARKER_SIZE,
            getMarkerPlacements: (dependencyRef) =>
              traceLayout.traceGraph.getDependencyBidirectional(dependencyRef) === true
                ? BIDIRECTIONAL_DEPENDENCY_MARKER_PLACEMENTS
                : FORWARD_DEPENDENCY_MARKER_PLACEMENTS,
            getDirection: (dependencyRef) =>
              traceLayout.traceGraph.getDependencyBidirectional(dependencyRef) === true
                ? PathDirection.BOTH
                : PathDirection.FORWARD,
            updateTriggers: {
              getPath: crossGeometryUpdateTriggers,
              getColor: crossColorUpdateTriggers,
              getMarkerColor: crossColorUpdateTriggers,
              getDirection: crossGeometryUpdateTriggers,
              getMarkerPlacements: crossGeometryUpdateTriggers,
              getArcHeight: crossGeometryUpdateTriggers,
            },
            ...(settings.transitions
              ? {
                  transitions: {
                    getPath: TRACE_SPAN_POSITION_TRANSITION,
                  },
                }
              : {}),
            widthUnits: 'pixels',
            mode: settings.lineRoutingMode === 'curve' ? 'arc' : 'line',
            getArcTilt: 90,
            getArcHeight: verticalCrossProcessDependencyFlags
              ? (dependencyRef) =>
                  getCrossProcessDependencyArcHeight(
                    dependencyRef,
                    verticalCrossProcessDependencyFlags,
                  )
              : 0.3,
            pickable: true,
            autoHighlight: true,
            highlightColor: TRACE_COLOR.DEPENDENCY_HIGHLIGHT as [number, number, number, number],
            parameters: {
              blend: false,
              depthWriteEnabled: false,
              depthCompare: 'always',
            },
          },
        );

    const crossRankDependencySelectedLineLayer =
      new DependencyArrowLayer<TraceSelectedCrossProcessDependencySource>(
        this.getSubLayerProps({
          id: 'selected-lines',
          visible: visibleSelectedCrossProcessDependencies.length > 0,
        }),
        {
          data: visibleSelectedCrossProcessDependencies,
          positionFormat: 'XY',
          getPath: (dependency: TraceSelectedCrossProcessDependencySource) =>
            getTraceLayoutSelectedCrossProcessDependencyGeometry({
              traceLayout,
              dependencyRef: dependency.dependencyRef,
              context: geometryContext,
            }) ?? [],
          getColor: (dependency: TraceSelectedCrossProcessDependencySource) =>
            getSelectedCrossRankDependencyLineColor(
              dependency.waitTimeMs,
              dependency.selectedDirection,
            ),
          getMarkerColor: (dependency: TraceSelectedCrossProcessDependencySource) =>
            getSelectedCrossRankDependencyLineColor(
              dependency.waitTimeMs,
              dependency.selectedDirection,
            ),
          getMarkerSize: [2, 1],
          getWidth: SELECTED_CROSS_PROCESS_DEPENDENCY_LINE_WIDTH_PX,
          markerSizeScale:
            SELECTED_CROSS_PROCESS_DEPENDENCY_LINE_WIDTH_PX * PATH_DEPENDENCY_MARKER_SIZE,
          getMarkerPlacements: (dependency) =>
            dependency.bidirectional
              ? BIDIRECTIONAL_DEPENDENCY_MARKER_PLACEMENTS
              : FORWARD_DEPENDENCY_MARKER_PLACEMENTS,
          getDirection: (dependency) =>
            dependency.bidirectional ? PathDirection.BOTH : PathDirection.FORWARD,
          updateTriggers: {
            getPath: selectedGeometryUpdateTriggers,
            getColor: selectedColorUpdateTriggers,
            getMarkerColor: selectedColorUpdateTriggers,
            getArcHeight: selectedGeometryUpdateTriggers,
          },
          widthUnits: 'pixels',
          mode: settings.lineRoutingMode === 'curve' ? 'arc' : 'line',
          getArcTilt: 90,
          getArcHeight: verticalCrossProcessDependencyFlags
            ? (dependency: TraceSelectedCrossProcessDependencySource) =>
                getCrossProcessDependencyArcHeight(
                  dependency.dependencyRef,
                  verticalCrossProcessDependencyFlags,
                )
            : 0.3,
          pickable: true,
          parameters: SELECTED_CROSS_PROCESS_DEPENDENCY_PARAMETERS,
        },
      );

    if (hoveredEndpointHighlights.length === 0) {
      return [crossRankDependencyLineLayer, crossRankDependencySelectedLineLayer];
    }
    return [
      crossRankDependencyLineLayer,
      crossRankDependencySelectedLineLayer,
      buildTraceHoveredDependencyEndpointOverlayLayer({
        layerProps: this.getSubLayerProps({ id: 'hovered-dependency-endpoint-overlays' }),
        endpointHighlights: hoveredEndpointHighlights,
        modelMatrix: this.props.modelMatrix,
      }),
    ];
  }
}

/** Resolves one cross-process arrow's curvature from an engine-prepared canonical-row bitset. */
function getCrossProcessDependencyArcHeight(
  dependencyRef: CrossProcessDependencyRef,
  verticalDependencyRowBits: Uint8Array,
): number {
  const rowIndex = getCrossProcessDependencyRefIndex(dependencyRef);
  return ((verticalDependencyRowBits[rowIndex >> 3] ?? 0) & (1 << (rowIndex & 7))) !== 0 ? 0 : 0.3;
}

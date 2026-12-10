import { DependencyArrowLayer } from 'traces.gl/infovis-layers';

import { getTraceLayoutDependencyRenderSource, isSameProcessDependencyRef } from '../../trace';
import {
  buildTraceHoveredDependencyEndpointOverlayLayer,
  getTraceHoveredDependencyEndpointSpanRefAtCoordinate,
  getTraceHoveredDependencyEndpointSpanRefs,
  prepareTraceHoveredDependencyEndpointHighlights,
} from './trace-hovered-dependency-endpoints';

import type {
  SameProcessDependencyRef,
  SpanRef,
  TraceDependencyRef,
  TraceLayout,
  TraceLayoutGeometryDerivationContext,
  TraceRenderSpan,
  TraceSameProcessDependencyRenderSource,
} from '../../trace';
import type { TraceHoveredDependencyEndpoint } from './trace-hovered-dependency-endpoints';
import type {
  GetPickingInfoParams,
  Layer,
  LayerContext,
  PickingInfo,
  UpdateParameters,
} from '@deck.gl/core';
import type { Matrix4 } from '@math.gl/core';

/** Additional prepared inputs required by the interactive selected local-dependency overlay. */
export type TraceSelectedSameProcessDependencyLayerExtraProps = {
  /** Deck rank metadata retained for compatibility with ordinary dependency overlays. */
  readonly rankIndex: number;
  /** Immutable layout owning canonical dependency refs and displayed endpoint rectangles. */
  readonly traceLayout: Readonly<TraceLayout>;
  /** Prepared span-geometry context shared with the selected dependency line accessor. */
  readonly geometryContext?: TraceLayoutGeometryDerivationContext;
};

/**
 * Resolves selected local-arrow picks and animates both endpoint spans during dependency hover.
 *
 * Selected overlay sources intentionally contain only scalar rendering fields. Picking therefore
 * resolves their canonical dependency ref to the same lightweight source used by base rank layers.
 */
export class TraceSelectedSameProcessDependencyLayer<
  DataT extends { readonly dependencyRef: TraceDependencyRef },
> extends DependencyArrowLayer<DataT, TraceSelectedSameProcessDependencyLayerExtraProps> {
  static override layerName = 'TraceSelectedSameProcessDependencyLayer';

  override state: DependencyArrowLayer<
    DataT,
    TraceSelectedSameProcessDependencyLayerExtraProps
  >['state'] & {
    /** Canonical local dependency currently hovered, if any. */
    hoveredDependencyRef: SameProcessDependencyRef | null;
    /** Canonical source and destination spans requested by the current hover event. */
    hoveredEndpointSpanRefs: readonly SpanRef[];
    /** Immutable displayed endpoint rectangles prepared once per hover transition. */
    hoveredEndpointHighlights: readonly TraceHoveredDependencyEndpoint[];
  } = {
    markers: [],
    hoveredDependencyRef: null,
    hoveredEndpointSpanRefs: EMPTY_HOVERED_ENDPOINT_SPAN_REFS,
    hoveredEndpointHighlights: EMPTY_HOVERED_ENDPOINT_HIGHLIGHTS,
  };

  /** Restores inherited marker and hover state after deck.gl replaces class-field state on mount. */
  override initializeState(context: LayerContext): void {
    super.initializeState(context);
    Object.assign(this.state, {
      markers: [],
      hoveredDependencyRef: null,
      hoveredEndpointSpanRefs: EMPTY_HOVERED_ENDPOINT_SPAN_REFS,
      hoveredEndpointHighlights: EMPTY_HOVERED_ENDPOINT_HIGHLIGHTS,
    } satisfies typeof this.state);
  }

  /** Returns the canonical dependency source required by existing hover-card dispatch. */
  override getPickingInfo(
    params: GetPickingInfoParams,
  ): PickingInfo<TraceSameProcessDependencyRenderSource | TraceRenderSpan | undefined> {
    const info = super.getPickingInfo(params) as PickingInfo<
      DataT | TraceSameProcessDependencyRenderSource | TraceRenderSpan | undefined
    >;
    const dependencyRef =
      info.object != null && 'dependencyRef' in info.object ? info.object.dependencyRef : undefined;
    if (dependencyRef == null || !isSameProcessDependencyRef(dependencyRef)) {
      return info as PickingInfo<
        TraceSameProcessDependencyRenderSource | TraceRenderSpan | undefined
      >;
    }

    const dependency = getTraceLayoutDependencyRenderSource(
      this.props.traceLayout.traceGraph,
      dependencyRef,
    );
    if (dependency?.type !== 'trace-same-process-dependency') {
      info.object = undefined;
      return info as PickingInfo<
        TraceSameProcessDependencyRenderSource | TraceRenderSpan | undefined
      >;
    }
    const endpointSpanRef = getTraceHoveredDependencyEndpointSpanRefAtCoordinate({
      traceLayout: this.props.traceLayout,
      geometryContext: this.props.geometryContext,
      dependency,
      coordinate: info.coordinate,
      modelMatrix: this.props.modelMatrix as Matrix4 | null | undefined,
    });
    info.object =
      endpointSpanRef == null
        ? dependency
        : (this.props.traceLayout.traceGraph.getSpanDetailSource(endpointSpanRef) ?? dependency);
    return info as PickingInfo<
      TraceSameProcessDependencyRenderSource | TraceRenderSpan | undefined
    >;
  }

  /** Tracks dependency enter/leave events without consuming the normal deck hover-card callback. */
  override onHover(
    info: PickingInfo<TraceSameProcessDependencyRenderSource | TraceRenderSpan | undefined>,
    event: Parameters<Layer['onHover']>[1],
  ): boolean {
    const dependency =
      info.picked &&
      info.object != null &&
      'type' in info.object &&
      info.object.type === 'trace-same-process-dependency'
        ? info.object
        : null;
    const hoveredDependencyRef = dependency?.dependencyRef ?? null;
    if (hoveredDependencyRef !== this.state.hoveredDependencyRef) {
      this.setState({
        hoveredDependencyRef,
        hoveredEndpointSpanRefs: getTraceHoveredDependencyEndpointSpanRefs(dependency),
      });
    }

    super.onHover(info, event);
    return false;
  }

  /** Prevents dependency clicks from falling through and clearing the active span selection. */
  override onClick(
    info: PickingInfo<TraceSameProcessDependencyRenderSource | TraceRenderSpan | undefined>,
    event: Parameters<Layer['onClick']>[1],
  ): boolean {
    return (
      (info.object != null &&
        'type' in info.object &&
        info.object.type === 'trace-same-process-dependency') ||
      super.onClick(info, event)
    );
  }

  /** Prepares at most two immutable endpoint rectangles after hover or layout transitions. */
  override updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    if (
      params.changeFlags.stateChanged ||
      params.props.traceLayout !== params.oldProps.traceLayout ||
      params.props.geometryContext !== params.oldProps.geometryContext
    ) {
      this.state.hoveredEndpointHighlights = prepareTraceHoveredDependencyEndpointHighlights({
        traceLayout: params.props.traceLayout,
        geometryContext: params.props.geometryContext,
        spanRefs: this.state.hoveredEndpointSpanRefs,
      });
    }
  }

  /** Adds non-pickable animated outlines for both prepared dependency endpoint spans. */
  override renderLayers() {
    const dependencyLayers = super.renderLayers();
    const endpointHighlights = this.state.hoveredEndpointHighlights;
    if (endpointHighlights.length === 0) {
      return dependencyLayers;
    }

    return [
      ...dependencyLayers,
      buildTraceHoveredDependencyEndpointOverlayLayer({
        layerProps: this.getSubLayerProps({ id: 'hovered-dependency-endpoint-overlays' }),
        endpointHighlights,
        modelMatrix: this.props.modelMatrix,
      }),
    ];
  }
}

const EMPTY_HOVERED_ENDPOINT_SPAN_REFS: readonly SpanRef[] = [];
const EMPTY_HOVERED_ENDPOINT_HIGHLIGHTS: readonly TraceHoveredDependencyEndpoint[] = [];

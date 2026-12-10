import { Matrix4 } from '@math.gl/core';
import { AnimationLayer, BlockLayer } from 'traces.gl/infovis-layers';

import { fillTraceLayoutSpanGeometry, TRACE_COLOR } from '../../trace';

import type {
  SpanRef,
  TraceDependencyRenderSource,
  TraceLayout,
  TraceLayoutGeometryDerivationContext,
} from '../../trace';
import type { LayerProps } from '@deck.gl/core';

/** Prepared endpoint rectangle rendered while a visible dependency arrow is hovered. */
export type TraceHoveredDependencyEndpoint = {
  /** Canonical visible span ref identifying the highlighted dependency endpoint. */
  readonly spanRef: SpanRef;
  /** Displayed left edge of the endpoint span. */
  readonly x: number;
  /** Displayed top edge of the endpoint span. */
  readonly y: number;
  /** Displayed width of the endpoint span. */
  readonly width: number;
  /** Displayed height of the endpoint span. */
  readonly height: number;
};

/** Returns both unique canonical endpoint refs for one hovered dependency. */
export function getTraceHoveredDependencyEndpointSpanRefs(
  dependency: Pick<TraceDependencyRenderSource, 'startSpanRef' | 'endSpanRef'> | null,
): readonly SpanRef[] {
  if (!dependency) {
    return EMPTY_HOVERED_DEPENDENCY_ENDPOINT_SPAN_REFS;
  }
  const startSpanRef = dependency.startSpanRef;
  const endSpanRef = dependency.endSpanRef;
  if (startSpanRef == null) {
    return endSpanRef == null ? EMPTY_HOVERED_DEPENDENCY_ENDPOINT_SPAN_REFS : [endSpanRef];
  }
  return endSpanRef == null || endSpanRef === startSpanRef
    ? [startSpanRef]
    : [startSpanRef, endSpanRef];
}

/** Returns a visible dependency endpoint span when a picked arrow overlaps its displayed block. */
export function getTraceHoveredDependencyEndpointSpanRefAtCoordinate(params: {
  /** Immutable layout owning both canonical dependency endpoint spans. */
  readonly traceLayout: Readonly<TraceLayout>;
  /** Existing geometry context prepared for the selected dependency overlay. */
  readonly geometryContext?: TraceLayoutGeometryDerivationContext;
  /** Lightweight dependency source supplying canonical source and destination span refs. */
  readonly dependency: Pick<TraceDependencyRenderSource, 'startSpanRef' | 'endSpanRef'>;
  /** Picked trace coordinate before any graph comparison transform is removed. */
  readonly coordinate?: readonly number[];
  /** Optional graph comparison transform shared by the dependency and its endpoint spans. */
  readonly modelMatrix?: Matrix4 | null;
}): SpanRef | null {
  const coordinateX = params.coordinate?.[0];
  const coordinateY = params.coordinate?.[1];
  if (
    typeof coordinateX !== 'number' ||
    !Number.isFinite(coordinateX) ||
    typeof coordinateY !== 'number' ||
    !Number.isFinite(coordinateY) ||
    !params.geometryContext
  ) {
    return null;
  }

  const localCoordinate = params.modelMatrix
    ? new Matrix4(params.modelMatrix).invert().transformAsPoint([coordinateX, coordinateY, 0])
    : [coordinateX, coordinateY];
  const x = localCoordinate[0];
  const y = localCoordinate[1];
  if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
  for (const spanRef of getTraceHoveredDependencyEndpointSpanRefs(params.dependency)) {
    if (
      fillTraceLayoutSpanGeometry({
        traceLayout: params.traceLayout,
        spanRef,
        target: geometry,
        context: params.geometryContext,
      }) &&
      x >= geometry.x1 &&
      x <= geometry.x2 &&
      y >= geometry.y1 &&
      y <= geometry.y2
    ) {
      return spanRef;
    }
  }
  return null;
}

/** Prepares endpoint rectangles once per hover transition, keeping graph reads out of accessors. */
export function prepareTraceHoveredDependencyEndpointHighlights(params: {
  /** Immutable layout owning the hovered endpoint spans. */
  readonly traceLayout: Readonly<TraceLayout>;
  /** Prepared geometry context supplied by the dependency owner layer. */
  readonly geometryContext?: TraceLayoutGeometryDerivationContext;
  /** At most two unique canonical endpoint spans requested by the active hover. */
  readonly spanRefs: readonly SpanRef[];
}): readonly TraceHoveredDependencyEndpoint[] {
  if (params.spanRefs.length === 0 || !params.geometryContext) {
    return EMPTY_HOVERED_DEPENDENCY_ENDPOINT_HIGHLIGHTS;
  }

  const highlights: TraceHoveredDependencyEndpoint[] = [];
  const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
  for (const spanRef of params.spanRefs) {
    if (
      fillTraceLayoutSpanGeometry({
        traceLayout: params.traceLayout,
        spanRef,
        target: geometry,
        context: params.geometryContext,
      })
    ) {
      highlights.push({
        spanRef,
        x: geometry.x1,
        y: geometry.y1,
        width: Math.max(0, geometry.x2 - geometry.x1),
        height: Math.max(0, geometry.y2 - geometry.y1),
      });
    }
  }
  return highlights.length > 0 ? highlights : EMPTY_HOVERED_DEPENDENCY_ENDPOINT_HIGHLIGHTS;
}

/** Builds one non-pickable pulsing outline layer over already-prepared dependency endpoint spans. */
export function buildTraceHoveredDependencyEndpointOverlayLayer(params: {
  /** Stable inherited deck sublayer props supplied by the owning dependency composite. */
  readonly layerProps: LayerProps;
  /** Immutable displayed endpoint rectangles prepared by the owning composite updateState. */
  readonly endpointHighlights: readonly TraceHoveredDependencyEndpoint[];
  /** Optional graph comparison transform shared by dependency arrows and span rectangles. */
  readonly modelMatrix?: LayerProps['modelMatrix'];
}): AnimationLayer<BlockLayer<TraceHoveredDependencyEndpoint>> {
  const endpointOutline = new BlockLayer<TraceHoveredDependencyEndpoint>({
    id: `${params.layerProps.id}-outlines`,
    data: params.endpointHighlights,
    positionFormat: 'XY',
    getPosition: ({ x, y }) => [x, y],
    getSize: ({ width, height }) => [width, height],
    getFillColor: HOVERED_ENDPOINT_FILL_COLOR,
    getLineColor: HOVERED_ENDPOINT_OUTLINE_IDLE_COLOR,
    getLineWidth: HOVERED_ENDPOINT_OUTLINE_WIDTH_PX,
    lineWidthUnits: 'pixels',
    strokeOffset: 0.5,
    widthMinPixels: 0,
    heightMinPixels: 0,
    pickable: false,
    modelMatrix: params.modelMatrix,
    parameters: HOVERED_ENDPOINT_OUTLINE_PARAMETERS,
  });

  return new AnimationLayer({
    ...params.layerProps,
    pickable: false,
    layer: endpointOutline,
    parameters: HOVERED_ENDPOINT_OUTLINE_PARAMETERS,
    repeat: Number.POSITIVE_INFINITY,
    repeatType: 'loop',
    frames: {
      type: 'sequence',
      frames: [
        {
          duration: HOVERED_ENDPOINT_PULSE_DURATION_MS,
          easing: easeHoveredDependencyEndpointOutline,
          props: { getLineColor: TRACE_COLOR.SPAN_HIGHLIGHT },
        },
        {
          duration: HOVERED_ENDPOINT_PULSE_DURATION_MS,
          easing: easeHoveredDependencyEndpointOutline,
          props: { getLineColor: HOVERED_ENDPOINT_OUTLINE_IDLE_COLOR },
        },
      ],
    },
  });
}

const EMPTY_HOVERED_DEPENDENCY_ENDPOINT_SPAN_REFS: readonly SpanRef[] = [];
const EMPTY_HOVERED_DEPENDENCY_ENDPOINT_HIGHLIGHTS: readonly TraceHoveredDependencyEndpoint[] = [];
const HOVERED_ENDPOINT_FILL_COLOR = [0, 0, 0, 0] as [number, number, number, number];
const HOVERED_ENDPOINT_OUTLINE_IDLE_COLOR = [0, 0, 0, 255] as [number, number, number, number];
const HOVERED_ENDPOINT_OUTLINE_WIDTH_PX = 4;
const HOVERED_ENDPOINT_PULSE_DURATION_MS = 1200;
const HOVERED_ENDPOINT_OUTLINE_PARAMETERS = {
  blend: true,
  depthTest: true,
  depthWriteEnabled: true,
  depthCompare: 'always',
} as const;

/** Eases endpoint outline pulses using the same symmetric ramp as selected-span outlines. */
function easeHoveredDependencyEndpointOutline(t: number): number {
  return 0.5 - Math.cos(Math.PI * t) / 2;
}

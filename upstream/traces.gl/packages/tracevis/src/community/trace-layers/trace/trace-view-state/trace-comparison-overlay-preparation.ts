import {
  buildTraceLayoutGeometryDerivationContext,
  fillTraceLayoutSpanGeometry,
} from '../trace-layout/trace-derived-geometry';

import type { TraceDeckBinaryAttributeData } from './trace-deck-binary-data';
import type {
  TraceComparisonOverlayMarker,
  TraceComparisonVisualOverlay,
} from './trace-comparison-visual';
import type { TracePreparedGraphScene } from './trace-prepared-scene';

/** Engine-prepared binary geometry and semantic rows for one role's comparison overlay. */
export type TracePreparedComparisonOverlay = {
  /** Binary block attributes consumed directly by the deck comparison-overlay layer. */
  readonly data: TraceDeckBinaryAttributeData;
  /** Visible semantic markers aligned with binary row indexes. */
  readonly markers: readonly TraceComparisonOverlayMarker[];
};

/**
 * Decorates foreground scenes with bounded comparison geometry prepared from exact span refs.
 *
 * Scene rows, layouts, and binary span owners retain identity. Only the at-most-one scene wrapper
 * per role and bounded overlay buffers are replaced when the overlay changes.
 */
export function decorateTracePreparedComparisonOverlayScenes(
  scenes: readonly TracePreparedGraphScene[],
  overlay: TraceComparisonVisualOverlay | null | undefined,
): readonly TracePreparedGraphScene[] {
  let changed = false;
  const nextScenes = scenes.map((scene, graphIndex) => {
    const markers = overlay
      ? overlay.markers.filter((marker) =>
          graphIndex === 0 ? marker.role === 'primary' : marker.role === 'comparison',
        )
      : EMPTY_COMPARISON_OVERLAY_MARKERS;
    const preparedOverlay = buildTracePreparedComparisonOverlay(scene, markers);
    if (preparedOverlay === scene.comparisonOverlay) {
      return scene;
    }
    changed = true;
    if (!preparedOverlay) {
      const { comparisonOverlay: _comparisonOverlay, ...sceneWithoutOverlay } = scene;
      return sceneWithoutOverlay;
    }
    return { ...scene, comparisonOverlay: preparedOverlay };
  });
  return changed ? nextScenes : scenes;
}

const EMPTY_COMPARISON_OVERLAY_MARKERS: readonly TraceComparisonOverlayMarker[] = Object.freeze([]);

type PreparedMarkerGeometry = {
  /** Semantic marker retained for inspector/picking evidence. */
  readonly marker: TraceComparisonOverlayMarker;
  /** Local X position of the represented span. */
  readonly x: number;
  /** Local Y position of the represented span. */
  readonly y: number;
  /** Local width of the represented span. */
  readonly width: number;
  /** Local height of the represented span. */
  readonly height: number;
};

/** Builds exact visible-span overlay geometry for one prepared graph scene. */
function buildTracePreparedComparisonOverlay(
  scene: TracePreparedGraphScene,
  markers: readonly TraceComparisonOverlayMarker[],
): TracePreparedComparisonOverlay | undefined {
  if (markers.length === 0) {
    return undefined;
  }
  const geometryContext = buildTraceLayoutGeometryDerivationContext(scene.layout);
  const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
  const visibleMarkers: PreparedMarkerGeometry[] = [];
  for (const marker of markers) {
    if (
      !fillTraceLayoutSpanGeometry({
        traceLayout: scene.layout,
        spanRef: marker.spanRef,
        target: geometry,
        context: geometryContext,
      })
    ) {
      continue;
    }
    visibleMarkers.push({
      marker,
      x: geometry.x1,
      y: geometry.y1,
      width: Math.max(0, geometry.x2 - geometry.x1),
      height: Math.max(0, geometry.y2 - geometry.y1),
    });
  }
  if (visibleMarkers.length === 0) {
    return undefined;
  }

  const positions = new Float32Array(visibleMarkers.length * 3);
  const sizes = new Float32Array(visibleMarkers.length * 2);
  const fillColors = new Uint8Array(visibleMarkers.length * 4);
  const lineColors = new Uint8Array(visibleMarkers.length * 4);
  for (const [index, item] of visibleMarkers.entries()) {
    positions[index * 3] = item.x;
    positions[index * 3 + 1] = item.y;
    positions[index * 3 + 2] = 0;
    sizes[index * 2] = item.width;
    sizes[index * 2 + 1] = item.height;
    writeColor(fillColors, index * 4, item.marker.style.fillColor);
    writeColor(lineColors, index * 4, item.marker.style.lineColor);
  }
  return {
    data: {
      length: visibleMarkers.length,
      attributes: {
        getPosition: { value: positions, size: 3 },
        getSize: { value: sizes, size: 2 },
        getFillColor: { value: fillColors, size: 4 },
        getLineColor: { value: lineColors, size: 4 },
      },
    },
    markers: visibleMarkers.map((item) => item.marker),
  };
}

/** Writes one already-normalized RGBA color into a binary byte buffer. */
function writeColor(target: Uint8Array, offset: number, color: readonly number[]): void {
  target[offset] = color[0] ?? 0;
  target[offset + 1] = color[1] ?? 0;
  target[offset + 2] = color[2] ?? 0;
  target[offset + 3] = color[3] ?? 0;
}

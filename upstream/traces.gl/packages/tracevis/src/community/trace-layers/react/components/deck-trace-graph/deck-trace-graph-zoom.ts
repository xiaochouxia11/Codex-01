import type { Bounds } from 'traces.gl/infovis-layers';

/** Returns the Float32-aware X zoom without reducing the legacy timeline zoom ceiling. */
export function buildTraceFloat32MaxZoomX(horizontalBounds: Bounds, maxZoomX: number): number {
  const minX = horizontalBounds[0][0];
  const maxX = horizontalBounds[1][0];
  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || minX === maxX) {
    return maxZoomX;
  }

  const largestAbsoluteX = Math.max(Math.abs(minX), Math.abs(maxX));
  const float32Spacing = Math.max(2 ** -149, 2 ** (Math.floor(Math.log2(largestAbsoluteX)) - 23));

  return Math.min(
    maxZoomX,
    Math.max(LEGACY_TRACE_MAX_ZOOM_X, Math.floor(-Math.log2(float32Spacing))),
  );
}

/** Horizontal zoom ceiling supported by the timeline before deeper zoom was introduced. */
const LEGACY_TRACE_MAX_ZOOM_X = 6;

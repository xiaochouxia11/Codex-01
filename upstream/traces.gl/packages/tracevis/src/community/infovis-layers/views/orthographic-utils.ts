import { fitBoundsOrthographic as fitCommunityBoundsOrthographic } from '@deck.gl-community/infovis-layers';

import type { Bounds } from './bounds-utils';

export { getBoundsOrthographic } from '@deck.gl-community/infovis-layers';

/** Fits bounds using a shared zoom while retaining the existing target/zoomX/zoomY shape. */
export function fitBoundsOrthographic(
  width: number,
  height: number,
  bounds: Readonly<Bounds>,
  zoomMode: 'single',
): FittedOrthographicView;

/** Fits bounds using independent axis zooms and the existing target/zoomX/zoomY shape. */
export function fitBoundsOrthographic(
  width: number,
  height: number,
  bounds: Readonly<Bounds>,
  zoomMode: 'per-axis',
): FittedOrthographicView;

/**
 * Delegates bounds fitting to the published helper without adding its `zoom` property.
 * @param width - Viewport width in pixels.
 * @param height - Viewport height in pixels.
 * @param bounds - World-space bounds as two opposing corners.
 * @param zoomMode - Whether to use a shared zoom or independent axis zooms.
 * @returns The existing target and per-axis zoom fields.
 */
export function fitBoundsOrthographic(
  width: number,
  height: number,
  bounds: Readonly<Bounds>,
  zoomMode: 'single' | 'per-axis' = 'per-axis',
): FittedOrthographicView {
  const { target, zoomX, zoomY } =
    zoomMode === 'single'
      ? fitCommunityBoundsOrthographic(width, height, bounds, 'single')
      : fitCommunityBoundsOrthographic(width, height, bounds, 'per-axis');
  return { target, zoomX, zoomY };
}

/** Existing public fit result, excluding the upstream deck.gl `zoom` convenience field. */
type FittedOrthographicView = Pick<
  ReturnType<typeof fitCommunityBoundsOrthographic>,
  'target' | 'zoomX' | 'zoomY'
>;

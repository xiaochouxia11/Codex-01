export {
  combineLayerFilters,
  createViewportBoundsFilter,
  type LayerFilter,
  type LayerBoundsFilterDecision,
  type LayerBoundsFilterOptions,
} from '@deck.gl-community/infovis-layers';

/**
 * Flat bounds represented as `[minX, minY, maxX, maxY]`.
 * Retained locally because the upstream root's `Bounds` type uses paired corners.
 */
export type Bounds = [number, number, number, number];

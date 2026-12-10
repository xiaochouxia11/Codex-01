export * from './layers/fast-text-layer';
export * from './views/view-layout';
export * from './utils/utf8-string-view';

export {
  FillStyleExtension,
  type FillStyleExtensionOptions,
  type FillStyleExtensionProps,
  type ProceduralPatternMapping,
  type ProceduralPatternConfig,
  type HatchPatternConfig,
  type CrossHatchPatternConfig,
  type DotPatternConfig,
} from '@deck.gl/extensions';
export { AnimationLayer, type AnimationLayerProps } from './layers/animation-layer/animation-layer';
export type { AnimationFrame, AnimationFramesGroup } from './layers/animation-layer/animation';
export { BlockLayer, type BlockLayerProps } from './layers/block-layer/block-layer';
export {
  DependencyArrowLayer,
  PathDirection,
  type DependencyArrowLayerProps,
} from './layers/dependency-arrow-layer/dependency-arrow-layer';
export {
  MultiHorizonGraphLayer,
  type MultiHorizonGraphLayerProps,
} from './layers/horizon-graph-layer/multi-horizon-graph-layer';
export {
  Matrix2DLayer,
  type CellData,
  type Matrix2DLayerPickingInfo,
  type Matrix2DLayerProps,
} from './layers/matrix-2d-layer/matrix-2d-layer';
export {
  TimeAxisLayer,
  type TimeAxisLayerProps,
  type TimeAxisTickFormatter,
} from './time-axis-layer';
export { TimeDeltaLayer, type TimeDeltaLayerProps } from './time-delta-layer';
export { formatTimeMs, formatTimeRangeMs } from './utils/format-utils';
export { formatDuration, type Tick } from './utils/tick-utils';
export { getPaddedBlockBounds, type Bounds } from './views/bounds-utils';
export {
  type LayerBoundsFilterDecision,
  type LayerBoundsFilterOptions,
  type LayerFilter,
  combineLayerFilters,
  createViewportBoundsFilter,
} from './views/layer-bounds-filter';
export { makeLayerFilter } from './views/layer-filter';
export { fitBoundsOrthographic, getBoundsOrthographic } from './views/orthographic-utils';
export {
  DEFAULT_BOUNDS_EPSILON,
  boundsAreEqual,
  getViewportBoundsForViewState,
  isBoundsCompletelyOutside,
  type ViewportBounds,
} from './views/viewport-bounds-utils';

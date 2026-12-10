import type {
  TraceEngine,
  TraceLaneFoldToolbarRow,
  TraceLayoutOverflowLabelDatum,
  TraceVisSettings,
} from '../../../trace';
import type { PickingInfo } from '@deck.gl/core';

/** Number of process or thread lanes changed by one progressive toolbar action. */
export const TRACE_LANE_FOLD_INCREMENT = 10;

/** Hover guidance displayed over an interactive legacy lane-overflow label. */
export const TRACE_LANE_FOLD_OVERFLOW_TOOLTIP = 'Click to remove folding';

/** Lane-fold adjustments currently exposed by the row toolbar. */
export type TraceLaneFoldToolbarAdjustment = 'show-more' | 'hide-more' | 'expand-all';

/** Schedules one toolbar adjustment through the existing graph-owned lane-fold engine action. */
export function dispatchTraceLaneFoldToolbarAdjustment(params: {
  /** Mounted trace engine that applies the graph-owned lane-fold update. */
  readonly engine: Pick<TraceEngine, 'dispatch'>;
  /** Prepared toolbar row that owns the requested adjustment. */
  readonly row: TraceLaneFoldToolbarRow;
  /** Toolbar adjustment requested by the user. */
  readonly adjustment: TraceLaneFoldToolbarAdjustment;
  /** Active process/thread aggregation layout. */
  readonly trackAggregationMode: TraceVisSettings['trackAggregationMode'];
  /** Existing deferred-layout scheduler for heavyweight folding interactions. */
  readonly scheduleLayoutUpdate: (update: () => void) => void;
}): void {
  const isSeparateThread =
    params.trackAggregationMode === 'separate-threads' && params.row.threadRef != null;
  const mode =
    params.adjustment === 'expand-all'
      ? isSeparateThread
        ? 'unfold-thread'
        : 'unfold-process'
      : params.adjustment === 'show-more'
        ? isSeparateThread
          ? 'reveal-thread-lanes'
          : 'reveal-process-lanes'
        : isSeparateThread
          ? 'hide-thread-lanes'
          : 'hide-process-lanes';
  params.scheduleLayoutUpdate(() => {
    params.engine.dispatch({
      type: 'adjustLaneFold',
      graphIndex: params.row.graphIndex,
      processRef: params.row.processRef,
      threadRef: params.row.threadRef,
      mode,
      laneCount: TRACE_LANE_FOLD_INCREMENT,
    });
  });
}

/** Resolves the canonical owner carried by an interactive legacy lane-overflow label. */
export function getPickedTraceLaneOverflowLabel(
  info: Pick<PickingInfo, 'layer' | 'sourceLayer' | 'object'>,
): TraceLayoutOverflowLabelDatum | null {
  if (
    !info.sourceLayer?.id.includes('overflow-labels') &&
    !info.layer?.id.includes('overflow-labels')
  ) {
    return null;
  }

  const source = info.object;
  const object =
    source != null && typeof source === 'object' && 'object' in source ? source.object : source;
  if (
    object == null ||
    typeof object !== 'object' ||
    !('type' in object) ||
    object.type !== 'trace-lane-overflow' ||
    !('processRef' in object) ||
    typeof object.processRef !== 'number'
  ) {
    return null;
  }

  return object as TraceLayoutOverflowLabelDatum;
}

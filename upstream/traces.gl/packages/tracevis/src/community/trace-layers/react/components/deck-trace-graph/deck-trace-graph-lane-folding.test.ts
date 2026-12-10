import { describe, expect, it, vi } from 'vitest';

import {
  dispatchTraceLaneFoldToolbarAdjustment,
  getPickedTraceLaneOverflowLabel,
} from './deck-trace-graph-lane-folding';

import type { ProcessRef, ThreadRef, TraceEngine } from '../../../trace';
import type { TraceLaneFoldToolbarAdjustment } from './deck-trace-graph-lane-folding';

describe('deck trace graph lane folding', () => {
  it('resolves legacy overflow-label picks', () => {
    const overflowLabel = {
      type: 'trace-lane-overflow',
      processRef: 1 as ProcessRef,
      text: 'Click to unfold process',
      x: 0,
      y: 1,
      maxX: 10,
    } as const;

    expect(
      getPickedTraceLaneOverflowLabel({
        layer: { id: 'trace-overflow-labels' } as never,
        sourceLayer: null,
        object: overflowLabel,
      }),
    ).toBe(overflowLabel);
    expect(
      getPickedTraceLaneOverflowLabel({
        layer: { id: 'trace-blocks' } as never,
        sourceLayer: null,
        object: overflowLabel,
      }),
    ).toBeNull();
  });

  it.each([
    ['show-more', 'combine-threads', 'reveal-process-lanes'],
    ['hide-more', 'combine-threads', 'hide-process-lanes'],
    ['expand-all', 'combine-threads', 'unfold-process'],
    ['show-more', 'separate-threads', 'reveal-thread-lanes'],
    ['hide-more', 'separate-threads', 'hide-thread-lanes'],
    ['expand-all', 'separate-threads', 'unfold-thread'],
  ] as const)(
    'dispatches %s through the existing %s engine action',
    (adjustment, trackAggregationMode, expectedMode) => {
      const dispatch = vi.fn();
      const scheduleLayoutUpdate = vi.fn((update: () => void) => update());

      dispatchTraceLaneFoldToolbarAdjustment({
        engine: { dispatch } as unknown as Pick<TraceEngine, 'dispatch'>,
        row: {
          id: '0:1:2',
          graphIndex: 0,
          processRef: 1 as ProcessRef,
          threadRef: 2 as ThreadRef,
          y: 2.5,
          totalLaneCount: 30,
          visibleLaneCount: 20,
          deepestVisibleLaneIndex: 19,
          hiddenSpanCount: 3,
        },
        adjustment: adjustment as TraceLaneFoldToolbarAdjustment,
        trackAggregationMode,
        scheduleLayoutUpdate,
      });

      expect(scheduleLayoutUpdate).toHaveBeenCalledOnce();
      expect(dispatch).toHaveBeenCalledWith({
        type: 'adjustLaneFold',
        graphIndex: 0,
        processRef: 1,
        threadRef: 2,
        mode: expectedMode,
        laneCount: 10,
      });
    },
  );
});

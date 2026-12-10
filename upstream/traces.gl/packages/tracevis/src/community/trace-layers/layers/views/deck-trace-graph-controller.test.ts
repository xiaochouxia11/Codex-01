import { describe, expect, it, vi } from 'vitest';

import {
  DeckTraceGraphController,
  widenBoundsForMinimumBlockWidth,
} from './deck-trace-graph-controller';

import type { SpanBoundingBox } from '../../trace';

vi.mock('traces.gl/infovis-layers', () => ({
  fitBoundsOrthographic: vi.fn(),
  getPaddedBlockBounds: vi.fn(),
}));

describe('DeckTraceGraphController', () => {
  it('falls back to a one-pixel viewport width when deck dimensions are unavailable', () => {
    expect(
      widenBoundsForMinimumBlockWidth(
        [
          [0, -1],
          [100, 1],
        ],
        null,
        0.1,
        50,
      ),
    ).toEqual([
      [-5.555555555555557, -1],
      [105.55555555555556, 1],
    ]);
  });

  it('widens bounds to satisfy the minimum viewport fraction', () => {
    expect(
      widenBoundsForMinimumBlockWidth(
        [
          [0, -1],
          [100, 1],
        ],
        { width: 1000, height: 500 },
        0.1,
        50,
      ),
    ).toEqual([
      [-450, -1],
      [550, 1],
    ]);
  });

  it('widens bounds to satisfy the minimum pixel width requirement', () => {
    expect(
      widenBoundsForMinimumBlockWidth(
        [
          [0, -1],
          [100, 1],
        ],
        { width: 200, height: 500 },
        0.1,
        50,
      ),
    ).toEqual([
      [-150, -1],
      [250, 1],
    ]);
  });

  it('widens oversized finite bounds without overflowing their midpoint', () => {
    const minX = Number.MAX_VALUE * 0.6;
    const maxX = Number.MAX_VALUE * 0.7;
    const widenedBounds = widenBoundsForMinimumBlockWidth(
      [
        [minX, -1],
        [maxX, 1],
      ],
      { width: 1000, height: 500 },
      0.9,
      0,
    );

    expect(Number.isFinite(widenedBounds[0][0])).toBe(true);
    expect(Number.isFinite(widenedBounds[1][0])).toBe(true);
    expect(widenedBounds[0][0] / 2 + widenedBounds[1][0] / 2).toBe(minX / 2 + maxX / 2);
  });

  it('retains the original bounds when widening would overflow finite coordinates', () => {
    const bounds: [[number, number], [number, number]] = [
      [Number.MAX_VALUE * 0.75, -1],
      [Number.MAX_VALUE, 1],
    ];

    expect(widenBoundsForMinimumBlockWidth(bounds, { width: 1000, height: 500 }, 0.1, 0)).toBe(
      bounds,
    );
  });

  it('clamps reset-view X zoom to the configured minZoom while preserving the default Y zoom', async () => {
    const { fitBoundsOrthographic } = await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockReturnValue({
      target: [10, 0],
      zoomX: -20,
      zoomY: 1,
    });

    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 0],
      zoomX: -5,
      zoomY: 5,
      minZoomX: -12,
      maxZoomX: 6,
    }));
    controller.width = 1200;
    controller.height = 800;

    const nextViewState = controller.fitToBounds(
      [
        [0, 0],
        [100, 100],
      ],
      true,
    );

    expect(nextViewState).toBeTruthy();
    expect(fitBoundsOrthographic).toHaveBeenCalledWith(
      1168,
      800,
      [
        [0, 0],
        [100, 100],
      ],
      'per-axis',
    );
    expect(nextViewState?.zoomX).toEqual(-12);
    expect(nextViewState?.zoomY).toEqual(5.25);
    expect(nextViewState?.target).toEqual([10, 10.353537112811361]);
  });

  it('fits entire bounds on both axes and clamps configured zoom limits', async () => {
    const { fitBoundsOrthographic } = await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockReturnValue({
      target: [10, 42],
      zoomX: -20,
      zoomY: -10,
    });

    const controller = new DeckTraceGraphController(() => ({
      target: [5, 6, 7],
      zoomX: -1,
      zoomY: 2,
      minZoomX: -12,
      maxZoomX: 6,
      minZoomY: -6,
      maxZoomY: 4,
    }));
    controller.width = 1200;
    controller.height = 800;

    const nextViewState = controller.fitEntireBounds(
      [
        [0, 0],
        [100, 1000],
      ],
      true,
    );

    expect(fitBoundsOrthographic).toHaveBeenLastCalledWith(
      1168,
      800,
      [
        [0, 0],
        [100, 1000],
      ],
      'per-axis',
    );
    expect(nextViewState?.target).toEqual([10, 42, 7]);
    expect(nextViewState?.zoomX).toEqual(-12);
    expect(nextViewState?.zoomY).toEqual(-6);
    expect(nextViewState?.transitionDuration).toEqual(600);
    expect(nextViewState?.transitionInterpolator).toBeDefined();
  });

  it('does not fit entire bounds before viewport dimensions are available', () => {
    const controller = new DeckTraceGraphController(() => ({
      target: [5, 6, 7],
      zoomX: -1,
      zoomY: 2,
    }));

    expect(
      controller.fitEntireBounds(
        [
          [0, 0],
          [100, 1000],
        ],
        true,
      ),
    ).toBeNull();
  });

  it('fits a time window horizontally while preserving vertical state', () => {
    const controller = new DeckTraceGraphController(() => ({
      target: [5, 6, 7],
      zoomX: -1,
      zoomY: 2,
      minZoomX: -12,
      maxZoomX: 6,
    }));
    controller.width = 1150;
    controller.height = 800;

    const nextViewState = controller.fitTimeWindow(100, 200, false);

    expect(nextViewState?.target).toEqual([150, 6, 7]);
    expect(nextViewState?.zoomX).toBeCloseTo(Math.log2(11.5));
    expect(nextViewState?.zoomY).toBe(2);
    expect(nextViewState?.transitionDuration).toBe(0);
  });

  it('rejects invalid time windows and unavailable dimensions', () => {
    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 0],
      zoomX: 0,
      zoomY: 0,
    }));

    expect(controller.fitTimeWindow(0, 1, false)).toBeNull();
    controller.width = 800;
    expect(controller.fitTimeWindow(1, 1, false)).toBeNull();
    expect(controller.fitTimeWindow(Number.NaN, 2, false)).toBeNull();
  });

  it('applies custom transition durations to imperative view updates', () => {
    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 0],
      zoomX: 0,
      zoomY: 0,
    }));

    const nextViewState = controller.panBy([16, 32], {
      transition: true,
      transitionDurationMs: 80,
    });

    expect(nextViewState.target).toEqual([16, 32, 0]);
    expect(nextViewState.transitionDuration).toBe(80);
    expect(nextViewState.transitionInterpolator).toBeDefined();
  });

  it('centers navigated spans horizontally and vertically without changing either zoom axis', async () => {
    const { fitBoundsOrthographic, getPaddedBlockBounds } =
      await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockClear();
    vi.mocked(getPaddedBlockBounds).mockReturnValue([
      [10, 20],
      [50, 60],
    ]);

    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 7],
      zoomX: 1,
      zoomY: 2,
    }));
    controller.width = 1000;
    controller.height = 600;

    const nextViewState = controller.centerOnSpan(
      new Float32Array([10, 20, 50, 60]) as SpanBoundingBox,
    );

    expect(nextViewState?.target).toEqual([30, 40, 7]);
    expect(nextViewState?.zoomX).toEqual(1);
    expect(nextViewState?.zoomY).toEqual(2);
    expect(nextViewState?.transitionDuration).toBe(1200);
    expect(nextViewState?.transitionInterpolator).toBeDefined();
    expect(fitBoundsOrthographic).not.toHaveBeenCalled();
  });

  it('fits a clipped selected span while centering its row and preserving vertical zoom', async () => {
    const { fitBoundsOrthographic, getPaddedBlockBounds } =
      await import('traces.gl/infovis-layers');
    vi.mocked(getPaddedBlockBounds).mockReturnValue([
      [10, 20],
      [310, 60],
    ]);
    vi.mocked(fitBoundsOrthographic).mockReturnValue({
      target: [160, 0],
      zoomX: -2,
      zoomY: 1,
    });

    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 7],
      zoomX: 2,
      zoomY: 2,
    }));
    controller.width = 1000;
    controller.height = 600;

    const nextViewState = controller.centerOnSpan(
      new Float32Array([10, 20, 310, 60]) as SpanBoundingBox,
    );

    expect(fitBoundsOrthographic).toHaveBeenLastCalledWith(
      968,
      600,
      [
        [-1340, 20],
        [1660, 60],
      ],
      'per-axis',
    );
    expect(nextViewState?.zoomX).toEqual(-2);
    expect(nextViewState?.zoomY).toEqual(2);
    expect(nextViewState?.target).toEqual([160, 40, 7]);
    expect(nextViewState?.transitionDuration).toEqual(600);
    expect(nextViewState?.transitionInterpolator).toBeDefined();
  });

  it('preserves contextual zoom while centering a narrow selected span', async () => {
    const { fitBoundsOrthographic, getPaddedBlockBounds } =
      await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockClear();
    vi.mocked(getPaddedBlockBounds).mockReturnValue([
      [10, 20],
      [20, 60],
    ]);

    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 7],
      zoomX: 1,
      zoomY: 2,
    }));
    controller.width = 1000;
    controller.height = 600;

    const nextViewState = controller.centerOnSpan(
      new Float32Array([10, 20, 20, 60]) as SpanBoundingBox,
    );

    expect(fitBoundsOrthographic).not.toHaveBeenCalled();
    expect(nextViewState?.target).toEqual([15, 40, 7]);
    expect(nextViewState?.zoomX).toEqual(1);
    expect(nextViewState?.zoomY).toEqual(2);
    expect(nextViewState?.transitionDuration).toEqual(1200);
    expect(nextViewState?.transitionInterpolator).toBeDefined();
  });

  it('keeps spans at their existing zoom when they fit within the centered viewport', async () => {
    const { fitBoundsOrthographic, getPaddedBlockBounds } =
      await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockClear();
    vi.mocked(getPaddedBlockBounds).mockReturnValue([
      [10, 20],
      [210, 60],
    ]);

    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 7],
      zoomX: 2,
      zoomY: 2,
    }));
    controller.width = 1000;
    controller.height = 600;

    const nextViewState = controller.centerOnSpan(
      new Float32Array([10, 20, 210, 60]) as SpanBoundingBox,
    );

    expect(nextViewState?.target).toEqual([110, 40, 7]);
    expect(nextViewState?.zoomX).toEqual(2);
    expect(nextViewState?.zoomY).toEqual(2);
    expect(fitBoundsOrthographic).not.toHaveBeenCalled();
  });

  it('falls back to centering span navigation when viewport dimensions are unavailable', async () => {
    const { getPaddedBlockBounds } = await import('traces.gl/infovis-layers');
    vi.mocked(getPaddedBlockBounds).mockReturnValue([
      [10, 20],
      [50, 60],
    ]);

    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 0],
      zoomX: 1,
      zoomY: Number.NaN,
    }));

    const nextViewState = controller.centerOnSpan(
      new Float32Array([10, 20, 50, 60]) as SpanBoundingBox,
    );

    expect(nextViewState?.target).toEqual([30, 40, 0]);
  });

  it.each([
    { label: 'positive', coordinate: Number.MAX_VALUE },
    { label: 'negative', coordinate: -Number.MAX_VALUE },
  ])(
    'centers spans with oversized finite $label bounds without overflowing',
    async ({ coordinate }) => {
      const { fitBoundsOrthographic, getPaddedBlockBounds } =
        await import('traces.gl/infovis-layers');
      vi.mocked(fitBoundsOrthographic).mockClear();
      vi.mocked(getPaddedBlockBounds).mockReturnValue([
        [coordinate, coordinate],
        [coordinate, coordinate],
      ]);

      const controller = new DeckTraceGraphController(() => ({
        target: [0, 0, 7],
        zoomX: 0,
        zoomY: 0,
      }));
      controller.width = 1000;
      controller.height = 600;

      const nextViewState = controller.centerOnSpan(
        new Float32Array([0, 0, 0, 0]) as SpanBoundingBox,
      );

      expect(nextViewState?.target).toEqual([coordinate, coordinate, 7]);
      expect(Number.isFinite(nextViewState?.target?.[0])).toBe(true);
      expect(Number.isFinite(nextViewState?.target?.[1])).toBe(true);
      expect(fitBoundsOrthographic).not.toHaveBeenCalled();
    },
  );

  it('centers spans without overflowing when horizontal zoom is extremely small', async () => {
    const { fitBoundsOrthographic, getPaddedBlockBounds } =
      await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockClear();
    vi.mocked(getPaddedBlockBounds).mockReturnValue([
      [10, 20],
      [50, 60],
    ]);

    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 7],
      zoomX: -1074,
      zoomY: 0,
    }));
    controller.width = 1000;
    controller.height = 600;

    expect(
      controller.centerOnSpan(new Float32Array([10, 20, 50, 60]) as SpanBoundingBox)?.target,
    ).toEqual([30, 40, 7]);
    expect(fitBoundsOrthographic).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'minimum X',
      bounds: [
        [Number.NaN, 20],
        [50, 60],
      ],
    },
    {
      label: 'maximum X',
      bounds: [
        [10, 20],
        [Number.POSITIVE_INFINITY, 60],
      ],
    },
    {
      label: 'minimum Y',
      bounds: [
        [10, Number.NEGATIVE_INFINITY],
        [50, 60],
      ],
    },
    {
      label: 'maximum Y',
      bounds: [
        [10, 20],
        [50, Number.NaN],
      ],
    },
  ])('cancels span centering when the $label bound is non-finite', async ({ bounds }) => {
    const { fitBoundsOrthographic, getPaddedBlockBounds } =
      await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockClear();
    vi.mocked(getPaddedBlockBounds).mockReturnValue(bounds as [[number, number], [number, number]]);

    const controller = new DeckTraceGraphController(() => ({
      target: [0, 0, 7],
      zoomX: 0,
      zoomY: 0,
    }));
    controller.width = 1000;
    controller.height = 600;

    expect(controller.centerOnSpan(new Float32Array([0, 0, 0, 0]) as SpanBoundingBox)).toBeNull();
    expect(fitBoundsOrthographic).not.toHaveBeenCalled();
  });

  it('tracks time at the 75% viewport anchor while fitting vertical bounds', async () => {
    const { fitBoundsOrthographic } = await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockReturnValue({
      target: [10, 42],
      zoomX: -3,
      zoomY: -10,
    });

    const controller = new DeckTraceGraphController(() => ({
      target: [5, 6, 0],
      zoomX: -1,
      zoomY: 2,
      minZoomY: -6,
      maxZoomY: 4,
    }));
    controller.width = 1200;
    controller.height = 800;

    const nextViewState = controller.centerOnTimeAndFitY(1234, [
      [0, 0],
      [100, 1000],
    ]);

    expect(fitBoundsOrthographic).toHaveBeenCalledWith(
      1200,
      800,
      [
        [0, 0],
        [100, 1000],
      ],
      'per-axis',
    );
    expect(nextViewState?.target).toEqual([634, 42, 0]);
    expect(nextViewState?.zoomX).toEqual(-1);
    expect(nextViewState?.zoomY).toEqual(-6);
    expect(nextViewState?.transitionDuration).toEqual(0);
    expect(nextViewState?.transitionInterpolator).toBeUndefined();
  });

  it('tracks time without changing vertical state', () => {
    const controller = new DeckTraceGraphController(() => ({
      target: [5, 6, 0],
      zoomX: -1,
      zoomY: 2,
    }));
    controller.width = 1200;

    const nextViewState = controller.trackTime(1234);

    expect(nextViewState?.target).toEqual([634, 6, 0]);
    expect(nextViewState?.zoomY).toEqual(2);
    expect(nextViewState?.transitionDuration).toEqual(0);
  });

  it('fits vertical bounds without changing horizontal state', async () => {
    const { fitBoundsOrthographic } = await import('traces.gl/infovis-layers');
    vi.mocked(fitBoundsOrthographic).mockReturnValue({
      target: [10, 42],
      zoomX: -3,
      zoomY: -10,
    });

    const controller = new DeckTraceGraphController(() => ({
      target: [5, 6, 0],
      zoomX: -1,
      zoomY: 2,
      minZoomY: -6,
    }));
    controller.width = 1200;
    controller.height = 800;

    const nextViewState = controller.fitYToBounds([
      [0, 0],
      [100, 1000],
    ]);

    expect(nextViewState?.target).toEqual([5, 42, 0]);
    expect(nextViewState?.zoomX).toEqual(-1);
    expect(nextViewState?.zoomY).toEqual(-6);
  });
});

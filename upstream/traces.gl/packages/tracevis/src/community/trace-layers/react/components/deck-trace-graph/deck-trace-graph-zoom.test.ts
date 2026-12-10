import { describe, expect, it } from 'vitest';

import { buildTraceFloat32MaxZoomX } from './deck-trace-graph-zoom';

import type { Bounds } from 'traces.gl/infovis-layers';

describe('buildTraceFloat32MaxZoomX', () => {
  it.each([
    {
      description: 'short',
      bounds: [
        [0, 100],
        [100, 200],
      ] as Bounds,
      expectedMaxZoomX: 12,
    },
    {
      description: 'one-minute',
      bounds: [
        [0, 0],
        [60_000, 100],
      ] as Bounds,
      expectedMaxZoomX: 8,
    },
    {
      description: 'one-hour',
      bounds: [
        [0, 0],
        [3_600_000, 100],
      ] as Bounds,
      expectedMaxZoomX: 6,
    },
    {
      description: 'negative comparison-offset',
      bounds: [
        [-3_600_000, 0],
        [100, 100],
      ] as Bounds,
      expectedMaxZoomX: 6,
    },
  ])(
    'preserves legacy zoom while limiting $description trace coordinates',
    ({ bounds, expectedMaxZoomX }) => {
      expect(buildTraceFloat32MaxZoomX(bounds, 12)).toBe(expectedMaxZoomX);
    },
  );

  it('does not reduce multi-day traces below the legacy horizontal zoom ceiling', () => {
    expect(
      buildTraceFloat32MaxZoomX(
        [
          [0, 0],
          [7 * 24 * 60 * 60 * 1000, 100],
        ],
        12,
      ),
    ).toBe(6);
  });

  it('preserves a lower absolute maximum for short traces', () => {
    expect(
      buildTraceFloat32MaxZoomX(
        [
          [0, 0],
          [100, 100],
        ],
        8,
      ),
    ).toBe(8);
  });

  it.each([
    {
      description: 'empty',
      bounds: [
        [0, 0],
        [0, 100],
      ] as Bounds,
    },
    {
      description: 'NaN',
      bounds: [
        [Number.NaN, 0],
        [100, 100],
      ] as Bounds,
    },
    {
      description: 'infinite',
      bounds: [
        [0, 0],
        [Number.POSITIVE_INFINITY, 100],
      ] as Bounds,
    },
  ])('falls back to the absolute maximum for $description bounds', ({ bounds }) => {
    expect(buildTraceFloat32MaxZoomX(bounds, 12)).toBe(12);
  });
});

import { describe, expect, it } from 'vitest';

import { getZoomedRange } from './tick-utils';

import type { Viewport } from '@deck.gl/core';

/** Build a minimal viewport that returns fixed bounds or throws a fixed error. */
function makeViewport(bounds: unknown, width = 800): Viewport {
  return {
    width,
    getBounds: () => {
      if (bounds instanceof Error) {
        throw bounds;
      }
      return bounds;
    },
  } as Viewport;
}

describe('getZoomedRange', () => {
  it('returns null when viewport bounds are unavailable', () => {
    expect(getZoomedRange(makeViewport(new Error('missing projection')))).toBeNull();
    expect(getZoomedRange(makeViewport(null))).toBeNull();
  });

  it('returns null for empty or non-finite x ranges', () => {
    expect(getZoomedRange(makeViewport([10, 0, 10, 100]))).toBeNull();
    expect(getZoomedRange(makeViewport([20, 0, 10, 100]))).toBeNull();
    expect(getZoomedRange(makeViewport([0, 0, Number.NaN, 100]))).toBeNull();
  });

  it('returns null when clamping removes the visible range', () => {
    expect(getZoomedRange(makeViewport([0, 0, 100, 100]), 1, 25, 25)).toBeNull();
    expect(getZoomedRange(makeViewport([0, 0, 100, 100]), 1, 90, 10)).toBeNull();
  });

  it('returns a padded and clamped range for valid bounds', () => {
    expect(getZoomedRange(makeViewport([0, 0, 100, 100]), 3, -50, 125)).toEqual([-50, 125]);
  });
});

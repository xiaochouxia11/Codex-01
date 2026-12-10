import { describe, expect, it } from 'vitest';

import {
  boundsAreEqual,
  DEFAULT_BOUNDS_EPSILON,
  getViewportBoundsForViewState,
  isBoundsCompletelyOutside,
} from './viewport-bounds-utils';

import type { Bounds } from './bounds-utils';

const exampleBounds: Bounds = [
  [-10, -5],
  [10, 5],
];

describe('viewport-bounds-utils', () => {
  describe('boundsAreEqual', () => {
    it('returns true when all coordinates are within the default epsilon', () => {
      const almostEqual: Bounds = [
        [exampleBounds[0][0] + DEFAULT_BOUNDS_EPSILON / 2, exampleBounds[0][1]],
        [exampleBounds[1][0], exampleBounds[1][1] - DEFAULT_BOUNDS_EPSILON / 2],
      ];
      expect(boundsAreEqual(exampleBounds, almostEqual)).toBe(true);
    });

    it('returns false when any coordinate exceeds epsilon', () => {
      const different: Bounds = [
        [exampleBounds[0][0] - DEFAULT_BOUNDS_EPSILON * 2, exampleBounds[0][1]],
        [exampleBounds[1][0], exampleBounds[1][1]],
      ];
      expect(boundsAreEqual(exampleBounds, different)).toBe(false);
    });

    it('allows overriding epsilon per call', () => {
      const withinCustomTolerance: Bounds = [
        [exampleBounds[0][0] - 0.001, exampleBounds[0][1] + 0.001],
        [exampleBounds[1][0] + 0.001, exampleBounds[1][1] - 0.001],
      ];
      expect(boundsAreEqual(exampleBounds, withinCustomTolerance, { epsilon: 0.01 })).toBe(true);
    });
  });

  describe('getViewportBoundsForViewState', () => {
    it('derives symmetric bounds around the target for scalar zoom', () => {
      const bounds = getViewportBoundsForViewState(
        { target: [5, 10], zoom: 1 },
        { width: 800, height: 400 },
      );
      expect(bounds).toEqual({
        minX: 5 - 800 / 2 / 2,
        maxX: 5 + 800 / 2 / 2,
        minY: 10 - 400 / 2 / 2,
        maxY: 10 + 400 / 2 / 2,
      });
    });

    it('handles per-axis zoom arrays and missing target gracefully', () => {
      const bounds = getViewportBoundsForViewState({ zoom: [2, 1] }, { width: 400, height: 200 });
      // scaleX=2**2=4 => halfWidth=400/4/2=50, scaleY=2**1=2 => halfHeight=200/2/2=50
      expect(bounds).toEqual({
        minX: -50,
        maxX: 50,
        minY: -50,
        maxY: 50,
      });
    });
  });

  describe('isBoundsCompletelyOutside', () => {
    const viewport = {
      minX: -20,
      maxX: 20,
      minY: -10,
      maxY: 10,
    } as const;

    it('returns false when bounds intersect the viewport', () => {
      expect(isBoundsCompletelyOutside(exampleBounds, viewport)).toBe(false);
    });

    it('returns true when bounds lie entirely beyond one axis', () => {
      const offscreen: Bounds = [
        [30, -5],
        [40, 5],
      ];
      expect(isBoundsCompletelyOutside(offscreen, viewport)).toBe(true);
    });
  });
});

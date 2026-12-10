import { WebMercatorViewport } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';

import { combineLayerFilters, createViewportBoundsFilter } from './layer-bounds-filter';

import type { LayerBoundsFilterDecision } from './layer-bounds-filter';
import type { FilterContext, Layer } from '@deck.gl/core';

const viewport = new WebMercatorViewport({
  id: 'test-view',
  width: 800,
  height: 400,
  longitude: 0,
  latitude: 0,
  zoom: 1,
});

type Bounds = [number[], number[]] | null;

function makeContext(bounds: Bounds, id: string): FilterContext {
  const layer = {
    id,
    getBounds: () => bounds,
  } as unknown as Layer;

  return {
    layer,
    viewport,
    isPicking: false,
    renderPass: 'screen',
  } as FilterContext;
}

describe('layer-filter', () => {
  it('viewport bounds filter', () => {
    const filter = createViewportBoundsFilter();
    expect(typeof filter).toBe('function');

    const insideContext = makeContext(
      [
        [-10, -10],
        [10, 10],
      ],
      'inside',
    );
    expect(filter!(insideContext)).toBe(true);

    const outsideContext = makeContext(
      [
        [200, -10],
        [210, 10],
      ],
      'outside',
    );
    expect(filter!(outsideContext)).toBe(false);

    const noBoundsContext = makeContext(null, 'no-bounds');
    expect(filter!(noBoundsContext)).toBe(true);
  });

  it('combineLayerFilters', () => {
    const boundsFilter = createViewportBoundsFilter();
    const idFilter = ({ layer }: FilterContext) => layer.id !== 'hidden';
    const combined = combineLayerFilters([idFilter, boundsFilter]);
    expect(typeof combined).toBe('function');

    const visibleContext = makeContext(
      [
        [-10, -10],
        [10, 10],
      ],
      'visible',
    );
    expect(combined!(visibleContext)).toBe(true);

    const hiddenContext = makeContext(
      [
        [-10, -10],
        [10, 10],
      ],
      'hidden',
    );
    expect(combined!(hiddenContext)).toBe(false);

    const outsideContext = makeContext(
      [
        [200, -10],
        [210, 10],
      ],
      'visible-outside',
    );
    expect(combined!(outsideContext)).toBe(false);

    const noFilter = combineLayerFilters([]);
    expect(noFilter).toBeNull();
  });

  it('emits filter decisions', () => {
    const decisions: LayerBoundsFilterDecision[] = [];
    const filter = createViewportBoundsFilter({
      onDecision: (decision) => decisions.push(decision),
    });

    const outsideContext = makeContext(
      [
        [200, -10],
        [210, 10],
      ],
      'outside',
    );
    expect(filter!(outsideContext)).toBe(false);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.decision).toBe('filter');
    expect(decisions[0]!.context.layer.id).toBe('outside');

    const noBoundsContext = makeContext(null, 'no-bounds');
    expect(filter!(noBoundsContext)).toBe(true);
    expect(decisions).toHaveLength(2);
    expect(decisions[1]!.decision).toBe('missing-layer-bounds');
  });
});

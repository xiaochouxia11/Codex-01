import * as upstream from '@deck.gl-community/infovis-layers';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { getPaddedBlockBounds } from './bounds-utils';
import { combineLayerFilters, createViewportBoundsFilter } from './layer-bounds-filter';
import { makeLayerFilter } from './layer-filter';
import { fitBoundsOrthographic, getBoundsOrthographic } from './orthographic-utils';
import { mergeViewStates, validateViewState } from './view-state-utils';
import {
  boundsAreEqual,
  DEFAULT_BOUNDS_EPSILON,
  getViewportBoundsForViewState,
  isBoundsCompletelyOutside,
} from './viewport-bounds-utils';

import type { Bounds, Geometry } from './bounds-utils';
import type { Bounds as FlatBounds, LayerBoundsFilterDecision } from './layer-bounds-filter';
import type { DeclarativeLayerFilter } from './layer-filter';
import type { OptionalizedViewState, OptionalViewState } from './view-state-utils';
import type { FilterContext, OrthographicViewState } from '@deck.gl/core';

describe('upstream view helper compatibility', () => {
  it('re-exports the exact public upstream implementations', () => {
    expect(getPaddedBlockBounds).toBe(upstream.getPaddedBlockBounds);
    expect(boundsAreEqual).toBe(upstream.boundsAreEqual);
    expect(DEFAULT_BOUNDS_EPSILON).toBe(upstream.DEFAULT_BOUNDS_EPSILON);
    expect(getViewportBoundsForViewState).toBe(upstream.getViewportBoundsForViewState);
    expect(isBoundsCompletelyOutside).toBe(upstream.isBoundsCompletelyOutside);
    expect(combineLayerFilters).toBe(upstream.combineLayerFilters);
    expect(createViewportBoundsFilter).toBe(upstream.createViewportBoundsFilter);
    expect(mergeViewStates).toBe(upstream.mergeViewStates);
    expect(validateViewState).toBe(upstream.validateViewState);
    expect(getBoundsOrthographic).toBe(upstream.getBoundsOrthographic);
  });

  it('preserves the distinct bounds shapes and the generic optional-view-state type', () => {
    expectTypeOf<Bounds>().toEqualTypeOf<upstream.Bounds>();
    expectTypeOf<Geometry>().toEqualTypeOf<upstream.Geometry>();
    expectTypeOf<FlatBounds>().toEqualTypeOf<
      Extract<LayerBoundsFilterDecision, { decision: 'filter' }>['layerBounds']
    >();
    expectTypeOf<OptionalizedViewState<OrthographicViewState>>().toEqualTypeOf<OptionalViewState>();
    expectTypeOf<
      OptionalizedViewState<{ target: [number, number]; label: string }>
    >().toEqualTypeOf<{
      target: [number | undefined, number | undefined] | undefined;
      label: string;
    }>();
  });

  it('pads typed geometry without changing its coordinates', () => {
    const geometry = new Float32Array([-2, 3, 6, 11]);

    expect(getPaddedBlockBounds(geometry, { paddingFraction: 0.25, minimumPadding: 1 })).toEqual([
      [-4, 1],
      [8, 13],
    ]);
    expect(geometry).toEqual(new Float32Array([-2, 3, 6, 11]));
    expect(getPaddedBlockBounds(new Float32Array([5, 10]))).toEqual([
      [4, 9],
      [6, 11],
    ]);
  });

  it.each([null, undefined, new Float32Array(), new Float32Array([1]), [NaN, NaN]])(
    'returns no padded bounds for unusable geometry %s',
    (geometry) => {
      expect(getPaddedBlockBounds(geometry)).toBeNull();
    },
  );

  it('keeps zero-zoom defaults and treats viewport-edge contact as visible', () => {
    const viewport = getViewportBoundsForViewState({}, { width: 200, height: 100 });

    expect(viewport).toEqual({ minX: -100, maxX: 100, minY: -50, maxY: 50 });
    expect(
      isBoundsCompletelyOutside(
        [
          [100, -5],
          [110, 5],
        ],
        viewport,
      ),
    ).toBe(false);
  });

  it('normalizes reversed bounds and retains edge-touching layers', () => {
    const onDecision = vi.fn();
    const filter = createViewportBoundsFilter({ onDecision });

    expect(
      filter!(
        makeBoundsContext(
          [
            [5, 5],
            [-5, -5],
          ],
          [10, 10, -10, -10],
        ),
      ),
    ).toBe(true);
    expect(
      filter!(
        makeBoundsContext(
          [
            [10, -1],
            [20, 1],
          ],
          [-10, -10, 10, 10],
        ),
      ),
    ).toBe(true);
    expect(onDecision).not.toHaveBeenCalled();
  });

  it('keeps layers visible and reports unavailable viewport bounds', () => {
    const onDecision = vi.fn();
    const filter = createViewportBoundsFilter({ onDecision });
    const context = makeBoundsContext(
      [
        [5, 5],
        [-5, -5],
      ],
      [NaN, -10, 10, 10],
    );

    expect(filter!(context)).toBe(true);
    expect(onDecision).toHaveBeenCalledExactlyOnceWith({
      decision: 'missing-viewport-bounds',
      context,
      layerBounds: [-5, -5, 5, 5],
    });
  });

  it('retains a single filter identity and short-circuits combined filters', () => {
    const reject = vi.fn(() => false);
    const later = vi.fn(() => true);

    expect(combineLayerFilters([undefined, reject, null])).toBe(reject);
    expect(combineLayerFilters([reject, later])!(makeBoundsContext(null, null))).toBe(false);
    expect(reject).toHaveBeenCalledOnce();
    expect(later).not.toHaveBeenCalled();
  });

  it('merges partial coordinate updates without mutating the original view state', () => {
    const initial: OrthographicViewState = { target: [10, 20], zoom: [1, 2], minZoom: -5 };
    const updates: OptionalViewState = { target: [undefined, 30], zoom: [3, undefined] };
    const merged = mergeViewStates(initial, updates);

    expect(merged).toEqual({ target: [10, 30], zoom: [3, 2], minZoom: -5 });
    expect(initial).toEqual({ target: [10, 20], zoom: [1, 2], minZoom: -5 });
    expect(merged.target).not.toBe(initial.target);
    expect(merged.zoom).not.toBe(initial.zoom);
    expect(validateViewState(merged)).toBe(true);
  });

  it('preserves invalid-view-state reporting', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const invalid: OrthographicViewState = { target: [NaN, 0], zoom: [0, 0] };
    try {
      expect(validateViewState(invalid)).toBe(false);
      expect(warn).toHaveBeenCalledExactlyOnceWith('Invalid viewState:', invalid);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('upstream declarative layer filter compatibility', () => {
  it('uses the public compiler and only invokes its filter for configured views', () => {
    const upstreamFilter = vi.fn(() => true);
    const compiler = vi.spyOn(upstream, 'makeLayerFilter').mockReturnValue(upstreamFilter);
    const filters = { main: { include: ['^span-'] } };
    try {
      const filter = makeLayerFilter(filters);
      const knownContext = makeLayerContext('main', 'span-a');

      expect(compiler).toHaveBeenCalledExactlyOnceWith(filters);
      expect(filter(knownContext)).toBe(true);
      expect(filter(makeLayerContext('missing', 'span-a'))).toBe(false);
      expect(upstreamFilter).toHaveBeenCalledExactlyOnceWith(knownContext);
      expectTypeOf<DeclarativeLayerFilter>().toEqualTypeOf<
        Parameters<typeof upstream.makeLayerFilter>[0]
      >();
    } finally {
      compiler.mockRestore();
    }
  });

  it('retains inclusion, exclusion, empty-rule and missing-view behavior', () => {
    const filter = makeLayerFilter({
      main: { include: ['^span-', '^literal\\[1\\]$'] },
      header: { exclude: ['private', '^hidden-'] },
      emptyInclude: { include: [] },
      emptyExclude: { exclude: [] },
    });

    expect(filter(makeLayerContext('main', 'span-a'))).toBe(true);
    expect(filter(makeLayerContext('main', 'literal[1]'))).toBe(true);
    expect(filter(makeLayerContext('main', 'Span-a'))).toBe(false);
    expect(filter(makeLayerContext('header', 'ticks'))).toBe(true);
    expect(filter(makeLayerContext('header', 'private-ticks'))).toBe(false);
    expect(filter(makeLayerContext('header', 'hidden-ticks'))).toBe(false);
    expect(filter(makeLayerContext('emptyInclude', 'span-a'))).toBe(false);
    expect(filter(makeLayerContext('emptyExclude', 'span-a'))).toBe(true);
    expect(filter(makeLayerContext('missing', 'span-a'))).toBe(false);
  });

  it('captures configured view IDs and compiled patterns before caller mutations', () => {
    const includedPatterns = ['^before$'];
    const excludedPatterns = ['^blocked$'];
    const filters: DeclarativeLayerFilter = {
      main: { include: includedPatterns },
      footer: { exclude: excludedPatterns },
    };
    const filter = makeLayerFilter(filters);

    includedPatterns[0] = '^after$';
    excludedPatterns.length = 0;
    filters.main = { exclude: [] };
    delete filters.footer;
    filters.addedLater = { include: ['.*'] };

    expect(filter(makeLayerContext('main', 'before'))).toBe(true);
    expect(filter(makeLayerContext('main', 'after'))).toBe(false);
    expect(filter(makeLayerContext('footer', 'blocked'))).toBe(false);
    expect(filter(makeLayerContext('footer', 'visible'))).toBe(true);
    expect(filter(makeLayerContext('addedLater', 'anything'))).toBe(false);
  });

  it('still rejects invalid regular expressions during construction', () => {
    expect(() => makeLayerFilter({ main: { include: ['['] } })).toThrow(SyntaxError);
  });
});

describe('upstream orthographic helper compatibility', () => {
  it.each([
    {
      name: 'asymmetric bounds',
      width: 80,
      height: 40,
      bounds: [
        [10, 20],
        [30, 60],
      ] as Bounds,
      expected: { target: [20, 40], zoomX: 2, zoomY: 0 },
      sharedZoom: 0,
    },
    {
      name: 'zero viewport dimensions',
      width: 0,
      height: 0,
      bounds: [
        [2, 4],
        [6, 12],
      ] as Bounds,
      expected: { target: [4, 8], zoomX: -2, zoomY: -3 },
      sharedZoom: -3,
    },
    {
      name: 'negative viewport dimensions',
      width: -80,
      height: -40,
      bounds: [
        [2, 4],
        [6, 12],
      ] as Bounds,
      expected: { target: [4, 8], zoomX: -2, zoomY: -3 },
      sharedZoom: -3,
    },
    {
      name: 'fractional viewport dimensions',
      width: 0.5,
      height: 0.25,
      bounds: [
        [0, 0],
        [0.25, 0.5],
      ] as Bounds,
      expected: { target: [0.125, 0.25], zoomX: 2, zoomY: 1 },
      sharedZoom: 1,
    },
    {
      name: 'zero-width bounds',
      width: 128,
      height: 64,
      bounds: [
        [5, 1],
        [5, 9],
      ] as Bounds,
      expected: { target: [5, 5], zoomX: 0, zoomY: 3 },
      sharedZoom: 0,
    },
    {
      name: 'zero-height bounds',
      width: 128,
      height: 64,
      bounds: [
        [1, 5],
        [9, 5],
      ] as Bounds,
      expected: { target: [5, 5], zoomX: 4, zoomY: 0 },
      sharedZoom: 0,
    },
    {
      name: 'point bounds',
      width: 128,
      height: 64,
      bounds: [
        [5, 9],
        [5, 9],
      ] as Bounds,
      expected: { target: [5, 9], zoomX: 0, zoomY: 0 },
      sharedZoom: 0,
    },
    {
      name: 'reversed bounds',
      width: 128,
      height: 64,
      bounds: [
        [5, 9],
        [1, 3],
      ] as Bounds,
      expected: { target: [3, 6], zoomX: 0, zoomY: 0 },
      sharedZoom: 0,
    },
  ])(
    'preserves fitting for $name in both zoom modes',
    ({ width, height, bounds, expected, sharedZoom }) => {
      const originalBounds = structuredClone(bounds);
      const perAxis = fitBoundsOrthographic(width, height, bounds, 'per-axis');
      const single = fitBoundsOrthographic(width, height, bounds, 'single');

      expect(perAxis).toEqual(expected);
      expect(single).toEqual({ target: expected.target, zoomX: sharedZoom, zoomY: sharedZoom });
      expect(Object.keys(perAxis)).toEqual(['target', 'zoomX', 'zoomY']);
      expect(Object.keys(single)).toEqual(['target', 'zoomX', 'zoomY']);
      expect(bounds).toEqual(originalBounds);
    },
  );

  it('uses the public fitter, retains its target, and defaults to per-axis mode', () => {
    const fitter = vi.spyOn(upstream, 'fitBoundsOrthographic');
    const bounds: Bounds = [
      [10, 20],
      [30, 60],
    ];
    try {
      const fitted = Reflect.apply(fitBoundsOrthographic, undefined, [80, 40, bounds]);

      expect(fitter).toHaveBeenCalledExactlyOnceWith(80, 40, bounds, 'per-axis');
      expect(fitted).toEqual({ target: [20, 40], zoomX: 2, zoomY: 0 });
      expect(fitted.target).toBe(fitter.mock.results[0]!.value.target);
      expectTypeOf<ReturnType<typeof fitBoundsOrthographic>>().toEqualTypeOf<{
        target: [number, number];
        zoomX: number;
        zoomY: number;
      }>();
    } finally {
      fitter.mockRestore();
    }
  });

  it('retains scalar and per-axis inverse bounds, including zero and negative sizes', () => {
    expect(getBoundsOrthographic(80, 40, 0, [0, 0])).toEqual([
      [-40, -20],
      [40, 20],
    ]);
    expect(getBoundsOrthographic(80, 40, [2, 1], [20, 40])).toEqual([
      [10, 30],
      [30, 50],
    ]);
    expect(getBoundsOrthographic(0, 0, [2, 1], [20, 40])).toEqual([
      [20, 40],
      [20, 40],
    ]);
    expect(getBoundsOrthographic(-80, -40, [2, 1], [20, 40])).toEqual([
      [30, 50],
      [10, 30],
    ]);
    expect(getBoundsOrthographic(10, 4, -1, [1, 2])).toEqual([
      [-9, -2],
      [11, 6],
    ]);
  });
});

/** Builds the identifiers and pass metadata consumed by declarative layer filters. */
function makeLayerContext(viewId: string, layerId: string): FilterContext {
  return {
    layer: { id: layerId },
    viewport: { id: viewId },
    isPicking: false,
    renderPass: 'screen',
  } as unknown as FilterContext;
}

/** Builds just the bounds-bearing surface consumed by the upstream layer filter. */
function makeBoundsContext(
  layerBounds: [number[], number[]] | null,
  viewportBounds: number[] | null,
): FilterContext {
  return {
    layer: { getBounds: () => layerBounds },
    viewport: { getBounds: () => viewportBounds },
    isPicking: false,
    renderPass: 'screen',
  } as unknown as FilterContext;
}

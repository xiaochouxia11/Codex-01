import { describe, expect, it } from 'vitest';

import {
  canFoldDeckTraceGraphProcessBelowSpan,
  resolveDeckTraceGraphOverviewContextTimeMs,
  resolveDeckTraceGraphOverviewContextViewport,
} from './deck-trace-graph-context-menu';

import type { ProcessRef, TraceLaneFoldToolbarRow } from '../../../trace';

describe('canFoldDeckTraceGraphProcessBelowSpan', () => {
  const processRef = 1 as ProcessRef;

  it.each([
    { description: 'a single visible lane', spanLaneIndex: 0, visibleLaneCount: 1 },
    { description: 'the deepest visible lane', spanLaneIndex: 2, visibleLaneCount: 3 },
  ])('suppresses folding for $description', ({ spanLaneIndex, visibleLaneCount }) => {
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex,
        processRef,
        laneFoldToolbarRows: [createLaneFoldToolbarRow(processRef, visibleLaneCount)],
      }),
    ).toBe(false);
  });

  it('offers folding when the picked process has deeper visible lanes', () => {
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: 1,
        processRef,
        laneFoldToolbarRows: [createLaneFoldToolbarRow(processRef, 3)],
      }),
    ).toBe(true);
  });

  it('offers folding below a sparse canonical lane when a deeper lane remains visible', () => {
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: 8,
        processRef,
        laneFoldToolbarRows: [createLaneFoldToolbarRow(processRef, 2, 10)],
      }),
    ).toBe(true);
  });

  it('suppresses folding on the deepest sparse canonical lane', () => {
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: 10,
        processRef,
        laneFoldToolbarRows: [createLaneFoldToolbarRow(processRef, 2, 10)],
      }),
    ).toBe(false);
  });

  it('suppresses folding when the only visible lane has a sparse canonical index', () => {
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: 8,
        processRef,
        laneFoldToolbarRows: [createLaneFoldToolbarRow(processRef, 1, 8)],
      }),
    ).toBe(false);
  });

  it('uses any deeper visible thread owned by the picked process', () => {
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: 1,
        processRef,
        laneFoldToolbarRows: [
          createLaneFoldToolbarRow(processRef, 2),
          createLaneFoldToolbarRow(processRef, 3),
        ],
      }),
    ).toBe(true);
  });

  it('ignores deeper lanes owned by an unrelated process', () => {
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: 1,
        processRef,
        laneFoldToolbarRows: [
          createLaneFoldToolbarRow(processRef, 2),
          createLaneFoldToolbarRow(2 as ProcessRef, 3),
        ],
      }),
    ).toBe(false);
  });

  it('suppresses folding when prepared span or process data is missing', () => {
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: undefined,
        processRef,
        laneFoldToolbarRows: [createLaneFoldToolbarRow(processRef, 3)],
      }),
    ).toBe(false);
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: 0,
        processRef: null,
        laneFoldToolbarRows: [createLaneFoldToolbarRow(processRef, 3)],
      }),
    ).toBe(false);
    expect(
      canFoldDeckTraceGraphProcessBelowSpan({
        spanLaneIndex: 0,
        processRef,
        laneFoldToolbarRows: undefined,
      }),
    ).toBe(false);
  });
});

describe('resolveDeckTraceGraphOverviewContextTimeMs', () => {
  it('uses the pointer location instead of the picked object coordinate', () => {
    expect(
      resolveDeckTraceGraphOverviewContextTimeMs({
        originTimeMs: 1_000,
        overviewTimeRange: { startTimeMs: 900, endTimeMs: 2_000 },
        pickInfo: {
          coordinate: [700, 0],
          viewport: {
            id: 'minimap',
            unproject: () => [250, 0],
          } as never,
          x: 10,
          y: 20,
        },
      }),
    ).toBe(1_250);
  });

  it('clamps the resolved time to the full overview range', () => {
    expect(
      resolveDeckTraceGraphOverviewContextTimeMs({
        originTimeMs: 1_000,
        overviewTimeRange: { startTimeMs: 1_100, endTimeMs: 1_500 },
        pickInfo: {
          coordinate: [900, 0],
          viewport: { id: 'minimap' } as never,
          x: Number.NaN,
          y: Number.NaN,
        },
      }),
    ).toBe(1_500);
  });

  it('uses the live minimap viewport for an empty deck.gl pick', () => {
    const minimapViewport = {
      id: 'minimap',
      x: 0,
      y: 100,
      width: 200,
      height: 50,
      unproject: () => [250, 0],
    } as never;

    expect(
      resolveDeckTraceGraphOverviewContextViewport({
        pickInfo: { x: 10, y: 120 },
        minimapViewport,
      }),
    ).toBe(minimapViewport);
    expect(
      resolveDeckTraceGraphOverviewContextTimeMs({
        originTimeMs: 1_000,
        overviewTimeRange: { startTimeMs: 900, endTimeMs: 2_000 },
        pickInfo: { x: 10, y: 120 },
        minimapViewport,
      }),
    ).toBe(1_250);
  });

  it('does not treat an empty main-canvas pick as a minimap gesture', () => {
    expect(
      resolveDeckTraceGraphOverviewContextViewport({
        pickInfo: { x: 10, y: 20 },
        minimapViewport: {
          id: 'minimap',
          x: 0,
          y: 100,
          width: 200,
          height: 50,
          unproject: () => [250, 0],
        } as never,
      }),
    ).toBeNull();
  });

  it('requires a minimap pick and complete overview range', () => {
    expect(
      resolveDeckTraceGraphOverviewContextTimeMs({
        originTimeMs: 1_000,
        overviewTimeRange: { startTimeMs: 900, endTimeMs: 2_000 },
        pickInfo: {
          coordinate: [250, 0],
          viewport: { id: 'main' } as never,
          x: Number.NaN,
          y: Number.NaN,
        },
      }),
    ).toBeNull();
    expect(
      resolveDeckTraceGraphOverviewContextTimeMs({
        originTimeMs: 1_000,
        overviewTimeRange: { startTimeMs: 900 },
        pickInfo: {
          coordinate: [250, 0],
          viewport: { id: 'minimap' } as never,
          x: Number.NaN,
          y: Number.NaN,
        },
      }),
    ).toBeNull();
  });
});

/** Builds the prepared process lane counts used by context-menu folding tests. */
function createLaneFoldToolbarRow(
  processRef: ProcessRef,
  visibleLaneCount: number,
  deepestVisibleLaneIndex = visibleLaneCount - 1,
): TraceLaneFoldToolbarRow {
  return {
    id: `0:${processRef}:${visibleLaneCount}`,
    graphIndex: 0,
    processRef,
    y: 0,
    totalLaneCount: Math.max(visibleLaneCount, deepestVisibleLaneIndex + 1),
    visibleLaneCount,
    deepestVisibleLaneIndex,
    hiddenSpanCount: 0,
  };
}

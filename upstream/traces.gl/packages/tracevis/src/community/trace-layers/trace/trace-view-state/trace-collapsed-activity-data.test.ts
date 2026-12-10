import { describe, expect, it } from 'vitest';

import { encodeProcessRef } from '../trace-graph/trace-id-encoder';
import { buildTraceDeckBinaryCollapsedActivityData } from './trace-collapsed-activity-data';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { ProcessRef } from '../trace-graph/trace-id-encoder';
import type {
  ProcessLayout,
  TraceLayout,
  TraceLayoutRow,
  TraceProcessActivityInterval,
} from '../trace-layout/trace-layout';
import type { TracePreparedProcessRow } from './trace-prepared-scene';

const SETTINGS = { layoutDensity: 'comfortable' } as const;

describe('prepared collapsed activity geometry', () => {
  it('streams foreground geometry, colors and shared directional attributes', () => {
    const row = makeRow(0);
    const prepared = makePreparedRow(row, [
      { startX: 2, endX: 8, activity: 5, yOffset: 1.25, color: [10, 20, 30] },
      { startX: -3, endX: 1, activity: 10 },
    ]);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [prepared],
      traceLayout: makeLayout([makeProcessLayout(row, { yOffset: 10 })]),
      settings: SETTINGS,
    });

    expect(result).not.toBeNull();
    const { data, upData } = result!;
    const halfHeight = 0.1 + 0.5 * (0.8 - 0.1);
    expect(data.length).toBe(2);
    expect(upData.length).toBe(2);
    expect(data.attributes.getPosition).toEqual({
      value: new Float64Array([2, 11.35, 0, -3, 10.1, 0]),
      size: 3,
    });
    expect(data.attributes.getSize).toEqual({
      value: new Float32Array([6, halfHeight, 4, 0.8]),
      size: 2,
    });
    expect(upData.attributes.getSize.value).toEqual(new Float32Array([6, -halfHeight, 4, -0.8]));
    expect(data.attributes.getFillColor).toEqual({
      value: new Uint8Array([10, 20, 30, 255, 54, 54, 54, 255]),
      size: 4,
    });
    expect(upData.attributes.getPosition).toBe(data.attributes.getPosition);
    expect(upData.attributes.getFillColor).toBe(data.attributes.getFillColor);
    expect(upData.attributes.getSize.value).not.toBe(data.attributes.getSize.value);
    expect(result!.bounds).toEqual([
      [-3, 10.1],
      [8, 11.35 + Math.fround(halfHeight)],
    ]);
    expect(result!.upBounds).toEqual([
      [-3, 10.1 - Math.fround(0.8)],
      [8, 11.35],
    ]);
    expect(result!.processRows).toHaveLength(1);
    expect(result!.processRows[0]).toBe(row);
    expect(result!.processRowIndices).toEqual(new Uint32Array([0, 0]));
    expect(result!.canBatchDownward).toBe(true);
    expect(result!.canBatchUpward).toBe(false);
  });

  it('uses canonical owners and row-local normalization while preserving reordered picking metadata', () => {
    const first = makeRow(0, { isCollapsed: false });
    const second = makeRow(1, { isCollapsed: false });
    const expanded = makeRow(2);
    const missing = makeRow(3);
    const firstLayout = makeProcessLayout(first, { yOffset: 10 });
    const secondLayout = makeProcessLayout(second, { yOffset: 20 });
    const expandedLayout = makeProcessLayout(expanded, { isCollapsed: false });
    const rows = [
      makePreparedRow(second, [
        { startX: 1, endX: 2, activity: 1 },
        { startX: 3, endX: 4, activity: 2 },
      ]),
      makePreparedRow(expanded, [{ startX: 50, endX: 60, activity: 999 }]),
      makePreparedRow(missing, [{ startX: 70, endX: 80, activity: 999 }]),
      makePreparedRow(first, [
        { startX: 5, endX: 6, activity: 50 },
        { startX: 7, endX: 8, activity: 100 },
      ]),
    ];
    const staleMirror = new Map([
      [first.processRef, { ...firstLayout, isCollapsed: false }],
      [second.processRef, { ...secondLayout, isCollapsed: false }],
      [expanded.processRef, { ...expandedLayout, isCollapsed: true }],
      [missing.processRef, makeProcessLayout(missing)],
    ]);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows,
      traceLayout: makeLayout([expandedLayout, firstLayout, secondLayout], staleMirror),
      settings: SETTINGS,
    });

    expect(result!.data.length).toBe(4);
    expect(result!.data.attributes.getPosition.value).toEqual(
      new Float64Array([1, 20.1, 0, 3, 20.1, 0, 5, 10.1, 0, 7, 10.1, 0]),
    );
    const halfHeight = 0.1 + 0.5 * (0.8 - 0.1);
    expect(result!.data.attributes.getSize.value).toEqual(
      new Float32Array([1, halfHeight, 1, 0.8, 1, halfHeight, 1, 0.8]),
    );
    expect(result!.processRowIndices).toEqual(new Uint32Array([0, 0, 3, 3]));
    for (let index = 0; index < rows.length; index++) {
      expect(result!.processRows[index]).toBe(rows[index].row);
    }
    expect(result!.processRows[result!.processRowIndices[0]]).toBe(second);
    expect(result!.processRows[result!.processRowIndices[3]]).toBe(first);
    expect(result!.canBatchDownward).toBe(false);
    expect(result!.canBatchUpward).toBe(false);
  });

  it('batches nonnegative icicle heights in both directions without limiting forward extent', () => {
    const earlier = makeRow(0, { isCollapsed: false });
    const collapsed = makeRow(1);
    const later = makeRow(2, { isCollapsed: false });
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [
        makePreparedRow(earlier, []),
        makePreparedRow(collapsed, [
          { startX: 0, endX: 1, activity: 1, height: 20 },
          { startX: 2, endX: 3, activity: 1, height: 0 },
        ]),
        makePreparedRow(later, []),
      ],
      traceLayout: makeLayout([
        makeProcessLayout(earlier, { yOffset: 0, yHeight: 4, isCollapsed: false }),
        makeProcessLayout(collapsed, { yOffset: 4, yHeight: 1 }),
        makeProcessLayout(later, { yOffset: 5, yHeight: 3, isCollapsed: false }),
      ]),
      settings: SETTINGS,
    });

    expect(result!.canBatchDownward).toBe(true);
    expect(result!.canBatchUpward).toBe(true);
    expect(result!.data.attributes.getSize.value).toEqual(new Float32Array([1, 20, 1, 0]));
    expect(result!.upData.attributes.getSize.value).toEqual(result!.data.attributes.getSize.value);
    expect(result!.bounds).toEqual([
      [0, 4.1],
      [3, 24.1],
    ]);
    expect(result!.processRowIndices).toEqual(new Uint32Array([1, 1]));
  });

  it.each([
    ['reordered input rows', 0, 4, 4, 4, true],
    ['overlapping bands', 0, 5, 4, 4, false],
    ['nonfinite earlier top', NaN, 4, 4, 4, false],
    ['nonfinite earlier height', 0, Infinity, 4, 4, false],
    ['negative earlier height', 0, -1, 4, 4, false],
    ['nonfinite active top', 0, 4, Infinity, 4, false],
    ['nonfinite active height', 0, 4, 4, NaN, false],
    ['negative active height', 0, 4, 4, -1, false],
    ['overflowing earlier band', Number.MAX_VALUE, Number.MAX_VALUE, 4, 4, false],
  ] as const)(
    'rejects batching for %s, including empty expanded owners',
    (_name, earlierTop, earlierHeight, collapsedTop, collapsedHeight, reverseRows) => {
      const earlier = makeRow(0, { isCollapsed: false });
      const collapsed = makeRow(1);
      const rows = [
        makePreparedRow(earlier, []),
        makePreparedRow(collapsed, [{ startX: 0, endX: 1, activity: 1, height: 1 }]),
      ];
      const result = buildTraceDeckBinaryCollapsedActivityData({
        rows: reverseRows ? rows.reverse() : rows,
        traceLayout: makeLayout([
          makeProcessLayout(earlier, {
            yOffset: earlierTop,
            yHeight: earlierHeight,
            isCollapsed: false,
          }),
          makeProcessLayout(collapsed, { yOffset: collapsedTop, yHeight: collapsedHeight }),
        ]),
        settings: SETTINGS,
      });

      expect(result!.canBatchDownward).toBe(false);
      expect(result!.canBatchUpward).toBe(false);
      expect(result!.data.length).toBe(1);
      expect(result!.processRows[result!.processRowIndices[0]]).toBe(collapsed);
    },
  );

  it.each([-1, NaN, Infinity, -Infinity])(
    'rejects batching for backward or nonfinite activity Y offset %s',
    (yOffset) => {
      const row = makeRow(0);
      const result = buildTraceDeckBinaryCollapsedActivityData({
        rows: [makePreparedRow(row, [{ startX: 0, endX: 1, activity: 1, height: 1, yOffset }])],
        traceLayout: makeLayout([makeProcessLayout(row, { yOffset: 4 })]),
        settings: SETTINGS,
      });

      expect(result!.canBatchDownward).toBe(false);
      expect(result!.canBatchUpward).toBe(false);
      expect(result!.data.length).toBe(1);
    },
  );

  it('rejects negative emitted heights even when their endpoints remain inside the owner band', () => {
    const row = makeRow(0);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [
        makePreparedRow(row, [{ startX: 0, endX: 1, activity: 1, height: -0.01, yOffset: 3 }]),
      ],
      traceLayout: makeLayout([makeProcessLayout(row)]),
      settings: SETTINGS,
    });

    expect(result!.bounds![0][1]).toBeGreaterThan(0);
    expect(result!.canBatchDownward).toBe(false);
    expect(result!.canBatchUpward).toBe(false);
  });

  it('does not use horizontal validity or signed width to decide painter-order safety', () => {
    const row = makeRow(0);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [
        makePreparedRow(row, [
          { startX: NaN, endX: Infinity, activity: 1, height: 1 },
          { startX: 3, endX: 1, activity: 1, height: 1 },
        ]),
      ],
      traceLayout: makeLayout([makeProcessLayout(row)]),
      settings: SETTINGS,
    });

    expect(result!.canBatchDownward).toBe(true);
    expect(result!.canBatchUpward).toBe(true);
    expect(result!.data.length).toBe(2);
    expect(result!.bounds).toEqual([
      [1, 0.1],
      [3, 1.1],
    ]);
  });

  it.each(['no rows', 'no intervals', 'expanded', 'missing', 'unspecified collapse'] as const)(
    'returns null for %s instead of allocating empty geometry',
    (kind) => {
      const row = makeRow(0);
      const owner = makeProcessLayout(row, {
        isCollapsed:
          kind === 'expanded' ? false : kind === 'unspecified collapse' ? undefined : true,
      });
      const result = buildTraceDeckBinaryCollapsedActivityData({
        rows:
          kind === 'no rows'
            ? []
            : [
                makePreparedRow(
                  row,
                  kind === 'no intervals' ? [] : [{ startX: 0, endX: 1, activity: 1 }],
                ),
              ],
        traceLayout: makeLayout(kind === 'missing' ? [] : [owner]),
        settings: SETTINGS,
      });
      expect(result).toBeNull();
    },
  );

  it('preserves every finite explicit height and falls back for nonfinite heights', () => {
    const row = makeRow(0);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [
        makePreparedRow(row, [
          { startX: 0, endX: 2, activity: 1, height: 3 },
          { startX: 5, endX: 7, activity: 1, height: -2 },
          { startX: 10, endX: 12, activity: 1, height: 0 },
          { startX: 15, endX: 17, activity: 1, height: NaN },
          { startX: 20, endX: 22, activity: 1, height: Infinity },
        ]),
      ],
      traceLayout: makeLayout([makeProcessLayout(row, { yOffset: 4 })]),
      settings: SETTINGS,
    });

    expect(result!.data.attributes.getSize.value).toEqual(
      new Float32Array([2, 3, 2, -2, 2, 0, 2, 0.8, 2, 0.8]),
    );
    expect(result!.upData.attributes.getSize.value).toEqual(
      new Float32Array([2, 3, 2, -2, 2, 0, 2, -0.8, 2, -0.8]),
    );
    expect(result!.bounds).toEqual([
      [0, 4.1 - 2],
      [22, 4.1 + 3],
    ]);
    expect(result!.upBounds).toEqual(result!.bounds);
    expect(result!.canBatchDownward).toBe(false);
    expect(result!.canBatchUpward).toBe(false);
  });

  it('keeps legacy nonfinite activity and negative-density semantics without poisoning bounds', () => {
    const row = makeRow(0);
    const activities = [-2, 4, Infinity, NaN, -Infinity];
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [
        makePreparedRow(
          row,
          activities.map((activity, index) => ({
            startX: index * 2,
            endX: index * 2 + 1,
            activity,
          })),
        ),
      ],
      traceLayout: makeLayout([makeProcessLayout(row)]),
      settings: SETTINGS,
    });

    const negativeHeight = 0.1 + (-2 / 4) * (0.8 - 0.1);
    expect(result!.data.attributes.getSize.value).toEqual(
      new Float32Array([1, negativeHeight, 1, 0.8, 1, 0.8, 1, NaN, 1, -Infinity]),
    );
    expect(result!.upData.attributes.getSize.value).toEqual(
      new Float32Array([1, -negativeHeight, 1, -0.8, 1, -0.8, 1, NaN, 1, Infinity]),
    );
    expect(result!.data.length).toBe(5);
    expect(result!.processRowIndices).toEqual(new Uint32Array(5));
    expect(result!.bounds).toEqual([
      [0, 0.1 + Math.fround(negativeHeight)],
      [5, 0.1 + Math.fround(0.8)],
    ]);
    expect(result!.upBounds).toEqual([
      [0, 0.1 - Math.fround(0.8)],
      [5, 0.1 - Math.fround(negativeHeight)],
    ]);
  });

  it('uses the minimum density height when a process has no positive finite activity', () => {
    const row = makeRow(0);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [
        makePreparedRow(
          row,
          [-2, 0, Infinity, NaN, -Infinity].map((activity) => ({ startX: 0, endX: 1, activity })),
        ),
      ],
      traceLayout: makeLayout([makeProcessLayout(row)]),
      settings: SETTINGS,
    });

    expect(result!.data.attributes.getSize.value).toEqual(
      new Float32Array([1, 0.1, 1, 0.1, 1, 0.1, 1, 0.1, 1, 0.1]),
    );
    expect(result!.upData.attributes.getSize.value).toEqual(
      new Float32Array([1, -0.1, 1, -0.1, 1, -0.1, 1, -0.1, 1, -0.1]),
    );
  });

  it('unions complete signed rectangles instead of their origins', () => {
    const row = makeRow(0);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [makePreparedRow(row, [{ startX: 8, endX: -2, activity: 1, height: -3, yOffset: 2 }])],
      traceLayout: makeLayout([makeProcessLayout(row, { yOffset: 5 })]),
      settings: SETTINGS,
    });

    expect(result!.data.attributes.getSize.value).toEqual(new Float32Array([-10, -3]));
    expect(result!.bounds).toEqual([
      [-2, 7.1 - 3],
      [8, 7.1],
    ]);
    expect(result!.upBounds).toEqual(result!.bounds);
  });

  it('retains subpixel X precision beyond the Float32 integer range', () => {
    const row = makeRow(0);
    const startX = 2 ** 40 + 0.125;
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [makePreparedRow(row, [{ startX, endX: startX + 0.5, activity: 1, height: 0.25 }])],
      traceLayout: makeLayout([makeProcessLayout(row)]),
      settings: SETTINGS,
    });

    expect(result!.data.attributes.getPosition.value).toBeInstanceOf(Float64Array);
    expect(result!.data.attributes.getPosition.value[0]).toBe(startX);
    expect(result!.data.attributes.getPosition.value[0]).not.toBe(Math.fround(startX));
    expect(result!.data.attributes.getPosition.value[2]).toBe(0);
    expect(result!.data.attributes.getSize.value).toEqual(new Float32Array([0.5, 0.25]));
    expect(result!.bounds).toEqual([
      [startX, 0.1],
      [startX + 0.5, 0.35],
    ]);
  });

  it('includes the emitted Float32 width when rounding expands a rectangle', () => {
    const row = makeRow(0);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [makePreparedRow(row, [{ startX: 1, endX: 1.1, activity: 1, height: 1 }])],
      traceLayout: makeLayout([makeProcessLayout(row)]),
      settings: SETTINGS,
    });

    expect(result!.bounds![1][0]).toBe(1 + Math.fround(1.1 - 1));
    expect(result!.bounds![1][0]).toBeGreaterThan(1.1);
    expect(result!.upBounds).toEqual(result!.bounds);
  });

  it('keeps explicit-height slots whose dimensions overflow the Float32 buffer', () => {
    const row = makeRow(0);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [makePreparedRow(row, [{ startX: 0, endX: 1, activity: 1, height: Number.MAX_VALUE }])],
      traceLayout: makeLayout([makeProcessLayout(row)]),
      settings: SETTINGS,
    });

    expect(result!.data.length).toBe(1);
    expect(result!.data.attributes.getSize.value).toEqual(new Float32Array([1, Infinity]));
    expect(result!.upData.attributes.getSize.value).toEqual(new Float32Array([1, Infinity]));
    expect(result!.processRowIndices).toEqual(new Uint32Array([0]));
    expect(result!.bounds).toBeNull();
    expect(result!.upBounds).toBeNull();
    expect(result!.canBatchDownward).toBe(false);
    expect(result!.canBatchUpward).toBe(false);
  });

  it('retains invalid-coordinate slots but returns null bounds when none can render', () => {
    const row = makeRow(0);
    const result = buildTraceDeckBinaryCollapsedActivityData({
      rows: [
        makePreparedRow(row, [
          { startX: NaN, endX: 1, activity: 1 },
          { startX: 2, endX: 3, activity: 1, yOffset: NaN },
        ]),
      ],
      traceLayout: makeLayout([makeProcessLayout(row)]),
      settings: { layoutDensity: 'compact' },
    });

    expect(result!.data.length).toBe(2);
    expect(result!.processRowIndices).toEqual(new Uint32Array([0, 0]));
    expect(result!.bounds).toBeNull();
    expect(result!.upBounds).toBeNull();
    expect(result!.canBatchDownward).toBe(false);
    expect(result!.canBatchUpward).toBe(false);
  });
});

/** Creates lightweight process-picking metadata without any trace rows. */
function makeRow(processIndex: number, overrides: Partial<TraceLayoutRow> = {}): TraceLayoutRow {
  return {
    processId: `process-${processIndex}`,
    processRef: encodeProcessRef(processIndex),
    threadRefs: [],
    rankIndex: processIndex,
    name: `Process ${processIndex}`,
    rankNum: processIndex,
    threads: [],
    isCollapsed: true,
    ...overrides,
  };
}

/** Creates the prepared row surface consumed by the collapsed activity builder. */
function makePreparedRow(
  row: TraceLayoutRow,
  collapsedActivityIntervals: readonly TraceProcessActivityInterval[],
): TracePreparedProcessRow {
  return { row, collapsedActivityIntervals, overflowLabels: [] };
}

/** Creates canonical process geometry with a deliberately distinct summary-band anchor. */
function makeProcessLayout(
  row: TraceLayoutRow,
  overrides: Partial<ProcessLayout> = {},
): ProcessLayout {
  return {
    processRef: row.processRef,
    yOffset: 0,
    yHeight: 4,
    labelY: 1,
    collapsedActivityY: 999,
    isCollapsed: true,
    backgroundPolygonInfinite: new Float32Array(0),
    contentStartY: 1,
    threadLayouts: [],
    ...overrides,
  };
}

/** Supplies layout owners while rejecting accidental access to the source graph. */
function makeLayout(
  processLayouts: readonly ProcessLayout[],
  processLayoutMapByRef: ReadonlyMap<ProcessRef, ProcessLayout> = new Map(
    processLayouts.map((layout) => [layout.processRef, layout]),
  ),
): TraceLayout {
  return {
    get traceGraph(): TraceGraph {
      throw new Error('Collapsed activity preparation must not access the source graph.');
    },
    processLayouts,
    processLayoutMapByRef,
    renderRows: [],
    threadLayoutMapByRef: new Map(),
    currentBounds: [
      [0, 0],
      [10, 10],
    ],
  };
}

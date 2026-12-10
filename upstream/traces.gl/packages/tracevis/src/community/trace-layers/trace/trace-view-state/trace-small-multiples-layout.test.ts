import { describe, expect, it } from 'vitest';

import {
  buildTraceSmallMultiplesLayout,
  MAX_TRACE_SMALL_MULTIPLES,
} from './trace-small-multiples-layout';

describe('buildTraceSmallMultiplesLayout', () => {
  it('prepares deterministic responsive cells in input order', () => {
    expect(
      buildTraceSmallMultiplesLayout({
        traceIds: ['a', 'b', 'c', 'd', 'e'],
        availableWidthPx: 1_100,
        minCellWidthPx: 360,
        maxColumns: 3,
      }),
    ).toEqual({
      version: 1,
      columns: 3,
      rows: 2,
      cells: [
        { traceId: 'a', index: 0, row: 0, column: 0 },
        { traceId: 'b', index: 1, row: 0, column: 1 },
        { traceId: 'c', index: 2, row: 0, column: 2 },
        { traceId: 'd', index: 3, row: 1, column: 0 },
        { traceId: 'e', index: 4, row: 1, column: 1 },
      ],
    });
    expect(
      buildTraceSmallMultiplesLayout({
        traceIds: ['a', 'b', 'c'],
        availableWidthPx: 400,
      }),
    ).toMatchObject({ columns: 1, rows: 3 });
    expect(buildTraceSmallMultiplesLayout({ traceIds: [], availableWidthPx: 0 })).toEqual({
      version: 1,
      columns: 0,
      rows: 0,
      cells: [],
    });
  });

  it('rejects duplicate, oversized, and invalid layout inputs', () => {
    expect(() =>
      buildTraceSmallMultiplesLayout({ traceIds: ['a', 'a'], availableWidthPx: 800 }),
    ).toThrow('Duplicate');
    expect(() =>
      buildTraceSmallMultiplesLayout({
        traceIds: Array.from({ length: MAX_TRACE_SMALL_MULTIPLES + 1 }, (_, index) =>
          String(index),
        ),
        availableWidthPx: 800,
      }),
    ).toThrow(`at most ${MAX_TRACE_SMALL_MULTIPLES}`);
    expect(() =>
      buildTraceSmallMultiplesLayout({ traceIds: ['a'], availableWidthPx: Number.NaN }),
    ).toThrow('availableWidthPx');
    expect(() =>
      buildTraceSmallMultiplesLayout({ traceIds: [' a'], availableWidthPx: 800 }),
    ).toThrow('whitespace');
    expect(() =>
      buildTraceSmallMultiplesLayout({
        traceIds: ['a'],
        availableWidthPx: 800,
        minCellWidthPx: 0,
      }),
    ).toThrow('minCellWidthPx');
  });
});

import { describe, expect, it } from 'vitest';

import {
  getOmniBoxSpanPreviewTarget,
  insertOmniBoxSpanSearchRecordByDuration,
  OMNIBOX_SPAN_SEARCH_RESULT_DESCRIPTION_STYLE,
} from './deck-trace-graph-omnibox';

describe('DeckTraceGraph OmniBox result ordering', () => {
  it('keeps search-result descriptions readable and theme-aware', () => {
    expect(OMNIBOX_SPAN_SEARCH_RESULT_DESCRIPTION_STYLE).toMatchObject({
      color: 'var(--menu-text, currentColor)',
      opacity: 0.85,
    });
  });

  it('centers oversized span previews without fitting or changing viewport zoom', () => {
    expect(getOmniBoxSpanPreviewTarget(new Float32Array([-100_000, 12, 100_000, 28]))).toEqual([
      0, 20,
    ]);
  });

  it.each([Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY])(
    'rejects non-finite span preview geometry (%s)',
    (invalidCoordinate) => {
      expect(
        getOmniBoxSpanPreviewTarget(new Float32Array([0, 2, invalidCoordinate, 8])),
      ).toBeNull();
    },
  );

  it('bounds duration-ranked records while preserving stable ties', () => {
    const records = [
      { id: 'short', primaryTiming: { durationMs: 5 } },
      { id: 'long-first', primaryTiming: { durationMs: 125 } },
      { id: 'invalid', primaryTiming: { durationMs: Number.NaN } },
      { id: 'long-second', primaryTiming: { durationMs: 125 } },
      { id: 'medium', primaryTiming: { durationMs: 40 } },
    ];
    const rankedRecords: typeof records = [];

    for (const record of records) {
      insertOmniBoxSpanSearchRecordByDuration(rankedRecords, record, 4);
    }

    expect(rankedRecords.map((record) => record.id)).toEqual([
      'long-first',
      'long-second',
      'medium',
      'short',
    ]);
  });
});

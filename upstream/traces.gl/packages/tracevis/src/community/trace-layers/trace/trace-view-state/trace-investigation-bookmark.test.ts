import { describe, expect, it } from 'vitest';

import {
  MAX_TRACE_INVESTIGATION_BOOKMARK_LENGTH,
  parseTraceInvestigationBookmark,
  serializeTraceInvestigationBookmark,
} from './trace-investigation-bookmark';

import type { TraceInvestigationBookmarkV1 } from './trace-investigation-bookmark';

describe('trace investigation bookmark', () => {
  it('round trips every version-one investigation field', () => {
    const bookmark = createBookmark({
      selectedSpans: [
        { spanId: 'render', processRank: 7 },
        { spanId: 'submit', processRank: null },
      ],
      focusedSpanIndex: 1,
      visibleTimeWindow: { startTimeMs: 10.5, endTimeMs: 20.75 },
      trackOrder: ['renderer', 'browser'],
      hiddenTrackIds: ['browser'],
      searchFilters: [
        {
          query: '/render/i',
          searchScope: 'name',
          mode: 'include',
          enabled: true,
        },
        {
          query: 'idle',
          searchScope: 'all-fields',
          mode: 'exclude',
          enabled: false,
        },
      ],
      isolatedSearchFilterIndex: 0,
      settings: {
        theme: 'dark',
        inspectorPresentation: 'sidebar',
        minDurationMs: 0.25,
      },
    });

    const serialized = serializeTraceInvestigationBookmark(bookmark);

    expect(serialized).not.toBeNull();
    expect(parseTraceInvestigationBookmark(serialized!)).toEqual(bookmark);
  });

  it('rejects malformed JSON, unknown versions, and unknown fields', () => {
    expect(parseTraceInvestigationBookmark('{')).toBeNull();
    expect(
      parseTraceInvestigationBookmark(JSON.stringify({ ...createBookmark(), version: 2 })),
    ).toBeNull();
    expect(
      parseTraceInvestigationBookmark(JSON.stringify({ ...createBookmark(), rawTrace: [] })),
    ).toBeNull();
  });

  it('rejects invalid focus, time, settings, and nested query fields', () => {
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({ selectedSpans: [], focusedSpanIndex: 0 }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({ visibleTimeWindow: { startTimeMs: 5, endTimeMs: 5 } }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({
          settings: { theme: 'dark', inspectorPresentation: 'sidebar', minDurationMs: Infinity },
        }),
      ),
    ).toBeNull();
    expect(
      parseTraceInvestigationBookmark(
        JSON.stringify({
          ...createBookmark(),
          searchFilters: [
            {
              query: 'render',
              searchScope: 'name',
              mode: 'include',
              enabled: true,
              resultRows: [],
            },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({
          searchFilters: [
            {
              query: 'render,submit',
              searchScope: 'name',
              mode: 'include',
              enabled: true,
            },
          ],
        }),
      ),
    ).toBeNull();
  });

  it('enforces selection, filter, track, string, and total payload bounds', () => {
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({
          selectedSpans: Array.from({ length: 17 }, (_, index) => ({
            spanId: `span-${index}`,
            processRank: null,
          })),
        }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({
          searchFilters: Array.from({ length: 33 }, (_, index) => ({
            query: `query-${index}`,
            searchScope: 'name' as const,
            mode: 'include' as const,
            enabled: true,
          })),
        }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({ trackOrder: Array.from({ length: 257 }, (_, index) => `p-${index}`) }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({ hiddenTrackIds: ['renderer', 'renderer'] }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({
          selectedSpans: [
            { spanId: 'render', processRank: 7 },
            { spanId: 'render', processRank: 7 },
          ],
        }),
      ),
    ).toBeNull();
    const duplicateFilter = {
      query: 'render',
      searchScope: 'name' as const,
      mode: 'include' as const,
      enabled: true,
    };
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({ searchFilters: [duplicateFilter, duplicateFilter] }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBookmark(
        createBookmark({ selectedSpans: [{ spanId: 's'.repeat(4097), processRank: null }] }),
      ),
    ).toBeNull();
    expect(
      parseTraceInvestigationBookmark('x'.repeat(MAX_TRACE_INVESTIGATION_BOOKMARK_LENGTH + 1)),
    ).toBeNull();
  });
});

/** Creates a valid bookmark fixture with optional field replacements. */
function createBookmark(
  replacements: Partial<TraceInvestigationBookmarkV1> = {},
): TraceInvestigationBookmarkV1 {
  return {
    version: 1,
    selectedSpans: [],
    focusedSpanIndex: null,
    visibleTimeWindow: null,
    trackOrder: [],
    hiddenTrackIds: [],
    searchFilters: [],
    isolatedSearchFilterIndex: null,
    settings: {
      theme: null,
      inspectorPresentation: null,
      minDurationMs: null,
    },
    ...replacements,
  };
}

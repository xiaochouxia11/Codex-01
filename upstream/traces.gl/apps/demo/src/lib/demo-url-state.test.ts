import { describe, expect, it } from 'vitest';

import {
  buildTracevisDemoBookmarkUrlSearch,
  buildTracevisDemoUiUrlSearch,
  buildTracevisDemoUrlSearch,
  parseTracevisDemoUrlState,
  resolveTracevisDemoUrlSpanRef,
} from './demo-url-state';

import type { ProcessRef, SpanRef, TraceGraph, TraceSpanId } from 'traces.gl/trace-layers/trace';

describe('demo URL state', () => {
  it('parses up to eight unique traces and a process-scoped span selection', () => {
    expect(
      parseTracevisDemoUrlState(
        '?build=local&trace=trace-a&trace=trace-a&trace=trace-b&trace=trace-c&trace=trace-d&trace=trace-e&trace=trace-f&trace=trace-g&trace=trace-h&trace=trace-i&span=span%3A1&process=7&focus=1&inspector=sidebar&theme=dark&minDurationMs=0.25',
      ),
    ).toEqual({
      traceIds: [
        'trace-a',
        'trace-b',
        'trace-c',
        'trace-d',
        'trace-e',
        'trace-f',
        'trace-g',
        'trace-h',
      ],
      spanId: 'span:1',
      processRank: 7,
      focused: true,
      inspectorPresentation: 'sidebar',
      theme: 'dark',
      minDurationMs: 0.25,
      trackOrder: [],
      hiddenTrackIds: [],
      bookmark: null,
    });
  });

  it('rejects malformed and unbounded selection values', () => {
    expect(
      parseTracevisDemoUrlState(
        `?trace=${'t'.repeat(257)}&span=&process=1.5&focus=1&inspector=popup&theme=sepia&minDurationMs=${'1'.repeat(33)}`,
      ),
    ).toEqual({
      traceIds: [],
      spanId: null,
      processRank: null,
      focused: false,
      inspectorPresentation: null,
      theme: null,
      minDurationMs: null,
      trackOrder: [],
      hiddenTrackIds: [],
      bookmark: null,
    });
  });

  it('preserves unrelated parameters while replacing recognized viewer state', () => {
    expect(
      buildTracevisDemoUrlSearch(
        '?build=local&trace=old&span=old-span&process=3&focus=1&theme=light',
        {
          traceIds: ['trace-a', 'trace-b'],
          spanId: 'span:1',
          processRank: 7,
          focused: true,
          inspectorPresentation: 'sidebar',
          theme: 'dark',
          minDurationMs: 0.25,
          trackOrder: ['renderer', 'browser', 'gpu'],
          hiddenTrackIds: ['browser'],
        },
      ),
    ).toBe(
      '?build=local&trace=trace-a&trace=trace-b&span=span%3A1&process=7&focus=1&inspector=sidebar&theme=dark&minDurationMs=0.25&trackOrder=renderer&trackOrder=browser&trackOrder=gpu&hiddenTrack=browser',
    );
  });

  it('removes recognized selection parameters when viewer state is empty', () => {
    expect(
      buildTracevisDemoUrlSearch(
        '?build=local&trace=old&span=old-span&process=3&focus=1&inspector=sidebar&theme=dark&minDurationMs=3',
        {
          traceIds: [],
          spanId: null,
          processRank: null,
          focused: false,
          inspectorPresentation: null,
          theme: null,
          minDurationMs: null,
          trackOrder: [],
          hiddenTrackIds: [],
        },
      ),
    ).toBe('?build=local');
  });

  it.each(['compact', 'encoded-json', 'encoded-base64'])(
    'removes all trace parameters, including %s bookmarks, while preserving UI preferences',
    (format) => {
      const previousBookmark = JSON.stringify({ selectedSpans: [{ spanId: 'previous-span' }] });
      const previousState =
        format === 'compact'
          ? 'bookmark=1'
          : `view=${
              format === 'encoded-json'
                ? encodeURIComponent(previousBookmark)
                : btoa(previousBookmark)
            }`;
      const search = buildTracevisDemoUiUrlSearch(
        `?app=trace-explorer&build=local&${previousState}&trace=previous-trace&span=0:previous-span&span=1:another-span&process=0&focus=0&start=1&end=2&trackOrder=previous-process&hiddenTrack=another-process&filter=include:name:1:previous-query&isolate=0&theme=light&inspector=overlay&minDurationMs=1`,
        { theme: 'dark', inspectorPresentation: 'sidebar', minDurationMs: 0.25 },
      );

      expect(search).toBe(
        '?app=trace-explorer&build=local&inspector=sidebar&theme=dark&minDurationMs=0.25',
      );
      expect(parseTracevisDemoUrlState(search)).toMatchObject({
        traceIds: [],
        spanId: null,
        processRank: null,
        focused: false,
        trackOrder: [],
        hiddenTrackIds: [],
        bookmark: null,
      });
    },
  );

  it('parses bounded, unique track arrangements and drops invalid values', () => {
    const oversizedTrackId = 't'.repeat(257);
    const state = parseTracevisDemoUrlState(
      `?trackOrder=renderer&trackOrder=renderer&trackOrder=${oversizedTrackId}&trackOrder=gpu&hiddenTrack=&hiddenTrack=browser&hiddenTrack=browser`,
    );

    expect(state.trackOrder).toEqual(['renderer', 'gpu']);
    expect(state.hiddenTrackIds).toEqual(['browser']);
  });

  it('uses the process rank to restore an otherwise ambiguous span id', () => {
    const firstProcessRef = 1 as ProcessRef;
    const secondProcessRef = 2 as ProcessRef;
    const expectedSpanRef = 22 as SpanRef;
    const traceGraph = {
      getProcessRefs: () => [firstProcessRef, secondProcessRef],
      getProcessSourceByRef: (processRef: ProcessRef) => ({
        processRef,
        name: String(processRef),
        rankNum: processRef === firstProcessRef ? 3 : 7,
      }),
      getProcessScopedSpanRef: (processRef: ProcessRef) =>
        processRef === secondProcessRef ? expectedSpanRef : null,
      getSpanRefById: () => null,
    } as unknown as TraceGraph;

    expect(resolveTracevisDemoUrlSpanRef(traceGraph, 'shared-span' as TraceSpanId, 7)).toBe(
      expectedSpanRef,
    );
  });

  it('restores a readable compact bookmark while keeping trace acquisition demo-owned', () => {
    const bookmark = {
      version: 1 as const,
      selectedSpans: [{ spanId: 'render', processRank: 7 }],
      focusedSpanIndex: 0,
      visibleTimeWindow: { startTimeMs: 10, endTimeMs: 20 },
      trackOrder: ['renderer', 'gpu'],
      hiddenTrackIds: ['gpu'],
      searchFilters: [
        {
          query: 'render',
          searchScope: 'name' as const,
          mode: 'include' as const,
          enabled: true,
        },
      ],
      isolatedSearchFilterIndex: 0,
      settings: {
        theme: 'dark' as const,
        inspectorPresentation: 'sidebar' as const,
        minDurationMs: 0.5,
      },
    };
    const search = buildTracevisDemoBookmarkUrlSearch('?build=local', ['trace-a'], bookmark);

    expect(search).not.toBeNull();
    expect(parseTracevisDemoUrlState(search!)).toMatchObject({
      traceIds: ['trace-a'],
      spanId: 'render',
      processRank: 7,
      focused: true,
      inspectorPresentation: 'sidebar',
      theme: 'dark',
      minDurationMs: 0.5,
      trackOrder: ['renderer', 'gpu'],
      hiddenTrackIds: ['gpu'],
      bookmark,
    });
    expect(search).toContain('build=local');
    expect(search).toContain('bookmark=1');
    expect(search).toContain('span=7:render');
    expect(search).toContain('focus=0');
    expect(search).toContain('start=10');
    expect(search).toContain('end=20');
    expect(search).toContain('trackOrder=renderer');
    expect(search).toContain('filter=include:name:1:render');
    expect(search).toContain('isolate=0');
    expect(search).not.toContain('view=');
    expect(search).not.toContain('%');
    expect(search).not.toContain('{');
  });

  it('keeps legacy percent-encoded JSON bookmark links readable', () => {
    const bookmark = {
      version: 1 as const,
      selectedSpans: [],
      focusedSpanIndex: null,
      visibleTimeWindow: null,
      trackOrder: [],
      hiddenTrackIds: [],
      searchFilters: [],
      isolatedSearchFilterIndex: null,
      settings: { theme: 'dark' as const, inspectorPresentation: null, minDurationMs: null },
    };
    const legacySearch = `?trace=trace-a&view=${encodeURIComponent(JSON.stringify(bookmark))}`;

    expect(parseTracevisDemoUrlState(legacySearch).bookmark).toEqual(bookmark);
  });

  it('keeps legacy base64url bookmark links readable without emitting new ones', () => {
    const bookmark = {
      version: 1 as const,
      selectedSpans: [{ spanId: 'render', processRank: null }],
      focusedSpanIndex: null,
      visibleTimeWindow: null,
      trackOrder: [],
      hiddenTrackIds: [],
      searchFilters: [],
      isolatedSearchFilterIndex: null,
      settings: { theme: null, inspectorPresentation: null, minDurationMs: null },
    };
    const serializedBookmark = JSON.stringify(bookmark);
    const bytes = new TextEncoder().encode(serializedBookmark);
    const binary = String.fromCharCode(...bytes);
    const encodedBookmark = btoa(binary)
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/u, '');

    expect(parseTracevisDemoUrlState(`?trace=trace-a&view=${encodedBookmark}`).bookmark).toEqual(
      bookmark,
    );
  });

  it('rejects malformed compact bookmark tuples instead of partially restoring them', () => {
    expect(
      parseTracevisDemoUrlState(
        '?trace=trace-a&bookmark=1&span=not-scoped&start=10&filter=include:name:2:render',
      ),
    ).toMatchObject({
      traceIds: ['trace-a'],
      spanId: null,
      focused: false,
      trackOrder: [],
      hiddenTrackIds: [],
      bookmark: null,
    });
  });
});

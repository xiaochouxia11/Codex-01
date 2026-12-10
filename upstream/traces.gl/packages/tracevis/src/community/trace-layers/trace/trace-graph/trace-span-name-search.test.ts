import { describe, expect, it } from 'vitest';

import {
  createTraceSpanExactNameSearchPredicate,
  createTraceSpanNameSearchPredicate,
  createTraceSpanOmniBoxSearchPredicate,
  getTraceSpanExactExternalIdQuery,
  getTraceSpanExactNameQuery,
  searchTraceSpanCandidates,
} from './trace-span-name-search';

import type { TraceGraph } from './trace-graph';
import type { TraceGraphSpanSearchOptions, TraceGraphSpanSearchRecord } from './trace-graph-types';
import type { SpanRef } from './trace-types';

describe('trace span search predicates', () => {
  it('carries a trimmed case-sensitive external id only for Omnibox search', () => {
    const omniBoxPredicate = createTraceSpanOmniBoxSearchPredicate('  External:Case  ');
    const spanNamePredicate = createTraceSpanNameSearchPredicate('External:Case');

    expect(omniBoxPredicate).not.toBeNull();
    expect(getTraceSpanExactExternalIdQuery(omniBoxPredicate!)).toBe('External:Case');
    expect(getTraceSpanExactExternalIdQuery(spanNamePredicate!)).toBeNull();
  });

  it('preserves existing substring and regexp text matching for Omnibox search', () => {
    const plainPredicate = createTraceSpanOmniBoxSearchPredicate('Grad_Sync');
    const regexPredicate = createTraceSpanOmniBoxSearchPredicate('/invoke$/');

    expect(plainPredicate?.('prefix grad_sync suffix')).toBe(true);
    expect(regexPredicate?.('worker invoke')).toBe(true);
    expect(regexPredicate?.('invoke worker')).toBe(false);
  });

  it('carries a case-sensitive exact name for same-name navigation scans', () => {
    const predicate = createTraceSpanExactNameSearchPredicate('Mixed Case Span');

    expect(predicate('mixed case span')).toBe(true);
    expect(predicate('prefix mixed case span')).toBe(false);
    expect(getTraceSpanExactNameQuery(predicate)).toBe('Mixed Case Span');
    expect(getTraceSpanExactNameQuery(createTraceSpanNameSearchPredicate('Mixed Case Span')!)).toBe(
      null,
    );
  });

  it('returns shared duration-ranked records and every matching span ref', () => {
    const sourceRecords = [
      createSearchRecord(0, 'prefix worker suffix', 2),
      createSearchRecord(1, 'WORKER root', 8),
      createSearchRecord(2, 'worker tiny', 1),
    ];
    const traceGraph = {
      searchSpans: (
        predicate: (searchText: string) => boolean,
        visitRecord: (record: TraceGraphSpanSearchRecord) => boolean | void,
        limit: number,
        matchingSpanRefs?: Set<SpanRef>,
      ) => {
        let visitedCount = 0;
        for (const record of sourceRecords) {
          if (!predicate(record.searchText)) {
            continue;
          }
          matchingSpanRefs?.add(record.spanRef);
          if (visitedCount < limit) {
            visitedCount += 1;
            visitRecord(record);
          }
        }
        return visitedCount;
      },
    } as unknown as TraceGraph;

    const candidates = searchTraceSpanCandidates(traceGraph, 'WoRkEr', 2);

    expect(candidates.records.map((record) => record.spanRef)).toEqual([1, 0]);
    expect([...candidates.matchingSpanRefs]).toEqual([0, 1, 2]);
    expect(candidates.matchCount).toBe(3);
    expect(candidates.isCapped).toBe(true);
  });

  it('counts a large result set without retaining refs when collection is disabled', () => {
    const recordCount = 100_000;
    const traceGraph = {
      searchSpans: (
        predicate: (searchText: string) => boolean,
        visitRecord: (record: TraceGraphSpanSearchRecord) => boolean | void,
        limit: number,
        matchingSpanRefs?: Set<SpanRef>,
      ) => {
        let visitedCount = 0;
        for (let index = 0; index < recordCount; index += 1) {
          const record = createSearchRecord(index, `worker ${index}`, index);
          if (predicate(record.searchText)) {
            matchingSpanRefs?.add(record.spanRef);
            if (visitedCount < limit) {
              visitedCount += 1;
              visitRecord(record);
            }
          }
        }
        return visitedCount;
      },
    } as unknown as TraceGraph;

    const candidates = searchTraceSpanCandidates(traceGraph, 'worker', 100, {
      collectMatchingSpanRefs: false,
    });

    expect(candidates.records).toHaveLength(100);
    expect(candidates.matchingSpanRefs.size).toBe(0);
    expect(candidates.matchCount).toBe(recordCount);
    expect(candidates.isCapped).toBe(true);
  });

  it('requests name-only candidates by default while retaining explicit all-fields search', () => {
    const searchOptions: Array<TraceGraphSpanSearchOptions | undefined> = [];
    const traceGraph = {
      searchSpans: (
        _predicate: (searchText: string) => boolean,
        _visitRecord: (record: TraceGraphSpanSearchRecord) => boolean | void,
        _limit: number,
        _matchingSpanRefs?: Set<SpanRef>,
        options?: TraceGraphSpanSearchOptions,
      ) => {
        searchOptions.push(options);
        return 0;
      },
    } as unknown as TraceGraph;

    searchTraceSpanCandidates(traceGraph, 'target');
    searchTraceSpanCandidates(traceGraph, 'target', undefined, { searchScope: 'all-fields' });

    expect(searchOptions).toEqual([{ searchScope: 'name' }, { searchScope: 'all-fields' }]);
  });
});

/** Builds one minimal filter-aware loaded-span search record. */
function createSearchRecord(
  spanRef: number,
  blockName: string,
  durationMs: number,
): TraceGraphSpanSearchRecord {
  return {
    spanRef: spanRef as SpanRef,
    spanId: String(spanRef) as TraceGraphSpanSearchRecord['spanId'],
    blockName,
    processName: 'process',
    threadName: 'thread',
    primaryTiming: {
      startTimeMs: 0,
      endTimeMs: durationMs,
      durationMs,
      durationMsAsString: `${durationMs}ms`,
      status: 'finished',
    },
    keywordsText: '',
    searchText: blockName.toLowerCase(),
    filterMask: 0,
    filterReason: { filterMask: 0, isFiltered: false, state: 'visible' },
  };
}

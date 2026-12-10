import { describe, expect, it } from 'vitest';

import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { TraceGraph } from '../trace-graph/trace-graph';
import { buildTraceViewSnapshot } from '../trace-view-snapshot';
import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
} from '../test-stubs/synthetic-arrow-trace';
import {
  addTraceSearchFilters,
  applyTraceSearchFilterState,
  clearTraceSearchFilters,
  createTraceSearchFilterState,
  getTraceSearchFilterSnapshotReplacement,
  MAX_TRACE_SEARCH_FILTER_COUNT,
  removeTraceSearchFilter,
  showOnlyTraceSearchFilter,
  updateTraceSearchFilter,
} from './trace-search-filter-state';

describe('trace search filter state', () => {
  it('normalizes, bounds, updates, isolates, and removes reusable definitions', () => {
    let state = createTraceSearchFilterState();
    state = addTraceSearchFilters(state, {
      query: ' worker ; /collective.*/i\nworker ',
      searchScope: 'name',
      mode: 'include',
    });

    expect(state.filters.map(({ query, mode }) => ({ query, mode }))).toEqual([
      { query: 'worker', mode: 'include' },
      { query: '/collective.*/i', mode: 'include' },
    ]);

    const worker = state.filters[0]!;
    state = addTraceSearchFilters(state, {
      query: 'worker',
      searchScope: 'name',
      mode: 'exclude',
    });
    expect(state.filters[0]).toMatchObject({ id: worker.id, enabled: true, mode: 'exclude' });

    state = updateTraceSearchFilter(state, worker.id, { enabled: false });
    expect(getTraceSearchFilterSnapshotReplacement(state)).toMatchObject({
      spanSearchInclusionActive: true,
      scopedSpanSearchFilters: [{ query: '/collective.*/i', searchScope: 'name' }],
      excludedSpanSearchFilters: [],
    });

    state = showOnlyTraceSearchFilter(state, worker.id);
    expect(getTraceSearchFilterSnapshotReplacement(state)).toEqual({
      spanSearchInclusionActive: true,
      scopedSpanSearchFilters: [{ query: 'worker', searchScope: 'name' }],
      excludedSpanSearchFilters: [],
    });

    state = showOnlyTraceSearchFilter(state, worker.id);
    state = removeTraceSearchFilter(state, worker.id);
    expect(state.filters).toHaveLength(1);
    expect(clearTraceSearchFilters(state)).toEqual({ filters: [], isolatedFilterId: null });
  });

  it('caps caller-provided query catalogs without allocating match records', () => {
    let state = createTraceSearchFilterState();
    for (let index = 0; index < MAX_TRACE_SEARCH_FILTER_COUNT + 10; index += 1) {
      state = addTraceSearchFilters(state, {
        query: `query-${index}`,
        searchScope: index % 2 === 0 ? 'name' : 'all-fields',
        mode: index % 3 === 0 ? 'exclude' : 'include',
      });
    }

    expect(state.filters).toHaveLength(MAX_TRACE_SEARCH_FILTER_COUNT);
    expect(JSON.stringify(state).length).toBeLessThan(8_000);
  });

  it('filters a 100k-row Arrow trace while preserving dataset ownership and bounded UI state', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'search-filter-state-large-trace',
      processCount: 4,
      rowCount: 100_000,
      textFilterMatchEvery: 1_000,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'search-filter-state-large-trace',
      ...fixture.materializationInputs,
    });
    const sourceGraph = new TraceGraph(
      { traceDataset, traceStore: fixture.traceStore },
      buildTraceViewSnapshot(traceDataset, {
        hiddenProcessIds: [traceDataset.processes[0]!.processId],
      }),
    );
    const state = addTraceSearchFilters(createTraceSearchFilterState(), {
      query: SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
      searchScope: 'name',
      mode: 'include',
    });

    const filteredGraph = applyTraceSearchFilterState(sourceGraph, state);

    expect(filteredGraph).not.toBe(sourceGraph);
    expect(filteredGraph.traceDataset).toBe(traceDataset);
    expect(filteredGraph.traceViewSnapshot.hiddenProcessIds).toEqual(
      sourceGraph.traceViewSnapshot.hiddenProcessIds,
    );
    expect(filteredGraph.traceViewSnapshot.filteredSpanCount).toBeGreaterThan(99_000);
    expect(state.filters).toHaveLength(1);
    expect('matchingSpanRefs' in state).toBe(false);
    expect(applyTraceSearchFilterState(filteredGraph, state)).toBe(filteredGraph);
  });
});

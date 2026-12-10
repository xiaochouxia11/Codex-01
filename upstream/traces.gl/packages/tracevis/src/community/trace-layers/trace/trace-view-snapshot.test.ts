import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import {
  buildArrowTraceSpanSidecarTableFromColumns,
  buildArrowTraceSpanTableFromColumns,
} from './ingestion/arrow-trace';
import { buildJSONTrace } from './ingestion/json-trace';
import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
} from './test-stubs/synthetic-arrow-trace';
import {
  buildTraceDatasetFromReadyTraceChunks,
  replaceTraceDatasetEvents,
} from './trace-chunk-graph-assembler';
import { TraceGraph } from './trace-graph/trace-graph';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createGraphWithBlocks,
  createProcess,
  createSameProcessDependency,
  createTraceDatasetFromJSONTraceForTest,
} from './trace-graph/trace-graph-test-fixtures';
import {
  TRACE_SPAN_FILTER_MASK_DURATION,
  TRACE_SPAN_FILTER_MASK_NONE,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_SEARCH,
  TRACE_SPAN_FILTER_MASK_SOURCE,
  TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
  TRACE_SPAN_FILTER_MASK_TOPOLOGY,
} from './trace-graph/trace-graph-types';
import {
  encodeProcessRef,
  encodeProcessThreadRef,
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
} from './trace-graph/trace-id-encoder';
import {
  buildTraceViewSnapshot,
  getTraceViewSpanFilterMask,
  rebindTraceViewSnapshotDataset,
  toggleTraceViewSnapshotTopologySpanGroup,
} from './trace-view-snapshot';
import { TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE } from './trace-visible-parent-dependency-projection';

import type { ArrowTraceSpanTable } from './ingestion/arrow-trace';
import type { TraceDataset } from './trace-dataset';
import type { SpanRef, TraceSpanId, TraceThreadId } from './trace-graph/trace-types';

describe('TraceViewSnapshot', () => {
  it('retains a dense unfiltered dataset without per-span view columns', () => {
    const dataset = buildSyntheticDataset({
      processCount: 2,
      rowCount: 8,
    });

    const snapshot = buildTraceViewSnapshot(dataset);

    expect(snapshot.dataset).toBe(dataset);
    expect(snapshot).toMatchObject({
      spanFilters: [],
      spanSearchScope: 'all-fields',
      spanSearchInclusionActive: false,
      spanStatuses: [],
      topologySpanGroups: [],
      parentDependencyProjection: null,
      filteredSpanCount: 0,
    });
    expect(snapshot).not.toHaveProperty('type');
    expect(snapshot).not.toHaveProperty('datasetRevision');
    expect(snapshot).not.toHaveProperty('activeSpanCount');
    expect(snapshot).not.toHaveProperty('visibleSpanCount');
    expect(snapshot.chunks).toHaveLength(2);
    snapshot.chunks.forEach((chunk) => {
      expect(chunk.rowCount).toBe(4);
      expect(chunk.filteredSpanCount).toBe(0);
      expect(chunk.filterMaskByRow).toBeNull();
      expect(chunk).not.toHaveProperty('activeSpanCount');
      expect(chunk).not.toHaveProperty('visibleSpanCount');
      expect(chunk).not.toHaveProperty('visibleRowIndexes');
    });
  });

  it('retains only selected primary timing statuses', () => {
    const finishedSpan = createBlockForProcess({
      spanId: 'finished',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const unfinishedSpan = createBlockForProcess({
      spanId: 'unfinished',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 10,
      endTimeMs: 20,
    });
    unfinishedSpan.timings.test!.status = 'not-finished';
    const notStartedSpan = createBlockForProcess({
      spanId: 'not-started',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 20,
      endTimeMs: 20,
    });
    notStartedSpan.timings.test!.status = 'not-started';
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([finishedSpan, unfinishedSpan, notStartedSpan], []),
    );

    const snapshot = buildTraceViewSnapshot(dataset, { spanStatuses: ['not-finished'] });

    expect(snapshot.spanStatuses).toEqual(['not-finished']);
    expect(snapshot.filteredSpanCount).toBe(2);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
    ]);
  });

  it('hides one process by stable owner ref without unloading canonical Arrow spans', () => {
    const dataset = buildSyntheticDataset({ processCount: 2, rowCount: 8 });
    const hiddenProcessId = dataset.processes[0]!.processId;
    const visibleProcessId = dataset.processes[1]!.processId;

    const snapshot = buildTraceViewSnapshot(dataset, {
      hiddenProcessIds: [hiddenProcessId, hiddenProcessId, ''],
    });
    const graph = new TraceGraph({ traceDataset: dataset }, snapshot);
    const hiddenProcessRef = dataset.ownerRefSnapshot.processRefs[0]!;
    const visibleProcessRef = dataset.ownerRefSnapshot.processRefs[1]!;
    const hiddenSpanRef = getDatasetProcessSpanRefByProcessId(dataset, hiddenProcessId, 0);
    const visibleSpanRef = getDatasetProcessSpanRefByProcessId(dataset, visibleProcessId, 0);
    const visibleProcessSpanRefs = Array.from(
      graph.iterateVisibleSpanRefsByProcess(visibleProcessRef),
    );

    expect(snapshot.hiddenProcessIds).toEqual([hiddenProcessId]);
    expect(snapshot.filteredSpanCount).toBe(4);
    expect(snapshot.filteredSpanCountsByFilter.stringColumnSpanFilterCount).toBe(4);
    expect(snapshot.chunks[0]?.filteredSpanCount).toBe(4);
    expect(snapshot.chunks[1]?.filteredSpanCount).toBe(0);
    expect(snapshot.dataset.chunks).toBe(dataset.chunks);
    expect(snapshot.dataset.processSpanTableMap).toBe(dataset.processSpanTableMap);
    expect(graph.processes.map((process) => process.processId)).toEqual([
      hiddenProcessId,
      visibleProcessId,
    ]);
    expect(graph.hasActiveSpanFilter()).toBe(true);
    expect(getTraceViewSpanFilterMask(snapshot, hiddenSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
    );
    expect(getTraceViewSpanFilterMask(snapshot, visibleSpanRef)).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(graph.spanIsFiltered(hiddenSpanRef)).toBe(true);
    expect(graph.spanIsFiltered(visibleSpanRef)).toBe(false);
    expect(graph.spanFilterReason(hiddenSpanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      isFiltered: true,
      state: 'filtered',
    });
    expect(graph.spanFilterReason(visibleSpanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: false,
      state: 'visible',
    });
    expect(graph.getVisibleProcessRefs()).toEqual([visibleProcessRef]);
    expect(Array.from(graph.iterateVisibleSpanRefsByProcess(hiddenProcessRef))).toEqual([]);
    expect(visibleProcessSpanRefs).toHaveLength(4);
    expect(visibleProcessSpanRefs).toContain(visibleSpanRef);
  });

  it('treats configured unmatched hidden process identities as active span filters', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });
    const snapshot = buildTraceViewSnapshot(dataset, {
      hiddenProcessIds: ['missing-process'],
    });
    const graph = new TraceGraph({ traceDataset: dataset }, snapshot);
    const processRef = dataset.ownerRefSnapshot.processRefs[0]!;
    const spanRef = getDatasetProcessSpanRefAtRow(dataset, 0);

    expect(snapshot.hiddenProcessIds).toEqual(['missing-process']);
    expect(snapshot.filteredSpanCount).toBe(0);
    expect(graph.hasActiveSpanFilter()).toBe(true);
    expect(getTraceViewSpanFilterMask(snapshot, spanRef)).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(graph.spanIsFiltered(spanRef)).toBe(false);
    expect(graph.spanFilterReason(spanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: false,
      state: 'visible',
    });
    expect(graph.getVisibleProcessRefs()).toEqual([processRef]);
    expect(Array.from(graph.iterateVisibleSpanRefsByProcess(processRef))).toHaveLength(4);
  });

  it('retains hidden process identities when rebuilding a visibility snapshot', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'trace-view-hidden-process-rebind',
      processCount: 2,
      rowCount: 8,
    });
    const dataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'trace-view-hidden-process-rebind',
      ...fixture.materializationInputs,
    });
    const hiddenProcessId = dataset.processes[0]!.processId;
    const snapshot = buildTraceViewSnapshot(dataset, { hiddenProcessIds: [hiddenProcessId] });
    const updatedDataset = {
      ...dataset,
      revision: dataset.revision + 1,
      processes: dataset.processes.map((process, index) => ({
        ...process,
        processOrder: dataset.processes.length - index - 1,
      })),
    };

    const reboundSnapshot = rebindTraceViewSnapshotDataset(snapshot, updatedDataset);

    expect(reboundSnapshot.hiddenProcessIds).toEqual([hiddenProcessId]);
    expect(reboundSnapshot.filteredSpanCount).toBe(snapshot.filteredSpanCount);
    expect(reboundSnapshot.dataset).toBe(updatedDataset);
    expect(reboundSnapshot.chunks).toBe(snapshot.chunks);
    expect(reboundSnapshot.parentDependencyProjection).toBe(snapshot.parentDependencyProjection);
    expect(reboundSnapshot.topologySpanGroups).toBe(snapshot.topologySpanGroups);
  });

  it('allocates typed rows only for chunks with matching canonical names', () => {
    const dataset = buildSyntheticDataset({
      processCount: 3,
      rowCount: 12,
      textFilterMatchEvery: 4,
    });

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(snapshot.spanFilters).toEqual([SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME]);
    expect(snapshot.filteredSpanCount).toBe(3);
    snapshot.chunks.forEach((chunk) => {
      expect(chunk.rowCount).toBe(4);
      expect(chunk.filteredSpanCount).toBe(1);
      expect(chunk.filterMaskByRow).toBeInstanceOf(Uint8Array);
      expect(Array.from(chunk.filterMaskByRow ?? [])).toEqual([
        TRACE_SPAN_FILTER_MASK_REGEXP,
        TRACE_SPAN_FILTER_MASK_NONE,
        TRACE_SPAN_FILTER_MASK_NONE,
        TRACE_SPAN_FILTER_MASK_NONE,
      ]);
      expect(chunk).not.toHaveProperty('visibleRowIndexes');
    });
  });

  it('filters primary-timing spans below the inclusive minimum duration', () => {
    const shortSpan = createBlockForProcess({
      spanId: 'short-span',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 2,
    });
    const thresholdSpan = createBlockForProcess({
      spanId: 'threshold-span',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 2,
      endTimeMs: 7,
    });
    const longerSpan = createBlockForProcess({
      spanId: 'longer-span',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 7,
      endTimeMs: 17,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([shortSpan, thresholdSpan, longerSpan], []),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      durationSpanFilter: { timingKey: 'test', minDurationMs: 5 },
    });
    const traceGraph = new TraceGraph({ traceDataset: dataset }, snapshot);

    expect(snapshot.durationSpanFilter).toEqual({ timingKey: 'test', minDurationMs: 5 });
    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.filteredSpanCountsByFilter.spanFilterCount).toBe(1);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_DURATION,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_NONE,
    ]);
    expect(traceGraph.hasActiveSpanFilter()).toBe(true);
    expect(traceGraph.spanIsFiltered(getDatasetProcessSpanRefAtRow(dataset, 0))).toBe(true);
    expect(traceGraph.spanIsFiltered(getDatasetProcessSpanRefAtRow(dataset, 1))).toBe(false);
  });

  it('uses the selected Arrow-native timing projection and falls back to primary durations', () => {
    const shortProjectionSpan = createBlockForProcess({
      spanId: 'short-projection',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 20,
    });
    shortProjectionSpan.timings.p50 = {
      status: 'finished',
      startTimeMs: 1,
      endTimeMs: 3,
      durationMs: 2,
      durationMsAsString: '2ms',
    };
    const longProjectionSpan = createBlockForProcess({
      spanId: 'long-projection',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 20,
      endTimeMs: 22,
    });
    longProjectionSpan.timings.p50 = {
      status: 'finished',
      startTimeMs: 20,
      endTimeMs: 30,
      durationMs: 10,
      durationMsAsString: '10ms',
    };
    const missingProjectionSpan = createBlockForProcess({
      spanId: 'missing-projection',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 30,
      endTimeMs: 33,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([shortProjectionSpan, longProjectionSpan, missingProjectionSpan], []),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      durationSpanFilter: { timingKey: 'p50', minDurationMs: 5 },
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_DURATION,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_DURATION,
    ]);
  });

  it('keeps incomplete timings visible and falls back to completed primary projections', () => {
    const unfinishedPrimarySpan = createBlockForProcess({
      spanId: 'unfinished-primary',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 20,
    });
    unfinishedPrimarySpan.timings.test!.status = 'not-finished';
    unfinishedPrimarySpan.timings.test!.durationMs = 0;

    const unfinishedProjectionLongPrimarySpan = createBlockForProcess({
      spanId: 'unfinished-projection-long-primary',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 20,
      endTimeMs: 40,
    });
    unfinishedProjectionLongPrimarySpan.timings.p50 = {
      status: 'not-finished',
      startTimeMs: 20,
      endTimeMs: 0,
      durationMs: 0,
      durationMsAsString: 'incomplete',
    };

    const unfinishedProjectionShortPrimarySpan = createBlockForProcess({
      spanId: 'unfinished-projection-short-primary',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 40,
      endTimeMs: 42,
    });
    unfinishedProjectionShortPrimarySpan.timings.p50 = {
      status: 'not-finished',
      startTimeMs: 40,
      endTimeMs: 0,
      durationMs: 0,
      durationMsAsString: 'incomplete',
    };

    const finishedProjectionUnfinishedPrimarySpan = createBlockForProcess({
      spanId: 'finished-projection-unfinished-primary',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 42,
      endTimeMs: 62,
    });
    finishedProjectionUnfinishedPrimarySpan.timings.test!.status = 'not-finished';
    finishedProjectionUnfinishedPrimarySpan.timings.test!.durationMs = 0;
    finishedProjectionUnfinishedPrimarySpan.timings.p50 = {
      status: 'finished',
      startTimeMs: 42,
      endTimeMs: 44,
      durationMs: 2,
      durationMsAsString: '2ms',
    };

    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [
          unfinishedPrimarySpan,
          unfinishedProjectionLongPrimarySpan,
          unfinishedProjectionShortPrimarySpan,
          finishedProjectionUnfinishedPrimarySpan,
        ],
        [],
      ),
    );
    const snapshot = buildTraceViewSnapshot(dataset, {
      durationSpanFilter: { timingKey: 'p50', minDurationMs: 5 },
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_DURATION,
      TRACE_SPAN_FILTER_MASK_DURATION,
    ]);
  });

  it('ignores disabled and invalid minimum-duration filter definitions', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 2 });

    for (const filter of [
      { timingKey: 'primary', minDurationMs: 0 },
      { timingKey: 'primary', minDurationMs: Number.NaN },
      { timingKey: ' ', minDurationMs: 5 },
    ]) {
      const snapshot = buildTraceViewSnapshot(dataset, { durationSpanFilter: filter });

      expect(snapshot.durationSpanFilter).toBeNull();
      expect(snapshot.filteredSpanCount).toBe(0);
      expect(snapshot.chunks[0]?.filterMaskByRow).toBeNull();
    }
  });

  it.each([
    ['case-insensitive span-name fragments', 'WORK', 4],
    ['process display names', 'pRoCeSs 0', 4],
    ['thread display names', 'THREAD 1', 1],
    ['exact external span ids', 'synthetic-span-2', 1],
    ['case-sensitive external span ids', 'SYNTHETIC-SPAN-2', 0],
    ['explicit regular expressions', '/synthetic-(work|missing)/i', 4],
    ['queries without matches', 'does-not-exist', 0],
  ])('retains %s using omnibox-compatible filters', (_label, query, expectedMatchCount) => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });

    const snapshot = buildTraceViewSnapshot(dataset, { spanSearchFilters: [query] });

    expect(snapshot.spanSearchFilters).toEqual([query]);
    expect(snapshot.spanSearchInclusionActive).toBe(true);
    const expectedFilteredCount = 4 - expectedMatchCount;
    expect(snapshot.filteredSpanCount).toBe(expectedFilteredCount);
    expect(snapshot.filteredSpanCountsByFilter.spanFilterCount).toBe(expectedFilteredCount);
    expect(
      Array.from(snapshot.chunks[0]?.filterMaskByRow ?? []).filter(
        (filterMask) => filterMask === TRACE_SPAN_FILTER_MASK_SEARCH,
      ),
    ).toHaveLength(expectedFilteredCount);
    expect(new TraceGraph({ traceDataset: dataset }, snapshot).hasActiveSpanFilter()).toBe(true);
  });

  it.each([
    ['case-insensitive span-name fragments', 'WORK', 4],
    ['process display names', 'pRoCeSs 0', 0],
    ['thread display names', 'THREAD 1', 0],
    ['exact external span ids', 'synthetic-span-2', 1],
    ['case-sensitive external span ids', 'SYNTHETIC-SPAN-2', 0],
    ['explicit span-name regular expressions', '/synthetic-(work|missing)/i', 4],
    ['metadata-only regular expressions', '/thread 1/i', 0],
  ])('limits %s to the name search scope', (_label, query, expectedMatchCount) => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanSearchFilters: [query],
      spanSearchScope: 'name',
    });

    expect(snapshot.spanSearchScope).toBe('name');
    expect(snapshot.filteredSpanCount).toBe(4 - expectedMatchCount);
  });

  it('evaluates independently scoped inclusion queries without widening name-only searches', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });

    const snapshot = buildTraceViewSnapshot(dataset, {
      scopedSpanSearchFilters: [
        { query: '  thread 2  ', searchScope: 'name' },
        { query: 'thread 1', searchScope: 'all-fields' },
        { query: '  ', searchScope: 'name' },
      ],
    });

    expect(snapshot.scopedSpanSearchFilters).toEqual([
      { query: 'thread 2', searchScope: 'name' },
      { query: 'thread 1', searchScope: 'all-fields' },
    ]);
    expect(snapshot.filteredSpanCount).toBe(3);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);
    expect(new TraceGraph({ traceDataset: dataset }, snapshot).hasActiveSpanFilter()).toBe(true);
  });

  it('hides every active span when show-only mode has an explicitly empty allowlist', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanSearchInclusionActive: true,
    });

    expect(snapshot.spanSearchInclusionActive).toBe(true);
    expect(snapshot.spanSearchFilters).toEqual([]);
    expect(snapshot.scopedSpanSearchFilters).toEqual([]);
    expect(snapshot.includedSpanFilters).toEqual([]);
    expect(snapshot.filteredSpanCount).toBe(4);
    expect(snapshot.filteredSpanCountsByFilter.spanFilterCount).toBe(4);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);
    expect(new TraceGraph({ traceDataset: dataset }, snapshot).hasActiveSpanFilter()).toBe(true);
  });

  it('leaves all spans visible when explicit show-only activation is disabled', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanSearchInclusionActive: false,
      scopedSpanSearchFilters: [],
      includedSpanFilters: [],
    });

    expect(snapshot.spanSearchInclusionActive).toBe(false);
    expect(snapshot.filteredSpanCount).toBe(0);
    expect(snapshot.chunks[0]?.filterMaskByRow).toBeNull();
  });

  it('OR-unions scoped queries, legacy queries, and optimized runtime-prefix inclusions', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });

    const scopedAndPrefixSnapshot = buildTraceViewSnapshot(dataset, {
      scopedSpanSearchFilters: [{ query: 'thread 1', searchScope: 'all-fields' }],
      includedSpanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(scopedAndPrefixSnapshot.filteredSpanCount).toBe(1);
    expect(Array.from(scopedAndPrefixSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);

    const legacyScopedAndPrefixSnapshot = buildTraceViewSnapshot(dataset, {
      spanSearchFilters: ['synthetic-span-3'],
      spanSearchScope: 'name',
      scopedSpanSearchFilters: [{ query: 'thread 1', searchScope: 'all-fields' }],
      includedSpanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(legacyScopedAndPrefixSnapshot.filteredSpanCount).toBe(0);
    expect(legacyScopedAndPrefixSnapshot.chunks[0]?.filterMaskByRow).toBeNull();
  });

  it('hides independently scoped exclusion matches while preserving exclusion priority', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });

    const exclusionSnapshot = buildTraceViewSnapshot(dataset, {
      excludedSpanSearchFilters: [
        { query: 'thread 1', searchScope: 'all-fields' },
        { query: '/synthetic-filter-match/i', searchScope: 'name' },
      ],
    });

    expect(exclusionSnapshot.filteredSpanCount).toBe(3);
    expect(Array.from(exclusionSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_NONE,
    ]);

    const prioritizedSnapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
      scopedSpanSearchFilters: [{ query: 'synthetic-work', searchScope: 'name' }],
      excludedSpanSearchFilters: [{ query: 'thread 1', searchScope: 'all-fields' }],
      includedSpanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(prioritizedSnapshot.filteredSpanCount).toBe(3);
    expect(Array.from(prioritizedSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_REGEXP,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_REGEXP,
      TRACE_SPAN_FILTER_MASK_NONE,
    ]);
  });

  it('supports exact external ids and explicit regular expressions in scoped queries', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });

    const snapshot = buildTraceViewSnapshot(dataset, {
      scopedSpanSearchFilters: [
        { query: '/synthetic-filter-match/i', searchScope: 'name' },
        { query: 'synthetic-span-1', searchScope: 'name' },
      ],
      excludedSpanSearchFilters: [{ query: 'synthetic-span-2', searchScope: 'name' }],
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);
  });

  it('supports checked explicit regular expressions in name/source prefix inclusions', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });

    const snapshot = buildTraceViewSnapshot(dataset, {
      includedSpanFilters: ['/synthetic-work/i'],
    });

    expect(snapshot.includedSpanFilters).toEqual(['/synthetic-work/i']);
    expect(snapshot.compiledIncludedSpanFilterPlan.regexMatchers).toHaveLength(1);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_NONE,
    ]);
  });

  it('matches source filenames and Arrow-sidecar keywords through search filters', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 3 });
    const sourceSpanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0), encodeProcessRef(0), encodeProcessRef(0)],
      thread_ref: [
        encodeProcessThreadRef(0, 0),
        encodeProcessThreadRef(0, 1),
        encodeProcessThreadRef(0, 2),
      ],
      span_id: ['source-0' as TraceSpanId, 'source-1' as TraceSpanId, 'source-2' as TraceSpanId],
      external_span_id: ['source-0', 'source-1', 'source-2'],
      thread_id: [
        'synthetic-process-0:thread:0' as TraceThreadId,
        'synthetic-process-0:thread:1' as TraceThreadId,
        'synthetic-process-0:thread:2' as TraceThreadId,
      ],
      name: ['ordinary-span', 'ordinary-span', 'ordinary-span'],
      source: ['workers/Custom_File.py', null, null],
      primary_timing_key: ['primary', 'primary', 'primary'],
      status: ['finished', 'finished', 'finished'],
      start_time_ms: [1, 2, 3],
      end_time_ms: [2, 3, 4],
      duration_ms: [1, 1, 1],
    });
    const searchDataset = {
      ...dataset,
      chunks: [
        {
          ...dataset.chunks[0]!,
          spanTable: sourceSpanTable,
          spanSidecarTable: buildArrowTraceSpanSidecarTableFromColumns({
            rowCount: 3,
            keywords: [[], ['ImportantKeyword'], []],
          }),
        },
      ],
    } satisfies TraceDataset;

    const snapshot = buildTraceViewSnapshot(searchDataset, {
      spanSearchFilters: ['custom_file', 'importantkeyword'],
    });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);

    const nameScopedSnapshot = buildTraceViewSnapshot(searchDataset, {
      spanSearchFilters: ['custom_file', 'importantkeyword'],
      spanSearchScope: 'name',
    });

    expect(nameScopedSnapshot.filteredSpanCount).toBe(3);
    expect(Array.from(nameScopedSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);

    const independentlyScopedSnapshot = buildTraceViewSnapshot(searchDataset, {
      scopedSpanSearchFilters: [
        { query: 'custom_file', searchScope: 'name' },
        { query: 'importantkeyword', searchScope: 'all-fields' },
      ],
    });

    expect(Array.from(independentlyScopedSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);

    const deepExclusionSnapshot = buildTraceViewSnapshot(searchDataset, {
      excludedSpanSearchFilters: [
        { query: 'custom_file', searchScope: 'all-fields' },
        { query: 'importantkeyword', searchScope: 'all-fields' },
      ],
    });

    expect(Array.from(deepExclusionSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_NONE,
    ]);
  });

  it('combines legacy runtime prefixes and search filters without losing provenance', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
      spanSearchFilters: ['thread 1'],
    });

    expect(snapshot.filteredSpanCount).toBe(3);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_REGEXP | TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_REGEXP | TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);
  });

  it('filters exact values from an arbitrary string span column', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });

    const snapshot = buildTraceViewSnapshot(dataset, {
      stringColumnFilters: [
        {
          columnName: 'name',
          excludedValues: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
          excludeMissingValue: false,
        },
      ],
    });

    expect(snapshot.stringColumnFilters).toEqual([
      {
        columnName: 'name',
        excludedValues: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
        excludeMissingValue: false,
      },
    ]);
    expect(snapshot.filteredSpanCount).toBe(2);
    expect(snapshot.filteredSpanCountsByFilter).toEqual({
      spanFilterCount: 0,
      stringColumnSpanFilterCount: 2,
      overlappingParentSpanFilterCount: 0,
      similarDurationChainSpanFilterCount: 0,
    });
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      TRACE_SPAN_FILTER_MASK_NONE,
    ]);
    const traceGraph = new TraceGraph({ traceDataset: dataset }, snapshot);
    expect(traceGraph.hasActiveSpanFilter()).toBe(true);
    expect(traceGraph.spanIsFiltered(getDatasetProcessSpanRefAtRow(dataset, 0))).toBe(true);
    expect(traceGraph.spanIsFiltered(getDatasetProcessSpanRefAtRow(dataset, 1))).toBe(false);
  });

  it('retains only allowlisted values from an arbitrary string span column', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });

    const snapshot = buildTraceViewSnapshot(dataset, {
      stringColumnFilters: [
        {
          columnName: 'name',
          excludedValues: [],
          excludeMissingValue: false,
          includedValues: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
          includeMissingValue: false,
        },
      ],
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(Array.from(snapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
    ]);
  });

  it('ignores inactive canonical rows in row-selected datasets', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });
    const selectedDataset = {
      ...dataset,
      spanRefs: [getDatasetProcessSpanRefAtRow(dataset, 1)],
    } satisfies TraceDataset;

    const snapshot = buildTraceViewSnapshot(selectedDataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(snapshot.filteredSpanCount).toBe(0);
    expect(snapshot.chunks[0]?.filterMaskByRow).toBeNull();
  });

  it('reads only the narrow text-filter Arrow columns', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });
    const getChild = vi.spyOn(dataset.chunks[0]!.spanTable, 'getChild');

    buildTraceViewSnapshot(dataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(new Set(getChild.mock.calls.map(([columnName]) => columnName))).toEqual(
      new Set(['name', 'source']),
    );
  });

  it('reads only names and exact external ids for name-scoped inclusion filters', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });
    const chunk = dataset.chunks[0]!;
    const getSpanChild = vi.spyOn(chunk.spanTable, 'getChild');
    const getSidecarChild = chunk.spanSidecarTable
      ? vi.spyOn(chunk.spanSidecarTable, 'getChild')
      : null;

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanSearchFilters: ['synthetic-work'],
      spanSearchScope: 'name',
    });

    expect(snapshot.filteredSpanCount).toBe(0);
    expect(new Set(getSpanChild.mock.calls.map(([columnName]) => columnName))).toEqual(
      new Set(['name', 'external_span_id']),
    );
    if (getSidecarChild) {
      expect(getSidecarChild).not.toHaveBeenCalled();
    }
  });

  it('keeps independently scoped name-only exclusions on narrow Arrow columns', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });
    const chunk = dataset.chunks[0]!;
    const getSpanChild = vi.spyOn(chunk.spanTable, 'getChild');
    const getSidecarChild = chunk.spanSidecarTable
      ? vi.spyOn(chunk.spanSidecarTable, 'getChild')
      : null;

    buildTraceViewSnapshot(dataset, {
      excludedSpanSearchFilters: [{ query: 'synthetic-span-1', searchScope: 'name' }],
    });

    expect(new Set(getSpanChild.mock.calls.map(([columnName]) => columnName))).toEqual(
      new Set(['name', 'external_span_id']),
    );
    if (getSidecarChild) {
      expect(getSidecarChild).not.toHaveBeenCalled();
    }
  });

  it('matches inclusion prefixes from borrowed Utf8 bytes without decoding Arrow rows', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });
    const columns = bindStableTraceViewTestColumns(dataset.chunks[0]!.spanTable, [
      'span_id',
      'name',
      'source',
    ]);
    const spanIdGet = vi.spyOn(columns.span_id!, 'get');
    const nameGet = vi.spyOn(columns.name!, 'get');
    const sourceGet = vi.spyOn(columns.source!, 'get');

    const snapshot = buildTraceViewSnapshot(dataset, {
      includedSpanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(spanIdGet).not.toHaveBeenCalled();
    expect(nameGet).not.toHaveBeenCalled();
    expect(sourceGet).not.toHaveBeenCalled();
  });

  it('matches literal prefixes from borrowed Utf8 bytes without decoding Arrow rows', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });
    const columns = bindStableTraceViewTestColumns(dataset.chunks[0]!.spanTable, [
      'span_id',
      'name',
      'source',
    ]);
    const spanIdGet = vi.spyOn(columns.span_id!, 'get');
    const nameGet = vi.spyOn(columns.name!, 'get');
    const sourceGet = vi.spyOn(columns.source!, 'get');

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(spanIdGet).not.toHaveBeenCalled();
    expect(nameGet).not.toHaveBeenCalled();
    expect(sourceGet).not.toHaveBeenCalled();
  });

  it('matches dictionary-encoded Unicode literal prefixes without decoding Arrow name rows', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });
    const names = arrow.vectorFromArray(
      ['βeta worker', 'ordinary', 'βeta again', 'ordinary'],
      new arrow.Dictionary(new arrow.Utf8(), new arrow.Uint8()),
    );
    const dictionaryTable = buildArrowTraceSpanTableFromColumns(
      {
        process_ref: Array.from({ length: 4 }, () => encodeProcessRef(0)),
        thread_ref: Array.from({ length: 4 }, () => encodeProcessThreadRef(0, 0)),
        span_id: Array.from({ length: 4 }, (_, rowIndex) => `span-${rowIndex}`),
        thread_id: Array.from({ length: 4 }, () => 'thread'),
        name: Array.from({ length: 4 }, () => 'ignored'),
        source: [null, null, null, null],
        primary_timing_key: Array.from({ length: 4 }, () => 'primary'),
        status: Array.from({ length: 4 }, () => 'finished' as const),
        start_time_ms: Array.from({ length: 4 }, (_, rowIndex) => rowIndex),
        end_time_ms: Array.from({ length: 4 }, (_, rowIndex) => rowIndex + 1),
        duration_ms: Array.from({ length: 4 }, () => 1),
      },
      { name: names },
    );
    const dictionaryDataset = {
      ...dataset,
      chunks: [{ ...dataset.chunks[0]!, spanTable: dictionaryTable }],
    } satisfies TraceDataset;
    const columns = bindStableTraceViewTestColumns(dictionaryTable, ['name']);
    const nameGet = vi.spyOn(columns.name!, 'get');

    const exclusion = buildTraceViewSnapshot(dictionaryDataset, { spanFilters: ['βeta'] });
    const inclusion = buildTraceViewSnapshot(dictionaryDataset, {
      includedSpanFilters: ['βeta'],
    });

    expect(exclusion.filteredSpanCount).toBe(2);
    expect(inclusion.filteredSpanCount).toBe(2);
    expect(Array.from(exclusion.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_REGEXP,
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_REGEXP,
      TRACE_SPAN_FILTER_MASK_NONE,
    ]);
    expect(nameGet).not.toHaveBeenCalled();
  });

  it('matches source text through the same snapshot-owned text filter', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 2,
    });
    const sourceSpanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0), encodeProcessRef(0)],
      thread_ref: [encodeProcessThreadRef(0, 0), encodeProcessThreadRef(0, 0)],
      span_id: ['source-span-0' as TraceSpanId, 'source-span-1' as TraceSpanId],
      external_span_id: ['source-span-0' as TraceSpanId, 'source-span-1' as TraceSpanId],
      thread_id: ['source-thread' as TraceThreadId, 'source-thread' as TraceThreadId],
      name: ['synthetic-work', 'synthetic-work'],
      source: ['worker-trace.json', null],
      primary_timing_key: ['primary', 'primary'],
      status: ['finished', 'finished'],
      start_time_ms: [1, 2],
      end_time_ms: [2, 3],
      duration_ms: [1, 1],
    });
    const sourceChunk = {
      ...dataset.chunks[0]!,
      spanTable: sourceSpanTable,
    };
    const sourceDataset = {
      ...dataset,
      chunks: [sourceChunk],
    } satisfies TraceDataset;

    const sourceSnapshot = buildTraceViewSnapshot(sourceDataset, {
      spanFilters: ['worker-trace'],
    });

    expect(sourceSnapshot.filteredSpanCount).toBe(1);
    expect(Array.from(sourceSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SOURCE,
      TRACE_SPAN_FILTER_MASK_NONE,
    ]);

    const sourceInclusionSnapshot = buildTraceViewSnapshot(sourceDataset, {
      includedSpanFilters: ['worker-trace'],
    });

    expect(sourceInclusionSnapshot.filteredSpanCount).toBe(1);
    expect(Array.from(sourceInclusionSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_NONE,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);
  });

  it('does not let empty span ids or names suppress independent source matches', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 2,
    });
    const invalidFilterRowTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0), encodeProcessRef(0)],
      thread_ref: [encodeProcessThreadRef(0, 0), encodeProcessThreadRef(0, 0)],
      span_id: ['' as TraceSpanId, 'valid-span-id' as TraceSpanId],
      external_span_id: ['missing-span-id' as TraceSpanId, 'valid-span-id' as TraceSpanId],
      thread_id: ['source-thread' as TraceThreadId, 'source-thread' as TraceThreadId],
      name: ['', 'synthetic-work'],
      source: ['worker-trace.json', null],
      primary_timing_key: ['primary', 'primary'],
      status: ['finished', 'finished'],
      start_time_ms: [1, 2],
      end_time_ms: [2, 3],
      duration_ms: [1, 1],
    });
    const invalidFilterRowDataset = {
      ...dataset,
      chunks: [{ ...dataset.chunks[0]!, spanTable: invalidFilterRowTable }],
    } satisfies TraceDataset;

    const snapshot = buildTraceViewSnapshot(invalidFilterRowDataset, {
      spanFilters: ['worker-trace'],
    });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.chunks[0]?.filterMaskByRow?.[0]).toBe(TRACE_SPAN_FILTER_MASK_SOURCE);
  });

  it('matches non-ASCII literal prefixes through borrowed Utf8 bytes', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 2,
    });
    const unicodeSpanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0), encodeProcessRef(0)],
      thread_ref: [encodeProcessThreadRef(0, 0), encodeProcessThreadRef(0, 0)],
      span_id: ['unicode-span-0' as TraceSpanId, 'unicode-span-1' as TraceSpanId],
      external_span_id: ['unicode-span-0' as TraceSpanId, 'unicode-span-1' as TraceSpanId],
      thread_id: ['source-thread' as TraceThreadId, 'source-thread' as TraceThreadId],
      name: ['βeta-work', 'synthetic-work'],
      source: [null, null],
      primary_timing_key: ['primary', 'primary'],
      status: ['finished', 'finished'],
      start_time_ms: [1, 2],
      end_time_ms: [2, 3],
      duration_ms: [1, 1],
    });
    const unicodeDataset = {
      ...dataset,
      chunks: [{ ...dataset.chunks[0]!, spanTable: unicodeSpanTable }],
    } satisfies TraceDataset;

    const snapshot = buildTraceViewSnapshot(unicodeDataset, {
      spanFilters: ['βeta'],
    });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.chunks[0]?.filterMaskByRow?.[0]).toBe(TRACE_SPAN_FILTER_MASK_REGEXP);
  });

  it('keeps explicit regex filters on the checked Arrow string path', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 4,
      textFilterMatchEvery: 2,
    });
    const columns = bindStableTraceViewTestColumns(dataset.chunks[0]!.spanTable, [
      'span_id',
      'name',
    ]);
    const spanIdGet = vi.spyOn(columns.span_id!, 'get');
    const nameGet = vi.spyOn(columns.name!, 'get');

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: ['/synthetic-filter-match/'],
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(spanIdGet).not.toHaveBeenCalled();
    expect(nameGet).toHaveBeenCalled();
  });

  it('falls back to checked strings for sliced Utf8 pages', () => {
    const dataset = buildSyntheticDataset({
      processCount: 1,
      rowCount: 2,
    });
    const slicedNameVector = arrow
      .vectorFromArray(
        ['unused-name', SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME, 'synthetic-work'],
        new arrow.Utf8(),
      )
      .slice(1, 3);
    const slicedSpanTable = buildArrowTraceSpanTableFromColumns(
      {
        process_ref: [encodeProcessRef(0), encodeProcessRef(0)],
        thread_ref: [encodeProcessThreadRef(0, 0), encodeProcessThreadRef(0, 0)],
        span_id: ['sliced-span-0' as TraceSpanId, 'sliced-span-1' as TraceSpanId],
        external_span_id: ['sliced-span-0' as TraceSpanId, 'sliced-span-1' as TraceSpanId],
        thread_id: ['source-thread' as TraceThreadId, 'source-thread' as TraceThreadId],
        name: ['unused-name', 'unused-name'],
        source: [null, null],
        primary_timing_key: ['primary', 'primary'],
        status: ['finished', 'finished'],
        start_time_ms: [1, 2],
        end_time_ms: [2, 3],
        duration_ms: [1, 1],
      },
      { name: slicedNameVector },
    );
    const slicedDataset = {
      ...dataset,
      chunks: [{ ...dataset.chunks[0]!, spanTable: slicedSpanTable }],
    } satisfies TraceDataset;
    const columns = bindStableTraceViewTestColumns(slicedSpanTable, ['name']);
    const nameGet = vi.spyOn(columns.name!, 'get');

    const snapshot = buildTraceViewSnapshot(slicedDataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(nameGet).toHaveBeenCalled();
  });

  it('owns overlapping-parent topology masks without cloning process tables', () => {
    const parent = createBlockForProcess({
      spanId: 'parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const child = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 1,
      endTimeMs: 2,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [parent, child],
        [createSameProcessDependency('parent-child', parent.spanId, child.spanId, ['PARENT'])],
      ),
    );
    const childSpanRef = getDatasetProcessSpanRefAtRow(dataset, 1);
    const parentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 0);

    const snapshot = buildTraceViewSnapshot(dataset, {
      overlappingParentSpanFilter: { maxChildDurationMs: 2 },
    });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.filteredSpanCountsByFilter).toEqual({
      spanFilterCount: 0,
      stringColumnSpanFilterCount: 0,
      overlappingParentSpanFilterCount: 1,
      similarDurationChainSpanFilterCount: 0,
    });
    expect(snapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: parentSpanRef,
        representedSpanCount: 2,
        previewSpanRefs: [childSpanRef],
        isExpanded: false,
      },
    ]);
    expect(getTraceViewSpanFilterMask(snapshot, childSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
    expect(
      dataset.processSpanTableMap['rank-1' as never]?.schema.fields.some(
        (field) => field.name === 'filter_mask',
      ),
    ).toBe(false);
  });

  it.each([
    ['incoming PARENT', 'incoming-parent'],
    ['outgoing DATA', 'outgoing-data'],
  ] as const)(
    'keeps overlapping children with %s cross-process dependencies contracted',
    (_dependencyLabel, dependencyDirection) => {
      const dataset = buildCrossProcessTopologyDataset({
        candidate: 'child',
        dependencyDirection,
      });
      const childSpanRef = getDatasetProcessSpanRefAtRow(dataset, 1);

      const snapshot = buildTraceViewSnapshot(dataset, {
        overlappingParentSpanFilter: { maxChildDurationMs: 2 },
      });

      expect(snapshot.filteredSpanCount).toBe(1);
      expect(snapshot.filteredSpanCountsByFilter.overlappingParentSpanFilterCount).toBe(1);
      expect(getTraceViewSpanFilterMask(snapshot, childSpanRef)).toBe(
        TRACE_SPAN_FILTER_MASK_TOPOLOGY,
      );
      expect(snapshot.parentDependencyProjection).toBeNull();
    },
  );

  it('resolves nested overlapping contractions to one final visible representative', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    const middle = createBlockForProcess({
      spanId: 'middle',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 1,
      endTimeMs: 5,
    });
    const leaf = createBlockForProcess({
      spanId: 'leaf',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 2,
      endTimeMs: 3,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [root, middle, leaf],
        [
          createSameProcessDependency('root-middle', root.spanId, middle.spanId, ['PARENT']),
          createSameProcessDependency('middle-leaf', middle.spanId, leaf.spanId, ['PARENT']),
        ],
      ),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      overlappingParentSpanFilter: { maxChildDurationMs: 5 },
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(snapshot.filteredSpanCountsByFilter).toEqual({
      spanFilterCount: 0,
      stringColumnSpanFilterCount: 0,
      overlappingParentSpanFilterCount: 2,
      similarDurationChainSpanFilterCount: 0,
    });
    expect(snapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: getDatasetProcessSpanRefAtRow(dataset, 0),
        representedSpanCount: 3,
        previewSpanRefs: [
          getDatasetProcessSpanRefAtRow(dataset, 1),
          getDatasetProcessSpanRefAtRow(dataset, 2),
        ],
        isExpanded: false,
      },
    ]);
  });

  it('expands one overlapping group without changing other groups and can collapse it again', () => {
    const firstParent = createBlockForProcess({
      spanId: 'first-parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const firstChild = createBlockForProcess({
      spanId: 'first-child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 1,
      endTimeMs: 2,
    });
    const secondParent = createBlockForProcess({
      spanId: 'second-parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 20,
      endTimeMs: 30,
    });
    const secondChild = createBlockForProcess({
      spanId: 'second-child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 21,
      endTimeMs: 22,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [firstParent, firstChild, secondParent, secondChild],
        [
          createSameProcessDependency('first-edge', firstParent.spanId, firstChild.spanId, [
            'PARENT',
          ]),
          createSameProcessDependency('second-edge', secondParent.spanId, secondChild.spanId, [
            'PARENT',
          ]),
        ],
      ),
    );
    const firstParentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 0);
    const firstChildSpanRef = getDatasetProcessSpanRefAtRow(dataset, 1);
    const secondParentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 2);
    const secondChildSpanRef = getDatasetProcessSpanRefAtRow(dataset, 3);
    const options = { overlappingParentSpanFilter: { maxChildDurationMs: 2 } };

    const expandedSnapshot = buildTraceViewSnapshot(dataset, {
      ...options,
      expandedTopologySpanRefs: new Set([firstParentSpanRef]),
    });

    expect(expandedSnapshot.filteredSpanCount).toBe(1);
    expect(expandedSnapshot.filteredSpanCountsByFilter.overlappingParentSpanFilterCount).toBe(1);
    expect(expandedSnapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: firstParentSpanRef,
        representedSpanCount: 2,
        previewSpanRefs: [firstChildSpanRef],
        isExpanded: true,
      },
      {
        representativeSpanRef: secondParentSpanRef,
        representedSpanCount: 2,
        previewSpanRefs: [secondChildSpanRef],
        isExpanded: false,
      },
    ]);
    expect(getTraceViewSpanFilterMask(expandedSnapshot, firstChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(expandedSnapshot, secondChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );

    const recollapsedSnapshot = buildTraceViewSnapshot(dataset, options);

    expect(recollapsedSnapshot.filteredSpanCount).toBe(2);
    expect(recollapsedSnapshot.filteredSpanCountsByFilter.overlappingParentSpanFilterCount).toBe(2);
    expect(recollapsedSnapshot.topologySpanGroups.every((group) => !group.isExpanded)).toBe(true);
    expect(getTraceViewSpanFilterMask(recollapsedSnapshot, firstChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
  });

  it('toggles one prepared group without scanning unrelated groups or replacing their owners', () => {
    const firstParent = createBlockForProcess({
      spanId: 'incremental-first-parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const firstChild = createBlockForProcess({
      spanId: 'incremental-first-child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 1,
      endTimeMs: 2,
    });
    const secondParent = createBlockForProcess({
      spanId: 'incremental-second-parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 20,
      endTimeMs: 30,
    });
    const secondChild = createBlockForProcess({
      spanId: 'incremental-second-child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 21,
      endTimeMs: 22,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [firstParent, firstChild, secondParent, secondChild],
        [
          createSameProcessDependency(
            'incremental-first-edge',
            firstParent.spanId,
            firstChild.spanId,
            ['PARENT'],
          ),
          createSameProcessDependency(
            'incremental-second-edge',
            secondParent.spanId,
            secondChild.spanId,
            ['PARENT'],
          ),
        ],
      ),
    );
    const firstParentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 0);
    const firstChildSpanRef = getDatasetProcessSpanRefAtRow(dataset, 1);
    const secondParentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 2);
    const secondChildSpanRef = getDatasetProcessSpanRefAtRow(dataset, 3);
    const collapsedSnapshot = buildTraceViewSnapshot(dataset, {
      overlappingParentSpanFilter: { maxChildDurationMs: 2 },
      retainTopologySpanGroupMembers: true,
    });
    const untouchedGroup = collapsedSnapshot.topologySpanGroups[1];

    const expandedSnapshot = toggleTraceViewSnapshotTopologySpanGroup(
      collapsedSnapshot,
      firstParentSpanRef,
    );

    expect(expandedSnapshot).not.toBeNull();
    expect(expandedSnapshot?.topologySpanGroups[1]).toBe(untouchedGroup);
    expect(expandedSnapshot?.topologySpanGroupMembersByRepresentative).toBe(
      collapsedSnapshot.topologySpanGroupMembersByRepresentative,
    );
    expect(expandedSnapshot?.filteredSpanCount).toBe(1);
    expect(getTraceViewSpanFilterMask(expandedSnapshot!, firstChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(expandedSnapshot!, secondChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );

    const fullyExpandedSnapshot = toggleTraceViewSnapshotTopologySpanGroup(
      expandedSnapshot!,
      secondParentSpanRef,
    );

    expect(fullyExpandedSnapshot?.filteredSpanCount).toBe(0);
    expect(fullyExpandedSnapshot?.chunks[0]?.filteredSpanCount).toBe(0);
    expect(fullyExpandedSnapshot?.chunks[0]?.filterMaskByRow).toBeNull();
    expect(getTraceViewSpanFilterMask(fullyExpandedSnapshot!, firstChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(fullyExpandedSnapshot!, secondChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );

    const recreatedMaskSnapshot = toggleTraceViewSnapshotTopologySpanGroup(
      fullyExpandedSnapshot!,
      secondParentSpanRef,
    );

    expect(recreatedMaskSnapshot?.filteredSpanCount).toBe(1);
    expect(recreatedMaskSnapshot?.chunks[0]?.filteredSpanCount).toBe(1);
    expect(recreatedMaskSnapshot?.chunks[0]?.filterMaskByRow).toBeInstanceOf(Uint8Array);
    expect(getTraceViewSpanFilterMask(recreatedMaskSnapshot!, secondChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );

    const recollapsedSnapshot = toggleTraceViewSnapshotTopologySpanGroup(
      expandedSnapshot!,
      firstParentSpanRef,
    );

    expect(recollapsedSnapshot?.filteredSpanCount).toBe(2);
    expect(recollapsedSnapshot?.topologySpanGroups[1]).toBe(untouchedGroup);
    expect(getTraceViewSpanFilterMask(recollapsedSnapshot!, firstChildSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
  });

  it('ORs topology provenance after text filtering without double-counting the row', () => {
    const parent = createBlockForProcess({
      spanId: 'parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const child = createBlockForProcess({
      spanId: 'filtered-child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 1,
      endTimeMs: 2,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [parent, child],
        [createSameProcessDependency('parent-child', parent.spanId, child.spanId, ['PARENT'])],
      ),
    );
    const childSpanRef = getDatasetProcessSpanRefAtRow(dataset, 1);

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: ['filtered'],
      overlappingParentSpanFilter: { maxChildDurationMs: 2 },
    });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.filteredSpanCountsByFilter).toEqual({
      spanFilterCount: 1,
      stringColumnSpanFilterCount: 0,
      overlappingParentSpanFilterCount: 0,
      similarDurationChainSpanFilterCount: 0,
    });
    expect(snapshot.topologySpanGroups).toEqual([]);
    expect(getTraceViewSpanFilterMask(snapshot, childSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP | TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
  });

  it('preserves unrelated text and string-column filters when a topology group is expanded', () => {
    const parent = createBlockForProcess({
      spanId: 'parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const textFilteredChild = createBlockForProcess({
      spanId: 'text-filtered-child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 1,
      endTimeMs: 2,
    });
    const columnFilteredChild = createBlockForProcess({
      spanId: 'column-filtered-child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 3,
      endTimeMs: 4,
    });
    const topologyFilteredChild = createBlockForProcess({
      spanId: 'topology-filtered-child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 5,
      endTimeMs: 6,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [parent, textFilteredChild, columnFilteredChild, topologyFilteredChild],
        [
          createSameProcessDependency('parent-text', parent.spanId, textFilteredChild.spanId, [
            'PARENT',
          ]),
          createSameProcessDependency('parent-column', parent.spanId, columnFilteredChild.spanId, [
            'PARENT',
          ]),
          createSameProcessDependency(
            'parent-topology',
            parent.spanId,
            topologyFilteredChild.spanId,
            ['PARENT'],
          ),
        ],
      ),
    );
    const parentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 0);
    const filterOptions = {
      spanFilters: ['text-filtered'],
      stringColumnFilters: [
        {
          columnName: 'name',
          excludedValues: ['column-filtered-child'],
          excludeMissingValue: false,
        },
      ],
      overlappingParentSpanFilter: { maxChildDurationMs: 2 },
    };
    const independentlyFilteredSnapshot = buildTraceViewSnapshot(dataset, {
      ...filterOptions,
      spanFilters: ['text-filtered', 'topology-filtered'],
      expandedTopologySpanRefs: new Set([parentSpanRef]),
    });

    expect(independentlyFilteredSnapshot.topologySpanGroups).toEqual([]);
    expect(independentlyFilteredSnapshot.filteredSpanCount).toBe(3);
    expect(
      getTraceViewSpanFilterMask(
        independentlyFilteredSnapshot,
        getDatasetProcessSpanRefAtRow(dataset, 3),
      ),
    ).toBe(TRACE_SPAN_FILTER_MASK_REGEXP | TRACE_SPAN_FILTER_MASK_TOPOLOGY);

    const snapshot = buildTraceViewSnapshot(dataset, {
      ...filterOptions,
      expandedTopologySpanRefs: new Set([parentSpanRef]),
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(snapshot.filteredSpanCountsByFilter).toEqual({
      spanFilterCount: 1,
      stringColumnSpanFilterCount: 1,
      overlappingParentSpanFilterCount: 0,
      similarDurationChainSpanFilterCount: 0,
    });
    expect(snapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: parentSpanRef,
        representedSpanCount: 2,
        previewSpanRefs: [getDatasetProcessSpanRefAtRow(dataset, 3)],
        isExpanded: true,
      },
    ]);
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 1))).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 2))).toBe(
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
    );
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 3))).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
  });

  it('retains only the first two reopenable topology members as bounded tooltip previews', () => {
    const parent = createBlockForProcess({
      spanId: 'parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 20,
    });
    const children = [
      'independently-filtered-child',
      'first-topology-child',
      'second-topology-child',
      'third-topology-child',
    ].map((spanId, index) =>
      createBlockForProcess({
        spanId,
        processId: 'rank-1',
        threadId: 'thread-1',
        startTimeMs: index * 2 + 1,
        endTimeMs: index * 2 + 2,
      }),
    );
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [parent, ...children],
        children.map((child) =>
          createSameProcessDependency(`parent-${child.spanId}`, parent.spanId, child.spanId, [
            'PARENT',
          ]),
        ),
      ),
    );
    const parentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 0);
    const previewSpanRefs = [
      getDatasetProcessSpanRefAtRow(dataset, 2),
      getDatasetProcessSpanRefAtRow(dataset, 3),
    ];
    const options = {
      spanFilters: ['independently-filtered'],
      overlappingParentSpanFilter: { maxChildDurationMs: 2 },
    };

    const collapsedSnapshot = buildTraceViewSnapshot(dataset, options);

    expect(collapsedSnapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: parentSpanRef,
        representedSpanCount: 4,
        previewSpanRefs,
        isExpanded: false,
      },
    ]);

    const expandedSnapshot = buildTraceViewSnapshot(dataset, {
      ...options,
      expandedTopologySpanRefs: new Set([parentSpanRef]),
    });

    expect(expandedSnapshot.filteredSpanCount).toBe(1);
    expect(expandedSnapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: parentSpanRef,
        representedSpanCount: 4,
        previewSpanRefs,
        isExpanded: true,
      },
    ]);
    expect(expandedSnapshot.topologySpanGroups[0]?.previewSpanRefs).not.toContain(
      getDatasetProcessSpanRefAtRow(dataset, 1),
    );
    expect(expandedSnapshot.topologySpanGroups[0]?.previewSpanRefs).not.toContain(
      getDatasetProcessSpanRefAtRow(dataset, 4),
    );
  });

  it('does not expose groups whose representative is hidden by an unrelated filter', () => {
    const parent = createBlockForProcess({
      spanId: 'filtered-parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const child = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 1,
      endTimeMs: 2,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [parent, child],
        [createSameProcessDependency('parent-child', parent.spanId, child.spanId, ['PARENT'])],
      ),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: ['filtered'],
      overlappingParentSpanFilter: { maxChildDurationMs: 2 },
      expandedTopologySpanRefs: new Set([getDatasetProcessSpanRefAtRow(dataset, 0)]),
    });

    expect(snapshot.topologySpanGroups).toEqual([]);
    expect(snapshot.filteredSpanCount).toBe(2);
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 1))).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
  });

  it('collapses similar-duration parent chains while leaving the terminal row visible', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const middle = createBlockForProcess({
      spanId: 'middle',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0.1,
      endTimeMs: 10.1,
    });
    const leaf = createBlockForProcess({
      spanId: 'leaf',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0.2,
      endTimeMs: 10.2,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [root, middle, leaf],
        [
          createSameProcessDependency('root-middle', root.spanId, middle.spanId, ['PARENT']),
          createSameProcessDependency('middle-leaf', middle.spanId, leaf.spanId, ['PARENT']),
        ],
      ),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(snapshot.filteredSpanCountsByFilter).toEqual({
      spanFilterCount: 0,
      stringColumnSpanFilterCount: 0,
      overlappingParentSpanFilterCount: 0,
      similarDurationChainSpanFilterCount: 2,
    });
    expect(snapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: getDatasetProcessSpanRefAtRow(dataset, 2),
        representedSpanCount: 3,
        previewSpanRefs: [
          getDatasetProcessSpanRefAtRow(dataset, 1),
          getDatasetProcessSpanRefAtRow(dataset, 0),
        ],
        isExpanded: false,
      },
    ]);
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 0))).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 1))).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 2))).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
  });

  it('collapses and reopens an entire six-span terminal-relative duration chain', () => {
    const { dataset, chainSpanRefs } = buildSimilarDurationChainFixture({
      durations: [120, 116, 112, 108, 104, 100],
    });
    const representativeSpanRef = chainSpanRefs[5]!;
    const previewSpanRefs = [chainSpanRefs[4]!, chainSpanRefs[3]!];
    const options = {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.25 },
    };

    const collapsedSnapshot = buildTraceViewSnapshot(dataset, options);

    expect(collapsedSnapshot.filteredSpanCount).toBe(5);
    expect(collapsedSnapshot.filteredSpanCountsByFilter.similarDurationChainSpanFilterCount).toBe(
      5,
    );
    expect(collapsedSnapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef,
        representedSpanCount: 6,
        previewSpanRefs,
        isExpanded: false,
      },
    ]);
    for (const spanRef of chainSpanRefs.slice(0, -1)) {
      expect(getTraceViewSpanFilterMask(collapsedSnapshot, spanRef)).toBe(
        TRACE_SPAN_FILTER_MASK_TOPOLOGY,
      );
    }
    expect(getTraceViewSpanFilterMask(collapsedSnapshot, representativeSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );

    const expandedSnapshot = buildTraceViewSnapshot(dataset, {
      ...options,
      expandedTopologySpanRefs: new Set([representativeSpanRef]),
    });

    expect(expandedSnapshot.filteredSpanCount).toBe(0);
    expect(expandedSnapshot.filteredSpanCountsByFilter.similarDurationChainSpanFilterCount).toBe(0);
    expect(expandedSnapshot.chunks[0]?.filterMaskByRow).toBeNull();
    expect(expandedSnapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef,
        representedSpanCount: 6,
        previewSpanRefs,
        isExpanded: true,
      },
    ]);
    for (const spanRef of chainSpanRefs) {
      expect(getTraceViewSpanFilterMask(expandedSnapshot, spanRef)).toBe(
        TRACE_SPAN_FILTER_MASK_NONE,
      );
    }

    const recollapsedSnapshot = buildTraceViewSnapshot(dataset, options);

    expect(recollapsedSnapshot.filteredSpanCount).toBe(5);
    expect(recollapsedSnapshot.filteredSpanCountsByFilter.similarDurationChainSpanFilterCount).toBe(
      5,
    );
    expect(recollapsedSnapshot.topologySpanGroups).toEqual(collapsedSnapshot.topologySpanGroups);
  });

  it('ignores already-hidden siblings when collapsing a visible six-span duration chain', () => {
    const { dataset, chainSpanRefs, branchSpanRefs } = buildSimilarDurationChainFixture({
      durations: [120, 116, 112, 108, 104, 100],
      branches: [
        { parentIndex: 0, spanId: 'hidden-text-sibling', durationMs: 100 },
        {
          parentIndex: 1,
          spanId: 'source-filtered-sibling',
          durationMs: 100,
          source: 'hidden-source.py',
        },
        { parentIndex: 2, spanId: 'hidden-column-sibling', durationMs: 100 },
        { parentIndex: 3, spanId: 'short-overlap-sibling', durationMs: 1 },
      ],
    });
    const representativeSpanRef = chainSpanRefs[5]!;

    const snapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: ['hidden-text', 'hidden-source.py'],
      stringColumnFilters: [
        {
          columnName: 'name',
          excludedValues: ['hidden-column-sibling'],
          excludeMissingValue: false,
        },
      ],
      overlappingParentSpanFilter: { maxChildDurationMs: 1 },
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.25 },
    });

    expect(snapshot.filteredSpanCount).toBe(9);
    expect(snapshot.filteredSpanCountsByFilter).toEqual({
      spanFilterCount: 2,
      stringColumnSpanFilterCount: 1,
      overlappingParentSpanFilterCount: 1,
      similarDurationChainSpanFilterCount: 5,
    });
    expect(snapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef,
        representedSpanCount: 7,
        previewSpanRefs: [branchSpanRefs[3]!, chainSpanRefs[4]!],
        isExpanded: false,
      },
    ]);
    expect(getTraceViewSpanFilterMask(snapshot, branchSpanRefs[0]!)).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
    expect(getTraceViewSpanFilterMask(snapshot, branchSpanRefs[1]!)).toBe(
      TRACE_SPAN_FILTER_MASK_SOURCE,
    );
    expect(getTraceViewSpanFilterMask(snapshot, branchSpanRefs[2]!)).toBe(
      TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
    );
    expect(getTraceViewSpanFilterMask(snapshot, branchSpanRefs[3]!)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
    for (const spanRef of chainSpanRefs.slice(0, -1)) {
      expect(getTraceViewSpanFilterMask(snapshot, spanRef)).toBe(TRACE_SPAN_FILTER_MASK_TOPOLOGY);
    }
    expect(getTraceViewSpanFilterMask(snapshot, representativeSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
  });

  it('preserves genuine visible branches while collapsing the downstream chain segment', () => {
    const { dataset, chainSpanRefs, branchSpanRefs } = buildSimilarDurationChainFixture({
      durations: [120, 116, 112, 108, 104, 100],
      branches: [{ parentIndex: 3, spanId: 'visible-branch', durationMs: 100 }],
    });

    const snapshot = buildTraceViewSnapshot(dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.25 },
    });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.filteredSpanCountsByFilter.similarDurationChainSpanFilterCount).toBe(1);
    expect(snapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: chainSpanRefs[5]!,
        representedSpanCount: 2,
        previewSpanRefs: [chainSpanRefs[4]!],
        isExpanded: false,
      },
    ]);
    expect(getTraceViewSpanFilterMask(snapshot, branchSpanRefs[0]!)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(snapshot, chainSpanRefs[3]!)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(snapshot, chainSpanRefs[4]!)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
  });

  it('stops a six-span duration chain before predecessors outside terminal tolerance', () => {
    const { dataset, chainSpanRefs } = buildSimilarDurationChainFixture({
      durations: [136, 120, 116, 112, 108, 100],
    });

    const snapshot = buildTraceViewSnapshot(dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.25 },
    });

    expect(snapshot.filteredSpanCount).toBe(4);
    expect(snapshot.filteredSpanCountsByFilter.similarDurationChainSpanFilterCount).toBe(4);
    expect(snapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: chainSpanRefs[5]!,
        representedSpanCount: 5,
        previewSpanRefs: [chainSpanRefs[4]!, chainSpanRefs[3]!],
        isExpanded: false,
      },
    ]);
    expect(getTraceViewSpanFilterMask(snapshot, chainSpanRefs[0]!)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(snapshot, chainSpanRefs[5]!)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
  });

  it.each([
    ['incoming PARENT', 'incoming-parent'],
    ['outgoing DATA', 'outgoing-data'],
  ] as const)(
    'keeps similar-duration parents with %s cross-process dependencies contracted',
    (_dependencyLabel, dependencyDirection) => {
      const dataset = buildCrossProcessTopologyDataset({
        candidate: 'parent',
        dependencyDirection,
      });
      const parentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 0);

      const snapshot = buildTraceViewSnapshot(dataset, {
        similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
      });

      expect(snapshot.filteredSpanCount).toBe(1);
      expect(snapshot.filteredSpanCountsByFilter.similarDurationChainSpanFilterCount).toBe(1);
      expect(getTraceViewSpanFilterMask(snapshot, parentSpanRef)).toBe(
        TRACE_SPAN_FILTER_MASK_TOPOLOGY,
      );
      if (dependencyDirection === 'incoming-parent') {
        expect(snapshot.parentDependencyProjection?.crossProcessDependencyOrdinals).toEqual(
          new Uint32Array([0]),
        );
      } else {
        expect(snapshot.parentDependencyProjection).toBeNull();
      }
    },
  );

  it('expands a similar-duration chain while retaining its representative badge metadata', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const middle = createBlockForProcess({
      spanId: 'middle',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0.1,
      endTimeMs: 10.1,
    });
    const leaf = createBlockForProcess({
      spanId: 'leaf',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0.2,
      endTimeMs: 10.2,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [root, middle, leaf],
        [
          createSameProcessDependency('root-middle', root.spanId, middle.spanId, ['PARENT']),
          createSameProcessDependency('middle-leaf', middle.spanId, leaf.spanId, ['PARENT']),
        ],
      ),
    );
    const leafSpanRef = getDatasetProcessSpanRefAtRow(dataset, 2);

    const snapshot = buildTraceViewSnapshot(dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
      expandedTopologySpanRefs: new Set([leafSpanRef]),
    });

    expect(snapshot.filteredSpanCount).toBe(0);
    expect(snapshot.filteredSpanCountsByFilter.similarDurationChainSpanFilterCount).toBe(0);
    expect(snapshot.chunks[0]?.filterMaskByRow).toBeNull();
    expect(snapshot.topologySpanGroups).toEqual([
      {
        representativeSpanRef: leafSpanRef,
        representedSpanCount: 3,
        previewSpanRefs: [
          getDatasetProcessSpanRefAtRow(dataset, 1),
          getDatasetProcessSpanRefAtRow(dataset, 0),
        ],
        isExpanded: true,
      },
    ]);
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 0))).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 1))).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
  });

  it('does not contract similar-duration predecessors across branching parent boundaries', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const left = createBlockForProcess({
      spanId: 'left',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const right = createBlockForProcess({
      spanId: 'right',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [root, left, right],
        [
          createSameProcessDependency('root-left', root.spanId, left.spanId, ['PARENT']),
          createSameProcessDependency('root-right', root.spanId, right.spanId, ['PARENT']),
        ],
      ),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
    });

    expect(snapshot.filteredSpanCount).toBe(0);
    expect(snapshot.topologySpanGroups).toEqual([]);
  });

  it('compares every similar-duration predecessor with the terminal span duration', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    const middle = createBlockForProcess({
      spanId: 'middle',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 109,
    });
    const leaf = createBlockForProcess({
      spanId: 'leaf',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 118,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [root, middle, leaf],
        [
          createSameProcessDependency('root-middle', root.spanId, middle.spanId, ['PARENT']),
          createSameProcessDependency('middle-leaf', middle.spanId, leaf.spanId, ['PARENT']),
        ],
      ),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
    });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 0))).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 1))).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 2))).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
  });

  it('keeps cyclic parent components visible without a terminal span', () => {
    const left = createBlockForProcess({
      spanId: 'left',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const right = createBlockForProcess({
      spanId: 'right',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [left, right],
        [
          createSameProcessDependency('left-right', left.spanId, right.spanId, ['PARENT']),
          createSameProcessDependency('right-left', right.spanId, left.spanId, ['PARENT']),
        ],
      ),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
    });

    expect(snapshot.filteredSpanCount).toBe(0);
    expect(snapshot.topologySpanGroups).toEqual([]);
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 0))).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(getTraceViewSpanFilterMask(snapshot, getDatasetProcessSpanRefAtRow(dataset, 1))).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
  });

  it('does not invent a representative for cyclic overlapping contractions', () => {
    const left = createBlockForProcess({
      spanId: 'left',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 1,
    });
    const right = createBlockForProcess({
      spanId: 'right',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 1,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [left, right],
        [
          createSameProcessDependency('left-right', left.spanId, right.spanId, ['PARENT']),
          createSameProcessDependency('right-left', right.spanId, left.spanId, ['PARENT']),
        ],
      ),
    );

    const snapshot = buildTraceViewSnapshot(dataset, {
      overlappingParentSpanFilter: { maxChildDurationMs: 2 },
      expandedTopologySpanRefs: new Set([getDatasetProcessSpanRefAtRow(dataset, 0)]),
    });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(snapshot.topologySpanGroups).toEqual([]);
  });

  it('stitches a same-process parent edge across a text-filtered parent', () => {
    const { dataset, rootSpanRef, hiddenSpanRefs, childSpanRefs } =
      buildSameProcessParentProjectionFixture({ hiddenSpanCount: 1, childCount: 1 });

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });
    const projection = snapshot.parentDependencyProjection;
    const hiddenOutgoingDependency = getDatasetSpanOutgoingDependencyRef(
      dataset,
      hiddenSpanRefs[0]!,
      0,
    );

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(getTraceViewSpanFilterMask(snapshot, hiddenSpanRefs[0]!)).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
    expect(Array.from(projection?.dependencyData ?? [])).toEqual([
      hiddenOutgoingDependency,
      rootSpanRef,
      childSpanRefs[0],
      Number.NaN,
    ]);
    expect(projection?.incomingDependencyOrdinals).toEqual(new Uint32Array([0]));
    expect(projection?.outgoingDependencyOrdinals).toEqual(new Uint32Array([0]));
    expect(projection?.crossProcessDependencyOrdinals).toEqual(new Uint32Array());
    expect(projection?.sameProcessDependencyOrdinals).toEqual(new Uint32Array([0]));
    expect(projection?.sameProcessDependencyProcessIndexes).toEqual(new Uint32Array([0]));
  });

  it.each([
    [
      'excluded component',
      {
        columnName: 'component',
        excludedValues: ['runtime'],
        excludeMissingValue: false,
      },
    ],
    [
      'show-only component',
      {
        columnName: 'component',
        excludedValues: [],
        excludeMissingValue: false,
        includedValues: ['viewer'],
        includeMissingValue: false,
      },
    ],
  ] as const)(
    'stitches parent edges across an %s string-column filter',
    (_filterLabel, componentFilter) => {
      const { dataset, rootSpanRef, hiddenSpanRefs, childSpanRefs } =
        buildSameProcessParentProjectionFixture({ hiddenSpanCount: 1, childCount: 1 });
      const chunk = dataset.chunks[0]!;
      const componentSpanTable = chunk.spanTable.assign(
        arrow.tableFromArrays({ component: ['viewer', 'runtime', 'viewer'] }),
      ) as unknown as ArrowTraceSpanTable;
      const componentDataset = {
        ...dataset,
        chunks: [{ ...chunk, spanTable: componentSpanTable }],
      } satisfies TraceDataset;

      const snapshot = buildTraceViewSnapshot(componentDataset, {
        stringColumnFilters: [{ ...componentFilter }],
      });

      expect(snapshot.filteredSpanCount).toBe(1);
      expect(getTraceViewSpanFilterMask(snapshot, hiddenSpanRefs[0]!)).toBe(
        TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      );
      expect(snapshot.parentDependencyProjection?.dependencyData[1]).toBe(rootSpanRef);
      expect(snapshot.parentDependencyProjection?.dependencyData[2]).toBe(childSpanRefs[0]);
    },
  );

  it('stitches every visible same-process child while deduplicating repeated parent edges', () => {
    const { dataset, rootSpanRef, hiddenSpanRefs, childSpanRefs } =
      buildSameProcessParentProjectionFixture({
        hiddenSpanCount: 1,
        childCount: 2,
        duplicateFirstChildDependency: true,
      });

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });
    const projection = snapshot.parentDependencyProjection;

    expect(projection?.dependencyData).toHaveLength(
      2 * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE,
    );
    expect(
      Array.from(projection?.dependencyData ?? []).filter((_value, index) => index % 4 === 1),
    ).toEqual([rootSpanRef, rootSpanRef]);
    expect(
      Array.from(projection?.dependencyData ?? []).filter((_value, index) => index % 4 === 2),
    ).toEqual(childSpanRefs);
    expect(projection?.incomingDependencyOrdinals).toEqual(new Uint32Array([0, 1]));
    expect(projection?.outgoingDependencyOrdinals).toEqual(new Uint32Array([0, 1]));
    expect(projection?.sameProcessDependencyOrdinals).toEqual(new Uint32Array([0, 1]));
    expect(projection?.sameProcessDependencyProcessIndexes).toEqual(new Uint32Array([0, 0]));
    expect(getTraceViewSpanFilterMask(snapshot, hiddenSpanRefs[0]!)).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
  });

  it('does not project a same-process parent edge that already exists between visible endpoints', () => {
    const { dataset } = buildSameProcessParentProjectionFixture({
      hiddenSpanCount: 1,
      childCount: 1,
      directRootChildDependencyKeywords: ['PARENT'],
    });

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.parentDependencyProjection).toBeNull();
  });

  it('does not let an existing DATA dependency suppress a projected visible parent edge', () => {
    const { dataset, rootSpanRef, childSpanRefs } = buildSameProcessParentProjectionFixture({
      hiddenSpanCount: 1,
      childCount: 1,
      directRootChildDependencyKeywords: ['DATA'],
    });

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });

    expect(snapshot.parentDependencyProjection?.dependencyData[1]).toBe(rootSpanRef);
    expect(snapshot.parentDependencyProjection?.dependencyData[2]).toBe(childSpanRefs[0]);
  });

  it('resolves a deep hidden parent chain without recursive ancestry traversal', () => {
    const { dataset, rootSpanRef, hiddenSpanRefs, childSpanRefs } =
      buildSameProcessParentProjectionFixture({ hiddenSpanCount: 512, childCount: 1 });

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });
    const projection = snapshot.parentDependencyProjection;

    expect(snapshot.filteredSpanCount).toBe(512);
    expect(projection?.dependencyData[1]).toBe(rootSpanRef);
    expect(projection?.dependencyData[2]).toBe(childSpanRefs[0]);
    expect(getTraceViewSpanFilterMask(snapshot, hiddenSpanRefs[511]!)).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
  });

  it('stitches cross-process parents across a filtered local bridge with canonical provenance', () => {
    const { dataset, remoteParentSpanRef, hiddenSpanRef, childSpanRef, crossDependencyRef } =
      buildCrossProcessParentProjectionFixture();

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });
    const projection = snapshot.parentDependencyProjection;

    expect(Array.from(projection?.dependencyData ?? [])).toEqual([
      getDatasetSpanOutgoingDependencyRef(dataset, hiddenSpanRef, 0),
      remoteParentSpanRef,
      childSpanRef,
      crossDependencyRef,
    ]);
    expect(projection?.crossProcessDependencyOrdinals).toEqual(new Uint32Array([0]));
    expect(projection?.sameProcessDependencyOrdinals).toEqual(new Uint32Array());
    expect(projection?.sameProcessDependencyProcessIndexes).toEqual(new Uint32Array());
    expect(getTraceViewSpanFilterMask(snapshot, hiddenSpanRef)).toBe(TRACE_SPAN_FILTER_MASK_REGEXP);
  });

  it('projects a canonical cross-process source into a same-process visible parent edge', () => {
    const { dataset, parentSpanRef, hiddenSpanRef, childSpanRef, sourceDependencyRef } =
      buildReturningCrossProcessParentProjectionFixture();

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });
    const projection = snapshot.parentDependencyProjection;

    expect(Array.from(projection?.dependencyData ?? [])).toEqual([
      sourceDependencyRef,
      parentSpanRef,
      childSpanRef,
      sourceDependencyRef,
    ]);
    expect(projection?.sameProcessDependencyOrdinals).toEqual(new Uint32Array([0]));
    expect(projection?.sameProcessDependencyProcessIndexes).toEqual(new Uint32Array([0]));
    expect(projection?.crossProcessDependencyOrdinals).toEqual(new Uint32Array());
    expect(getTraceViewSpanFilterMask(snapshot, hiddenSpanRef)).toBe(TRACE_SPAN_FILTER_MASK_REGEXP);
  });

  it('prefers a cross-process parent over a local parent with the same external span id', () => {
    const { dataset, remoteParentSpanRef, localParentSpanRef, childSpanRef } =
      buildCrossProcessParentProjectionFixture({
        includeLocalParent: true,
        duplicateExternalParentIds: true,
      });

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });
    const projection = snapshot.parentDependencyProjection;

    expect(localParentSpanRef).not.toBe(remoteParentSpanRef);
    expect(projection?.dependencyData[1]).toBe(remoteParentSpanRef);
    expect(projection?.dependencyData[2]).toBe(childSpanRef);
    expect(projection?.crossProcessDependencyOrdinals).toEqual(new Uint32Array([0]));
  });

  it('does not project a cross-process parent edge that already exists between visible endpoints', () => {
    const { dataset } = buildCrossProcessParentProjectionFixture({
      includeDirectRemoteChildParent: true,
    });

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });

    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.parentDependencyProjection).toBeNull();
  });

  it('recognizes topology-only cross-process parents without decoding topology strings', () => {
    const { dataset, remoteParentSpanRef, childSpanRef } = buildCrossProcessParentProjectionFixture(
      { includeParentKeyword: false },
    );
    const topologyColumn = dataset.crossProcessDependencyTable.getChild('topology')!;
    const topologyGet = vi.spyOn(topologyColumn, 'get');

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });

    expect(snapshot.parentDependencyProjection?.dependencyData[1]).toBe(remoteParentSpanRef);
    expect(snapshot.parentDependencyProjection?.dependencyData[2]).toBe(childSpanRef);
    expect(topologyGet).not.toHaveBeenCalled();
  });

  it('does not project hidden parent cycles that have no reachable visible ancestor', () => {
    const left = createBlockForProcess({
      spanId: 'hidden-left',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const right = createBlockForProcess({
      spanId: 'hidden-right',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const child = createBlockForProcess({
      spanId: 'visible-child',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [left, right, child],
        [
          createSameProcessDependency('left-right', left.spanId, right.spanId, ['PARENT']),
          createSameProcessDependency('right-left', right.spanId, left.spanId, ['PARENT']),
          createSameProcessDependency('right-child', right.spanId, child.spanId, ['PARENT']),
        ],
      ),
    );

    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });

    expect(snapshot.filteredSpanCount).toBe(2);
    expect(snapshot.parentDependencyProjection).toBeNull();
  });

  it('rebuilds stitched parent edges when a topology-contracted bridge is expanded', () => {
    const dataset = buildCrossProcessTopologyDataset({
      candidate: 'parent',
      dependencyDirection: 'incoming-parent',
    });
    const hiddenParentSpanRef = getDatasetProcessSpanRefAtRow(dataset, 0);
    const representativeSpanRef = getDatasetProcessSpanRefAtRow(dataset, 1);
    const filterOptions = {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
    };

    const collapsedSnapshot = buildTraceViewSnapshot(dataset, filterOptions);
    const expandedSnapshot = buildTraceViewSnapshot(dataset, {
      ...filterOptions,
      expandedTopologySpanRefs: new Set([representativeSpanRef]),
    });
    const recollapsedSnapshot = buildTraceViewSnapshot(dataset, filterOptions);

    expect(collapsedSnapshot.parentDependencyProjection?.crossProcessDependencyOrdinals).toEqual(
      new Uint32Array([0]),
    );
    expect(getTraceViewSpanFilterMask(collapsedSnapshot, hiddenParentSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_TOPOLOGY,
    );
    expect(expandedSnapshot.filteredSpanCount).toBe(0);
    expect(expandedSnapshot.parentDependencyProjection).toBeNull();
    expect(getTraceViewSpanFilterMask(expandedSnapshot, hiddenParentSpanRef)).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(recollapsedSnapshot.parentDependencyProjection?.crossProcessDependencyOrdinals).toEqual(
      new Uint32Array([0]),
    );
  });

  it('does not use inactive row-selected spans as stitched visible ancestors', () => {
    const { dataset, rootSpanRef, hiddenSpanRefs, childSpanRefs } =
      buildSameProcessParentProjectionFixture({ hiddenSpanCount: 1, childCount: 1 });
    const selectedDataset = {
      ...dataset,
      spanRefs: [hiddenSpanRefs[0]!, childSpanRefs[0]!].sort((left, right) => left - right),
    } satisfies TraceDataset;

    const snapshot = buildTraceViewSnapshot(selectedDataset, { spanFilters: ['hidden-'] });

    expect(rootSpanRef).not.toBe(hiddenSpanRefs[0]);
    expect(snapshot.filteredSpanCount).toBe(1);
    expect(snapshot.parentDependencyProjection).toBeNull();
  });

  it('reuses masks and stitched parent owners when rebinding an event-only dataset snapshot', () => {
    const { dataset } = buildCrossProcessParentProjectionFixture();
    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });
    const nextDataset = replaceTraceDatasetEvents({
      traceDataset: dataset,
      events: dataset.events,
      timeExtents: {
        minTimeMs: dataset.timeExtents.minTimeMs - 1,
        maxTimeMs: dataset.timeExtents.maxTimeMs,
      },
    });
    const dependencyGetChild = vi.spyOn(dataset.crossProcessDependencyTable, 'getChild');

    const reboundSnapshot = rebindTraceViewSnapshotDataset(snapshot, nextDataset);

    expect(nextDataset).not.toBe(dataset);
    expect(reboundSnapshot).not.toBe(snapshot);
    expect(reboundSnapshot.dataset).toBe(nextDataset);
    expect(reboundSnapshot.chunks).toBe(snapshot.chunks);
    expect(reboundSnapshot.parentDependencyProjection).toBe(snapshot.parentDependencyProjection);
    expect(reboundSnapshot.topologySpanGroups).toBe(snapshot.topologySpanGroups);
    expect(reboundSnapshot.filteredSpanCountsByFilter).toBe(snapshot.filteredSpanCountsByFilter);
    expect(dependencyGetChild).not.toHaveBeenCalled();
  });

  it('returns the same immutable visibility snapshot when rebinding the identical dataset', () => {
    const { dataset } = buildSameProcessParentProjectionFixture({
      hiddenSpanCount: 1,
      childCount: 1,
    });
    const snapshot = buildTraceViewSnapshot(dataset, { spanFilters: ['hidden-'] });

    expect(rebindTraceViewSnapshotDataset(snapshot, dataset)).toBe(snapshot);
  });

  it('preserves an explicitly empty show-only allowlist when dataset owners change', () => {
    const dataset = buildSyntheticDataset({ processCount: 1, rowCount: 2 });
    const nextDataset = buildSyntheticDataset({ processCount: 1, rowCount: 4 });
    const snapshot = buildTraceViewSnapshot(dataset, { spanSearchInclusionActive: true });

    const reboundSnapshot = rebindTraceViewSnapshotDataset(snapshot, nextDataset);

    expect(reboundSnapshot.dataset).toBe(nextDataset);
    expect(reboundSnapshot.spanSearchInclusionActive).toBe(true);
    expect(reboundSnapshot.filteredSpanCount).toBe(4);
    expect(Array.from(reboundSnapshot.chunks[0]?.filterMaskByRow ?? [])).toEqual([
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
      TRACE_SPAN_FILTER_MASK_SEARCH,
    ]);
  });

  it('rebuilds stitched parents when event rebinding receives different canonical span owners', () => {
    const { dataset } = buildSameProcessParentProjectionFixture({
      hiddenSpanCount: 1,
      childCount: 1,
    });
    const nextDataset = buildSameProcessParentProjectionFixture({
      hiddenSpanCount: 2,
      childCount: 1,
    }).dataset;
    const snapshot = buildTraceViewSnapshot(dataset, {
      spanFilters: ['hidden-'],
      spanSearchScope: 'name',
      scopedSpanSearchFilters: [{ query: '/root|hidden|child/', searchScope: 'name' }],
      excludedSpanSearchFilters: [{ query: 'does-not-match', searchScope: 'all-fields' }],
      includedSpanFilters: ['root-'],
    });

    const reboundSnapshot = rebindTraceViewSnapshotDataset(snapshot, nextDataset);

    expect(reboundSnapshot.dataset).toBe(nextDataset);
    expect(reboundSnapshot.chunks).not.toBe(snapshot.chunks);
    expect(reboundSnapshot.parentDependencyProjection).not.toBe(
      snapshot.parentDependencyProjection,
    );
    expect(reboundSnapshot.filteredSpanCount).toBe(2);
    expect(reboundSnapshot.spanFilters).toEqual(snapshot.spanFilters);
    expect(reboundSnapshot.spanSearchScope).toBe('name');
    expect(reboundSnapshot.spanSearchInclusionActive).toBe(true);
    expect(reboundSnapshot.scopedSpanSearchFilters).toEqual(snapshot.scopedSpanSearchFilters);
    expect(reboundSnapshot.excludedSpanSearchFilters).toEqual(snapshot.excludedSpanSearchFilters);
    expect(reboundSnapshot.includedSpanFilters).toEqual(snapshot.includedSpanFilters);
    expect(reboundSnapshot.compiledIncludedSpanFilterPlan.literalPrefixes).toEqual(['root-']);
  });

  it('preserves expanded topology representatives when rebinding incompatible dataset owners', () => {
    const previousFixture = buildSimilarDurationChainFixture({ durations: [120, 116, 112] });
    const nextFixture = buildSimilarDurationChainFixture({ durations: [120, 116, 112] });
    const representativeSpanRef = previousFixture.chainSpanRefs[2]!;
    const snapshot = buildTraceViewSnapshot(previousFixture.dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.25 },
      expandedTopologySpanRefs: new Set([representativeSpanRef]),
    });

    const reboundSnapshot = rebindTraceViewSnapshotDataset(snapshot, nextFixture.dataset);

    expect(reboundSnapshot.filteredSpanCount).toBe(0);
    expect(reboundSnapshot.topologySpanGroups).toEqual(snapshot.topologySpanGroups);
    expect(reboundSnapshot.similarDurationChainSpanFilter).toEqual(
      snapshot.similarDurationChainSpanFilter,
    );
  });

  it('keeps similar-duration chain filtering linear so partial loads can repaint', () => {
    const spanCount = 32;
    const spans = Array.from({ length: spanCount }, (_, index) =>
      createBlockForProcess({
        spanId: `chain-${index}`,
        processId: 'rank-1',
        threadId: 'thread-1',
        startTimeMs: index / 10,
        endTimeMs: 10 + index / 10,
      }),
    );
    const dependencies = spans
      .slice(1)
      .map((span, index) =>
        createSameProcessDependency(`chain-edge-${index}`, spans[index]!.spanId, span.spanId, [
          'PARENT',
        ]),
      );
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(spans, dependencies),
    );
    const spanGetChild = vi.spyOn(dataset.chunks[0]!.spanTable, 'getChild');

    const snapshot = buildTraceViewSnapshot(dataset, {
      similarDurationChainSpanFilter: { maxRelativeDurationDelta: 0.1 },
    });

    const durationColumnReadCount = spanGetChild.mock.calls.filter(
      ([columnName]) => columnName === 'duration_ms',
    ).length;
    expect(snapshot.filteredSpanCount).toBe(spanCount - 1);
    expect(durationColumnReadCount).toBeLessThanOrEqual((spanCount - 1) * 2);
  });

  it('reads only dependency refs, parent flags, and primary timing columns for topology', () => {
    const parent = createBlockForProcess({
      spanId: 'parent',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const child = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 1,
      endTimeMs: 2,
    });
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [parent, child],
        [createSameProcessDependency('parent-child', parent.spanId, child.spanId, ['PARENT'])],
      ),
    );
    const spanGetChild = vi.spyOn(dataset.chunks[0]!.spanTable, 'getChild');
    const dependencyTable = dataset.sameProcessDependencyTableMap['rank-1' as never]!;
    const dependencyGetChild = vi.spyOn(dependencyTable, 'getChild');

    buildTraceViewSnapshot(dataset, {
      overlappingParentSpanFilter: { maxChildDurationMs: 2 },
    });

    expect(new Set(spanGetChild.mock.calls.map(([columnName]) => columnName))).toEqual(
      new Set(['duration_ms', 'start_time_ms', 'end_time_ms']),
    );
    expect(new Set(dependencyGetChild.mock.calls.map(([columnName]) => columnName))).toEqual(
      new Set(['keywordFlags', 'startSpanRef', 'endSpanRef']),
    );
  });
});

/** Build one local visible-root / hidden-chain / visible-child parent projection fixture. */
function buildSameProcessParentProjectionFixture(params: {
  /** Number of consecutive canonical parent spans removed by the text filter. */
  readonly hiddenSpanCount: number;
  /** Number of visible children attached to the final filtered chain span. */
  readonly childCount: number;
  /** Whether two canonical PARENT edges intentionally connect the first visible child. */
  readonly duplicateFirstChildDependency?: boolean;
  /** Optional keywords for one direct canonical edge between visible root and first child. */
  readonly directRootChildDependencyKeywords?: readonly string[];
}): {
  /** Immutable canonical dataset containing one process-local parent chain. */
  readonly dataset: TraceDataset;
  /** Canonical visible source span above the filtered parent chain. */
  readonly rootSpanRef: SpanRef;
  /** Canonical hidden parent span refs in root-to-child dependency order. */
  readonly hiddenSpanRefs: readonly SpanRef[];
  /** Canonical visible destination span refs in source fixture order. */
  readonly childSpanRefs: readonly SpanRef[];
} {
  const root = createBlockForProcess({
    spanId: 'visible-root',
    processId: 'rank-1',
    threadId: 'thread-1',
  });
  const hiddenSpans = Array.from({ length: params.hiddenSpanCount }, (_value, index) =>
    createBlockForProcess({
      spanId: `hidden-${index}`,
      processId: 'rank-1',
      threadId: 'thread-1',
    }),
  );
  const childSpans = Array.from({ length: params.childCount }, (_value, index) =>
    createBlockForProcess({
      spanId: `visible-child-${index}`,
      processId: 'rank-1',
      threadId: 'thread-1',
    }),
  );
  const chainSpans = [root, ...hiddenSpans];
  const dependencies = chainSpans
    .slice(1)
    .map((span, index) =>
      createSameProcessDependency(`chain-${index}`, chainSpans[index]!.spanId, span.spanId, [
        'PARENT',
      ]),
    );
  const finalHiddenSpan = hiddenSpans[hiddenSpans.length - 1]!;
  childSpans.forEach((span, index) => {
    dependencies.push(
      createSameProcessDependency(`child-${index}`, finalHiddenSpan.spanId, span.spanId, [
        'PARENT',
      ]),
    );
    if (index === 0 && params.duplicateFirstChildDependency) {
      dependencies.push(
        createSameProcessDependency('duplicate-child', finalHiddenSpan.spanId, span.spanId, [
          'PARENT',
        ]),
      );
    }
  });
  if (params.directRootChildDependencyKeywords) {
    dependencies.push(
      createSameProcessDependency('direct-root-child', root.spanId, childSpans[0]!.spanId, [
        ...params.directRootChildDependencyKeywords,
      ]),
    );
  }
  const dataset = createTraceDatasetFromJSONTraceForTest(
    createGraphWithBlocks([...chainSpans, ...childSpans], dependencies),
  );

  return {
    dataset,
    rootSpanRef: getDatasetProcessSpanRefAtRow(dataset, 0),
    hiddenSpanRefs: hiddenSpans.map((_span, index) =>
      getDatasetProcessSpanRefAtRow(dataset, index + 1),
    ),
    childSpanRefs: childSpans.map((_span, index) =>
      getDatasetProcessSpanRefAtRow(dataset, hiddenSpans.length + index + 1),
    ),
  };
}

/** Build a visible process-local parent chain that briefly crosses through a hidden remote span. */
function buildReturningCrossProcessParentProjectionFixture(): {
  /** Immutable canonical dataset containing the returning cross-process parent chain. */
  readonly dataset: TraceDataset;
  /** Visible canonical source span in the original process. */
  readonly parentSpanRef: SpanRef;
  /** Hidden canonical bridge span in the remote process. */
  readonly hiddenSpanRef: SpanRef;
  /** Visible canonical destination span in the original process. */
  readonly childSpanRef: SpanRef;
  /** Canonical cross-process edge from the hidden remote bridge back to the visible child. */
  readonly sourceDependencyRef: number;
} {
  const parent = createBlockForProcess({
    spanId: 'visible-parent',
    processId: 'rank-1',
    threadId: 'thread-1',
  });
  const child = createBlockForProcess({
    spanId: 'visible-child',
    processId: 'rank-1',
    threadId: 'thread-1',
  });
  const hidden = createBlockForProcess({
    spanId: 'hidden-remote-bridge',
    processId: 'rank-2',
    threadId: 'thread-2',
  });
  const dataset = createTraceDatasetFromJSONTraceForTest(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-1',
          rankNum: 0,
          threadId: 'thread-1',
          spans: [parent, child],
        }),
        createProcess({
          processId: 'rank-2',
          rankNum: 1,
          threadId: 'thread-2',
          spans: [hidden],
        }),
      ],
      [
        createCrossProcessDependency(
          'visible-parent-hidden',
          'visible-parent-hidden-endpoint',
          parent.spanId,
          hidden.spanId,
          0,
          1,
          'parent',
          ['PARENT'],
        ),
        createCrossProcessDependency(
          'hidden-visible-child',
          'hidden-visible-child-endpoint',
          hidden.spanId,
          child.spanId,
          1,
          0,
          'parent',
          ['PARENT'],
        ),
      ],
      { name: 'returning-cross-process-parent-projection' },
    ),
  );
  const hiddenSpanRef = getDatasetProcessSpanRefByProcessId(dataset, 'rank-2', 0);

  return {
    dataset,
    parentSpanRef: getDatasetProcessSpanRefByProcessId(dataset, 'rank-1', 0),
    hiddenSpanRef,
    childSpanRef: getDatasetProcessSpanRefByProcessId(dataset, 'rank-1', 1),
    sourceDependencyRef: getDatasetSpanOutgoingDependencyRef(dataset, hiddenSpanRef, 0),
  };
}

/** Build one remote visible parent connected through a hidden local parent bridge. */
function buildCrossProcessParentProjectionFixture(
  params: {
    /** Whether a competing visible process-local parent also points at the filtered bridge. */
    readonly includeLocalParent?: boolean;
    /** Whether visible parent spans in different processes intentionally share an external id. */
    readonly duplicateExternalParentIds?: boolean;
    /** Whether the cross edge explicitly carries a PARENT keyword as well as parent topology. */
    readonly includeParentKeyword?: boolean;
    /** Whether a direct canonical cross-process PARENT already connects the visible endpoints. */
    readonly includeDirectRemoteChildParent?: boolean;
  } = {},
): {
  /** Immutable canonical dataset containing one cross-process hidden-parent bridge. */
  readonly dataset: TraceDataset;
  /** Canonical visible span ref in the remote parent process. */
  readonly remoteParentSpanRef: SpanRef;
  /** Canonical visible local parent span ref, or null when no competing parent exists. */
  readonly localParentSpanRef: SpanRef | null;
  /** Canonical filtered span ref that bridges the visible parent and child. */
  readonly hiddenSpanRef: SpanRef;
  /** Canonical visible process-local child span ref. */
  readonly childSpanRef: SpanRef;
  /** Canonical cross-process PARENT dependency used for projected metadata provenance. */
  readonly crossDependencyRef: number;
} {
  const remoteParent = createBlockForProcess({
    spanId: params.duplicateExternalParentIds ? 'shared-parent-id' : 'remote-parent',
    processId: 'rank-2',
    threadId: 'thread-2',
  });
  const localParent = params.includeLocalParent
    ? createBlockForProcess({
        spanId: params.duplicateExternalParentIds ? 'shared-parent-id' : 'local-parent',
        processId: 'rank-1',
        threadId: 'thread-1',
      })
    : null;
  const hidden = createBlockForProcess({
    spanId: 'hidden-bridge',
    processId: 'rank-1',
    threadId: 'thread-1',
  });
  const child = createBlockForProcess({
    spanId: 'visible-child',
    processId: 'rank-1',
    threadId: 'thread-1',
  });
  const localSpans = localParent ? [localParent, hidden, child] : [hidden, child];
  const sameProcessDependencies = [
    ...(localParent
      ? [
          createSameProcessDependency('local-parent-hidden', localParent.spanId, hidden.spanId, [
            'PARENT',
          ]),
        ]
      : []),
    createSameProcessDependency('hidden-visible-child', hidden.spanId, child.spanId, ['PARENT']),
  ];
  const crossDependency = createCrossProcessDependency(
    'remote-hidden-parent',
    'remote-hidden-parent-endpoint',
    remoteParent.spanId,
    hidden.spanId,
    1,
    0,
    'parent',
    params.includeParentKeyword === false ? [] : ['PARENT'],
  );
  const crossDependencies = [
    crossDependency,
    ...(params.includeDirectRemoteChildParent
      ? [
          createCrossProcessDependency(
            'direct-remote-child-parent',
            'direct-remote-child-parent-endpoint',
            remoteParent.spanId,
            child.spanId,
            1,
            0,
            'parent',
            ['PARENT'],
          ),
        ]
      : []),
  ];
  const dataset = createTraceDatasetFromJSONTraceForTest(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-1',
          rankNum: 0,
          threadId: 'thread-1',
          spans: localSpans,
          sameProcessDependencies,
        }),
        createProcess({
          processId: 'rank-2',
          rankNum: 1,
          threadId: 'thread-2',
          spans: [remoteParent],
        }),
      ],
      crossDependencies,
      { name: 'cross-process-parent-projection' },
    ),
  );
  const localParentSpanRef = localParent ? getDatasetProcessSpanRefAtRow(dataset, 0) : null;
  const hiddenSpanRef = getDatasetProcessSpanRefAtRow(dataset, localParent ? 1 : 0);
  const childSpanRef = getDatasetProcessSpanRefAtRow(dataset, localParent ? 2 : 1);
  const remoteParentSpanRef = getDatasetProcessSpanRefByProcessId(dataset, 'rank-2', 0);

  return {
    dataset,
    remoteParentSpanRef,
    localParentSpanRef,
    hiddenSpanRef,
    childSpanRef,
    crossDependencyRef: getDatasetSpanOutgoingDependencyRef(dataset, remoteParentSpanRef, 0),
  };
}

/** Read one canonical process-local span ref by process owner and process-table row. */
function getDatasetProcessSpanRefByProcessId(
  dataset: Readonly<TraceDataset>,
  processId: string,
  rowIndex: number,
): SpanRef {
  const spanRef = dataset.processSpanTableMap[processId as never]
    ?.getChild('span_ref')
    ?.get(rowIndex);
  if (typeof spanRef !== 'number') {
    throw new Error(`Expected a process-local span ref for ${processId} at row ${rowIndex}.`);
  }
  return spanRef as SpanRef;
}

/** Read one canonical outgoing dependency ref from the dataset's sparse span-row adjacency. */
function getDatasetSpanOutgoingDependencyRef(
  dataset: Readonly<TraceDataset>,
  spanRef: SpanRef,
  dependencyOrdinal: number,
): number {
  const chunkIndex = getSpanRefChunkIndex(spanRef);
  const rowIndex = getSpanRefRowIndex(spanRef);
  const dependencyRef =
    dataset.outgoingDependencyAdjacency?.[chunkIndex]?.outgoingDependencyRefsBySpanRow[rowIndex]?.[
      dependencyOrdinal
    ];
  if (dependencyRef == null) {
    throw new Error(`Expected outgoing dependency ${dependencyOrdinal} for span ${spanRef}.`);
  }
  return dependencyRef;
}

/** Builds one linear parent chain with optional process-local sibling branches. */
function buildSimilarDurationChainFixture(params: {
  /** Primary span durations in canonical root-to-terminal dependency order. */
  readonly durations: readonly number[];
  /** Optional additional children attached to selected chain ancestors. */
  readonly branches?: readonly {
    /** Zero-based chain ancestor that owns the additional child dependency. */
    readonly parentIndex: number;
    /** Stable external span id and display name for the sibling. */
    readonly spanId: string;
    /** Primary duration assigned to the additional sibling span. */
    readonly durationMs: number;
    /** Optional canonical span-source value used by source-filter regressions. */
    readonly source?: string;
  }[];
}): {
  /** Immutable canonical dataset containing the chain and optional siblings. */
  readonly dataset: TraceDataset;
  /** Canonical span refs in root-to-terminal chain order. */
  readonly chainSpanRefs: readonly SpanRef[];
  /** Canonical span refs in optional sibling fixture order. */
  readonly branchSpanRefs: readonly SpanRef[];
} {
  const chainSpans = params.durations.map((durationMs, index) =>
    createBlockForProcess({
      spanId: `chain-${index}`,
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: index,
      endTimeMs: index + durationMs,
    }),
  );
  const branches = params.branches ?? [];
  const branchSpans = branches.map((branch) => {
    const startTimeMs = branch.parentIndex + 0.25;
    const span = createBlockForProcess({
      spanId: branch.spanId,
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs,
      endTimeMs: startTimeMs + branch.durationMs,
    });
    return branch.source ? { ...span, userData: { source: branch.source } } : span;
  });
  const chainDependencies = chainSpans
    .slice(1)
    .map((span, index) =>
      createSameProcessDependency(`chain-edge-${index}`, chainSpans[index]!.spanId, span.spanId, [
        'PARENT',
      ]),
    );
  const branchDependencies = branchSpans.map((span, index) =>
    createSameProcessDependency(
      `branch-edge-${index}`,
      chainSpans[branches[index]!.parentIndex]!.spanId,
      span.spanId,
      ['PARENT'],
    ),
  );
  const dataset = createTraceDatasetFromJSONTraceForTest(
    createGraphWithBlocks(
      [...chainSpans, ...branchSpans],
      [...chainDependencies, ...branchDependencies],
    ),
  );

  return {
    dataset,
    chainSpanRefs: chainSpans.map((_span, index) => getDatasetProcessSpanRefAtRow(dataset, index)),
    branchSpanRefs: branchSpans.map((_span, index) =>
      getDatasetProcessSpanRefAtRow(dataset, chainSpans.length + index),
    ),
  };
}

/** Build a local topology-contraction candidate with one incident cross-process dependency. */
function buildCrossProcessTopologyDataset(params: {
  /** Local span that would otherwise be hidden by the corresponding topology rule. */
  readonly candidate: 'child' | 'parent';
  /** Cross-process adjacency direction exercised by the topology protection assertion. */
  readonly dependencyDirection: 'incoming-parent' | 'outgoing-data';
}): TraceDataset {
  const parent = createBlockForProcess({
    spanId: 'local-parent',
    processId: 'rank-1',
    threadId: 'thread-1',
    startTimeMs: 0,
    endTimeMs: 10,
  });
  const child = createBlockForProcess({
    spanId: 'local-child',
    processId: 'rank-1',
    threadId: 'thread-1',
    startTimeMs: params.candidate === 'child' ? 1 : 0.1,
    endTimeMs: params.candidate === 'child' ? 2 : 10.1,
  });
  const remote = createBlockForProcess({
    spanId: 'remote-span',
    processId: 'rank-2',
    threadId: 'thread-2',
    startTimeMs: 0,
    endTimeMs: 10,
  });
  const candidate = params.candidate === 'child' ? child : parent;
  const crossProcessDependency =
    params.dependencyDirection === 'incoming-parent'
      ? createCrossProcessDependency(
          'remote-parent',
          'remote-parent-endpoint',
          remote.spanId,
          candidate.spanId,
          1,
          0,
          'parent',
          ['PARENT'],
        )
      : createCrossProcessDependency(
          'outgoing-data',
          'outgoing-data-endpoint',
          candidate.spanId,
          remote.spanId,
          0,
          1,
          'send',
          ['DATA'],
        );

  return createTraceDatasetFromJSONTraceForTest(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-1',
          rankNum: 0,
          threadId: 'thread-1',
          spans: [parent, child],
          sameProcessDependencies: [
            createSameProcessDependency('local-parent-child', parent.spanId, child.spanId, [
              'PARENT',
            ]),
          ],
        }),
        createProcess({
          processId: 'rank-2',
          rankNum: 1,
          threadId: 'thread-2',
          spans: [remote],
        }),
      ],
      [crossProcessDependency],
      { name: 'cross-process-topology-candidate' },
    ),
  );
}

/** Build one synthetic canonical dataset for view-snapshot assertions. */
function buildSyntheticDataset(params: {
  /** Number of process-scoped chunks in the generated dataset. */
  readonly processCount: number;
  /** Number of span rows in the generated dataset. */
  readonly rowCount: number;
  /** Optional global row stride whose names match the text-filter fixture name. */
  readonly textFilterMatchEvery?: number;
}): TraceDataset {
  const fixture = buildSyntheticArrowTraceFixture({
    identityKey: 'trace-view-snapshot-' + params.rowCount + '-' + params.processCount,
    processCount: params.processCount,
    rowCount: params.rowCount,
    textFilterMatchEvery: params.textFilterMatchEvery,
  });
  return buildTraceDatasetFromReadyTraceChunks({
    name: 'trace-view-snapshot',
    ...fixture.materializationInputs,
  });
}

/** Read one canonical process-local span ref from the first synthetic process table. */
function getDatasetProcessSpanRefAtRow(dataset: TraceDataset, rowIndex: number): SpanRef {
  const processSpanTable = Object.values(dataset.processSpanTableMap)[0];
  const spanRef = processSpanTable?.getChild('span_ref')?.get(rowIndex);
  if (typeof spanRef !== 'number') {
    throw new Error('Expected a process-local span ref at row ' + rowIndex + '.');
  }
  return spanRef as SpanRef;
}

/**
 * Return stable Arrow child vectors while a test observes direct versus checked row reads.
 *
 * Apache Arrow may return a fresh vector wrapper from each getChild call. Pinning the wrappers in
 * the test makes get spies observe the exact vectors consumed by TraceViewSnapshot.
 */
function bindStableTraceViewTestColumns(
  table: ArrowTraceSpanTable,
  columnNames: readonly string[],
): Record<string, { get(index: number): unknown }> {
  const originalGetChild = table.getChild.bind(table);
  const columns: Record<string, { get(index: number): unknown }> = {};
  for (const columnName of columnNames) {
    const column = originalGetChild(columnName as never);
    if (!column) {
      throw new Error('Expected Arrow test column ' + columnName + '.');
    }
    columns[columnName] = column;
  }
  vi.spyOn(table, 'getChild').mockImplementation(((columnName: string | number) =>
    typeof columnName === 'string' && columns[columnName]
      ? columns[columnName]
      : originalGetChild(columnName as never)) as typeof table.getChild);
  return columns;
}

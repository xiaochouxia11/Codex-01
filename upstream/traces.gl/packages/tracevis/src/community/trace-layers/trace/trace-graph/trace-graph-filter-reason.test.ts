import { describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import { buildTraceViewSnapshot } from '../trace-view-snapshot';
import { TraceGraph } from './trace-graph';
import {
  createBlockForProcess,
  createDatasetTraceGraphRuntimeSourceForTest,
  createGraphWithBlocks,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
  createTraceDatasetFromJSONTraceForTest,
} from './trace-graph-test-fixtures';
import {
  TRACE_SPAN_FILTER_MASK_DURATION,
  TRACE_SPAN_FILTER_MASK_NONE,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_SEARCH,
  TRACE_SPAN_FILTER_MASK_SOURCE,
  TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
  TRACE_SPAN_FILTER_MASK_TOPOLOGY,
} from './trace-graph-types';
import { encodeSpanRef } from './trace-id-encoder';

describe('TraceGraph span filter reasons', () => {
  it('treats span refs missing from the current graph as filtered with lookup availability', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceStore = {
      getSpanRefAvailability: vi.fn(() => 'outside-window' as const),
    };
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window' }),
    );
    const traceGraph = new TraceGraph(
      createDatasetTraceGraphRuntimeSourceForTest(traceDataset, traceStore),
    );

    expect(traceGraph.spanIsFiltered(spanRef)).toBe(true);
    expect(traceGraph.spanFilterReason(spanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: true,
      state: 'outside-window',
    });
    expect(traceStore.getSpanRefAvailability).toHaveBeenCalledWith(spanRef);
  });

  it('reports unknown for span refs missing from graphs without a trace store', () => {
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace([], [], { name: 'empty-plain-graph' }),
    );

    expect(traceGraph.spanFilterReason(encodeSpanRef(7, 3))).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: true,
      state: 'unknown',
    });
  });

  it('attributes hidden-process filters to outside-window Arrow rows by their process ref', () => {
    const hiddenSpan = createBlockForProcess({
      spanId: 'hidden-process-span',
      processId: 'rank-hidden',
      threadId: 'thread-hidden',
    });
    const visibleSpan = createBlockForProcess({
      spanId: 'visible-process-span',
      processId: 'rank-visible',
      threadId: 'thread-visible',
    });
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-hidden',
            rankNum: 0,
            threadId: 'thread-hidden',
            spans: [hiddenSpan],
          }),
          createProcess({
            processId: 'rank-visible',
            rankNum: 1,
            threadId: 'thread-visible',
            spans: [visibleSpan],
          }),
        ],
        [],
        { name: 'outside-window-hidden-process' },
      ),
    );
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, {
      getSpanRefAvailability: () => 'outside-window' as const,
    });
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        hiddenProcessIds: ['rank-hidden'],
      }),
    );
    const hiddenChunk = runtimeSource.traceDataset.chunks[0]!;
    const visibleChunk = runtimeSource.traceDataset.chunks[1]!;
    const missingSpanRef = encodeSpanRef(7, 3);

    expect(
      traceGraph.spanFilterReason(missingSpanRef, {
        spanName: hiddenSpan.name,
        spanTable: hiddenChunk.spanTable,
        spanTableRowIndex: 0,
      }),
    ).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      isFiltered: true,
      state: 'outside-window',
    });
    expect(
      traceGraph.spanFilterReason(missingSpanRef, {
        spanName: visibleSpan.name,
        spanTable: visibleChunk.spanTable,
        spanTableRowIndex: 0,
      }),
    ).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: true,
      state: 'outside-window',
    });
    expect(
      traceGraph.spanFilterReason(missingSpanRef, {
        spanName: 'unknown-process-span',
      }),
    ).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: true,
      state: 'outside-window',
    });
  });

  it('reuses snapshot-owned regex matchers for repeated and rebound missing-row provenance', () => {
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'outside-window-snapshot-owned-regex' }),
    );
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, {
      getSpanRefAvailability: () => 'outside-window' as const,
    });
    const snapshot = buildTraceViewSnapshot(runtimeSource.traceDataset, {
      spanFilters: ['/^hidden/'],
    });
    const regexMatcher = snapshot.compiledSpanFilterPlan.regexMatchers[0]!;
    const matcherTest = vi.spyOn(regexMatcher, 'test');
    const traceGraph = new TraceGraph(runtimeSource, snapshot);
    const missingSpanRef = encodeSpanRef(7, 3);
    const missingSpanInput = { spanName: 'hidden-target' };

    expect(traceGraph.spanFilterReason(missingSpanRef, missingSpanInput).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
    expect(traceGraph.spanFilterReason(missingSpanRef, missingSpanInput).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
    expect(matcherTest).toHaveBeenCalledTimes(2);

    const reboundGraph = traceGraph.withTraceViewSnapshot({ ...snapshot });

    expect(reboundGraph.traceViewSnapshot.compiledSpanFilterPlan).toBe(
      snapshot.compiledSpanFilterPlan,
    );
    expect(reboundGraph.spanFilterReason(missingSpanRef, missingSpanInput).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
    expect(matcherTest).toHaveBeenCalledTimes(3);
  });

  it('rebinds loaded span visibility and provenance to each current snapshot', () => {
    const alphaSpan = createBlockForProcess({
      spanId: 'alpha-target',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const betaSpan = createBlockForProcess({
      spanId: 'beta-target',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([alphaSpan, betaSpan], []),
    );
    const unfilteredGraph = new TraceGraph({ traceDataset });
    const alphaSpanRef = unfilteredGraph.getSpanRefById(alphaSpan.spanId)!;
    const betaSpanRef = unfilteredGraph.getSpanRefById(betaSpan.spanId)!;
    const processRef = unfilteredGraph.getVisibleProcessRefs()[0]!;

    expect(unfilteredGraph.hasActiveSpanFilter()).toBe(false);
    expect(unfilteredGraph.spanFilterReason(alphaSpanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: false,
      state: 'visible',
    });
    expect(Array.from(unfilteredGraph.iterateVisibleSpanRefsByProcess(processRef))).toEqual([
      alphaSpanRef,
      betaSpanRef,
    ]);

    const alphaFilteredGraph = unfilteredGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(traceDataset, { spanFilters: ['alpha-target'] }),
    );

    expect(alphaFilteredGraph.hasActiveSpanFilter()).toBe(true);
    expect(alphaFilteredGraph.spanIsFiltered(alphaSpanRef)).toBe(true);
    expect(alphaFilteredGraph.spanIsFiltered(betaSpanRef)).toBe(false);
    expect(alphaFilteredGraph.spanFilterReason(alphaSpanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      isFiltered: true,
      state: 'filtered',
    });
    expect(Array.from(alphaFilteredGraph.iterateVisibleSpanRefsByProcess(processRef))).toEqual([
      betaSpanRef,
    ]);

    const betaFilteredGraph = alphaFilteredGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(traceDataset, { spanFilters: ['beta-target'] }),
    );

    expect(betaFilteredGraph.hasActiveSpanFilter()).toBe(true);
    expect(betaFilteredGraph.spanIsFiltered(alphaSpanRef)).toBe(false);
    expect(betaFilteredGraph.spanIsFiltered(betaSpanRef)).toBe(true);
    expect(betaFilteredGraph.spanFilterReason(alphaSpanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: false,
      state: 'visible',
    });
    expect(betaFilteredGraph.spanFilterReason(betaSpanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      isFiltered: true,
      state: 'filtered',
    });
    expect(Array.from(betaFilteredGraph.iterateVisibleSpanRefsByProcess(processRef))).toEqual([
      alphaSpanRef,
    ]);

    const reboundUnfilteredGraph = betaFilteredGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(traceDataset),
    );

    expect(reboundUnfilteredGraph.hasActiveSpanFilter()).toBe(false);
    expect(reboundUnfilteredGraph.spanIsFiltered(alphaSpanRef)).toBe(false);
    expect(reboundUnfilteredGraph.spanIsFiltered(betaSpanRef)).toBe(false);
    expect(reboundUnfilteredGraph.spanFilterReason(betaSpanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: false,
      state: 'visible',
    });
    expect(Array.from(reboundUnfilteredGraph.iterateVisibleSpanRefsByProcess(processRef))).toEqual([
      alphaSpanRef,
      betaSpanRef,
    ]);
  });

  it('rebinds outside-window name and source provenance to the current snapshot', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceStore = {
      getSpanRefAvailability: vi.fn(() => 'outside-window' as const),
    };
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-rebound-filters' }),
    );
    const unfilteredGraph = new TraceGraph(
      createDatasetTraceGraphRuntimeSourceForTest(traceDataset, traceStore),
    );
    const missingSpanInput = {
      spanName: 'hidden-target',
      source: 'projects/runtime/runtime-crates/runtime/invoke.rs',
    };

    expect(unfilteredGraph.hasActiveSpanFilter()).toBe(false);
    expect(unfilteredGraph.spanFilterReason(spanRef, missingSpanInput)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: true,
      state: 'outside-window',
    });

    const nameFilteredGraph = unfilteredGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(unfilteredGraph.traceDataset, { spanFilters: ['hidden-target'] }),
    );

    expect(nameFilteredGraph.hasActiveSpanFilter()).toBe(true);
    expect(nameFilteredGraph.spanFilterReason(spanRef, missingSpanInput)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      isFiltered: true,
      state: 'outside-window',
    });
    expect(nameFilteredGraph.spanFilterReason(spanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: true,
      state: 'outside-window',
    });

    const sourceFilteredGraph = nameFilteredGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(nameFilteredGraph.traceDataset, {
        spanFilters: ['projects/runtime'],
      }),
    );

    expect(sourceFilteredGraph.hasActiveSpanFilter()).toBe(true);
    expect(sourceFilteredGraph.spanFilterReason(spanRef, missingSpanInput)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_SOURCE,
      isFiltered: true,
      state: 'outside-window',
    });

    const reboundUnfilteredGraph = sourceFilteredGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(sourceFilteredGraph.traceDataset),
    );

    expect(reboundUnfilteredGraph.hasActiveSpanFilter()).toBe(false);
    expect(reboundUnfilteredGraph.spanFilterReason(spanRef, missingSpanInput)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      isFiltered: true,
      state: 'outside-window',
    });
    expect(traceStore.getSpanRefAvailability).toHaveBeenCalledWith(spanRef);
  });

  it('attributes snapshot-owned source filters for rows missing from the current graph', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceStore = {
      getSpanRefAvailability: vi.fn(() => 'outside-window' as const),
    };
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-filters' }),
    );
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, traceStore);
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        spanFilters: ['projects/runtime'],
      }),
    );

    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'hidden-target',
        source: 'projects/runtime/runtime-crates/runtime/invoke.rs',
      }),
    ).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_SOURCE,
      isFiltered: true,
      state: 'outside-window',
    });
  });

  it('attributes selected-timing duration filters to store-backed missing rows', () => {
    const missingSpan = createBlockForProcess({
      spanId: 'short-missing-span',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 0,
      endTimeMs: 20,
    });
    missingSpan.timings.p50 = {
      status: 'finished',
      startTimeMs: 1,
      endTimeMs: 3,
      durationMs: 2,
      durationMsAsString: '2ms',
    };
    const missingSpanDataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([missingSpan], []),
    );
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-duration-filter' }),
    );
    const spanRef = encodeSpanRef(7, 3);
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, {
      getSpanRefAvailability: () => 'outside-window' as const,
    });
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        durationSpanFilter: { timingKey: 'p50', minDurationMs: 5 },
      }),
    );
    const missingChunk = missingSpanDataset.chunks[0]!;

    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: missingSpan.name,
        spanTable: missingChunk.spanTable,
        spanSidecarTable: missingChunk.spanSidecarTable,
        spanTableRowIndex: 0,
      }),
    ).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_DURATION,
      isFiltered: true,
      state: 'outside-window',
    });
  });

  it('reports topology-only snapshot filters through graph visibility and navigation', () => {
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
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [parent, child],
        [createSameProcessDependency('parent-child', parent.spanId, child.spanId, ['PARENT'])],
      ),
    );
    const traceGraph = new TraceGraph(
      { traceDataset },
      buildTraceViewSnapshot(traceDataset, {
        overlappingParentSpanFilter: { maxChildDurationMs: 2 },
      }),
    );
    const parentSpanRef = traceGraph.getSpanRefById(parent.spanId);
    const childSpanRef = traceGraph.getSpanRefById(child.spanId);

    expect(parentSpanRef).not.toBeNull();
    expect(childSpanRef).not.toBeNull();
    expect(traceGraph.hasActiveSpanFilter()).toBe(true);
    expect(traceGraph.spanIsFiltered(parentSpanRef!)).toBe(false);
    expect(traceGraph.spanIsFiltered(childSpanRef!)).toBe(true);
    expect(traceGraph.spanFilterReason(childSpanRef!)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_TOPOLOGY,
      isFiltered: true,
      state: 'filtered',
    });
    expect(traceGraph.getTraceSpanFilterNavigation(childSpanRef!)).toMatchObject({
      filterMask: TRACE_SPAN_FILTER_MASK_TOPOLOGY,
      visibleAncestorSpanRef: parentSpanRef,
    });
  });

  it('keeps rich-text and exact-id matches while attributing unmatched search filters', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-search-filters' }),
    );
    const traceStore = { getSpanRefAvailability: () => 'outside-window' as const };
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, traceStore);
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        spanSearchFilters: ['important keyword', 'external-id-1'],
      }),
    );

    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        spanSearchText: 'ordinary\nsource.py\nimportant keyword\nworker\nthread',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        externalSpanId: 'external-id-1',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        spanSearchText: 'ordinary\nsource.py\nother keyword\nworker\nthread',
        externalSpanId: 'external-id-2',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
  });

  it('keeps name-scoped missing-row provenance off metadata while retaining exact ids', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-name-scoped-search-filters' }),
    );
    const traceStore = { getSpanRefAvailability: () => 'outside-window' as const };
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, traceStore);
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        spanSearchFilters: ['important keyword', 'External:Case', '/^worker$/i'],
        spanSearchScope: 'name',
      }),
    );

    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        source: 'important keyword',
        spanSearchText: 'ordinary\nimportant keyword\nother\nworker\nthread',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'An Important Keyword span',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'WORKER',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        externalSpanId: 'External:Case',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        externalSpanId: 'external:case',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
  });

  it('unions legacy and independently scoped outside-window inclusion queries', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-scoped-search-filters' }),
    );
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, {
      getSpanRefAvailability: () => 'outside-window' as const,
    });
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        spanSearchFilters: ['legacy-worker'],
        spanSearchScope: 'name',
        scopedSpanSearchFilters: [
          { query: 'metadata-token', searchScope: 'all-fields' },
          { query: 'name-token', searchScope: 'name' },
          { query: '/^regex-worker$/i', searchScope: 'name' },
        ],
      }),
    );

    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        spanSearchText: 'ordinary\nmetadata-token\nworker\nthread',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        source: 'name-token',
        spanSearchText: 'ordinary\nname-token\nworker\nthread',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'a legacy-worker span',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'REGEX-WORKER',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        externalSpanId: 'name-token',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
  });

  it('attributes independently scoped outside-window custom exclusions', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-excluded-search-filters' }),
    );
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, {
      getSpanRefAvailability: () => 'outside-window' as const,
    });
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        scopedSpanSearchFilters: [{ query: 'keep', searchScope: 'name' }],
        excludedSpanSearchFilters: [
          { query: 'secret', searchScope: 'name' },
          { query: 'internal.py', searchScope: 'all-fields' },
          { query: '/^private$/i', searchScope: 'name' },
        ],
      }),
    );

    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'keep visible',
        source: 'secret.py',
        spanSearchText: 'keep visible\nsecret.py\nworker\nthread',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'keep secret',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'keep visible',
        source: 'internal.py',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'keep visible',
        externalSpanId: 'secret',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'PRIVATE',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
  });

  it('unions runtime-prefix and scoped inclusion provenance for outside-window spans', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-runtime-inclusion-filters' }),
    );
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, {
      getSpanRefAvailability: () => 'outside-window' as const,
    });
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        includedSpanFilters: ['runtime.', '/^worker-/i', 'packages/runtime/'],
        scopedSpanSearchFilters: [{ query: 'custom-hit', searchScope: 'name' }],
        spanSearchFilters: ['legacy-hit'],
        excludedSpanSearchFilters: [{ query: 'blocked', searchScope: 'all-fields' }],
      }),
    );

    expect(traceGraph.spanFilterReason(spanRef, { spanName: 'runtime.execute' }).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(traceGraph.spanFilterReason(spanRef, { spanName: 'WORKER-step' }).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'ordinary',
        source: 'packages/runtime/invoke.py',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_NONE);
    expect(traceGraph.spanFilterReason(spanRef, { spanName: 'a custom-hit span' }).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(traceGraph.spanFilterReason(spanRef, { spanName: 'a legacy-hit span' }).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(traceGraph.spanFilterReason(spanRef, { spanName: 'runtime.blocked' }).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_SEARCH,
    );
    expect(
      traceGraph.spanFilterReason(spanRef, {
        spanName: 'runtime.execute',
        source: 'blocked.py',
      }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
    expect(traceGraph.spanFilterReason(spanRef, { spanName: 'ordinary' }).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_SEARCH,
    );
  });

  it('rebinds scoped, excluded, and runtime outside-window provenance to each snapshot', () => {
    const spanRef = encodeSpanRef(7, 3);
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'empty-window-with-rebound-scoped-filters' }),
    );
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, {
      getSpanRefAvailability: () => 'outside-window' as const,
    });
    const missingSpanInput = {
      spanName: 'ordinary',
      source: 'packages/runtime/needle.py',
    };
    const nameScopedGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        scopedSpanSearchFilters: [{ query: 'needle', searchScope: 'name' }],
      }),
    );

    expect(nameScopedGraph.spanFilterReason(spanRef, missingSpanInput).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_SEARCH,
    );

    const deepScopedGraph = nameScopedGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        scopedSpanSearchFilters: [{ query: 'needle', searchScope: 'all-fields' }],
      }),
    );
    expect(deepScopedGraph.spanFilterReason(spanRef, missingSpanInput).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );

    const excludedGraph = deepScopedGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        excludedSpanSearchFilters: [{ query: 'needle', searchScope: 'all-fields' }],
      }),
    );
    expect(excludedGraph.spanFilterReason(spanRef, missingSpanInput).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_SEARCH,
    );

    const runtimeIncludedGraph = excludedGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(runtimeSource.traceDataset, {
        includedSpanFilters: ['packages/runtime/'],
      }),
    );
    expect(runtimeIncludedGraph.spanFilterReason(spanRef, missingSpanInput).filterMask).toBe(
      TRACE_SPAN_FILTER_MASK_NONE,
    );
    expect(
      runtimeIncludedGraph.spanFilterReason(spanRef, { spanName: 'unrelated' }).filterMask,
    ).toBe(TRACE_SPAN_FILTER_MASK_SEARCH);
  });

  it('activates graph visibility for scoped, excluded, and runtime-only filters', () => {
    const alphaSpan = createBlockForProcess({
      spanId: 'alpha-target',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const betaSpan = createBlockForProcess({
      spanId: 'beta-target',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const traceDataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([alphaSpan, betaSpan], []),
    );
    const cases = [
      {
        options: { scopedSpanSearchFilters: [{ query: 'alpha', searchScope: 'name' as const }] },
        visibleSpanId: alphaSpan.spanId,
        hiddenSpanId: betaSpan.spanId,
      },
      {
        options: { excludedSpanSearchFilters: [{ query: 'alpha', searchScope: 'name' as const }] },
        visibleSpanId: betaSpan.spanId,
        hiddenSpanId: alphaSpan.spanId,
      },
      {
        options: { includedSpanFilters: ['alpha'] },
        visibleSpanId: alphaSpan.spanId,
        hiddenSpanId: betaSpan.spanId,
      },
    ];

    for (const { options, visibleSpanId, hiddenSpanId } of cases) {
      const traceGraph = new TraceGraph(
        { traceDataset },
        buildTraceViewSnapshot(traceDataset, options),
      );
      const visibleSpanRef = traceGraph.getSpanRefById(visibleSpanId)!;
      const hiddenSpanRef = traceGraph.getSpanRefById(hiddenSpanId)!;

      expect(traceGraph.hasActiveSpanFilter()).toBe(true);
      expect(traceGraph.spanIsFiltered(visibleSpanRef)).toBe(false);
      expect(traceGraph.spanIsFiltered(hiddenSpanRef)).toBe(true);
      expect(traceGraph.spanFilterReason(hiddenSpanRef)).toEqual({
        filterMask: TRACE_SPAN_FILTER_MASK_SEARCH,
        isFiltered: true,
        state: 'filtered',
      });
      expect(
        Array.from(
          traceGraph.iterateVisibleSpanRefsByProcess(traceGraph.getVisibleProcessRefs()[0]!),
        ),
      ).toEqual([visibleSpanRef]);
    }
  });

  it('keeps explicitly empty inclusion mode active for loaded and outside-window spans', () => {
    const span = createBlockForProcess({
      spanId: 'hidden-by-empty-inclusion',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const traceDataset = createTraceDatasetFromJSONTraceForTest(createGraphWithBlocks([span], []));
    const runtimeSource = createDatasetTraceGraphRuntimeSourceForTest(traceDataset, {
      getSpanRefAvailability: () => 'outside-window' as const,
    });
    const traceGraph = new TraceGraph(
      runtimeSource,
      buildTraceViewSnapshot(runtimeSource.traceDataset, { spanSearchInclusionActive: true }),
    );
    const spanRef = traceGraph.getSpanRefById(span.spanId)!;

    expect(traceGraph.hasActiveSpanFilter()).toBe(true);
    expect(traceGraph.spanIsFiltered(spanRef)).toBe(true);
    expect(traceGraph.spanFilterReason(spanRef)).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_SEARCH,
      isFiltered: true,
      state: 'filtered',
    });
    expect(
      Array.from(
        traceGraph.iterateVisibleSpanRefsByProcess(traceGraph.getVisibleProcessRefs()[0]!),
      ),
    ).toEqual([]);
    expect(
      traceGraph.spanFilterReason(encodeSpanRef(7, 3), { spanName: 'outside-window-span' }),
    ).toEqual({
      filterMask: TRACE_SPAN_FILTER_MASK_SEARCH,
      isFiltered: true,
      state: 'outside-window',
    });

    const restoredGraph = traceGraph.withTraceViewSnapshot(
      buildTraceViewSnapshot(runtimeSource.traceDataset),
    );
    expect(restoredGraph.hasActiveSpanFilter()).toBe(false);
    expect(restoredGraph.spanIsFiltered(spanRef)).toBe(false);
  });
});

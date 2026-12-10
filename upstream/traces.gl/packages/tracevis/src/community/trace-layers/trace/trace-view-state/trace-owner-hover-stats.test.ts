import { describe, expect, it, vi } from 'vitest';

import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
} from '../test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
  getSpanRefRowIndex,
} from '../trace-graph/trace-id-encoder';
import { buildTraceLayout } from '../trace-layout/trace-geometry-layout';
import { buildTraceViewSnapshot } from '../trace-view-snapshot';
import { buildTracePreparedOwnerHoverStats } from './trace-owner-hover-stats';
import { buildTracePreparedProcessRows } from './trace-prepared-scene';
import { buildTraceDenseSpanRefSource } from './trace-ref-source';
import { DEFAULT_VIS_SETTINGS } from './trace-view-settings';

import type { ThreadRef } from '../trace-graph/trace-id-encoder';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { SpanRef } from '../trace-graph/trace-types';
import type { TraceLayout } from '../trace-layout/trace-layout';
import type { TracePreparedProcessRow } from './trace-prepared-scene';

const OWNER_HOVER_TRACE_SETTINGS = {
  ...DEFAULT_VIS_SETTINGS,
  showDependencies: true,
  showCrossProcessDependencies: false,
  sameProcessDependencyMode: 'all',
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
} satisfies TraceVisSettings;

describe('buildTracePreparedOwnerHoverStats', () => {
  it('shares exact single-thread summaries and one component attribute path', () => {
    const fixture = createOwnerHoverStatsFixture({
      includeComponentAttribute: true,
      spans: [
        { name: 'api-first', component: ' api ', durationMs: 2 },
        { name: 'api-second', component: 'api', durationMs: 3 },
        { name: 'cache', component: 'cache', durationMs: 4 },
        { name: 'queue', component: 'queue', durationMs: 9 },
        { name: 'zeta', component: 'zeta', durationMs: 1 },
      ],
    });

    const result = buildTracePreparedOwnerHoverStats(fixture.params);
    const processSummary = result.byProcessRef.get(fixture.processRef);
    const threadSummary = result.byThreadRef.get(fixture.threadRef);

    expect(processSummary).toBe(threadSummary);
    expect(processSummary).toEqual({
      processName: 'Rank zero',
      laneCount: 1,
      spanCount: 5,
      topComponents: [
        { name: 'api', spanCount: 2 },
        { name: 'cache', spanCount: 1 },
        { name: 'queue', spanCount: 1 },
      ],
      longestSpan: {
        spanRef: encodeSpanRef(0, 3),
        name: 'queue',
        durationMs: 9,
      },
    });

    const componentAttributePath = fixture.graph.hasSpanAttribute.mock.calls[0]?.[0];
    expect(fixture.graph.getSpanAttribute).toHaveBeenCalledTimes(5);
    for (const [, path] of fixture.graph.getSpanAttribute.mock.calls) {
      expect(path).toBe(componentAttributePath);
    }
  });

  it('does not sort losing high-cardinality components after retaining three winners', () => {
    const fixture = createOwnerHoverStatsFixture({
      spans: [
        { name: 'alpha', durationMs: 1 },
        { name: 'beta', durationMs: 2 },
        { name: 'gamma', durationMs: 3 },
        ...Array.from({ length: 96 }, (_, index) => ({
          name: `zeta-${String(index).padStart(3, '0')}`,
          durationMs: index,
        })),
      ],
    });
    const arraySort = vi.spyOn(Array.prototype, 'sort');
    let sortCallCount = 0;
    let result: ReturnType<typeof buildTracePreparedOwnerHoverStats>;
    try {
      result = buildTracePreparedOwnerHoverStats(fixture.params);
      sortCallCount = arraySort.mock.calls.length;
    } finally {
      arraySort.mockRestore();
    }

    expect(sortCallCount).toBe(3);
    expect(result.byProcessRef.get(fixture.processRef)?.topComponents).toEqual([
      { name: 'alpha', spanCount: 1 },
      { name: 'beta', spanCount: 1 },
      { name: 'gamma', spanCount: 1 },
    ]);
    expect(result.byProcessRef.get(fixture.processRef)).toBe(
      result.byThreadRef.get(fixture.threadRef),
    );
  });

  it('admits a late frequent component and ranks equal counts by the existing locale order', () => {
    const fixture = createOwnerHoverStatsFixture({
      spans: [
        { name: 'zeta', durationMs: 1 },
        { name: '2', durationMs: 2 },
        { name: '10', durationMs: 3 },
        ...Array.from({ length: 12 }, (_, index) => ({
          name: `other-${index}`,
          durationMs: index,
        })),
        { name: 'winner', durationMs: 20 },
        { name: 'winner', durationMs: 21 },
        { name: 'winner', durationMs: 22 },
        { name: 'zeta', durationMs: 23 },
        { name: 'zeta', durationMs: 24 },
      ],
    });

    const result = buildTracePreparedOwnerHoverStats(fixture.params);

    expect(result.byProcessRef.get(fixture.processRef)?.topComponents).toEqual([
      { name: 'winner', spanCount: 3 },
      { name: 'zeta', spanCount: 3 },
      { name: '10', spanCount: 1 },
    ]);
    expect(result.byProcessRef.get(fixture.processRef)?.longestSpan).toMatchObject({
      name: 'zeta',
      durationMs: 24,
    });
  });

  it.each([
    { firstEquivalent: 'é', secondEquivalent: 'e\u0301' },
    { firstEquivalent: 'e\u0301', secondEquivalent: 'é' },
    { firstEquivalent: 'Å', secondEquivalent: 'A\u030A' },
    { firstEquivalent: 'A\u030A', secondEquivalent: 'Å' },
  ])(
    'preserves the first inserted Unicode component when $firstEquivalent collates equally',
    ({ firstEquivalent, secondEquivalent }) => {
      const fixture = createOwnerHoverStatsFixture({
        spans: [
          { name: '0', durationMs: 1 },
          { name: '1', durationMs: 2 },
          { name: firstEquivalent, durationMs: 3 },
          { name: secondEquivalent, durationMs: 4 },
          { name: 'zeta', durationMs: 5 },
        ],
      });

      const result = buildTracePreparedOwnerHoverStats(fixture.params);

      expect(firstEquivalent.localeCompare(secondEquivalent)).toBe(0);
      expect(result.byProcessRef.get(fixture.processRef)?.topComponents).toEqual([
        { name: '0', spanCount: 1 },
        { name: '1', spanCount: 1 },
        { name: firstEquivalent, spanCount: 1 },
      ]);
    },
  );

  it('preserves trimmed component labels, Unicode ties, and blank-component name fallback', () => {
    const fixture = createOwnerHoverStatsFixture({
      includeComponentAttribute: true,
      spans: [
        { name: 'first-api', component: ' api ', durationMs: 1 },
        { name: 'second-api', component: 'api', durationMs: 2 },
        { name: 'fallback', component: '   ', durationMs: 3 },
        { name: 'unicode-first', component: ' 最後 ', durationMs: 4 },
        { name: 'emoji-first', component: ' 😀 ', durationMs: 5 },
      ],
    });

    const result = buildTracePreparedOwnerHoverStats(fixture.params);

    expect(result.byProcessRef.get(fixture.processRef)?.topComponents).toEqual([
      { name: 'api', spanCount: 2 },
      { name: '😀', spanCount: 1 },
      { name: 'fallback', spanCount: 1 },
    ]);
  });

  it('keeps bounded process and thread component winners independent for orphan spans', () => {
    const fixture = createOwnerHoverStatsFixture({
      processLaneCount: 2,
      threadLaneCount: 1,
      spans: [
        ...Array.from({ length: 4 }, (_, index) => ({
          name: 'orphan-winner',
          durationMs: 10 + index,
          threadRef: null,
        })),
        ...Array.from({ length: 3 }, (_, index) => ({
          name: 'thread-winner',
          durationMs: 20 + index,
        })),
        { name: 'thread-second', durationMs: 30 },
        { name: 'thread-second', durationMs: 31 },
        { name: 'thread-third', durationMs: 32 },
      ],
    });

    const result = buildTracePreparedOwnerHoverStats(fixture.params);

    expect(result.byProcessRef.get(fixture.processRef)?.topComponents).toEqual([
      { name: 'orphan-winner', spanCount: 4 },
      { name: 'thread-winner', spanCount: 3 },
      { name: 'thread-second', spanCount: 2 },
    ]);
    expect(result.byThreadRef.get(fixture.threadRef)?.topComponents).toEqual([
      { name: 'thread-winner', spanCount: 3 },
      { name: 'thread-second', spanCount: 2 },
      { name: 'thread-third', spanCount: 1 },
    ]);
  });

  it('keeps summaries independent when single-thread lane totals differ', () => {
    const fixture = createOwnerHoverStatsFixture({
      processLaneCount: 4,
      threadLaneCount: 1,
      spans: [{ name: 'operation', durationMs: 7 }],
    });

    const result = buildTracePreparedOwnerHoverStats(fixture.params);
    const processSummary = result.byProcessRef.get(fixture.processRef);
    const threadSummary = result.byThreadRef.get(fixture.threadRef);

    expect(processSummary).not.toBe(threadSummary);
    expect(processSummary).toMatchObject({ laneCount: 4, spanCount: 1 });
    expect(threadSummary).toMatchObject({ laneCount: 1, spanCount: 1 });
  });

  it('detaches a shared thread exactly when a span has no matching owner', () => {
    const fixture = createOwnerHoverStatsFixture({
      spans: [
        { name: 'first', durationMs: 3 },
        { name: 'orphan', durationMs: 99, threadRef: null },
        { name: 'last', durationMs: 7 },
      ],
    });

    const result = buildTracePreparedOwnerHoverStats(fixture.params);
    const processSummary = result.byProcessRef.get(fixture.processRef);
    const threadSummary = result.byThreadRef.get(fixture.threadRef);

    expect(processSummary).not.toBe(threadSummary);
    expect(processSummary).toMatchObject({
      spanCount: 3,
      longestSpan: { name: 'orphan', durationMs: 99 },
      topComponents: [
        { name: 'first', spanCount: 1 },
        { name: 'last', spanCount: 1 },
        { name: 'orphan', spanCount: 1 },
      ],
    });
    expect(threadSummary).toMatchObject({
      spanCount: 2,
      longestSpan: { name: 'last', durationMs: 7 },
      topComponents: [
        { name: 'first', spanCount: 1 },
        { name: 'last', spanCount: 1 },
      ],
    });
  });

  it('streams borrowed visibility masks without restarting dense random access per visible span', () => {
    const fixture = createOwnerHoverStatsFixture({
      spans: [
        { name: 'first', durationMs: 3 },
        { name: 'hidden', durationMs: 99 },
        { name: 'longest', durationMs: 9 },
        { name: 'also-hidden', durationMs: 100 },
        { name: 'last', durationMs: 5 },
      ],
    });
    const filterMaskByRow = new Uint8Array([0, 1, 0, 1, 0]);
    const denseSource = buildTraceDenseSpanRefSource([
      { chunkIndex: 0, rowStart: 0, rowCount: filterMaskByRow.length, filterMaskByRow },
    ]);
    const randomAccess = vi.fn((_index: number): SpanRef | undefined => {
      throw new Error('Owner hover summaries must stream masked dense span refs.');
    });
    const source = {
      length: denseSource.length,
      denseRanges: denseSource.denseRanges,
      at: randomAccess,
      [Symbol.iterator]: denseSource[Symbol.iterator].bind(denseSource),
    };
    const previousRow = fixture.params.rows[0];
    if (!previousRow?.binaryBlockData) {
      throw new Error('Expected one prepared process span source.');
    }

    const result = buildTracePreparedOwnerHoverStats({
      ...fixture.params,
      rows: [
        {
          ...previousRow,
          binaryBlockData: { ...previousRow.binaryBlockData, spans: source },
        },
      ],
    });

    expect(randomAccess).not.toHaveBeenCalled();
    expect(fixture.graph.getSpanName.mock.calls.map(([spanRef]) => spanRef)).toEqual([
      encodeSpanRef(0, 0),
      encodeSpanRef(0, 2),
      encodeSpanRef(0, 4),
    ]);
    expect(result.byProcessRef.get(fixture.processRef)).toBe(
      result.byThreadRef.get(fixture.threadRef),
    );
    expect(result.byProcessRef.get(fixture.processRef)).toMatchObject({
      spanCount: 3,
      longestSpan: { spanRef: encodeSpanRef(0, 2), name: 'longest', durationMs: 9 },
      topComponents: [
        { name: 'first', spanCount: 1 },
        { name: 'last', spanCount: 1 },
        { name: 'longest', spanCount: 1 },
      ],
    });
  });

  it('borrows each dense chunk scalar vector once and matches checked owner summaries', () => {
    const { graph, layout, rows } = createArrowOwnerHoverStatsFixture();
    const expected = buildTracePreparedOwnerHoverStats({
      graph,
      layout,
      rows: withoutDenseOwnerHoverScalarSources(rows),
    });
    const spanNameRead = vi.spyOn(graph, 'getSpanName');
    const durationRead = vi.spyOn(graph, 'getSpanDurationMs');
    const threadRead = vi.spyOn(graph, 'getThreadRefBySpanRef');
    const spanColumnReads = graph.chunks.map((chunk) => vi.spyOn(chunk.spanTable, 'getChild'));
    const spanRowCountReads = graph.chunks.map((chunk) =>
      vi.spyOn(chunk.spanTable, 'numRows', 'get'),
    );
    vi.spyOn(graph, 'hasSpanAttribute').mockReturnValue(false);

    const actual = buildTracePreparedOwnerHoverStats({ graph, layout, rows });

    expect(actual).toEqual(expected);
    expect(actual.byProcessRef.size).toBe(3);
    expect(actual.byThreadRef.size).toBe(6);
    expect(spanNameRead).not.toHaveBeenCalled();
    expect(durationRead).not.toHaveBeenCalled();
    expect(threadRead).not.toHaveBeenCalled();
    for (const columnRead of spanColumnReads) {
      expect(columnRead.mock.calls).toEqual([['name'], ['duration_ms']]);
    }
    for (const rowCountRead of spanRowCountReads) {
      expect(rowCountRead).toHaveBeenCalledOnce();
    }
  });

  it('preserves masked sparse chunks, reordered owners, and declared component attributes', () => {
    const { graph, layout, rows } = createArrowOwnerHoverStatsFixture({
      filtered: true,
      sparse: true,
    });
    const reorderedRows = [...rows].reverse();
    vi.spyOn(graph, 'hasSpanAttribute').mockReturnValue(true);
    const componentRead = vi
      .spyOn(graph, 'getSpanAttribute')
      .mockImplementation((spanRef) => (getSpanRefRowIndex(spanRef) % 2 === 0 ? ' api ' : 'cache'));
    const expected = buildTracePreparedOwnerHoverStats({
      graph,
      layout,
      rows: withoutDenseOwnerHoverScalarSources(reorderedRows),
    });
    const visibleSpanCount = reorderedRows.reduce(
      (count, row) => count + (row.binaryBlockData?.spans.length ?? 0),
      0,
    );
    componentRead.mockClear();
    const spanNameRead = vi.spyOn(graph, 'getSpanName');
    const durationRead = vi.spyOn(graph, 'getSpanDurationMs');
    const threadRead = vi.spyOn(graph, 'getThreadRefBySpanRef');

    const actual = buildTracePreparedOwnerHoverStats({ graph, layout, rows: reorderedRows });

    expect(graph.chunks.map((chunk) => chunk.chunkIndex)).toEqual([1, 2]);
    expect(graph.traceViewSnapshot.filteredSpanCount).toBeGreaterThan(0);
    expect(actual).toEqual(expected);
    expect(componentRead).toHaveBeenCalledTimes(visibleSpanCount);
    expect(spanNameRead).not.toHaveBeenCalled();
    expect(durationRead).not.toHaveBeenCalled();
    expect(threadRead).not.toHaveBeenCalled();
    expect([...actual.byProcessRef.values()][0]?.topComponents).toContainEqual({
      name: 'api',
      spanCount: expect.any(Number),
    });
  });

  it('falls back exactly for a malformed thread owner without affecting neighboring rows', () => {
    const { graph, layout, rows } = createArrowOwnerHoverStatsFixture();
    const expected = buildTracePreparedOwnerHoverStats({ graph, layout, rows });
    const firstSpanRef = rows[0]?.binaryBlockData?.spans.at(0);
    if (firstSpanRef == null) {
      throw new Error('Expected one dense span ref for malformed thread ownership.');
    }
    const chunk = graph.getSpanChunkByRef(firstSpanRef);
    const threadColumn = chunk?.spanColumns.threadRef;
    if (!threadColumn) {
      throw new Error('Expected one borrowed runtime thread-ref column.');
    }
    const originalThreadRead = threadColumn.get.bind(threadColumn);
    vi.spyOn(threadColumn, 'get').mockImplementation((rowIndex) =>
      rowIndex === 0 ? encodeProcessThreadRef(99, 0) : originalThreadRead(rowIndex),
    );
    const spanNameRead = vi.spyOn(graph, 'getSpanName');
    const durationRead = vi.spyOn(graph, 'getSpanDurationMs');
    const threadRead = vi.spyOn(graph, 'getThreadRefBySpanRef');

    const actual = buildTracePreparedOwnerHoverStats({ graph, layout, rows });

    expect(actual).toEqual(expected);
    expect(spanNameRead).toHaveBeenCalledTimes(1);
    expect(durationRead).toHaveBeenCalledTimes(1);
    expect(threadRead).toHaveBeenCalledTimes(1);
    expect(threadRead).toHaveBeenCalledWith(firstSpanRef);
  });

  it('retains unchanged owner summaries without rereading their span rows', () => {
    const fixture = createOwnerHoverStatsFixture({
      spans: [
        { name: 'first', durationMs: 3 },
        { name: 'longest', durationMs: 9 },
      ],
    });
    const previousOwnerHoverStats = buildTracePreparedOwnerHoverStats(fixture.params);
    fixture.graph.getSpanName.mockClear();
    fixture.graph.getSpanDurationMs.mockClear();
    fixture.graph.getThreadRefBySpanRef.mockClear();

    const result = buildTracePreparedOwnerHoverStats({
      ...fixture.params,
      previousGraph: fixture.params.graph,
      previousOwnerHoverStats,
      changedProcessRefs: new Set(),
    });

    expect(result.byProcessRef.get(fixture.processRef)).toBe(
      previousOwnerHoverStats.byProcessRef.get(fixture.processRef),
    );
    expect(result.byThreadRef.get(fixture.threadRef)).toBe(
      previousOwnerHoverStats.byThreadRef.get(fixture.threadRef),
    );
    expect(fixture.graph.getSpanName).not.toHaveBeenCalled();
    expect(fixture.graph.getSpanDurationMs).not.toHaveBeenCalled();
    expect(fixture.graph.getThreadRefBySpanRef).not.toHaveBeenCalled();
  });

  it('rebuilds a process explicitly invalidated by the owning trace engine', () => {
    const fixture = createOwnerHoverStatsFixture({
      spans: [{ name: 'changed', durationMs: 5 }],
    });
    const previousOwnerHoverStats = buildTracePreparedOwnerHoverStats(fixture.params);
    fixture.graph.getSpanName.mockClear();

    const result = buildTracePreparedOwnerHoverStats({
      ...fixture.params,
      previousGraph: fixture.params.graph,
      previousOwnerHoverStats,
      changedProcessRefs: new Set([fixture.processRef]),
    });

    expect(result.byProcessRef.get(fixture.processRef)).not.toBe(
      previousOwnerHoverStats.byProcessRef.get(fixture.processRef),
    );
    expect(fixture.graph.getSpanName).toHaveBeenCalledTimes(1);
  });

  it('rebuilds unchanged owners when appending a graph changes component availability', () => {
    const previousFixture = createOwnerHoverStatsFixture({
      includeComponentAttribute: true,
      spans: [{ name: 'operation', component: 'api', durationMs: 5 }],
    });
    const previousOwnerHoverStats = buildTracePreparedOwnerHoverStats(previousFixture.params);
    const nextFixture = createOwnerHoverStatsFixture({
      spans: [{ name: 'operation', component: 'api', durationMs: 5 }],
    });

    const result = buildTracePreparedOwnerHoverStats({
      ...nextFixture.params,
      previousGraph: previousFixture.params.graph,
      previousOwnerHoverStats,
      changedProcessRefs: new Set(),
    });

    expect(result.byProcessRef.get(nextFixture.processRef)).not.toBe(
      previousOwnerHoverStats.byProcessRef.get(previousFixture.processRef),
    );
    expect(result.byProcessRef.get(nextFixture.processRef)?.topComponents).toEqual([
      { name: 'operation', spanCount: 1 },
    ]);
    expect(nextFixture.graph.getSpanName).toHaveBeenCalledTimes(1);
  });

  it('rebuilds unchanged owners when their process or thread lane totals change', () => {
    const previousFixture = createOwnerHoverStatsFixture({
      spans: [{ name: 'operation', durationMs: 5 }],
    });
    const previousOwnerHoverStats = buildTracePreparedOwnerHoverStats(previousFixture.params);
    const nextFixture = createOwnerHoverStatsFixture({
      processLaneCount: 3,
      threadLaneCount: 3,
      spans: [{ name: 'operation', durationMs: 5 }],
    });

    const result = buildTracePreparedOwnerHoverStats({
      ...nextFixture.params,
      previousGraph: previousFixture.params.graph,
      previousOwnerHoverStats,
      changedProcessRefs: new Set(),
    });

    expect(result.byProcessRef.get(nextFixture.processRef)).toMatchObject({ laneCount: 3 });
    expect(result.byThreadRef.get(nextFixture.threadRef)).toMatchObject({ laneCount: 3 });
    expect(nextFixture.graph.getSpanName).toHaveBeenCalledTimes(1);
  });
});

/** Builds small real Arrow owners with optional borrowed masks and sparse canonical chunk slots. */
function createArrowOwnerHoverStatsFixture(
  options: {
    /** Whether an immutable text-filter mask should hide every third span. */
    readonly filtered?: boolean;
    /** Whether to omit chunk zero while retaining sparse owner indexes one and two. */
    readonly sparse?: boolean;
  } = {},
): {
  /** Runtime graph backed by finalized process-scoped Arrow chunks. */
  readonly graph: TraceGraph;
  /** Generated owner layout that supplies process and thread lane counts. */
  readonly layout: TraceLayout;
  /** Canonical prepared process rows whose span sources expose borrowed dense ranges. */
  readonly rows: readonly TracePreparedProcessRow[];
} {
  const fixture = buildSyntheticArrowTraceFixture({
    identityKey:
      'trace-owner-hover-arrow-' +
      String(options.filtered === true) +
      '-' +
      String(options.sparse === true),
    processCount: 3,
    rowCount: 36,
    ...(options.filtered ? { textFilterMatchEvery: 3 } : {}),
    threadsPerProcess: 2,
  });
  const traceDataset = buildTraceDatasetFromReadyTraceChunks({
    name: 'trace-owner-hover-arrow',
    ...fixture.materializationInputs,
    ...(options.sparse ? { readyChunks: fixture.materializationInputs.readyChunks.slice(1) } : {}),
  });
  const traceViewSnapshot = options.filtered
    ? buildTraceViewSnapshot(traceDataset, {
        spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
      })
    : undefined;
  const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore }, traceViewSnapshot);
  const layout = buildTraceLayout({ traceGraph: graph, settings: OWNER_HOVER_TRACE_SETTINGS });
  const rows = buildTracePreparedProcessRows({
    graph,
    layout,
    settings: OWNER_HOVER_TRACE_SETTINGS,
  });
  return { graph, layout, rows };
}

/** Keeps exact prepared iteration order while forcing the graph-accessor compatibility path. */
function withoutDenseOwnerHoverScalarSources(
  rows: readonly TracePreparedProcessRow[],
): readonly TracePreparedProcessRow[] {
  return rows.map((row) => {
    const binaryBlockData = row.binaryBlockData;
    if (!binaryBlockData) {
      return row;
    }
    const spans = binaryBlockData.spans;
    return {
      ...row,
      binaryBlockData: {
        ...binaryBlockData,
        spans: {
          length: spans.length,
          at: spans.at.bind(spans),
          [Symbol.iterator]: spans[Symbol.iterator].bind(spans),
        },
      },
    };
  });
}

/** Minimal scalar fields returned by one mocked Arrow-backed owner-hover span. */
type OwnerHoverStatsTestSpan = {
  /** Display name that doubles as the fallback component. */
  readonly name: string;
  /** Optional declared component string. */
  readonly component?: string;
  /** Finite primary duration used for the longest-span summary. */
  readonly durationMs: number;
  /** Explicit owner override; null models a malformed or missing thread reference. */
  readonly threadRef?: ThreadRef | null;
};

/** Builds a tiny single-process graph/layout fixture without materializing trace rows. */
function createOwnerHoverStatsFixture(params: {
  /** Canonical span scalar values emitted by the row-local binary span source. */
  readonly spans: readonly OwnerHoverStatsTestSpan[];
  /** Whether the mocked graph declares a row-aligned component attribute. */
  readonly includeComponentAttribute?: boolean;
  /** Lane count published by the owning process layout. */
  readonly processLaneCount?: number;
  /** Lane count published by its sole thread layout. */
  readonly threadLaneCount?: number;
}) {
  const processRef = encodeProcessRef(0);
  const threadRef = encodeProcessThreadRef(0, 0);
  const spanRefs = params.spans.map((_span, index) => encodeSpanRef(0, index));
  const spanByRef = new Map(spanRefs.map((spanRef, index) => [spanRef, params.spans[index]!]));
  const graph = {
    hasSpanAttribute: vi.fn(
      (_path: readonly string[]) => params.includeComponentAttribute === true,
    ),
    getSpanName: vi.fn((spanRef: SpanRef) => spanByRef.get(spanRef)?.name ?? null),
    getSpanAttribute: vi.fn(
      (spanRef: SpanRef, _path: readonly string[]) => spanByRef.get(spanRef)?.component,
    ),
    getSpanDurationMs: vi.fn((spanRef: SpanRef) => spanByRef.get(spanRef)?.durationMs ?? null),
    getThreadRefBySpanRef: vi.fn((spanRef: SpanRef) => {
      const span = spanByRef.get(spanRef);
      return span?.threadRef === undefined ? threadRef : span.threadRef;
    }),
  };
  const processLaneCount = params.processLaneCount ?? 1;
  const threadLaneCount = params.threadLaneCount ?? 1;
  const layout = {
    processLayoutMapByRef: new Map([
      [
        processRef,
        {
          threadLayouts: [
            { lanes: { assignedLaneCount: processLaneCount, laneCount: processLaneCount } },
          ],
        },
      ],
    ]),
    threadLayoutMapByRef: new Map([
      [threadRef, { lanes: { assignedLaneCount: threadLaneCount, laneCount: threadLaneCount } }],
    ]),
  };
  const rows = [
    {
      row: {
        processRef,
        name: ' Rank zero ',
        processId: 'rank-zero',
        threadRefs: [threadRef],
      },
      binaryBlockData: {
        spans: {
          length: spanRefs.length,
          at: (index: number) => spanRefs[index],
          *[Symbol.iterator]() {
            yield* spanRefs;
          },
        },
      },
    },
  ];
  return {
    graph,
    processRef,
    threadRef,
    params: {
      graph: graph as unknown as TraceGraph,
      layout: layout as unknown as TraceLayout,
      rows: rows as unknown as readonly TracePreparedProcessRow[],
    },
  };
}

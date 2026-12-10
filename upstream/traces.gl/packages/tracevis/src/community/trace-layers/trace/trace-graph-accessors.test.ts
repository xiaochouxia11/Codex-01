import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import { type TraceProcessId } from './index';
import {
  buildArrowTraceSameProcessDependencyTable,
  buildArrowTraceSpanSidecarTableFromColumns,
  buildArrowTraceSpanSidecarTableFromRows,
  buildArrowTraceSpanTableFromColumns,
} from './ingestion/arrow-trace';
import { buildJSONTrace } from './ingestion/json-trace';
import {
  getActiveTraceGraphSpanDetailSource,
  getActiveTraceGraphSpanGeometrySource,
  getArrowTraceSpanField,
  getTraceGraphSpanDetailSource,
  getTraceGraphSpanGeometrySource,
  getTraceGraphSpanLaneSource,
  getTraceGraphSpanLayoutLaneSource,
  getTraceGraphSpanLayoutLaneSourcesByRefs,
  getTraceGraphSpanUserData,
  getUniqueTraceGraphSpanRef,
  isTraceGraphSpanRefActive,
  resolveTraceSpanTimingEndTimeFields,
} from './trace-graph-accessors';
import { createTraceDatasetFromJSONTraceForTest } from './trace-graph/trace-graph-test-fixtures';
import {
  encodeChunkRef,
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
} from './trace-graph/trace-id-encoder';

import type { JSONTrace } from './ingestion/json-trace';
import type {
  TraceProcess,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from './trace-graph/trace-types';

describe('trace-graph-accessors', () => {
  it('resolves unique span ids without rebuilding an Arrow column or graph-wide lookup', () => {
    const graph = createGraph('unique-span-id-single-pass', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'first-span', startTimeMs: 0, endTimeMs: 1 },
          { spanId: 'requested-span', startTimeMs: 1, endTimeMs: 2 },
          { spanId: 'last-span', startTimeMs: 2, endTimeMs: 3 },
        ],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const spanTable = traceSource.chunks[0]!.spanTable;
    const originalGetChild = spanTable.getChild.bind(spanTable);
    const spanIdColumn = originalGetChild('span_id');
    if (!spanIdColumn) {
      throw new Error('Expected the fixture to contain a span_id column.');
    }
    const readSpanId = vi.spyOn(spanIdColumn, 'get');
    const getChild = vi
      .spyOn(spanTable, 'getChild')
      .mockImplementation((columnName) =>
        columnName === 'span_id' ? spanIdColumn : originalGetChild(columnName),
      );

    expect(getUniqueTraceGraphSpanRef(traceSource, 'requested-span' as TraceSpanId)).toBe(
      encodeSpanRef(0, 1),
    );
    expect(getChild.mock.calls.filter(([columnName]) => columnName === 'span_id')).toHaveLength(1);
    expect(readSpanId).toHaveBeenCalledTimes(3);
  });

  it('preserves duplicate span-id ambiguity without allocating a graph-wide lookup', () => {
    const graph = createGraph('duplicate-span-id-single-pass', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'duplicate-span', startTimeMs: 0, endTimeMs: 1 },
          { spanId: 'duplicate-span', startTimeMs: 1, endTimeMs: 2 },
        ],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);

    expect(getUniqueTraceGraphSpanRef(traceSource, 'duplicate-span' as TraceSpanId)).toBeNull();
    expect(getUniqueTraceGraphSpanRef(traceSource, 'missing-span' as TraceSpanId)).toBeNull();
  });

  it('keeps terminal unfinished spans open past their synthetic one-millisecond extent', () => {
    expect(resolveTraceSpanTimingEndTimeFields('not-finished', 3, 3, 4)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(resolveTraceSpanTimingEndTimeFields('not-finished', 3, 3, 10)).toBe(10);
  });

  it('reads ref-native sources from Arrow tables without compatibility span storage', () => {
    const graph = createGraph('arrow-accessors', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 },
          {
            spanId: 'rank-1-span-2',
            startTimeMs: 6,
            endTimeMs: 8,
            source: 'worker-trace.json',
          },
        ],
      },
      {
        processId: 'rank-2',
        spans: [{ spanId: 'rank-2-span-1', startTimeMs: 1, endTimeMs: 7 }],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);

    expect('spanMap' in traceSource).toBe(false);
    expect(traceSource.processes.every((process) => !('spans' in process))).toBe(true);
    expect(traceSource.processes.every((process) => !('spanMap' in process))).toBe(true);
    const spanIndex = encodeSpanRef(0, 1);
    expect(spanIndex).not.toBeNull();
    expect(getTraceGraphSpanGeometrySource(traceSource, spanIndex)).toMatchObject({
      primaryTimingKey: 'primary',
    });
    expect(getTraceGraphSpanLaneSource(traceSource, spanIndex)).toMatchObject({
      spanId: 'rank-1-span-2',
      threadId: 'rank-1-thread',
      primaryTimingKey: 'primary',
    });
    expect(getTraceGraphSpanDetailSource(traceSource, spanIndex)).toMatchObject({
      spanId: 'rank-1-span-2',
      source: 'worker-trace.json',
      name: 'rank-1-span-2',
      processName: 'rank-1',
      threadId: 'rank-1-thread',
    });
    expect(getArrowTraceSpanField(traceSource, 'rank-1-span-2' as TraceSpanId, 'name')).toBe(
      'rank-1-span-2',
    );
    expect(getArrowTraceSpanField(traceSource, 'rank-1-span-2' as TraceSpanId, 'source')).toBe(
      'worker-trace.json',
    );
    expect(getArrowTraceSpanField(traceSource, 'rank-1-span-2' as TraceSpanId, 'durationMs')).toBe(
      2,
    );
  });

  it('normalizes legacy Arrow endpoints to core identity, ownership, and wait fields', () => {
    const graph = createGraph('legacy-endpoint-fields', [
      {
        processId: 'rank-2',
        spans: [{ spanId: 'local-span', startTimeMs: 0, endTimeMs: 5 }],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const chunk = traceSource.chunks[0]!;
    // Legacy tables may carry extra columns beyond the canonical span-table schema.
    const spanTable = chunk.spanTable.assign(
      new arrow.Table({
        crossProcessDependencyEndpoints: arrow.vectorFromArray(
          [
            [
              {
                endpointId: 'shared-endpoint',
                spanId: 'local-span',
                startRankNum: '2',
                endRankNum: '7',
                waitTimeMs: '3.25',
                waiting: true,
                waitNotFinished: false,
                userDataJson: '{"label":"remote-λ","count":2}',
                sourceExtension: 'not-normalized',
              },
            ],
          ],
          new arrow.List(
            new arrow.Field(
              'endpoint',
              new arrow.Struct([
                new arrow.Field('endpointId', new arrow.Utf8()),
                new arrow.Field('spanId', new arrow.Utf8()),
                new arrow.Field('startRankNum', new arrow.Utf8()),
                new arrow.Field('endRankNum', new arrow.Utf8()),
                new arrow.Field('waitTimeMs', new arrow.Utf8()),
                new arrow.Field('waiting', new arrow.Bool()),
                new arrow.Field('waitNotFinished', new arrow.Bool()),
                new arrow.Field('userDataJson', new arrow.Utf8()),
                new arrow.Field('sourceExtension', new arrow.Utf8()),
              ]),
            ),
          ),
        ),
      }),
    ) as unknown as typeof chunk.spanTable;

    expect(
      getTraceGraphSpanDetailSource(
        { ...traceSource, chunks: [{ ...chunk, spanTable }] },
        encodeSpanRef(0, 0),
      )?.crossProcessDependencyEndpoints,
    ).toStrictEqual([
      {
        type: 'cross-process-dependency-endpoint',
        endpointId: 'shared-endpoint',
        spanId: 'local-span',
        startRankNum: 2,
        endRankNum: 7,
        waitTimeMs: 3.25,
        waiting: true,
        waitNotFinished: false,
        userData: { label: 'remote-λ', count: 2 },
      },
    ]);
  });

  it('uses the span-specific runtime chunk resolver before generic ref dispatch', () => {
    const graph = createGraph('runtime-chunk-resolver-accessors', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 },
          { spanId: 'rank-1-span-2', startTimeMs: 6, endTimeMs: 8 },
        ],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const resolvedChunk = traceSource.chunks[0]!;
    const spanRef = encodeSpanRef(resolvedChunk.chunkIndex, 1);
    const getSpanChunkByRef = vi.fn(() => resolvedChunk);
    const getChunkByRef = vi.fn(() => {
      throw new Error('generic chunk resolver should not handle span refs');
    });
    const registryBackedGraph = {
      ...traceSource,
      chunks: [],
      getSpanChunkByRef,
      getChunkByRef,
    } as typeof traceSource & {
      /** Resolve a span ref through the runtime span-chunk registry. */
      getSpanChunkByRef: (ref: typeof spanRef) => typeof resolvedChunk | null;
      /** Resolve a span ref through a runtime chunk registry. */
      getChunkByRef: (ref: typeof spanRef) => typeof resolvedChunk | null;
    };

    expect(getTraceGraphSpanDetailSource(registryBackedGraph, spanRef)?.spanId).toBe(
      'rank-1-span-2',
    );
    expect(getTraceGraphSpanGeometrySource(registryBackedGraph, spanRef)?.primaryTimingKey).toBe(
      'primary',
    );
    expect(getArrowTraceSpanField(registryBackedGraph, spanRef, 'name')).toBe('rank-1-span-2');
    expect(getSpanChunkByRef).toHaveBeenCalledWith(spanRef);
    expect(getChunkByRef).not.toHaveBeenCalled();

    const inactiveRegistryBackedGraph = {
      ...registryBackedGraph,
      spanRefs: [],
    };
    expect(getTraceGraphSpanDetailSource(inactiveRegistryBackedGraph, spanRef)).toBeNull();
    expect(getActiveTraceGraphSpanDetailSource(inactiveRegistryBackedGraph, spanRef)?.spanId).toBe(
      'rank-1-span-2',
    );
    expect(
      getActiveTraceGraphSpanGeometrySource(inactiveRegistryBackedGraph, spanRef)?.primaryTimingKey,
    ).toBe('primary');
  });

  it('trusts sorted dataset-owned active refs while preserving unsorted legacy sources', () => {
    const graph = createGraph('dataset-owned-active-ref-membership', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 1 },
          { spanId: 'rank-1-span-2', startTimeMs: 1, endTimeMs: 2 },
          { spanId: 'rank-1-span-3', startTimeMs: 2, endTimeMs: 3 },
        ],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const firstSpanRef = encodeSpanRef(0, 0);
    const missingSpanRef = encodeSpanRef(0, 1);
    const lastSpanRef = encodeSpanRef(0, 2);
    const sortedSpanRefs = [firstSpanRef, lastSpanRef];
    const sortedIncludes = vi.spyOn(sortedSpanRefs, 'includes');
    const canonicalSource = {
      ...traceSource,
      spanRefs: sortedSpanRefs,
      traceDataset: { ...traceSource, spanRefs: sortedSpanRefs },
    };

    expect(isTraceGraphSpanRefActive(canonicalSource, firstSpanRef)).toBe(true);
    expect(isTraceGraphSpanRefActive(canonicalSource, lastSpanRef)).toBe(true);
    expect(isTraceGraphSpanRefActive(canonicalSource, missingSpanRef)).toBe(false);
    expect(sortedIncludes).not.toHaveBeenCalled();

    const unsortedSpanRefs = [lastSpanRef, firstSpanRef, missingSpanRef];
    const legacyIncludes = vi.spyOn(unsortedSpanRefs, 'includes');
    const legacySource = { ...traceSource, spanRefs: unsortedSpanRefs };
    expect(isTraceGraphSpanRefActive(legacySource, lastSpanRef)).toBe(true);
    expect(legacyIncludes).toHaveBeenCalledWith(lastSpanRef);

    const staleDatasetOwner = { ...legacySource, traceDataset: canonicalSource.traceDataset };
    expect(isTraceGraphSpanRefActive(staleDatasetOwner, lastSpanRef)).toBe(true);
    expect(legacyIncludes).toHaveBeenCalledTimes(2);
  });

  it('keeps geometry sources off lane-only Arrow span columns', () => {
    const graph = createGraph('geometry-only-source-accessors', [
      {
        processId: 'rank-1',
        spans: [{ spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 }],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const spanTable = traceSource.chunks[0]!.spanTable;
    const getChild = vi.spyOn(spanTable, 'getChild');

    expect(getTraceGraphSpanGeometrySource(traceSource, encodeSpanRef(0, 0))).toMatchObject({
      primaryTimingKey: 'primary',
    });
    expect(getChild.mock.calls.some(([columnName]) => columnName === 'span_id')).toBe(false);
    expect(getChild.mock.calls.some(([columnName]) => columnName === 'thread_id')).toBe(false);

    expect(getTraceGraphSpanLaneSource(traceSource, encodeSpanRef(0, 0))).toMatchObject({
      spanId: 'rank-1-span-1',
      threadId: 'rank-1-thread',
    });
  });

  it('binds generated-layout scalar columns once for a process-scoped chunk', () => {
    const graph = createGraph('bound-layout-lane-sources', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 },
          { spanId: 'rank-1-span-2', startTimeMs: 6, endTimeMs: 8 },
          { spanId: 'rank-1-span-3', startTimeMs: 9, endTimeMs: 12 },
        ],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const spanRefs = [encodeSpanRef(0, 0), encodeSpanRef(0, 1), encodeSpanRef(0, 2)];
    const expectedSources = spanRefs
      .map((spanRef) => getTraceGraphSpanLayoutLaneSource(traceSource, spanRef))
      .filter((source) => source !== null);
    const spanTable = traceSource.chunks[0]!.spanTable;
    const getChild = vi.spyOn(spanTable, 'getChild');

    expect(getTraceGraphSpanLayoutLaneSourcesByRefs(traceSource, spanRefs)).toEqual(
      expectedSources,
    );
    for (const columnName of [
      'thread_ref',
      'primary_timing_key',
      'status_code',
      'start_time_ms',
      'end_time_ms',
      'duration_ms',
      'traceId',
      'trace_id',
      'timingsJson',
    ]) {
      expect(getChild.mock.calls.filter(([name]) => name === columnName)).toHaveLength(1);
    }
  });

  it('falls back to thread-id owner resolution when a bound thread ref is unavailable', () => {
    const graph = createGraph('bound-layout-lane-source-thread-fallback', [
      {
        processId: 'rank-1',
        spans: [{ spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 }],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const spanTable = traceSource.chunks[0]!.spanTable;
    const originalGetChild = spanTable.getChild.bind(spanTable);
    const threadRefColumn = originalGetChild('thread_ref');
    if (!threadRefColumn) {
      throw new Error('Expected the fixture to contain a thread_ref column.');
    }
    const missingThreadRefColumn = Object.create(threadRefColumn) as typeof threadRefColumn;
    Object.defineProperty(missingThreadRefColumn, 'get', {
      value: () => null,
    });
    vi.spyOn(spanTable, 'getChild').mockImplementation((columnName) =>
      columnName === 'thread_ref' ? missingThreadRefColumn : originalGetChild(columnName),
    );
    const spanRef = encodeSpanRef(0, 0);

    expect(getTraceGraphSpanLayoutLaneSourcesByRefs(traceSource, [spanRef])).toEqual([
      expect.objectContaining({
        spanRef,
        processRef: encodeProcessRef(0),
        threadRef: encodeProcessThreadRef(0, 0),
      }),
    ]);
  });

  it('keeps mixed-owner chunks on exact row-level owner resolution', () => {
    const graph = createGraph('bound-layout-lane-source-mixed-owner-fallback', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 },
          { spanId: 'rank-1-span-2', startTimeMs: 6, endTimeMs: 8 },
        ],
      },
      {
        processId: 'rank-2',
        spans: [{ spanId: 'rank-2-span-1', startTimeMs: 0, endTimeMs: 1 }],
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const mixedOwnerChunk = {
      ...traceSource.chunks[0]!,
      processRefs: [encodeProcessRef(0), encodeProcessRef(1)],
    };
    const mixedOwnerSource = {
      ...traceSource,
      chunks: [mixedOwnerChunk, ...traceSource.chunks.slice(1)],
    };
    const spanRefs = [encodeSpanRef(0, 0), encodeSpanRef(0, 1)];
    const expectedSources = spanRefs
      .map((spanRef) => getTraceGraphSpanLayoutLaneSource(mixedOwnerSource, spanRef))
      .filter((source) => source !== null);
    const getChild = vi.spyOn(mixedOwnerChunk.spanTable, 'getChild');

    expect(getTraceGraphSpanLayoutLaneSourcesByRefs(mixedOwnerSource, spanRefs)).toEqual(
      expectedSources,
    );
    expect(getChild.mock.calls.filter(([name]) => name === 'thread_ref')).toHaveLength(2);
  });

  it('skips non-primary timing sidecars for primary-only geometry reads', () => {
    const process = createProcess(
      {
        processId: 'rank-1',
        spans: [{ spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 }],
      },
      0,
    );
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0)],
      span_id: ['rank-1-span-1'],
      thread_id: ['rank-1-thread'],
      name: ['rank-1-span-1'],
      source: [null],
      primary_timing_key: ['primary'],
      status: ['finished'],
      start_time_ms: [0],
      end_time_ms: [5],
      duration_ms: [5],
    });
    const resolvedSameProcessDependencyTable = buildArrowTraceSameProcessDependencyTable([]);
    const spanSidecarTable = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 1,
      timingsJson: [
        JSON.stringify({
          primary: {
            status: 'finished',
            startTimeMs: 0,
            endTimeMs: 5,
            durationMs: 5,
            durationMsAsString: '5ms',
          },
          secondary: {
            status: 'finished',
            startTimeMs: 1,
            endTimeMs: 4,
            durationMs: 3,
            durationMsAsString: '3ms',
          },
        }),
      ],
    });
    const traceSource = {
      ...createArrowAccessorSource(
        buildJSONTrace([process], [], { name: 'primary-only-geometry-accessors' }),
      ),
      spanSidecarTableMap: { ['rank-1' as TraceProcessId]: spanSidecarTable },
      chunks: [
        {
          chunkIndex: 0,
          chunkRef: encodeChunkRef(0),
          chunkKey: 'chunk-rank-1',
          processRefs: [encodeProcessRef(0)],
          processId: 'rank-1' as TraceProcessId,
          spanTable,
          resolvedSameProcessDependencyTable,
          spanSidecarTable,
        },
      ],
    };
    const spanRef = encodeSpanRef(0, 0);

    expect(getTraceGraphSpanGeometrySource(traceSource, spanRef)?.timings).toHaveProperty(
      'secondary',
    );
    const layoutLaneSource = getTraceGraphSpanLayoutLaneSource(traceSource, spanRef);
    expect(layoutLaneSource?.timings).toHaveProperty('secondary');
    expect(getTraceGraphSpanLayoutLaneSourcesByRefs(traceSource, [spanRef])).toEqual([
      layoutLaneSource,
    ]);
    expect(layoutLaneSource).toMatchObject({
      spanRef,
      processRef: encodeProcessRef(0),
      primaryTimingKey: 'primary',
    });
    expect(layoutLaneSource).not.toHaveProperty('spanId');
    expect(layoutLaneSource).not.toHaveProperty('threadId');
    expect(layoutLaneSource).not.toHaveProperty('layoutTopY');
    expect(layoutLaneSource).not.toHaveProperty('layoutHeight');
    expect(getTraceGraphSpanGeometrySource(traceSource, spanRef, null)?.timings).toEqual({
      primary: expect.objectContaining({ startTimeMs: 0, endTimeMs: 5 }),
    });
    expect(
      getTraceGraphSpanGeometrySource(traceSource, spanRef, 'secondary')?.timings,
    ).toHaveProperty('secondary');
  });

  it('reads one requested native timing projection without duplicating the primary timing', () => {
    const process = createProcess(
      {
        processId: 'rank-1',
        spans: [{ spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 }],
      },
      0,
    );
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0)],
      span_id: ['rank-1-span-1'],
      thread_id: ['rank-1-thread'],
      name: ['rank-1-span-1'],
      source: [null],
      primary_timing_key: ['envelope'],
      status: ['finished'],
      start_time_ms: [0],
      end_time_ms: [5],
      duration_ms: [5],
    });
    const resolvedSameProcessDependencyTable = buildArrowTraceSameProcessDependencyTable([]);
    const spanSidecarTable = buildArrowTraceSpanSidecarTableFromRows([
      {
        primaryTimingKey: 'envelope',
        timings: {
          envelope: {
            status: 'finished',
            startTimeMs: 0,
            endTimeMs: 5,
            durationMs: 5,
            durationMsAsString: '5 ms',
          },
          latest_start: {
            status: 'finished',
            startTimeMs: 2,
            endTimeMs: 4,
            durationMs: 2,
            durationMsAsString: '2 ms',
          },
        },
        keywords: [],
        sameProcessDependencyIds: [],
        incomingSameProcessDependencyRowIndexes: [],
        outgoingSameProcessDependencyRowIndexes: [],
        crossProcessEndpointId: null,
        crossProcessDependencyEndpoints: [],
      },
    ]);
    const traceSource = {
      ...createArrowAccessorSource(
        buildJSONTrace([process], [], { name: 'native-timing-geometry-accessors' }),
      ),
      spanSidecarTableMap: { ['rank-1' as TraceProcessId]: spanSidecarTable },
      chunks: [
        {
          chunkIndex: 0,
          chunkRef: encodeChunkRef(0),
          chunkKey: 'chunk-rank-1',
          processRefs: [encodeProcessRef(0)],
          processId: 'rank-1' as TraceProcessId,
          spanTable,
          resolvedSameProcessDependencyTable,
          spanSidecarTable,
        },
      ],
    };
    const spanRef = encodeSpanRef(0, 0);

    expect(spanSidecarTable.getChild('timingsJson')).toBeNull();
    expect(getTraceGraphSpanGeometrySource(traceSource, spanRef, null)?.timings).toEqual({
      envelope: expect.objectContaining({ startTimeMs: 0, endTimeMs: 5 }),
    });
    expect(getTraceGraphSpanGeometrySource(traceSource, spanRef, 'latest_start')?.timings).toEqual({
      envelope: expect.objectContaining({ startTimeMs: 0, endTimeMs: 5 }),
      latest_start: expect.objectContaining({ startTimeMs: 2, endTimeMs: 4 }),
    });
    expect(getTraceGraphSpanDetailSource(traceSource, spanRef)?.timings).toEqual({
      envelope: expect.objectContaining({ startTimeMs: 0, endTimeMs: 5 }),
      latest_start: expect.objectContaining({ startTimeMs: 2, endTimeMs: 4 }),
    });
  });

  it('resolves span user data from canonical process sidecar tables', () => {
    const process = createProcess(
      {
        processId: 'rank-1',
        spans: [{ spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 1 }],
      },
      0,
    );
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0)],
      span_id: ['rank-1-span-1'],
      thread_id: ['rank-1-thread'],
      name: ['rank-1-span-1'],
      source: [null],
      primary_timing_key: ['primary'],
      status: ['finished'],
      start_time_ms: [0],
      end_time_ms: [1],
      duration_ms: [1],
    });
    const resolvedSameProcessDependencyTable = buildArrowTraceSameProcessDependencyTable([]);
    const traceSource = {
      ...createArrowAccessorSource(
        buildJSONTrace([process], [], { name: 'chunk-sidecar-user-data' }),
      ),
      spanSidecarTableMap: {
        ['rank-1' as TraceProcessId]: buildArrowTraceSpanSidecarTableFromColumns({
          rowCount: 1,
          userDataJson: ['{"span_id":"process-sidecar-span"}'],
        }),
      },
      chunks: [
        {
          chunkIndex: 0,
          chunkRef: encodeChunkRef(0),
          chunkKey: 'chunk-rank-1',
          processRefs: [encodeProcessRef(0)],
          processId: 'rank-1' as TraceProcessId,
          spanTable,
          resolvedSameProcessDependencyTable,
          spanSidecarTable: buildArrowTraceSpanSidecarTableFromColumns({
            rowCount: 1,
            userDataJson: ['{"span_id":"chunk-sidecar-span"}'],
          }),
        },
      ],
    };

    expect(getTraceGraphSpanUserData(traceSource, encodeSpanRef(0, 0))).toEqual({
      span_id: 'process-sidecar-span',
    });
    expect(getTraceGraphSpanDetailSource(traceSource, encodeSpanRef(0, 0))?.userData).toEqual({
      span_id: 'process-sidecar-span',
    });
  });

  it('resolves span keywords from chunk sidecar tables for ref-native color schemes', () => {
    const process = createProcess(
      {
        processId: 'rank-1',
        spans: [{ spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 1 }],
      },
      0,
    );
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0)],
      span_id: ['rank-1-span-1'],
      thread_id: ['rank-1-thread'],
      name: ['rank-1-span-1'],
      source: [null],
      primary_timing_key: ['primary'],
      status: ['finished'],
      start_time_ms: [0],
      end_time_ms: [1],
      duration_ms: [1],
    });
    const resolvedSameProcessDependencyTable = buildArrowTraceSameProcessDependencyTable([]);
    const spanSidecarTable = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 1,
      keywords: [['ATTN', 'SUBMIT']],
      crossProcessEndpointId: [null],
      userDataJson: [null],
    });
    const chunkSidecarTable = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 1,
      keywords: [['CHUNK_ONLY']],
    });
    const traceSource = {
      ...createArrowAccessorSource(
        buildJSONTrace([process], [], { name: 'chunk-sidecar-keywords' }),
      ),
      spanSidecarTableMap: { ['rank-1' as TraceProcessId]: spanSidecarTable },
      chunks: [
        {
          chunkIndex: 0,
          chunkRef: encodeChunkRef(0),
          chunkKey: 'chunk-rank-1',
          processRefs: [encodeProcessRef(0)],
          processId: 'rank-1' as TraceProcessId,
          spanTable,
          resolvedSameProcessDependencyTable,
          spanSidecarTable: chunkSidecarTable,
        },
      ],
    };
    const spanTableGetChild = vi.spyOn(spanTable, 'getChild');
    const processSidecarGetChild = vi.spyOn(spanSidecarTable, 'getChild');
    const chunkSidecarGetChild = vi.spyOn(chunkSidecarTable, 'getChild');

    expect(getArrowTraceSpanField(traceSource, encodeSpanRef(0, 0), 'keywords')).toEqual([
      'ATTN',
      'SUBMIT',
    ]);
    expect(spanTableGetChild).not.toHaveBeenCalled();
    expect(processSidecarGetChild).not.toHaveBeenCalled();
    expect(chunkSidecarGetChild).not.toHaveBeenCalled();
    expect(getTraceGraphSpanDetailSource(traceSource, encodeSpanRef(0, 0))?.keywords).toEqual([
      'ATTN',
      'SUBMIT',
    ]);
  });

  it('reads empty and Unicode keyword lists across sliced Arrow sidecar record batches', () => {
    const processId = 'rank-1' as TraceProcessId;
    const traceSource = createArrowAccessorSource(
      createGraph('chunk-sidecar-keywords-batches', [
        {
          processId,
          spans: Array.from({ length: 4 }, (_value, index) => ({
            spanId: `span-${index}`,
            startTimeMs: index,
            endTimeMs: index + 1,
          })),
        },
      ]),
    );
    const originalSidecar = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 5,
      keywords: [['IGNORED'], ['ATTN'], [], ['🙂漢', 'MLP_DW'], ['TAIL']],
    });
    const slicedSidecar = originalSidecar.slice(1);
    const splitSidecar = slicedSidecar
      .slice(0, 2)
      .concat(slicedSidecar.slice(2)) as typeof originalSidecar;
    const source = {
      ...traceSource,
      spanSidecarTableMap: { [processId]: splitSidecar },
      chunks: traceSource.chunks.map((chunk) => ({
        ...chunk,
        spanSidecarTable: splitSidecar,
      })),
    };
    const getSidecarColumn = vi.spyOn(splitSidecar, 'getChild');

    expect(getArrowTraceSpanField(source, encodeSpanRef(0, 0), 'keywords')).toEqual(['ATTN']);
    expect(getArrowTraceSpanField(source, encodeSpanRef(0, 1), 'keywords')).toEqual([]);
    expect(getArrowTraceSpanField(source, encodeSpanRef(0, 2), 'keywords')).toEqual([
      '🙂漢',
      'MLP_DW',
    ]);
    expect(getArrowTraceSpanField(source, encodeSpanRef(0, 3), 'keywords')).toEqual(['TAIL']);
    expect(getSidecarColumn).not.toHaveBeenCalled();
  });

  it('resolves packed span indexes above the previous 16-bit row-index limit', () => {
    const graph = createGraph('arrow-large-row-index', [
      {
        processId: 'rank-1',
        spans: Array.from({ length: 65_537 }, (_, rowIndex) => ({
          spanId: `rank-1-span-${rowIndex}`,
          startTimeMs: rowIndex,
          endTimeMs: rowIndex + 1,
        })),
      },
    ]);
    const traceSource = createArrowGraphWithoutCompatibilityBlocks(graph);
    const spanIndex = encodeSpanRef(0, 65_536);

    expect(spanIndex).not.toBeNull();
    expect(getArrowTraceSpanField(traceSource, spanIndex!, 'spanId')).toBe('rank-1-span-65536');
  });
});

/**
 * Builds a small normalized graph with deterministic process-local span ordering.
 */
function createGraph(
  name: string,
  processSpecs: ReadonlyArray<{
    processId: string;
    spans: ReadonlyArray<{
      spanId: string;
      startTimeMs: number;
      endTimeMs: number;
      source?: string;
    }>;
  }>,
): JSONTrace {
  return buildJSONTrace(
    processSpecs.map((processSpec, index) => createProcess(processSpec, index)),
    [],
    { name },
  );
}

/**
 * Builds one process with a single thread and the requested spans.
 */
function createProcess(
  processSpec: {
    processId: string;
    spans: ReadonlyArray<{
      spanId: string;
      startTimeMs: number;
      endTimeMs: number;
      source?: string;
    }>;
  },
  index: number,
): TraceProcess {
  const thread: TraceThread = {
    type: 'trace-thread',
    name: `${processSpec.processId}-thread`,
    threadId: `${processSpec.processId}-thread` as TraceThreadId,
    processId: processSpec.processId,
  };
  const spans = processSpec.spans.map((blockSpec) => createBlock(blockSpec, thread));

  return {
    type: 'trace-process',
    processId: processSpec.processId,
    name: processSpec.processId,
    rankNum: index,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  } satisfies TraceProcess;
}

/**
 * Builds one span with a single finished timing projection.
 */
function createBlock(
  blockSpec: {
    spanId: string;
    startTimeMs: number;
    endTimeMs: number;
    source?: string;
  },
  thread: TraceThread,
): TraceSpan {
  return {
    type: 'trace-span',
    spanId: blockSpec.spanId as TraceSpanId,
    threadId: thread.threadId,
    processName: thread.processId,
    name: blockSpec.spanId,
    keywords: [],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
        status: 'finished',
        startTimeMs: blockSpec.startTimeMs,
        endTimeMs: blockSpec.endTimeMs,
        durationMs: blockSpec.endTimeMs - blockSpec.startTimeMs,
        durationMsAsString: `${blockSpec.endTimeMs - blockSpec.startTimeMs}ms`,
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
    ...(blockSpec.source ? { userData: { source: blockSpec.source } } : {}),
  };
}

/**
 * Builds the narrow Arrow accessor source carried by one canonical dataset fixture.
 */
function createArrowAccessorSource(graph: JSONTrace) {
  const traceDataset = createTraceDatasetFromJSONTraceForTest(graph);
  return {
    ...traceDataset,
    processIdsByIndex: traceDataset.ownerRefSnapshot.processIdsByIndex,
  };
}

/** Builds an Arrow accessor source whose process metadata omits compatibility span storage. */
function createArrowGraphWithoutCompatibilityBlocks(graph: JSONTrace) {
  return createArrowAccessorSource(graph);
}

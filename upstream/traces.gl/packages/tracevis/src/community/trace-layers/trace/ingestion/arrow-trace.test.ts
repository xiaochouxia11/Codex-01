import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import { makeUtf8StringView } from '../../../infovis-layers/utils/utf8-string-view';
import {
  collectDehydratedArrowTableTransferables,
  dehydrateArrowTable,
  deserializeArrowTableFromIPC,
  hydrateArrowTable,
  serializeArrowTableToIPC,
} from '../../loaders/arrow-table-transport';
import { buildTraceSqlArrowTables } from '../analysis/trace-sql-tables';
import { createStaticTraceGraphRuntimeSource } from '../trace-chunk-store';
import { getTraceGraphSpanNameUtf8 } from '../trace-graph-accessors';
import { buildArrowChromeTraceFile } from '../loaders/chrome-trace-loader/chrome-trace-writer';
import { buildTraceEventMap } from '../trace-graph/trace-event-table';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  createDatasetRuntimeTraceGraphForTest,
  createDatasetTraceGraphRuntimeSourceForTest,
  createRuntimeTraceGraph,
  createTraceDatasetFromJSONTraceForTest,
} from '../trace-graph/trace-graph-test-fixtures';
import {
  encodeChunkRef,
  encodeCrossProcessDependencyRef,
  encodeEventRefFromChunkRow,
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
  getSpanRefProcessId,
  getSpanRefRowIndex,
  TraceIdEncoder,
} from '../trace-graph/trace-id-encoder';
import {
  buildArrowFloat64Vector,
  buildArrowTraceEventTableFromRows,
  buildArrowTraceParentDependencyTableFromColumns,
  buildArrowTraceSameProcessDependencyTable,
  buildArrowTraceSameProcessDependencyTableFromColumns,
  buildArrowTraceSpanSidecarTableFromColumns,
  buildArrowTraceSpanSidecarTableFromRows,
  buildArrowTraceSpanTableFromColumns,
  buildArrowUtf8Vector,
  buildTraceChunkDataFromJSONTrace,
  buildTraceChunkDataFromTraceProcesses,
  buildTraceProcessSpanRefTables,
  buildTraceSpanTablesByProcessId,
  getArrowTraceChunkSpanRefRowIndex,
  getArrowTraceChunkSpanRowCount,
  getArrowTraceChunkSpanTableRowIndex,
  getArrowTraceChunkSpanTableRowIndexAt,
  replaceArrowTraceSpanRefColumns,
} from './arrow-trace';
import { buildJSONTrace, materializeJSONTrace } from './json-trace';

import type { TraceDataset } from '../trace-dataset';
import type {
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceProcess,
  TraceProcessId,
  TraceSameProcessDependency,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../trace-graph/trace-types';
import type {
  ArrowTraceChunk,
  ArrowTraceCrossProcessDependencyTable,
  ArrowTraceProcessMetadata,
  ArrowTraceSameProcessDependencyTable,
  TraceParentDependencyArrowColumns,
  TraceSpanArrowPersistedSidecarRow,
  TraceSpanArrowTimingProjectionColumns,
} from './arrow-trace';

/** Creates a graph only for tests that intentionally mutate structural dataset tables. */
function createRawTestTraceGraph(
  traceDataset: Parameters<typeof createDatasetTraceGraphRuntimeSourceForTest>[0],
  options?: Parameters<typeof createRuntimeTraceGraph>[1],
): TraceGraph {
  return createDatasetRuntimeTraceGraphForTest(traceDataset, options);
}

describe('arrow-trace', () => {
  it('builds fast primitive vectors with the same read semantics as Arrow array builders', () => {
    const float64Vector = buildArrowFloat64Vector(new Float64Array([1.5, 2.5, 3.5]));
    expect(float64Vector.get(0)).toBe(1.5);
    expect(float64Vector.get(2)).toBe(3.5);

    const utf8Vector = buildArrowUtf8Vector(['DependencyId(1)', 'end-to-start']);
    expect(utf8Vector.get(0)).toBe('DependencyId(1)');
    expect(utf8Vector.get(1)).toBe('end-to-start');
  });

  it('builds compact parent columns with byte-identical generic Arrow tables', () => {
    const waitModes = [
      'end-to-start',
      'end-to-end',
      'start-to-start',
      'child-start-to-child-start',
    ] as const;

    for (const rowCount of [0, 1, 9, 513]) {
      const columns: TraceParentDependencyArrowColumns = {
        dependencyId: Array.from({ length: rowCount }, (_, rowIndex) =>
          rowIndex === 0 ? 'dependency-雪-"\\' : `dependency-${rowIndex}`,
        ),
        startSpanRef: Array.from({ length: rowCount }, (_, rowIndex) => encodeSpanRef(0, rowIndex)),
        startSpanId: Array.from({ length: rowCount }, (_, rowIndex) => `parent-${rowIndex}`),
        endSpanRef: Array.from({ length: rowCount }, (_, rowIndex) =>
          encodeSpanRef(0, rowIndex + 1),
        ),
        endSpanId: Array.from({ length: rowCount }, (_, rowIndex) =>
          rowIndex === 0 ? 'child-☃-\n' : `child-${rowIndex}`,
        ),
        waitMode: Array.from(
          { length: rowCount },
          (_, rowIndex) => waitModes[rowIndex % waitModes.length]!,
        ),
        waitTimeMs: Array.from({ length: rowCount }, (_, rowIndex) => rowIndex + 0.5),
        userDataJson: Array.from({ length: rowCount }, (_, rowIndex) =>
          JSON.stringify({
            topology: 'parent',
            start_external_span_id: rowIndex === 0 ? null : `parent-${rowIndex}`,
            end_external_span_id: rowIndex === 0 ? '雪☃' : `child-${rowIndex}`,
          }),
        ),
      };
      const genericTable = buildArrowTraceSameProcessDependencyTableFromColumns({
        ...columns,
        bidirectional: Array.from({ length: rowCount }, () => false),
        keywords: Array.from({ length: rowCount }, () => ['PARENT']),
        hasParentKeyword: Array.from({ length: rowCount }, () => true),
      });
      const compactTable = buildArrowTraceParentDependencyTableFromColumns(columns);

      expect(arrow.tableToIPC(compactTable)).toEqual(arrow.tableToIPC(genericTable));
      expect(compactTable.getChild('bidirectional')?.data[0]?.values).toEqual(
        genericTable.getChild('bidirectional')?.data[0]?.values,
      );
      expect(compactTable.getChild('keywords')?.data[0]?.valueOffsets).toEqual(
        genericTable.getChild('keywords')?.data[0]?.valueOffsets,
      );
    }
  });

  it('rejects parent dependency columns that do not preserve row count', () => {
    expect(() =>
      buildArrowTraceParentDependencyTableFromColumns({
        dependencyId: [],
        startSpanRef: [],
        startSpanId: [],
        endSpanRef: [],
        endSpanId: [],
        waitMode: ['start-to-start'],
        waitTimeMs: [],
        userDataJson: [],
      }),
    ).toThrow('Expected parent dependency columns to preserve row count.');
  });

  it('validates single- and multi-batch span rows without allocating Arrow table data arrays', () => {
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0), encodeProcessRef(0), encodeProcessRef(0)],
      thread_ref: [0, 0, 0],
      span_id: ['span-0', 'span-1', 'span-2'],
      thread_id: ['thread-a', 'thread-a', 'thread-a'],
      name: ['first', 'second', 'third'],
      primary_timing_key: ['primary', 'primary', 'primary'],
      status: ['finished', 'finished', 'finished'],
      start_time_ms: [0, 1, 2],
      end_time_ms: [1, 2, 3],
      duration_ms: [1, 1, 1],
    });
    const splitSpanTable = spanTable.slice(0, 1).concat(spanTable.slice(1)) as typeof spanTable;

    for (const table of [spanTable, splitSpanTable]) {
      const rowCountGetter = vi.spyOn(table, 'numRows', 'get');
      const chunk = { spanTable: table } as ArrowTraceChunk;

      expect(getArrowTraceChunkSpanRowCount(chunk)).toBe(3);
      expect(getArrowTraceChunkSpanRefRowIndex(chunk, 2)).toBe(2);
      expect(getArrowTraceChunkSpanTableRowIndexAt(chunk, 1)).toBe(1);
      expect(getArrowTraceChunkSpanTableRowIndex(chunk, 0)).toBe(0);
      expect(getArrowTraceChunkSpanTableRowIndex(chunk, -1)).toBeNull();
      expect(getArrowTraceChunkSpanTableRowIndex(chunk, 3)).toBeNull();
      expect(rowCountGetter).not.toHaveBeenCalled();
      rowCountGetter.mockRestore();
    }
  });

  it('preserves optional external span ids and sources in span tables', () => {
    // Synthetic 19-digit signed-64-bit ID deliberately exceeds Number.MAX_SAFE_INTEGER.
    const externalSpanId = '1234567890123456789';
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [0, 0],
      thread_ref: [0, 0],
      span_id: ['internal-a', 'internal-b'],
      external_span_id: [externalSpanId, null],
      thread_id: ['thread-a', 'thread-a'],
      name: ['span a', 'span b'],
      source: ['worker-trace.json', null],
      primary_timing_key: ['primary', 'primary'],
      status: ['finished', 'finished'],
      start_time_ms: [0, 1],
      end_time_ms: [1, 2],
      duration_ms: [1, 1],
    });

    expect(spanTable.getChild('external_span_id')?.get(0)).toBe(externalSpanId);
    expect(spanTable.getChild('external_span_id')?.get(1)).toBeNull();
    expect(spanTable.getChild('source')?.get(0)).toBe('worker-trace.json');
    expect(spanTable.getChild('source')?.get(1)).toBeNull();
    expect(spanTable.schema.fields.map((field) => field.name)).not.toContain('status');
    expect(Array.from(spanTable.getChild('status_code')?.toArray() ?? [])).toEqual([2, 2]);
  });

  it.each(['omitted', 'staged'] as const)(
    'borrows prebuilt Unicode span identifiers when string rows are %s',
    (stagedIdentifiers) => {
      const spanIds = arrow.vectorFromArray(['span-α', 'span-🙂漢'], new arrow.Utf8());
      const spanTable = buildArrowTraceSpanTableFromColumns(
        {
          process_ref: [0, 0],
          thread_ref: [0, 0],
          span_id: stagedIdentifiers === 'staged' ? ['ignored-a', 'ignored-b'] : [],
          thread_id: ['thread-a', 'thread-a'],
          name: ['span a', 'span b'],
          primary_timing_key: ['primary', 'primary'],
          status: ['finished', 'finished'],
          start_time_ms: [0, 1],
          end_time_ms: [1, 2],
          duration_ms: [1, 1],
        },
        { spanId: spanIds },
      );
      const borrowedSpanIds = spanTable.getChild('span_id');

      expect(spanTable.numRows).toBe(2);
      expect(borrowedSpanIds?.data[0]).toBe(spanIds.data[0]);
      expect(borrowedSpanIds?.get(0)).toBe('span-α');
      expect(borrowedSpanIds?.get(1)).toBe('span-🙂漢');
    },
  );

  it('preserves empty prebuilt span-id vectors without inventing span rows', () => {
    const spanIds = arrow.vectorFromArray([], new arrow.Utf8());
    const spanTable = buildArrowTraceSpanTableFromColumns(
      {
        process_ref: [],
        thread_ref: [],
        span_id: [],
        thread_id: [],
        name: [],
        primary_timing_key: [],
        status: [],
        start_time_ms: [],
        end_time_ms: [],
        duration_ms: [],
      },
      { spanId: spanIds },
    );

    expect(spanTable.numRows).toBe(0);
    expect(spanTable.getChild('span_id')?.length).toBe(0);
  });

  it('rejects prebuilt span-id vectors with mismatched rows or nullable identifiers', () => {
    const columns = {
      process_ref: [0, 0],
      thread_ref: [0, 0],
      span_id: ['span-a', 'span-b'],
      thread_id: ['thread-a', 'thread-a'],
      name: ['span a', 'span b'],
      primary_timing_key: ['primary', 'primary'],
      status: ['finished' as const, 'finished' as const],
      start_time_ms: [0, 1],
      end_time_ms: [1, 2],
      duration_ms: [1, 1],
    };

    expect(() =>
      buildArrowTraceSpanTableFromColumns(columns, {
        spanId: arrow.vectorFromArray(['span-a'], new arrow.Utf8()),
      }),
    ).toThrow('Expected prebuilt span-id vector to preserve span-table row count.');
    expect(() =>
      buildArrowTraceSpanTableFromColumns(columns, {
        spanId: arrow.vectorFromArray([null, 'span-b'], new arrow.Utf8()),
      }),
    ).toThrow('Expected prebuilt span-id vector to contain only non-null identifiers.');
  });

  it('stores all-null optional span and sidecar columns without unused Arrow value buffers', () => {
    const rowCount = 129;
    const rowIndexes = Array.from({ length: rowCount }, (_, rowIndex) => rowIndex);
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: rowIndexes.map(() => 0),
      thread_ref: rowIndexes.map(() => 0),
      span_id: rowIndexes.map((rowIndex) => `span-${rowIndex}`),
      thread_id: rowIndexes.map(() => 'thread-a'),
      name: rowIndexes.map(() => 'span'),
      source: rowIndexes.map(() => null),
      primary_timing_key: rowIndexes.map(() => 'primary'),
      status: rowIndexes.map(() => 'finished'),
      start_time_ms: rowIndexes,
      end_time_ms: rowIndexes.map((rowIndex) => rowIndex + 1),
      duration_ms: rowIndexes.map(() => 1),
      layout_top_y: rowIndexes.map(() => null),
    });
    const sidecarTable = buildArrowTraceSpanSidecarTableFromColumns({ rowCount });

    for (const columnName of ['external_span_id', 'source'] as const) {
      const column = spanTable.getChild(columnName)!;
      expect(column.type).toBeInstanceOf(arrow.Utf8);
      expect(column.length).toBe(rowCount);
      expect(column.nullCount).toBe(rowCount);
      expect(column.get(rowCount - 1)).toBeNull();
      expect(column.data[0]?.values.byteLength).toBe(0);
      expect(column.data[0]?.valueOffsets.byteLength).toBe(0);
      expect(column.data[0]?.nullBitmap.byteLength).toBe(Math.ceil(rowCount / 8));
    }

    for (const columnName of ['layout_top_y', 'layout_height'] as const) {
      const column = spanTable.getChild(columnName)!;
      expect(column.type).toBeInstanceOf(arrow.Float64);
      expect(column.length).toBe(rowCount);
      expect(column.nullCount).toBe(rowCount);
      expect(column.get(rowCount - 1)).toBeNull();
      expect(column.data[0]?.values.byteLength).toBe(0);
      expect(column.data[0]?.nullBitmap.byteLength).toBe(Math.ceil(rowCount / 8));
    }

    for (const columnName of ['crossProcessEndpointId', 'userDataJson'] as const) {
      const column = sidecarTable.getChild(columnName)!;
      expect(column.length).toBe(rowCount);
      expect(column.nullCount).toBe(rowCount);
      expect(column.data[0]?.values.byteLength).toBe(0);
      expect(column.data[0]?.valueOffsets.byteLength).toBe(0);
    }

    const roundTrippedSpanTable = arrow.tableFromIPC(arrow.tableToIPC(spanTable));
    expect(roundTrippedSpanTable.numRows).toBe(rowCount);
    expect(roundTrippedSpanTable.getChild('external_span_id')?.get(rowCount - 1)).toBeNull();
    expect(roundTrippedSpanTable.getChild('layout_top_y')?.get(rowCount - 1)).toBeNull();
    expect(roundTrippedSpanTable.getChild('layout_height')?.get(rowCount - 1)).toBeNull();
  });

  it('borrows prebuilt nullable Unicode span user-data vectors without copying their buffers', () => {
    const userDataJson = arrow.vectorFromArray(
      ['{"label":"α"}', null, '{"label":"🙂漢"}'],
      new arrow.Utf8(),
    );

    const sidecarTable = buildArrowTraceSpanSidecarTableFromColumns(
      { rowCount: 3, userDataJson: ['ignored', 'ignored', 'ignored'] },
      { userDataJson },
    );
    const borrowedUserData = sidecarTable.getChild('userDataJson');

    expect(sidecarTable.numRows).toBe(3);
    expect(sidecarTable.batches).toHaveLength(1);
    expect(borrowedUserData?.data[0]).toBe(userDataJson.data[0]);
    expect(borrowedUserData?.nullCount).toBe(1);
    expect(borrowedUserData?.toArray()).toEqual(['{"label":"α"}', null, '{"label":"🙂漢"}']);
  });

  it('rejects prebuilt span user-data vectors whose row counts do not match the sidecar', () => {
    const userDataJson = arrow.vectorFromArray(['{}'], new arrow.Utf8());

    expect(() =>
      buildArrowTraceSpanSidecarTableFromColumns({ rowCount: 2 }, { userDataJson }),
    ).toThrow('Expected prebuilt span user-data vector to preserve sidecar row count.');
  });

  it('accepts dictionary-encoded repeated span string vectors without expanding them', () => {
    const threadIds = arrow.vectorFromArray(
      ['thread-a', 'thread-b', 'thread-a'],
      new arrow.Dictionary(new arrow.Utf8(), new arrow.Int8()),
    );
    const primaryTimingKeys = arrow.vectorFromArray(
      ['primary', 'primary', 'primary'],
      new arrow.Dictionary(new arrow.Utf8(), new arrow.Int8()),
    );
    const statusCodes = arrow.makeVector({
      type: new arrow.Uint8(),
      length: 3,
      nullCount: 0,
      data: Uint8Array.from([2, 1, 0]),
    });
    const spanTable = buildArrowTraceSpanTableFromColumns(
      {
        process_ref: [0, 0, 0],
        thread_ref: [0, 1, 0],
        span_id: ['span-a', 'span-b', 'span-c'],
        thread_id: [],
        name: ['span a', 'span b', 'span c'],
        primary_timing_key: [],
        status: [],
        start_time_ms: [0, 1, 2],
        end_time_ms: [1, 2, 3],
        duration_ms: [1, 1, 1],
      },
      { threadId: threadIds, primaryTimingKey: primaryTimingKeys, statusCode: statusCodes },
    );

    expect(spanTable.getChild('thread_id')?.type).toBeInstanceOf(arrow.Dictionary);
    expect(spanTable.getChild('primary_timing_key')?.type).toBeInstanceOf(arrow.Dictionary);
    expect(spanTable.getChild('thread_id')?.data[0]?.values).toBe(threadIds.data[0]?.values);
    expect(spanTable.getChild('primary_timing_key')?.data[0]?.values).toBe(
      primaryTimingKeys.data[0]?.values,
    );
    expect(spanTable.getChild('status_code')?.data[0]?.values).toBe(statusCodes.data[0]?.values);
    expect(Array.from(spanTable.getChild('status_code')?.toArray() ?? [])).toEqual([2, 1, 0]);
    expect(Array.from(spanTable.getChild('thread_id') ?? [])).toEqual([
      'thread-a',
      'thread-b',
      'thread-a',
    ]);
    expect(Array.from(spanTable.getChild('primary_timing_key') ?? [])).toEqual([
      'primary',
      'primary',
      'primary',
    ]);
  });

  it('dictionary-encodes repeated Unicode names, thread ids, and timing keys without changing rows', () => {
    const process = createProcess(
      {
        processId: 'dictionary-rank',
        spans: Array.from({ length: 192 }, (_, rowIndex) => ({
          spanId: `span-${rowIndex}`,
          startTimeMs: rowIndex,
          endTimeMs: rowIndex + 1,
        })),
      },
      0,
    );
    process.spans.forEach((span, rowIndex) => {
      span.name = rowIndex % 3 === 0 ? 'βeta 🙂' : 'ordinary worker';
    });

    const table = buildTraceSpanTablesByProcessId([process])[process.processId as TraceProcessId]!;
    const names = table.getChild('name')!;
    const threadIds = table.getChild('thread_id')!;
    const timingKeys = table.getChild('primary_timing_key')!;

    expect(names.type).toBeInstanceOf(arrow.Dictionary);
    expect(threadIds.type).toBeInstanceOf(arrow.Dictionary);
    expect(timingKeys.type).toBeInstanceOf(arrow.Dictionary);
    expect((names.type as arrow.Dictionary).indices).toBeInstanceOf(arrow.Uint8);
    expect(names.get(0)).toBe('βeta 🙂');
    expect(names.get(1)).toBe('ordinary worker');
    expect(names.get(189)).toBe('βeta 🙂');
    expect(threadIds.get(191)).toBe(process.threads[0]!.threadId);
    expect(timingKeys.get(191)).toBe('primary');
    expect(table.getChild('span_id')?.get(191)).toBe('span-191');
    expect(names.data[0]?.dictionary?.length).toBe(2);
    expect(threadIds.data[0]?.dictionary?.length).toBe(1);
    expect(timingKeys.data[0]?.dictionary?.length).toBe(1);
  });

  it('keeps small and high-cardinality display-name columns in their original Utf8 representation', () => {
    const process = createProcess(
      {
        processId: 'unique-rank',
        spans: Array.from({ length: 192 }, (_, rowIndex) => ({
          spanId: `span-${rowIndex}`,
          startTimeMs: rowIndex,
          endTimeMs: rowIndex + 1,
        })),
      },
      0,
    );
    const table = buildTraceSpanTablesByProcessId([process])[process.processId as TraceProcessId]!;

    expect(table.getChild('name')?.type).toBeInstanceOf(arrow.Utf8);
    expect(table.getChild('thread_id')?.type).toBeInstanceOf(arrow.Dictionary);
    expect(table.getChild('primary_timing_key')?.type).toBeInstanceOf(arrow.Dictionary);

    const smallProcess = createProcess(
      {
        processId: 'small-rank',
        spans: [{ spanId: 'small-span', startTimeMs: 0, endTimeMs: 1 }],
      },
      1,
    );
    const smallTable = buildTraceSpanTablesByProcessId([smallProcess])[
      smallProcess.processId as TraceProcessId
    ]!;

    expect(smallTable.getChild('name')?.type).toBeInstanceOf(arrow.Utf8);
    expect(smallTable.getChild('thread_id')?.type).toBeInstanceOf(arrow.Utf8);
    expect(smallTable.getChild('primary_timing_key')?.type).toBeInstanceOf(arrow.Utf8);
  });

  it('widens compact dictionary indices without wrapping more than 256 distinct names', () => {
    const process = createProcess(
      {
        processId: 'wide-dictionary-rank',
        spans: Array.from({ length: 768 }, (_, rowIndex) => ({
          spanId: `span-${rowIndex}`,
          startTimeMs: rowIndex,
          endTimeMs: rowIndex + 1,
        })),
      },
      0,
    );
    process.spans.forEach((span, rowIndex) => {
      span.name = `operation-${rowIndex % 300}`;
    });

    const table = buildTraceSpanTablesByProcessId([process])[process.processId as TraceProcessId]!;
    const names = table.getChild('name')!;

    expect(names.type).toBeInstanceOf(arrow.Dictionary);
    expect((names.type as arrow.Dictionary).indices).toBeInstanceOf(arrow.Uint16);
    expect(names.get(255)).toBe('operation-255');
    expect(names.get(256)).toBe('operation-256');
    expect(names.get(299)).toBe('operation-299');
    expect(names.get(300)).toBe('operation-0');
  });

  it('preserves dictionary values through worker transfer, glyph lookup, SQL, and Chrome export', () => {
    const process = createProcess(
      {
        processId: 'transport-rank',
        spans: Array.from({ length: 128 }, (_, rowIndex) => ({
          spanId: `span-${rowIndex}`,
          startTimeMs: rowIndex,
          endTimeMs: rowIndex + 1,
          userData: { originalValue: `private-${rowIndex}`, nested: { unicode: '🙂漢' } },
        })),
      },
      0,
    );
    process.spans.forEach((span, rowIndex) => {
      span.name = rowIndex % 2 === 0 ? 'βeta 🙂' : 'ordinary worker';
    });
    const chunks = buildTraceChunkDataFromTraceProcesses([process]);
    const runtime = createStaticTraceGraphRuntimeSource({
      identityKey: 'dictionary-transport',
      chunks,
    });
    const graph = new TraceGraph(runtime);
    const firstSpanRef = graph.getSpanRefById('span-0' as TraceSpanId)!;
    const glyphName = makeUtf8StringView('');
    const spanTable = runtime.traceDataset.chunks[0]!.spanTable;
    const nameColumn = spanTable.getChild('name')!;
    const getChild = spanTable.getChild.bind(spanTable);
    spanTable.getChild = ((columnName: string) =>
      columnName === 'name' ? nameColumn : getChild(columnName as never)) as typeof getChild;
    const nameGet = vi.spyOn(nameColumn, 'get');

    expect(getTraceGraphSpanNameUtf8(graph, firstSpanRef, glyphName)).toBe(true);
    expect(nameGet).not.toHaveBeenCalled();
    expect(new TextDecoder().decode(glyphName.data.subarray(glyphName.start, glyphName.end))).toBe(
      'βeta 🙂',
    );
    expect(graph.getSpanDetailSource(firstSpanRef)).toMatchObject({
      name: 'βeta 🙂',
      threadId: process.threads[0]!.threadId,
      primaryTimingKey: 'primary',
      userData: { originalValue: 'private-0', nested: { unicode: '🙂漢' } },
    });

    const [sqlSpans] = buildTraceSqlArrowTables(graph);
    expect(sqlSpans?.table.getChild('name')?.get(0)).toBe('βeta 🙂');
    expect(sqlSpans?.table.getChild('thread_id')?.get(0)).toBe(process.threads[0]!.threadId);
    expect(sqlSpans?.table.getChild('primary_timing_key')?.get(127)).toBe('primary');
    expect(sqlSpans?.columns.find((column) => column.name === 'name')?.type).toBe('VARCHAR');

    const exported = buildArrowChromeTraceFile(runtime.traceDataset);
    const durationEvents = exported.traceEvents.filter((event) => event.ph === 'X');
    expect(durationEvents).toHaveLength(128);
    expect(durationEvents[0]).toMatchObject({
      name: 'βeta 🙂',
      args: expect.objectContaining({
        userData: { originalValue: 'private-0', nested: { unicode: '🙂漢' } },
      }),
    });

    const ipcRoundTrip = deserializeArrowTableFromIPC(serializeArrowTableToIPC(spanTable));
    expect(ipcRoundTrip.getChild('name')?.get(0)).toBe('βeta 🙂');
    expect(ipcRoundTrip.getChild('thread_id')?.get(127)).toBe(process.threads[0]!.threadId);
    expect(ipcRoundTrip.getChild('primary_timing_key')?.get(127)).toBe('primary');

    const dehydrated = dehydrateArrowTable(chunks[0]!.spanTable);
    const transferables = collectDehydratedArrowTableTransferables(dehydrated);
    const transferred = structuredClone(dehydrated, { transfer: transferables });
    const hydrated = hydrateArrowTable(transferred);

    expect(hydrated.getChild('name')?.type).toBeInstanceOf(arrow.Dictionary);
    expect(hydrated.getChild('thread_id')?.type).toBeInstanceOf(arrow.Dictionary);
    expect(hydrated.getChild('primary_timing_key')?.type).toBeInstanceOf(arrow.Dictionary);
    expect(hydrated.getChild('name')?.get(0)).toBe('βeta 🙂');
    expect(hydrated.getChild('name')?.get(127)).toBe('ordinary worker');
    expect(hydrated.getChild('thread_id')?.get(127)).toBe(process.threads[0]!.threadId);
    expect(hydrated.getChild('primary_timing_key')?.get(127)).toBe('primary');
  });

  it('lowers process spans without mapping span rows or copying their user-data objects', () => {
    const userData = new Proxy<Record<string, unknown>>(
      {
        source: 'workers/handler.py:42',
        traceId: 123n,
        nested: { value: 'declared value' },
        processId: 'spoofed-process',
      },
      {
        ownKeys() {
          throw new Error('Declared span attributes must not enumerate or clone user data.');
        },
      },
    );
    const emptyProcess = createProcess({ processId: 'rank-empty', spans: [] }, 0);
    const process = createProcess(
      {
        processId: 'rank-columnar',
        spans: [
          {
            spanId: 'span-first',
            startTimeMs: 5,
            endTimeMs: 15,
            status: 'not-finished',
            layoutTopY: 2.5,
            layoutHeight: 1.25,
            userData,
          },
          { spanId: 'span-missing-thread', startTimeMs: 20, endTimeMs: 27 },
        ],
      },
      1,
    );
    const sourceSpans = new Proxy(
      [process.spans[0]!, { ...process.spans[1]!, threadId: 'missing-thread' as TraceThreadId }],
      {
        get(target, property, receiver) {
          if (property === 'map') {
            throw new Error('Static span ingestion must append directly into Arrow columns.');
          }
          return Reflect.get(target, property, receiver);
        },
      },
    );
    const spanTables = buildTraceSpanTablesByProcessId(
      [emptyProcess, { ...process, spans: sourceSpans }],
      {
        declaredSpanAttributePaths: [['traceId'], ['nested', 'value'], ['processId'], ['missing']],
      },
    );
    const spanTable = spanTables['rank-columnar' as TraceProcessId]!;
    const projectedSpanTable = spanTable as unknown as {
      getChild(name: string): { get(index: number): unknown } | null;
    };

    expect(spanTables['rank-empty' as TraceProcessId]?.numRows).toBe(0);
    expect(spanTable.numRows).toBe(2);
    expect(Array.from(spanTable.getChild('process_ref')?.toArray() ?? [])).toEqual([
      encodeProcessRef(1),
      encodeProcessRef(1),
    ]);
    expect(spanTable.getChild('thread_ref')?.get(0)).toBe(encodeProcessThreadRef(1, 0));
    expect(spanTable.getChild('thread_ref')?.get(1)).toBeNull();
    expect(spanTable.getChild('span_id')?.get(0)).toBe('span-first');
    expect(spanTable.getChild('external_span_id')?.get(0)).toBeNull();
    expect(spanTable.getChild('source')?.get(0)).toBe('workers/handler.py:42');
    expect(spanTable.getChild('source')?.get(1)).toBeNull();
    expect(Array.from(spanTable.getChild('status_code')?.toArray() ?? [])).toEqual([1, 2]);
    expect(spanTable.getChild('start_time_ms')?.get(0)).toBe(5);
    expect(spanTable.getChild('end_time_ms')?.get(0)).toBe(15);
    expect(spanTable.getChild('duration_ms')?.get(0)).toBe(10);
    expect(spanTable.getChild('layout_top_y')?.get(0)).toBe(2.5);
    expect(spanTable.getChild('layout_top_y')?.get(1)).toBeNull();
    expect(spanTable.getChild('layout_height')?.get(0)).toBe(1.25);
    expect(projectedSpanTable.getChild('traceId')?.get(0)).toBe(123n);
    expect((projectedSpanTable.getChild('nested')?.get(0) as { value?: string })?.value).toBe(
      'declared value',
    );
    expect(projectedSpanTable.getChild('processId')?.get(0)).toBe('rank-columnar');
    expect(projectedSpanTable.getChild('processId')?.get(1)).toBe('rank-columnar');
    expect(projectedSpanTable.getChild('missing')).toBeNull();
  });

  it('preserves declared attribute projection for existing row-oriented Arrow callers', () => {
    const spanTable = buildArrowTraceSpanTableFromColumns(
      {
        process_ref: [encodeProcessRef(0)],
        thread_ref: [encodeProcessThreadRef(0, 0)],
        span_id: ['legacy-span'],
        thread_id: ['legacy-thread'],
        name: ['legacy span'],
        primary_timing_key: ['primary'],
        status: ['finished'],
        start_time_ms: [3],
        end_time_ms: [8],
        duration_ms: [5],
      },
      undefined,
      {
        declaredSpanAttributePaths: [['processId'], ['nested', 'value']],
        spanAttributeRows: [{ processId: 'legacy-process', nested: { value: 42 } }],
      },
    );
    const projectedSpanTable = spanTable as unknown as {
      getChild(name: string): { get(index: number): unknown } | null;
    };

    expect(projectedSpanTable.getChild('processId')?.get(0)).toBe('legacy-process');
    expect((projectedSpanTable.getChild('nested')?.get(0) as { value?: number })?.value).toBe(42);
  });

  it('projects declared attributes in one ordered read while preserving first-value Arrow types', () => {
    const rowCount = 9;
    const sourceValues: Record<string, readonly unknown[]> = {
      absent: [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, {}, [], [1, 'bad'], [null]],
      mixed: [undefined, null, Number.NaN, 0, 'bad', 4, 2n, null, 5],
      bigint: [null, 0n, 1n, 2, 2n, 'bad', null, 3n],
      list: [null, ['first', 'second'], ['third'], [1], [], [true], ['fourth']],
      flag: [undefined, false, true, 0, null, false],
      'nested.value': [null, null, 'nested-first', 3, 'nested-second'],
    };
    const declaredPaths = [
      ['absent'],
      ['mixed'],
      ['bigint'],
      ['list'],
      ['flag'],
      ['nested', 'value'],
    ] as const;
    const reads: string[] = [];
    const spanTable = buildArrowTraceSpanTableFromColumns(
      {
        process_ref: Array.from({ length: rowCount }, () => encodeProcessRef(0)),
        thread_ref: Array.from({ length: rowCount }, () => encodeProcessThreadRef(0, 0)),
        span_id: Array.from({ length: rowCount }, (_, rowIndex) => `span-${rowIndex}`),
        thread_id: Array.from({ length: rowCount }, () => 'thread'),
        name: Array.from({ length: rowCount }, () => 'span'),
        primary_timing_key: Array.from({ length: rowCount }, () => 'primary'),
        status: Array.from({ length: rowCount }, () => 'finished' as const),
        start_time_ms: Array.from({ length: rowCount }, () => 0),
        end_time_ms: Array.from({ length: rowCount }, () => 1),
        duration_ms: Array.from({ length: rowCount }, () => 1),
      },
      undefined,
      {
        declaredSpanAttributePaths: declaredPaths,
        readSpanAttributeValue(rowIndex, path) {
          const pathKey = path.join('.');
          reads.push(`${pathKey}:${rowIndex}`);
          return sourceValues[pathKey]?.[rowIndex];
        },
      },
    ) as unknown as { getChild(name: string): arrow.Vector | null };

    expect(reads).toEqual(
      declaredPaths.flatMap((path) =>
        Array.from({ length: rowCount }, (_, rowIndex) => `${path.join('.')}:${rowIndex}`),
      ),
    );
    expect(spanTable.getChild('absent')).toBeNull();
    expect(Array.from(spanTable.getChild('mixed')!)).toEqual([
      null,
      null,
      null,
      0,
      null,
      4,
      null,
      null,
      5,
    ]);
    expect(Array.from(spanTable.getChild('bigint')!)).toEqual([
      null,
      0n,
      1n,
      null,
      2n,
      null,
      null,
      3n,
      null,
    ]);
    expect(Array.from(spanTable.getChild('flag')!)).toEqual([
      null,
      false,
      true,
      null,
      null,
      false,
      null,
      null,
      null,
    ]);
    const listColumn = spanTable.getChild('list')!;
    expect(Array.from(listColumn.get(1) as Iterable<string>)).toEqual(['first', 'second']);
    expect(Array.from(listColumn.get(2) as Iterable<string>)).toEqual(['third']);
    expect(listColumn.get(3)).toBeNull();
    expect(Array.from(listColumn.get(6) as Iterable<string>)).toEqual(['fourth']);
    expect((spanTable.getChild('nested')?.get(0) as { value: string | null }).value).toBeNull();
    expect((spanTable.getChild('nested')?.get(2) as { value: string | null }).value).toBe(
      'nested-first',
    );
    expect((spanTable.getChild('nested')?.get(3) as { value: string | null }).value).toBeNull();
  });

  it('preserves inherited declared attributes and sparse source rows', () => {
    const inheritedRow = Object.create({ inherited: 'prototype-value' }) as Record<string, unknown>;
    const sourceRows = [inheritedRow, undefined, { inherited: 'own-value' }];
    const spanTable = buildArrowTraceSpanTableFromColumns(
      {
        process_ref: [encodeProcessRef(0), encodeProcessRef(0), encodeProcessRef(0)],
        thread_ref: [
          encodeProcessThreadRef(0, 0),
          encodeProcessThreadRef(0, 0),
          encodeProcessThreadRef(0, 0),
        ],
        span_id: ['first', 'missing', 'third'],
        thread_id: ['thread', 'thread', 'thread'],
        name: ['first', 'missing', 'third'],
        primary_timing_key: ['primary', 'primary', 'primary'],
        status: ['finished', 'finished', 'finished'],
        start_time_ms: [0, 1, 2],
        end_time_ms: [1, 2, 3],
        duration_ms: [1, 1, 1],
      },
      undefined,
      {
        declaredSpanAttributePaths: [['inherited']],
        spanAttributeRows: sourceRows,
      },
    ) as unknown as { getChild(name: string): arrow.Vector | null };

    expect(Array.from(spanTable.getChild('inherited')!)).toEqual([
      'prototype-value',
      null,
      'own-value',
    ]);
  });

  it('borrows number-native Float64 owner-ref buffers for canonical span tables', () => {
    const processRefs = new Float64Array([encodeProcessRef(0), encodeProcessRef(1)]);
    const threadRefs = new Float64Array([
      encodeProcessThreadRef(0, 0),
      encodeProcessThreadRef(1, 0),
    ]);
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: processRefs,
      thread_ref: threadRefs,
      span_id: ['span-a', 'span-b'],
      thread_id: ['thread-a', 'thread-b'],
      name: ['span a', 'span b'],
      primary_timing_key: ['primary', 'primary'],
      status: ['finished', 'finished'],
      start_time_ms: [0, 1],
      end_time_ms: [1, 2],
      duration_ms: [1, 1],
    });

    expect(spanTable.getChild('process_ref')?.type.toString()).toBe('Float64');
    expect(spanTable.getChild('thread_ref')?.type.toString()).toBe('Float64');
    expect(spanTable.getChild('process_ref')?.data[0]?.values).toBe(processRefs);
    expect(spanTable.getChild('thread_ref')?.data[0]?.values).toBe(threadRefs);
    expect(spanTable.getChild('process_ref')?.get(1)).toBe(encodeProcessRef(1));
    expect(spanTable.getChild('thread_ref')?.get(1)).toBe(encodeProcessThreadRef(1, 0));
  });

  it('rejects non-safe canonical owner refs while building and mutating Float64 columns', () => {
    const createColumns = () => ({
      process_ref: [encodeProcessRef(0)],
      thread_ref: [encodeProcessThreadRef(0, 0)],
      span_id: ['span-a'],
      thread_id: ['thread-a'],
      name: ['span a'],
      primary_timing_key: ['primary'],
      status: ['finished' as const],
      start_time_ms: [0],
      end_time_ms: [1],
      duration_ms: [1],
    });

    expect(() =>
      buildArrowTraceSpanTableFromColumns({
        ...createColumns(),
        process_ref: new Float64Array([1.5]),
      }),
    ).toThrow('process_ref[0]');

    const spanTable = buildArrowTraceSpanTableFromColumns(createColumns());
    expect(() =>
      replaceArrowTraceSpanRefColumns({
        sourceTable: spanTable,
        processRef: [Number.MAX_SAFE_INTEGER + 1],
        threadRef: [encodeProcessThreadRef(0, 0)],
      }),
    ).toThrow('safe integer');
  });

  it('stores only non-primary timing projections in a native Struct sidecar', () => {
    const sidecarTable = buildArrowTraceSpanSidecarTableFromRows([
      {
        primaryTimingKey: 'envelope',
        timings: {
          envelope: {
            status: 'finished',
            startTimeMs: 0,
            endTimeMs: 10,
            durationMs: 10,
            durationMsAsString: '10 ms',
          },
          latest_start: {
            status: 'finished',
            startTimeMs: 2,
            endTimeMs: 8,
            durationMs: 6,
            durationMsAsString: '6 ms',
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

    expect(sidecarTable.getChild('timingsJson')).toBeNull();
    expect(JSON.parse(JSON.stringify(sidecarTable.getChild('timings')?.get(0)))).toEqual({
      latest_start: {
        status_code: 2,
        start_time_ms: 2,
        end_time_ms: 8,
        duration_ms: 6,
      },
    });
  });

  it('persists narrow display-only sidecars with the same canonical Arrow bytes as full rows', () => {
    const persistedSidecarRow = {
      primaryTimingKey: 'measured',
      timings: {
        measured: {
          status: 'finished',
          startTimeMs: 1,
          endTimeMs: 5,
          durationMs: 4,
          durationMsAsString: '4 ms',
        },
        secondary: {
          status: 'finished',
          startTimeMs: 2,
          endTimeMs: 4,
          durationMs: 2,
          durationMsAsString: '2 ms',
        },
      },
      userData: { component: 'example-cache', span_id: 123n },
      keywords: ['SUCCESS', 'unicode-雪'],
      crossProcessEndpointId: null,
    } satisfies TraceSpanArrowPersistedSidecarRow;
    const completeSidecarRow = {
      ...persistedSidecarRow,
      sameProcessDependencyIds: ['ignored-dependency'],
      incomingSameProcessDependencyRowIndexes: [1],
      outgoingSameProcessDependencyRowIndexes: [2],
      crossProcessDependencyEndpoints: [],
    };

    const persistedTable = buildArrowTraceSpanSidecarTableFromRows([persistedSidecarRow]);
    const completeTable = buildArrowTraceSpanSidecarTableFromRows([completeSidecarRow]);

    expect(arrow.tableToIPC(persistedTable)).toEqual(arrow.tableToIPC(completeTable));
    expect(persistedSidecarRow).not.toHaveProperty('sameProcessDependencyIds');
    expect(persistedSidecarRow).not.toHaveProperty('incomingSameProcessDependencyRowIndexes');
    expect(persistedSidecarRow).not.toHaveProperty('outgoingSameProcessDependencyRowIndexes');
    expect(persistedSidecarRow).not.toHaveProperty('crossProcessDependencyEndpoints');
  });

  it('builds direct timing Structs with byte-identical parent and child validity buffers', () => {
    for (const rowCount of [0, 1, 7, 8, 9, 63, 64, 65, 511, 512, 513]) {
      const timingColumns: Record<string, TraceSpanArrowTimingProjectionColumns> = {
        latest_start: {
          statusCode: Array.from({ length: rowCount }, (_, rowIndex) =>
            rowIndex % 5 === 1 || rowIndex % 7 === 0 ? null : 2,
          ),
          startTimeMs: Array.from({ length: rowCount }, (_, rowIndex) =>
            rowIndex % 5 === 1 ? null : rowIndex + 0.25,
          ),
          endTimeMs: Array.from({ length: rowCount }, (_, rowIndex) =>
            rowIndex % 5 === 1 || rowIndex % 3 === 0 ? null : rowIndex + 1.5,
          ),
          durationMs: Array.from({ length: rowCount }, (_, rowIndex) =>
            rowIndex % 5 === 1 ? null : 1.25,
          ),
        },
        '雪-projection': {
          statusCode: Array.from({ length: rowCount }, (_, rowIndex) =>
            rowIndex % 2 === 0 ? null : 1,
          ),
          startTimeMs: Array.from({ length: rowCount }, (_, rowIndex) =>
            rowIndex % 2 === 0 ? null : rowIndex,
          ),
          endTimeMs: Array.from({ length: rowCount }, () => null),
          durationMs: Array.from({ length: rowCount }, (_, rowIndex) =>
            rowIndex % 2 === 0 ? null : 0,
          ),
        },
      };
      Object.defineProperty(timingColumns, '__proto__', {
        configurable: true,
        enumerable: true,
        value: {
          statusCode: Array.from({ length: rowCount }, () => null),
          startTimeMs: Array.from({ length: rowCount }, () => null),
          endTimeMs: Array.from({ length: rowCount }, () => null),
          durationMs: Array.from({ length: rowCount }, () => null),
        } satisfies TraceSpanArrowTimingProjectionColumns,
        writable: true,
      });
      const timingType = new arrow.Struct([
        new arrow.Field('status_code', new arrow.Uint8(), true),
        new arrow.Field('start_time_ms', new arrow.Float64(), true),
        new arrow.Field('end_time_ms', new arrow.Float64(), true),
        new arrow.Field('duration_ms', new arrow.Float64(), true),
      ]);
      const timingEntries = Object.entries(timingColumns);
      const timingsType = new arrow.Struct(
        timingEntries.map(([timingKey]) => new arrow.Field(timingKey, timingType, true)),
      );
      const compatibilityRows = Array.from({ length: rowCount }, (_, rowIndex) =>
        Object.fromEntries(
          timingEntries.map(([timingKey, columns]) => {
            const statusCode = columns.statusCode[rowIndex] ?? null;
            const startTimeMs = columns.startTimeMs[rowIndex] ?? null;
            const endTimeMs = columns.endTimeMs[rowIndex] ?? null;
            const durationMs = columns.durationMs[rowIndex] ?? null;
            return [
              timingKey,
              statusCode == null && startTimeMs == null && endTimeMs == null && durationMs == null
                ? null
                : {
                    status_code: statusCode,
                    start_time_ms: startTimeMs,
                    end_time_ms: endTimeMs,
                    duration_ms: durationMs,
                  },
            ];
          }),
        ),
      );
      const expectedTimingVector = arrow.vectorFromArray(compatibilityRows, timingsType);
      const actualTimingTable = buildArrowTraceSpanSidecarTableFromColumns({
        rowCount,
        timings: timingColumns,
      }).select(['timings']);
      const actualTimingVector = actualTimingTable.getChild('timings')!;

      expect(arrow.tableToIPC(actualTimingTable)).toEqual(
        arrow.tableToIPC(new arrow.Table({ timings: expectedTimingVector })),
      );
      for (let timingIndex = 0; timingIndex < timingEntries.length; timingIndex += 1) {
        const actualTimingData = actualTimingVector.data[0]!.children[timingIndex]!;
        const expectedTimingData = expectedTimingVector.data[0]!.children[timingIndex]!;
        expect(actualTimingData.nullCount).toBe(expectedTimingData.nullCount);
        expect(actualTimingData.nullBitmap).toEqual(expectedTimingData.nullBitmap);
      }
      if (rowCount > 1) {
        expect(arrow.tableToIPC(actualTimingTable.slice(1, rowCount - 1))).toEqual(
          arrow.tableToIPC(
            new arrow.Table({ timings: expectedTimingVector.slice(1, rowCount - 1) }),
          ),
        );
      }
    }
  });

  it('normalizes short secondary timing columns without changing nullable struct rows', () => {
    const timingsColumn = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 3,
      timings: {
        short: {
          statusCode: [2],
          startTimeMs: [4],
          endTimeMs: [8],
          durationMs: [4],
        },
      },
    }).getChild('timings')!;

    expect(JSON.parse(JSON.stringify(timingsColumn.get(0)))).toEqual({
      short: { status_code: 2, start_time_ms: 4, end_time_ms: 8, duration_ms: 4 },
    });
    expect(JSON.parse(JSON.stringify(timingsColumn.get(1)))).toEqual({ short: null });
    expect(JSON.parse(JSON.stringify(timingsColumn.get(2)))).toEqual({ short: null });
  });

  it('builds process-local SpanRef index tables from direct chunk rows', () => {
    const processA = {
      processId: 'rank-a' as TraceProcessId,
    } satisfies Pick<ArrowTraceProcessMetadata, 'processId'>;
    const processB = {
      processId: 'rank-b' as TraceProcessId,
    } satisfies Pick<ArrowTraceProcessMetadata, 'processId'>;
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(0), encodeProcessRef(1), encodeProcessRef(0)],
      thread_ref: [0, 0, 0],
      span_id: ['a-original-10', 'b-original-20', 'a-original-30'],
      external_span_id: [null, null, null],
      thread_id: ['thread-a', 'thread-b', 'thread-a'],
      name: ['span a 10', 'span b 20', 'span a 30'],
      source: [null, null, null],
      primary_timing_key: ['primary', 'primary', 'primary'],
      status: ['finished', 'finished', 'finished'],
      start_time_ms: [0, 10, 30],
      end_time_ms: [1, 11, 31],
      duration_ms: [1, 1, 1],
      layout_top_y: [1, null, 3],
      layout_height: [0.5, null, 0.75],
    });
    const chunk = {
      chunkIndex: 7,
      chunkRef: encodeChunkRef(7),
      chunkKey: 'multi',
      processRefs: [encodeProcessRef(0), encodeProcessRef(1)],
      spanTable,
      resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTable([]),
    } satisfies ArrowTraceChunk;

    const tables = buildTraceProcessSpanRefTables([chunk], [processA, processB], {
      processIdsByIndex: [processA.processId, processB.processId],
      spanRefs: [
        encodeSpanRef(7, 2),
        Number.NaN as SpanRef,
        encodeSpanRef(7, 0),
        encodeSpanRef(7, 1),
        encodeSpanRef(7, 2),
        encodeSpanRef(7, 99),
        encodeSpanRef(20, 0),
        -1 as SpanRef,
        1.5 as SpanRef,
      ],
    });

    expect(Array.from(tables[processA.processId]!.getChild('span_ref')!.toArray())).toEqual([
      encodeSpanRef(7, 0),
      encodeSpanRef(7, 2),
    ]);
    expect(Array.from(tables[processA.processId]!.getChild('layout_top_y')!.toArray())).toEqual([
      1, 3,
    ]);
    expect(
      tables[processA.processId]!.schema.fields.some((field) => field.name === 'filter_mask'),
    ).toBe(false);
    expect(Array.from(tables[processB.processId]!.getChild('span_ref')!.toArray())).toEqual([
      encodeSpanRef(7, 1),
    ]);
    expect(tables[processB.processId]?.getChild('layout_top_y')?.get(0)).toBeNull();
    expect(
      (tables[processA.processId] as unknown as { getChild(name: string): unknown }).getChild(
        'name',
      ),
    ).toBeNull();
  });

  it('indexes only selected refs from an oversized chunk without scanning unselected rows', () => {
    const process = {
      processId: 'rank-a' as TraceProcessId,
    } satisfies Pick<ArrowTraceProcessMetadata, 'processId'>;
    const rowCount = 128;
    const rowIndexes = Array.from({ length: rowCount }, (_unused, rowIndex) => rowIndex);
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: rowIndexes.map(() => encodeProcessRef(0)),
      thread_ref: rowIndexes.map(() => 0),
      span_id: rowIndexes.map((rowIndex) => `span-${rowIndex}`),
      external_span_id: rowIndexes.map(() => null),
      thread_id: rowIndexes.map(() => 'thread-a'),
      name: rowIndexes.map((rowIndex) => `Span ${rowIndex}`),
      source: rowIndexes.map(() => null),
      primary_timing_key: rowIndexes.map(() => 'primary'),
      status: rowIndexes.map(() => 'finished'),
      start_time_ms: rowIndexes,
      end_time_ms: rowIndexes.map((rowIndex) => rowIndex + 1),
      duration_ms: rowIndexes.map(() => 1),
      layout_top_y: rowIndexes,
      layout_height: rowIndexes.map(() => 0.5),
    });
    const selectedSpanRefs = [encodeSpanRef(7, 0), encodeSpanRef(7, 63), encodeSpanRef(7, 127)];
    let rowCountReads = 0;
    const guardedSpanTable = new Proxy(spanTable, {
      get(target, property) {
        if (property === 'numRows') {
          rowCountReads += 1;
          if (rowCountReads > selectedSpanRefs.length) {
            throw new Error('Selected-span projection scanned unselected chunk rows.');
          }
        }
        return Reflect.get(target, property, target);
      },
    });
    const chunk = {
      chunkIndex: 7,
      chunkRef: encodeChunkRef(7),
      chunkKey: 'oversized',
      processRefs: [encodeProcessRef(0)],
      spanTable: guardedSpanTable,
      resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTable([]),
    } satisfies ArrowTraceChunk;

    const tables = buildTraceProcessSpanRefTables([chunk], [process], {
      processIdsByIndex: [process.processId],
      spanRefs: selectedSpanRefs,
    });

    expect(rowCountReads).toBe(0);
    expect(Array.from(tables[process.processId]!.getChild('span_ref')!.toArray())).toEqual(
      selectedSpanRefs,
    );
    expect(Array.from(tables[process.processId]!.getChild('layout_top_y')!.toArray())).toEqual([
      0, 63, 127,
    ]);
    expect(Array.from(tables[process.processId]!.getChild('layout_height')!.toArray())).toEqual([
      0.5, 0.5, 0.5,
    ]);
  });

  it('uses process-scoped chunk ids instead of stale span-table process refs', () => {
    const processA = {
      processId: 'rank-a' as TraceProcessId,
    } satisfies Pick<ArrowTraceProcessMetadata, 'processId'>;
    const processB = {
      processId: 'rank-b' as TraceProcessId,
    } satisfies Pick<ArrowTraceProcessMetadata, 'processId'>;
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [encodeProcessRef(1)],
      thread_ref: [0],
      span_id: ['span-a'],
      external_span_id: [null],
      thread_id: ['thread-a'],
      name: ['span a'],
      source: [null],
      primary_timing_key: ['primary'],
      status: ['finished'],
      start_time_ms: [0],
      end_time_ms: [1],
      duration_ms: [1],
    });
    const chunk = {
      chunkIndex: 0,
      chunkRef: encodeChunkRef(0),
      chunkKey: 'rank-a',
      processRefs: [encodeProcessRef(0)],
      processId: processA.processId,
      spanTable,
      resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTable([]),
    } satisfies ArrowTraceChunk;

    const tables = buildTraceProcessSpanRefTables([chunk], [processA, processB], {
      processIdsByIndex: [processA.processId, processB.processId],
    });

    expect(Array.from(tables[processA.processId]!.getChild('span_ref')!.toArray())).toEqual([
      encodeSpanRef(0, 0),
    ]);
    expect(
      tables[processA.processId]?.schema.fields.some((field) => field.name === 'filter_mask'),
    ).toBe(false);
    expect(tables[processB.processId]?.numRows).toBe(0);

    const selectedTables = buildTraceProcessSpanRefTables([chunk], [processA, processB], {
      processIdsByIndex: [processA.processId, processB.processId],
      spanRefs: [encodeSpanRef(0, 0)],
    });
    expect(Array.from(selectedTables[processA.processId]!.getChild('span_ref')!.toArray())).toEqual(
      [encodeSpanRef(0, 0)],
    );
    expect(selectedTables[processB.processId]?.numRows).toBe(0);

    const emptySelectedTables = buildTraceProcessSpanRefTables([chunk], [processA, processB], {
      processIdsByIndex: [processA.processId, processB.processId],
      spanRefs: [],
    });
    expect(emptySelectedTables[processA.processId]?.numRows).toBe(0);
    expect(emptySelectedTables[processB.processId]?.numRows).toBe(0);
  });

  it('round-trips optional chunk-row event refs through graph-global event tables', () => {
    const eventRef = encodeEventRefFromChunkRow(3, 9);
    const events = buildArrowTraceEventTableFromRows([
      {
        eventRef,
        eventId: 'event-chunk',
        name: 'chunk',
        atTimeMs: 10,
        userDataJson: null,
      },
      {
        eventId: 'event-legacy',
        name: 'legacy',
        atTimeMs: 20,
        userDataJson: null,
      },
    ]);
    const eventMap = buildTraceEventMap(events);

    expect(Number(events.getChild('eventRef')?.get(0))).toBe(eventRef);
    expect(events.getChild('eventRef')?.get(1)).toBeNull();
    expect(eventMap['event-chunk' as keyof typeof eventMap]?.eventRef).toBe(eventRef);
    expect(eventMap['event-legacy' as keyof typeof eventMap]?.eventRef).toBeUndefined();
  });

  it('stores exact status counts and unfinished timing bounds in chunk diagnostics', () => {
    const chunks = buildTraceChunkDataFromJSONTrace(
      createGraph('chunk-diagnostics', [
        {
          processId: 'rank-1',
          spans: [
            { spanId: 'not-started', status: 'not-started', startTimeMs: 0, endTimeMs: 0 },
            { spanId: 'unfinished', status: 'not-finished', startTimeMs: 25, endTimeMs: 0 },
          ],
        },
      ]),
    );

    expect(chunks[0]?.diagnostics).toMatchObject({
      rowCount: 2,
      notStartedSpanCount: 1,
      unfinishedSpanCount: 1,
      minTimeMs: 25,
      maxTimeMs: 26,
    });
  });

  it('includes eligible secondary timing projections in chunk diagnostic bounds', () => {
    const chunks = buildTraceChunkDataFromJSONTrace(
      createGraph('secondary-timing-diagnostics', [
        {
          processId: 'rank-1',
          spans: [
            {
              spanId: 'secondary-timing-span',
              startTimeMs: 10,
              endTimeMs: 20,
              extraTimings: {
                early: {
                  status: 'finished',
                  startTimeMs: 5,
                  endTimeMs: 8,
                  durationMs: 3,
                  durationMsAsString: '3ms',
                },
                late: {
                  status: 'finished',
                  startTimeMs: 22,
                  endTimeMs: 40,
                  durationMs: 18,
                  durationMsAsString: '18ms',
                },
                notStarted: {
                  status: 'not-started',
                  startTimeMs: -100,
                  endTimeMs: 1_000,
                  durationMs: 0,
                  durationMsAsString: 'not started',
                },
                zeroStart: {
                  status: 'finished',
                  startTimeMs: 0,
                  endTimeMs: 2_000,
                  durationMs: 2_000,
                  durationMsAsString: '2000ms',
                },
                invalidStart: {
                  status: 'finished',
                  startTimeMs: Number.NaN,
                  endTimeMs: 3_000,
                  durationMs: Number.NaN,
                  durationMsAsString: 'invalid',
                },
                unfinished: {
                  status: 'not-finished',
                  startTimeMs: 50,
                  endTimeMs: 50,
                  durationMs: 0,
                  durationMsAsString: 'incomplete',
                },
              },
            },
          ],
        },
      ]),
    );

    expect(chunks[0]?.diagnostics).toMatchObject({
      rowCount: 1,
      notStartedSpanCount: 0,
      unfinishedSpanCount: 0,
      minTimeMs: 5,
      maxTimeMs: 51,
    });
    expect(chunks[0]?.spanSidecarTable?.getChild('timings')).not.toBeNull();
  });

  it('includes eligible secondary timings when the primary timing is not started', () => {
    const chunks = buildTraceChunkDataFromJSONTrace(
      createGraph('secondary-timing-with-ineligible-primary', [
        {
          processId: 'rank-1',
          spans: [
            {
              spanId: 'not-started-primary',
              status: 'not-started',
              startTimeMs: 0,
              endTimeMs: 0,
              extraTimings: {
                available: {
                  status: 'finished',
                  startTimeMs: 7,
                  endTimeMs: 13,
                  durationMs: 6,
                  durationMsAsString: '6ms',
                },
              },
            },
          ],
        },
      ]),
    );

    expect(chunks[0]?.diagnostics).toMatchObject({
      rowCount: 1,
      notStartedSpanCount: 1,
      unfinishedSpanCount: 0,
      minTimeMs: 7,
      maxTimeMs: 13,
    });
  });

  it('ingests raw JSON trace metadata, keywords, endpoint groups, and manual span geometry', () => {
    const endpointId = 'raw-json-endpoint' as TraceCrossProcessEndpointId;
    const localEndpoint = {
      type: 'cross-process-dependency-endpoint',
      endpointId,
      spanId: 'raw-parent' as TraceSpanId,
      startRankNum: 0,
      endRankNum: 1,
      waitTimeMs: 3,
      waiting: false,
      waitNotFinished: false,
    } satisfies TraceSpan['crossProcessDependencyEndpoints'][number];
    const remoteEndpoint = {
      ...localEndpoint,
      spanId: 'raw-remote' as TraceSpanId,
      startRankNum: 1,
      endRankNum: 0,
    } satisfies TraceSpan['crossProcessDependencyEndpoints'][number];
    const localDependency = createSameProcessDependency(
      'raw-parent-child',
      'raw-parent' as TraceSpanId,
      'raw-child' as TraceSpanId,
      ['PARENT', 'rpc'],
    );
    const rawTrace = createGraph(
      'raw-json-chunk-ingestion',
      [
        {
          processId: 'rank-local',
          spans: [
            {
              spanId: 'raw-parent',
              startTimeMs: 5,
              endTimeMs: 15,
              layoutTopY: 2.5,
              layoutHeight: 1.25,
              keywords: ['worker', 'rpc'],
              crossProcessDependencyEndpoints: [localEndpoint],
              userData: { source: 'workers/handler.py:42', file: 'workers/handler.py' },
            },
            {
              spanId: 'raw-child',
              startTimeMs: 7,
              endTimeMs: 9,
              keywords: ['child'],
            },
          ],
          sameProcessDependencies: [localDependency],
        },
        {
          processId: 'rank-remote',
          spans: [
            {
              spanId: 'raw-remote',
              startTimeMs: 6,
              endTimeMs: 12,
              crossProcessDependencyEndpoints: [remoteEndpoint],
            },
          ],
        },
      ],
      [],
      'manual',
    );

    expect('spanMap' in rawTrace).toBe(false);
    expect('threadMap' in rawTrace.processes[0]!).toBe(false);
    expect(rawTrace.processes[0]?.sameProcessDependencies[0]?.keywords).toEqual(['PARENT', 'rpc']);

    const [localChunk, remoteChunk] = buildTraceChunkDataFromJSONTrace(rawTrace, {
      declaredSpanAttributePaths: [['file']],
    });

    expect(localChunk?.spanTable.getChild('source')?.get(0)).toBe('workers/handler.py:42');
    expect(localChunk?.spanTable.getChild('source')?.get(1)).toBeNull();
    expect(
      localChunk?.spanTable
        .getChildAt(localChunk.spanTable.schema.fields.findIndex((field) => field.name === 'file'))
        ?.get(0),
    ).toBe('workers/handler.py');
    expect(localChunk?.spanTable.getChild('layout_top_y')?.get(0)).toBe(2.5);
    expect(localChunk?.spanTable.getChild('layout_height')?.get(0)).toBe(1.25);
    expect(localChunk?.spanTable.getChild('layout_top_y')?.get(1)).toBeNull();
    expect(
      Array.from(
        (localChunk?.spanSidecarTable?.getChild('keywords')?.get(0) ?? []) as Iterable<string>,
      ),
    ).toEqual(['worker', 'rpc']);
    expect(
      Array.from(
        (localChunk?.resolvedSameProcessDependencyTable.getChild('keywords')?.get(0) ??
          []) as Iterable<string>,
      ),
    ).toEqual(['PARENT', 'rpc']);
    expect(localChunk?.resolvedSameProcessDependencyTable.getChild('keywordFlags')?.get(0)).toBe(1);
    expect(localChunk?.crossProcessEndpointsByEndpointId?.[endpointId]).toEqual([
      expect.objectContaining({ spanId: 'raw-parent', spanRef: encodeSpanRef(0, 0) }),
    ]);
    expect(remoteChunk?.crossProcessEndpointsByEndpointId?.[endpointId]).toEqual([
      expect.objectContaining({ spanId: 'raw-remote', spanRef: encodeSpanRef(1, 0) }),
    ]);
  });

  it.each([undefined, encodeSpanRef(0, 0), encodeSpanRef(9, 2)])(
    'publishes only core sparse endpoint fields for source ref %s',
    (sourceSpanRef) => {
      const userData = Object.freeze({ label: 'remote-worker', nested: { count: 2 } });
      const endpoint = Object.freeze({
        type: 'cross-process-dependency-endpoint' as const,
        endpointId: 'sparse-endpoint' as TraceCrossProcessEndpointId,
        spanId: 'local-span' as TraceSpanId,
        spanRef: sourceSpanRef,
        startRankNum: 0,
        endRankNum: 1,
        waitTimeMs: 1.5,
        waiting: true,
        waitNotFinished: true,
        userData,
        sourceExtension: 'not-published',
      });
      const sourceTrace = createGraph('core-sparse-endpoint', [
        {
          processId: 'local-process',
          spans: [
            {
              spanId: 'local-span',
              startTimeMs: 0,
              endTimeMs: 5,
              crossProcessDependencyEndpoints: [endpoint],
            },
          ],
        },
      ]);
      const spanRef = encodeSpanRef(0, 0);
      const expectedEndpoint = {
        type: 'cross-process-dependency-endpoint',
        endpointId: 'sparse-endpoint',
        spanId: 'local-span',
        spanRef,
        startRankNum: 0,
        endRankNum: 1,
        waitTimeMs: 1.5,
        waiting: true,
        waitNotFinished: true,
        userData,
      };

      const dataset = createTraceDatasetFromJSONTraceForTest(sourceTrace);
      const graph = createRawTestTraceGraph(dataset);
      const publishedEndpoint = dataset.crossProcessEndpointsBySpanRef?.get(spanRef)?.[0];

      expect(publishedEndpoint).toStrictEqual(expectedEndpoint);
      expect(publishedEndpoint).not.toBe(endpoint);
      expect(publishedEndpoint?.userData).toBe(userData);
      expect(graph.getSpanDetailSource(spanRef)?.crossProcessDependencyEndpoints).toStrictEqual([
        expectedEndpoint,
      ]);

      const prefixChunk = buildTraceChunkDataFromJSONTrace(
        createGraph('prefix-chunk', [
          {
            processId: 'prefix-process',
            spans: [{ spanId: 'prefix-span', startTimeMs: 0, endTimeMs: 1 }],
          },
        ]),
      )[0]!;
      const runtime = createStaticTraceGraphRuntimeSource({
        identityKey: 'rebased-core-sparse-endpoint',
        chunks: [prefixChunk, ...buildTraceChunkDataFromJSONTrace(sourceTrace)],
      });
      const rebasedGraph = new TraceGraph(runtime);
      const rebasedSpanRef = rebasedGraph.getSpanRefById(endpoint.spanId);

      expect(rebasedSpanRef).toBe(encodeSpanRef(1, 0));
      expect(
        rebasedGraph.getSpanDetailSource(rebasedSpanRef!)?.crossProcessDependencyEndpoints,
      ).toStrictEqual([{ ...expectedEndpoint, spanRef: rebasedSpanRef }]);
      expect(
        runtime.traceDataset.crossProcessEndpointsBySpanRef?.get(rebasedSpanRef!)?.[0]?.userData,
      ).toBe(userData);
      expect(endpoint.spanRef).toBe(sourceSpanRef);
      expect(endpoint.sourceExtension).toBe('not-published');
    },
  );

  it('builds raw JSON trace chunks without reading graph-wide materialization inputs', () => {
    const rawTrace = {
      ...createGraph('process-only-chunk-ingestion', [
        {
          processId: 'rank-1',
          spans: [{ spanId: 'span-1', startTimeMs: 5, endTimeMs: 12 }],
        },
      ]),
      get crossProcessDependencies(): never {
        throw new Error('Chunk ingestion must not read graph-wide dependencies.');
      },
      get events(): never {
        throw new Error('Chunk ingestion must not read graph-wide events.');
      },
      get timeExtents(): never {
        throw new Error('Chunk ingestion must not read graph-wide time extents.');
      },
    };

    const chunks = buildTraceChunkDataFromJSONTrace(rawTrace);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.processId).toBe('rank-1');
    expect(chunks[0]?.spanTable.getChild('span_id')?.get(0)).toBe('span-1');
  });

  it('builds process-scoped parser-local chunks directly from normalized processes', () => {
    const materializedTrace = materializeJSONTrace(
      createGraph('process-chunks', [
        {
          processId: 'rank-1',
          spans: [{ spanId: 'span-1', startTimeMs: 5, endTimeMs: 12 }],
        },
        {
          processId: 'rank-2',
          spans: [{ spanId: 'span-2', startTimeMs: 15, endTimeMs: 22 }],
        },
      ]),
    );

    const chunks = buildTraceChunkDataFromTraceProcesses(materializedTrace.processes);
    const runtime = createStaticTraceGraphRuntimeSource({
      identityKey: 'empty-keyword-chunks',
      chunks,
    });
    const traceGraph = new TraceGraph(runtime);

    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({
      type: 'trace-chunk-data',
      chunkKey: 'rank-1',
      processId: 'rank-1',
      refState: 'parser-local',
      diagnostics: {
        rowCount: 1,
        minTimeMs: 5,
        maxTimeMs: 12,
      },
    });
    expect(chunks[0]?.spanTable.getChild('span_id')?.get(0)).toBe('span-1');
    expect(traceGraph.getSpanKeywords(traceGraph.getSpanRefById('span-1' as TraceSpanId)!)).toEqual(
      [],
    );
    expect(chunks.map((chunk) => chunk.processes.map((process) => process.processId))).toEqual([
      ['rank-1'],
      ['rank-2'],
    ]);
  });

  it('round-trips span timings and userData through the dataset-backed runtime graph', () => {
    const graph = createGraph('arrow-round-trip', [
      {
        processId: 'rank-1',
        spans: [
          {
            spanId: 'span-1',
            startTimeMs: 10,
            endTimeMs: 20,
            extraTimings: {
              alternate: {
                status: 'finished',
                startTimeMs: 12,
                endTimeMs: 24,
                durationMs: 12,
                durationMsAsString: '12ms',
              },
            },
            keywords: ['rpc', 'leaf'],
            crossProcessDependencyEndpoints: [
              {
                type: 'cross-process-dependency-endpoint',
                endpointId:
                  'endpoint-1' as TraceSpan['crossProcessDependencyEndpoints'][number]['endpointId'],
                spanId: 'span-1' as TraceSpanId,
                startRankNum: 0,
                endRankNum: 1,
                waitTimeMs: 3,
                waiting: false,
                waitNotFinished: false,
                userData: { token: 9n },
              },
            ],
            userData: {
              traceId: 123n,
              nested: {
                value: 456n,
              },
              smallValues: [1, 2, 3],
              largeValues: [1, 2, 3, 4, 5, 6, 7, 8, 9],
              arbitrary: {
                deep: {
                  value: 'detail-only',
                },
              },
            },
          },
        ],
      },
    ]);

    const traceDataset = createTraceDatasetFromJSONTraceForTest(graph);
    const materializedGraph = materializeJSONTrace(graph);

    expect('spanMap' in traceDataset).toBe(false);
    expect(traceDataset.processes.every((process) => !('spans' in process))).toBe(true);
    expect(traceDataset.processes.every((process) => !('spanMap' in process))).toBe(true);

    const traceGraph = createRuntimeTraceGraph(graph, {});
    expect(traceGraph.threadMap).toEqual(materializedGraph.threadMap);
    const spanId = 'span-1' as TraceSpanId;
    const spanRef = traceGraph.getSpanRefById(spanId);
    const spanSidecarTable = traceDataset.spanSidecarTableMap?.['rank-1' as TraceProcessId];
    expect(spanRef).not.toBeNull();
    expect(spanSidecarTable?.getChild('timingsJson')).toBeNull();
    expect(JSON.parse(JSON.stringify(spanSidecarTable?.getChild('timings')?.get(0)))).toEqual({
      alternate: {
        status_code: 2,
        start_time_ms: 12,
        end_time_ms: 24,
        duration_ms: 12,
      },
    });
    expect(traceGraph.getSpanDetailSource(spanRef!)).toMatchObject({
      spanId,
      spanRef,
      threadId: materializedGraph.spanMap[spanId]!.threadId,
      name: materializedGraph.spanMap[spanId]!.name,
      processName: materializedGraph.spanMap[spanId]!.processName,
      primaryTimingKey: materializedGraph.spanMap[spanId]!.primaryTimingKey,
      timings: {
        primary: expect.objectContaining({
          status: 'finished',
          startTimeMs: 10,
          endTimeMs: 20,
          durationMs: 10,
        }),
        alternate: expect.objectContaining({
          status: 'finished',
          startTimeMs: 12,
          endTimeMs: 24,
          durationMs: 12,
        }),
      },
      crossProcessEndpointId: materializedGraph.spanMap[spanId]!.crossProcessEndpointId,
      crossProcessDependencyEndpoints:
        materializedGraph.spanMap[spanId]!.crossProcessDependencyEndpoints,
      userData: materializedGraph.spanMap[spanId]!.userData,
    });

    const declaredTraceGraph = new TraceGraph(
      createStaticTraceGraphRuntimeSource({
        identityKey: `${materializedGraph.name}:declared-attributes`,
        name: materializedGraph.name,
        spanLayout: materializedGraph.spanLayout,
        chunks: buildTraceChunkDataFromJSONTrace(materializedGraph, {
          declaredSpanAttributePaths: [
            ['traceId'],
            ['nested', 'value'],
            ['smallValues'],
            ['largeValues'],
          ],
        }),
        crossProcessDependencies: materializedGraph.crossProcessDependencies,
        events: materializedGraph.events,
        timeExtents: {
          minTimeMs: materializedGraph.minTimeMs,
          maxTimeMs: materializedGraph.maxTimeMs,
        },
        stats: {
          droppedSpanCount: materializedGraph.stats.droppedSpanCount,
          droppedDependencyCount: materializedGraph.stats.droppedDependencyCount,
          droppedCrossProcessDependencyCount:
            materializedGraph.stats.droppedCrossProcessDependencyCount,
        },
      }),
    );
    const declaredSpanRef = declaredTraceGraph.getSpanRefById(spanId)!;
    const spanUserDataSpy = vi.spyOn(declaredTraceGraph, 'getSpanUserData');
    const spanDetailSpy = vi.spyOn(declaredTraceGraph, 'getSpanDetailSource');

    expect(declaredTraceGraph.getSpanAttribute(declaredSpanRef, ['traceId'])).toBe(123n);
    expect(declaredTraceGraph.getSpanAttribute(declaredSpanRef, ['nested', 'value'])).toBe(456n);
    expect(declaredTraceGraph.getSpanAttribute(declaredSpanRef, ['smallValues'])).toEqual([
      1, 2, 3,
    ]);
    expect(declaredTraceGraph.getSpanAttribute(declaredSpanRef, ['largeValues'])).toBeUndefined();
    expect(declaredTraceGraph.getSpanAttribute(declaredSpanRef, ['arbitrary'])).toBeUndefined();
    expect(spanUserDataSpy).not.toHaveBeenCalled();
    expect(spanDetailSpy).not.toHaveBeenCalled();
  });

  it('round-trips manual span geometry through Arrow tables and TraceGraph sources', () => {
    const graph = createGraph(
      'manual-arrow-round-trip',
      [
        {
          processId: 'rank-1',
          spans: [
            {
              spanId: 'manual-span',
              startTimeMs: 1,
              endTimeMs: 3,
              layoutTopY: 2.5,
              layoutHeight: 1.25,
            },
          ],
        },
      ],
      [],
      'manual',
    );

    const traceDataset = createTraceDatasetFromJSONTraceForTest(graph);
    const traceGraph = createRuntimeTraceGraph(graph);
    const spanRef = traceGraph.getSpanRefById('manual-span' as TraceSpanId);

    expect(traceDataset.spanLayout).toBe('manual');
    expect(traceGraph.spanLayout).toBe('manual');
    expect(traceGraph.getSpanDetailSource(spanRef!)).toMatchObject({
      layoutTopY: 2.5,
      layoutHeight: 1.25,
    });
  });

  it('builds process-local locators', () => {
    const graph = createGraph('multi-process', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 },
          { spanId: 'rank-1-span-2', startTimeMs: 6, endTimeMs: 8 },
        ],
      },
      {
        processId: 'rank-2',
        spans: [{ spanId: 'rank-2-span-1', startTimeMs: 1, endTimeMs: 7 }],
      },
    ]);

    const traceDataset = createTraceDatasetFromJSONTraceForTest(graph);
    const traceGraph = createRuntimeTraceGraph(graph, {});
    const rankOneBlockOneRef = traceGraph.getSpanRefById('rank-1-span-1' as TraceSpanId);
    const rankOneBlockTwoRef = traceGraph.getSpanRefById('rank-1-span-2' as TraceSpanId);
    const rankTwoBlockOneRef = traceGraph.getSpanRefById('rank-2-span-1' as TraceSpanId);

    expect(traceDataset.processSpanTableMap['rank-1' as TraceProcessId].numRows).toBe(2);
    expect(traceDataset.processSpanTableMap['rank-2' as TraceProcessId].numRows).toBe(1);
    expect(traceDataset.ownerRefSnapshot.processIdsByIndex).toEqual(['rank-1', 'rank-2']);
    expect(typeof rankOneBlockOneRef).toBe('number');
    expect(
      getSpanRefProcessId(traceDataset.ownerRefSnapshot.processIdsByIndex, rankOneBlockOneRef!),
    ).toBe('rank-1');
    expect(getSpanRefRowIndex(rankOneBlockTwoRef!)).toBe(1);
    expect(
      getSpanRefProcessId(traceDataset.ownerRefSnapshot.processIdsByIndex, rankTwoBlockOneRef!),
    ).toBe('rank-2');
  });

  it('canonicalizes every process dependency table without rescanning owner ids', () => {
    const processes = Array.from({ length: 8 }, (_, processIndex) => {
      const processId = `owner-${processIndex}`;
      const parentSpanId = `${processId}-parent` as TraceSpanId;
      const childSpanId = `${processId}-child` as TraceSpanId;
      return createProcess(
        {
          processId,
          spans: [
            { spanId: parentSpanId, startTimeMs: 0, endTimeMs: 2 },
            { spanId: childSpanId, startTimeMs: 1, endTimeMs: 2 },
          ],
          sameProcessDependencies: [
            createSameProcessDependency(`dependency-${processIndex}`, parentSpanId, childSpanId),
          ],
        },
        processIndex,
      );
    });
    const processIdsByIndex = new Proxy(
      processes.map((process) => process.processId as TraceProcessId),
      {
        get(target, property, receiver) {
          if (property === 'indexOf') {
            throw new Error('Canonical dependency tables must not rescan process owner ids.');
          }
          return Reflect.get(target, property, receiver);
        },
      },
    );
    const ownerIdSpy = vi
      .spyOn(TraceIdEncoder.prototype, 'getProcessIdsByIndex')
      .mockReturnValue(processIdsByIndex);

    try {
      const chunks = buildTraceChunkDataFromTraceProcesses(processes);

      expect(chunks).toHaveLength(processes.length);
      for (const [processIndex, chunk] of chunks.entries()) {
        expect(chunk.processId).toBe(processIdsByIndex[processIndex]);
        expect(chunk.resolvedSameProcessDependencyTable.getChild('startSpanRef')?.get(0)).toBe(
          encodeSpanRef(processIndex, 0),
        );
        expect(chunk.resolvedSameProcessDependencyTable.getChild('endSpanRef')?.get(0)).toBe(
          encodeSpanRef(processIndex, 1),
        );
      }
    } finally {
      ownerIdSpy.mockRestore();
    }
  });

  it('builds one-process span-ref tables without rereading source layout rows', () => {
    const graph = createGraph('single-process', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 },
          { spanId: 'rank-1-span-2', startTimeMs: 6, endTimeMs: 8 },
        ],
      },
    ]);
    const traceDataset = createTraceDatasetFromJSONTraceForTest(graph);
    const chunk = traceDataset.chunks[0]!;
    const layoutTopYGet = vi.spyOn(chunk.spanTable.getChild('layout_top_y')!, 'get');
    const layoutHeightGet = vi.spyOn(chunk.spanTable.getChild('layout_height')!, 'get');

    const processSpanTableMap = buildTraceProcessSpanRefTables([chunk], traceDataset.processes, {
      processIdsByIndex: traceDataset.ownerRefSnapshot.processIdsByIndex,
    });

    expect(processSpanTableMap['rank-1' as TraceProcessId].numRows).toBe(2);
    expect(layoutTopYGet).not.toHaveBeenCalled();
    expect(layoutHeightGet).not.toHaveBeenCalled();
  });

  it('uses immutable table identity instead of content generations', () => {
    const process = {
      processId: 'rank-1' as TraceProcessId,
    } satisfies Pick<ArrowTraceProcessMetadata, 'processId'>;
    const buildProcessScopedChunk = (layoutTopY: number): ArrowTraceChunk => ({
      chunkIndex: 0,
      chunkRef: encodeChunkRef(0),
      chunkKey: 'single-process',
      processRefs: [encodeProcessRef(0)],
      processId: process.processId,
      spanTable: buildArrowTraceSpanTableFromColumns({
        process_ref: [encodeProcessRef(0)],
        thread_ref: [0],
        span_id: ['rank-1-span-1'],
        external_span_id: [null],
        thread_id: ['thread-a'],
        name: ['span 1'],
        source: [null],
        primary_timing_key: ['primary'],
        status: ['finished'],
        start_time_ms: [0],
        end_time_ms: [1],
        duration_ms: [1],
        layout_top_y: [layoutTopY],
        layout_height: [0.5],
      }),
      resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTable([]),
    });

    const originalChunk = buildProcessScopedChunk(1);
    const updatedChunk = buildProcessScopedChunk(2);
    const originalTable = buildTraceProcessSpanRefTables([originalChunk], [process], {
      processIdsByIndex: [process.processId],
    })[process.processId]!;
    const updatedTable = buildTraceProcessSpanRefTables([updatedChunk], [process], {
      processIdsByIndex: [process.processId],
    })[process.processId]!;

    expect(originalTable).not.toBe(updatedTable);
    expect(originalTable.getChild('layout_top_y')?.get(0)).toBe(1);
    expect(updatedTable.getChild('layout_top_y')?.get(0)).toBe(2);
    expect('generation' in originalTable).toBe(false);
    expect('generation' in updatedTable).toBe(false);
  });

  it('builds additive dependency tables while preserving compatibility dependency surfaces', () => {
    const sameProcessDependencyA = createSameProcessDependency(
      'dep-a-b',
      'rank-1-span-a' as TraceSpanId,
      'rank-1-span-b' as TraceSpanId,
      ['parent'],
      5,
    );
    const sameProcessDependencyB = createSameProcessDependency(
      'dep-b-c',
      'rank-1-span-b' as TraceSpanId,
      'rank-1-span-c' as TraceSpanId,
      ['CHAIN'],
      7,
    );
    const crossProcessDependencyA = createCrossProcessDependency(
      'dep-c-remote',
      'endpoint-c-remote',
      'rank-1-span-c' as TraceSpanId,
      'rank-2-span-1' as TraceSpanId,
      0,
      1,
      'rpc',
      ['parent'],
      11,
    );
    const crossProcessDependencyB = createCrossProcessDependency(
      'dep-a-remote',
      'endpoint-a-remote',
      'rank-1-span-a' as TraceSpanId,
      'rank-2-span-1' as TraceSpanId,
      0,
      1,
      'rpc-secondary',
      [],
      13,
    );
    const graph = createGraph(
      'dependency-tables',
      [
        {
          processId: 'rank-1',
          spans: [
            { spanId: 'rank-1-span-a', startTimeMs: 0, endTimeMs: 5 },
            { spanId: 'rank-1-span-b', startTimeMs: 6, endTimeMs: 10 },
            { spanId: 'rank-1-span-c', startTimeMs: 11, endTimeMs: 15 },
          ],
          sameProcessDependencies: [sameProcessDependencyA, sameProcessDependencyB],
        },
        {
          processId: 'rank-2',
          spans: [{ spanId: 'rank-2-span-1', startTimeMs: 1, endTimeMs: 16 }],
        },
      ],
      [crossProcessDependencyA, crossProcessDependencyB],
    );

    const traceDataset = createTraceDatasetFromJSONTraceForTest(graph);

    const typedSameProcessDependencyTableMap: Readonly<
      Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>
    > = traceDataset.sameProcessDependencyTableMap;
    const typedCrossProcessDependencyTable: Readonly<ArrowTraceCrossProcessDependencyTable> =
      traceDataset.crossProcessDependencyTable;

    const localTable = typedSameProcessDependencyTableMap['rank-1' as TraceProcessId];
    expect(localTable.numRows).toBe(2);
    expect(localTable.getChild('dependencyId')?.toArray()).toEqual([
      sameProcessDependencyA.dependencyId,
      sameProcessDependencyB.dependencyId,
    ]);
    expect(localTable.getChild('startSpanId')?.toArray()).toEqual([
      sameProcessDependencyA.startSpanId,
      sameProcessDependencyB.startSpanId,
    ]);
    expect(localTable.getChild('endSpanId')?.toArray()).toEqual([
      sameProcessDependencyA.endSpanId,
      sameProcessDependencyB.endSpanId,
    ]);
    expect(localTable.getChild('waitMode')).toBeNull();
    expect(Array.from(localTable.getChild('waitModeCode')?.toArray() ?? [])).toEqual([2, 2]);
    expect(localTable.getChild('bidirectional')?.toArray()).toEqual([false, false]);
    expect(Array.from(localTable.getChild('waitTimeMs')?.toArray() ?? [])).toEqual([5, 7]);
    expect(localTable.getChild('hasParentKeyword')).toBeNull();
    expect(Array.from(localTable.getChild('keywordFlags')?.toArray() ?? [])).toEqual([1, 0]);
    expect(traceDataset.sameProcessDependencyTableMap['rank-2' as TraceProcessId]?.numRows).toBe(0);

    expect(typedCrossProcessDependencyTable.numRows).toBe(2);
    expect(typedCrossProcessDependencyTable.getChild('dependencyId')?.toArray()).toEqual([
      crossProcessDependencyA.dependencyId,
      crossProcessDependencyB.dependencyId,
    ]);
    expect(typedCrossProcessDependencyTable.getChild('endpointId')?.toArray()).toEqual([
      crossProcessDependencyA.endpointId,
      crossProcessDependencyB.endpointId,
    ]);
    expect(
      Array.from(typedCrossProcessDependencyTable.getChild('startRankNum')?.toArray() ?? []),
    ).toEqual([0, 0]);
    expect(
      Array.from(typedCrossProcessDependencyTable.getChild('endRankNum')?.toArray() ?? []),
    ).toEqual([1, 1]);
    expect(typedCrossProcessDependencyTable.getChild('startSpanId')?.toArray()).toEqual([
      crossProcessDependencyA.startSpanId,
      crossProcessDependencyB.startSpanId,
    ]);
    expect(typedCrossProcessDependencyTable.getChild('endSpanId')?.toArray()).toEqual([
      crossProcessDependencyA.endSpanId,
      crossProcessDependencyB.endSpanId,
    ]);
    expect(typedCrossProcessDependencyTable.getChild('topology')?.toArray()).toEqual([
      'rpc',
      'rpc-secondary',
    ]);
    expect(
      Array.from(typedCrossProcessDependencyTable.getChild('waitTimeMs')?.toArray() ?? []),
    ).toEqual([11, 13]);
    expect(typedCrossProcessDependencyTable.getChild('waiting')?.toArray()).toEqual([false, false]);
    expect(typedCrossProcessDependencyTable.getChild('waitNotFinished')?.toArray()).toEqual([
      false,
      false,
    ]);
    expect(typedCrossProcessDependencyTable.getChild('hasParentKeyword')?.toArray()).toEqual([
      true,
      false,
    ]);

    expect(traceDataset.processes[0]?.sameProcessDependencies).toBeUndefined();
    expect('crossProcessDependencies' in traceDataset).toBe(false);
    expect('dependencyMap' in traceDataset).toBe(false);
    const traceGraph = createRuntimeTraceGraph(graph);
    expect(traceGraph.processes).toEqual(traceDataset.processes);
    expect(traceGraph.processes[0]?.sameProcessDependencies).toBeUndefined();
  });

  it('derives one storage chunk per process by default', () => {
    const graph = createGraph('chunk-defaults', [
      {
        processId: 'rank-1',
        spans: [{ spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 }],
      },
      {
        processId: 'rank-2',
        spans: [{ spanId: 'rank-2-span-1', startTimeMs: 1, endTimeMs: 7 }],
      },
    ]);

    const traceDataset = createTraceDatasetFromJSONTraceForTest(graph);

    expect(traceDataset.chunks.map((chunk) => chunk.chunkKey)).toEqual(['rank-1', 'rank-2']);
    expect(traceDataset.chunks.map((chunk) => chunk.chunkIndex)).toEqual([0, 1]);
    expect(traceDataset.chunks.map((chunk) => chunk.chunkRef)).toEqual([
      encodeChunkRef(0),
      encodeChunkRef(1),
    ]);
    expect(
      traceDataset.processSpanTableMap['rank-1' as TraceProcessId]?.getChild('span_ref')?.get(0),
    ).toBe(encodeSpanRef(0, 0));
    expect(traceDataset.chunks[1]?.resolvedSameProcessDependencyTable).toBe(
      traceDataset.sameProcessDependencyTableMap['rank-2' as TraceProcessId],
    );
  });

  it('resolves equivalent span locators after another process is removed', () => {
    const fullGraph = createGraph('full', [
      {
        processId: 'rank-1',
        spans: [
          { spanId: 'rank-1-span-1', startTimeMs: 0, endTimeMs: 5 },
          { spanId: 'rank-1-span-2', startTimeMs: 6, endTimeMs: 8 },
        ],
      },
      {
        processId: 'rank-2',
        spans: [{ spanId: 'rank-2-span-1', startTimeMs: 1, endTimeMs: 7 }],
      },
    ]);
    const reducedGraph = createGraph('reduced', [
      {
        processId: 'rank-2',
        spans: [{ spanId: 'rank-2-span-1', startTimeMs: 1, endTimeMs: 7 }],
      },
    ]);
    const fullTraceDataset = createTraceDatasetFromJSONTraceForTest(fullGraph);
    const reducedTraceDataset = createTraceDatasetFromJSONTraceForTest(reducedGraph);
    const fullTraceGraph = createRuntimeTraceGraph(fullGraph);
    const reducedTraceGraph = createRuntimeTraceGraph(reducedGraph);
    const fullSpanRef = fullTraceGraph.getSpanRefById('rank-2-span-1' as TraceSpanId);
    const reducedSpanRef = reducedTraceGraph.getSpanRefById('rank-2-span-1' as TraceSpanId);

    expect(
      getSpanRefProcessId(fullTraceDataset.ownerRefSnapshot.processIdsByIndex, fullSpanRef!),
    ).toBe('rank-2');
    expect(getSpanRefRowIndex(fullSpanRef!)).toBe(0);
    expect(
      getSpanRefProcessId(reducedTraceDataset.ownerRefSnapshot.processIdsByIndex, reducedSpanRef!),
    ).toBe('rank-2');
    expect(getSpanRefRowIndex(reducedSpanRef!)).toBe(0);
  });

  it('retains row-aligned span sidecar tables on structural datasets', () => {
    const processId = 'rank-1' as TraceProcessId;
    const graph = createGraph('arrow-sidecar-table', [
      {
        processId: processId,
        spans: [{ spanId: 'rank-1-span-a', startTimeMs: 0, endTimeMs: 5 }],
      },
    ]);
    const traceDataset = createTraceDatasetFromJSONTraceForTest(graph);
    const sidecarTable = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 1,
      keywords: [['arrow-keyword']],
      crossProcessEndpointId: ['arrow-endpoint'],
      userDataJson: ['{"source":"arrow"}'],
    });

    const datasetWithSidecar: TraceDataset = {
      ...traceDataset,
      spanSidecarTableMap: {
        ...traceDataset.spanSidecarTableMap,
        [processId]: sidecarTable,
      },
      chunks: traceDataset.chunks.map((chunk) =>
        chunk.processId === processId ? { ...chunk, spanSidecarTable: sidecarTable } : chunk,
      ),
    };

    expect(datasetWithSidecar.spanSidecarTableMap?.[processId]).toBe(sidecarTable);
    expect(createRawTestTraceGraph(datasetWithSidecar).spanSidecarTableMap?.[processId]).toBe(
      sidecarTable,
    );
  });

  it('reads directional cross-process dependency refs from canonical dependency rows', () => {
    const rootBlockId = 'rank-1-root' as TraceSpanId;
    const childBlockId = 'rank-2-child' as TraceSpanId;
    const crossProcessDependency = createCrossProcessDependency(
      'cross-root-child',
      'endpoint-root-child',
      rootBlockId,
      childBlockId,
      0,
      1,
      'parent',
      ['PARENT'],
    );
    const graph = createGraph(
      'cross-sidecar-refs',
      [
        {
          processId: 'rank-1',
          spans: [{ spanId: rootBlockId, startTimeMs: 0, endTimeMs: 5 }],
        },
        {
          processId: 'rank-2',
          spans: [{ spanId: childBlockId, startTimeMs: 6, endTimeMs: 10 }],
        },
      ],
      [crossProcessDependency],
    );

    const traceGraph = createRuntimeTraceGraph(graph);
    const dependencyRef = encodeCrossProcessDependencyRef(0);
    const rootSpanRef = traceGraph.getSpanRefById(rootBlockId);
    const childSpanRef = traceGraph.getSpanRefById(childBlockId);

    expect(rootSpanRef).not.toBeNull();
    expect(childSpanRef).not.toBeNull();
    expect(
      traceGraph.getSpanDirectionalDependencyRefs(rootSpanRef!, 'outgoing')
        .crossProcessDependencyRefs,
    ).toEqual([dependencyRef]);
    expect(
      traceGraph.getSpanDirectionalDependencyRefs(childSpanRef!, 'incoming')
        .crossProcessDependencyRefs,
    ).toEqual([dependencyRef]);
  });
});

function createGraph(
  name: string,
  processSpecs: ReadonlyArray<{
    processId: string;
    spans: ReadonlyArray<{
      spanId: string;
      startTimeMs: number;
      endTimeMs: number;
      status?: TraceSpan['timings'][string]['status'];
      extraTimings?: TraceSpan['timings'];
      layoutTopY?: number;
      layoutHeight?: number;
      keywords?: string[];
      crossProcessDependencyEndpoints?: TraceSpan['crossProcessDependencyEndpoints'];
      userData?: TraceSpan['userData'];
    }>;
    sameProcessDependencies?: TraceSameProcessDependency[];
  }>,
  crossProcessDependencies: ReadonlyArray<TraceCrossProcessDependency> = [],
  spanLayout?: 'auto' | 'manual',
) {
  return buildJSONTrace(
    processSpecs.map((processSpec, index) => createProcess(processSpec, index)),
    crossProcessDependencies,
    { name, spanLayout },
  );
}

function createProcess(
  processSpec: {
    processId: string;
    spans: ReadonlyArray<{
      spanId: string;
      startTimeMs: number;
      endTimeMs: number;
      status?: TraceSpan['timings'][string]['status'];
      extraTimings?: TraceSpan['timings'];
      layoutTopY?: number;
      layoutHeight?: number;
      keywords?: string[];
      crossProcessDependencyEndpoints?: TraceSpan['crossProcessDependencyEndpoints'];
      userData?: TraceSpan['userData'];
    }>;
    sameProcessDependencies?: TraceSameProcessDependency[];
  },
  index: number,
): TraceProcess {
  const thread: TraceThread = {
    type: 'trace-thread',
    name: `${processSpec.processId}-stream`,
    threadId: `${processSpec.processId}-stream` as TraceThreadId,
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
    sameProcessDependencies: processSpec.sameProcessDependencies ?? [],
    remoteDependencies: [],
  } satisfies TraceProcess;
}

function createSameProcessDependency(
  dependencyId: string,
  startSpanId: TraceSpanId,
  endSpanId: TraceSpanId,
  keywords: string[] = [],
  waitTimeMs = 0,
): TraceSameProcessDependency {
  return {
    type: 'trace-same-process-dependency',
    dependencyId: dependencyId as TraceDependencyId,
    startSpanId,
    endSpanId,
    keywords: new Set(keywords),
    waitMode: 'start-to-start',
    bidirectional: false,
    waitTimeMs,
  };
}

function createCrossProcessDependency(
  dependencyId: string,
  endpointId: string,
  startSpanId: TraceSpanId,
  endSpanId: TraceSpanId,
  startRankNum: number,
  endRankNum: number,
  topology: string,
  keywords: string[] = [],
  waitTimeMs = 0,
): TraceCrossProcessDependency {
  return {
    type: 'trace-cross-process-dependency',
    dependencyId: dependencyId as TraceDependencyId,
    endpointId: endpointId as TraceCrossProcessEndpointId,
    startRankNum,
    endRankNum,
    startSpanId,
    endSpanId,
    waitMode: 'start-to-start',
    bidirectional: false,
    topology,
    waitTimeMs,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set(keywords),
  };
}

function createBlock(
  blockSpec: {
    spanId: string;
    startTimeMs: number;
    endTimeMs: number;
    status?: TraceSpan['timings'][string]['status'];
    extraTimings?: TraceSpan['timings'];
    layoutTopY?: number;
    layoutHeight?: number;
    keywords?: string[];
    crossProcessDependencyEndpoints?: TraceSpan['crossProcessDependencyEndpoints'];
    userData?: TraceSpan['userData'];
  },
  thread: TraceThread,
): TraceSpan {
  return {
    type: 'trace-span',
    spanId: blockSpec.spanId as TraceSpanId,
    threadId: thread.threadId,
    processName: thread.processId,
    name: blockSpec.spanId,
    keywords: blockSpec.keywords ?? [],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
        status: blockSpec.status ?? 'finished',
        startTimeMs: blockSpec.startTimeMs,
        endTimeMs: blockSpec.endTimeMs,
        durationMs: blockSpec.endTimeMs - blockSpec.startTimeMs,
        durationMsAsString: `${blockSpec.endTimeMs - blockSpec.startTimeMs}ms`,
      },
      ...(blockSpec.extraTimings ?? {}),
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: blockSpec.crossProcessDependencyEndpoints ?? [],
    layoutTopY: blockSpec.layoutTopY,
    layoutHeight: blockSpec.layoutHeight,
    userData: blockSpec.userData,
  } satisfies TraceSpan;
}

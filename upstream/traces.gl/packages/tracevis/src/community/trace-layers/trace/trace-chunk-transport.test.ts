import * as arrow from 'apache-arrow';
import { describe, expect, it } from 'vitest';

import {
  buildArrowTraceSameProcessDependencyTable,
  buildArrowTraceSpanSidecarTableFromRows,
  buildArrowTraceSpanTableFromColumns,
} from './ingestion/arrow-trace';
import { deserializeArrowTraceJson } from './ingestion/arrow-trace-json';
import {
  buildTraceChunkSourceDependencyTable,
  readTraceChunkSourceDependencyRows,
} from './trace-chunk-data';
import {
  collectDehydratedTraceChunkTransferables,
  dehydrateTraceChunkData,
  hydrateTraceChunkData,
} from './trace-chunk-transport';

import type { TraceSpanArrowSidecarRow } from './ingestion/arrow-trace';
import type { TraceChunkData, TraceChunkRowWindowTable } from './trace-chunk-data';
import type { DehydratedTraceChunkRowWindowTable } from './trace-chunk-transport';
import type { TraceProcessId } from './trace-graph/trace-types';

describe('trace chunk worker transport', () => {
  it('transports Arrow spans, sidecars, dependencies, process ownership, and sparse endpoints', () => {
    const chunk = createTraceChunkData([
      {
        primaryTimingKey: 'measured',
        timings: {
          measured: {
            status: 'finished',
            startTimeMs: 0,
            endTimeMs: 1,
            durationMs: 1,
            durationMsAsString: '1 ms',
          },
          latest_start: {
            status: 'finished',
            startTimeMs: 0.25,
            endTimeMs: 0.75,
            durationMs: 0.5,
            durationMsAsString: '0.5 ms',
          },
        },
        userData: { trace_id: 123n, span_kind: 'logical' },
        keywords: ['SUCCESS'],
        sameProcessDependencyIds: [],
        incomingSameProcessDependencyRowIndexes: [],
        outgoingSameProcessDependencyRowIndexes: [],
        incomingSameProcessDependencyRefs: [7],
        outgoingSameProcessDependencyRefs: [8],
        crossProcessEndpointId: null,
        crossProcessDependencyEndpoints: [],
      },
    ]);
    const dehydrated = dehydrateTraceChunkData(chunk);
    const hydrated = hydrateTraceChunkData(structuredClone(dehydrated));

    expect(hydrated.processId).toBe(chunk.processId);
    expect(hydrated.processes[0]?.name).toBe('Process 1');
    expect(hydrated.spanTable.getChild('name')?.get(0)).toBe('span');
    expect(hydrated.crossProcessEndpointsByEndpointId).toEqual(
      chunk.crossProcessEndpointsByEndpointId,
    );
    expect(
      deserializeArrowTraceJson(hydrated.spanSidecarTable?.getChild('userDataJson')?.get(0)),
    ).toEqual({ trace_id: 123n, span_kind: 'logical' });
    expect(Array.from(hydrated.spanSidecarTable?.getChild('keywords')?.get(0) ?? [])).toEqual([
      'SUCCESS',
    ]);
    expect(readTraceChunkSourceDependencyRows(hydrated.sourceDependencyTable!)).toEqual([
      {
        dependencyKind: 'parent',
        startExternalSpanId: 'head:parent',
        endExternalSpanId: 'head:1',
        waitMode: 'child-start-to-child-start',
      },
    ]);
    expect(hydrated.refState).toBe('parser-local');
  });

  it('never transports source-owned publication data', () => {
    const chunk = {
      ...createTraceChunkData([]),
      sourceData: { response: 'must stay source-owned', credentials: 'not transferable' },
    } satisfies TraceChunkData;
    const dehydrated = dehydrateTraceChunkData(chunk);
    const hydrated = hydrateTraceChunkData(structuredClone(dehydrated));

    expect(dehydrated).not.toHaveProperty('sourceData');
    expect(hydrated).not.toHaveProperty('sourceData');
  });

  it('transfers compact owned backings while copying materially oversized Arrow slices', () => {
    const chunk = createTraceChunkData([]);
    const compactBacking = new ArrayBuffer(16);
    const compactValues = new Float64Array(compactBacking, 0, 1);
    compactValues[0] = 1.5;
    const oversizedBacking = new ArrayBuffer(256);
    const oversizedValues = new Float64Array(oversizedBacking, 0, 1);
    oversizedValues[0] = 0.25;
    const dehydrated = dehydrateTraceChunkData({
      ...chunk,
      spanTable: chunk.spanTable
        .setChild('duration_ms', createFloat64Vector(compactValues))
        .setChild('start_time_ms', createFloat64Vector(oversizedValues)),
    });
    const durationValues = getDehydratedChunkColumnBuffer(dehydrated, 'duration_ms');
    const startValues = getDehydratedChunkColumnBuffer(dehydrated, 'start_time_ms');
    const transferables = collectDehydratedTraceChunkTransferables(dehydrated);
    const transported = structuredClone(dehydrated, { transfer: transferables });

    expect(durationValues.buffer).toBe(compactBacking);
    expect(startValues.buffer).not.toBe(oversizedBacking);
    expect(compactBacking.byteLength).toBe(0);
    expect(oversizedBacking.byteLength).toBe(256);
    expect(new Set(transferables).size).toBe(transferables.length);
    expect(hydrateTraceChunkData(transported).spanTable.getChild('duration_ms')?.get(0)).toBe(1.5);
    expect(hydrateTraceChunkData(transported).spanTable.getChild('start_time_ms')?.get(0)).toBe(
      0.25,
    );
  });

  it('packs empty and multiple overlap ranges into transferable offsets and timing columns', () => {
    const rowWindowTable = {
      overlapRangesByRow: [
        [],
        [{ startTimeMs: 1.25, endTimeMs: 2.5 }],
        [
          { startTimeMs: -3, endTimeMs: -1 },
          { startTimeMs: 4, endTimeMs: 9.75 },
        ],
        [],
      ],
    } satisfies TraceChunkRowWindowTable;
    const dehydrated = dehydrateTraceChunkData({
      ...createTraceChunkData([]),
      rowWindowTable,
    });
    const windows = dehydrated.rowWindowTable as DehydratedTraceChunkRowWindowTable;
    const offsetsBuffer = windows.rowOffsets.buffer;
    const timingsBuffer = windows.timingPairs.buffer;
    const transferables = collectDehydratedTraceChunkTransferables(dehydrated);

    expect(windows.type).toBe('dehydrated-trace-chunk-row-window-table');
    expect(Array.from(windows.rowOffsets)).toEqual([0, 0, 1, 3, 3]);
    expect(Array.from(windows.timingPairs)).toEqual([1.25, 2.5, -3, -1, 4, 9.75]);
    expect(transferables).toContain(offsetsBuffer);
    expect(transferables).toContain(timingsBuffer);

    const transported = structuredClone(dehydrated, { transfer: transferables });

    expect(offsetsBuffer.byteLength).toBe(0);
    expect(timingsBuffer.byteLength).toBe(0);
    expect(hydrateTraceChunkData(transported).rowWindowTable).toEqual(rowWindowTable);
  });

  it('preserves nonfinite timing values and signed zero in transferred Float64 columns', () => {
    const dehydrated = dehydrateTraceChunkData({
      ...createTraceChunkData([]),
      rowWindowTable: {
        overlapRangesByRow: [
          [
            { startTimeMs: Number.NaN, endTimeMs: Number.POSITIVE_INFINITY },
            { startTimeMs: Number.NEGATIVE_INFINITY, endTimeMs: -0 },
          ],
        ],
      },
    });
    const transported = structuredClone(dehydrated, {
      transfer: collectDehydratedTraceChunkTransferables(dehydrated),
    });
    const ranges = hydrateTraceChunkData(transported).rowWindowTable?.overlapRangesByRow[0];

    expect(ranges?.[0]?.startTimeMs).toBeNaN();
    expect(ranges?.[0]?.endTimeMs).toBe(Number.POSITIVE_INFINITY);
    expect(ranges?.[1]?.startTimeMs).toBe(Number.NEGATIVE_INFINITY);
    expect(Object.is(ranges?.[1]?.endTimeMs, -0)).toBe(true);
  });

  it.each([{ overlapRangesByRow: [] }, { overlapRangesByRow: [[], [], []] }])(
    'round-trips row-window tables without timing ranges',
    ({ overlapRangesByRow }) => {
      const dehydrated = dehydrateTraceChunkData({
        ...createTraceChunkData([]),
        rowWindowTable: { overlapRangesByRow },
      });
      const windows = dehydrated.rowWindowTable as DehydratedTraceChunkRowWindowTable;
      const transported = structuredClone(dehydrated, {
        transfer: collectDehydratedTraceChunkTransferables(dehydrated),
      });

      expect(windows.rowOffsets.byteLength).toBe(0);
      expect(hydrateTraceChunkData(transported).rowWindowTable?.overlapRangesByRow).toEqual(
        overlapRangesByRow,
      );
    },
  );

  it('retains missing, null, legacy, and malformed structural row-window metadata', () => {
    const base = createTraceChunkData([]);
    const nullWindows = {
      ...base,
      rowWindowTable: null as unknown as TraceChunkRowWindowTable,
    } satisfies TraceChunkData;
    const legacyWindows = {
      overlapRangesByRow: [[{ startTimeMs: 3, endTimeMs: 5 }]],
    } satisfies TraceChunkRowWindowTable;
    const unusualWindows = {
      overlapRangesByRow: [[{ startTimeMs: '3', endTimeMs: 5 }]],
    } as unknown as TraceChunkRowWindowTable;

    expect(hydrateTraceChunkData(dehydrateTraceChunkData(base)).rowWindowTable).toBeUndefined();
    expect(hydrateTraceChunkData(dehydrateTraceChunkData(nullWindows)).rowWindowTable).toBeNull();
    expect(
      hydrateTraceChunkData({ ...dehydrateTraceChunkData(base), rowWindowTable: legacyWindows })
        .rowWindowTable,
    ).toBe(legacyWindows);
    expect(
      dehydrateTraceChunkData({ ...base, rowWindowTable: unusualWindows }).rowWindowTable,
    ).toBe(unusualWindows);
  });

  it('deduplicates offset and timing columns that share one transferable backing', () => {
    const backing = new ArrayBuffer(24);
    const rowOffsets = new Uint32Array(backing, 0, 2);
    const timingPairs = new Float64Array(backing, 8, 2);
    rowOffsets.set([0, 1]);
    timingPairs.set([10, 20]);
    const dehydrated = {
      ...dehydrateTraceChunkData(createTraceChunkData([])),
      rowWindowTable: {
        type: 'dehydrated-trace-chunk-row-window-table',
        rowOffsets,
        timingPairs,
      },
    } satisfies ReturnType<typeof dehydrateTraceChunkData>;
    const transferables = collectDehydratedTraceChunkTransferables(dehydrated);

    expect(transferables.filter((candidate) => candidate === backing)).toHaveLength(1);
    const transported = structuredClone(dehydrated, { transfer: transferables });
    expect(backing.byteLength).toBe(0);
    expect(hydrateTraceChunkData(transported).rowWindowTable?.overlapRangesByRow).toEqual([
      [{ startTimeMs: 10, endTimeMs: 20 }],
    ]);
  });

  it.each([new Uint32Array([0, 2]), new Uint32Array([0, 0xffffffff, 1])])(
    'rejects invalid transferred row-window offsets before allocating range arrays',
    (rowOffsets) => {
      const dehydrated = {
        ...dehydrateTraceChunkData(createTraceChunkData([])),
        rowWindowTable: {
          type: 'dehydrated-trace-chunk-row-window-table',
          rowOffsets,
          timingPairs: new Float64Array([1, 2]),
        },
      } satisfies ReturnType<typeof dehydrateTraceChunkData>;

      expect(() => hydrateTraceChunkData(dehydrated)).toThrow(
        'Invalid transferred trace chunk row-window offsets.',
      );
    },
  );
});

/** Builds one parser-owned Float64 vector over the exact supplied backing. */
function createFloat64Vector(values: Float64Array): arrow.Vector<arrow.Float64> {
  return arrow.makeVector(
    arrow.makeData({
      type: new arrow.Float64(),
      length: values.length,
      nullCount: 0,
      data: values,
    }),
  ) as arrow.Vector<arrow.Float64>;
}

/** Reads one transferred Arrow backing without allocating compatibility row objects. */
function getDehydratedChunkColumnBuffer(
  chunk: ReturnType<typeof dehydrateTraceChunkData>,
  name: string,
): ArrayBufferView {
  const index = chunk.spanTable.schema.fields.findIndex((field) => field.name === name);
  const values = chunk.spanTable.batches[0]?.data.children[index]?.buffers[arrow.BufferType.DATA];
  if (!ArrayBuffer.isView(values)) {
    throw new Error(`Expected a dehydrated ${name} column.`);
  }
  return values;
}

/** Builds one representative parser-local chunk with optional rich sidecar rows. */
function createTraceChunkData(
  spanSidecarRows: readonly TraceSpanArrowSidecarRow[],
): TraceChunkData {
  return {
    type: 'trace-chunk-data',
    chunkKey: 'process-1',
    processId: 'process-1' as TraceProcessId,
    processes: [
      {
        type: 'trace-process',
        processId: 'process-1' as TraceProcessId,
        name: 'Process 1',
        tags: [],
        rankNum: 0,
        processOrder: 0,
        stepNum: 0,
        threads: [],
        threadMap: {},
        instants: [],
        instantMap: {},
        threadInstantMap: {},
        counters: [],
        counterMap: {},
        threadCounterMap: {},
        sameProcessDependencies: [],
        remoteDependencies: [],
      },
    ],
    spanTable: buildArrowTraceSpanTableFromColumns({
      span_id: ['span-1'],
      external_span_id: ['head:1'],
      thread_id: ['thread-1'],
      name: ['span'],
      source: [null],
      primary_timing_key: ['measured'],
      status: ['finished'],
      start_time_ms: [0],
      end_time_ms: [1],
      duration_ms: [1],
    }),
    resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTable([]),
    spanSidecarTable: buildArrowTraceSpanSidecarTableFromRows(spanSidecarRows),
    sourceDependencyTable: buildTraceChunkSourceDependencyTable([
      {
        dependencyKind: 'parent',
        startExternalSpanId: 'head:parent',
        endExternalSpanId: 'head:1',
        waitMode: 'child-start-to-child-start',
      },
    ]),
    crossProcessEndpointsByEndpointId: {},
    diagnostics: {
      rowCount: 1,
      notStartedSpanCount: 0,
      unfinishedSpanCount: 0,
      invalidRecordCount: 0,
      minTimeMs: 0,
      maxTimeMs: 1,
      warningCounters: {},
    },
    refState: 'parser-local',
  };
}

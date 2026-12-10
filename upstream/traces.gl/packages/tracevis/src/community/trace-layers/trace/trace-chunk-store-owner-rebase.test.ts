import { Bool, Float64, makeVector, Table, Vector, vectorFromArray } from 'apache-arrow';
import { describe, expect, it } from 'vitest';

import {
  buildArrowFloat64Vector,
  buildArrowTraceSameProcessDependencyTable,
} from './ingestion/arrow-trace';
import { buildSyntheticArrowTraceFixture } from './test-stubs/synthetic-arrow-trace';
import { createStaticTraceChunkStore } from './trace-chunk-store';
import {
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
  getSpanRefChunkIndex,
  getThreadRefProcessIndex,
  MAX_SPAN_REF_ROW_INDEX,
} from './trace-graph/trace-id-encoder';

import type {
  ArrowTraceSameProcessDependencyTable,
  ArrowTraceSpanTable,
} from './ingestion/arrow-trace';
import type { TraceChunkData } from './trace-chunk-data';
import type { ThreadRef } from './trace-graph/trace-id-encoder';
import type { SpanRef } from './trace-graph/trace-types';

describe('TraceChunkStore canonical owner and endpoint ref rebasing', () => {
  it('keeps unchanged dense owner and endpoint buffers without creating validity bitmaps', () => {
    const [chunk] = createDenseOwnerChunks('owner-rebase-unchanged', 12, 1);
    const processData = requireFloat64Data(chunk!.spanTable, 'process_ref');
    const threadData = requireFloat64Data(chunk!.spanTable, 'thread_ref');
    const startData = requireFloat64Data(chunk!.resolvedSameProcessDependencyTable, 'startSpanRef');
    const endData = requireFloat64Data(chunk!.resolvedSameProcessDependencyTable, 'endSpanRef');

    expect(
      [processData, threadData, startData, endData].map((data) => data.nullBitmap.length),
    ).toEqual([0, 0, 0, 0]);

    const store = createStaticTraceChunkStore({
      identityKey: 'owner-rebase-unchanged-result',
      chunks: [chunk!],
    });

    expect(store.getLoadedChunk(chunk!.chunkKey)?.spanTable).toBe(chunk!.spanTable);
    expect(
      [processData, threadData, startData, endData].map((data) => data.nullBitmap.length),
    ).toEqual([0, 0, 0, 0]);
    expect(processData.values[0]).toBe(encodeProcessRef(0));
    expect(startData.values[0]).toBe(encodeSpanRef(0, 0));
  });

  it('rebases sparse owners and endpoints in place while retaining every Arrow Data and buffer', () => {
    const [first, second] = createDenseOwnerChunks('owner-rebase-sparse', 20, 2);
    const processData = requireFloat64Data(second!.spanTable, 'process_ref');
    const threadData = requireFloat64Data(second!.spanTable, 'thread_ref');
    const startData = requireFloat64Data(
      second!.resolvedSameProcessDependencyTable,
      'startSpanRef',
    );
    const endData = requireFloat64Data(second!.resolvedSameProcessDependencyTable, 'endSpanRef');
    const valueBuffers = [processData, threadData, startData, endData].map((data) => data.values);

    const store = createStaticTraceChunkStore({
      identityKey: 'owner-rebase-sparse-result',
      chunks: [second!, first!],
    });

    const finalized = store.getLoadedChunk(second!.chunkKey)!;
    expect(finalized.spanTable).toBe(second!.spanTable);
    expect(finalized.resolvedSameProcessDependencyTable).toBe(
      second!.resolvedSameProcessDependencyTable,
    );
    expect([
      requireFloat64Data(finalized.spanTable, 'process_ref'),
      requireFloat64Data(finalized.spanTable, 'thread_ref'),
      requireFloat64Data(finalized.resolvedSameProcessDependencyTable, 'startSpanRef'),
      requireFloat64Data(finalized.resolvedSameProcessDependencyTable, 'endSpanRef'),
    ]).toEqual([processData, threadData, startData, endData]);
    expect([processData, threadData, startData, endData].map((data) => data.values)).toEqual(
      valueBuffers,
    );
    expect(processData.values[0]).toBe(encodeProcessRef(0));
    expect(threadData.values[0]).toBe(encodeProcessThreadRef(0, 0));
    expect(startData.values[0]).toBe(encodeSpanRef(0, 0));
    expect(endData.values[0]).toBe(encodeSpanRef(0, 1));
    expect(
      [processData, threadData, startData, endData].every((data) => data.nullBitmap.length > 0),
    ).toBe(true);
  });

  it('materializes both owner and endpoint validity bitmaps when only one paired column changes', () => {
    const [, second] = createDenseOwnerChunks('owner-rebase-paired-bitmaps', 20, 2);
    const processData = requireFloat64Data(second!.spanTable, 'process_ref');
    const threadData = requireFloat64Data(second!.spanTable, 'thread_ref');
    const startData = requireFloat64Data(
      second!.resolvedSameProcessDependencyTable,
      'startSpanRef',
    );
    const endData = requireFloat64Data(second!.resolvedSameProcessDependencyTable, 'endSpanRef');
    processData.values.fill(encodeProcessRef(0));
    for (let rowIndex = 0; rowIndex < startData.length; rowIndex += 1) {
      startData.values[rowIndex] = encodeSpanRef(0, rowIndex);
    }

    createStaticTraceChunkStore({
      identityKey: 'owner-rebase-paired-bitmaps-result',
      chunks: [second!],
    });

    expect(processData.values[0]).toBe(encodeProcessRef(0));
    expect(threadData.values[0]).toBe(encodeProcessThreadRef(0, 0));
    expect(startData.values[0]).toBe(encodeSpanRef(0, 0));
    expect(endData.values[0]).toBe(encodeSpanRef(0, 1));
    expect(
      [processData, threadData, startData, endData].every((data) => data.nullBitmap.length > 0),
    ).toBe(true);
  });

  it('normalizes dirty logical validity bits while preserving preexisting padding bits', () => {
    const [, second] = createDenseOwnerChunks('owner-rebase-dirty-bitmap', 36, 2);
    const endData = requireFloat64Data(second!.resolvedSameProcessDependencyTable, 'endSpanRef');
    Object.assign(endData, { nullBitmap: new Uint8Array([0, 0, 0b1010_0000]), _nullCount: 0 });

    createStaticTraceChunkStore({
      identityKey: 'owner-rebase-dirty-bitmap-result',
      chunks: [second!],
    });

    expect(Array.from(endData.nullBitmap)).toEqual([255, 255, 0b1010_0001]);
    expect(endData.nullCount).toBe(0);
    expect(endData.values[0]).toBe(encodeSpanRef(0, 1));
  });

  it('grows an undersized validity bitmap to the same all-valid Arrow representation', () => {
    const [, second] = createDenseOwnerChunks('owner-rebase-short-bitmap', 36, 2);
    const endData = requireFloat64Data(second!.resolvedSameProcessDependencyTable, 'endSpanRef');
    Object.assign(endData, { nullBitmap: new Uint8Array([255]), _nullCount: 0 });

    createStaticTraceChunkStore({
      identityKey: 'owner-rebase-short-bitmap-result',
      chunks: [second!],
    });

    expect(endData.nullBitmap.length).toBeGreaterThanOrEqual(Math.ceil(endData.length / 8));
    expect(Array.from(endData.nullBitmap).every((byte) => byte === 255)).toBe(true);
    expect(endData.nullCount).toBe(0);
  });

  it.each(['sliced', 'multibatch'] as const)(
    'retains the checked compatibility path for %s dependency endpoint vectors',
    (shape) => {
      const [first] = createDenseOwnerChunks('owner-rebase-vector-' + shape, 10, 1);
      const sourceValues = Array.from(
        requireFloat64Data(first!.resolvedSameProcessDependencyTable, 'endSpanRef').values,
      );
      const midpoint = Math.ceil(sourceValues.length / 2);
      const replacement =
        shape === 'sliced'
          ? vectorFromArray([encodeSpanRef(0, 0), ...sourceValues], new Float64()).slice(1)
          : new Vector([
              ...vectorFromArray(sourceValues.slice(0, midpoint), new Float64()).data,
              ...vectorFromArray(sourceValues.slice(midpoint), new Float64()).data,
            ]);
      const dependencyTable = first!.resolvedSameProcessDependencyTable.setChild(
        'endSpanRef',
        replacement,
      ) as unknown as ArrowTraceSameProcessDependencyTable;
      const chunk = { ...first!, resolvedSameProcessDependencyTable: dependencyTable };

      const store = createStaticTraceChunkStore({
        identityKey: 'owner-rebase-vector-' + shape + '-result',
        chunks: [chunk],
      });

      expect(store.getLoadedChunk(chunk.chunkKey)?.resolvedSameProcessDependencyTable).toBe(
        dependencyTable,
      );
      expect(dependencyTable.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(0, 1));
      expect(dependencyTable.getChild('endSpanRef')?.get(sourceValues.length - 1)).toBe(
        encodeSpanRef(0, sourceValues.length),
      );
    },
  );

  it('rejects the reserved packed span row before mutating either endpoint buffer', () => {
    const [, second] = createDenseOwnerChunks('owner-rebase-reserved-row', 20, 2);
    const startData = requireFloat64Data(
      second!.resolvedSameProcessDependencyTable,
      'startSpanRef',
    );
    const endData = requireFloat64Data(second!.resolvedSameProcessDependencyTable, 'endSpanRef');
    endData.values[1] = encodeSpanRef(1, MAX_SPAN_REF_ROW_INDEX) + 1;
    const originalStarts = Array.from(startData.values);
    const originalEnds = Array.from(endData.values);

    expect(() =>
      createStaticTraceChunkStore({
        identityKey: 'owner-rebase-reserved-row-result',
        chunks: [second!],
      }),
    ).toThrow(/rowIndex/);

    expect(Array.from(startData.values)).toEqual(originalStarts);
    expect(Array.from(endData.values)).toEqual(originalEnds);
  });

  it.each([
    'out-of-bounds source endpoint',
    'out-of-bounds destination endpoint',
    'invalid span status',
    'invalid wait mode',
    'nonfinite span start',
    'nonfinite span end',
    'nonfinite dependency wait',
  ] as const)(
    'rejects %s before changing either second-chunk endpoint buffer and permits a repaired retry',
    (invalidField) => {
      const [first] = createDenseOwnerChunks('owner-rebase-atomic-first-' + invalidField, 12, 1);
      const [second] = createDenseOwnerChunks('owner-rebase-atomic-second-' + invalidField, 12, 1);
      const startData = requireFloat64Data(
        second!.resolvedSameProcessDependencyTable,
        'startSpanRef',
      );
      const endData = requireFloat64Data(second!.resolvedSameProcessDependencyTable, 'endSpanRef');
      const invalidColumnName =
        invalidField === 'out-of-bounds source endpoint'
          ? 'startSpanRef'
          : invalidField === 'out-of-bounds destination endpoint'
            ? 'endSpanRef'
            : invalidField === 'invalid span status'
              ? 'status_code'
              : invalidField === 'invalid wait mode'
                ? 'waitModeCode'
                : invalidField === 'nonfinite span start'
                  ? 'start_time_ms'
                  : invalidField === 'nonfinite span end'
                    ? 'end_time_ms'
                    : 'waitTimeMs';
      const invalidTable =
        invalidColumnName === 'status_code' ||
        invalidColumnName === 'start_time_ms' ||
        invalidColumnName === 'end_time_ms'
          ? second!.spanTable
          : second!.resolvedSameProcessDependencyTable;
      const invalidData = (invalidTable as unknown as Table).getChild(invalidColumnName)!.data[0]!;
      const invalidRowIndex = 1;
      const originalInvalidValue = invalidData.values[invalidRowIndex]!;
      invalidData.values[invalidRowIndex] = invalidField.startsWith('out-of-bounds')
        ? encodeSpanRef(0, second!.spanTable.numRows + 3)
        : invalidField.startsWith('invalid')
          ? 255
          : Number.NaN;
      const originalStarts = Array.from(startData.values);
      const originalEnds = Array.from(endData.values);
      const originalStartBitmap = startData.nullBitmap;
      const originalEndBitmap = endData.nullBitmap;
      const originalStartBitmapBytes = Array.from(originalStartBitmap);
      const originalEndBitmapBytes = Array.from(originalEndBitmap);

      expect(() =>
        createStaticTraceChunkStore({
          identityKey: 'owner-rebase-atomic-rejected-' + invalidField,
          chunks: [first!, second!],
        }),
      ).toThrow(/Invalid finalized dense dependency row [01]\./);

      expect(Array.from(startData.values)).toEqual(originalStarts);
      expect(Array.from(endData.values)).toEqual(originalEnds);
      expect(startData.nullBitmap).toBe(originalStartBitmap);
      expect(endData.nullBitmap).toBe(originalEndBitmap);
      expect(Array.from(startData.nullBitmap)).toEqual(originalStartBitmapBytes);
      expect(Array.from(endData.nullBitmap)).toEqual(originalEndBitmapBytes);

      invalidData.values[invalidRowIndex] = originalInvalidValue;
      const retried = createStaticTraceChunkStore({
        identityKey: 'owner-rebase-atomic-retried-' + invalidField,
        chunks: [first!, second!],
      });
      expect(retried.getLoadedChunk(second!.chunkKey)?.resolvedSameProcessDependencyTable).toBe(
        second!.resolvedSameProcessDependencyTable,
      );
      expect(startData.values[0]).toBe(encodeSpanRef(1, 0));
      expect(endData.values[0]).toBe(encodeSpanRef(1, 1));
    },
  );

  it.each(['status_code', 'waitModeCode'] as const)(
    'rejects a logical Bool %s column instead of accepting its packed Uint8 storage as an enum',
    (columnName) => {
      const [source] = createDenseOwnerChunks(
        'owner-rebase-wrong-logical-type-' + columnName,
        12,
        1,
      );
      const table =
        columnName === 'status_code'
          ? source!.spanTable
          : source!.resolvedSameProcessDependencyTable;
      const malformed = makeVector({
        type: new Bool(),
        length: table.numRows,
        nullCount: 0,
        data: new Uint8Array(64),
      });
      const replaced = (table as unknown as Table).setChild(columnName, malformed);
      const chunk =
        columnName === 'status_code'
          ? { ...source!, spanTable: replaced as unknown as ArrowTraceSpanTable }
          : {
              ...source!,
              resolvedSameProcessDependencyTable:
                replaced as unknown as ArrowTraceSameProcessDependencyTable,
            };

      expect(() =>
        createStaticTraceChunkStore({
          identityKey: 'owner-rebase-wrong-logical-type-result-' + columnName,
          chunks: [chunk],
        }),
      ).toThrow(/Invalid finalized dense dependency row 0\./);
    },
  );

  it('preserves checked source snapshots when dependency endpoint vectors share one buffer', () => {
    const [, second] = createDenseOwnerChunks('owner-rebase-aliased-dependencies', 20, 2);
    const sourceValues = requireFloat64Data(
      second!.resolvedSameProcessDependencyTable,
      'startSpanRef',
    ).values;
    const sharedValues = Float64Array.from(sourceValues);
    const sharedVector = buildArrowFloat64Vector(sharedValues);
    const dependencyTable = second!.resolvedSameProcessDependencyTable
      .setChild('startSpanRef', sharedVector)
      .setChild('endSpanRef', sharedVector) as unknown as ArrowTraceSameProcessDependencyTable;
    const chunk = { ...second!, resolvedSameProcessDependencyTable: dependencyTable };

    const store = createStaticTraceChunkStore({
      identityKey: 'owner-rebase-aliased-dependencies-result',
      chunks: [chunk],
    });

    expect(store.getLoadedChunk(chunk.chunkKey)?.resolvedSameProcessDependencyTable).toBe(
      dependencyTable,
    );
    expect(requireFloat64Data(dependencyTable, 'startSpanRef').values.buffer).toBe(
      sharedValues.buffer,
    );
    expect(requireFloat64Data(dependencyTable, 'endSpanRef').values.buffer).toBe(
      sharedValues.buffer,
    );
    expect(Array.from(sharedValues)).toEqual(
      Array.from({ length: sharedValues.length }, (_, rowIndex) => encodeSpanRef(0, rowIndex)),
    );
  });

  it('keeps the compatibility owner rewrite when process and thread buffers overlap', () => {
    const [, second] = createDenseOwnerChunks('owner-rebase-aliased-owners', 20, 2);
    const rowCount = second!.spanTable.numRows;
    const sharedValues = new Float64Array(rowCount + 1);
    const processValues = sharedValues.subarray(0, rowCount);
    const threadValues = sharedValues.subarray(1, rowCount + 1);
    processValues.fill(encodeProcessRef(1));
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      threadValues[rowIndex] = encodeProcessThreadRef(1, rowIndex % 2);
    }
    const spanTable = second!.spanTable
      .setChild('process_ref', buildArrowFloat64Vector(processValues))
      .setChild(
        'thread_ref',
        buildArrowFloat64Vector(threadValues),
      ) as unknown as ArrowTraceSpanTable;
    const chunk = {
      ...second!,
      spanTable,
      resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTable([]),
    };

    const store = createStaticTraceChunkStore({
      identityKey: 'owner-rebase-aliased-owners-result',
      chunks: [chunk],
    });

    expect(store.getLoadedChunk(chunk.chunkKey)?.spanTable).toBe(spanTable);
    expect(requireFloat64Data(spanTable, 'process_ref').values.buffer).toBe(sharedValues.buffer);
    expect(requireFloat64Data(spanTable, 'thread_ref').values.buffer).toBe(sharedValues.buffer);
    expect(Array.from(threadValues)).toEqual(
      Array.from({ length: rowCount }, (_, rowIndex) => encodeProcessThreadRef(0, rowIndex % 2)),
    );
  });

  it('preserves existing global thread slots when replacement process metadata reorders threads', () => {
    const [first] = createDenseOwnerChunks('owner-rebase-thread-order-first', 12, 1);
    const [replacement] = createDenseOwnerChunks('owner-rebase-thread-order-second', 12, 1);
    const process = replacement!.processes[0]!;
    const reordered = {
      ...replacement!,
      processes: [{ ...process, threads: [...process.threads].reverse() }],
    } satisfies TraceChunkData;

    const store = createStaticTraceChunkStore({
      identityKey: 'owner-rebase-thread-order-result',
      chunks: [first!, reordered],
    });

    const threadColumn = store.getLoadedChunk(reordered.chunkKey)?.spanTable.getChild('thread_ref');
    expect(threadColumn?.get(0)).toBe(encodeProcessThreadRef(0, 1));
    expect(threadColumn?.get(1)).toBe(encodeProcessThreadRef(0, 0));
    expect(
      getSpanRefChunkIndex(
        reordered.resolvedSameProcessDependencyTable.getChild('startSpanRef')!.get(0)! as SpanRef,
      ),
    ).toBe(1);
  });

  it('retains process-scoped owner lookup when globally duplicated thread IDs collide', () => {
    const [first, second] = createDenseOwnerChunks('owner-rebase-duplicate-threads', 20, 2);
    const firstProcess = first!.processes[0]!;
    const secondProcess = second!.processes[0]!;
    const collidingThreads = secondProcess.threads.map((thread, index) => ({
      ...thread,
      threadId: firstProcess.threads[index]!.threadId,
    }));
    const colliding = {
      ...second!,
      processes: [
        {
          ...secondProcess,
          threads: collidingThreads,
          threadMap: Object.fromEntries(
            collidingThreads.map((thread) => [thread.threadId, thread]),
          ),
        },
      ],
    } satisfies TraceChunkData;

    const store = createStaticTraceChunkStore({
      identityKey: 'owner-rebase-duplicate-threads-result',
      chunks: [first!, colliding],
    });

    const threadRef = store
      .getLoadedChunk(colliding.chunkKey)
      ?.spanTable.getChild('thread_ref')
      ?.get(0);
    expect(threadRef).toBe(encodeProcessThreadRef(1, 0));
    expect(getThreadRefProcessIndex(threadRef! as ThreadRef)).toBe(1);
  });

  it('retains nullable endpoint rejection on the original checked finalization path', () => {
    const [, second] = createDenseOwnerChunks('owner-rebase-null-endpoint', 20, 2);
    const endData = requireFloat64Data(second!.resolvedSameProcessDependencyTable, 'endSpanRef');
    endData.setValid(1, false);

    expect(() =>
      createStaticTraceChunkStore({
        identityKey: 'owner-rebase-null-endpoint-result',
        chunks: [second!],
      }),
    ).toThrow(/Invalid finalized dense dependency row 1/);
  });
});

/** Build parser-local synthetic chunks whose canonical ref columns borrow unmaterialized Float64 buffers. */
function createDenseOwnerChunks(
  identityKey: string,
  rowCount: number,
  processCount: number,
): TraceChunkData[] {
  return buildSyntheticArrowTraceFixture({
    identityKey,
    rowCount,
    processCount,
    threadsPerProcess: 2,
  }).chunks.map((chunk) => {
    let spanTable = chunk.spanTable;
    for (const columnName of ['process_ref', 'thread_ref'] as const) {
      spanTable = replaceDenseFloat64Column(spanTable, columnName);
    }
    let dependencyTable = chunk.resolvedSameProcessDependencyTable;
    for (const columnName of ['startSpanRef', 'endSpanRef'] as const) {
      dependencyTable = replaceDenseFloat64Column(dependencyTable, columnName);
    }
    return {
      ...chunk,
      spanTable,
      resolvedSameProcessDependencyTable: dependencyTable,
    };
  });
}

/** Replace one finite Arrow column with a canonical borrowed Float64 vector and no validity bitmap. */
function replaceDenseFloat64Column<
  TTable extends ArrowTraceSpanTable | ArrowTraceSameProcessDependencyTable,
>(table: TTable, columnName: string): TTable {
  const arrowTable = table as unknown as Table;
  const column = arrowTable.getChild(columnName);
  if (!column) {
    throw new Error('Missing required canonical owner test column ' + columnName);
  }
  const values = Float64Array.from({ length: table.numRows }, (_, rowIndex) =>
    Number(column.get(rowIndex)),
  );
  return arrowTable.setChild(columnName, buildArrowFloat64Vector(values)) as unknown as TTable;
}

/** Return the one canonical Float64 Arrow batch used by an owner-rebase fixture column. */
function requireFloat64Data(
  table: ArrowTraceSpanTable | ArrowTraceSameProcessDependencyTable,
  columnName: string,
): Vector<Float64>['data'][number] {
  const data = ((table as unknown as Table).getChild(columnName) as Vector<Float64> | null)
    ?.data[0];
  if (!data) {
    throw new Error('Missing required canonical owner test batch ' + columnName);
  }
  return data;
}

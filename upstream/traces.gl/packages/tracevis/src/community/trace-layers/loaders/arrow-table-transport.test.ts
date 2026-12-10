import * as arrow from 'apache-arrow';
import { describe, expect, it } from 'vitest';

import {
  collectDehydratedArrowTableTransferables,
  dehydrateArrowTable,
  deserializeArrowTableFromIPC,
  hydrateArrowTable,
  serializeArrowTableToIPC,
} from './arrow-table-transport';

type TransportTestColumns = {
  active: arrow.Bool;
  name: arrow.Utf8;
  score: arrow.Float64;
};

describe('arrow-table-transport', () => {
  it('hydrates a structured-cloned payload into Arrow table and vector instances', () => {
    const table = createTestTable();
    const dehydratedTable = dehydrateArrowTable(table, { copy: 'sliced' });
    const clonedTable = structuredClone(dehydratedTable);
    const hydratedTable = hydrateArrowTable(clonedTable);

    expect(hydratedTable).toBeInstanceOf(arrow.Table);
    expect(hydratedTable.getChild('score')).toBeInstanceOf(arrow.Vector);
    expect(hydratedTable.getChild('score')?.get(1)).toBe(20.5);
    expect(hydratedTable.getChild('name')?.get(2)).toBe('gamma');
    expect(hydratedTable.getChild('active')?.get(0)).toBe(true);
  });

  it('collects transferable buffers for dehydrated table payloads', () => {
    const table = createTestTable();
    const dehydratedTable = dehydrateArrowTable(table, { copy: 'sliced' });

    const transferables = collectDehydratedArrowTableTransferables(dehydratedTable);

    expect(transferables.length).toBeGreaterThan(0);
    expect(transferables.every((transferable) => transferable instanceof ArrayBuffer)).toBe(true);
  });

  it('transfers compact independently owned slices without copying their backing buffers', () => {
    const backing = new ArrayBuffer(80);
    const values = new Float64Array(backing, 8, 8);
    values.set([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5]);
    const dehydrated = dehydrateArrowTable(createFloat64BufferTable(values), {
      copy: 'sliced',
      maxOwnedBufferPaddingBytes: 64,
    });
    const transferredValues = getDehydratedFloat64Values(dehydrated);
    const transported = structuredClone(dehydrated, {
      transfer: collectDehydratedArrowTableTransferables(dehydrated),
    });

    expect(transferredValues.buffer).toBe(backing);
    expect(backing.byteLength).toBe(0);
    expect(hydrateArrowTable(transported).getChild('score')?.toArray()).toEqual(
      Float64Array.from([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5]),
    );
  });

  it('copies source-borrowed and materially oversized slices while preserving existing modes', () => {
    const borrowedBacking = new ArrayBuffer(72);
    const borrowedValues = new Float64Array(borrowedBacking, 0, 8);
    borrowedValues.set([1, 2, 3, 4, 5, 6, 7, 8]);
    const oversizedBacking = new ArrayBuffer(136);
    const oversizedValues = new Float64Array(oversizedBacking, 0, 8);

    const borrowed = dehydrateArrowTable(createFloat64BufferTable(borrowedValues), {
      copy: 'sliced',
      borrowedBuffers: new Set([borrowedBacking]),
      maxOwnedBufferPaddingBytes: 64,
    });
    const oversized = dehydrateArrowTable(createFloat64BufferTable(oversizedValues), {
      copy: 'sliced',
      maxOwnedBufferPaddingBytes: 64,
    });
    const existing = dehydrateArrowTable(createFloat64BufferTable(borrowedValues), {
      copy: 'sliced',
    });
    const copyAll = dehydrateArrowTable(createFloat64BufferTable(borrowedValues), {
      copy: 'all',
      maxOwnedBufferPaddingBytes: 64,
    });
    const copyNone = dehydrateArrowTable(createFloat64BufferTable(borrowedValues), {
      copy: 'none',
      borrowedBuffers: new Set([borrowedBacking]),
      maxOwnedBufferPaddingBytes: 0,
    });

    expect(getDehydratedFloat64Values(borrowed).buffer).not.toBe(borrowedBacking);
    expect(getDehydratedFloat64Values(oversized).buffer).not.toBe(oversizedBacking);
    expect(getDehydratedFloat64Values(existing).buffer).not.toBe(borrowedBacking);
    expect(getDehydratedFloat64Values(copyAll).buffer).not.toBe(borrowedBacking);
    expect(getDehydratedFloat64Values(copyNone)).toBe(borrowedValues);
  });

  it('deduplicates shared compact backings before ownership transfer', () => {
    const backing = new ArrayBuffer(72);
    const first = new Float64Array(backing, 0, 8);
    const second = new Float64Array(backing, 8, 8);
    const table = new arrow.Table({
      first: createFloat64BufferVector(first),
      second: createFloat64BufferVector(second),
    });
    const dehydrated = dehydrateArrowTable(table, {
      copy: 'sliced',
      maxOwnedBufferPaddingBytes: 64,
    });
    const transferables = collectDehydratedArrowTableTransferables(dehydrated);

    expect(transferables.filter((candidate) => candidate === backing)).toHaveLength(1);
    const transported = structuredClone(dehydrated, { transfer: transferables });
    expect(hydrateArrowTable(transported).getChild('first')?.length).toBe(8);
    expect(hydrateArrowTable(transported).getChild('second')?.length).toBe(8);
  });

  it('avoids copying real Arrow offset columns to trim only 64 bytes of padding', () => {
    const names = Array.from({ length: 1_000 }, (_, index) => `trace-span-${index}`);
    const vector = arrow.vectorFromArray(names, new arrow.Utf8());
    const offsets = vector.data[0]?.valueOffsets;
    if (!(offsets instanceof Int32Array)) {
      throw new Error('Expected an Arrow UTF-8 offset column.');
    }
    const table = new arrow.Table({ name: vector });
    const existing = dehydrateArrowTable(table, { copy: 'sliced' });
    const optimized = dehydrateArrowTable(table, {
      copy: 'sliced',
      maxOwnedBufferPaddingBytes: 64,
    });

    expect(offsets.buffer.byteLength - offsets.byteLength).toBe(64);
    expect(existing.batches[0]?.data.children[0]?.buffers[arrow.BufferType.OFFSET]).not.toBe(
      offsets,
    );
    expect(optimized.batches[0]?.data.children[0]?.buffers[arrow.BufferType.OFFSET]).toBe(offsets);
    expect(hydrateArrowTable(structuredClone(optimized)).getChild('name')?.get(999)).toBe(
      'trace-span-999',
    );
  });

  it('preserves nullable Unicode slices across multiple Arrow record batches', () => {
    const firstNames = arrow.vectorFromArray(['skip', '💫', null, 'é'], new arrow.Utf8()).slice(1);
    const secondNames = arrow.vectorFromArray(['中文', '🙂'], new arrow.Utf8());
    const firstBatch = new arrow.Table({ name: firstNames });
    const secondBatch = new arrow.Table({ name: secondNames });
    const table = new arrow.Table(firstBatch.schema, [
      ...firstBatch.batches,
      ...secondBatch.batches,
    ]);
    const dehydrated = dehydrateArrowTable(table, {
      copy: 'sliced',
      maxOwnedBufferPaddingBytes: 64,
    });
    const transported = structuredClone(dehydrated, {
      transfer: collectDehydratedArrowTableTransferables(dehydrated),
    });

    expect(hydrateArrowTable(transported).getChild('name')?.toArray()).toEqual([
      '💫',
      null,
      'é',
      '中文',
      '🙂',
    ]);
  });

  it('dehydrates primitive makeData vectors without child data arrays', () => {
    const table = new arrow.Table({
      score: arrow.makeVector({
        type: new arrow.Float64(),
        length: 3,
        nullCount: 0,
        data: Float64Array.from([10.25, 20.5, 30.75]),
      }),
    });

    const dehydratedTable = dehydrateArrowTable(table, { copy: 'sliced' });
    const hydratedTable = hydrateArrowTable(structuredClone(dehydratedTable));

    expect(hydratedTable.getChild('score')?.toArray()).toEqual(
      Float64Array.from([10.25, 20.5, 30.75]),
    );
  });

  it('dehydrates primitive data nodes when the buffers getter is unavailable', () => {
    const vector = arrow.makeVector({
      type: new arrow.Float64(),
      length: 3,
      nullCount: 0,
      data: Float64Array.from([10.25, 20.5, 30.75]),
    });
    Object.defineProperty(vector.data[0], 'buffers', {
      configurable: true,
      get: () => undefined,
    });
    const table = new arrow.Table({ score: vector });

    const dehydratedTable = dehydrateArrowTable(table, { copy: 'sliced' });
    const hydratedTable = hydrateArrowTable(structuredClone(dehydratedTable));

    expect(hydratedTable.getChild('score')?.toArray()).toEqual(
      Float64Array.from([10.25, 20.5, 30.75]),
    );
  });

  it('round-trips through Arrow IPC as a compatibility transport', () => {
    const table = createTestTable();
    const serializedTable = serializeArrowTableToIPC(table);
    const hydratedTable = deserializeArrowTableFromIPC(structuredClone(serializedTable));

    expect(hydratedTable).toBeInstanceOf(arrow.Table);
    expect(hydratedTable.getChild('score')?.toArray()).toEqual(
      Float64Array.from([10.25, 20.5, 30.75]),
    );
    expect(hydratedTable.getChild('name')?.toArray()).toEqual(['alpha', 'beta', 'gamma']);
  });
});

function createTestTable(): arrow.Table<TransportTestColumns> {
  return new arrow.Table({
    active: arrow.vectorFromArray([true, false, true], new arrow.Bool()),
    name: arrow.vectorFromArray(['alpha', 'beta', 'gamma'], new arrow.Utf8()),
    score: arrow.vectorFromArray([10.25, 20.5, 30.75], new arrow.Float64()),
  });
}

/** Builds a numeric table without copying its caller-owned Arrow backing. */
function createFloat64BufferTable(values: Float64Array): arrow.Table<{ score: arrow.Float64 }> {
  return new arrow.Table({ score: createFloat64BufferVector(values) });
}

/** Builds one Arrow vector over an existing complete or sliced Float64 view. */
function createFloat64BufferVector(values: Float64Array): arrow.Vector<arrow.Float64> {
  return arrow.makeVector(
    arrow.makeData({
      type: new arrow.Float64(),
      length: values.length,
      nullCount: 0,
      data: values,
    }),
  ) as arrow.Vector<arrow.Float64>;
}

/** Returns the first transferred numeric column without materializing Arrow rows. */
function getDehydratedFloat64Values(table: ReturnType<typeof dehydrateArrowTable>): Float64Array {
  const values = table.batches[0]?.data.children[0]?.buffers[arrow.BufferType.DATA];
  if (!(values instanceof Float64Array)) {
    throw new Error('Expected a dehydrated Float64 column.');
  }
  return values;
}

import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import { buildSyntheticArrowTraceFixture } from '../test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { encodeChunkRef, encodeSpanRef } from '../trace-graph/trace-id-encoder';
import {
  buildArrowTraceCrossProcessDependencyTable,
  canonicalizeArrowTraceCrossProcessDependencyTableFromChunks,
} from './arrow-trace';

import type { TraceDataset } from '../trace-dataset';
import type {
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceSpanId,
} from '../trace-graph/trace-types';
import type { ArrowTraceChunk } from './arrow-trace';

describe('cross-process Arrow dependency canonicalization', () => {
  it('binds the allocating dependency-table row count once across both endpoint passes', () => {
    const dataset = createDependencyCanonicalizationDataset({ rowCount: 48, processCount: 3 });
    const firstChunk = dataset.chunks[0]!;
    const lastChunk = dataset.chunks[2]!;
    const dependencies = Array.from({ length: 12 }, (_, rowIndex) =>
      createCanonicalizationDependency({
        startRankNum: 0,
        startSpanId: readChunkSpanId(firstChunk, rowIndex),
        endRankNum: 2,
        endSpanId: readChunkSpanId(lastChunk, rowIndex),
      }),
    );
    const sourceTable = buildArrowTraceCrossProcessDependencyTable(dependencies);
    const readDependencyRowCount = vi.spyOn(sourceTable, 'numRows', 'get');

    const canonicalTable = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(canonicalTable.getChild('startSpanRef')?.get(11)).toBe(
      encodeSpanRef(firstChunk.chunkIndex, 11),
    );
    expect(canonicalTable.getChild('endSpanRef')?.get(11)).toBe(
      encodeSpanRef(lastChunk.chunkIndex, 11),
    );
    expect(readDependencyRowCount).toHaveBeenCalledOnce();
  });

  it('skips unrelated process chunks and stops after every targeted first span resolves', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const firstChunk = dataset.chunks[0]!;
    const skippedChunk = dataset.chunks[1]!;
    const lastChunk = dataset.chunks[2]!;
    const firstChunkGetChild = vi.spyOn(firstChunk.spanTable, 'getChild');
    const skippedChunkGetChild = vi.spyOn(skippedChunk.spanTable, 'getChild');
    const lastChunkGetChild = vi.spyOn(lastChunk.spanTable, 'getChild');
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: readChunkSpanId(firstChunk, 0),
      endRankNum: 2,
      endSpanId: readChunkSpanId(lastChunk, 0),
    });
    firstChunkGetChild.mockClear();
    skippedChunkGetChild.mockClear();
    lastChunkGetChild.mockClear();

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([dependency]),
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(firstChunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(lastChunk.chunkIndex, 0));
    expect(firstChunkGetChild).toHaveBeenCalledTimes(1);
    expect(firstChunkGetChild).toHaveBeenCalledWith('span_id');
    expect(skippedChunkGetChild).not.toHaveBeenCalled();
    expect(lastChunkGetChild).toHaveBeenCalledTimes(1);
    expect(lastChunkGetChild).toHaveBeenCalledWith('span_id');
  });

  it('stops each of six rank-owned scans after its final targeted span resolves', () => {
    const dataset = createDependencyCanonicalizationDataset({ rowCount: 384, processCount: 6 });
    const destinationChunk = dataset.chunks[5]!;
    const dependencies = dataset.chunks.slice(0, 5).map((sourceChunk, rankIndex) =>
      createCanonicalizationDependency({
        startRankNum: rankIndex,
        startSpanId: readChunkSpanId(sourceChunk, 0),
        endRankNum: 5,
        endSpanId: readChunkSpanId(destinationChunk, rankIndex),
      }),
    );
    const sourceTable = buildArrowTraceCrossProcessDependencyTable(dependencies);
    const spanIdReads = dataset.chunks.map(spyOnCanonicalizationChunkSpanIds);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(spanIdReads.map((readSpanId) => readSpanId.mock.calls.length)).toEqual([
      1, 1, 1, 1, 1, 5,
    ]);
    expect(table.getChild('startSpanRef')?.toArray()).toEqual(
      Float64Array.from(
        dataset.chunks.slice(0, 5).map((chunk) => encodeSpanRef(chunk.chunkIndex, 0)),
      ),
    );
    expect(table.getChild('endSpanRef')?.toArray()).toEqual(
      Float64Array.from(
        dependencies.map((_, rowIndex) => encodeSpanRef(destinationChunk.chunkIndex, rowIndex)),
      ),
    );
  });

  it('resolves a bounded owner target set directly without decoding unrelated span ids', () => {
    const dataset = createDependencyCanonicalizationDataset({ rowCount: 48, processCount: 3 });
    const sourceChunk = dataset.chunks[0]!;
    const destinationChunk = dataset.chunks[2]!;
    const dependencies = [0, 9].map((rowIndex) =>
      createCanonicalizationDependency({
        startRankNum: 0,
        startSpanId: readChunkSpanId(sourceChunk, rowIndex),
        endRankNum: 2,
        endSpanId: readChunkSpanId(destinationChunk, 0),
      }),
    );
    const sourceTable = buildArrowTraceCrossProcessDependencyTable(dependencies);
    const readSourceSpanId = spyOnCanonicalizationChunkSpanIds(sourceChunk);
    const readDestinationSpanId = spyOnCanonicalizationChunkSpanIds(destinationChunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readSourceSpanId).not.toHaveBeenCalled();
    expect(readDestinationSpanId).toHaveBeenCalledExactlyOnceWith(0);
    expect(table.getChild('startSpanRef')?.toArray()).toEqual(
      Float64Array.of(
        encodeSpanRef(sourceChunk.chunkIndex, 0),
        encodeSpanRef(sourceChunk.chunkIndex, 9),
      ),
    );
    expect(table.getChild('endSpanRef')?.toArray()).toEqual(
      Float64Array.of(
        encodeSpanRef(destinationChunk.chunkIndex, 0),
        encodeSpanRef(destinationChunk.chunkIndex, 0),
      ),
    );
  });

  it('preserves missing ASCII source refs without decoding a bounded owner span-id column', () => {
    const dataset = createDependencyCanonicalizationDataset({ rowCount: 48, processCount: 3 });
    const sourceChunk = dataset.chunks[0]!;
    const destinationChunk = dataset.chunks[2]!;
    const unresolvedSourceRef = encodeSpanRef(29, 3);
    const dependencies = [
      createCanonicalizationDependency({
        startRankNum: 0,
        startSpanId: readChunkSpanId(sourceChunk, 0),
        endRankNum: 2,
        endSpanId: readChunkSpanId(destinationChunk, 0),
      }),
      createCanonicalizationDependency({
        startRankNum: 0,
        startSpanId: 'missing-source-span' as TraceSpanId,
        startSpanRef: unresolvedSourceRef,
        endRankNum: 2,
        endSpanId: readChunkSpanId(destinationChunk, 0),
      }),
    ];
    const sourceTable = buildArrowTraceCrossProcessDependencyTable(dependencies);
    const readSourceSpanId = spyOnCanonicalizationChunkSpanIds(sourceChunk);
    const readDestinationSpanId = spyOnCanonicalizationChunkSpanIds(destinationChunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readSourceSpanId).not.toHaveBeenCalled();
    expect(readDestinationSpanId).toHaveBeenCalledExactlyOnceWith(0);
    expect(table.getChild('startSpanRef')?.toArray()).toEqual(
      Float64Array.of(encodeSpanRef(sourceChunk.chunkIndex, 0), unresolvedSourceRef),
    );
  });

  it('finds first and final owner rows directly while preserving unrelated singleton scans', () => {
    const dataset = createDependencyCanonicalizationDataset({ rowCount: 192, processCount: 3 });
    const sourceChunk = dataset.chunks[0]!;
    const destinationChunk = dataset.chunks[2]!;
    const dependencies = [0, 63].map((sourceRowIndex) =>
      createCanonicalizationDependency({
        startRankNum: 0,
        startSpanId: readChunkSpanId(sourceChunk, sourceRowIndex),
        endRankNum: 2,
        endSpanId: readChunkSpanId(destinationChunk, 0),
      }),
    );
    const sourceTable = buildArrowTraceCrossProcessDependencyTable(dependencies);
    const readSourceSpanId = spyOnCanonicalizationChunkSpanIds(sourceChunk);
    const readDestinationSpanId = spyOnCanonicalizationChunkSpanIds(destinationChunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readSourceSpanId).not.toHaveBeenCalled();
    expect(readDestinationSpanId).toHaveBeenCalledExactlyOnceWith(0);
    expect(table.getChild('startSpanRef')?.toArray()).toEqual(
      Float64Array.of(
        encodeSpanRef(sourceChunk.chunkIndex, 0),
        encodeSpanRef(sourceChunk.chunkIndex, 63),
      ),
    );
  });

  it('resolves six first-to-final rank-ring endpoints without decoding any owner span ids', () => {
    const dataset = createDependencyCanonicalizationDataset({ rowCount: 384, processCount: 6 });
    const dependencies = dataset.chunks.map((sourceChunk, sourceRankIndex) => {
      const destinationRankIndex = (sourceRankIndex + 1) % dataset.chunks.length;
      const destinationChunk = dataset.chunks[destinationRankIndex]!;
      return createCanonicalizationDependency({
        startRankNum: sourceRankIndex,
        startSpanId: readChunkSpanId(sourceChunk, 0),
        endRankNum: destinationRankIndex,
        endSpanId: readChunkSpanId(destinationChunk, 63),
      });
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable(dependencies);
    const spanIdReads = dataset.chunks.map(spyOnCanonicalizationChunkSpanIds);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(spanIdReads.map((readSpanId) => readSpanId.mock.calls.length)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
    expect(table.getChild('startSpanRef')?.toArray()).toEqual(
      Float64Array.from(dataset.chunks.map((chunk) => encodeSpanRef(chunk.chunkIndex, 0))),
    );
    expect(table.getChild('endSpanRef')?.toArray()).toEqual(
      Float64Array.from(
        dataset.chunks.map((_, rankIndex) => {
          const destinationChunk = dataset.chunks[(rankIndex + 1) % dataset.chunks.length]!;
          return encodeSpanRef(destinationChunk.chunkIndex, 63);
        }),
      ),
    );
  });

  it('preserves the first duplicate while resolving several canonical ids from borrowed bytes', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const sourceChunk = dataset.chunks[0]!;
    const chunk = replaceCanonicalizationChunkSpanIds(
      sourceChunk,
      arrow.vectorFromArray(['duplicate', 'duplicate', 'unrelated', 'last'], new arrow.Utf8()),
    );
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: 'duplicate' as TraceSpanId,
      startSpanRef: encodeSpanRef(chunk.chunkIndex, 1),
      endRankNum: 0,
      endSpanId: 'last' as TraceSpanId,
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);
    const readSpanId = spyOnCanonicalizationChunkSpanIds(chunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: [chunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readSpanId).not.toHaveBeenCalled();
    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(chunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(chunk.chunkIndex, 3));
  });

  it.each(['nullable', 'sliced', 'multi-batch'] as const)(
    'keeps bounded owner targets on checked span-id reads for %s Arrow storage',
    (storageShape) => {
      const dataset = createDependencyCanonicalizationDataset();
      const sourceChunk = dataset.chunks[0]!;
      const chunk =
        storageShape === 'nullable'
          ? replaceCanonicalizationChunkSpanIds(
              sourceChunk,
              arrow.vectorFromArray([null, 'first', 'middle', 'last'], new arrow.Utf8()),
            )
          : {
              ...sourceChunk,
              spanTable:
                storageShape === 'sliced'
                  ? (sourceChunk.spanTable.slice(1) as ArrowTraceChunk['spanTable'])
                  : (sourceChunk.spanTable
                      .slice(0, 1)
                      .concat(sourceChunk.spanTable.slice(1)) as ArrowTraceChunk['spanTable']),
            };
      const firstRowIndex = storageShape === 'nullable' ? 1 : 0;
      const finalRowIndex = chunk.spanTable.numRows - 1;
      const dependency = createCanonicalizationDependency({
        startRankNum: 0,
        startSpanId: readChunkSpanId(chunk, firstRowIndex),
        endRankNum: 0,
        endSpanId: readChunkSpanId(chunk, finalRowIndex),
      });
      const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);
      const readSpanId = spyOnCanonicalizationChunkSpanIds(chunk);

      const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
        crossProcessDependencyTable: sourceTable,
        chunks: [chunk],
        processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
        processes: dataset.processes,
      });

      expect(readSpanId).toHaveBeenCalledTimes(finalRowIndex + 1);
      expect(table.getChild('startSpanRef')?.get(0)).toBe(
        encodeSpanRef(chunk.chunkIndex, firstRowIndex),
      );
      expect(table.getChild('endSpanRef')?.get(0)).toBe(
        encodeSpanRef(chunk.chunkIndex, finalRowIndex),
      );
    },
  );

  it('preserves Unicode owner targets through the checked Arrow scalar fallback', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const chunk = replaceCanonicalizationChunkSpanIds(
      dataset.chunks[0]!,
      arrow.vectorFromArray(['α-first', 'ordinary', 'middle', 'last'], new arrow.Utf8()),
    );
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: 'α-first' as TraceSpanId,
      endRankNum: 0,
      endSpanId: 'last' as TraceSpanId,
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);
    const readSpanId = spyOnCanonicalizationChunkSpanIds(chunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: [chunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readSpanId).toHaveBeenCalledTimes(4);
    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(chunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(chunk.chunkIndex, 3));
  });

  it('keeps the first malformed UTF-8 replacement row ahead of its valid duplicate', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const malformedSpanIds = arrow.makeVector(
      arrow.makeData({
        type: new arrow.Utf8(),
        length: 4,
        nullCount: 0,
        valueOffsets: Int32Array.from([0, 1, 4, 5, 6]),
        data: Uint8Array.from([0xff, 0xef, 0xbf, 0xbd, 0x41, 0x42]),
      }),
    ) as arrow.Vector<arrow.Utf8>;
    const chunk = replaceCanonicalizationChunkSpanIds(dataset.chunks[0]!, malformedSpanIds);
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: '\ufffd' as TraceSpanId,
      startSpanRef: encodeSpanRef(chunk.chunkIndex, 1),
      endRankNum: 0,
      endSpanId: 'A' as TraceSpanId,
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);
    const readSpanId = spyOnCanonicalizationChunkSpanIds(chunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: [chunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readSpanId).toHaveBeenCalledTimes(3);
    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(chunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(chunk.chunkIndex, 2));
  });

  it('continues resolving missing bounded owner ids from a later compatibility chunk', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const sourceChunk = dataset.chunks[0]!;
    const firstChunk = replaceCanonicalizationChunkSpanIds(
      sourceChunk,
      arrow.vectorFromArray(['first', 'other-a', 'other-b', 'other-c'], new arrow.Utf8()),
    );
    const nextChunk = {
      ...replaceCanonicalizationChunkSpanIds(
        sourceChunk,
        arrow.vectorFromArray(['later', 'other-d', 'other-e', 'other-f'], new arrow.Utf8()),
      ),
      chunkIndex: 31,
      chunkRef: encodeChunkRef(31),
    };
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: 'first' as TraceSpanId,
      endRankNum: 0,
      endSpanId: 'later' as TraceSpanId,
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);
    const readFirstSpanId = spyOnCanonicalizationChunkSpanIds(firstChunk);
    const readNextSpanId = spyOnCanonicalizationChunkSpanIds(nextChunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: [firstChunk, nextChunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readFirstSpanId).not.toHaveBeenCalled();
    expect(readNextSpanId).toHaveBeenCalledExactlyOnceWith(0);
    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(firstChunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(nextChunk.chunkIndex, 0));
  });

  it('does not reopen a later chunk whose owner targets were already resolved', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const sourceChunk = dataset.chunks[0]!;
    const destinationChunk = dataset.chunks[2]!;
    const laterOwnerChunk: ArrowTraceChunk = {
      ...sourceChunk,
      chunkIndex: 19,
      chunkRef: encodeChunkRef(19),
      spanTable: sourceChunk.spanTable.slice(0) as ArrowTraceChunk['spanTable'],
    };
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: readChunkSpanId(sourceChunk, 0),
      endRankNum: 2,
      endSpanId: readChunkSpanId(destinationChunk, 0),
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);
    const readSourceSpanId = spyOnCanonicalizationChunkSpanIds(sourceChunk);
    const getLaterOwnerColumn = vi.spyOn(laterOwnerChunk.spanTable, 'getChild');
    const readDestinationSpanId = spyOnCanonicalizationChunkSpanIds(destinationChunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: [sourceChunk, laterOwnerChunk, destinationChunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readSourceSpanId).toHaveBeenCalledExactlyOnceWith(0);
    expect(getLaterOwnerColumn).not.toHaveBeenCalled();
    expect(readDestinationSpanId).toHaveBeenCalledExactlyOnceWith(0);
    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(sourceChunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(
      encodeSpanRef(destinationChunk.chunkIndex, 0),
    );
  });

  it('keeps scanning mixed ownerless chunks until targets from every process resolve', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const firstSourceChunk = dataset.chunks[0]!;
    const secondSourceChunk = dataset.chunks[1]!;
    const mixedChunk: ArrowTraceChunk = {
      ...firstSourceChunk,
      chunkIndex: 21,
      chunkRef: encodeChunkRef(21),
      processId: null,
      processRefs: [...firstSourceChunk.processRefs, ...secondSourceChunk.processRefs],
      spanTable: firstSourceChunk.spanTable.concat(
        secondSourceChunk.spanTable,
      ) as ArrowTraceChunk['spanTable'],
    };
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: readChunkSpanId(firstSourceChunk, 0),
      endRankNum: 1,
      endSpanId: readChunkSpanId(secondSourceChunk, 0),
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);
    const readMixedSpanId = spyOnCanonicalizationChunkSpanIds(mixedChunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: [mixedChunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readMixedSpanId.mock.calls).toEqual([[0], [1], [2], [3], [4]]);
    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(mixedChunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(mixedChunk.chunkIndex, 4));
  });

  it('preserves sliced multi-batch row ordinals while stopping after the last owner target', () => {
    const dataset = createDependencyCanonicalizationDataset({ rowCount: 48, processCount: 3 });
    const sourceChunk = dataset.chunks[0]!;
    const destinationChunk = dataset.chunks[2]!;
    const slicedChunk: ArrowTraceChunk = {
      ...sourceChunk,
      chunkIndex: 23,
      chunkRef: encodeChunkRef(23),
      spanTable: sourceChunk.spanTable
        .slice(1, 5)
        .concat(sourceChunk.spanTable.slice(5)) as ArrowTraceChunk['spanTable'],
    };
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: readChunkSpanId(sourceChunk, 5),
      endRankNum: 2,
      endSpanId: readChunkSpanId(destinationChunk, 0),
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);
    const readSlicedSpanId = spyOnCanonicalizationChunkSpanIds(slicedChunk);
    const readDestinationSpanId = spyOnCanonicalizationChunkSpanIds(destinationChunk);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: [slicedChunk, destinationChunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(readSlicedSpanId.mock.calls).toEqual([[0], [1], [2], [3], [4]]);
    expect(readDestinationSpanId).toHaveBeenCalledExactlyOnceWith(0);
    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(slicedChunk.chunkIndex, 4));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(
      encodeSpanRef(destinationChunk.chunkIndex, 0),
    );
  });

  it('preserves the source table without opening chunks when endpoint ranks are unknown', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const chunkReads = dataset.chunks.map((chunk) => vi.spyOn(chunk.spanTable, 'getChild'));
    const dependency = createCanonicalizationDependency({
      startRankNum: 99,
      startSpanId: 'missing-start' as TraceSpanId,
      startSpanRef: encodeSpanRef(11, 3),
      endRankNum: 101,
      endSpanId: 'missing-end' as TraceSpanId,
      endSpanRef: encodeSpanRef(12, 4),
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(table).toBe(sourceTable);
    expect(chunkReads.every((read) => read.mock.calls.length === 0)).toBe(true);
  });

  it('resolves duplicate span ids to their first canonical row rather than trusting source refs', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const sourceChunk = dataset.chunks[0]!;
    const duplicatedSpanId = readChunkSpanId(sourceChunk, 0);
    const spanColumns = Object.fromEntries(
      sourceChunk.spanTable.schema.fields.map((field, fieldIndex) => [
        field.name,
        field.name === 'span_id'
          ? arrow.vectorFromArray(
              [duplicatedSpanId, duplicatedSpanId, 'unrelated-third', 'unrelated-fourth'],
              new arrow.Utf8(),
            )
          : sourceChunk.spanTable.getChildAt(fieldIndex)!,
      ]),
    );
    const chunk: ArrowTraceChunk = {
      ...sourceChunk,
      chunkIndex: 17,
      chunkRef: encodeChunkRef(17),
      spanTable: new arrow.Table(spanColumns) as unknown as ArrowTraceChunk['spanTable'],
    };
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: duplicatedSpanId,
      startSpanRef: encodeSpanRef(17, 1),
      endRankNum: 0,
      endSpanId: duplicatedSpanId,
      endSpanRef: encodeSpanRef(17, 1),
    });

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([dependency]),
      chunks: [chunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(17, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(17, 0));
  });

  it('retains existing source refs when selected span ids are absent', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: 'missing-start' as TraceSpanId,
      startSpanRef: encodeSpanRef(7, 3),
      endRankNum: 2,
      endSpanId: 'missing-end' as TraceSpanId,
      endSpanRef: encodeSpanRef(8, 4),
    });
    const sourceTable = buildArrowTraceCrossProcessDependencyTable([dependency]);

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: sourceTable,
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(table).toBe(sourceTable);
    expect(table.getChild('startSpanRef')?.get(0)).toBe(dependency.startSpanRef);
    expect(table.getChild('endSpanRef')?.get(0)).toBe(dependency.endSpanRef);
  });

  it('backfills already-canonical rows when a later dependency requires corrected refs', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const firstChunk = dataset.chunks[0]!;
    const lastChunk = dataset.chunks[2]!;
    const firstDependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: readChunkSpanId(firstChunk, 0),
      startSpanRef: encodeSpanRef(firstChunk.chunkIndex, 0),
      endRankNum: 2,
      endSpanId: readChunkSpanId(lastChunk, 0),
      endSpanRef: encodeSpanRef(lastChunk.chunkIndex, 0),
    });
    const laterDependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: readChunkSpanId(firstChunk, 1),
      startSpanRef: encodeSpanRef(firstChunk.chunkIndex, 3),
      endRankNum: 2,
      endSpanId: readChunkSpanId(lastChunk, 1),
      endSpanRef: encodeSpanRef(lastChunk.chunkIndex, 3),
    });

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([
        firstDependency,
        laterDependency,
      ]),
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(table.getChild('startSpanRef')?.toArray()).toEqual(
      Float64Array.of(
        encodeSpanRef(firstChunk.chunkIndex, 0),
        encodeSpanRef(firstChunk.chunkIndex, 1),
      ),
    );
    expect(table.getChild('endSpanRef')?.toArray()).toEqual(
      Float64Array.of(
        encodeSpanRef(lastChunk.chunkIndex, 0),
        encodeSpanRef(lastChunk.chunkIndex, 1),
      ),
    );
  });

  it('preserves last-process ownership when multiple process metadata rows share a rank', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const firstChunk = dataset.chunks[0]!;
    const lastChunk = dataset.chunks[2]!;
    const processes = dataset.processes.map((process, index) =>
      index === 2 ? { ...process, rankNum: 0 } : process,
    );
    const dependency = createCanonicalizationDependency({
      startRankNum: 0,
      startSpanId: readChunkSpanId(lastChunk, 0),
      startSpanRef: encodeSpanRef(firstChunk.chunkIndex, 0),
      endRankNum: 0,
      endSpanId: readChunkSpanId(lastChunk, 1),
      endSpanRef: encodeSpanRef(firstChunk.chunkIndex, 1),
    });
    const firstChunkGetChild = vi.spyOn(firstChunk.spanTable, 'getChild');

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([dependency]),
      chunks: dataset.chunks,
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes,
    });

    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(lastChunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(lastChunk.chunkIndex, 1));
    expect(firstChunkGetChild).not.toHaveBeenCalled();
  });

  it('falls back to row-owned process refs for chunks without compatibility owner ids', () => {
    const dataset = createDependencyCanonicalizationDataset();
    const sourceChunk = dataset.chunks[1]!;
    const chunk: ArrowTraceChunk = { ...sourceChunk, processId: null };
    const dependency = createCanonicalizationDependency({
      startRankNum: 1,
      startSpanId: readChunkSpanId(sourceChunk, 0),
      endRankNum: 1,
      endSpanId: readChunkSpanId(sourceChunk, 1),
    });
    const getChild = vi.spyOn(chunk.spanTable, 'getChild');

    const table = canonicalizeArrowTraceCrossProcessDependencyTableFromChunks({
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([dependency]),
      chunks: [chunk],
      processIdsByIndex: dataset.ownerRefSnapshot.processIdsByIndex,
      processes: dataset.processes,
    });

    expect(table.getChild('startSpanRef')?.get(0)).toBe(encodeSpanRef(sourceChunk.chunkIndex, 0));
    expect(table.getChild('endSpanRef')?.get(0)).toBe(encodeSpanRef(sourceChunk.chunkIndex, 1));
    expect(getChild).toHaveBeenCalledWith('process_ref');
  });
});

/** Builds small finalized rank-owned Arrow chunks for sparse dependency-resolution regressions. */
function createDependencyCanonicalizationDataset(
  options: {
    /** Number of synthetic spans split evenly between the rank-owned chunks. */
    readonly rowCount?: number;
    /** Number of independently owned process chunks in the synthetic trace. */
    readonly processCount?: number;
  } = {},
): TraceDataset {
  const fixture = buildSyntheticArrowTraceFixture({
    identityKey: 'cross-dependency-canonicalization',
    rowCount: options.rowCount ?? 12,
    processCount: options.processCount ?? 3,
    threadsPerProcess: 1,
  });
  return buildTraceDatasetFromReadyTraceChunks({
    name: 'cross-dependency-canonicalization',
    ...fixture.materializationInputs,
  });
}

/** Reads one existing finalized span id without materializing a compatibility span row. */
function readChunkSpanId(chunk: ArrowTraceChunk, rowIndex: number): TraceSpanId {
  const spanId = chunk.spanTable.getChild('span_id')?.get(rowIndex);
  if (typeof spanId !== 'string') {
    throw new Error('Expected a synthetic canonicalization span id.');
  }
  return spanId as TraceSpanId;
}

/** Replaces only the canonical span-id column while preserving every other owner field. */
function replaceCanonicalizationChunkSpanIds(
  chunk: ArrowTraceChunk,
  spanIds: arrow.Vector<arrow.Utf8>,
): ArrowTraceChunk {
  const spanColumns = Object.fromEntries(
    chunk.spanTable.schema.fields.map((field, fieldIndex) => [
      field.name,
      field.name === 'span_id' ? spanIds : chunk.spanTable.getChildAt(fieldIndex)!,
    ]),
  );
  return {
    ...chunk,
    spanTable: new arrow.Table(spanColumns) as unknown as ArrowTraceChunk['spanTable'],
  };
}

/** Observe the exact stable span-id vector consumed while resolving one canonical chunk owner. */
function spyOnCanonicalizationChunkSpanIds(chunk: ArrowTraceChunk) {
  const originalGetChild = chunk.spanTable.getChild.bind(chunk.spanTable);
  const spanIds = originalGetChild('span_id');
  if (!spanIds) {
    throw new Error('Expected a synthetic canonicalization span-id column.');
  }
  vi.spyOn(chunk.spanTable, 'getChild').mockImplementation(((columnName: string | number) =>
    columnName === 'span_id'
      ? spanIds
      : originalGetChild(columnName as never)) as typeof chunk.spanTable.getChild);
  return vi.spyOn(spanIds, 'get');
}

/** Creates one normalized cross-rank edge with optional stale compatibility span refs. */
function createCanonicalizationDependency(params: {
  /** Canonical source rank number resolved through process metadata. */
  readonly startRankNum: number;
  /** Stable source span id used to canonicalize its packed runtime ref. */
  readonly startSpanId: TraceSpanId;
  /** Optional stale source ref preserved when its span id cannot be resolved. */
  readonly startSpanRef?: SpanRef;
  /** Canonical destination rank number resolved through process metadata. */
  readonly endRankNum: number;
  /** Stable destination span id used to canonicalize its packed runtime ref. */
  readonly endSpanId: TraceSpanId;
  /** Optional stale destination ref preserved when its span id cannot be resolved. */
  readonly endSpanRef?: SpanRef;
}): TraceCrossProcessDependency {
  return {
    type: 'trace-cross-process-dependency',
    dependencyId: 'cross-canonicalization' as TraceDependencyId,
    endpointId: 'cross-canonicalization-endpoint' as TraceCrossProcessEndpointId,
    startRankNum: params.startRankNum,
    startSpanId: params.startSpanId,
    ...(params.startSpanRef != null ? { startSpanRef: params.startSpanRef } : {}),
    endRankNum: params.endRankNum,
    endSpanId: params.endSpanId,
    ...(params.endSpanRef != null ? { endSpanRef: params.endSpanRef } : {}),
    waitMode: 'start-to-start',
    bidirectional: false,
    topology: 'cross-rank',
    waitTimeMs: 0,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set(),
  };
}

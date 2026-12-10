import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import { buildArrowTraceSpanSidecarTableFromColumns } from '../ingestion/arrow-trace';
import {
  createBlock,
  createDatasetRuntimeTraceGraphForTest,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createTraceDatasetFromJSONTraceForTest,
} from './trace-graph-test-fixtures';
import { encodeSpanRef } from './trace-id-encoder';

import type { ArrowTraceSpanSidecarTable } from '../ingestion/arrow-trace';
import type { TraceProcessId } from './trace-types';

describe('TraceGraph span keywords', () => {
  it('reads plain independent keyword arrays directly from borrowed canonical Arrow buffers', () => {
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [
          { ...createBlock('first'), keywords: ['ATTN', 'SUBMIT'] },
          { ...createBlock('empty'), keywords: [] },
          { ...createBlock('unicode'), keywords: ['café', '🚀'] },
        ],
        [],
      ),
    );
    const firstRef = encodeSpanRef(0, 0);
    const chunk = graph.getSpanChunkByRef(firstRef);
    const sidecarTable = graph.spanSidecarTableMap?.['rank-1' as TraceProcessId];
    if (!chunk?.spanKeywordColumns || !sidecarTable) {
      throw new Error('Expected canonical borrowed keyword columns.');
    }
    const sidecarColumnLookup = vi.spyOn(sidecarTable, 'getChild');
    const spanColumnLookup = vi.spyOn(chunk.spanTable, 'getChild');
    const spanRowCountLookup = vi.spyOn(chunk.spanTable, 'numRows', 'get');

    const firstKeywords = graph.getSpanKeywords(firstRef);
    expect(firstKeywords).toEqual(['ATTN', 'SUBMIT']);
    expect(Array.isArray(firstKeywords)).toBe(true);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 1))).toEqual([]);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 2))).toEqual(['café', '🚀']);
    expect(graph.getSpanKeywords(firstRef)).not.toBe(firstKeywords);

    (firstKeywords as string[])[0] = 'changed';
    expect(graph.getSpanKeywords(firstRef)).toEqual(['ATTN', 'SUBMIT']);
    expect(sidecarColumnLookup).not.toHaveBeenCalled();
    expect(spanColumnLookup).not.toHaveBeenCalled();
    expect(spanRowCountLookup).not.toHaveBeenCalled();
  });

  it('returns nullable one-pass owner keywords while keeping public empty arrays independently mutable', () => {
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [
          { ...createBlock('empty'), keywords: [] },
          { ...createBlock('singleton'), keywords: ['ATTN'] },
          { ...createBlock('unicode'), keywords: ['最後', 'SUBMIT'] },
        ],
        [],
      ),
    );
    const emptyRef = encodeSpanRef(0, 0);
    const singletonRef = encodeSpanRef(0, 1);
    const unicodeRef = encodeSpanRef(0, 2);
    const columns = graph.getSpanChunkByRef(emptyRef)?.spanKeywordColumns;
    if (!columns) {
      throw new Error('Expected canonical borrowed keyword columns.');
    }
    const childValueRead = vi.spyOn(columns.values, 'get');

    expect(graph.getSpanKeywordsIfPresent(emptyRef)).toBeNull();
    expect(graph.getSpanKeywordsIfPresent(emptyRef)).toBeNull();
    expect(childValueRead).not.toHaveBeenCalled();

    const firstEmptyKeywords = graph.getSpanKeywords(emptyRef);
    const secondEmptyKeywords = graph.getSpanKeywords(emptyRef);
    expect(firstEmptyKeywords).toEqual([]);
    expect(secondEmptyKeywords).toEqual([]);
    expect(firstEmptyKeywords).not.toBe(secondEmptyKeywords);
    (firstEmptyKeywords as string[]).push('mutated');
    expect(graph.getSpanKeywords(emptyRef)).toEqual([]);
    expect(childValueRead).not.toHaveBeenCalled();

    const firstSingleton = graph.getSpanKeywordsIfPresent(singletonRef);
    expect(firstSingleton).toEqual(['ATTN']);
    expect(childValueRead).toHaveBeenCalledExactlyOnceWith(0);
    expect(graph.getSpanKeywordsIfPresent(singletonRef)).not.toBe(firstSingleton);
    expect(graph.getSpanKeywordsIfPresent(unicodeRef)).toEqual(['最後', 'SUBMIT']);
    (firstSingleton as string[]).push('mutated');
    expect(graph.getSpanKeywords(singletonRef)).toEqual(['ATTN']);
  });

  it('returns independently mutable singleton arrays across sliced and nullable keyword rows', () => {
    const keywordColumn = arrow.vectorFromArray(
      [['discarded'], ['ATTN'], ['最後'], [null], null, ['ATTN', 'SUBMIT'], []],
      new arrow.List(new arrow.Field('item', new arrow.Utf8(), true)),
    );
    const sidecarTable = buildArrowTraceSpanSidecarTableFromColumns({ rowCount: 7 })
      .setChild('keywords', keywordColumn)
      .slice(1, 7) as ArrowTraceSpanSidecarTable;
    const graph = createGraphWithSidecar(sidecarTable, 6);
    const singletonRef = encodeSpanRef(0, 0);
    const firstKeywords = graph.getSpanKeywords(singletonRef);

    expect(firstKeywords).toEqual(['ATTN']);
    expect(Array.isArray(firstKeywords)).toBe(true);
    expect(graph.getSpanKeywords(singletonRef)).not.toBe(firstKeywords);

    (firstKeywords as string[])[0] = 'changed';
    (firstKeywords as string[]).push('added');

    expect(graph.getSpanKeywords(singletonRef)).toEqual(['ATTN']);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 1))).toEqual(['最後']);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 2))).toEqual([]);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 3))).toEqual([]);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 4))).toEqual(['ATTN', 'SUBMIT']);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 5))).toEqual([]);
    expect(graph.getSpanKeywordsIfPresent(singletonRef)).toEqual(['ATTN']);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 1))).toEqual(['最後']);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 2))).toBeNull();
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 3))).toEqual([]);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 4))).toEqual(['ATTN', 'SUBMIT']);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 5))).toBeNull();
  });

  it('preserves process-sidecar precedence over chunk-owned keyword storage', () => {
    const sourceDataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([{ ...createBlock('span'), keywords: ['chunk-owned'] }], []),
    );
    const processSidecarTable = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 1,
      keywords: [['process-owned']],
    });
    const graph = createDatasetRuntimeTraceGraphForTest({
      ...sourceDataset,
      spanSidecarTableMap: {
        ...sourceDataset.spanSidecarTableMap,
        ['rank-1' as TraceProcessId]: processSidecarTable,
      },
    });

    expect(graph.getSpanChunkByRef(encodeSpanRef(0, 0))?.spanKeywordColumns).not.toBeNull();
    expect(graph.getSpanKeywords(encodeSpanRef(0, 0))).toEqual(['process-owned']);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 0))).toEqual(['process-owned']);
  });

  it('preserves sliced Arrow list offsets without creating per-row list vectors', () => {
    const graph = createGraphWithSidecar(
      buildArrowTraceSpanSidecarTableFromColumns({
        rowCount: 4,
        keywords: [['discarded'], ['SUBMIT', 'ATTN'], [], ['最後']],
      }).slice(1, 4),
      3,
    );

    expect(graph.getSpanChunkByRef(encodeSpanRef(0, 0))?.spanKeywordColumns).not.toBeNull();
    expect(graph.getSpanKeywords(encodeSpanRef(0, 0))).toEqual(['SUBMIT', 'ATTN']);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 1))).toEqual([]);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 2))).toEqual(['最後']);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 0))).toEqual(['SUBMIT', 'ATTN']);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 1))).toBeNull();
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 2))).toEqual(['最後']);
  });

  it('filters nullable child values and falls back safely for null keyword lists', () => {
    const nullableKeywordColumn = arrow.vectorFromArray(
      [['ATTN', null, 'café'], null, ['COMM']],
      new arrow.List(new arrow.Field('item', new arrow.Utf8(), true)),
    );
    const sidecarTable = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 3,
    }).setChild('keywords', nullableKeywordColumn) as ArrowTraceSpanSidecarTable;
    const graph = createGraphWithSidecar(sidecarTable, 3);

    expect(graph.getSpanKeywords(encodeSpanRef(0, 0))).toEqual(['ATTN', 'café']);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 1))).toEqual([]);
    expect(graph.getSpanKeywords(encodeSpanRef(0, 2))).toEqual(['COMM']);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 0))).toEqual(['ATTN', 'café']);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 1))).toEqual([]);
    expect(graph.getSpanKeywordsIfPresent(encodeSpanRef(0, 2))).toEqual(['COMM']);
  });

  it('preserves the existing generic reader for multibatch or ownerless sidecars', () => {
    const firstBatch = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 1,
      keywords: [['first-batch']],
    });
    const secondBatch = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 1,
      keywords: [['second-batch']],
    });
    const multibatchGraph = createGraphWithSidecar(firstBatch.concat(secondBatch), 2);

    expect(multibatchGraph.getSpanChunkByRef(encodeSpanRef(0, 0))?.spanKeywordColumns).toBeNull();
    expect(multibatchGraph.getSpanKeywords(encodeSpanRef(0, 0))).toEqual(['first-batch']);
    expect(multibatchGraph.getSpanKeywords(encodeSpanRef(0, 1))).toEqual(['second-batch']);
    expect(multibatchGraph.getSpanKeywordsIfPresent(encodeSpanRef(0, 0))).toEqual(['first-batch']);
    expect(multibatchGraph.getSpanKeywordsIfPresent(encodeSpanRef(0, 1))).toEqual(['second-batch']);

    const sourceDataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([{ ...createBlock('ownerless'), keywords: ['fallback'] }], []),
    );
    const ownerlessGraph = createDatasetRuntimeTraceGraphForTest({
      ...sourceDataset,
      chunks: sourceDataset.chunks.map((chunk) => ({ ...chunk, processId: null })),
    });

    expect(ownerlessGraph.getSpanChunkByRef(encodeSpanRef(0, 0))?.spanKeywordColumns).toBeNull();
    expect(ownerlessGraph.getSpanKeywords(encodeSpanRef(0, 0))).toEqual(['fallback']);
    expect(ownerlessGraph.getSpanKeywords(encodeSpanRef(0, 9))).toEqual([]);
    expect(ownerlessGraph.getSpanKeywordsIfPresent(encodeSpanRef(0, 0))).toEqual(['fallback']);
    expect(ownerlessGraph.getSpanKeywordsIfPresent(encodeSpanRef(0, 9))).toBeNull();
  });
});

/** Builds a canonical process graph whose row-aligned sidecar is explicitly overridden. */
function createGraphWithSidecar(sidecarTable: ArrowTraceSpanSidecarTable, rowCount: number) {
  const sourceDataset = createTraceDatasetFromJSONTraceForTest(
    createGraphWithBlocks(
      Array.from({ length: rowCount }, (_, rowIndex) => createBlock(`span-${rowIndex}`)),
      [],
    ),
  );
  return createDatasetRuntimeTraceGraphForTest({
    ...sourceDataset,
    spanSidecarTableMap: {
      ...sourceDataset.spanSidecarTableMap,
      ['rank-1' as TraceProcessId]: sidecarTable,
    },
  });
}

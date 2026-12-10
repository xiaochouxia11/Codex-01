import { describe, expect, it, vi } from 'vitest';

import {
  buildArrowTraceSpanSidecarTableFromColumns,
  buildArrowTraceSpanTableFromColumns,
} from './ingestion/arrow-trace';
import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
} from './test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from './trace-chunk-graph-assembler';
import { prepareTraceDatasetSpanFilterMatchCounts } from './trace-dataset-span-filter-match-counts';
import {
  createBlock,
  createGraphWithBlocks,
  createTraceDatasetFromJSONTraceForTest,
} from './trace-graph/trace-graph-test-fixtures';
import {
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
} from './trace-graph/trace-id-encoder';

import type { TraceDataset } from './trace-dataset';
import type { TraceSpanId, TraceThreadId } from './trace-graph/trace-types';

describe('prepareTraceDatasetSpanFilterMatchCounts', () => {
  it('counts independently scoped name, regex, source, keyword, process, and thread searches', () => {
    const dataset = buildSpanFilterMatchCountDataset();

    const matchCounts = prepareTraceDatasetSpanFilterMatchCounts(dataset, [
      { id: 'name', search: { query: 'item', searchScope: 'name' } },
      { id: 'regex', search: { query: '/fetch|cache/i', searchScope: 'name' } },
      { id: 'source-name-only', search: { query: 'custom_file', searchScope: 'name' } },
      { id: 'source-deep', search: { query: 'custom_file', searchScope: 'all-fields' } },
      { id: 'keyword', search: { query: 'importantkeyword', searchScope: 'all-fields' } },
      { id: 'process', search: { query: 'RANK-1', searchScope: 'all-fields' } },
      { id: 'thread', search: { query: 'thread-1', searchScope: 'all-fields' } },
    ]);

    expect(matchCounts).toEqual({
      name: 2,
      regex: 2,
      'source-name-only': 0,
      'source-deep': 1,
      keyword: 1,
      process: 5,
      thread: 5,
    });
    expect(Object.isFrozen(matchCounts)).toBe(true);
  });

  it('matches external span ids by case-sensitive equality in both search scopes', () => {
    const dataset = buildSpanFilterMatchCountDataset();

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        {
          id: 'exact-name-scope',
          search: { query: 'External-Span-ID', searchScope: 'name' },
        },
        {
          id: 'exact-deep-scope',
          search: { query: 'External-Span-ID', searchScope: 'all-fields' },
        },
        {
          id: 'wrong-case',
          search: { query: 'external-span-id', searchScope: 'name' },
        },
        { id: 'partial-id', search: { query: 'External-Span', searchScope: 'all-fields' } },
      ]),
    ).toEqual({
      'exact-name-scope': 1,
      'exact-deep-scope': 1,
      'wrong-case': 0,
      'partial-id': 0,
    });
  });

  it('counts canonical name/source prefixes and explicit regexes without duplicate-row inflation', () => {
    const dataset = buildSpanFilterMatchCountDataset();

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        {
          id: 'runtime',
          prefixes: [' example.rpc_ ', 'workers/runtime/', 'example.rpc_'],
        },
        { id: 'source-only', prefixes: ['workers/Custom_File.py'] },
        {
          id: 'regex',
          prefixes: ['/cache|rpc_runtime\\.py$/i'],
        },
        { id: 'comma-separated', prefixes: ['example.rpc_,workers/item.py'] },
      ]),
    ).toEqual({
      runtime: 1,
      'source-only': 1,
      regex: 2,
      'comma-separated': 2,
    });
  });

  it('unions duplicate request identities while counting each matching span only once', () => {
    const dataset = buildSpanFilterMatchCountDataset();

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        { id: 'combined', search: { query: 'item', searchScope: 'name' } },
        { id: 'combined', search: { query: 'cache', searchScope: 'name' } },
        { id: 'combined', prefixes: ['example.rpc_'] },
      ]),
    ).toEqual({ combined: 3 });
  });

  it('preserves prototype-looking request identities as safe own count properties', () => {
    const dataset = buildSpanFilterMatchCountDataset();

    const matchCounts = prepareTraceDatasetSpanFilterMatchCounts(dataset, [
      { id: '__proto__', search: { query: 'item', searchScope: 'name' } },
      { id: 'constructor', prefixes: ['example.rpc_'] },
      { id: 'toString', search: { query: 'missing', searchScope: 'name' } },
    ]);

    expect(Object.getPrototypeOf(matchCounts)).toBe(Object.prototype);
    expect(Object.hasOwn(matchCounts, '__proto__')).toBe(true);
    expect(matchCounts.__proto__).toBe(2);
    expect(matchCounts.constructor).toBe(1);
    expect(matchCounts.toString).toBe(0);
  });

  it('retains zero counts for empty definitions without binding unrelated columns', () => {
    const dataset = buildSpanFilterMatchCountDataset();
    const getChild = vi.spyOn(dataset.chunks[0]!.spanTable, 'getChild');

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        { id: 'empty-search', search: { query: '   ', searchScope: 'name' } },
        { id: 'empty-prefixes', prefixes: [' ', '\n'] },
      ]),
    ).toEqual({
      'empty-search': 0,
      'empty-prefixes': 0,
    });
    expect(getChild).not.toHaveBeenCalled();
  });

  it('keeps invalid omnibox regular expressions at zero matches', () => {
    const dataset = buildSpanFilterMatchCountDataset();

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        { id: 'invalid-name-regex', search: { query: '/[/', searchScope: 'name' } },
        { id: 'invalid-deep-regex', search: { query: '/[/', searchScope: 'all-fields' } },
      ]),
    ).toEqual({ 'invalid-name-regex': 0, 'invalid-deep-regex': 0 });
  });

  it('counts every loaded chunk row even when the dataset exposes a narrower active selection', () => {
    const fullDataset = buildSpanFilterMatchCountDataset();
    const selectedDataset: TraceDataset = {
      ...fullDataset,
      spanRefs: [encodeSpanRef(fullDataset.chunks[0]!.chunkIndex, 0)],
    };

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(selectedDataset, [
        { id: 'all-loaded', search: { query: 'rank-1', searchScope: 'all-fields' } },
        { id: 'outside-active-selection', search: { query: 'item', searchScope: 'name' } },
      ]),
    ).toEqual({ 'all-loaded': 5, 'outside-active-selection': 2 });
  });

  it('reads the allocating Arrow row-count getter only once per loaded chunk', () => {
    const dataset = buildSpanFilterMatchCountDataset();
    const getSpanRowCount = vi.spyOn(dataset.chunks[0]!.spanTable, 'numRows', 'get');

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        { id: 'runtime', prefixes: ['example.rpc_'] },
        { id: 'search', search: { query: 'item', searchScope: 'name' } },
      ]),
    ).toEqual({ runtime: 1, search: 2 });
    expect(getSpanRowCount).toHaveBeenCalledTimes(1);
  });

  it('reads each Arrow name and source only once across independent prefix filters', () => {
    const dataset = buildSpanFilterMatchCountDataset();
    const spanTable = dataset.chunks[0]!.spanTable;
    const nameColumn = spanTable.getChild('name')!;
    const sourceColumn = spanTable.getChild('source')!;
    const readName = vi.spyOn(nameColumn, 'get');
    const readSource = vi.spyOn(sourceColumn, 'get');
    const getOriginalColumn = spanTable.getChild.bind(spanTable);
    vi.spyOn(spanTable, 'getChild').mockImplementation((columnName) => {
      if (columnName === 'name') {
        return nameColumn;
      }
      if (columnName === 'source') {
        return sourceColumn;
      }
      return getOriginalColumn(columnName);
    });

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        { id: 'runtime', prefixes: ['example.rpc_'] },
        { id: 'custom-source', prefixes: ['workers/Custom_File.py'] },
        { id: 'item-source', prefixes: ['workers/item.py'] },
      ]),
    ).toEqual({ runtime: 1, 'custom-source': 1, 'item-source': 1 });
    expect(readName).toHaveBeenCalledTimes(5);
    expect(readSource).toHaveBeenCalledTimes(5);
  });

  it('does not decode a source value when every prefix matches its span name', () => {
    const dataset = buildSpanFilterMatchCountDataset();
    const spanTable = dataset.chunks[0]!.spanTable;
    const sourceColumn = spanTable.getChild('source')!;
    const readSource = vi.spyOn(sourceColumn, 'get');
    const getOriginalColumn = spanTable.getChild.bind(spanTable);
    vi.spyOn(spanTable, 'getChild').mockImplementation((columnName) =>
      columnName === 'source' ? sourceColumn : getOriginalColumn(columnName),
    );

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [{ id: 'all-names', prefixes: ['/./'] }]),
    ).toEqual({ 'all-names': 5 });
    expect(readSource).not.toHaveBeenCalled();
  });

  it('aggregates independent requests across multiple canonical process chunks', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'trace-dataset-span-filter-match-counts',
      processCount: 3,
      rowCount: 9,
      textFilterMatchEvery: 3,
    });
    const dataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'trace-dataset-span-filter-match-counts',
      ...fixture.materializationInputs,
    });

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        {
          id: 'search',
          search: {
            query: SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
            searchScope: 'name',
          },
        },
        { id: 'prefix', prefixes: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME] },
        { id: 'all', search: { query: 'synthetic', searchScope: 'name' } },
      ]),
    ).toEqual({ search: 3, prefix: 3, all: 9 });
  });

  it('handles no requests and empty chunk collections without materializing Arrow rows', () => {
    const dataset = buildSpanFilterMatchCountDataset();
    const getRow = vi.spyOn(dataset.chunks[0]!.spanTable, 'get');
    const emptyCounts = prepareTraceDatasetSpanFilterMatchCounts(dataset, []);

    expect(emptyCounts).toEqual({});
    expect(Object.isFrozen(emptyCounts)).toBe(true);
    expect(getRow).not.toHaveBeenCalled();
    expect(
      prepareTraceDatasetSpanFilterMatchCounts({ ...dataset, chunks: [] }, [
        { id: 'retained', search: { query: 'item', searchScope: 'name' } },
      ]),
    ).toEqual({ retained: 0 });
  });

  it('keeps name-only searches limited to canonical name and external-id Arrow columns', () => {
    const dataset = buildSpanFilterMatchCountDataset();
    const getSpanChild = vi.spyOn(dataset.chunks[0]!.spanTable, 'getChild');
    const getSidecarChild = vi.spyOn(dataset.chunks[0]!.spanSidecarTable!, 'getChild');

    expect(
      prepareTraceDatasetSpanFilterMatchCounts(dataset, [
        { id: 'name-only', search: { query: 'item', searchScope: 'name' } },
      ]),
    ).toEqual({ 'name-only': 2 });
    expect(new Set(getSpanChild.mock.calls.map(([columnName]) => columnName))).toEqual(
      new Set(['name', 'external_span_id']),
    );
    expect(getSidecarChild).not.toHaveBeenCalled();
  });
});

/** Builds narrow Arrow-backed source, keyword, owner, and external-id matching fixtures. */
function buildSpanFilterMatchCountDataset(): TraceDataset {
  const sourceDataset = createTraceDatasetFromJSONTraceForTest(
    createGraphWithBlocks(
      Array.from({ length: 5 }, (_, rowIndex) => createBlock(`source-${rowIndex}`)),
      [],
    ),
  );
  const spanTable = buildArrowTraceSpanTableFromColumns({
    process_ref: Array.from({ length: 5 }, () => encodeProcessRef(0)),
    thread_ref: Array.from({ length: 5 }, () => encodeProcessThreadRef(0, 0)),
    span_id: Array.from({ length: 5 }, (_, rowIndex) => `source-${rowIndex}` as TraceSpanId),
    external_span_id: ['source-0', 'source-1', 'External-Span-ID', 'source-3', 'source-4'],
    thread_id: Array.from({ length: 5 }, () => 'thread-1' as TraceThreadId),
    name: [
      'example.rpc_submit',
      'client.FetchItem',
      'ordinary span',
      'itemcache.warm',
      'other-work',
    ],
    source: [
      'workers/runtime/example.py',
      'workers/Custom_File.py',
      '/workspace/runtime/core/rpc_runtime.py',
      'workers/item.py',
      null,
    ],
    primary_timing_key: Array.from({ length: 5 }, () => 'test'),
    status: Array.from({ length: 5 }, () => 'finished' as const),
    start_time_ms: [0, 1, 2, 3, 4],
    end_time_ms: [1, 2, 3, 4, 5],
    duration_ms: [1, 1, 1, 1, 1],
  });
  return {
    ...sourceDataset,
    chunks: [
      {
        ...sourceDataset.chunks[0]!,
        spanTable,
        spanSidecarTable: buildArrowTraceSpanSidecarTableFromColumns({
          rowCount: 5,
          keywords: [[], ['ImportantKeyword'], [], ['DeepOnly'], []],
        }),
      },
    ],
  };
}

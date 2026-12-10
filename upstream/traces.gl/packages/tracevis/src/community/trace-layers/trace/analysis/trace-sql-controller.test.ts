import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import { buildArrowTraceSpanTableFromColumns } from '../ingestion/arrow-trace';
import {
  createBlock,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
  createTraceDatasetFromJSONTraceForTest,
} from '../trace-graph/trace-graph-test-fixtures';
import { encodeProcessRef } from '../trace-graph/trace-id-encoder';
import { TraceSqlController } from './trace-sql-controller';
import { buildTraceSqlArrowTables } from './trace-sql-tables';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type {
  TraceSqlArrowTable,
  TraceSqlExecutor,
  TraceSqlExecutorQueryOptions,
  TraceSqlExecutorReplaceOptions,
} from './trace-sql-types';

describe('TraceSql Arrow tables', () => {
  it('projects curated span and dependency scalars without sidecar payloads', () => {
    const first = createBlock('first');
    const second = {
      ...createBlock('second'),
      source: 'scheduler',
      userData: { secret: 'must-not-cross-the-sql-boundary' },
    };
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [first, second],
        [{ ...createSameProcessDependency('edge', first.spanId, second.spanId), waitTimeMs: 7 }],
      ),
    );

    const [spans, dependencies] = buildTraceSqlArrowTables(graph);
    expect(spans).toMatchObject({ name: 'spans', rowCount: 2 });
    expect(spans?.columns.map((column) => column.name)).toContain('span_ref');
    expect(spans?.columns.map((column) => column.name)).not.toContain('user_data');
    expect(spans?.table.getChild('span_ref')?.type.toString()).toBe('Int64');
    expect(spans?.table.getChild('process_ref')?.type.toString()).toBe('Int64');
    expect(spans?.table.getChild('thread_ref')?.type.toString()).toBe('Int64');
    expect(spans?.table.getChild('name')?.toArray()).toEqual(['first', 'second']);
    expect(spans?.table.getChild('status')?.get(1)).toBe('finished');
    expect(dependencies).toMatchObject({ name: 'dependencies', rowCount: 1 });
    expect(dependencies?.table.getChild('dependency_ref')?.type.toString()).toBe('Int64');
    expect(dependencies?.table.getChild('start_span_ref')?.type.toString()).toBe('Int64');
    expect(dependencies?.table.getChild('end_span_ref')?.type.toString()).toBe('Int64');
    expect(dependencies?.table.getChild('dependency_kind')?.get(0)).toBe('same_process');
    expect(dependencies?.table.getChild('wait_time_ms')?.get(0)).toBe(7);
  });

  it('emits null instead of the reserved zero ref for malformed span owners', () => {
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([createBlock('malformed-owner')], []),
    );
    const sourceChunk = dataset.chunks[0]!;
    const malformedOwnerSpanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [0],
      thread_ref: [0],
      span_id: ['malformed-owner'],
      external_span_id: [null],
      thread_id: ['thread-1'],
      name: ['malformed owner'],
      source: [null],
      primary_timing_key: ['primary'],
      status: ['finished'],
      start_time_ms: [0],
      end_time_ms: [1],
      duration_ms: [1],
      layout_top_y: [null],
      layout_height: [null],
    });
    const traceGraph = {
      traceDataset: {
        ...dataset,
        chunks: [
          {
            ...sourceChunk,
            processId: null,
            processRefs: [encodeProcessRef(0), encodeProcessRef(1)],
            spanTable: malformedOwnerSpanTable,
          },
        ],
      },
    } as unknown as TraceGraph;

    const [spans] = buildTraceSqlArrowTables(traceGraph);

    expect(spans?.columns.find((column) => column.name === 'process_ref')?.nullable).toBe(true);
    expect(spans?.columns.find((column) => column.name === 'thread_ref')?.nullable).toBe(true);
    expect(spans?.table.getChild('process_ref')?.get(0)).toBeNull();
    expect(spans?.table.getChild('thread_ref')?.get(0)).toBeNull();
  });

  it('preserves non-finite span timings as nullable SQL cells without discarding real zeros', () => {
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks([createBlock('unknown-timing'), createBlock('zero-timing')], []),
    );
    const sourceChunk = dataset.chunks[0]!;
    const processRef = sourceChunk.processRefs[0]!;
    const threadRef = sourceChunk.spanTable.getChild('thread_ref')?.get(0) ?? 0;
    const spanTable = buildArrowTraceSpanTableFromColumns({
      process_ref: [processRef, processRef],
      thread_ref: [threadRef, threadRef],
      span_id: ['unknown-timing', 'zero-timing'],
      external_span_id: [null, null],
      thread_id: ['thread-1', 'thread-1'],
      name: ['unknown timing', 'zero timing'],
      source: [null, null],
      primary_timing_key: ['primary', 'primary'],
      status: ['finished', 'finished'],
      start_time_ms: [Number.NaN, 0],
      end_time_ms: [Number.POSITIVE_INFINITY, 0],
      duration_ms: [Number.NEGATIVE_INFINITY, 0],
      layout_top_y: [null, null],
      layout_height: [null, null],
    });
    const traceGraph = {
      traceDataset: {
        ...dataset,
        chunks: [{ ...sourceChunk, spanTable }],
      },
    } as unknown as TraceGraph;

    const [spans] = buildTraceSqlArrowTables(traceGraph);

    for (const columnName of ['start_time_ms', 'end_time_ms', 'duration_ms']) {
      expect(spans?.columns.find((column) => column.name === columnName)?.nullable).toBe(true);
      expect(spans?.table.getChild(columnName)?.get(0)).toBeNull();
      expect(spans?.table.getChild(columnName)?.get(1)).toBe(0);
    }
  });
});

describe('TraceSqlController', () => {
  it('registers one graph generation and returns bounded JSON-only results', async () => {
    const executor = new FakeTraceSqlExecutor();
    executor.resultTable = arrow.tableFromArrays({
      span_ref: [1, 2, 3],
      name: ['one', 'two', 'three'],
    });
    const controller = new TraceSqlController({ executor, limits: { maxRows: 2 } });
    const listener = vi.fn();
    controller.subscribe(listener);

    const graph = createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], []));
    await controller.replaceTraceGraph(graph);
    await controller.replaceTraceGraph(graph);
    expect(executor.tables.map((table) => table.name)).toEqual(['spans', 'dependencies']);
    expect(executor.replaceCount).toBe(1);
    expect(controller.getSnapshot()).toMatchObject({ status: 'ready', result: null, error: null });

    const outcome = await controller.execute('SELECT span_ref, name FROM spans ORDER BY span_ref');
    expect(outcome).toMatchObject({
      ok: true,
      result: {
        rowCount: 2,
        rows: [
          [1, 'one'],
          [2, 'two'],
        ],
        truncated: true,
        truncationReasons: ['row_limit'],
      },
    });
    expect(executor.queries).toEqual([
      'SELECT * FROM (SELECT span_ref, name FROM spans ORDER BY span_ref) AS tracevis_query LIMIT 3',
    ]);
    expect(listener).toHaveBeenCalled();

    await controller.dispose();
    await controller.dispose();
    expect(executor.disposeCount).toBe(1);
  });

  it('rejects empty, oversized, multi-statement, and state-changing SQL before execution', async () => {
    const executor = new FakeTraceSqlExecutor();
    const controller = new TraceSqlController({ executor, limits: { maxQueryBytes: 24 } });
    await controller.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );

    await expect(controller.execute('')).resolves.toMatchObject({
      ok: false,
      error: { code: 'query_empty' },
    });
    await expect(controller.execute('SELECT 1; SELECT 2')).resolves.toMatchObject({
      ok: false,
      error: { code: 'query_not_read_only' },
    });
    await expect(
      controller.execute('WITH deleted AS (DELETE FROM spans) SELECT 1'),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'query_too_large' },
    });
    await expect(controller.execute(`SELECT '${'x'.repeat(32)}'`)).resolves.toMatchObject({
      ok: false,
      error: { code: 'query_too_large' },
    });

    const widerController = new TraceSqlController({ executor });
    await widerController.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );
    await expect(
      widerController.execute('WITH deleted AS (DELETE FROM spans) SELECT 1'),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'query_not_read_only' },
    });
    await expect(widerController.execute(`SELECT '${'x'.repeat(32)}'`)).resolves.toMatchObject({
      ok: true,
    });
    await expect(
      widerController.execute('-- DELETE is inert here\nSELECT \';\' AS "UPDATE";'),
    ).resolves.toMatchObject({
      ok: true,
    });
    await expect(
      widerController.execute("SELECT * FROM read_csv('https://example.com/data.csv')"),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'query_not_read_only' },
    });
    expect(executor.queries).toHaveLength(2);
  });

  it('bounds strings, encoded output, and result width', async () => {
    const executor = new FakeTraceSqlExecutor();
    const controller = new TraceSqlController({
      executor,
      limits: { maxStringLength: 5, maxOutputBytes: 512, maxColumns: 2 },
    });
    await controller.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );

    executor.resultTable = arrow.tableFromArrays({ name: ['abcdefgh', 'ijklmnop'] });
    const bounded = await controller.execute('SELECT name FROM spans');
    expect(bounded).toMatchObject({
      ok: true,
      result: {
        rows: [['abcd…'], ['ijkl…']],
        truncated: true,
        truncationReasons: ['string_limit'],
      },
    });

    executor.resultTable = arrow.tableFromArrays({ a: [1], b: [2], c: [3] });
    await expect(controller.execute('SELECT 1 AS a, 2 AS b, 3 AS c')).resolves.toMatchObject({
      ok: false,
      error: { code: 'result_too_wide' },
    });

    const outputExecutor = new FakeTraceSqlExecutor();
    const outputController = new TraceSqlController({
      executor: outputExecutor,
      limits: { maxOutputBytes: 250, maxStringLength: 100 },
    });
    await outputController.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );
    outputExecutor.resultTable = arrow.tableFromArrays({
      name: Array.from({ length: 20 }, (_, index) => `row-${index}-${'x'.repeat(40)}`),
    });
    const outputBounded = await outputController.execute('SELECT name FROM spans');
    expect(outputBounded).toMatchObject({
      ok: true,
      result: { truncated: true, truncationReasons: ['output_limit'] },
    });
    if (outputBounded.ok) {
      expect(
        new TextEncoder().encode(JSON.stringify(outputBounded.result)).byteLength,
      ).toBeLessThanOrEqual(250);
    }

    const metadataController = new TraceSqlController({
      executor: new FakeTraceSqlExecutor(),
      limits: { maxOutputBytes: 10 },
    });
    await metadataController.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );
    await expect(metadataController.execute('SELECT 1')).resolves.toMatchObject({
      ok: false,
      error: { code: 'result_too_large' },
    });
  });

  it('redacts engine stacks and aborts timed-out work', async () => {
    vi.useFakeTimers();
    try {
      const executor = new FakeTraceSqlExecutor();
      const controller = new TraceSqlController({ executor, limits: { timeoutMs: 10 } });
      await controller.replaceTraceGraph(
        createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
      );
      executor.executeImplementation = (_sql, options) =>
        new Promise((_, reject) => {
          options.signal.addEventListener(
            'abort',
            () => reject(new Error('private engine detail\nsecret stack-like line')),
            { once: true },
          );
        });

      const pending = controller.execute('SELECT * FROM spans');
      await vi.advanceTimersByTimeAsync(11);
      await expect(pending).resolves.toEqual({
        ok: false,
        error: { code: 'query_timeout', message: 'Local SQL query timed out.' },
      });
      expect(controller.getSnapshot().error?.message).not.toContain('private engine detail');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not invoke the executor for an already-cancelled query', async () => {
    const executor = new FakeTraceSqlExecutor();
    const controller = new TraceSqlController({ executor });
    await controller.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );
    const abortController = new AbortController();
    abortController.abort();

    await expect(
      controller.execute('SELECT * FROM spans', { signal: abortController.signal }),
    ).resolves.toEqual({
      ok: false,
      error: { code: 'query_cancelled', message: 'Local SQL query was cancelled.' },
    });
    expect(executor.queries).toEqual([]);
  });

  it('flattens, caps, and de-nests engine errors at the public boundary', async () => {
    const executor = new FakeTraceSqlExecutor();
    const controller = new TraceSqlController({ executor });
    await controller.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );
    executor.executeImplementation = async () => {
      throw Object.assign(new Error(`${'private '.repeat(100)}\nstack-like detail`), {
        cause: new Error('nested secret'),
      });
    };

    const outcome = await controller.execute('SELECT * FROM spans');
    expect(outcome).toMatchObject({ ok: false, error: { code: 'engine_error' } });
    if (!outcome.ok) {
      expect(outcome.error.message.length).toBe(512);
      expect(outcome.error.message).not.toContain('\n');
      expect(outcome.error.message).not.toContain('nested secret');
    }
  });

  it('keeps only the newest graph replacement and clears tables on unload', async () => {
    const executor = new FakeTraceSqlExecutor();
    const replacements: Array<() => void> = [];
    executor.replaceImplementation = (_tables, options) =>
      new Promise<void>((resolve, reject) => {
        replacements.push(resolve);
        options.signal.addEventListener('abort', () => reject(new Error('stale')), { once: true });
      });
    const controller = new TraceSqlController({ executor });
    const first = controller.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('first')], [])),
    );
    const second = controller.replaceTraceGraph(
      createRuntimeTraceGraph(
        createGraphWithBlocks([createBlock('second'), createBlock('third')], []),
      ),
    );
    replacements[1]?.();
    await Promise.all([first, second]);
    expect(controller.getSnapshot().tables.find((table) => table.name === 'spans')?.rowCount).toBe(
      2,
    );

    executor.replaceImplementation = async () => undefined;
    await controller.replaceTraceGraph(null);
    expect(controller.getSnapshot()).toMatchObject({ status: 'empty', tables: [], result: null });
    await expect(controller.execute('SELECT 1')).resolves.toMatchObject({
      ok: false,
      error: { code: 'viewer_not_ready' },
    });
  });
});

/** Minimal executor double that preserves the public async contract. */
class FakeTraceSqlExecutor implements TraceSqlExecutor {
  tables: readonly TraceSqlArrowTable[] = [];
  queries: string[] = [];
  resultTable: Readonly<arrow.Table> = arrow.tableFromArrays({ value: [1] });
  disposeCount = 0;
  replaceCount = 0;
  replaceImplementation: (
    tables: readonly TraceSqlArrowTable[],
    options: TraceSqlExecutorReplaceOptions,
  ) => Promise<void> = async () => undefined;
  executeImplementation: (
    sql: string,
    options: TraceSqlExecutorQueryOptions,
  ) => Promise<Readonly<arrow.Table>> = async () => this.resultTable;

  async replaceTables(
    tables: readonly TraceSqlArrowTable[],
    options: TraceSqlExecutorReplaceOptions,
  ): Promise<void> {
    this.replaceCount += 1;
    this.tables = tables;
    await this.replaceImplementation(tables, options);
  }

  async executeSelect(
    sql: string,
    options: TraceSqlExecutorQueryOptions,
  ): Promise<Readonly<arrow.Table>> {
    this.queries.push(sql);
    return this.executeImplementation(sql, options);
  }

  async dispose(): Promise<void> {
    this.disposeCount += 1;
  }
}

import * as arrow from 'apache-arrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDuckDbTraceSqlExecutor } from './duckdb-trace-sql-executor';

import type { TraceSqlArrowTable } from 'traces.gl/trace-layers/trace';

const duckDbHarness = vi.hoisted(() => ({
  instances: [] as Array<{
    readonly instantiate: ReturnType<typeof vi.fn>;
    readonly terminate: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('@duckdb/duckdb-wasm', () => {
  class MockAsyncDuckDb {
    private rejectInstantiation: ((error: Error) => void) | null = null;

    readonly instantiate = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          this.rejectInstantiation = reject;
        }),
    );

    readonly terminate = vi.fn(async () => {
      this.rejectInstantiation?.(
        new DOMException('Terminated during initialization.', 'AbortError'),
      );
    });

    constructor() {
      duckDbHarness.instances.push(this);
    }
  }

  return {
    AsyncDuckDB: MockAsyncDuckDb,
    VoidLogger: class {},
    selectBundle: vi.fn(async () => ({
      mainModule: 'duckdb.wasm',
      mainWorker: 'duckdb.worker.js',
    })),
  };
});

beforeEach(() => {
  duckDbHarness.instances.length = 0;
  vi.stubGlobal('Worker', class {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DuckDbTraceSqlExecutor', () => {
  it('terminates a pending database when disposed during initialization', async () => {
    const executor = createDuckDbTraceSqlExecutor();
    const replacementOutcome = executor
      .replaceTables([EMPTY_TRACE_SQL_TABLE], { signal: new AbortController().signal })
      .then(
        () => null,
        (error: unknown) => error,
      );

    await vi.waitFor(() => expect(duckDbHarness.instances[0]?.instantiate).toHaveBeenCalledOnce());
    await executor.dispose();

    expect(duckDbHarness.instances[0]?.terminate).toHaveBeenCalled();
    await expect(replacementOutcome).resolves.toBeInstanceOf(DOMException);
  });
});

const EMPTY_TRACE_SQL_TABLE: TraceSqlArrowTable = {
  name: 'spans',
  description: 'Empty lifecycle-test table.',
  rowCount: 0,
  columns: [],
  table: new arrow.Table({}),
};

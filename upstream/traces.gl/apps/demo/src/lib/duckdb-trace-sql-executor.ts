import duckdbMvpWasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import duckdbMvpWorkerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import * as arrow from 'apache-arrow';

import type {
  TraceSqlArrowTable,
  TraceSqlExecutor,
  TraceSqlExecutorQueryOptions,
  TraceSqlExecutorReplaceOptions,
} from 'traces.gl/trace-layers/trace';
import type { AsyncDuckDB, AsyncDuckDBConnection, DuckDBBundles } from '@duckdb/duckdb-wasm';

const TRACEVIS_DUCKDB_BUNDLES: DuckDBBundles = {
  mvp: {
    mainModule: duckdbMvpWasmUrl,
    mainWorker: duckdbMvpWorkerUrl,
  },
};

/** Creates the demo's isolated DuckDB-WASM executor for curated traces.gl Arrow tables. */
export function createDuckDbTraceSqlExecutor(): TraceSqlExecutor {
  return new DuckDbTraceSqlExecutor();
}

/** Isolated browser-local DuckDB owner used by the public demo. */
class DuckDbTraceSqlExecutor implements TraceSqlExecutor {
  private database: AsyncDuckDB | null = null;
  private connection: AsyncDuckDBConnection | null = null;
  private readonly pendingDatabases = new Set<AsyncDuckDB>();
  private replacementGeneration = 0;
  private disposed = false;

  /** Replaces the database so stale tables and query state cannot survive a trace change. */
  async replaceTables(
    tables: readonly TraceSqlArrowTable[],
    options: TraceSqlExecutorReplaceOptions,
  ): Promise<void> {
    if (this.disposed) {
      throw new Error('DuckDB traces.gl executor is disposed.');
    }
    const generation = ++this.replacementGeneration;
    await this.releaseCurrent();
    throwIfAborted(options.signal);
    if (tables.length === 0) {
      return;
    }

    const duckdb = await import('@duckdb/duckdb-wasm');
    const bundle = await duckdb.selectBundle(TRACEVIS_DUCKDB_BUNDLES);
    throwIfAborted(options.signal);
    if (!bundle.mainWorker) {
      throw new Error('No compatible DuckDB-WASM worker is available.');
    }
    const worker = new Worker(bundle.mainWorker);
    const database = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
    this.pendingDatabases.add(database);
    let connection: AsyncDuckDBConnection | null = null;
    try {
      await database.instantiate(bundle.mainModule, bundle.pthreadWorker);
      throwIfAborted(options.signal);
      await database.open({
        query: {
          castBigIntToDouble: true,
          castDecimalToDouble: true,
          castTimestampToDate: true,
        },
        allowUnsignedExtensions: false,
      });
      connection = await database.connect();
      await connection.query(`
        SET enable_external_access = false;
        SET autoinstall_known_extensions = false;
        SET autoload_known_extensions = false;
      `);
      for (const table of tables) {
        throwIfAborted(options.signal);
        await connection.insertArrowTable(table.table as arrow.Table, { name: table.name });
      }
      throwIfAborted(options.signal);
      if (generation !== this.replacementGeneration || this.disposed) {
        throw new DOMException('Superseded DuckDB table generation.', 'AbortError');
      }
      this.pendingDatabases.delete(database);
      this.database = database;
      this.connection = connection;
      connection = null;
    } catch (error) {
      this.pendingDatabases.delete(database);
      await connection?.close().catch(() => undefined);
      await database.terminate().catch(() => undefined);
      throw error;
    }
  }

  /** Executes one controller-wrapped SELECT and streams its bounded Arrow batches. */
  async executeSelect(
    sql: string,
    options: TraceSqlExecutorQueryOptions,
  ): Promise<Readonly<arrow.Table>> {
    const connection = this.connection;
    if (!connection) {
      throw new Error('DuckDB traces.gl tables are not ready.');
    }
    throwIfAborted(options.signal);
    const onAbort = () => void connection.cancelSent();
    options.signal.addEventListener('abort', onAbort, { once: true });
    try {
      const reader = await connection.send(sql, true);
      const batches: arrow.RecordBatch[] = [];
      for await (const batch of reader) {
        throwIfAborted(options.signal);
        batches.push(batch);
      }
      throwIfAborted(options.signal);
      return new arrow.Table(batches);
    } finally {
      options.signal.removeEventListener('abort', onAbort);
    }
  }

  /** Releases the current in-memory database and worker exactly once. */
  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.replacementGeneration += 1;
    await this.releaseCurrent();
  }

  /** Releases only the current generation so a replacement may create another. */
  private async releaseCurrent(): Promise<void> {
    const connection = this.connection;
    const database = this.database;
    const pendingDatabases = [...this.pendingDatabases];
    this.connection = null;
    this.database = null;
    this.pendingDatabases.clear();
    await connection?.close().catch(() => undefined);
    await database?.terminate().catch(() => undefined);
    await Promise.all(
      pendingDatabases.map((pending) => pending.terminate().catch(() => undefined)),
    );
  }
}

/** Throws a standard cancellation error when an operation has been superseded. */
function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new DOMException('Local SQL operation was cancelled.', 'AbortError');
  }
}

import type * as arrow from 'apache-arrow';

/** Scalar value retained by a bounded traces.gl SQL result. */
export type TraceSqlValue = string | number | boolean | null;

/** Public SQL type and meaning for one curated traces.gl column. */
export type TraceSqlColumn = {
  /** SQL-visible column name. */
  readonly name: string;
  /** SQL-oriented type label. */
  readonly type: string;
  /** Whether the column may contain null. */
  readonly nullable: boolean;
  /** User-facing explanation of the column's meaning. */
  readonly description: string;
};

/** Public description of one curated traces.gl SQL table. */
export type TraceSqlTableSchema = {
  /** SQL-visible table name. */
  readonly name: string;
  /** User-facing purpose of the table. */
  readonly description: string;
  /** Number of rows in the current immutable table generation. */
  readonly rowCount: number;
  /** Ordered public columns. */
  readonly columns: readonly TraceSqlColumn[];
};

/** Curated Arrow table supplied to a local SQL executor. */
export type TraceSqlArrowTable = TraceSqlTableSchema & {
  /** Immutable Arrow data for the current trace generation. */
  readonly table: Readonly<arrow.Table>;
};

/** Limits enforced around every local traces.gl SQL query. */
export type TraceSqlLimits = {
  /** Maximum UTF-8 query length. */
  readonly maxQueryBytes: number;
  /** Maximum materialized rows returned to callers. */
  readonly maxRows: number;
  /** Maximum result columns. */
  readonly maxColumns: number;
  /** Maximum characters retained from one string cell. */
  readonly maxStringLength: number;
  /** Maximum UTF-8 size of the public result payload. */
  readonly maxOutputBytes: number;
  /** Maximum wall-clock execution time before cancellation. */
  readonly timeoutMs: number;
};

/** Query execution options passed to a pluggable local SQL engine. */
export type TraceSqlExecutorQueryOptions = {
  /** Signal cancelled for timeout, replacement, explicit cancellation, or disposal. */
  readonly signal: AbortSignal;
};

/** Replace-table options passed to a pluggable local SQL engine. */
export type TraceSqlExecutorReplaceOptions = {
  /** Signal cancelled when a newer graph supersedes this table generation. */
  readonly signal: AbortSignal;
};

/** Optional cancellation supplied by a local SQL caller. */
export type TraceSqlExecuteOptions = {
  /** Cancels this request without disposing the controller or current tables. */
  readonly signal?: AbortSignal;
};

/** Pluggable local engine boundary used by the bounded traces.gl SQL controller. */
export type TraceSqlExecutor = {
  /** Replaces every SQL-visible table with one immutable trace generation. */
  replaceTables(
    tables: readonly TraceSqlArrowTable[],
    options: TraceSqlExecutorReplaceOptions,
  ): Promise<void>;
  /** Executes one already-validated, bounded SELECT query and returns Arrow results. */
  executeSelect(sql: string, options: TraceSqlExecutorQueryOptions): Promise<Readonly<arrow.Table>>;
  /** Releases workers, database state, and table references. */
  dispose(): Promise<void>;
};

/** Stable error codes published by the bounded SQL controller. */
export type TraceSqlErrorCode =
  | 'viewer_not_ready'
  | 'query_empty'
  | 'query_too_large'
  | 'query_not_read_only'
  | 'query_timeout'
  | 'query_cancelled'
  | 'result_too_wide'
  | 'result_too_large'
  | 'engine_error'
  | 'controller_disposed';

/** Stack-free safe error published to SQL panel and API consumers. */
export type TraceSqlError = {
  /** Stable machine-readable failure category. */
  readonly code: TraceSqlErrorCode;
  /** User-facing message capped by the controller. */
  readonly message: string;
};

/** Reason one successful SQL result was shortened. */
export type TraceSqlTruncationReason = 'row_limit' | 'string_limit' | 'output_limit';

/** Bounded, JSON-only result produced by a local SQL query. */
export type TraceSqlQueryResult = {
  /** Original validated user query. */
  readonly sql: string;
  /** Ordered public result columns. */
  readonly columns: readonly Pick<TraceSqlColumn, 'name' | 'type'>[];
  /** Bounded row-major scalar values. */
  readonly rows: readonly (readonly TraceSqlValue[])[];
  /** Number of rows retained in {@link rows}. */
  readonly rowCount: number;
  /** Whether one or more result limits shortened the output. */
  readonly truncated: boolean;
  /** Stable reasons the output was shortened. */
  readonly truncationReasons: readonly TraceSqlTruncationReason[];
  /** Finite wall-clock query duration in milliseconds. */
  readonly elapsedMs: number;
};

/** Explicit success or safe failure returned by one SQL execution request. */
export type TraceSqlExecutionOutcome =
  | {
      /** Marks a successful bounded result. */
      readonly ok: true;
      /** Bounded query result. */
      readonly result: TraceSqlQueryResult;
    }
  | {
      /** Marks a rejected, cancelled, timed-out, or failed request. */
      readonly ok: false;
      /** Safe stack-free failure. */
      readonly error: TraceSqlError;
    };

/** Current lifecycle phase for one local SQL controller. */
export type TraceSqlControllerStatus = 'empty' | 'loading' | 'ready' | 'querying' | 'error';

/** Immutable external-store snapshot published by a local SQL controller. */
export type TraceSqlControllerSnapshot = {
  /** Monotonic publication generation. */
  readonly generation: number;
  /** Current table/query lifecycle phase. */
  readonly status: TraceSqlControllerStatus;
  /** Public schemas for the current trace generation. */
  readonly tables: readonly TraceSqlTableSchema[];
  /** Most recent successful bounded result. */
  readonly result: TraceSqlQueryResult | null;
  /** Most recent safe error. */
  readonly error: TraceSqlError | null;
};

/** Subscriber notified after a local SQL controller publishes a replacement snapshot. */
export type TraceSqlControllerListener = () => void;

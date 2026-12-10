import { buildTraceSqlArrowTables } from './trace-sql-tables';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceDataset } from '../trace-dataset';
import type {
  TraceSqlArrowTable,
  TraceSqlControllerListener,
  TraceSqlControllerSnapshot,
  TraceSqlError,
  TraceSqlErrorCode,
  TraceSqlExecuteOptions,
  TraceSqlExecutionOutcome,
  TraceSqlExecutor,
  TraceSqlLimits,
  TraceSqlQueryResult,
  TraceSqlTableSchema,
  TraceSqlTruncationReason,
  TraceSqlValue,
} from './trace-sql-types';

/** Default limits for local SQL text, execution, and public result payloads. */
export const DEFAULT_TRACE_SQL_LIMITS: TraceSqlLimits = {
  maxQueryBytes: 16 * 1024,
  maxRows: 1_000,
  maxColumns: 64,
  maxStringLength: 4_096,
  maxOutputBytes: 128 * 1024,
  timeoutMs: 10_000,
};

/** Options used to construct one bounded local SQL controller. */
export type TraceSqlControllerOptions = {
  /** Local SQL engine that owns no data beyond the current table generation. */
  readonly executor: TraceSqlExecutor;
  /** Optional overrides for every positive finite controller limit. */
  readonly limits?: Partial<TraceSqlLimits>;
};

/**
 * Owns one current local SQL table generation and publishes bounded immutable query results.
 *
 * Callers explicitly replace the graph when trace ownership changes. Replacement aborts in-flight
 * work and asks the executor to discard its previous tables before the new generation becomes
 * ready. The controller never exposes raw Arrow rows in its snapshots.
 */
export class TraceSqlController {
  private readonly executor: TraceSqlExecutor;
  private readonly limits: TraceSqlLimits;
  private readonly listeners = new Set<TraceSqlControllerListener>();
  private snapshot: TraceSqlControllerSnapshot = EMPTY_TRACE_SQL_SNAPSHOT;
  private operationGeneration = 0;
  private activeAbortController: AbortController | null = null;
  private traceDataset: Readonly<TraceDataset> | null = null;
  private disposed = false;

  /** Creates an empty controller around one pluggable local SQL executor. */
  constructor(options: TraceSqlControllerOptions) {
    this.executor = options.executor;
    this.limits = resolveTraceSqlLimits(options.limits);
  }

  /** Returns the current immutable snapshot for external-store consumers. */
  getSnapshot(): TraceSqlControllerSnapshot {
    return this.snapshot;
  }

  /** Returns the immutable limits enforced by this controller. */
  getLimits(): TraceSqlLimits {
    return this.limits;
  }

  /** Subscribes to snapshot changes and returns an idempotent unsubscribe callback. */
  subscribe(listener: TraceSqlControllerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Replaces every SQL table from one immutable trace graph, or clears them for an unloaded viewer.
   */
  async replaceTraceGraph(traceGraph: Readonly<TraceGraph> | null): Promise<void> {
    if (this.disposed) {
      return;
    }
    const nextDataset = traceGraph?.traceDataset ?? null;
    if (
      nextDataset === this.traceDataset &&
      ((nextDataset == null && this.snapshot.status === 'empty') ||
        (nextDataset != null && this.snapshot.tables.length > 0))
    ) {
      return;
    }
    this.traceDataset = nextDataset;
    const operationGeneration = this.beginOperation('replacement');
    const abortController = this.activeAbortController!;
    if (traceGraph == null) {
      this.publish({ status: 'loading', tables: [], result: null, error: null });
      try {
        await this.executor.replaceTables([], { signal: abortController.signal });
        if (this.isCurrentOperation(operationGeneration)) {
          this.activeAbortController = null;
          this.publish({ status: 'empty', tables: [], result: null, error: null });
        }
      } catch (error) {
        this.publishOperationError(operationGeneration, error, abortController.signal);
      }
      return;
    }

    this.publish({ status: 'loading', tables: [], result: null, error: null });
    try {
      const tables = buildTraceSqlArrowTables(traceGraph);
      throwIfAborted(abortController.signal);
      await this.executor.replaceTables(tables, { signal: abortController.signal });
      if (this.isCurrentOperation(operationGeneration)) {
        this.activeAbortController = null;
        this.publish({
          status: 'ready',
          tables: tables.map(toPublicTableSchema),
          result: null,
          error: null,
        });
      }
    } catch (error) {
      this.publishOperationError(operationGeneration, error, abortController.signal);
    }
  }

  /** Executes one SELECT-only query against the currently loaded curated tables. */
  async execute(
    sql: string,
    options: TraceSqlExecuteOptions = {},
  ): Promise<TraceSqlExecutionOutcome> {
    if (this.disposed) {
      return failure('controller_disposed', 'The local SQL controller has been disposed.');
    }
    if (this.snapshot.tables.length === 0 || this.snapshot.status === 'empty') {
      const outcome = failure('viewer_not_ready', 'Load a trace before running local SQL.');
      this.publish({ ...this.snapshot, status: 'error', result: null, error: outcome.error });
      return outcome;
    }

    const validation = validateTraceSqlQuery(sql, this.limits.maxQueryBytes);
    if (!validation.ok) {
      this.publish({ ...this.snapshot, status: 'error', result: null, error: validation.error });
      return validation;
    }

    const operationGeneration = this.beginOperation('replacement');
    const abortController = this.activeAbortController!;
    const removeCallerAbort = forwardAbort(options.signal, abortController, 'caller');
    const timeoutId = setTimeout(() => abortController.abort('timeout'), this.limits.timeoutMs);
    const startedAt = now();
    this.publish({ ...this.snapshot, status: 'querying', result: null, error: null });

    try {
      const boundedSql = wrapBoundedSelect(validation.sql, this.limits.maxRows);
      const resultTable = await raceWithAbort(
        () => this.executor.executeSelect(boundedSql, { signal: abortController.signal }),
        abortController.signal,
      );
      const result = materializeTraceSqlResult({
        originalSql: validation.sql,
        resultTable,
        limits: this.limits,
        elapsedMs: now() - startedAt,
      });
      if (this.isCurrentOperation(operationGeneration)) {
        this.publish({ ...this.snapshot, status: 'ready', result, error: null });
      }
      return { ok: true, result };
    } catch (error) {
      const safeError = toTraceSqlError(error, abortController.signal);
      if (this.isCurrentOperation(operationGeneration)) {
        this.publish({ ...this.snapshot, status: 'error', result: null, error: safeError });
      }
      return { ok: false, error: safeError };
    } finally {
      clearTimeout(timeoutId);
      removeCallerAbort();
      if (this.isCurrentOperation(operationGeneration)) {
        this.activeAbortController = null;
      }
    }
  }

  /** Cancels the current table replacement or query without disposing current subscribers. */
  cancel(): void {
    this.activeAbortController?.abort('caller');
  }

  /** Releases the active operation, executor resources, and every subscriber exactly once. */
  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.traceDataset = null;
    this.operationGeneration += 1;
    this.activeAbortController?.abort('dispose');
    this.activeAbortController = null;
    this.listeners.clear();
    await this.executor.dispose();
  }

  /** Starts one exclusive controller operation and aborts any superseded work. */
  private beginOperation(reason: TraceSqlAbortReason): number {
    this.activeAbortController?.abort(reason);
    this.activeAbortController = new AbortController();
    this.operationGeneration += 1;
    return this.operationGeneration;
  }

  /** Returns whether an async completion still owns the active controller generation. */
  private isCurrentOperation(operationGeneration: number): boolean {
    return !this.disposed && operationGeneration === this.operationGeneration;
  }

  /** Publishes one stack-free loading error when the failed operation is still current. */
  private publishOperationError(
    operationGeneration: number,
    error: unknown,
    signal: AbortSignal,
  ): void {
    if (!this.isCurrentOperation(operationGeneration)) {
      return;
    }
    this.activeAbortController = null;
    this.publish({
      status: 'error',
      tables: [],
      result: null,
      error: toTraceSqlError(error, signal),
    });
  }

  /** Publishes a replacement immutable snapshot and notifies current subscribers. */
  private publish(
    next: Omit<TraceSqlControllerSnapshot, 'generation'> &
      Partial<Pick<TraceSqlControllerSnapshot, 'generation'>>,
  ): void {
    this.snapshot = { ...next, generation: this.snapshot.generation + 1 };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

type TraceSqlAbortReason = 'replacement' | 'caller' | 'timeout' | 'dispose';

const EMPTY_TRACE_SQL_SNAPSHOT: TraceSqlControllerSnapshot = {
  generation: 0,
  status: 'empty',
  tables: [],
  result: null,
  error: null,
};

const DISALLOWED_SQL_TOKENS = new Set([
  'ALTER',
  'ATTACH',
  'CALL',
  'CHECKPOINT',
  'COPY',
  'CREATE',
  'DELETE',
  'DETACH',
  'DROP',
  'EXPORT',
  'IMPORT',
  'INSERT',
  'INSTALL',
  'LOAD',
  'MERGE',
  'PRAGMA',
  'SECRET',
  'SET',
  'TRUNCATE',
  'UPDATE',
  'VACUUM',
  'CSV_SCAN',
  'DELTA_SCAN',
  'GLOB',
  'ICEBERG_SCAN',
  'JSON_SCAN',
  'MYSQL_SCAN',
  'PARQUET_SCAN',
  'POSTGRES_SCAN',
  'READ_BLOB',
  'READ_CSV',
  'READ_CSV_AUTO',
  'READ_JSON',
  'READ_JSON_AUTO',
  'READ_NDJSON',
  'READ_PARQUET',
  'SQLITE_SCAN',
]);

/** Resolves finite positive limits while retaining defaults for malformed overrides. */
function resolveTraceSqlLimits(overrides: Partial<TraceSqlLimits> | undefined): TraceSqlLimits {
  return Object.fromEntries(
    Object.entries(DEFAULT_TRACE_SQL_LIMITS).map(([key, fallback]) => {
      const value = overrides?.[key as keyof TraceSqlLimits];
      return [
        key,
        typeof value === 'number' && Number.isFinite(value) && value > 0
          ? Math.floor(value)
          : fallback,
      ];
    }),
  ) as TraceSqlLimits;
}

/** Returns one public table schema without retaining its Arrow table. */
function toPublicTableSchema(table: TraceSqlArrowTable): TraceSqlTableSchema {
  return {
    name: table.name,
    description: table.description,
    rowCount: table.rowCount,
    columns: table.columns,
  };
}

/** Validates one query and returns normalized SQL or a safe failure. */
function validateTraceSqlQuery(
  sql: string,
  maxQueryBytes: number,
):
  | { readonly ok: true; readonly sql: string }
  | Extract<TraceSqlExecutionOutcome, { readonly ok: false }> {
  const normalized = removeOneTrailingSemicolon(sql.trim());
  if (normalized.length === 0) {
    return failure('query_empty', 'Enter a SELECT query.');
  }
  if (utf8Size(normalized) > maxQueryBytes) {
    return failure('query_too_large', `Query exceeds the ${maxQueryBytes}-byte limit.`);
  }
  const tokens = tokenizeSql(normalized);
  if (
    tokens.hasStatementSeparator ||
    (tokens.words[0] !== 'SELECT' && tokens.words[0] !== 'WITH')
  ) {
    return failure('query_not_read_only', 'Only one SELECT or WITH … SELECT statement is allowed.');
  }
  const disallowed = tokens.words.find((token) => DISALLOWED_SQL_TOKENS.has(token));
  if (disallowed) {
    return failure('query_not_read_only', `${disallowed} is not allowed in local traces.gl SQL.`);
  }
  return { ok: true, sql: normalized };
}

/** Wraps a validated relation query so the engine cannot return more than one sentinel row. */
function wrapBoundedSelect(sql: string, maxRows: number): string {
  return `SELECT * FROM (${sql}) AS tracevis_query LIMIT ${maxRows + 1}`;
}

/** Projects an Arrow query result into bounded JSON-only rows. */
function materializeTraceSqlResult(params: {
  readonly originalSql: string;
  readonly resultTable: Readonly<import('apache-arrow').Table>;
  readonly limits: TraceSqlLimits;
  readonly elapsedMs: number;
}): TraceSqlQueryResult {
  const { resultTable, limits } = params;
  if (resultTable.numCols > limits.maxColumns) {
    throw createInternalError(
      'result_too_wide',
      `Query returned ${resultTable.numCols} columns; the limit is ${limits.maxColumns}.`,
    );
  }
  const rows: TraceSqlValue[][] = [];
  const reasons = new Set<TraceSqlTruncationReason>();
  const columns = resultTable.schema.fields.map((field) => {
    const name = normalizeTraceSqlValue(field.name, limits.maxStringLength);
    const type = normalizeTraceSqlValue(field.type.toString(), limits.maxStringLength);
    if (name.truncated || type.truncated) {
      reasons.add('string_limit');
    }
    return { name: String(name.value), type: String(type.value) };
  });
  let outputBytes = utf8Size(JSON.stringify(columns));
  const candidateRowCount = Math.min(resultTable.numRows, limits.maxRows);
  if (resultTable.numRows > limits.maxRows) {
    reasons.add('row_limit');
  }
  for (let rowIndex = 0; rowIndex < candidateRowCount; rowIndex += 1) {
    const row: TraceSqlValue[] = [];
    for (let columnIndex = 0; columnIndex < resultTable.numCols; columnIndex += 1) {
      const normalized = normalizeTraceSqlValue(
        resultTable.getChildAt(columnIndex)?.get(rowIndex),
        limits.maxStringLength,
      );
      row.push(normalized.value);
      if (normalized.truncated) {
        reasons.add('string_limit');
      }
    }
    const rowBytes = utf8Size(JSON.stringify(row));
    if (outputBytes + rowBytes > limits.maxOutputBytes) {
      reasons.add('output_limit');
      break;
    }
    rows.push(row);
    outputBytes += rowBytes;
  }
  let result = createTraceSqlQueryResult(
    params.originalSql,
    columns,
    rows,
    reasons,
    params.elapsedMs,
  );
  while (utf8Size(JSON.stringify(result)) > limits.maxOutputBytes && rows.length > 0) {
    rows.pop();
    reasons.add('output_limit');
    result = createTraceSqlQueryResult(
      params.originalSql,
      columns,
      rows,
      reasons,
      params.elapsedMs,
    );
  }
  if (utf8Size(JSON.stringify(result)) > limits.maxOutputBytes) {
    throw createInternalError(
      'result_too_large',
      `Query metadata exceeds the ${limits.maxOutputBytes}-byte result limit.`,
    );
  }
  return result;
}

/** Creates one immutable result envelope from already bounded columns and rows. */
function createTraceSqlQueryResult(
  sql: string,
  columns: TraceSqlQueryResult['columns'],
  rows: TraceSqlValue[][],
  reasons: ReadonlySet<TraceSqlTruncationReason>,
  elapsedMs: number,
): TraceSqlQueryResult {
  return {
    sql,
    columns,
    rows,
    rowCount: rows.length,
    truncated: reasons.size > 0,
    truncationReasons: [...reasons],
    elapsedMs: Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0,
  };
}

/** Converts one Arrow scalar into a bounded JSON-only value. */
function normalizeTraceSqlValue(
  value: unknown,
  maxStringLength: number,
): { readonly value: TraceSqlValue; readonly truncated: boolean } {
  if (value == null) {
    return { value: null, truncated: false };
  }
  if (typeof value === 'boolean') {
    return { value, truncated: false };
  }
  if (typeof value === 'number') {
    return { value: Number.isFinite(value) ? value : null, truncated: false };
  }
  const text = typeof value === 'bigint' ? value.toString() : String(value);
  return text.length > maxStringLength
    ? { value: `${text.slice(0, Math.max(0, maxStringLength - 1))}…`, truncated: true }
    : { value: text, truncated: false };
}

/** Tokenizes bare SQL words while ignoring quoted text and comments. */
function tokenizeSql(sql: string): {
  readonly words: string[];
  readonly hasStatementSeparator: boolean;
} {
  const words: string[] = [];
  let hasStatementSeparator = false;
  let index = 0;
  while (index < sql.length) {
    const character = sql[index]!;
    const next = sql[index + 1];
    if (character === "'" || character === '"') {
      index = skipQuotedSql(sql, index, character);
      continue;
    }
    if (character === '-' && next === '-') {
      index = skipLineComment(sql, index + 2);
      continue;
    }
    if (character === '/' && next === '*') {
      index = skipBlockComment(sql, index + 2);
      continue;
    }
    if (character === ';') {
      hasStatementSeparator = true;
      index += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(character)) {
      const start = index;
      index += 1;
      while (index < sql.length && /[A-Za-z0-9_$]/.test(sql[index]!)) {
        index += 1;
      }
      words.push(sql.slice(start, index).toUpperCase());
      continue;
    }
    index += 1;
  }
  return { words, hasStatementSeparator };
}

/** Skips one SQL string or quoted identifier including doubled quote escapes. */
function skipQuotedSql(sql: string, start: number, quote: string): number {
  let index = start + 1;
  while (index < sql.length) {
    if (sql[index] === quote) {
      if (sql[index + 1] === quote) {
        index += 2;
        continue;
      }
      return index + 1;
    }
    index += 1;
  }
  return index;
}

/** Skips one line comment. */
function skipLineComment(sql: string, start: number): number {
  const newline = sql.indexOf('\n', start);
  return newline < 0 ? sql.length : newline + 1;
}

/** Skips one block comment. */
function skipBlockComment(sql: string, start: number): number {
  const end = sql.indexOf('*/', start);
  return end < 0 ? sql.length : end + 2;
}

/** Removes one final semicolon while retaining any separators inside the statement for rejection. */
function removeOneTrailingSemicolon(sql: string): string {
  return sql.endsWith(';') ? sql.slice(0, -1).trimEnd() : sql;
}

/** Forwards one optional caller signal into the operation controller. */
function forwardAbort(
  signal: AbortSignal | undefined,
  controller: AbortController,
  reason: TraceSqlAbortReason,
): () => void {
  if (!signal) {
    return () => undefined;
  }
  const onAbort = () => controller.abort(reason);
  if (signal.aborted) {
    onAbort();
    return () => undefined;
  }
  signal.addEventListener('abort', onAbort, { once: true });
  return () => signal.removeEventListener('abort', onAbort);
}

/** Starts and races one executor operation unless cancellation has already won. */
function raceWithAbort<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    const promise = start();
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Throws one signal-derived cancellation error. */
function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw createAbortError(signal);
  }
}

/** Builds one internal stack-bearing error; only its safe code/message cross the public boundary. */
function createInternalError(
  code: TraceSqlErrorCode,
  message: string,
): Error & { code: TraceSqlErrorCode } {
  return Object.assign(new Error(message), { code });
}

/** Builds one internal cancellation error from an AbortSignal reason. */
function createAbortError(signal: AbortSignal): Error & { code: TraceSqlErrorCode } {
  const code = signal.reason === 'timeout' ? 'query_timeout' : 'query_cancelled';
  const message =
    code === 'query_timeout' ? 'Local SQL query timed out.' : 'Local SQL query was cancelled.';
  return createInternalError(code, message);
}

/** Converts an unknown engine failure into one safe capped error. */
function toTraceSqlError(error: unknown, signal: AbortSignal): TraceSqlError {
  if (signal.aborted) {
    const abortError = createAbortError(signal);
    return { code: abortError.code, message: abortError.message };
  }
  const errorCode = readErrorCode(error);
  const code: TraceSqlErrorCode = isTraceSqlErrorCode(errorCode) ? errorCode : 'engine_error';
  const rawMessage = error instanceof Error ? error.message : 'Local SQL execution failed.';
  return { code, message: sanitizeErrorMessage(rawMessage) };
}

/** Reads one optional custom error code without traversing causes. */
function readErrorCode(error: unknown): string | null {
  return typeof error === 'object' &&
    error != null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : null;
}

/** Returns whether an unknown string belongs to the public error-code domain. */
function isTraceSqlErrorCode(code: string | null): code is TraceSqlErrorCode {
  return (
    code === 'viewer_not_ready' ||
    code === 'query_empty' ||
    code === 'query_too_large' ||
    code === 'query_not_read_only' ||
    code === 'query_timeout' ||
    code === 'query_cancelled' ||
    code === 'result_too_wide' ||
    code === 'result_too_large' ||
    code === 'engine_error' ||
    code === 'controller_disposed'
  );
}

/** Caps and flattens an engine error without retaining stacks or nested causes. */
function sanitizeErrorMessage(message: string): string {
  const flattened = message.replace(/\s+/g, ' ').trim() || 'Local SQL execution failed.';
  return flattened.length <= 512 ? flattened : `${flattened.slice(0, 511)}…`;
}

/** Builds an explicit safe failure outcome. */
function failure(
  code: TraceSqlErrorCode,
  message: string,
): Extract<TraceSqlExecutionOutcome, { ok: false }> {
  return { ok: false, error: { code, message: sanitizeErrorMessage(message) } };
}

/** Returns exact UTF-8 byte length. */
function utf8Size(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** Returns one finite monotonic timestamp when available. */
function now(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

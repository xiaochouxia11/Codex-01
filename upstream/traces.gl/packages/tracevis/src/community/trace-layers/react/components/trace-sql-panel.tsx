import {
  ChevronDownIcon,
  ChevronRightIcon,
  DatabaseIcon,
  PlayIcon,
  SquareIcon,
} from 'lucide-react';
import { useCallback, useState, useSyncExternalStore } from 'react';

import { isSpanRef } from '../../trace';

import type { SpanRef, TraceSqlController, TraceSqlQueryResult, TraceSqlValue } from '../../trace';

/** Props for the reusable bounded local SQL analysis panel. */
export type TraceSqlPanelProps = {
  /** Controller owning current tables, query lifecycle, and bounded results. */
  readonly controller: TraceSqlController;
  /** Initial SQL text used when the panel first mounts. */
  readonly defaultQuery?: string;
  /** Whether the section starts expanded. */
  readonly defaultOpen?: boolean;
  /** Selects a span when a result row with a numeric span_ref is double-clicked. */
  readonly onSelectSpanRef?: (spanRef: SpanRef) => void;
  /** Optional class name appended to the section root. */
  readonly className?: string;
};

/** Renders a themeable SELECT-only editor, schema summary, and bounded result table. */
export function TraceSqlPanel({
  controller,
  defaultQuery = DEFAULT_TRACE_SQL_QUERY,
  defaultOpen = false,
  onSelectSpanRef,
  className,
}: TraceSqlPanelProps) {
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller],
  );
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [open, setOpen] = useState(defaultOpen);
  const [query, setQuery] = useState(defaultQuery);
  const isBusy = snapshot.status === 'loading' || snapshot.status === 'querying';
  const canRun = !isBusy && snapshot.tables.length > 0;

  return (
    <section
      aria-label="Local SQL analysis"
      className={`overflow-hidden rounded-md border border-border bg-card text-card-foreground shadow-sm ${className ?? ''}`}
      data-testid="trace-sql-panel"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-10 w-full items-center gap-2 bg-muted/30 px-3 text-left text-xs text-foreground transition-colors hover:bg-muted"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? (
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        <DatabaseIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="font-semibold">Local SQL</span>
        <span className="ml-auto tabular-nums text-muted-foreground">
          {getStatusLabel(snapshot.status, snapshot.tables.length, snapshot.result?.rowCount)}
        </span>
      </button>

      {open ? (
        <div className="border-t border-border">
          <div className="space-y-2.5 p-3">
            <label
              className="flex items-center justify-between gap-2 text-xs font-medium"
              htmlFor="tracevis-local-sql-query"
            >
              <span>Query</span>
              <span className="font-normal text-muted-foreground">SELECT only</span>
            </label>
            <textarea
              id="tracevis-local-sql-query"
              aria-label="Local SQL query"
              className="min-h-32 w-full resize-y rounded-md border border-input bg-background/70 px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground shadow-inner outline-none focus-visible:ring-2 focus-visible:ring-ring"
              disabled={snapshot.status === 'loading'}
              spellCheck={false}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && canRun) {
                  event.preventDefault();
                  void controller.execute(query);
                }
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              {snapshot.status === 'querying' ? (
                <button
                  type="button"
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs hover:bg-muted"
                  onClick={() => controller.cancel()}
                >
                  <SquareIcon aria-hidden="true" className="size-3" />
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={!canRun}
                  onClick={() => void controller.execute(query)}
                >
                  <PlayIcon aria-hidden="true" className="size-3" />
                  Run query
                </button>
              )}
              <span className="text-xs text-muted-foreground">⌘/Ctrl + Enter</span>
              {snapshot.result ? (
                <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                  {snapshot.result.rowCount} rows · {formatElapsed(snapshot.result.elapsedMs)}
                </span>
              ) : null}
            </div>
          </div>

          <TraceSqlSchemaSummary tables={snapshot.tables} />
          {snapshot.error ? (
            <p className="border-t border-border bg-destructive/10 px-2 py-2 text-xs text-destructive">
              {snapshot.error.message}
            </p>
          ) : null}
          {snapshot.status === 'empty' ? (
            <p className="border-t border-border px-2 py-3 text-xs text-muted-foreground">
              Load a trace to register the local spans and dependencies tables.
            </p>
          ) : null}
          {snapshot.status === 'loading' ? (
            <p
              className="border-t border-border px-2 py-3 text-xs text-muted-foreground"
              role="status"
            >
              Preparing curated Arrow tables…
            </p>
          ) : null}
          {snapshot.result ? (
            <TraceSqlResultTable result={snapshot.result} onSelectSpanRef={onSelectSpanRef} />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Renders compact current-table metadata without retaining Arrow tables. */
function TraceSqlSchemaSummary({
  tables,
}: {
  readonly tables: ReturnType<TraceSqlController['getSnapshot']>['tables'];
}) {
  if (tables.length === 0) {
    return null;
  }
  return (
    <div className="space-y-1.5 border-t border-border px-3 py-2.5 text-xs">
      <p className="font-medium text-muted-foreground">Available tables</p>
      <div className="flex flex-wrap gap-1.5">
        {tables.map((table) => (
          <span
            key={table.name}
            className="rounded-md border border-border bg-muted/50 px-2 py-1 font-mono text-foreground"
            title={table.columns.map((column) => `${column.name} ${column.type}`).join('\n')}
          >
            {table.name} <span className="text-muted-foreground">{table.rowCount}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Renders one already-bounded result and optional span navigation affordance. */
function TraceSqlResultTable({
  result,
  onSelectSpanRef,
}: {
  readonly result: TraceSqlQueryResult;
  readonly onSelectSpanRef?: (spanRef: SpanRef) => void;
}) {
  const spanRefColumnIndex = result.columns.findIndex((column) => column.name === 'span_ref');
  return (
    <div className="border-t border-border">
      {result.truncated ? (
        <p className="border-b border-border bg-muted/30 px-2 py-1.5 text-xs text-muted-foreground">
          Bounded result: {result.truncationReasons.join(', ').replaceAll('_', ' ')}.
        </p>
      ) : null}
      <div className="max-h-64 overflow-auto bg-background/30">
        <table className="w-max min-w-full border-collapse text-left font-mono text-xs">
          <thead className="sticky top-0 bg-muted/95 text-muted-foreground">
            <tr>
              {result.columns.map((column, columnIndex) => (
                <th
                  key={`${column.name}-${columnIndex}`}
                  className="border-b border-r border-border px-2 py-1.5 font-medium last:border-r-0"
                  title={column.type}
                >
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, rowIndex) => {
              const spanRef = readResultSpanRef(row[spanRefColumnIndex]);
              return (
                <tr
                  key={rowIndex}
                  className={`odd:bg-card even:bg-muted/20 ${
                    spanRef != null && onSelectSpanRef
                      ? 'cursor-pointer transition-colors hover:bg-muted/60'
                      : ''
                  }`}
                  title={
                    spanRef != null && onSelectSpanRef
                      ? 'Double-click to select this span'
                      : undefined
                  }
                  onDoubleClick={() => spanRef != null && onSelectSpanRef?.(spanRef)}
                >
                  {row.map((value, columnIndex) => (
                    <td
                      key={columnIndex}
                      className="max-w-64 truncate whitespace-nowrap border-b border-r border-border px-2 py-2 last:border-r-0"
                      title={formatValue(value)}
                    >
                      {formatValue(value)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Returns one stable compact lifecycle label. */
function getStatusLabel(status: string, tableCount: number, rowCount: number | undefined): string {
  if (status === 'loading') {
    return 'preparing';
  }
  if (status === 'querying') {
    return 'running';
  }
  if (status === 'empty') {
    return 'no trace';
  }
  if (rowCount != null) {
    return `${rowCount} rows`;
  }
  return `${tableCount} tables`;
}

/** Formats one result scalar for a compact table cell. */
function formatValue(value: TraceSqlValue): string {
  return value == null ? 'NULL' : String(value);
}

/** Reads one valid nonzero span ref from a result cell. */
function readResultSpanRef(value: TraceSqlValue | undefined): SpanRef | null {
  if (typeof value === 'number') {
    return isSpanRef(value) ? value : null;
  }
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return isSpanRef(parsed) ? parsed : null;
}

/** Formats a finite duration in milliseconds. */
function formatElapsed(elapsedMs: number): string {
  return elapsedMs < 1 ? '<1 ms' : `${Math.round(elapsedMs)} ms`;
}

const DEFAULT_TRACE_SQL_QUERY = `SELECT
  process_name,
  name,
  COUNT(*) AS span_count,
  ROUND(SUM(duration_ms), 2) AS total_duration_ms
FROM spans
GROUP BY process_name, name
ORDER BY total_duration_ms DESC
LIMIT 25`;

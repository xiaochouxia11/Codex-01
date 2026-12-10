import { useState } from 'react';
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, CheckIcon, CopyIcon } from 'lucide-react';

import { PrettyTable } from '../../components/pretty-table';

import type { TraceSpanDataRow } from './trace-span-card-types';
import type { Dispatch, MouseEvent, ReactNode, SetStateAction } from 'react';

/**
 * Props for the generic Span Data tab content.
 */
export type TraceSpanSpanDataTabProps = {
  /** Ordered, deduplicated span fields with source-payload provenance. */
  rows: TraceSpanDataRow[];
};

/**
 * Props for rendering a stable external span id with a copy affordance.
 */
export type TraceSpanExternalSpanIdValueProps = {
  /** Stable external span id copied into URL `spanIds`. */
  value: string;
};

/**
 * Render the generic key/value span-data table.
 */
export function TraceSpanSpanDataTab(props: TraceSpanSpanDataTabProps) {
  const [sortState, setSortState] = useState<TraceSpanDataSortState | null>(null);
  const sortedRows = sortState ? sortTraceSpanDataRows(props.rows, sortState) : props.rows;
  const rows = sortedRows.map((row) => [
    row.key,
    renderTraceSpanDataSourceIndicator(row.isPresentInSourcePayload),
    renderTraceSpanDataValue(row.key, row.value),
  ]);

  return (
    <div
      data-tracevis-component="trace-span-data-table"
      data-testid="trace-span-data-table"
      className="h-full overflow-auto [&>small]:block [&>small]:w-full [&_table]:w-full"
    >
      <PrettyTable
        headers={[
          renderTraceSpanDataSortHeader({
            column: 'key',
            label: 'Key',
            sortLabel: 'key',
            sortState,
            setSortState,
          }),
          renderTraceSpanDataSortHeader({
            column: 'source',
            label: 'Src',
            sortLabel: 'source presence',
            title: 'Whether this field was present in the retained span payload',
            sortState,
            setSortState,
          }),
          renderTraceSpanDataSortHeader({
            column: 'value',
            label: 'Value',
            sortLabel: 'value',
            sortState,
            setSortState,
          }),
        ]}
        rows={rows}
        stickyHeader
        columnClassNames={['', 'w-8 text-center', '']}
      />
    </div>
  );
}

/**
 * Render an external span id with a copy button revealed on hover or keyboard focus.
 */
export function TraceSpanExternalSpanIdValue(props: TraceSpanExternalSpanIdValueProps) {
  const handleCopyClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    void navigator.clipboard?.writeText(props.value);
  };

  return (
    <span className="group inline-flex max-w-full items-center gap-1 align-middle">
      <span className="min-w-0 truncate font-mono" title={props.value}>
        {props.value}
      </span>
      <button
        type="button"
        aria-label="Copy external_span_id"
        title="Copy external_span_id"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring group-hover:opacity-100"
        onClick={handleCopyClick}
      >
        <CopyIcon aria-hidden="true" className="h-3 w-3" />
      </button>
    </span>
  );
}

/** Column currently used to sort the selected span's field table. */
type TraceSpanDataSortColumn = 'key' | 'source' | 'value';

/** Active sort direction and column for the selected span's field table. */
type TraceSpanDataSortState = {
  /** Field-table column used to compare the visible rows. */
  column: TraceSpanDataSortColumn;
  /** Whether compared rows should be arranged in ascending or descending order. */
  direction: 'ascending' | 'descending';
};

/** Parameters for rendering one sticky, interactive Span Data column header. */
type RenderTraceSpanDataSortHeaderParams = {
  /** Column selected when the header button is activated. */
  column: TraceSpanDataSortColumn;
  /** Compact label displayed inside the table header. */
  label: string;
  /** Descriptive field name used in the header button's accessible label. */
  sortLabel: string;
  /** Optional additional explanation shown when the header is hovered. */
  title?: string;
  /** Currently active field-table sorting state, when one has been chosen. */
  sortState: TraceSpanDataSortState | null;
  /** React state setter used to choose or reverse a field-table sort. */
  setSortState: Dispatch<SetStateAction<TraceSpanDataSortState | null>>;
};

/**
 * Render one sortable, keyboard-accessible header for the Span Data table.
 */
function renderTraceSpanDataSortHeader(params: RenderTraceSpanDataSortHeaderParams): ReactNode {
  const isActive = params.sortState?.column === params.column;
  const SortIcon = isActive
    ? params.sortState?.direction === 'ascending'
      ? ArrowUpIcon
      : ArrowDownIcon
    : ArrowUpDownIcon;

  return (
    <button
      type="button"
      aria-label={`Sort by ${params.sortLabel}`}
      aria-pressed={isActive}
      title={params.title}
      className="inline-flex appearance-none items-center gap-0.5 border-0 bg-transparent p-0 text-[10px] font-medium leading-4 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onClick={() =>
        params.setSortState((currentSortState) => ({
          column: params.column,
          direction:
            currentSortState?.column === params.column && currentSortState.direction === 'ascending'
              ? 'descending'
              : 'ascending',
        }))
      }
    >
      {params.label}
      <SortIcon aria-hidden="true" className="h-2.5 w-2.5" />
    </button>
  );
}

/**
 * Show whether a visible span field was present in the retained source/compatibility payload.
 */
function renderTraceSpanDataSourceIndicator(isPresentInSourcePayload: boolean): ReactNode {
  const label = isPresentInSourcePayload
    ? 'Present in retained span payload'
    : 'Derived span metadata';

  return (
    <span
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center ${
        isPresentInSourcePayload ? 'text-foreground' : 'text-muted-foreground'
      }`}
    >
      {isPresentInSourcePayload ? <CheckIcon aria-hidden="true" className="h-3 w-3" /> : '—'}
    </span>
  );
}

/**
 * Sort one selected span's small field list without mutating its semantic default order.
 */
function sortTraceSpanDataRows(
  rows: readonly TraceSpanDataRow[],
  sortState: TraceSpanDataSortState,
): TraceSpanDataRow[] {
  return [...rows].sort((left, right) => {
    const comparison =
      sortState.column === 'source'
        ? Number(right.isPresentInSourcePayload) - Number(left.isPresentInSourcePayload)
        : left[sortState.column].localeCompare(right[sortState.column], undefined, {
            numeric: true,
            sensitivity: 'base',
          });
    const direction = sortState.direction === 'ascending' ? 1 : -1;

    return direction * comparison || left.key.localeCompare(right.key);
  });
}

/**
 * Render special Span Data values that need span-inspector affordances.
 */
function renderTraceSpanDataValue(key: string, value: ReactNode): ReactNode {
  if (isExternalSpanIdDataRowKey(key) && typeof value === 'string' && value !== 'null') {
    return <TraceSpanExternalSpanIdValue value={value} />;
  }

  return typeof value === 'string' || typeof value === 'number' ? (
    <span className="block max-w-full truncate" title={String(value)}>
      {value}
    </span>
  ) : (
    value
  );
}

/**
 * Returns whether one Span Data row carries the stable external span id column.
 */
function isExternalSpanIdDataRowKey(key: string): boolean {
  return key === 'external_span_id';
}

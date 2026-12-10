/** Maximum number of simultaneously mounted small-multiple trace viewers. */
export const MAX_TRACE_SMALL_MULTIPLES = 8;

/** Stable layout description for one trace cell in a small-multiples grid. */
export type TraceSmallMultipleLayoutCell = {
  /** Stable trace identity supplied by the host. */
  readonly traceId: string;
  /** Zero-based input order retained by the layout. */
  readonly index: number;
  /** Zero-based grid row. */
  readonly row: number;
  /** Zero-based grid column. */
  readonly column: number;
};

/** Immutable responsive grid layout for a bounded set of traces. */
export type TraceSmallMultiplesLayout = {
  /** Stable layout schema version. */
  readonly version: 1;
  /** Number of occupied grid columns. */
  readonly columns: number;
  /** Number of occupied grid rows. */
  readonly rows: number;
  /** Input-ordered cell placements. */
  readonly cells: readonly TraceSmallMultipleLayoutCell[];
};

/** Inputs used to prepare one responsive small-multiples grid. */
export type BuildTraceSmallMultiplesLayoutOptions = {
  /** Unique stable trace identities in display order. */
  readonly traceIds: readonly string[];
  /** Finite non-negative container width available to the grid. */
  readonly availableWidthPx: number;
  /** Preferred minimum width of one trace cell. */
  readonly minCellWidthPx?: number;
  /** Hard upper bound on grid columns. */
  readonly maxColumns?: number;
};

/** Prepares a deterministic bounded grid without reading trace graphs or renderer state. */
export function buildTraceSmallMultiplesLayout({
  traceIds,
  availableWidthPx,
  minCellWidthPx = 360,
  maxColumns = 3,
}: BuildTraceSmallMultiplesLayoutOptions): TraceSmallMultiplesLayout {
  validateTraceIds(traceIds);
  const width = validateFiniteNonNegativeNumber(availableWidthPx, 'availableWidthPx');
  const minimumCellWidth = validateFinitePositiveNumber(minCellWidthPx, 'minCellWidthPx');
  const columnLimit = validatePositiveInteger(maxColumns, 'maxColumns');
  if (traceIds.length === 0) {
    return { version: 1, columns: 0, rows: 0, cells: [] };
  }

  const availableColumns = Math.max(1, Math.floor(width / minimumCellWidth));
  const columns = Math.min(traceIds.length, columnLimit, availableColumns);
  const rows = Math.ceil(traceIds.length / columns);
  return {
    version: 1,
    columns,
    rows,
    cells: traceIds.map((traceId, index) => ({
      traceId,
      index,
      row: Math.floor(index / columns),
      column: index % columns,
    })),
  };
}

/** Validates a bounded ordered set of stable trace identities. */
function validateTraceIds(traceIds: readonly string[]): void {
  if (traceIds.length > MAX_TRACE_SMALL_MULTIPLES) {
    throw new Error(
      `Trace small multiples support at most ${MAX_TRACE_SMALL_MULTIPLES} traces, received ${traceIds.length}.`,
    );
  }
  const seen = new Set<string>();
  for (const traceId of traceIds) {
    if (typeof traceId !== 'string' || traceId.trim().length === 0) {
      throw new Error('Trace small-multiple ids must be non-empty strings.');
    }
    if (traceId !== traceId.trim()) {
      throw new Error('Trace small-multiple ids cannot have leading or trailing whitespace.');
    }
    if (seen.has(traceId)) {
      throw new Error(`Duplicate trace small-multiple id: ${traceId}.`);
    }
    seen.add(traceId);
  }
}

/** Returns a finite non-negative layout input or rejects it. */
function validateFiniteNonNegativeNumber(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a finite non-negative number.`);
  }
  return value;
}

/** Returns a finite positive layout input or rejects it. */
function validateFinitePositiveNumber(value: number, field: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${field} must be a finite positive number.`);
  }
  return value;
}

/** Returns a positive integer layout input or rejects it. */
function validatePositiveInteger(value: number, field: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${field} must be a positive integer.`);
  }
  return value;
}

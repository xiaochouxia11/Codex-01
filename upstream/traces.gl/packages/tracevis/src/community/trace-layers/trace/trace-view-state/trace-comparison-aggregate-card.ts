import type {
  TraceComparisonAggregateChange,
  TraceComparisonAggregateMetricDeltas,
  TraceComparisonAggregateMetricRatios,
  TraceComparisonAggregateMetrics,
} from './trace-comparison-analysis';

/** Stable schema version for public aggregate comparison-card results. */
export const TRACE_COMPARISON_AGGREGATE_CARD_VERSION = 1;
/** Default number of caller-supplied aggregate rows retained in one card. */
export const DEFAULT_TRACE_COMPARISON_AGGREGATE_CARD_ROW_LIMIT = 20;
/** Hard maximum number of caller-supplied aggregate rows retained in one card. */
export const MAX_TRACE_COMPARISON_AGGREGATE_CARD_ROW_LIMIT = 256;

/** Preparation status for one bounded scalar aggregate comparison card. */
export type TraceComparisonAggregateCardStatus = 'ready' | 'partial' | 'unavailable';

/** Duration-oriented direction for one aggregate comparison row. */
export type TraceComparisonAggregateCardDirection = 'regression' | 'improvement' | 'neutral';

/** Safe host-owned display identity for one role in an aggregate comparison card. */
export type TraceComparisonAggregateCardSource = {
  /** Stable bounded host-owned source id; never a graph-local ref. */
  readonly id: string;
  /** Bounded human-readable source label. */
  readonly label: string;
};

/** Caller-supplied scalar row accepted by the aggregate comparison-card builder. */
export type TraceComparisonAggregateCardRowInput = {
  /** Stable bounded host-owned row id. */
  readonly id: string;
  /** Human-readable row label; defaults to the id when omitted. */
  readonly label?: string;
  /** Optional bounded host-owned semantic group such as an operation family. */
  readonly group?: string | null;
  /** Already-prepared primary metrics; the builder never reads a graph. */
  readonly primary: TraceComparisonAggregateMetrics;
  /** Already-prepared comparison metrics; the builder never reads a graph. */
  readonly comparison: TraceComparisonAggregateMetrics;
};

/** One validated scalar row retained in an aggregate comparison card. */
export type TraceComparisonAggregateCardRow = {
  /** Stable bounded host-owned row id. */
  readonly id: string;
  /** Bounded human-readable row label. */
  readonly label: string;
  /** Optional bounded host-owned semantic group. */
  readonly group: string | null;
  /** Validated primary metrics. */
  readonly primary: TraceComparisonAggregateMetrics;
  /** Validated comparison metrics. */
  readonly comparison: TraceComparisonAggregateMetrics;
  /** Signed comparison-minus-primary metric deltas. */
  readonly delta: TraceComparisonAggregateMetricDeltas;
  /** Comparison-to-primary metric ratios. */
  readonly ratio: TraceComparisonAggregateMetricRatios;
  /** Whether the aggregate row was added, removed, changed, or unchanged. */
  readonly change: TraceComparisonAggregateChange;
  /** Duration-oriented regression, improvement, or neutral direction. */
  readonly direction: TraceComparisonAggregateCardDirection;
};

/** Immutable renderer- and source-neutral aggregate comparison-card model. */
export type TraceComparisonAggregateCard = {
  /** Stable structured-result schema version. */
  readonly version: typeof TRACE_COMPARISON_AGGREGATE_CARD_VERSION;
  /** Honest availability and completeness state. */
  readonly status: TraceComparisonAggregateCardStatus;
  /** Bounded human-readable card label. */
  readonly label: string;
  /** Safe primary display identity, or null when unavailable. */
  readonly primary: TraceComparisonAggregateCardSource | null;
  /** Safe comparison display identity, or null when unavailable. */
  readonly comparison: TraceComparisonAggregateCardSource | null;
  /** Validated total primary metrics supplied by the host. */
  readonly primaryTotals: TraceComparisonAggregateMetrics;
  /** Validated total comparison metrics supplied by the host. */
  readonly comparisonTotals: TraceComparisonAggregateMetrics;
  /** Signed comparison-minus-primary total deltas. */
  readonly totalDelta: TraceComparisonAggregateMetricDeltas;
  /** Comparison-to-primary total ratios. */
  readonly totalRatio: TraceComparisonAggregateMetricRatios;
  /** Bounded validated rows retained in caller-supplied order. */
  readonly rows: readonly TraceComparisonAggregateCardRow[];
  /** Number of caller-supplied rows inspected under the configured bound. */
  readonly inspectedRowCount: number;
  /** Honest caller-supplied row total before this card's bound. */
  readonly totalRowCount: number;
  /** Number of caller-supplied rows omitted by this card's bound. */
  readonly omittedRowCount: number;
  /** Number of inspected rows rejected as unsafe or malformed. */
  readonly invalidRowCount: number;
  /** Normalized maximum number of rows inspected and retained. */
  readonly rowLimit: number;
  /** Whether host coverage, card bounds, and every inspected row are complete. */
  readonly complete: boolean;
};

/** Inputs for one bounded aggregate comparison-card projection. */
export type BuildTraceComparisonAggregateCardOptions = {
  /** Safe primary display identity, or null when unavailable. */
  readonly primary?: TraceComparisonAggregateCardSource | null;
  /** Safe comparison display identity, or null when unavailable. */
  readonly comparison?: TraceComparisonAggregateCardSource | null;
  /** Already-prepared scalar aggregate rows. */
  readonly rows: readonly TraceComparisonAggregateCardRowInput[];
  /** Already-prepared total primary metrics. */
  readonly primaryTotals: TraceComparisonAggregateMetrics;
  /** Already-prepared total comparison metrics. */
  readonly comparisonTotals: TraceComparisonAggregateMetrics;
  /** Optional human-readable card label. */
  readonly label?: string;
  /** Optional honest host coverage state before card validation and row bounds. */
  readonly status?: TraceComparisonAggregateCardStatus;
  /** Optional honest host completeness before card validation and row bounds. */
  readonly complete?: boolean;
  /** Optional total prepared row count when `rows` is already source-bounded. */
  readonly totalRowCount?: number;
  /** Optional maximum number of rows inspected and retained. */
  readonly maxRows?: number;
};

/**
 * Projects already-prepared scalar aggregate evidence into one bounded comparison card.
 *
 * This function never reads a trace graph, performs matching, sorts rows, or retains a cache. It
 * validates only caller-supplied scalars and makes omitted or malformed evidence explicit.
 */
export function buildTraceComparisonAggregateCard(
  options: BuildTraceComparisonAggregateCardOptions,
): TraceComparisonAggregateCard {
  const rowLimit = normalizePositiveLimit(
    options.maxRows,
    DEFAULT_TRACE_COMPARISON_AGGREGATE_CARD_ROW_LIMIT,
    MAX_TRACE_COMPARISON_AGGREGATE_CARD_ROW_LIMIT,
  );
  const primary = normalizeSource(options.primary);
  const comparison = normalizeSource(options.comparison);
  const totalRowCount = normalizeTotalRowCount(options.totalRowCount, options.rows.length);
  const inspectedRowCount = Math.min(options.rows.length, rowLimit);
  const omittedRowCount = Math.max(0, totalRowCount - inspectedRowCount);
  const validPrimaryTotals = tryNormalizeMetrics(options.primaryTotals);
  const validComparisonTotals = tryNormalizeMetrics(options.comparisonTotals);
  const primaryTotals = validPrimaryTotals ?? createEmptyMetrics();
  const comparisonTotals = validComparisonTotals ?? createEmptyMetrics();
  const base = {
    version: TRACE_COMPARISON_AGGREGATE_CARD_VERSION,
    label: boundText(options.label ?? 'Aggregate comparison', MAX_CARD_TEXT_LENGTH),
    primary,
    comparison,
    primaryTotals,
    comparisonTotals,
    totalDelta: buildMetricDeltas(primaryTotals, comparisonTotals),
    totalRatio: buildMetricRatios(primaryTotals, comparisonTotals),
    inspectedRowCount,
    totalRowCount,
    omittedRowCount,
    rowLimit,
  } as const;
  if (
    !primary ||
    !comparison ||
    !validPrimaryTotals ||
    !validComparisonTotals ||
    options.status === 'unavailable'
  ) {
    return {
      ...base,
      status: 'unavailable',
      rows: [],
      inspectedRowCount: 0,
      omittedRowCount: totalRowCount,
      invalidRowCount: 0,
      complete: false,
    };
  }

  const rows: TraceComparisonAggregateCardRow[] = [];
  let invalidRowCount = 0;
  for (let index = 0; index < inspectedRowCount; index += 1) {
    const row = normalizeRow(options.rows[index]);
    if (!row) {
      invalidRowCount += 1;
      continue;
    }
    rows.push(row);
  }
  const complete =
    options.status !== 'partial' &&
    options.complete !== false &&
    omittedRowCount === 0 &&
    invalidRowCount === 0;
  return {
    ...base,
    status: options.status === 'partial' || !complete ? 'partial' : 'ready',
    rows,
    invalidRowCount,
    complete,
  };
}

const MAX_CARD_TEXT_LENGTH = 160;
const MAX_CARD_ID_LENGTH = 160;

/** Validates one bounded host-owned display source without leaking malformed text. */
function normalizeSource(
  source: TraceComparisonAggregateCardSource | null | undefined,
): TraceComparisonAggregateCardSource | null {
  if (!source || !isSafeId(source.id) || !isSafeText(source.label)) {
    return null;
  }
  return { id: source.id, label: boundText(source.label, MAX_CARD_TEXT_LENGTH) };
}

/** Validates one scalar row and derives all comparison semantics locally. */
function normalizeRow(
  row: TraceComparisonAggregateCardRowInput | undefined,
): TraceComparisonAggregateCardRow | null {
  if (!row || !isSafeId(row.id)) {
    return null;
  }
  const label = row.label ?? row.id;
  if (!isSafeText(label) || (row.group != null && !isSafeText(row.group))) {
    return null;
  }
  const primary = tryNormalizeMetrics(row.primary);
  const comparison = tryNormalizeMetrics(row.comparison);
  if (!primary || !comparison) {
    return null;
  }
  const delta = buildMetricDeltas(primary, comparison);
  return {
    id: row.id,
    label: boundText(label, MAX_CARD_TEXT_LENGTH),
    group: row.group == null ? null : boundText(row.group, MAX_CARD_TEXT_LENGTH),
    primary,
    comparison,
    delta,
    ratio: buildMetricRatios(primary, comparison),
    change: classifyChange(primary, comparison, delta),
    direction: classifyDirection(delta.durationMs),
  };
}

/** Returns one validated non-negative finite metric set or null. */
function tryNormalizeMetrics(
  metrics: TraceComparisonAggregateMetrics | null | undefined,
): TraceComparisonAggregateMetrics | null {
  if (
    !metrics ||
    !Number.isSafeInteger(metrics.spanCount) ||
    metrics.spanCount < 0 ||
    !Number.isFinite(metrics.durationMs) ||
    metrics.durationMs < 0 ||
    (metrics.dependencyCount !== null &&
      (!Number.isSafeInteger(metrics.dependencyCount) || metrics.dependencyCount < 0))
  ) {
    return null;
  }
  return {
    spanCount: metrics.spanCount,
    durationMs: metrics.durationMs,
    dependencyCount: metrics.dependencyCount,
  };
}

/** Builds signed comparison-minus-primary metric deltas. */
function buildMetricDeltas(
  primary: TraceComparisonAggregateMetrics,
  comparison: TraceComparisonAggregateMetrics,
): TraceComparisonAggregateMetricDeltas {
  return {
    spanCount: saturatingSignedIntegerDelta(comparison.spanCount, primary.spanCount),
    durationMs: comparison.durationMs - primary.durationMs,
    dependencyCount:
      primary.dependencyCount === null || comparison.dependencyCount === null
        ? null
        : saturatingSignedIntegerDelta(comparison.dependencyCount, primary.dependencyCount),
  };
}

/** Builds comparison-to-primary ratios without inventing zero-baseline values. */
function buildMetricRatios(
  primary: TraceComparisonAggregateMetrics,
  comparison: TraceComparisonAggregateMetrics,
): TraceComparisonAggregateMetricRatios {
  return {
    spanCount: safeRatio(comparison.spanCount, primary.spanCount),
    durationMs: safeRatio(comparison.durationMs, primary.durationMs),
    dependencyCount:
      primary.dependencyCount === null || comparison.dependencyCount === null
        ? null
        : safeRatio(comparison.dependencyCount, primary.dependencyCount),
  };
}

/** Classifies row presence and measured metric equality. */
function classifyChange(
  primary: TraceComparisonAggregateMetrics,
  comparison: TraceComparisonAggregateMetrics,
  delta: TraceComparisonAggregateMetricDeltas,
): TraceComparisonAggregateChange {
  const primaryEmpty = primary.spanCount === 0 && primary.durationMs === 0;
  const comparisonEmpty = comparison.spanCount === 0 && comparison.durationMs === 0;
  if (primaryEmpty && !comparisonEmpty) {
    return 'added';
  }
  if (!primaryEmpty && comparisonEmpty) {
    return 'removed';
  }
  return delta.spanCount !== 0 ||
    delta.durationMs !== 0 ||
    (delta.dependencyCount !== null && delta.dependencyCount !== 0)
    ? 'changed'
    : 'unchanged';
}

/** Classifies finite signed duration change without claiming causality. */
function classifyDirection(deltaDurationMs: number): TraceComparisonAggregateCardDirection {
  return deltaDurationMs > 0 ? 'regression' : deltaDurationMs < 0 ? 'improvement' : 'neutral';
}

/** Returns bounded finite ratio or null for zero/nonfinite baselines. */
function safeRatio(comparison: number, primary: number): number | null {
  if (primary <= 0) {
    return null;
  }
  const ratio = comparison / primary;
  return Number.isFinite(ratio) ? ratio : null;
}

/** Subtracts finite non-negative integer metrics without exceeding safe integer bounds. */
function saturatingSignedIntegerDelta(comparison: number, primary: number): number {
  const delta = comparison - primary;
  return Number.isFinite(delta)
    ? Math.max(Number.MIN_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, delta))
    : delta > 0
      ? Number.MAX_SAFE_INTEGER
      : Number.MIN_SAFE_INTEGER;
}

/** Produces empty metrics for unavailable top-level totals. */
function createEmptyMetrics(): TraceComparisonAggregateMetrics {
  return { spanCount: 0, durationMs: 0, dependencyCount: null };
}

/** Clamps an optional positive integer limit to a hard maximum. */
function normalizePositiveLimit(
  value: number | undefined,
  fallback: number,
  maximum: number,
): number {
  return Number.isSafeInteger(value) && value !== undefined && value > 0
    ? Math.min(value, maximum)
    : fallback;
}

/** Preserves an honest row total while refusing impossible or unsafe counts. */
function normalizeTotalRowCount(value: number | undefined, rowsLength: number): number {
  return Number.isSafeInteger(value) && value !== undefined && value >= rowsLength
    ? value
    : Math.min(Number.MAX_SAFE_INTEGER, rowsLength);
}

/** Validates bounded non-control host-owned ids. */
function isSafeId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= MAX_CARD_ID_LENGTH &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}

/** Validates bounded non-control human-readable text. */
function isSafeText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= MAX_CARD_TEXT_LENGTH * 4 &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}

/** Truncates validated display text without splitting surrogate pairs. */
function boundText(value: string, maximum: number): string {
  return [...value].slice(0, maximum).join('');
}

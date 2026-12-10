/** Fixed row and publication limits for one live trace session. */
export type TraceStreamBudgetLimits = {
  /** Maximum retained process owners. */
  readonly maxProcesses: number;
  /** Maximum retained thread metadata rows across all processes. */
  readonly maxThreads: number;
  /** Maximum retained span rows across all processes. */
  readonly maxSpans: number;
  /** Maximum retained same-process and cross-process dependency rows. */
  readonly maxDependencies: number;
  /** Maximum retained instant rows across all processes. */
  readonly maxInstants: number;
  /** Maximum retained counter rows across all processes. */
  readonly maxCounters: number;
  /** Maximum retained graph-global event rows. */
  readonly maxEvents: number;
  /** Maximum immutable snapshots published during the session lifetime. */
  readonly maxPublishedSnapshots: number;
};

/** Exact retained or dropped operation counts for one live trace session. */
export type TraceStreamBudgetCounts = {
  /** Process operations represented by this count. */
  readonly processCount: number;
  /** Thread operations represented by this count. */
  readonly threadCount: number;
  /** Span operations represented by this count. */
  readonly spanCount: number;
  /** Same-process and cross-process dependency operations represented by this count. */
  readonly dependencyCount: number;
  /** Instant operations represented by this count. */
  readonly instantCount: number;
  /** Counter operations represented by this count. */
  readonly counterCount: number;
  /** Graph-global event operations represented by this count. */
  readonly eventCount: number;
};

/** Observable budget state for one live trace session. */
export type TraceStreamBudgetState = 'within-budget' | 'degraded' | 'snapshot-limit-reached';

/**
 * Conservative defaults that bound long-lived sessions while leaving ordinary browser traces
 * comfortably below the limits. Hosts should lower them when their memory envelope is known.
 */
export const DEFAULT_TRACE_STREAM_BUDGET_LIMITS: Readonly<TraceStreamBudgetLimits> = Object.freeze({
  maxProcesses: 4_096,
  maxThreads: 65_536,
  maxSpans: 1_000_000,
  maxDependencies: 1_000_000,
  maxInstants: 250_000,
  maxCounters: 250_000,
  maxEvents: 250_000,
  maxPublishedSnapshots: 10_000,
});

/** Resolve a partial live-session budget into a validated immutable policy. */
export function resolveTraceStreamBudgetLimits(
  limits: Partial<TraceStreamBudgetLimits> = {},
): Readonly<TraceStreamBudgetLimits> {
  return Object.freeze({
    maxProcesses: validateTraceStreamBudgetLimit(
      limits.maxProcesses,
      DEFAULT_TRACE_STREAM_BUDGET_LIMITS.maxProcesses,
      'maxProcesses',
      true,
    ),
    maxThreads: validateTraceStreamBudgetLimit(
      limits.maxThreads,
      DEFAULT_TRACE_STREAM_BUDGET_LIMITS.maxThreads,
      'maxThreads',
      true,
    ),
    maxSpans: validateTraceStreamBudgetLimit(
      limits.maxSpans,
      DEFAULT_TRACE_STREAM_BUDGET_LIMITS.maxSpans,
      'maxSpans',
      true,
    ),
    maxDependencies: validateTraceStreamBudgetLimit(
      limits.maxDependencies,
      DEFAULT_TRACE_STREAM_BUDGET_LIMITS.maxDependencies,
      'maxDependencies',
      true,
    ),
    maxInstants: validateTraceStreamBudgetLimit(
      limits.maxInstants,
      DEFAULT_TRACE_STREAM_BUDGET_LIMITS.maxInstants,
      'maxInstants',
      true,
    ),
    maxCounters: validateTraceStreamBudgetLimit(
      limits.maxCounters,
      DEFAULT_TRACE_STREAM_BUDGET_LIMITS.maxCounters,
      'maxCounters',
      true,
    ),
    maxEvents: validateTraceStreamBudgetLimit(
      limits.maxEvents,
      DEFAULT_TRACE_STREAM_BUDGET_LIMITS.maxEvents,
      'maxEvents',
      true,
    ),
    maxPublishedSnapshots: validateTraceStreamBudgetLimit(
      limits.maxPublishedSnapshots,
      DEFAULT_TRACE_STREAM_BUDGET_LIMITS.maxPublishedSnapshots,
      'maxPublishedSnapshots',
      false,
    ),
  });
}

/** Validate one integer budget limit while allowing zero only for row categories. */
function validateTraceStreamBudgetLimit(
  value: number | undefined,
  fallback: number,
  field: keyof TraceStreamBudgetLimits,
  allowZero: boolean,
): number {
  if (value == null) {
    return fallback;
  }
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new Error(
      `Trace stream budget ${field} must be ${allowZero ? 'a non-negative' : 'a positive'} safe integer.`,
    );
  }
  return value;
}

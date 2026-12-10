/** Stable schema version for bounded trace-analysis session snapshots. */
export const TRACE_ANALYSIS_SESSION_VERSION = 1;
/** Maximum plan steps retained in one bounded analysis session. */
export const MAX_TRACE_ANALYSIS_PLAN_STEP_COUNT = 8;
/** Maximum findings retained in one bounded analysis session. */
export const MAX_TRACE_ANALYSIS_FINDING_COUNT = 12;
/** Maximum suggested actions retained in one bounded analysis session. */
export const MAX_TRACE_ANALYSIS_ACTION_COUNT = 5;
/** Maximum limitations retained in one bounded analysis session. */
export const MAX_TRACE_ANALYSIS_LIMITATION_COUNT = 8;

/** Lifecycle state for one host-owned, bounded trace-analysis session. */
export type TraceAnalysisSessionStatus =
  'running' | 'completed' | 'failed' | 'stale' | 'superseded';

/** Lifecycle state for one bounded step in a trace-analysis plan. */
export type TraceAnalysisPlanStepStatus =
  'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'unavailable';

/** Relative importance of one bounded trace-analysis finding. */
export type TraceAnalysisFindingSeverity = 'low' | 'medium' | 'high';

/** Confidence in one bounded trace-analysis observation or hypothesis. */
export type TraceAnalysisFindingConfidence = 'low' | 'medium' | 'high';

/** JSON-only object accepted inside suggested action arguments. */
export interface TraceAnalysisJsonObject {
  /** JSON-only nested value keyed by one bounded argument name. */
  readonly [key: string]: TraceAnalysisJsonValue;
}

/** JSON-only scalar tree accepted for suggested action arguments. */
export type TraceAnalysisJsonValue =
  null | boolean | number | string | readonly TraceAnalysisJsonValue[] | TraceAnalysisJsonObject;

/** Exact safe scope that owns one mounted-document analysis session. */
export type TraceAnalysisSessionScope = {
  /** Host-supplied generic source family identifier. */
  readonly sourceKind: string;
  /** Mounted-engine revision captured when this session started. */
  readonly engineRevision: number;
  /** Mounted-graph generation captured when supplied by the host. */
  readonly graphRevision?: number;
  /** Exact selected external span identifier captured for this session. */
  readonly selectedSpanId: string;
  /** Optional opaque selector valid only for this mounted graph generation. */
  readonly spanSelector?: string;
};

/** One finite scalar metric attached to a bounded analysis finding. */
export type TraceAnalysisFindingMetric = {
  /** Bounded human-readable metric label. */
  readonly label: string;
  /** Finite scalar metric value. */
  readonly value: number;
  /** Optional bounded human-readable unit. */
  readonly unit?: string;
};

/** One bounded observation or hypothesis retained by an analysis session. */
export type TraceAnalysisFinding = {
  /** Stable host-owned finding identifier. */
  readonly id: string;
  /** Stable host-owned source category for this finding. */
  readonly source: string;
  /** Stable host-owned finding category. */
  readonly kind: string;
  /** Whether this row is directly observed evidence or a conservative evidence-backed hypothesis. */
  readonly classification?: 'observation' | 'hypothesis';
  /** Relative severity grounded in observed bounded evidence. */
  readonly severity: TraceAnalysisFindingSeverity;
  /** Confidence in this observation or hypothesis. */
  readonly confidence: TraceAnalysisFindingConfidence;
  /** Bounded model-safe evidence summary. */
  readonly summary: string;
  /** Optional finite scalar metrics supporting this finding. */
  readonly metrics?: readonly TraceAnalysisFindingMetric[];
};

/** One bounded, renderer-neutral step in an analysis query plan. */
export type TraceAnalysisPlanStep = {
  /** Stable host-owned plan-step identifier. */
  readonly id: string;
  /** Bounded human-readable step label. */
  readonly label: string;
  /** Current lifecycle state of this plan step. */
  readonly status: TraceAnalysisPlanStepStatus;
  /** Optional bounded model-safe progress or outcome summary. */
  readonly summary?: string;
  /** Optional bounded safe reason this step is incomplete or unavailable. */
  readonly limitation?: string;
  /** Finding identifiers produced or consumed by this step. */
  readonly evidenceIds: readonly string[];
};

/** One existing allowlisted action suggested by a bounded analysis session. */
export type TraceAnalysisAction = {
  /** Stable host-owned action identifier. */
  readonly id: string;
  /** Existing allowlisted command identifier; this contract never executes it. */
  readonly commandId: string;
  /** JSON-only bounded arguments for the suggested command. */
  readonly args: TraceAnalysisJsonObject;
  /** Static bounded human-readable action label. */
  readonly label: string;
};

/** Honest truncation state for each bounded analysis-session collection. */
export type TraceAnalysisSessionTruncation = {
  /** Whether additional plan steps were omitted. */
  readonly steps: boolean;
  /** Whether additional findings were omitted. */
  readonly findings: boolean;
  /** Whether additional suggested actions were omitted. */
  readonly actions: boolean;
  /** Whether additional limitations were omitted. */
  readonly limitations: boolean;
};

/** Immutable, model-safe snapshot for one mounted-document analysis session. */
export type TraceAnalysisSessionSnapshot = {
  /** Stable structured-result schema version. */
  readonly version: typeof TRACE_ANALYSIS_SESSION_VERSION;
  /** Opaque host-supplied identifier valid only for the owning mounted document. */
  readonly sessionId: string;
  /** Explicit host-owned request generation; only a new start should change it. */
  readonly generation: number;
  /** Exact safe mounted source and selection scope captured for this session. */
  readonly scope: TraceAnalysisSessionScope;
  /** Current session lifecycle state. */
  readonly status: TraceAnalysisSessionStatus;
  /** Ordered bounded query-plan steps. */
  readonly steps: readonly TraceAnalysisPlanStep[];
  /** Bounded scalar observations and hypotheses. */
  readonly findings: readonly TraceAnalysisFinding[];
  /** Bounded existing allowlisted actions suggested for explicit follow-up. */
  readonly actions: readonly TraceAnalysisAction[];
  /** Bounded safe session-level limitations. */
  readonly limitations: readonly string[];
  /** Honest truncation state for each retained collection. */
  readonly truncated: TraceAnalysisSessionTruncation;
};

/** Inputs for creating one new running analysis-session snapshot. */
export type CreateTraceAnalysisSessionSnapshotOptions = {
  /** Opaque host-supplied mounted-document session identifier. */
  readonly sessionId: string;
  /** Explicit positive request generation accepted by the host. */
  readonly generation: number;
  /** Exact safe mounted source and selection scope. */
  readonly scope: TraceAnalysisSessionScope;
  /** Ordered host-supplied query-plan steps. */
  readonly steps: readonly TraceAnalysisPlanStep[];
  /** Optional host-supplied bounded findings already available at start. */
  readonly findings?: readonly TraceAnalysisFinding[];
  /** Optional host-supplied bounded explicit follow-up actions. */
  readonly actions?: readonly TraceAnalysisAction[];
  /** Optional host-supplied bounded safe limitations. */
  readonly limitations?: readonly string[];
  /** Optional host-owned truncation already applied before this projection. */
  readonly truncated?: Partial<TraceAnalysisSessionTruncation>;
};

/** Inputs for advancing one still-running immutable analysis-session snapshot. */
export type AdvanceTraceAnalysisSessionSnapshotOptions = {
  /** Expected current generation required to reject stale callers. */
  readonly expectedGeneration: number;
  /** Next session lifecycle state; defaults to the current running state. */
  readonly status?: TraceAnalysisSessionStatus;
  /** Replacement ordered query-plan steps when they changed. */
  readonly steps?: readonly TraceAnalysisPlanStep[];
  /** Replacement bounded findings when they changed. */
  readonly findings?: readonly TraceAnalysisFinding[];
  /** Replacement bounded explicit follow-up actions when they changed. */
  readonly actions?: readonly TraceAnalysisAction[];
  /** Replacement bounded safe limitations when they changed. */
  readonly limitations?: readonly string[];
  /** Optional additional host-owned truncation already applied before this projection. */
  readonly truncated?: Partial<TraceAnalysisSessionTruncation>;
};

/**
 * Creates one validated running analysis-session snapshot from host-owned scalar evidence.
 *
 * The builder never reads a trace graph, runs asynchronous work, retains a cache, or executes a
 * suggested action. It returns null when identity, scope, or nested JSON arguments are unsafe.
 */
export function createTraceAnalysisSessionSnapshot(
  options: CreateTraceAnalysisSessionSnapshotOptions,
): TraceAnalysisSessionSnapshot | null {
  return normalizeSnapshot({
    version: TRACE_ANALYSIS_SESSION_VERSION,
    sessionId: options.sessionId,
    generation: options.generation,
    scope: options.scope,
    status: 'running',
    steps: options.steps,
    findings: options.findings ?? [],
    actions: options.actions ?? [],
    limitations: options.limitations ?? [],
    truncated: options.truncated ?? {},
  });
}

/**
 * Advances one still-running immutable analysis-session snapshot without changing its generation.
 *
 * Terminal snapshots and mismatched generations are rejected so a stale caller cannot reopen or
 * replace a newer host-owned request.
 */
export function advanceTraceAnalysisSessionSnapshot(
  snapshot: TraceAnalysisSessionSnapshot,
  options: AdvanceTraceAnalysisSessionSnapshotOptions,
): TraceAnalysisSessionSnapshot | null {
  if (snapshot.status !== 'running' || options.expectedGeneration !== snapshot.generation) {
    return null;
  }
  return normalizeSnapshot({
    ...snapshot,
    status: options.status ?? snapshot.status,
    steps: options.steps ?? snapshot.steps,
    findings: options.findings ?? snapshot.findings,
    actions: options.actions ?? snapshot.actions,
    limitations: options.limitations ?? snapshot.limitations,
    truncated: mergeTruncation(snapshot.truncated, options.truncated),
  });
}

/** Marks one immutable analysis-session snapshot terminally stale for a bounded safe reason. */
export function markTraceAnalysisSessionStale(
  snapshot: TraceAnalysisSessionSnapshot,
  limitation = 'The mounted trace source or selected span changed.',
): TraceAnalysisSessionSnapshot | null {
  return createTerminalSnapshot(snapshot, 'stale', limitation);
}

/** Marks one immutable analysis-session snapshot terminally superseded by a newer explicit start. */
export function markTraceAnalysisSessionSuperseded(
  snapshot: TraceAnalysisSessionSnapshot,
  limitation = 'A newer explicit analysis session replaced this session.',
): TraceAnalysisSessionSnapshot | null {
  return createTerminalSnapshot(snapshot, 'superseded', limitation);
}

/**
 * Validates and bounds an unknown host-supplied scalar snapshot.
 *
 * This is useful at serialization boundaries that cannot trust TypeScript-only input shapes.
 */
export function normalizeTraceAnalysisSessionSnapshot(
  snapshot: unknown,
): TraceAnalysisSessionSnapshot | null {
  return normalizeSnapshot(snapshot);
}

const MAX_ANALYSIS_ID_LENGTH = 96;
const MAX_ANALYSIS_TEXT_LENGTH = 512;
const MAX_ANALYSIS_EXACT_TEXT_LENGTH = 512;
const MAX_ANALYSIS_METRIC_COUNT = 8;
const MAX_ANALYSIS_ACTION_ARG_DEPTH = 5;
const MAX_ANALYSIS_ACTION_ARG_ARRAY_LENGTH = 32;
const MAX_ANALYSIS_ACTION_ARG_OBJECT_KEYS = 32;
const SAFE_ANALYSIS_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;
const SESSION_STATUSES = new Set<TraceAnalysisSessionStatus>([
  'running',
  'completed',
  'failed',
  'stale',
  'superseded',
]);
const STEP_STATUSES = new Set<TraceAnalysisPlanStepStatus>([
  'pending',
  'running',
  'completed',
  'failed',
  'skipped',
  'unavailable',
]);
const FINDING_LEVELS = new Set<TraceAnalysisFindingSeverity | TraceAnalysisFindingConfidence>([
  'low',
  'medium',
  'high',
]);
const SNAPSHOT_KEYS = new Set([
  'version',
  'sessionId',
  'generation',
  'scope',
  'status',
  'steps',
  'findings',
  'actions',
  'limitations',
  'truncated',
]);
const SCOPE_KEYS = new Set([
  'sourceKind',
  'engineRevision',
  'graphRevision',
  'selectedSpanId',
  'spanSelector',
]);
const STEP_KEYS = new Set(['id', 'label', 'status', 'summary', 'limitation', 'evidenceIds']);
const FINDING_KEYS = new Set([
  'id',
  'source',
  'kind',
  'classification',
  'severity',
  'confidence',
  'summary',
  'metrics',
]);
const METRIC_KEYS = new Set(['label', 'value', 'unit']);
const ACTION_KEYS = new Set(['id', 'commandId', 'args', 'label']);
const TRUNCATION_KEYS = new Set(['steps', 'findings', 'actions', 'limitations']);

/** Creates one terminal immutable snapshot while preserving bounded existing evidence. */
function createTerminalSnapshot(
  snapshot: TraceAnalysisSessionSnapshot,
  status: Extract<TraceAnalysisSessionStatus, 'stale' | 'superseded'>,
  limitation: string,
): TraceAnalysisSessionSnapshot | null {
  const nextLimitations = [limitation, ...snapshot.limitations];
  return normalizeSnapshot({
    ...snapshot,
    status,
    limitations: nextLimitations,
    truncated: {
      ...snapshot.truncated,
      limitations:
        snapshot.truncated.limitations ||
        nextLimitations.length > MAX_TRACE_ANALYSIS_LIMITATION_COUNT,
    },
  });
}

/** Normalizes one unknown snapshot shape into bounded scalar-only output. */
function normalizeSnapshot(snapshot: unknown): TraceAnalysisSessionSnapshot | null {
  if (!isPlainRecord(snapshot) || !hasOnlyKeys(snapshot, SNAPSHOT_KEYS)) {
    return null;
  }
  if (
    snapshot.version !== TRACE_ANALYSIS_SESSION_VERSION ||
    !isSafeId(snapshot.sessionId) ||
    !isPositiveSafeInteger(snapshot.generation) ||
    !SESSION_STATUSES.has(snapshot.status as TraceAnalysisSessionStatus)
  ) {
    return null;
  }
  const scope = normalizeScope(snapshot.scope);
  const steps = normalizeSteps(snapshot.steps);
  const findings = normalizeFindings(snapshot.findings);
  const actions = normalizeActions(snapshot.actions);
  const limitations = normalizeLimitations(snapshot.limitations);
  const truncation = normalizeTruncation(snapshot.truncated);
  if (!scope || !steps || !findings || !actions || !limitations || !truncation) {
    return null;
  }
  const findingIds = new Set(findings.values.map((finding) => finding.id));
  if (
    steps.values.some((step) => step.evidenceIds.some((evidenceId) => !findingIds.has(evidenceId)))
  ) {
    return null;
  }
  return {
    version: TRACE_ANALYSIS_SESSION_VERSION,
    sessionId: snapshot.sessionId,
    generation: snapshot.generation,
    scope,
    status: snapshot.status as TraceAnalysisSessionStatus,
    steps: steps.values,
    findings: findings.values,
    actions: actions.values,
    limitations: limitations.values,
    truncated: {
      steps: truncation.steps || steps.truncated,
      findings: truncation.findings || findings.truncated,
      actions: truncation.actions || actions.truncated,
      limitations: truncation.limitations || limitations.truncated,
    },
  };
}

/** Normalizes one exact safe mounted source and selected-span scope. */
function normalizeScope(scope: unknown): TraceAnalysisSessionScope | null {
  if (!isPlainRecord(scope) || !hasOnlyKeys(scope, SCOPE_KEYS)) {
    return null;
  }
  if (
    !isSafeId(scope.sourceKind) ||
    !isNonNegativeSafeInteger(scope.engineRevision) ||
    (scope.graphRevision !== undefined && !isNonNegativeSafeInteger(scope.graphRevision)) ||
    !isSafeExactText(scope.selectedSpanId) ||
    (scope.spanSelector !== undefined && !isSafeExactText(scope.spanSelector))
  ) {
    return null;
  }
  return {
    sourceKind: scope.sourceKind,
    engineRevision: scope.engineRevision,
    ...(scope.graphRevision === undefined ? {} : { graphRevision: scope.graphRevision }),
    selectedSpanId: scope.selectedSpanId,
    ...(scope.spanSelector === undefined ? {} : { spanSelector: scope.spanSelector }),
  };
}

/** Normalizes and bounds ordered query-plan steps. */
function normalizeSteps(
  steps: unknown,
): { readonly values: readonly TraceAnalysisPlanStep[]; readonly truncated: boolean } | null {
  if (!Array.isArray(steps)) return null;
  const values: TraceAnalysisPlanStep[] = [];
  const seenIds = new Set<string>();
  for (
    let index = 0;
    index < Math.min(steps.length, MAX_TRACE_ANALYSIS_PLAN_STEP_COUNT);
    index += 1
  ) {
    const step = normalizeStep(steps[index]);
    if (!step || seenIds.has(step.id)) return null;
    seenIds.add(step.id);
    values.push(step);
  }
  return { values, truncated: steps.length > MAX_TRACE_ANALYSIS_PLAN_STEP_COUNT };
}

/** Normalizes one bounded query-plan step. */
function normalizeStep(step: unknown): TraceAnalysisPlanStep | null {
  if (!isPlainRecord(step) || !hasOnlyKeys(step, STEP_KEYS)) return null;
  if (
    !isSafeId(step.id) ||
    !isSafeText(step.label) ||
    !STEP_STATUSES.has(step.status as TraceAnalysisPlanStepStatus) ||
    (step.summary !== undefined && !isSafeText(step.summary)) ||
    (step.limitation !== undefined && !isSafeText(step.limitation)) ||
    !Array.isArray(step.evidenceIds) ||
    step.evidenceIds.length > MAX_TRACE_ANALYSIS_FINDING_COUNT ||
    step.evidenceIds.some((evidenceId) => !isSafeId(evidenceId))
  ) {
    return null;
  }
  return {
    id: step.id,
    label: boundText(step.label),
    status: step.status as TraceAnalysisPlanStepStatus,
    ...(step.summary === undefined ? {} : { summary: boundText(step.summary) }),
    ...(step.limitation === undefined ? {} : { limitation: boundText(step.limitation) }),
    evidenceIds: [...step.evidenceIds],
  };
}

/** Normalizes and bounds ordered findings. */
function normalizeFindings(
  findings: unknown,
): { readonly values: readonly TraceAnalysisFinding[]; readonly truncated: boolean } | null {
  if (!Array.isArray(findings)) return null;
  const values: TraceAnalysisFinding[] = [];
  const seenIds = new Set<string>();
  for (
    let index = 0;
    index < Math.min(findings.length, MAX_TRACE_ANALYSIS_FINDING_COUNT);
    index += 1
  ) {
    const finding = normalizeFinding(findings[index]);
    if (!finding || seenIds.has(finding.id)) return null;
    seenIds.add(finding.id);
    values.push(finding);
  }
  return { values, truncated: findings.length > MAX_TRACE_ANALYSIS_FINDING_COUNT };
}

/** Normalizes one bounded finding and its optional scalar metrics. */
function normalizeFinding(finding: unknown): TraceAnalysisFinding | null {
  if (!isPlainRecord(finding) || !hasOnlyKeys(finding, FINDING_KEYS)) return null;
  if (
    !isSafeId(finding.id) ||
    !isSafeId(finding.source) ||
    !isSafeId(finding.kind) ||
    (finding.classification !== undefined &&
      finding.classification !== 'observation' &&
      finding.classification !== 'hypothesis') ||
    !FINDING_LEVELS.has(finding.severity as TraceAnalysisFindingSeverity) ||
    !FINDING_LEVELS.has(finding.confidence as TraceAnalysisFindingConfidence) ||
    !isSafeText(finding.summary)
  ) {
    return null;
  }
  const metrics = normalizeMetrics(finding.metrics);
  if (finding.metrics !== undefined && !metrics) return null;
  return {
    id: finding.id,
    source: finding.source,
    kind: finding.kind,
    ...(finding.classification === undefined
      ? {}
      : { classification: finding.classification as 'observation' | 'hypothesis' }),
    severity: finding.severity as TraceAnalysisFindingSeverity,
    confidence: finding.confidence as TraceAnalysisFindingConfidence,
    summary: boundText(finding.summary),
    ...(metrics ? { metrics } : {}),
  };
}

/** Normalizes optional bounded finite metrics. */
function normalizeMetrics(metrics: unknown): readonly TraceAnalysisFindingMetric[] | null {
  if (metrics === undefined) return null;
  if (!Array.isArray(metrics) || metrics.length > MAX_ANALYSIS_METRIC_COUNT) return null;
  const values: TraceAnalysisFindingMetric[] = [];
  for (const metric of metrics) {
    if (
      !isPlainRecord(metric) ||
      !hasOnlyKeys(metric, METRIC_KEYS) ||
      !isSafeText(metric.label) ||
      typeof metric.value !== 'number' ||
      !Number.isFinite(metric.value) ||
      (metric.unit !== undefined && !isSafeText(metric.unit))
    ) {
      return null;
    }
    values.push({
      label: boundText(metric.label),
      value: metric.value,
      ...(metric.unit === undefined ? {} : { unit: boundText(metric.unit) }),
    });
  }
  return values;
}

/** Normalizes and bounds ordered explicit follow-up actions. */
function normalizeActions(
  actions: unknown,
): { readonly values: readonly TraceAnalysisAction[]; readonly truncated: boolean } | null {
  if (!Array.isArray(actions)) return null;
  const values: TraceAnalysisAction[] = [];
  const seenIds = new Set<string>();
  for (
    let index = 0;
    index < Math.min(actions.length, MAX_TRACE_ANALYSIS_ACTION_COUNT);
    index += 1
  ) {
    const action = normalizeAction(actions[index]);
    if (!action || seenIds.has(action.id)) return null;
    seenIds.add(action.id);
    values.push(action);
  }
  return { values, truncated: actions.length > MAX_TRACE_ANALYSIS_ACTION_COUNT };
}

/** Normalizes one suggested allowlisted action without executing it. */
function normalizeAction(action: unknown): TraceAnalysisAction | null {
  if (!isPlainRecord(action) || !hasOnlyKeys(action, ACTION_KEYS)) return null;
  if (!isSafeId(action.id) || !isSafeId(action.commandId) || !isSafeText(action.label)) {
    return null;
  }
  const args = normalizeJsonRecord(action.args);
  if (!args) return null;
  return {
    id: action.id,
    commandId: action.commandId,
    args,
    label: boundText(action.label),
  };
}

/** Normalizes and bounds safe session-level limitations. */
function normalizeLimitations(
  limitations: unknown,
): { readonly values: readonly string[]; readonly truncated: boolean } | null {
  if (!Array.isArray(limitations)) return null;
  const values: string[] = [];
  for (
    let index = 0;
    index < Math.min(limitations.length, MAX_TRACE_ANALYSIS_LIMITATION_COUNT);
    index += 1
  ) {
    if (!isSafeText(limitations[index])) return null;
    values.push(boundText(limitations[index]));
  }
  return {
    values,
    truncated: limitations.length > MAX_TRACE_ANALYSIS_LIMITATION_COUNT,
  };
}

/** Normalizes optional host-owned truncation flags. */
function normalizeTruncation(value: unknown): TraceAnalysisSessionTruncation | null {
  if (!isPlainRecord(value) || !hasOnlyKeys(value, TRUNCATION_KEYS)) return null;
  for (const key of TRUNCATION_KEYS) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') return null;
  }
  return {
    steps: value.steps === true,
    findings: value.findings === true,
    actions: value.actions === true,
    limitations: value.limitations === true,
  };
}

/** Merges previously published and newly supplied honest truncation flags. */
function mergeTruncation(
  current: TraceAnalysisSessionTruncation,
  next: Partial<TraceAnalysisSessionTruncation> | undefined,
): TraceAnalysisSessionTruncation {
  return {
    steps: current.steps || next?.steps === true,
    findings: current.findings || next?.findings === true,
    actions: current.actions || next?.actions === true,
    limitations: current.limitations || next?.limitations === true,
  };
}

/** Normalizes one JSON-only action argument object. */
function normalizeJsonRecord(
  value: unknown,
): Readonly<Record<string, TraceAnalysisJsonValue>> | null {
  const normalized = normalizeJsonValue(value, 0, new WeakSet<object>());
  return isPlainRecord(normalized)
    ? (normalized as Readonly<Record<string, TraceAnalysisJsonValue>>)
    : null;
}

/** Recursively normalizes one bounded JSON-only action argument value. */
function normalizeJsonValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
): TraceAnalysisJsonValue | null {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return isSafeText(value) ? boundText(value) : null;
  if (depth >= MAX_ANALYSIS_ACTION_ARG_DEPTH || typeof value !== 'object' || value === null) {
    return null;
  }
  if (seen.has(value)) return null;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length > MAX_ANALYSIS_ACTION_ARG_ARRAY_LENGTH) return null;
      const values: TraceAnalysisJsonValue[] = [];
      for (const entry of value) {
        const normalized = normalizeJsonValue(entry, depth + 1, seen);
        if (normalized === null && entry !== null) return null;
        values.push(normalized);
      }
      return values;
    }
    if (!isPlainRecord(value) || Object.keys(value).length > MAX_ANALYSIS_ACTION_ARG_OBJECT_KEYS) {
      return null;
    }
    const record: Record<string, TraceAnalysisJsonValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (!isSafeId(key)) return null;
      const normalized = normalizeJsonValue(entry, depth + 1, seen);
      if (normalized === null && entry !== null) return null;
      record[key] = normalized;
    }
    return record;
  } finally {
    seen.delete(value);
  }
}

/** Returns whether one unknown object is a plain scalar record. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Returns whether one record uses only explicitly supported fields. */
function hasOnlyKeys(record: Record<string, unknown>, keys: ReadonlySet<string>): boolean {
  return Object.keys(record).every((key) => keys.has(key));
}

/** Returns whether one value is a bounded stable host-owned identifier. */
function isSafeId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_ANALYSIS_ID_LENGTH &&
    SAFE_ANALYSIS_ID_PATTERN.test(value)
  );
}

/** Returns whether one exact host-owned string is bounded and free of controls. */
function isSafeExactText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_ANALYSIS_EXACT_TEXT_LENGTH &&
    !hasControlCharacters(value)
  );
}

/** Returns whether one human-readable string is safe to bound and publish. */
function isSafeText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= MAX_ANALYSIS_TEXT_LENGTH &&
    !hasControlCharacters(value)
  );
}

/** Bounds one already validated human-readable string. */
function boundText(value: string): string {
  return value.trim().slice(0, MAX_ANALYSIS_TEXT_LENGTH);
}

/** Returns whether one scalar contains ASCII control characters. */
function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001F\u007F]/u.test(value);
}

/** Returns whether one unknown value is a positive safe integer. */
function isPositiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

/** Returns whether one unknown value is a nonnegative safe integer. */
function isNonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

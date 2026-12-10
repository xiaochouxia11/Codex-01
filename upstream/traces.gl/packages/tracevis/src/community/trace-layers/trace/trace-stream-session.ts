import {
  buildArrowTraceEventTableFromRows,
  buildTraceChunkDataFromTraceProcesses,
} from './ingestion/arrow-trace';
import { createStaticTraceGraphRuntimeSource } from './trace-chunk-store';
import { TraceGraph } from './trace-graph/trace-graph';
import { encodeCrossProcessDependencyRef, encodeSpanRef } from './trace-graph/trace-id-encoder';
import {
  resolveTraceStreamBudgetLimits,
  type TraceStreamBudgetCounts,
  type TraceStreamBudgetLimits,
  type TraceStreamBudgetState,
} from './trace-stream-budget';

import type { TraceDataset } from './trace-dataset';
import type {
  SpanRef,
  TraceCounter,
  TraceCrossProcessDependency,
  TraceEvent,
  TraceInstant,
  TraceProcess,
  TraceSameProcessDependency,
  TraceSpan,
  TraceThread,
} from './trace-graph/trace-types';

/**
 * Minimal metadata used to create or update one streamed process without replacing the whole trace.
 */
export type TraceStreamProcessUpsert = {
  /** Stable process identifier. */
  processId: string;
  /** Human-readable process label. */
  name: string;
  /** Stable first-seen process order. */
  rankNum?: number;
  /** Optional step number preserved in the published snapshot. */
  stepNum?: number;
  /** Optional semantic tags used by app-owned filtering or presets. */
  tags?: string[];
  /** Optional process metadata preserved in the published snapshot. */
  userData?: Record<string, unknown>;
};

/**
 * One streamed thread upsert belonging to an existing or newly created process.
 */
export type TraceStreamThreadUpsert = {
  /** Owning process identifier. */
  processId: string;
  /** Thread metadata preserved in the published snapshot. */
  thread: TraceThread;
};

/**
 * One streamed span update belonging to an existing or newly created process.
 */
export type TraceStreamSpanUpdate = {
  /** Owning process identifier. */
  processId: string;
  /** Span data preserved in the published snapshot. */
  span: TraceSpan;
};

/**
 * One streamed same-process dependency update belonging to an existing or newly created process.
 */
export type TraceStreamSameProcessDependencyUpdate = {
  /** Owning process identifier. */
  processId: string;
  /** Dependency data preserved in the published snapshot. */
  dependency: TraceSameProcessDependency;
};

/**
 * One streamed instant update belonging to an existing or newly created process.
 */
export type TraceStreamInstantUpdate = {
  /** Owning process identifier. */
  processId: string;
  /** Instant data preserved in the published snapshot. */
  instant: TraceInstant;
};

/**
 * One streamed counter update belonging to an existing or newly created process.
 */
export type TraceStreamCounterUpdate = {
  /** Owning process identifier. */
  processId: string;
  /** Counter data preserved in the published snapshot. */
  counter: TraceCounter;
};

/**
 * Full immutable snapshot payload used by sources that prefer replace-style publishing.
 */
export type TraceStreamReplaceSnapshot = {
  /** Human-readable trace/session name. */
  name: string;
  /** Immutable process list that should replace current mutable state. */
  processes: ReadonlyArray<TraceProcess>;
  /** Immutable cross-process dependency list that should replace current mutable state. */
  crossProcessDependencies: ReadonlyArray<TraceCrossProcessDependency>;
  /** Optional immutable graph-global events that should replace current mutable state. */
  events?: ReadonlyArray<TraceEvent>;
};

/**
 * Normalized streaming chunk applied into one live trace session.
 */
export type TraceStreamChunk = {
  /** Optional session name override. */
  name?: string;
  /** Optional full-state replacement before any append/upsert operations are applied. */
  replaceSnapshot?: TraceStreamReplaceSnapshot;
  /** Process metadata upserts. */
  processUpserts?: ReadonlyArray<TraceStreamProcessUpsert>;
  /** Thread metadata upserts. */
  threadUpserts?: ReadonlyArray<TraceStreamThreadUpsert>;
  /** Span append operations. Existing ids are ignored when append-only behavior is requested. */
  appendSpans?: ReadonlyArray<TraceStreamSpanUpdate>;
  /** Span upserts keyed by block id. */
  upsertSpans?: ReadonlyArray<TraceStreamSpanUpdate>;
  /** Same-process dependency append operations. Existing ids are ignored when append-only behavior is requested. */
  appendSameProcessDependencies?: ReadonlyArray<TraceStreamSameProcessDependencyUpdate>;
  /** Same-process dependency upserts keyed by dependency id. */
  upsertSameProcessDependencies?: ReadonlyArray<TraceStreamSameProcessDependencyUpdate>;
  /** Cross-process dependency append operations. Existing ids are ignored when append-only behavior is requested. */
  appendCrossProcessDependencies?: ReadonlyArray<TraceCrossProcessDependency>;
  /** Cross-process dependency upserts keyed by dependency id. */
  upsertCrossProcessDependencies?: ReadonlyArray<TraceCrossProcessDependency>;
  /** Instant append operations. Existing ids are ignored when append-only behavior is requested. */
  appendInstants?: ReadonlyArray<TraceStreamInstantUpdate>;
  /** Instant upserts keyed by instant id. */
  upsertInstants?: ReadonlyArray<TraceStreamInstantUpdate>;
  /** Counter append operations. Existing ids are ignored when append-only behavior is requested. */
  appendCounters?: ReadonlyArray<TraceStreamCounterUpdate>;
  /** Counter upserts keyed by counter id. */
  upsertCounters?: ReadonlyArray<TraceStreamCounterUpdate>;
  /** Event append operations. Existing ids are ignored when append-only behavior is requested. */
  appendEvents?: ReadonlyArray<TraceEvent>;
  /** Event upserts keyed by event id. */
  upsertEvents?: ReadonlyArray<TraceEvent>;
};

/**
 * Immutable snapshot published by a live trace session.
 */
export type TraceStreamPublishedSnapshot = {
  /** Monotonic snapshot sequence. */
  sequence: number;
  /** Canonical immutable Arrow dataset published for dataset-native consumers. */
  traceDataset: Readonly<TraceDataset>;
  /** Canonical runtime graph built from the published Arrow snapshot. */
  traceGraph: TraceGraph;
  /** Exact bounded-session diagnostics captured with this published generation. */
  diagnostics: TraceStreamSessionDiagnostics;
};

/**
 * Listener invoked whenever a live trace session publishes a new immutable snapshot.
 */
export type TraceStreamSessionListener = (
  snapshot: TraceStreamPublishedSnapshot,
) => void | Promise<void>;

/**
 * Options for creating one live trace session.
 */
export type TraceStreamSessionOptions = {
  /** Human-readable session name used until a chunk or replacement snapshot overrides it. */
  name?: string;
  /** Minimum delay before a scheduled publish flushes dirty state into an immutable snapshot. */
  publishIntervalMs?: number;
  /** Partial row and publication budget overriding conservative finite defaults. */
  budget?: Partial<TraceStreamBudgetLimits>;
};

/** Bounded counters describing the mutable state retained by one live trace session. */
export type TraceStreamSessionDiagnostics = {
  /** Latest published immutable snapshot sequence. */
  readonly sequence: number;
  /** Number of process owners retained by the mutable session. */
  readonly processCount: number;
  /** Number of thread metadata rows retained by the mutable session. */
  readonly threadCount: number;
  /** Number of span rows retained by the mutable session. */
  readonly spanCount: number;
  /** Number of same-process and cross-process dependency rows retained by the mutable session. */
  readonly dependencyCount: number;
  /** Number of instant rows retained by the mutable session. */
  readonly instantCount: number;
  /** Number of counter rows retained by the mutable session. */
  readonly counterCount: number;
  /** Number of graph-global event rows retained by the mutable session. */
  readonly eventCount: number;
  /** Current policy state, including deterministic row degradation and publication saturation. */
  readonly budgetState: TraceStreamBudgetState;
  /** Resolved immutable limits applied to this session. */
  readonly budgetLimits: Readonly<TraceStreamBudgetLimits>;
  /** Exact new-row operations omitted after their category reached its configured limit. */
  readonly droppedCounts: Readonly<TraceStreamBudgetCounts>;
  /** Chunks discarded after the immutable snapshot publication budget was exhausted. */
  readonly discardedChunkCount: number;
  /** Operations inside chunks discarded after the snapshot budget was exhausted. */
  readonly discardedOperationCount: number;
  /** Whether mutable state differs from the latest published snapshot. */
  readonly dirty: boolean;
  /** Whether the session was explicitly closed by its owner. */
  readonly closed: boolean;
};

/**
 * Mutable live trace session that accepts normalized append/upsert chunks and publishes immutable snapshots.
 */
export type TraceStreamSession = {
  /** Apply one normalized streaming chunk into mutable state and schedule publication when dirty. */
  applyChunk: (chunk: TraceStreamChunk) => void;
  /** Force publication of the latest dirty state and return the current immutable snapshot. */
  publishSnapshot: () => TraceStreamPublishedSnapshot | null;
  /** Read the latest published immutable snapshot when one exists. */
  getPublishedSnapshot: () => TraceStreamPublishedSnapshot | null;
  /** Read bounded retained-state diagnostics without exposing mutable trace rows. */
  getDiagnostics: () => TraceStreamSessionDiagnostics;
  /** Subscribe to published snapshots. */
  subscribe: (listener: TraceStreamSessionListener) => () => void;
  /** Close the session and cancel any pending scheduled publish. */
  close: () => void;
};

/**
 * Create one additive live trace session that publishes immutable `TraceDataset` and `TraceGraph` snapshots.
 */
export function createTraceStreamSession(
  options: TraceStreamSessionOptions = {},
): TraceStreamSession {
  const state = createTraceStreamSessionState(options);

  return {
    applyChunk: (chunk) => {
      assertTraceStreamSessionOpen(state);
      applyTraceStreamChunk(state, chunk);
      scheduleTraceStreamPublish(state);
    },
    publishSnapshot: () => {
      assertTraceStreamSessionOpen(state);
      return publishTraceStreamSnapshot(state);
    },
    getPublishedSnapshot: () => state.publishedSnapshot,
    getDiagnostics: () => getTraceStreamSessionDiagnostics(state),
    subscribe: (listener) => {
      assertTraceStreamSessionOpen(state);
      state.listeners.add(listener);
      const snapshot = state.publishedSnapshot;
      if (snapshot) {
        void listener(snapshot);
      }
      return () => {
        state.listeners.delete(listener);
      };
    },
    close: () => {
      if (state.publishTimer != null) {
        clearTimeout(state.publishTimer);
      }
      state.publishTimer = null;
      state.closed = true;
      state.listeners.clear();
    },
  };
}

/** Builds bounded diagnostics from mutable session state on demand. */
function getTraceStreamSessionDiagnostics(
  state: TraceStreamSessionState,
): TraceStreamSessionDiagnostics {
  return {
    sequence: state.sequence,
    ...state.retainedCounts,
    budgetState: getTraceStreamBudgetState(state),
    budgetLimits: state.budgetLimits,
    droppedCounts: { ...state.droppedCounts },
    discardedChunkCount: state.discardedChunkCount,
    discardedOperationCount: state.discardedOperationCount,
    dirty: state.dirty,
    closed: state.closed,
  };
}

/**
 * Create a full replacement chunk from an immutable trace snapshot.
 */
export function createTraceStreamReplaceChunk(
  snapshot: TraceStreamReplaceSnapshot,
): TraceStreamChunk {
  return {
    name: snapshot.name,
    replaceSnapshot: snapshot,
  };
}

type MutableTraceStreamBudgetCounts = {
  -readonly [Key in keyof TraceStreamBudgetCounts]: TraceStreamBudgetCounts[Key];
};

/** Creates zeroed mutable counters for fixed-size budget diagnostics. */
function createMutableTraceStreamBudgetCounts(): MutableTraceStreamBudgetCounts {
  return {
    processCount: 0,
    threadCount: 0,
    spanCount: 0,
    dependencyCount: 0,
    instantCount: 0,
    counterCount: 0,
    eventCount: 0,
  };
}

/** Returns the externally visible budget state without traversing retained rows. */
function getTraceStreamBudgetState(state: TraceStreamSessionState): TraceStreamBudgetState {
  if (state.sequence >= state.budgetLimits.maxPublishedSnapshots) {
    return 'snapshot-limit-reached';
  }
  const droppedCount = Object.values(state.droppedCounts).reduce(
    (total, count) => total + count,
    0,
  );
  return droppedCount > 0 ? 'degraded' : 'within-budget';
}

/** Reserves one row slot or records a deterministic over-budget omission. */
function tryRetainTraceStreamRow(
  state: TraceStreamSessionState,
  countKey: keyof TraceStreamBudgetCounts,
  limit: number,
): boolean {
  if (state.retainedCounts[countKey] >= limit) {
    state.droppedCounts[countKey] += 1;
    return false;
  }
  state.retainedCounts[countKey] += 1;
  return true;
}

/** Records one accepted mutation without retaining operation history. */
function markTraceStreamMutation(state: TraceStreamSessionState): void {
  state.mutationCount += 1;
}

/** Counts normalized operations in a chunk without retaining or inspecting row payloads. */
function countTraceStreamChunkOperations(chunk: TraceStreamChunk): number {
  const replacementOperationCount = chunk.replaceSnapshot
    ? chunk.replaceSnapshot.processes.reduce(
        (count, process) =>
          count +
          1 +
          process.threads.length +
          process.spans.length +
          process.sameProcessDependencies.length +
          process.instants.length +
          process.counters.length,
        chunk.replaceSnapshot.crossProcessDependencies.length +
          (chunk.replaceSnapshot.events?.length ?? 0),
      )
    : 0;
  return (
    replacementOperationCount +
    (chunk.processUpserts?.length ?? 0) +
    (chunk.threadUpserts?.length ?? 0) +
    (chunk.appendSpans?.length ?? 0) +
    (chunk.upsertSpans?.length ?? 0) +
    (chunk.appendSameProcessDependencies?.length ?? 0) +
    (chunk.upsertSameProcessDependencies?.length ?? 0) +
    (chunk.appendCrossProcessDependencies?.length ?? 0) +
    (chunk.upsertCrossProcessDependencies?.length ?? 0) +
    (chunk.appendInstants?.length ?? 0) +
    (chunk.upsertInstants?.length ?? 0) +
    (chunk.appendCounters?.length ?? 0) +
    (chunk.upsertCounters?.length ?? 0) +
    (chunk.appendEvents?.length ?? 0) +
    (chunk.upsertEvents?.length ?? 0)
  );
}

type MutableProcessState = {
  /** Stable process identifier. */
  processId: string;
  /** Stable first-seen process order. */
  rankNum: number;
  /** Mutable process metadata. */
  process: TraceProcess;
  /** Block row indexes keyed by stable block id. */
  blockIndexById: Map<string, number>;
  /** Same-process dependency row indexes keyed by stable dependency id. */
  sameProcessDependencyIndexById: Map<string, number>;
  /** Instant row indexes keyed by stable instant id. */
  instantIndexById: Map<string, number>;
  /** Counter row indexes keyed by stable counter id. */
  counterIndexById: Map<string, number>;
};

type TraceStreamSessionState = {
  /** Human-readable session name. */
  name: string;
  /** Minimum publish interval. */
  publishIntervalMs: number;
  /** Validated finite row and publication limits. */
  budgetLimits: Readonly<TraceStreamBudgetLimits>;
  /** Exact rows currently retained by mutable state. */
  retainedCounts: MutableTraceStreamBudgetCounts;
  /** Exact new-row operations omitted by category limits. */
  droppedCounts: MutableTraceStreamBudgetCounts;
  /** Chunks discarded after the snapshot budget was exhausted. */
  discardedChunkCount: number;
  /** Operations inside chunks discarded after the snapshot budget was exhausted. */
  discardedOperationCount: number;
  /** Whether the session has been closed. */
  closed: boolean;
  /** Current mutable processes keyed by stable process id. */
  processesById: Map<string, MutableProcessState>;
  /** Stable process order. */
  processOrder: string[];
  /** Cross-process dependency row indexes keyed by stable dependency id. */
  crossProcessDependencyIndexById: Map<string, number>;
  /** Mutable cross-process dependencies in stable row order. */
  crossProcessDependencies: TraceCrossProcessDependency[];
  /** Event row indexes keyed by stable event id. */
  eventIndexById: Map<string, number>;
  /** Mutable graph-global events in stable row order. */
  events: TraceEvent[];
  /** Whether mutable state differs from the latest published snapshot. */
  dirty: boolean;
  /** Monotonic accepted-mutation counter used to distinguish dropped-only chunks. */
  mutationCount: number;
  /** Monotonic published sequence. */
  sequence: number;
  /** Latest published immutable snapshot. */
  publishedSnapshot: TraceStreamPublishedSnapshot | null;
  /** Pending publish timer. */
  publishTimer: ReturnType<typeof setTimeout> | null;
  /** Snapshot listeners. */
  listeners: Set<TraceStreamSessionListener>;
};

/**
 * Create mutable state for one live trace session.
 */
function createTraceStreamSessionState(
  options: TraceStreamSessionOptions,
): TraceStreamSessionState {
  return {
    name: options.name ?? 'Live Trace',
    publishIntervalMs: normalizePublishIntervalMs(options.publishIntervalMs),
    budgetLimits: resolveTraceStreamBudgetLimits(options.budget),
    retainedCounts: createMutableTraceStreamBudgetCounts(),
    droppedCounts: createMutableTraceStreamBudgetCounts(),
    discardedChunkCount: 0,
    discardedOperationCount: 0,
    closed: false,
    processesById: new Map(),
    processOrder: [],
    crossProcessDependencyIndexById: new Map(),
    crossProcessDependencies: [],
    eventIndexById: new Map(),
    events: [],
    dirty: false,
    mutationCount: 0,
    sequence: 0,
    publishedSnapshot: null,
    publishTimer: null,
    listeners: new Set(),
  };
}

/**
 * Apply one normalized streaming chunk into mutable session state.
 */
function applyTraceStreamChunk(state: TraceStreamSessionState, chunk: TraceStreamChunk): void {
  if (state.sequence >= state.budgetLimits.maxPublishedSnapshots) {
    state.discardedChunkCount += 1;
    state.discardedOperationCount += countTraceStreamChunkOperations(chunk);
    return;
  }
  const mutationCount = state.mutationCount;
  if (chunk.name && chunk.name !== state.name) {
    state.name = chunk.name;
    markTraceStreamMutation(state);
  }
  if (chunk.replaceSnapshot) {
    replaceTraceStreamState(state, chunk.replaceSnapshot);
  }
  chunk.processUpserts?.forEach((processUpdate) => upsertTraceStreamProcess(state, processUpdate));
  chunk.threadUpserts?.forEach((threadUpdate) => upsertTraceStreamThread(state, threadUpdate));
  chunk.appendSpans?.forEach((spanUpdate) => appendTraceStreamSpan(state, spanUpdate));
  chunk.upsertSpans?.forEach((spanUpdate) => upsertTraceStreamSpan(state, spanUpdate));
  chunk.appendSameProcessDependencies?.forEach((dependencyUpdate) =>
    appendTraceStreamSameProcessDependency(state, dependencyUpdate),
  );
  chunk.upsertSameProcessDependencies?.forEach((dependencyUpdate) =>
    upsertTraceStreamSameProcessDependency(state, dependencyUpdate),
  );
  chunk.appendCrossProcessDependencies?.forEach((dependency) =>
    appendTraceStreamCrossProcessDependency(state, dependency),
  );
  chunk.upsertCrossProcessDependencies?.forEach((dependency) =>
    upsertTraceStreamCrossProcessDependency(state, dependency),
  );
  chunk.appendInstants?.forEach((instantUpdate) => appendTraceStreamInstant(state, instantUpdate));
  chunk.upsertInstants?.forEach((instantUpdate) => upsertTraceStreamInstant(state, instantUpdate));
  chunk.appendCounters?.forEach((counterUpdate) => appendTraceStreamCounter(state, counterUpdate));
  chunk.upsertCounters?.forEach((counterUpdate) => upsertTraceStreamCounter(state, counterUpdate));
  chunk.appendEvents?.forEach((event) => appendTraceStreamEvent(state, event));
  chunk.upsertEvents?.forEach((event) => upsertTraceStreamEvent(state, event));
  state.dirty = state.dirty || state.mutationCount !== mutationCount;
}

/**
 * Schedule one delayed publish when mutable state is dirty and no publish is currently pending.
 */
function scheduleTraceStreamPublish(state: TraceStreamSessionState): void {
  if (!state.dirty || state.publishTimer != null || state.closed) {
    return;
  }
  state.publishTimer = setTimeout(() => {
    state.publishTimer = null;
    if (!state.closed) {
      publishTraceStreamSnapshot(state);
    }
  }, state.publishIntervalMs);
}

/**
 * Publish the latest dirty mutable state into immutable `TraceDataset` and `TraceGraph` snapshots.
 */
function publishTraceStreamSnapshot(
  state: TraceStreamSessionState,
): TraceStreamPublishedSnapshot | null {
  if (!state.dirty) {
    return state.publishedSnapshot;
  }

  const processes = state.processOrder
    .map((processId) => state.processesById.get(processId))
    .flatMap((processState) => (processState ? [materializeTraceStreamProcess(processState)] : []));
  const crossProcessDependencies = materializeTraceStreamCrossProcessDependencies(state, processes);
  const traceRuntimeSource = createStaticTraceGraphRuntimeSource({
    identityKey: `${state.name}:stream:${state.sequence + 1}`,
    name: state.name,
    chunks: buildTraceChunkDataFromTraceProcesses(processes),
    crossProcessDependencies,
    events: buildTraceStreamEventTable(state.events),
  });
  const traceDataset = traceRuntimeSource.traceDataset;
  state.sequence += 1;
  state.dirty = false;
  const snapshot: TraceStreamPublishedSnapshot = {
    sequence: state.sequence,
    traceDataset,
    traceGraph: new TraceGraph(traceRuntimeSource),
    diagnostics: getTraceStreamSessionDiagnostics(state),
  };

  state.publishedSnapshot = snapshot;

  for (const listener of state.listeners) {
    void listener(snapshot);
  }

  return snapshot;
}

/**
 * Replace mutable session state from one full immutable snapshot payload.
 */
function replaceTraceStreamState(
  state: TraceStreamSessionState,
  snapshot: TraceStreamReplaceSnapshot,
): void {
  markTraceStreamMutation(state);
  state.name = snapshot.name;
  state.processesById = new Map();
  state.processOrder = [];
  state.crossProcessDependencyIndexById = new Map();
  state.crossProcessDependencies = [];
  state.eventIndexById = new Map();
  state.events = [];
  state.retainedCounts = createMutableTraceStreamBudgetCounts();

  snapshot.processes.forEach((process) => {
    const processId = process.processId;
    const processState = upsertTraceStreamProcess(state, {
      processId,
      name: process.name,
      rankNum: process.rankNum,
      stepNum: process.stepNum,
      tags: process.tags,
      userData: process.userData,
    });
    if (!processState) {
      state.droppedCounts.threadCount += process.threads.length;
      state.droppedCounts.spanCount += process.spans.length;
      state.droppedCounts.dependencyCount += process.sameProcessDependencies.length;
      state.droppedCounts.instantCount += process.instants.length;
      state.droppedCounts.counterCount += process.counters.length;
      return;
    }
    processState.process.processOrder = process.processOrder;
    processState.process.remoteDependencies = process.remoteDependencies.map((dependency) => ({
      ...dependency,
    }));
    process.threads.forEach((thread) => {
      upsertTraceStreamThread(state, { processId, thread });
    });
    process.spans.forEach((span) => {
      upsertTraceStreamSpan(state, { processId, span });
    });
    process.sameProcessDependencies.forEach((dependency) => {
      upsertTraceStreamSameProcessDependency(state, { processId, dependency });
    });
    process.instants.forEach((instant) => {
      upsertTraceStreamInstant(state, { processId, instant });
    });
    process.counters.forEach((counter) => {
      upsertTraceStreamCounter(state, { processId, counter });
    });
  });

  snapshot.crossProcessDependencies.forEach((dependency) => {
    upsertTraceStreamCrossProcessDependency(state, dependency);
  });

  (snapshot.events ?? []).forEach((event) => {
    upsertTraceStreamEvent(state, event);
  });
}

/**
 * Upsert one process metadata record while preserving first-seen ordering.
 */
function upsertTraceStreamProcess(
  state: TraceStreamSessionState,
  processUpdate: TraceStreamProcessUpsert,
): MutableProcessState | null {
  const existing = state.processesById.get(processUpdate.processId);
  if (existing) {
    existing.process.name = processUpdate.name;
    existing.process.tags = processUpdate.tags;
    existing.process.userData = processUpdate.userData;
    existing.process.stepNum = processUpdate.stepNum ?? existing.process.stepNum;
    markTraceStreamMutation(state);
    return existing;
  }
  if (!tryRetainTraceStreamRow(state, 'processCount', state.budgetLimits.maxProcesses)) {
    return null;
  }
  const rankNum = processUpdate.rankNum ?? state.processOrder.length;
  const processState = createMutableProcessState(
    processUpdate.processId,
    rankNum,
    createEmptyTraceProcess(processUpdate, rankNum),
  );
  state.processesById.set(processUpdate.processId, processState);
  state.processOrder.push(processUpdate.processId);
  markTraceStreamMutation(state);
  return processState;
}

/**
 * Upsert one thread metadata record into mutable process state.
 */
function upsertTraceStreamThread(
  state: TraceStreamSessionState,
  threadUpdate: TraceStreamThreadUpsert,
): void {
  const processState = ensureTraceStreamProcessState(state, threadUpdate.processId);
  if (!processState) {
    state.droppedCounts.threadCount += 1;
    return;
  }
  const nextThread = cloneTraceThread(threadUpdate.thread);
  const threadId = String(nextThread.threadId);
  const existingThread = Object.hasOwn(processState.process.threadMap, threadId)
    ? processState.process.threadMap[threadId]
    : undefined;
  if (existingThread) {
    // The owner map and thread array share this mutable object; updating it in place preserves row
    // order without repeatedly scanning every thread. Published snapshots own separate clones.
    for (const field of Object.keys(existingThread)) {
      if (!Object.hasOwn(nextThread, field)) {
        Reflect.deleteProperty(existingThread, field);
      }
    }
    // Defining own descriptors keeps JSON-owned `__proto__` metadata as ordinary data instead of
    // invoking the inherited prototype setter while retaining the existing array-owned object.
    Object.defineProperties(existingThread, Object.getOwnPropertyDescriptors(nextThread));
    markTraceStreamMutation(state);
    return;
  }
  if (!tryRetainTraceStreamRow(state, 'threadCount', state.budgetLimits.maxThreads)) {
    return;
  }
  processState.process.threads.push(nextThread);
  setTraceStreamThreadMapEntry(processState.process.threadMap, threadId, nextThread);
  markTraceStreamMutation(state);
}

/**
 * Append one span only when its block id has not been seen before.
 */
function appendTraceStreamSpan(
  state: TraceStreamSessionState,
  spanUpdate: TraceStreamSpanUpdate,
): void {
  const processState = ensureTraceStreamProcessState(state, spanUpdate.processId);
  if (!processState) {
    state.droppedCounts.spanCount += 1;
    return;
  }
  if (processState.blockIndexById.has(String(spanUpdate.span.spanId))) {
    return;
  }
  if (!tryRetainTraceStreamRow(state, 'spanCount', state.budgetLimits.maxSpans)) {
    return;
  }
  const span = cloneTraceSpan(spanUpdate.span);
  const rowIndex = processState.process.spans.length;
  span.spanRef = encodeSpanRef(processState.rankNum, rowIndex);
  processState.blockIndexById.set(String(span.spanId), rowIndex);
  processState.process.spans.push(span);
  processState.process.spanMap[String(span.spanId)] = span;
  markTraceStreamMutation(state);
}

/**
 * Upsert one span keyed by its stable block id.
 */
function upsertTraceStreamSpan(
  state: TraceStreamSessionState,
  spanUpdate: TraceStreamSpanUpdate,
): void {
  const processState = ensureTraceStreamProcessState(state, spanUpdate.processId);
  if (!processState) {
    state.droppedCounts.spanCount += 1;
    return;
  }
  const existingRowIndex = processState.blockIndexById.get(String(spanUpdate.span.spanId));
  const nextSpan = cloneTraceSpan(spanUpdate.span);
  if (existingRowIndex == null) {
    if (!tryRetainTraceStreamRow(state, 'spanCount', state.budgetLimits.maxSpans)) {
      return;
    }
    const rowIndex = processState.process.spans.length;
    nextSpan.spanRef = encodeSpanRef(processState.rankNum, rowIndex);
    processState.blockIndexById.set(String(nextSpan.spanId), rowIndex);
    processState.process.spans.push(nextSpan);
  } else {
    nextSpan.spanRef = processState.process.spans[existingRowIndex]?.spanRef;
    processState.process.spans[existingRowIndex] = nextSpan;
  }
  processState.process.spanMap[String(nextSpan.spanId)] = nextSpan;
  markTraceStreamMutation(state);
}

/**
 * Append one same-process dependency only when its dependency id has not been seen before.
 */
function appendTraceStreamSameProcessDependency(
  state: TraceStreamSessionState,
  dependencyUpdate: TraceStreamSameProcessDependencyUpdate,
): void {
  const processState = ensureTraceStreamProcessState(state, dependencyUpdate.processId);
  if (!processState) {
    state.droppedCounts.dependencyCount += 1;
    return;
  }
  if (
    processState.sameProcessDependencyIndexById.has(
      String(dependencyUpdate.dependency.dependencyId),
    )
  ) {
    return;
  }
  if (!tryRetainTraceStreamRow(state, 'dependencyCount', state.budgetLimits.maxDependencies)) {
    return;
  }
  const nextDependency = cloneTraceSameProcessDependency(dependencyUpdate.dependency);
  const rowIndex = processState.process.sameProcessDependencies.length;
  delete nextDependency.dependencyRef;
  processState.sameProcessDependencyIndexById.set(String(nextDependency.dependencyId), rowIndex);
  processState.process.sameProcessDependencies.push(nextDependency);
  markTraceStreamMutation(state);
}

/**
 * Upsert one same-process dependency keyed by its stable dependency id.
 */
function upsertTraceStreamSameProcessDependency(
  state: TraceStreamSessionState,
  dependencyUpdate: TraceStreamSameProcessDependencyUpdate,
): void {
  const processState = ensureTraceStreamProcessState(state, dependencyUpdate.processId);
  if (!processState) {
    state.droppedCounts.dependencyCount += 1;
    return;
  }
  const existingRowIndex = processState.sameProcessDependencyIndexById.get(
    String(dependencyUpdate.dependency.dependencyId),
  );
  const nextDependency = cloneTraceSameProcessDependency(dependencyUpdate.dependency);
  if (existingRowIndex == null) {
    if (!tryRetainTraceStreamRow(state, 'dependencyCount', state.budgetLimits.maxDependencies)) {
      return;
    }
    const rowIndex = processState.process.sameProcessDependencies.length;
    delete nextDependency.dependencyRef;
    processState.sameProcessDependencyIndexById.set(String(nextDependency.dependencyId), rowIndex);
    processState.process.sameProcessDependencies.push(nextDependency);
    markTraceStreamMutation(state);
    return;
  }
  delete nextDependency.dependencyRef;
  processState.process.sameProcessDependencies[existingRowIndex] = nextDependency;
  markTraceStreamMutation(state);
}

/**
 * Append one cross-process dependency only when its dependency id has not been seen before.
 */
function appendTraceStreamCrossProcessDependency(
  state: TraceStreamSessionState,
  dependency: TraceCrossProcessDependency,
): void {
  if (state.crossProcessDependencyIndexById.has(String(dependency.dependencyId))) {
    return;
  }
  if (!tryRetainTraceStreamRow(state, 'dependencyCount', state.budgetLimits.maxDependencies)) {
    return;
  }
  const nextDependency = cloneTraceCrossProcessDependency(dependency);
  const rowIndex = state.crossProcessDependencies.length;
  nextDependency.dependencyRef = encodeCrossProcessDependencyRef(rowIndex);
  state.crossProcessDependencyIndexById.set(String(nextDependency.dependencyId), rowIndex);
  state.crossProcessDependencies.push(nextDependency);
  markTraceStreamMutation(state);
}

/**
 * Upsert one cross-process dependency keyed by its stable dependency id.
 */
function upsertTraceStreamCrossProcessDependency(
  state: TraceStreamSessionState,
  dependency: TraceCrossProcessDependency,
): void {
  const existingRowIndex = state.crossProcessDependencyIndexById.get(
    String(dependency.dependencyId),
  );
  const nextDependency = cloneTraceCrossProcessDependency(dependency);
  if (existingRowIndex == null) {
    if (!tryRetainTraceStreamRow(state, 'dependencyCount', state.budgetLimits.maxDependencies)) {
      return;
    }
    const rowIndex = state.crossProcessDependencies.length;
    nextDependency.dependencyRef = encodeCrossProcessDependencyRef(rowIndex);
    state.crossProcessDependencyIndexById.set(String(nextDependency.dependencyId), rowIndex);
    state.crossProcessDependencies.push(nextDependency);
    markTraceStreamMutation(state);
    return;
  }
  nextDependency.dependencyRef = state.crossProcessDependencies[existingRowIndex]?.dependencyRef;
  state.crossProcessDependencies[existingRowIndex] = nextDependency;
  markTraceStreamMutation(state);
}

/**
 * Append one instant only when its instant id has not been seen before.
 */
function appendTraceStreamInstant(
  state: TraceStreamSessionState,
  instantUpdate: TraceStreamInstantUpdate,
): void {
  const processState = ensureTraceStreamProcessState(state, instantUpdate.processId);
  if (!processState) {
    state.droppedCounts.instantCount += 1;
    return;
  }
  if (processState.instantIndexById.has(String(instantUpdate.instant.instantId))) {
    return;
  }
  if (!tryRetainTraceStreamRow(state, 'instantCount', state.budgetLimits.maxInstants)) {
    return;
  }
  const nextInstant = cloneTraceInstant(instantUpdate.instant);
  const rowIndex = processState.process.instants.length;
  processState.instantIndexById.set(String(nextInstant.instantId), rowIndex);
  processState.process.instants.push(nextInstant);
  processState.process.instantMap[String(nextInstant.instantId)] = nextInstant;
  markTraceStreamMutation(state);
}

/**
 * Upsert one instant keyed by its stable instant id.
 */
function upsertTraceStreamInstant(
  state: TraceStreamSessionState,
  instantUpdate: TraceStreamInstantUpdate,
): void {
  const processState = ensureTraceStreamProcessState(state, instantUpdate.processId);
  if (!processState) {
    state.droppedCounts.instantCount += 1;
    return;
  }
  const existingRowIndex = processState.instantIndexById.get(
    String(instantUpdate.instant.instantId),
  );
  const nextInstant = cloneTraceInstant(instantUpdate.instant);
  if (existingRowIndex == null) {
    if (!tryRetainTraceStreamRow(state, 'instantCount', state.budgetLimits.maxInstants)) {
      return;
    }
    const rowIndex = processState.process.instants.length;
    processState.instantIndexById.set(String(nextInstant.instantId), rowIndex);
    processState.process.instants.push(nextInstant);
  } else {
    processState.process.instants[existingRowIndex] = nextInstant;
  }
  processState.process.instantMap[String(nextInstant.instantId)] = nextInstant;
  markTraceStreamMutation(state);
}

/**
 * Append one counter only when its counter id has not been seen before.
 */
function appendTraceStreamCounter(
  state: TraceStreamSessionState,
  counterUpdate: TraceStreamCounterUpdate,
): void {
  const processState = ensureTraceStreamProcessState(state, counterUpdate.processId);
  if (!processState) {
    state.droppedCounts.counterCount += 1;
    return;
  }
  if (processState.counterIndexById.has(String(counterUpdate.counter.counterId))) {
    return;
  }
  if (!tryRetainTraceStreamRow(state, 'counterCount', state.budgetLimits.maxCounters)) {
    return;
  }
  const nextCounter = cloneTraceCounter(counterUpdate.counter);
  const rowIndex = processState.process.counters.length;
  processState.counterIndexById.set(String(nextCounter.counterId), rowIndex);
  processState.process.counters.push(nextCounter);
  processState.process.counterMap[String(nextCounter.counterId)] = nextCounter;
  markTraceStreamMutation(state);
}

/**
 * Upsert one counter keyed by its stable counter id.
 */
function upsertTraceStreamCounter(
  state: TraceStreamSessionState,
  counterUpdate: TraceStreamCounterUpdate,
): void {
  const processState = ensureTraceStreamProcessState(state, counterUpdate.processId);
  if (!processState) {
    state.droppedCounts.counterCount += 1;
    return;
  }
  const existingRowIndex = processState.counterIndexById.get(
    String(counterUpdate.counter.counterId),
  );
  const nextCounter = cloneTraceCounter(counterUpdate.counter);
  if (existingRowIndex == null) {
    if (!tryRetainTraceStreamRow(state, 'counterCount', state.budgetLimits.maxCounters)) {
      return;
    }
    const rowIndex = processState.process.counters.length;
    processState.counterIndexById.set(String(nextCounter.counterId), rowIndex);
    processState.process.counters.push(nextCounter);
  } else {
    processState.process.counters[existingRowIndex] = nextCounter;
  }
  processState.process.counterMap[String(nextCounter.counterId)] = nextCounter;
  markTraceStreamMutation(state);
}

/**
 * Append one graph-global event only when its event id has not been seen before.
 */
function appendTraceStreamEvent(state: TraceStreamSessionState, event: TraceEvent): void {
  if (state.eventIndexById.has(String(event.eventId))) {
    return;
  }
  if (!tryRetainTraceStreamRow(state, 'eventCount', state.budgetLimits.maxEvents)) {
    return;
  }
  const nextEvent = cloneTraceEvent(event);
  const rowIndex = state.events.length;
  state.eventIndexById.set(String(nextEvent.eventId), rowIndex);
  state.events.push(nextEvent);
  markTraceStreamMutation(state);
}

/**
 * Upsert one graph-global event keyed by its stable event id.
 */
function upsertTraceStreamEvent(state: TraceStreamSessionState, event: TraceEvent): void {
  const existingRowIndex = state.eventIndexById.get(String(event.eventId));
  const nextEvent = cloneTraceEvent(event);
  if (existingRowIndex == null) {
    if (!tryRetainTraceStreamRow(state, 'eventCount', state.budgetLimits.maxEvents)) {
      return;
    }
    const rowIndex = state.events.length;
    state.eventIndexById.set(String(nextEvent.eventId), rowIndex);
    state.events.push(nextEvent);
    markTraceStreamMutation(state);
    return;
  }
  state.events[existingRowIndex] = nextEvent;
  markTraceStreamMutation(state);
}

/**
 * Ensure mutable state exists for one process id.
 */
function ensureTraceStreamProcessState(
  state: TraceStreamSessionState,
  processId: string,
): MutableProcessState | null {
  const existing = state.processesById.get(processId);
  if (existing) {
    return existing;
  }
  if (state.retainedCounts.processCount >= state.budgetLimits.maxProcesses) {
    return null;
  }
  return upsertTraceStreamProcess(state, {
    processId: processId,
    name: processId,
  });
}

/**
 * Convert mutable process state into one immutable published process snapshot.
 */
function materializeTraceStreamProcess(processState: MutableProcessState): TraceProcess {
  const process = cloneTraceProcess(processState.process);
  process.rankNum = processState.rankNum;
  process.threadMap = Object.fromEntries(
    process.threads.map((thread) => [String(thread.threadId), thread]),
  );
  process.spans = process.spans.map((block, rowIndex) => ({
    ...cloneTraceSpan(block),
    spanRef: encodeSpanRef(processState.rankNum, rowIndex),
    processName: block.processName || process.name,
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
  }));
  process.spanMap = Object.fromEntries(process.spans.map((block) => [String(block.spanId), block]));
  process.sameProcessDependencies = process.sameProcessDependencies.map((dependency) => {
    const clonedDependency = cloneTraceSameProcessDependency(dependency);
    delete clonedDependency.dependencyRef;
    clonedDependency.startSpanRef = process.spanMap[String(clonedDependency.startSpanId)]?.spanRef;
    clonedDependency.endSpanRef = process.spanMap[String(clonedDependency.endSpanId)]?.spanRef;
    return clonedDependency;
  });
  process.sameProcessDependencies.forEach((dependency) => {
    const startBlock = process.spanMap[String(dependency.startSpanId)];
    const endBlock = process.spanMap[String(dependency.endSpanId)];
    if (startBlock) {
      startBlock.sameProcessDependencyIds.push(dependency.dependencyId);
      startBlock.sameProcessDependencies.push(dependency);
    }
    if (endBlock) {
      endBlock.sameProcessDependencyIds.push(dependency.dependencyId);
      endBlock.sameProcessDependencies.push(dependency);
    }
  });
  process.instantMap = Object.fromEntries(
    process.instants.map((instant) => [String(instant.instantId), instant]),
  );
  process.threadInstantMap = buildTraceStreamItemsByThread(process.instants, 'threadId');
  process.counterMap = Object.fromEntries(
    process.counters.map((counter) => [String(counter.counterId), counter]),
  );
  process.threadCounterMap = buildTraceStreamItemsByThread(process.counters, 'threadId');
  for (const thread of process.threads) {
    const threadId = String(thread.threadId);
    if (!Object.hasOwn(Object.prototype, threadId)) {
      continue;
    }
    // Sparse public owner maps remain ordinary objects, but prototype-shaped thread ids must own
    // empty buckets so downstream direct lookups never mistake inherited properties for arrays.
    for (const groupedItems of [process.threadInstantMap, process.threadCounterMap]) {
      if (!Object.hasOwn(groupedItems, threadId)) {
        Object.defineProperty(groupedItems, threadId, {
          configurable: true,
          enumerable: true,
          value: [],
          writable: true,
        });
      }
    }
  }
  return process;
}

/**
 * Convert mutable cross-process dependencies into immutable published cross-process dependencies with stable refs.
 */
function materializeTraceStreamCrossProcessDependencies(
  state: TraceStreamSessionState,
  processes: readonly TraceProcess[],
): TraceCrossProcessDependency[] {
  const processByRankNum = new Map(processes.map((process) => [process.rankNum, process] as const));
  const spanByRef = new Map<SpanRef, TraceSpan>();
  processes.forEach((process) => {
    process.spans.forEach((block) => {
      if (block.spanRef != null) {
        spanByRef.set(block.spanRef, block);
      }
    });
  });
  /** Resolves one streamed cross-process-dependency endpoint by exact ref or its declared process row. */
  const getEndpointSpan = (params: {
    /** Exact streamed endpoint span ref when the dependency already carries one. */
    spanRef: SpanRef | undefined;
    /** Declared endpoint process rank used for process-scoped id fallback before refs exist. */
    rankNum: number;
    /** Process-scoped endpoint span id used before the dependency carries a span ref. */
    spanId: TraceSpan['spanId'];
  }): TraceSpan | null => {
    if (params.spanRef != null) {
      return spanByRef.get(params.spanRef) ?? null;
    }
    return processByRankNum.get(params.rankNum)?.spanMap[String(params.spanId)] ?? null;
  };
  return state.crossProcessDependencies.map((dependency, dependencyIndex) => {
    const clonedDependency = cloneTraceCrossProcessDependency(dependency);
    clonedDependency.dependencyRef = encodeCrossProcessDependencyRef(dependencyIndex);
    clonedDependency.startSpanRef = getEndpointSpan({
      spanRef: clonedDependency.startSpanRef,
      rankNum: clonedDependency.startRankNum,
      spanId: clonedDependency.startSpanId,
    })?.spanRef;
    clonedDependency.endSpanRef = getEndpointSpan({
      spanRef: clonedDependency.endSpanRef,
      rankNum: clonedDependency.endRankNum,
      spanId: clonedDependency.endSpanId,
    })?.spanRef;
    return clonedDependency;
  });
}

/**
 * Build an event table from immutable graph-global events.
 */
function buildTraceStreamEventTable(events: readonly TraceEvent[]) {
  return buildArrowTraceEventTableFromRows(
    events.map((event) => ({
      eventId: String(event.eventId),
      name: event.name,
      atTimeMs: event.atTimeMs,
      userDataJson: JSON.stringify(event.userData ?? null),
    })),
  );
}

/**
 * Normalize the configured publish interval.
 */
function normalizePublishIntervalMs(publishIntervalMs: number | undefined): number {
  if (publishIntervalMs == null || !Number.isFinite(publishIntervalMs) || publishIntervalMs < 0) {
    return 100;
  }
  return Math.max(0, Math.floor(publishIntervalMs));
}

/**
 * Throw when callers use a session after it has been closed.
 */
function assertTraceStreamSessionOpen(state: TraceStreamSessionState): void {
  if (state.closed) {
    throw new Error('TraceStreamSession has already been closed.');
  }
}

/**
 * Create one empty mutable process state.
 */
function createMutableProcessState(
  processId: string,
  rankNum: number,
  process: TraceProcess,
): MutableProcessState {
  // Replacement snapshots clone their thread array but intentionally clear compatibility maps.
  // Rehydrate the existing owner map once, keeping the first duplicate selected by legacy upserts.
  for (const thread of process.threads) {
    const threadId = String(thread.threadId);
    if (!Object.hasOwn(process.threadMap, threadId)) {
      setTraceStreamThreadMapEntry(process.threadMap, threadId, thread);
    }
  }

  return {
    processId,
    rankNum,
    process,
    blockIndexById: new Map(
      process.spans.map((block, index) => [String(block.spanId), index] as const),
    ),
    sameProcessDependencyIndexById: new Map(
      process.sameProcessDependencies.map(
        (dependency, index) => [String(dependency.dependencyId), index] as const,
      ),
    ),
    instantIndexById: new Map(
      process.instants.map((instant, index) => [String(instant.instantId), index] as const),
    ),
    counterIndexById: new Map(
      process.counters.map((counter, index) => [String(counter.counterId), index] as const),
    ),
  };
}

/** Stores one process-owned thread without letting prototype-shaped ids mutate its owner map. */
function setTraceStreamThreadMapEntry(
  threadMap: Record<string, TraceThread>,
  threadId: string,
  thread: TraceThread,
): void {
  if (threadId === '__proto__') {
    Object.defineProperty(threadMap, threadId, {
      configurable: true,
      enumerable: true,
      value: thread,
      writable: true,
    });
    return;
  }
  threadMap[threadId] = thread;
}

/**
 * Create one empty compatibility process used as mutable backing state for streamed updates.
 */
function createEmptyTraceProcess(
  processUpdate: TraceStreamProcessUpsert,
  rankNum: number,
): TraceProcess {
  return {
    type: 'trace-process',
    processId: processUpdate.processId,
    name: processUpdate.name,
    tags: processUpdate.tags,
    rankNum,
    stepNum: processUpdate.stepNum ?? 0,
    threads: [],
    threadMap: {},
    spans: [],
    spanMap: {},
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
    userData: processUpdate.userData,
  };
}

/**
 * Clone one process object deeply enough for safe mutable session updates.
 */
function cloneTraceProcess(process: TraceProcess): TraceProcess {
  return {
    ...process,
    threads: process.threads.map(cloneTraceThread),
    threadMap: {},
    spans: process.spans.map(cloneTraceSpan),
    spanMap: {},
    instants: process.instants.map(cloneTraceInstant),
    instantMap: {},
    threadInstantMap: {},
    counters: process.counters.map(cloneTraceCounter),
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: process.sameProcessDependencies.map(cloneTraceSameProcessDependency),
    remoteDependencies: process.remoteDependencies.map((dependency) => ({ ...dependency })),
    userData: cloneUserData(process.userData),
  };
}

/**
 * Clone one thread object.
 */
function cloneTraceThread(thread: TraceThread): TraceThread {
  return {
    ...thread,
    userData: cloneUserData(thread.userData),
  };
}

/**
 * Clone one span object.
 */
function cloneTraceSpan(block: TraceSpan): TraceSpan {
  return {
    ...block,
    timings: Object.fromEntries(
      Object.entries(block.timings).map(([timingKey, timing]) => [timingKey, { ...timing }]),
    ),
    keywords: block.keywords ? [...block.keywords] : undefined,
    sameProcessDependencyIds: [...block.sameProcessDependencyIds],
    sameProcessDependencies: [...block.sameProcessDependencies],
    crossProcessDependencyEndpoints: block.crossProcessDependencyEndpoints.map((endpoint) => ({
      ...endpoint,
      userData: cloneUserData(endpoint.userData),
    })),
    userData: cloneUserData(block.userData),
  };
}

/**
 * Clone one same-process dependency object.
 */
function cloneTraceSameProcessDependency(
  dependency: TraceSameProcessDependency,
): TraceSameProcessDependency {
  return {
    ...dependency,
    keywords: new Set([...dependency.keywords]),
    userData: cloneUserData(dependency.userData),
  };
}

/**
 * Clone one cross-process dependency object.
 */
function cloneTraceCrossProcessDependency(
  dependency: TraceCrossProcessDependency,
): TraceCrossProcessDependency {
  return {
    ...dependency,
    keywords: new Set([...dependency.keywords]),
    userData: cloneUserData(dependency.userData),
  };
}

/**
 * Clone one instant object.
 */
function cloneTraceInstant(instant: TraceInstant): TraceInstant {
  return {
    ...instant,
    userData: cloneUserData(instant.userData),
  };
}

/**
 * Clone one counter object.
 */
function cloneTraceCounter(counter: TraceCounter): TraceCounter {
  return {
    ...counter,
    series: { ...counter.series },
    userData: cloneUserData(counter.userData),
  };
}

/**
 * Clone one graph-global event object.
 */
function cloneTraceEvent(event: TraceEvent): TraceEvent {
  return {
    ...event,
    userData: cloneUserData(event.userData),
  };
}

/**
 * Group thread-owned items by their stream id.
 */
function buildTraceStreamItemsByThread<
  ItemT extends {
    threadId: string;
  },
>(items: readonly ItemT[], threadIdKey: 'threadId'): Record<string, ItemT[]> {
  const groupedItems: Record<string, ItemT[]> = {};
  for (const item of items) {
    const threadId = String(item[threadIdKey]);
    let threadItems = Object.hasOwn(groupedItems, threadId) ? groupedItems[threadId] : undefined;
    if (!threadItems) {
      threadItems = [];
      Object.defineProperty(groupedItems, threadId, {
        configurable: true,
        enumerable: true,
        value: threadItems,
        writable: true,
      });
    }
    // Each group is owned by this unpublished snapshot, so appending cannot mutate older snapshots.
    threadItems.push(item);
  }
  return groupedItems;
}

/**
 * Clone app-owned metadata objects shallowly.
 */
function cloneUserData(
  userData: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  return userData ? { ...userData } : undefined;
}

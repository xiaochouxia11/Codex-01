import { COLORS_LIST } from './trace-style/color-palette';
import { brand, getPrimaryTiming } from './trace-graph/trace-types';

import type { ChromeTraceEventSchema } from './loaders/chrome-trace-loader/chrome-trace-schema';
import type {
  ChromeTraceProcessColorOptions,
  ChromeTraceProcessColorSeed,
} from './trace-chrome/build-trace-graph-from-chrome-trace';
import type {
  TraceCounter,
  TraceCrossProcessDependency,
  TraceDependency,
  TraceInstant,
  TraceSameProcessDependency,
  TraceSpan,
  TraceThread,
} from './trace-graph/trace-types';
import type { TraceDeckColor } from './trace-style/trace-color-scheme';
import type {
  TraceStreamChunk,
  TraceStreamCounterUpdate,
  TraceStreamInstantUpdate,
  TraceStreamProcessUpsert,
  TraceStreamSameProcessDependencyUpdate,
  TraceStreamSpanUpdate,
  TraceStreamThreadUpsert,
} from './trace-stream-session';

const DEFAULT_TIME_UNIT_TO_MS = 1 / 1000;
/** Default completed-span-anchor limit used to correlate later Chrome flow events. */
export const MAX_CHROME_TRACE_RETAINED_SPAN_INTERVALS = 16_384;
const TIME_UNIT_TO_MS: Readonly<Record<string, number>> = {
  ns: 1 / 1_000_000,
  nanoseconds: 1 / 1_000_000,
  μs: 1 / 1000,
  µs: 1 / 1000,
  us: 1 / 1000,
  microseconds: 1 / 1000,
  ms: 1,
  milliseconds: 1,
  s: 1000,
  seconds: 1000,
};

/** Finite retained-state limits for one incremental Chrome Trace parser. */
export type ChromeTraceIncrementalParserBudgetLimits = {
  /** Maximum first-seen Chrome processes retained by the parser. */
  readonly maxProcesses: number;
  /** Maximum first-seen Chrome process/thread tracks retained by the parser. */
  readonly maxThreads: number;
  /** Maximum unmatched `B` duration events retained across all tracks. */
  readonly maxPendingBeginSpans: number;
  /** Maximum completed span intervals retained to anchor later flow events. */
  readonly maxRetainedSpanIntervals: number;
  /** Maximum active latest-flow points retained across distinct flow keys. */
  readonly maxRetainedFlowAnchors: number;
  /** Maximum flow edges waiting for open duration anchors to close. */
  readonly maxPendingFlowEdges: number;
};

/** Observable retained-state policy state for one incremental Chrome parser. */
export type ChromeTraceIncrementalParserBudgetState = 'within-budget' | 'degraded';

/** Conservative finite defaults for parser-only state that is not owned by the stream session. */
export const DEFAULT_CHROME_TRACE_INCREMENTAL_PARSER_BUDGET_LIMITS: Readonly<ChromeTraceIncrementalParserBudgetLimits> =
  Object.freeze({
    maxProcesses: 4_096,
    maxThreads: 65_536,
    maxPendingBeginSpans: 100_000,
    maxRetainedSpanIntervals: MAX_CHROME_TRACE_RETAINED_SPAN_INTERVALS,
    maxRetainedFlowAnchors: 250_000,
    maxPendingFlowEdges: 250_000,
  });

/** Options for creating one stateful Chrome Trace delta parser. */
export type ChromeTraceIncrementalParserOptions = {
  /** Human-readable trace name copied to emitted chunks. */
  readonly name?: string;
  /** Chrome Trace display time unit used to convert event timestamps to milliseconds. */
  readonly displayTimeUnit?: string;
  /** Dependency wait-time convention used for emitted flow edges. */
  readonly waitMode?: TraceDependency['waitMode'];
  /** Optional deterministic process colors. */
  readonly processColors?: ChromeTraceProcessColorOptions;
  /** Partial retained-state budget overriding conservative finite defaults. */
  readonly budget?: Partial<ChromeTraceIncrementalParserBudgetLimits>;
};

/** Bounded diagnostics for a stateful Chrome Trace delta parser. */
export type ChromeTraceIncrementalParserDiagnostics = {
  /** Total source events consumed since parser creation. */
  readonly sourceEventCount: number;
  /** Total spans emitted across all flushed chunks. */
  readonly emittedSpanCount: number;
  /** Total dependencies emitted across all flushed chunks. */
  readonly emittedDependencyCount: number;
  /** Unmatched begin events retained until a corresponding end event arrives. */
  readonly pendingBeginSpanCount: number;
  /** Latest flow anchors retained per stable flow key. */
  readonly retainedFlowAnchorCount: number;
  /** Compact completed-span intervals retained to resolve later flow anchors. */
  readonly retainedSpanIntervalCount: number;
  /** Completed-span intervals omitted or evicted by the bounded correlation limit. */
  readonly evictedSpanIntervalCount: number;
  /** Deferred flow edges waiting for one or both enclosing spans to finish. */
  readonly pendingFlowEdgeCount: number;
  /** First observed non-metadata source time in milliseconds, used as the stable live origin. */
  readonly sourceTimeOriginMs: number | null;
  /** Number of retained process owners. */
  readonly retainedProcessCount: number;
  /** Number of retained process/thread tracks. */
  readonly retainedThreadCount: number;
  /** Current parser budget state. */
  readonly budgetState: ChromeTraceIncrementalParserBudgetState;
  /** Resolved immutable retained-state limits. */
  readonly budgetLimits: Readonly<ChromeTraceIncrementalParserBudgetLimits>;
  /** Begin-duration events omitted after the pending-begin limit was reached. */
  readonly droppedBeginSpanCount: number;
  /** Flow points omitted after the active-flow limit was reached. */
  readonly droppedFlowAnchorCount: number;
  /** Flow edges omitted after the deferred-edge limit was reached. */
  readonly droppedFlowEdgeCount: number;
  /** Flow edges not emitted because one or both points had no enclosing span. */
  readonly unanchoredFlowEdgeCount: number;
  /** Source events omitted because their process or thread metadata exceeded its limit. */
  readonly droppedOwnerEventCount: number;
};

/** Stateful parser that lowers Chrome events into normalized incremental traces.gl chunks. */
export type ChromeTraceIncrementalParser = {
  /** Consumes source events without retaining their raw payloads. */
  push: (events: ReadonlyArray<ChromeTraceEventSchema>) => void;
  /** Emits accumulated append/upsert operations, or `null` when no visible state changed. */
  flush: () => TraceStreamChunk | null;
  /** Reads bounded parser diagnostics without exposing retained event data. */
  getDiagnostics: () => ChromeTraceIncrementalParserDiagnostics;
  /** Updates the display time unit before the first non-metadata event; repeating it is safe. */
  setDisplayTimeUnit: (displayTimeUnit: string | undefined) => void;
};

/**
 * Creates a stateful Chrome Trace parser that emits deltas instead of reparsing prior events.
 *
 * The parser retains only open duration stacks, the latest point per flow, deferred flow edges,
 * and compact span intervals needed to resolve future flow points. Raw source events and previous
 * output chunks are never retained.
 */
export function createChromeTraceIncrementalParser(
  options: ChromeTraceIncrementalParserOptions = {},
): ChromeTraceIncrementalParser {
  const state = createChromeTraceIncrementalParserState(options);
  return {
    push: (events) => {
      events.forEach((event) => consumeChromeTraceEvent(state, event));
    },
    flush: () => flushChromeTraceIncrementalParser(state),
    getDiagnostics: () => getChromeTraceIncrementalParserDiagnostics(state),
    setDisplayTimeUnit: (displayTimeUnit) => {
      const nextTimeUnitToMs = getTimeUnitToMs(displayTimeUnit);
      if (state.timeOriginMs != null && nextTimeUnitToMs !== state.timeUnitToMs) {
        throw new Error('Chrome Trace display time unit cannot change after live events begin.');
      }
      state.timeUnitToMs = nextTimeUnitToMs;
    },
  };
}

type ChromeTraceBeginSpan = {
  /** Source-level identifier retained without the source event payload. */
  readonly sourceSpanId: string;
  /** Stable Chrome process/thread track identifier. */
  readonly trackId: string;
  /** Process that owns the open duration. */
  readonly processId: string;
  /** Duration event name. */
  readonly name: string;
  /** Unshifted source start time in milliseconds. */
  readonly sourceStartTimeMs: number;
  /** Start time relative to the stable live origin. */
  readonly startTimeMs: number;
  /** Optional Chrome category attached to the begin event. */
  readonly category?: string;
  /** Optional deterministic render color. */
  readonly color?: TraceDeckColor;
  /** User payload retained only until the matching end event. */
  readonly userData?: Record<string, unknown>;
  /** Completed anchor assigned when the matching end event arrives. */
  completedAnchor: ChromeTraceSpanAnchor | null;
};

type ChromeTraceSpanAnchor = {
  /** Stable Chrome process/thread track identifier used for bounded eviction. */
  readonly trackId: string;
  /** Stable completed span identifier. */
  readonly spanId: TraceSpan['spanId'];
  /** Process that owns the completed span. */
  readonly processId: string;
  /** First-seen process rank used for cross-process dependencies. */
  readonly rankNum: number;
  /** Normalized completed span start time. */
  readonly startTimeMs: number;
  /** Normalized completed span end time. */
  readonly endTimeMs: number;
};

type ChromeTraceSpanAnchorBucket = {
  /** Append-only anchors, including a bounded stale prefix awaiting compaction. */
  anchors: ChromeTraceSpanAnchor[];
  /** First anchor in `anchors` that remains available for correlation. */
  firstRetainedIndex: number;
};

type ChromeTraceFlowPoint = {
  /** Stable scoped Chrome flow key. */
  readonly key: string;
  /** Track on which the flow point occurred. */
  readonly trackId: string;
  /** Flow time relative to the stable live origin. */
  readonly atTimeMs: number;
  /** Completed or open enclosing duration when one was available. */
  readonly anchor: ChromeTraceSpanAnchor | ChromeTraceBeginSpan | null;
};

type ChromeTracePendingFlowEdge = {
  /** Earlier point in the flow chain. */
  readonly start: ChromeTraceFlowPoint;
  /** Later point in the flow chain. */
  readonly end: ChromeTraceFlowPoint;
};

type ChromeTraceProcessState = {
  /** Stable source process identifier. */
  readonly processId: string;
  /** Stable first-seen process order. */
  readonly rankNum: number;
  /** Latest process display label. */
  name: string;
  /** Deterministic process color. */
  readonly color: TraceDeckColor | undefined;
};

type ChromeTraceThreadState = {
  /** Process that owns the thread. */
  readonly processId: string;
  /** Stable source process/thread identifier. */
  readonly trackId: string;
  /** Latest thread display label. */
  name: string;
  /** Mutable parser-owned thread metadata row. */
  readonly thread: TraceThread;
};

type PendingTraceStreamChunk = {
  /** Pending process metadata upserts. */
  processUpserts: TraceStreamProcessUpsert[];
  /** Pending thread metadata upserts. */
  threadUpserts: TraceStreamThreadUpsert[];
  /** Pending append-only span rows. */
  appendSpans: TraceStreamSpanUpdate[];
  /** Pending append-only same-process dependencies. */
  appendSameProcessDependencies: TraceStreamSameProcessDependencyUpdate[];
  /** Pending append-only cross-process dependencies. */
  appendCrossProcessDependencies: TraceCrossProcessDependency[];
  /** Pending append-only instant rows. */
  appendInstants: TraceStreamInstantUpdate[];
  /** Pending append-only counter rows. */
  appendCounters: TraceStreamCounterUpdate[];
};

type ChromeTraceIncrementalParserState = {
  /** Human-readable trace name copied to chunks. */
  readonly name: string;
  /** Active conversion multiplier from source timestamps to milliseconds. */
  timeUnitToMs: number;
  /** First observed non-metadata source time in milliseconds. */
  timeOriginMs: number | null;
  /** Dependency wait-time convention. */
  readonly waitMode: TraceDependency['waitMode'];
  /** Optional deterministic process color policy. */
  readonly processColors?: ChromeTraceProcessColorOptions;
  /** Validated finite parser-only retained-state limits. */
  readonly budgetLimits: Readonly<ChromeTraceIncrementalParserBudgetLimits>;
  /** First-seen process metadata keyed by source process id. */
  readonly processesById: Map<string, ChromeTraceProcessState>;
  /** First-seen thread metadata keyed by process/thread track id. */
  readonly threadsByTrackId: Map<string, ChromeTraceThreadState>;
  /** Unmatched duration stacks keyed by track id. */
  readonly beginStacksByTrackId: Map<string, ChromeTraceBeginSpan[]>;
  /** Compact retained completed-span intervals keyed by track id. */
  readonly spanIntervalsByTrackId: Map<string, ChromeTraceSpanAnchorBucket>;
  /** Budget-sized global FIFO ring used to evict the oldest completed-span anchor. */
  readonly spanAnchorEvictionRing: Array<ChromeTraceSpanAnchor | undefined>;
  /** Ring slot that receives the next completed-span anchor. */
  nextSpanAnchorEvictionIndex: number;
  /** Number of completed-span anchors currently retained for flow correlation. */
  retainedSpanIntervalCount: number;
  /** Total completed-span anchors evicted from the bounded correlation index. */
  evictedSpanIntervalCount: number;
  /** Dropped nested begin depths retained per known track so later end events stay balanced. */
  readonly droppedBeginDepthByTrackId: Map<string, number>;
  /** Latest flow point retained for each active flow chain. */
  readonly latestFlowPointByKey: Map<string, ChromeTraceFlowPoint>;
  /** Flow edges waiting for open duration anchors to finish. */
  pendingFlowEdges: ChromeTracePendingFlowEdge[];
  /** Visible normalized operations accumulated since the prior flush. */
  pending: PendingTraceStreamChunk;
  /** Total raw source events consumed. */
  sourceEventCount: number;
  /** Total normalized spans emitted. */
  emittedSpanCount: number;
  /** Total normalized dependencies emitted. */
  emittedDependencyCount: number;
  /** Exact unmatched begin durations currently retained. */
  pendingBeginSpanCount: number;
  /** Begin-duration events omitted by the pending-begin limit. */
  droppedBeginSpanCount: number;
  /** Flow anchors omitted by the active-flow limit. */
  droppedFlowAnchorCount: number;
  /** Deferred flow edges omitted by the pending-edge limit. */
  droppedFlowEdgeCount: number;
  /** Flow edges not emitted because one or both points had no enclosing span. */
  unanchoredFlowEdgeCount: number;
  /** Source events omitted because their owner metadata exceeded its limit. */
  droppedOwnerEventCount: number;
};

/** Creates mutable parser state without allocating any trace rows. */
function createChromeTraceIncrementalParserState(
  options: ChromeTraceIncrementalParserOptions,
): ChromeTraceIncrementalParserState {
  const budgetLimits = resolveChromeTraceIncrementalParserBudgetLimits(options.budget);
  return {
    name: options.name ?? 'Chrome Trace Live Stream',
    timeUnitToMs: getTimeUnitToMs(options.displayTimeUnit),
    timeOriginMs: null,
    waitMode: options.waitMode ?? 'end-to-start',
    processColors: options.processColors,
    budgetLimits,
    processesById: new Map(),
    threadsByTrackId: new Map(),
    beginStacksByTrackId: new Map(),
    droppedBeginDepthByTrackId: new Map(),
    spanIntervalsByTrackId: new Map(),
    spanAnchorEvictionRing: [],
    nextSpanAnchorEvictionIndex: 0,
    retainedSpanIntervalCount: 0,
    evictedSpanIntervalCount: 0,
    latestFlowPointByKey: new Map(),
    pendingFlowEdges: [],
    pending: createPendingTraceStreamChunk(),
    sourceEventCount: 0,
    emittedSpanCount: 0,
    emittedDependencyCount: 0,
    pendingBeginSpanCount: 0,
    droppedBeginSpanCount: 0,
    droppedFlowAnchorCount: 0,
    droppedFlowEdgeCount: 0,
    unanchoredFlowEdgeCount: 0,
    droppedOwnerEventCount: 0,
  };
}

/** Creates one empty mutable output accumulator. */
function createPendingTraceStreamChunk(): PendingTraceStreamChunk {
  return {
    processUpserts: [],
    threadUpserts: [],
    appendSpans: [],
    appendSameProcessDependencies: [],
    appendCrossProcessDependencies: [],
    appendInstants: [],
    appendCounters: [],
  };
}

/** Consumes one Chrome event into compact parser state and pending normalized operations. */
function consumeChromeTraceEvent(
  state: ChromeTraceIncrementalParserState,
  event: ChromeTraceEventSchema,
): void {
  state.sourceEventCount += 1;
  const processId = String(event.pid);
  const tid = String(event.tid);
  const trackId = `${processId}:${tid}`;
  const process = ensureChromeTraceProcess(state, processId);
  if (!process) {
    state.droppedOwnerEventCount += 1;
    return;
  }
  if (event.ph === 'M' && event.name === 'process_name') {
    applyChromeTraceProcessMetadata(state, process, event);
    return;
  }
  const thread = ensureChromeTraceThread(state, process, tid, trackId);
  if (!thread) {
    state.droppedOwnerEventCount += 1;
    return;
  }
  const eventTimestamp = typeof event.ts === 'number' ? event.ts : event.ph === 'M' ? 0 : null;
  if (eventTimestamp == null) {
    return;
  }
  const sourceTimeMs = eventTimestamp * state.timeUnitToMs;
  if (event.ph !== 'M' && state.timeOriginMs == null) {
    state.timeOriginMs = sourceTimeMs;
  }
  const atTimeMs = sourceTimeMs - (state.timeOriginMs ?? sourceTimeMs);
  const color = colorForCategory(event.cat);

  switch (event.ph) {
    case 'X':
      if (typeof event.dur === 'number') {
        appendCompleteChromeTraceSpan(
          state,
          process,
          thread,
          event,
          eventTimestamp,
          sourceTimeMs,
          atTimeMs,
          event.dur * state.timeUnitToMs,
          color,
        );
      }
      break;
    case 'B':
      appendChromeTraceBeginSpan(
        state,
        process,
        thread,
        event,
        eventTimestamp,
        sourceTimeMs,
        atTimeMs,
        color,
      );
      break;
    case 'E':
      closeChromeTraceBeginSpan(state, trackId, sourceTimeMs, atTimeMs, color);
      break;
    case 'i':
    case 'I':
      appendChromeTraceInstant(
        state,
        process,
        thread,
        event,
        eventTimestamp,
        sourceTimeMs,
        atTimeMs,
        color,
      );
      break;
    case 'C':
      appendChromeTraceCounter(
        state,
        process,
        thread,
        event,
        eventTimestamp,
        sourceTimeMs,
        atTimeMs,
        color,
      );
      break;
    case 's':
    case 't':
    case 'f':
      appendChromeTraceFlowPoint(state, event, trackId, atTimeMs);
      break;
    case 'M':
      applyChromeTraceThreadMetadata(state, thread, event);
      break;
    default:
      break;
  }
}

/** Ensures stable first-seen process ownership and emits its initial metadata. */
function ensureChromeTraceProcess(
  state: ChromeTraceIncrementalParserState,
  processId: string,
): ChromeTraceProcessState | null {
  const existing = state.processesById.get(processId);
  if (existing) {
    return existing;
  }
  if (state.processesById.size >= state.budgetLimits.maxProcesses) {
    return null;
  }
  const rankNum = state.processesById.size;
  const process: ChromeTraceProcessState = {
    processId,
    rankNum,
    name: processId,
    color: resolveProcessColor(processId, processId, rankNum, state.processColors),
  };
  state.processesById.set(processId, process);
  state.pending.processUpserts.push(buildProcessUpsert(process));
  return process;
}

/** Ensures stable first-seen thread ownership and emits its initial metadata. */
function ensureChromeTraceThread(
  state: ChromeTraceIncrementalParserState,
  process: ChromeTraceProcessState,
  tid: string,
  trackId: string,
): ChromeTraceThreadState | null {
  const existing = state.threadsByTrackId.get(trackId);
  if (existing) {
    return existing;
  }
  if (state.threadsByTrackId.size >= state.budgetLimits.maxThreads) {
    return null;
  }
  const name = /^[0-9]+$/.test(tid) ? `Thread ${tid}` : tid;
  const thread: TraceThread = {
    type: 'trace-thread',
    name,
    threadId: brand<'stream', string>(`stream:${trackId}`),
    processId: process.processId,
    userData: {
      pid: process.processId,
      tid,
      color: process.color,
      rankColor: process.color,
      processColor: process.color,
      laneCollapseMode: 'top-only',
    },
  };
  const threadState: ChromeTraceThreadState = {
    processId: process.processId,
    trackId,
    name,
    thread,
  };
  state.threadsByTrackId.set(trackId, threadState);
  state.pending.threadUpserts.push({ processId: process.processId, thread });
  return threadState;
}

/** Builds one process metadata upsert from stable parser-owned state. */
function buildProcessUpsert(process: ChromeTraceProcessState): TraceStreamProcessUpsert {
  return {
    processId: process.processId,
    name: process.name,
    rankNum: process.rankNum,
    stepNum: 0,
    userData: {
      color: process.color,
      pid: process.processId,
      label: process.name,
    },
  };
}

/** Appends one complete-duration span and indexes it for later flow resolution. */
function appendCompleteChromeTraceSpan(
  state: ChromeTraceIncrementalParserState,
  process: ChromeTraceProcessState,
  thread: ChromeTraceThreadState,
  event: ChromeTraceEventSchema,
  eventTimestamp: number,
  sourceStartTimeMs: number,
  startTimeMs: number,
  durationMs: number,
  color: TraceDeckColor | undefined,
): void {
  const endTimeMs = startTimeMs + durationMs;
  const span = buildChromeTraceSpan({
    process,
    thread,
    name: event.name,
    sourceSpanId: `${thread.trackId}:${event.name}:${eventTimestamp}`,
    sourceStartTimeMs,
    sourceEndTimeMs: sourceStartTimeMs + durationMs,
    startTimeMs,
    endTimeMs,
    category: event.cat,
    color,
    userData: event.args,
  });
  state.pending.appendSpans.push({ processId: process.processId, span });
  indexChromeTraceSpanAnchor(state, thread.trackId, process, span);
}

/** Retains one begin event until its matching end event arrives. */
function appendChromeTraceBeginSpan(
  state: ChromeTraceIncrementalParserState,
  process: ChromeTraceProcessState,
  thread: ChromeTraceThreadState,
  event: ChromeTraceEventSchema,
  eventTimestamp: number,
  sourceStartTimeMs: number,
  startTimeMs: number,
  color: TraceDeckColor | undefined,
): void {
  const droppedDepth = state.droppedBeginDepthByTrackId.get(thread.trackId) ?? 0;
  if (droppedDepth > 0 || state.pendingBeginSpanCount >= state.budgetLimits.maxPendingBeginSpans) {
    state.droppedBeginSpanCount += 1;
    state.droppedBeginDepthByTrackId.set(thread.trackId, droppedDepth + 1);
    return;
  }
  const stack = state.beginStacksByTrackId.get(thread.trackId) ?? [];
  stack.push({
    sourceSpanId: `${thread.trackId}:${event.name}:${eventTimestamp}`,
    trackId: thread.trackId,
    processId: process.processId,
    name: event.name,
    sourceStartTimeMs,
    startTimeMs,
    category: event.cat,
    color,
    userData: event.args,
    completedAnchor: null,
  });
  state.beginStacksByTrackId.set(thread.trackId, stack);
  state.pendingBeginSpanCount += 1;
}

/** Completes the most recent duration begin on one track. */
function closeChromeTraceBeginSpan(
  state: ChromeTraceIncrementalParserState,
  trackId: string,
  sourceEndTimeMs: number,
  endTimeMs: number,
  fallbackColor: TraceDeckColor | undefined,
): void {
  const droppedDepth = state.droppedBeginDepthByTrackId.get(trackId) ?? 0;
  if (droppedDepth > 0) {
    if (droppedDepth === 1) {
      state.droppedBeginDepthByTrackId.delete(trackId);
    } else {
      state.droppedBeginDepthByTrackId.set(trackId, droppedDepth - 1);
    }
    return;
  }
  const stack = state.beginStacksByTrackId.get(trackId);
  const begin = stack?.pop();
  if (!begin) {
    return;
  }
  if (stack?.length === 0) {
    state.beginStacksByTrackId.delete(trackId);
  }
  state.pendingBeginSpanCount -= 1;
  const process = state.processesById.get(begin.processId);
  const thread = state.threadsByTrackId.get(trackId);
  if (!process || !thread) {
    return;
  }
  const span = buildChromeTraceSpan({
    process,
    thread,
    name: begin.name,
    sourceSpanId: begin.sourceSpanId,
    sourceStartTimeMs: begin.sourceStartTimeMs,
    sourceEndTimeMs,
    startTimeMs: begin.startTimeMs,
    endTimeMs,
    category: begin.category,
    color: begin.color ?? fallbackColor,
    userData: begin.userData,
  });
  state.pending.appendSpans.push({ processId: begin.processId, span });
  const anchor = indexChromeTraceSpanAnchor(state, trackId, process, span);
  begin.completedAnchor = anchor;
  resolvePendingChromeTraceFlowEdges(state);
}

/** Builds one normalized traces.gl span from a completed Chrome duration. */
function buildChromeTraceSpan(params: {
  /** Parser-owned process state. */
  readonly process: ChromeTraceProcessState;
  /** Parser-owned thread state. */
  readonly thread: ChromeTraceThreadState;
  /** Span display name. */
  readonly name: string;
  /** Source-level span identifier copied to user data. */
  readonly sourceSpanId: string;
  /** Unshifted source start time used for stable ids. */
  readonly sourceStartTimeMs: number;
  /** Unshifted source end time used for stable ids. */
  readonly sourceEndTimeMs: number;
  /** Start time relative to the stable live origin. */
  readonly startTimeMs: number;
  /** End time relative to the stable live origin. */
  readonly endTimeMs: number;
  /** Optional Chrome category. */
  readonly category?: string;
  /** Optional deterministic span color. */
  readonly color?: TraceDeckColor;
  /** Optional Chrome event arguments. */
  readonly userData?: Record<string, unknown>;
}): TraceSpan {
  const durationMs = Math.max(0, params.endTimeMs - params.startTimeMs);
  return {
    type: 'trace-span',
    spanId: brand<'block', string>(
      `block:${params.thread.trackId}:${params.name}:${params.sourceStartTimeMs}:${params.sourceEndTimeMs}`,
    ),
    threadId: params.thread.thread.threadId,
    processName: params.process.name,
    name: params.name,
    primaryTimingKey: 'trace',
    timings: {
      trace: {
        status: 'finished',
        startTimeMs: params.startTimeMs,
        endTimeMs: params.endTimeMs,
        durationMs,
        durationMsAsString: `${Math.round(durationMs * 100) / 100} ms`,
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
    userData: {
      ...(params.userData ?? {}),
      color: params.color ?? params.process.color,
      streamColor: params.process.color,
      rankColor: params.process.color,
      trackId: params.thread.trackId,
      spanId: params.sourceSpanId,
      pid: params.process.processId,
      tid: params.thread.trackId.slice(params.process.processId.length + 1),
      category: params.category,
    },
  };
}

/** Adds one completed span to the compact per-track interval index. */
function indexChromeTraceSpanAnchor(
  state: ChromeTraceIncrementalParserState,
  trackId: string,
  process: ChromeTraceProcessState,
  span: TraceSpan,
): ChromeTraceSpanAnchor {
  const timing = getPrimaryTiming(span);
  const anchor: ChromeTraceSpanAnchor = {
    trackId,
    spanId: span.spanId,
    processId: process.processId,
    rankNum: process.rankNum,
    startTimeMs: timing.startTimeMs,
    endTimeMs: timing.endTimeMs,
  };
  if (state.budgetLimits.maxRetainedSpanIntervals === 0) {
    state.evictedSpanIntervalCount += 1;
    return anchor;
  }
  evictOldestChromeTraceSpanAnchorIfFull(state);
  const bucket = state.spanIntervalsByTrackId.get(trackId) ?? {
    anchors: [],
    firstRetainedIndex: 0,
  };
  bucket.anchors.push(anchor);
  state.spanIntervalsByTrackId.set(trackId, bucket);
  state.spanAnchorEvictionRing[state.nextSpanAnchorEvictionIndex] = anchor;
  state.nextSpanAnchorEvictionIndex =
    (state.nextSpanAnchorEvictionIndex + 1) % state.budgetLimits.maxRetainedSpanIntervals;
  state.retainedSpanIntervalCount += 1;
  return anchor;
}

/** Evicts the globally oldest completed-span anchor once the retention ring is full. */
function evictOldestChromeTraceSpanAnchorIfFull(state: ChromeTraceIncrementalParserState): void {
  if (state.retainedSpanIntervalCount < state.budgetLimits.maxRetainedSpanIntervals) {
    return;
  }
  const oldestAnchor = state.spanAnchorEvictionRing[state.nextSpanAnchorEvictionIndex];
  if (!oldestAnchor) {
    throw new Error('Chrome Trace span-anchor eviction ring is inconsistent.');
  }
  const bucket = state.spanIntervalsByTrackId.get(oldestAnchor.trackId);
  if (!bucket || bucket.anchors[bucket.firstRetainedIndex] !== oldestAnchor) {
    throw new Error('Chrome Trace span-anchor track index is inconsistent.');
  }
  bucket.firstRetainedIndex += 1;
  if (bucket.firstRetainedIndex === bucket.anchors.length) {
    state.spanIntervalsByTrackId.delete(oldestAnchor.trackId);
  } else if (
    bucket.firstRetainedIndex >= 1_024 &&
    bucket.firstRetainedIndex * 2 >= bucket.anchors.length
  ) {
    bucket.anchors = bucket.anchors.slice(bucket.firstRetainedIndex);
    bucket.firstRetainedIndex = 0;
  }
  state.retainedSpanIntervalCount -= 1;
  state.evictedSpanIntervalCount += 1;
}

/** Appends one normalized instant event. */
function appendChromeTraceInstant(
  state: ChromeTraceIncrementalParserState,
  process: ChromeTraceProcessState,
  thread: ChromeTraceThreadState,
  event: ChromeTraceEventSchema,
  eventTimestamp: number,
  sourceTimeMs: number,
  atTimeMs: number,
  color: TraceDeckColor | undefined,
): void {
  const instant: TraceInstant = {
    type: 'trace-instant',
    instantId: brand<'instant', string>(
      `instant:${thread.trackId}:${thread.trackId}:${event.name}:${eventTimestamp}:${sourceTimeMs}`,
    ),
    threadId: thread.thread.threadId,
    name: event.name,
    atTimeMs,
    scope: event.scope ?? event.s ?? 't',
    userData: {
      color: color ?? process.color,
      pid: process.processId,
      tid: thread.trackId.slice(process.processId.length + 1),
      trackId: thread.trackId,
      instantUserData: event.args,
      streamColor: process.color,
      rankColor: process.color,
    },
  };
  state.pending.appendInstants.push({ processId: process.processId, instant });
}

/** Appends one normalized counter event with finite numeric series values. */
function appendChromeTraceCounter(
  state: ChromeTraceIncrementalParserState,
  process: ChromeTraceProcessState,
  thread: ChromeTraceThreadState,
  event: ChromeTraceEventSchema,
  eventTimestamp: number,
  sourceTimeMs: number,
  atTimeMs: number,
  color: TraceDeckColor | undefined,
): void {
  const series = Object.fromEntries(
    Object.entries(event.args ?? {}).flatMap(([key, value]) =>
      typeof value === 'number' && Number.isFinite(value) ? [[key, value]] : [],
    ),
  );
  const counter: TraceCounter = {
    type: 'trace-counter',
    counterId: brand<'counter', string>(
      `counter:${thread.trackId}:${thread.trackId}:${event.name}:${eventTimestamp}:${sourceTimeMs}`,
    ),
    threadId: thread.thread.threadId,
    name: event.name,
    atTimeMs,
    totalValue: Object.values(series).reduce((sum, value) => sum + value, 0),
    series,
    userData: {
      color: color ?? process.color,
      pid: process.processId,
      tid: thread.trackId.slice(process.processId.length + 1),
      trackId: thread.trackId,
      counterUserData: event.args,
      streamColor: process.color,
      rankColor: process.color,
    },
  };
  state.pending.appendCounters.push({ processId: process.processId, counter });
}

/** Applies a process label without requiring metadata-only thread ownership. */
function applyChromeTraceProcessMetadata(
  state: ChromeTraceIncrementalParserState,
  process: ChromeTraceProcessState,
  event: ChromeTraceEventSchema,
): void {
  const metadataName = readChromeTraceMetadataName(event.args);
  if (!metadataName) {
    return;
  }
  if (metadataName !== process.name) {
    process.name = metadataName;
    state.pending.processUpserts.push(buildProcessUpsert(process));
  }
}

/** Applies a thread label without rewriting previously emitted rows. */
function applyChromeTraceThreadMetadata(
  state: ChromeTraceIncrementalParserState,
  thread: ChromeTraceThreadState,
  event: ChromeTraceEventSchema,
): void {
  const metadataName = readChromeTraceMetadataName(event.args);
  if (event.name === 'thread_name' && metadataName && metadataName !== thread.name) {
    thread.name = metadataName;
    thread.thread.name = formatThreadNameWithId(metadataName, thread.trackId);
    state.pending.threadUpserts.push({
      processId: thread.processId,
      thread: { ...thread.thread },
    });
  }
}

/** Reads the conventional display label from a Chrome metadata payload. */
function readChromeTraceMetadataName(args: Record<string, unknown> | undefined): string | null {
  for (const value of [args?.name, args?.thread_name, args?.process_name]) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

/** Formats a metadata thread label while retaining a useful numeric id. */
function formatThreadNameWithId(name: string, trackId: string): string {
  const tid = trackId.slice(trackId.lastIndexOf(':') + 1);
  return /^[0-9]+$/.test(tid) && name !== `Thread ${tid}` ? `${name} (${tid})` : name;
}

/** Retains the latest point per flow key and queues one edge between consecutive points. */
function appendChromeTraceFlowPoint(
  state: ChromeTraceIncrementalParserState,
  event: ChromeTraceEventSchema,
  trackId: string,
  atTimeMs: number,
): void {
  const key = getChromeTraceFlowKey(event);
  const point: ChromeTraceFlowPoint = {
    key,
    trackId,
    atTimeMs,
    anchor: findChromeTraceSpanAnchor(state, trackId, atTimeMs),
  };
  const previousPoint = state.latestFlowPointByKey.get(key);
  if (previousPoint) {
    const start = resolveChromeTraceFlowPointAnchor(state, previousPoint);
    const end = resolveChromeTraceFlowPointAnchor(state, point);
    if (start && end) {
      appendChromeTraceFlowDependency(state, key, start, end);
    } else if (state.pendingFlowEdges.length < state.budgetLimits.maxPendingFlowEdges) {
      state.pendingFlowEdges.push({ start: previousPoint, end: point });
    } else {
      state.droppedFlowEdgeCount += 1;
      state.unanchoredFlowEdgeCount += 1;
    }
  }
  if (event.ph !== 'f') {
    if (
      previousPoint ||
      state.latestFlowPointByKey.size < state.budgetLimits.maxRetainedFlowAnchors
    ) {
      state.latestFlowPointByKey.set(key, point);
    } else {
      state.droppedFlowAnchorCount += 1;
    }
  }
  resolvePendingChromeTraceFlowEdges(state);
  if (event.ph === 'f') {
    state.latestFlowPointByKey.delete(key);
  }
}

/** Produces a stable scoped flow key from standard Chrome id fields. */
function getChromeTraceFlowKey(event: ChromeTraceEventSchema): string {
  const id =
    event.args?.bind_id ??
    event.bind_id ??
    event.id2?.global ??
    event.id2?.local ??
    event.id ??
    event.name;
  const scope = event.scope ?? event.s ?? 'g';
  const scopeOwner = scope === 't' ? `${event.pid}:${event.tid}` : scope === 'p' ? event.pid : 'g';
  return `${scope}:${String(scopeOwner)}:${String(id)}`;
}

/** Resolves a point to its completed span or current open duration. */
function findChromeTraceSpanAnchor(
  state: ChromeTraceIncrementalParserState,
  trackId: string,
  atTimeMs: number,
): ChromeTraceSpanAnchor | ChromeTraceBeginSpan | null {
  const stack = state.beginStacksByTrackId.get(trackId);
  for (let index = (stack?.length ?? 0) - 1; index >= 0; index -= 1) {
    const begin = stack?.[index];
    if (begin && begin.startTimeMs <= atTimeMs) {
      return begin;
    }
  }
  const bucket = state.spanIntervalsByTrackId.get(trackId);
  for (
    let index = (bucket?.anchors.length ?? 0) - 1;
    index >= (bucket?.firstRetainedIndex ?? 0);
    index -= 1
  ) {
    const interval = bucket?.anchors[index];
    if (interval && interval.startTimeMs <= atTimeMs && interval.endTimeMs >= atTimeMs) {
      return interval;
    }
  }
  return null;
}

/** Emits every deferred flow edge whose two enclosing spans are now known. */
function resolvePendingChromeTraceFlowEdges(state: ChromeTraceIncrementalParserState): void {
  const stillPending: ChromeTracePendingFlowEdge[] = [];
  for (const edge of state.pendingFlowEdges) {
    const start = resolveChromeTraceFlowPointAnchor(state, edge.start);
    const end = resolveChromeTraceFlowPointAnchor(state, edge.end);
    if (!start || !end) {
      stillPending.push(edge);
      continue;
    }
    appendChromeTraceFlowDependency(state, edge.start.key, start, end);
  }
  state.pendingFlowEdges = stillPending;
}

/** Resolves a flow point against its captured or subsequently completed enclosing span. */
function resolveChromeTraceFlowPointAnchor(
  state: ChromeTraceIncrementalParserState,
  point: ChromeTraceFlowPoint,
): ChromeTraceSpanAnchor | null {
  return (
    resolveChromeTraceFlowAnchor(point.anchor) ??
    resolveChromeTraceFlowAnchor(findChromeTraceSpanAnchor(state, point.trackId, point.atTimeMs))
  );
}

/** Resolves an open begin placeholder after its duration closes. */
function resolveChromeTraceFlowAnchor(
  anchor: ChromeTraceSpanAnchor | ChromeTraceBeginSpan | null,
): ChromeTraceSpanAnchor | null {
  if (!anchor) {
    return null;
  }
  return 'spanId' in anchor ? anchor : anchor.completedAnchor;
}

/** Appends one same-process or cross-process dependency from a resolved flow edge. */
function appendChromeTraceFlowDependency(
  state: ChromeTraceIncrementalParserState,
  key: string,
  start: ChromeTraceSpanAnchor,
  end: ChromeTraceSpanAnchor,
): void {
  const dependencyId = brand<'dependency', string>(`dep:${key}:${start.spanId}->${end.spanId}`);
  const waitTimeMs = computeChromeTraceWaitTime(state.waitMode, start, end);
  if (start.processId === end.processId) {
    const dependency: TraceSameProcessDependency = {
      type: 'trace-same-process-dependency',
      dependencyId,
      startSpanId: start.spanId,
      endSpanId: end.spanId,
      keywords: new Set(),
      waitMode: state.waitMode,
      bidirectional: false,
      waitTimeMs,
      userData: { flowKey: key },
    };
    state.pending.appendSameProcessDependencies.push({
      processId: start.processId,
      dependency,
    });
  } else {
    const dependency: TraceCrossProcessDependency = {
      type: 'trace-cross-process-dependency',
      dependencyId,
      endpointId: brand<'endpoint', string>(`endpoint:${key}:${start.spanId}->${end.spanId}`),
      startRankNum: start.rankNum,
      endRankNum: end.rankNum,
      startSpanId: start.spanId,
      endSpanId: end.spanId,
      waitMode: state.waitMode,
      bidirectional: false,
      topology: 'flow',
      waitTimeMs,
      waiting: false,
      waitNotFinished: false,
      keywords: new Set(),
      userData: { flowKey: key },
    };
    state.pending.appendCrossProcessDependencies.push(dependency);
  }
}

/** Computes flow wait time without opening emitted span rows again. */
function computeChromeTraceWaitTime(
  waitMode: TraceDependency['waitMode'],
  start: ChromeTraceSpanAnchor,
  end: ChromeTraceSpanAnchor,
): number {
  switch (waitMode) {
    case 'end-to-start':
      return Math.max(0, end.startTimeMs - start.endTimeMs);
    case 'end-to-end':
      return Math.max(0, end.endTimeMs - start.endTimeMs);
    case 'start-to-start':
    case 'child-start-to-child-start':
      return Math.max(0, end.startTimeMs - start.startTimeMs);
  }
}

/** Flushes accumulated visible operations without retaining the returned chunk. */
function flushChromeTraceIncrementalParser(
  state: ChromeTraceIncrementalParserState,
): TraceStreamChunk | null {
  resolvePendingChromeTraceFlowEdges(state);
  const pending = state.pending;
  if (!hasPendingTraceStreamOperations(pending)) {
    return null;
  }
  const chunk: TraceStreamChunk = {
    name: state.name,
    processUpserts: pending.processUpserts,
    threadUpserts: pending.threadUpserts,
    appendSpans: pending.appendSpans,
    appendSameProcessDependencies: pending.appendSameProcessDependencies,
    appendCrossProcessDependencies: pending.appendCrossProcessDependencies,
    appendInstants: pending.appendInstants,
    appendCounters: pending.appendCounters,
  };
  state.emittedSpanCount += pending.appendSpans.length;
  state.emittedDependencyCount +=
    pending.appendSameProcessDependencies.length + pending.appendCrossProcessDependencies.length;
  state.pending = createPendingTraceStreamChunk();
  return chunk;
}

/** Returns whether one pending output accumulator contains any visible operation. */
function hasPendingTraceStreamOperations(pending: PendingTraceStreamChunk): boolean {
  return (
    pending.processUpserts.length > 0 ||
    pending.threadUpserts.length > 0 ||
    pending.appendSpans.length > 0 ||
    pending.appendSameProcessDependencies.length > 0 ||
    pending.appendCrossProcessDependencies.length > 0 ||
    pending.appendInstants.length > 0 ||
    pending.appendCounters.length > 0
  );
}

/** Builds diagnostics from compact parser-owned state. */
function getChromeTraceIncrementalParserDiagnostics(
  state: ChromeTraceIncrementalParserState,
): ChromeTraceIncrementalParserDiagnostics {
  const droppedCount =
    state.droppedBeginSpanCount +
    state.evictedSpanIntervalCount +
    state.droppedFlowAnchorCount +
    state.droppedFlowEdgeCount +
    state.droppedOwnerEventCount;
  return {
    sourceEventCount: state.sourceEventCount,
    emittedSpanCount: state.emittedSpanCount,
    emittedDependencyCount: state.emittedDependencyCount,
    pendingBeginSpanCount: state.pendingBeginSpanCount,
    retainedFlowAnchorCount: state.latestFlowPointByKey.size,
    retainedSpanIntervalCount: state.retainedSpanIntervalCount,
    evictedSpanIntervalCount: state.evictedSpanIntervalCount,
    pendingFlowEdgeCount: state.pendingFlowEdges.length,
    sourceTimeOriginMs: state.timeOriginMs,
    retainedProcessCount: state.processesById.size,
    retainedThreadCount: state.threadsByTrackId.size,
    budgetState: droppedCount > 0 ? 'degraded' : 'within-budget',
    budgetLimits: state.budgetLimits,
    droppedBeginSpanCount: state.droppedBeginSpanCount,
    droppedFlowAnchorCount: state.droppedFlowAnchorCount,
    droppedFlowEdgeCount: state.droppedFlowEdgeCount,
    unanchoredFlowEdgeCount: state.unanchoredFlowEdgeCount,
    droppedOwnerEventCount: state.droppedOwnerEventCount,
  };
}

/** Resolve and validate a partial parser retained-state budget. */
function resolveChromeTraceIncrementalParserBudgetLimits(
  limits: Partial<ChromeTraceIncrementalParserBudgetLimits> | undefined,
): Readonly<ChromeTraceIncrementalParserBudgetLimits> {
  return Object.freeze({
    maxProcesses: validateChromeTraceIncrementalParserBudgetLimit(
      limits?.maxProcesses,
      DEFAULT_CHROME_TRACE_INCREMENTAL_PARSER_BUDGET_LIMITS.maxProcesses,
      'maxProcesses',
    ),
    maxThreads: validateChromeTraceIncrementalParserBudgetLimit(
      limits?.maxThreads,
      DEFAULT_CHROME_TRACE_INCREMENTAL_PARSER_BUDGET_LIMITS.maxThreads,
      'maxThreads',
    ),
    maxPendingBeginSpans: validateChromeTraceIncrementalParserBudgetLimit(
      limits?.maxPendingBeginSpans,
      DEFAULT_CHROME_TRACE_INCREMENTAL_PARSER_BUDGET_LIMITS.maxPendingBeginSpans,
      'maxPendingBeginSpans',
    ),
    maxRetainedSpanIntervals: validateChromeTraceIncrementalParserBudgetLimit(
      limits?.maxRetainedSpanIntervals,
      DEFAULT_CHROME_TRACE_INCREMENTAL_PARSER_BUDGET_LIMITS.maxRetainedSpanIntervals,
      'maxRetainedSpanIntervals',
    ),
    maxRetainedFlowAnchors: validateChromeTraceIncrementalParserBudgetLimit(
      limits?.maxRetainedFlowAnchors,
      DEFAULT_CHROME_TRACE_INCREMENTAL_PARSER_BUDGET_LIMITS.maxRetainedFlowAnchors,
      'maxRetainedFlowAnchors',
    ),
    maxPendingFlowEdges: validateChromeTraceIncrementalParserBudgetLimit(
      limits?.maxPendingFlowEdges,
      DEFAULT_CHROME_TRACE_INCREMENTAL_PARSER_BUDGET_LIMITS.maxPendingFlowEdges,
      'maxPendingFlowEdges',
    ),
  });
}

/** Validate one non-negative safe-integer parser budget. */
function validateChromeTraceIncrementalParserBudgetLimit(
  value: number | undefined,
  fallback: number,
  field: keyof ChromeTraceIncrementalParserBudgetLimits,
): number {
  if (value == null) {
    return fallback;
  }
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Chrome Trace parser budget ${field} must be a non-negative safe integer.`);
  }
  return value;
}

/** Converts a declared Chrome display unit to milliseconds. */
function getTimeUnitToMs(displayTimeUnit: string | undefined): number {
  if (!displayTimeUnit) {
    return DEFAULT_TIME_UNIT_TO_MS;
  }
  return TIME_UNIT_TO_MS[displayTimeUnit.trim().toLowerCase()] ?? DEFAULT_TIME_UNIT_TO_MS;
}

/** Produces a deterministic category color without retaining category state. */
function colorForCategory(category: string | undefined): TraceDeckColor | undefined {
  if (!category) {
    return undefined;
  }
  let hash = 2166136261 >>> 0;
  for (let index = 0; index < category.length; index += 1) {
    hash ^= category.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return [hash & 0xff, (hash >>> 8) & 0xff, (hash >>> 16) & 0xff, 255];
}

/** Resolves seeded or palette process color from stable first-seen ownership. */
function resolveProcessColor(
  processId: string,
  processName: string,
  rankNum: number,
  options: ChromeTraceProcessColorOptions | undefined,
): TraceDeckColor | undefined {
  for (const seed of options?.seeds ?? []) {
    if (matchesProcessColorSeed(seed, processId, processName)) {
      return seed.color;
    }
  }
  const palette = options?.palette?.length ? options.palette : COLORS_LIST;
  return palette.length > 0 ? palette[rankNum % palette.length] : undefined;
}

/** Tests one configured process-color seed without retaining regular-expression state. */
function matchesProcessColorSeed(
  seed: ChromeTraceProcessColorSeed,
  processId: string,
  processName: string,
): boolean {
  const matcher =
    typeof seed.match === 'string'
      ? new RegExp(seed.match, 'i')
      : new RegExp(seed.match.source, seed.match.flags);
  return [processId, processName].some((candidate) => {
    matcher.lastIndex = 0;
    return matcher.test(candidate);
  });
}

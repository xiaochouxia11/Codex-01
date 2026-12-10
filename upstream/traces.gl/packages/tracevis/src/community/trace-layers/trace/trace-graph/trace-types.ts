import type {
  CounterRef,
  CrossProcessDependencyRef,
  EventRef,
  InstantRef,
  SameProcessDependencyRef,
  TraceDependencyRef,
} from './trace-id-encoder';

// TODO -remove
// a generic Brand<B,T> which tags T with a phantom __brand of type B
type Branded<B extends string, T> = T & { readonly __brand: B };

/** Applies a compile-time brand to a runtime value without changing the value. */
export const brand = <B extends string, T>(value: T): Branded<B, T> => {
  return value as Branded<B, T>;
};

/** Removes a compile-time brand and returns the underlying runtime value. */
export const unbrand = <B extends string, T>(value: Branded<B, T>): T => {
  return value as T;
};

/** A typed string identifier for ranks */
export type TraceProcessId = Branded<'rank', string>;
/** A typed string identifier for streams */
export type TraceThreadId = Branded<'stream', string>;
/** A typed string identifier for spans */
export type TraceSpanId = Branded<'block', string>;
/** A typed string identifier for instants */
export type TraceInstantId = Branded<'instant', string>;
/** A typed string identifier for counters */
export type TraceCounterId = Branded<'counter', string>;
/** A typed string identifier for graph-global events */
export type TraceEventId = Branded<'event', string>;
/** A typed string identifier for dependencies */
export type TraceDependencyId = Branded<'dependency', string>;
/** A packed safe-integer reference for one exact graph-global chunk span row. */
export type SpanRef = Branded<'span-ref', number>;

/** Tuple path identifying one declared span user-data attribute leaf. */
export type TraceSpanAttributePath = readonly string[];
/** A packed safe-integer reference for one process-local span/dependency row. */
export type LocalSpanRef = Branded<'local-span-ref', number>;

/** A typed string identifier for one unresolved cross-process dependency endpoint group. */
export type TraceCrossProcessEndpointId = Branded<'endpoint', string>;

/** Controls whether trace spans render per thread or on combined process rows. */
export type TrackAggregationMode = 'separate-threads' | 'combine-threads';

/** Controls whether span vertical geometry is generated or author-provided. */
export type TraceSpanLayoutMode = 'auto' | 'manual';

export type TracePath = {
  type: 'trace-path';
  pathId: string;
  /** Canonical set of visible span refs in this runtime path. */
  spanRefSet: Set<SpanRef>;
  /** Optional ordered visible span refs as they appear in the path. */
  orderedSpanRefs?: SpanRef[];
  /** Canonical set of visible same-process dependency refs in this runtime path. */
  visibleSameProcessDependencyRefSet: Set<SameProcessDependencyRef>;
  /** Canonical set of visible cross-process dependency refs in this runtime path. */
  visibleCrossProcessDependencyRefSet: Set<CrossProcessDependencyRef>;
};

/** Caller-curated scalar process metadata; hosts must omit sensitive fields before publication. */
export type TraceProcessInfo = Record<string, string | number>;

export type TraceProcessInfoObject = {
  type: 'trace-process-info';
  processId: string;
  rankNum: number;
  processName: string;
  /** Optional app-provided metadata for the selected trace process. */
  processInfo?: TraceProcessInfo;
  /** Optional normalized host label for presentation and explicit host navigation. */
  nodeName?: string;
  copyText: string;
};

/**
 * One trace, containing
 * - streams
 * - spans organized into streams
 * - same-process dependencies
 */
export type TraceProcess = {
  type: 'trace-process';
  /** Source-defined process identifier, independent of the numeric runtime rank. */
  processId: string;
  /** Human-friendly display name for the rank */
  name: string;
  /** Semantic tags calculated by trace loaders for app-level filtering and presets. */
  tags?: string[];
  /** Stable source process index used by encoded span refs, dependency endpoints, chunk indexes, and compatibility APIs. Do not use this for visual row ordering; use processOrder instead. */
  rankNum: number;
  /** Optional visual row order for trace layout; falls back to rankNum when omitted. */
  processOrder?: number;
  stepNum: number;
  threads: TraceThread[];
  threadMap: Record<string, TraceThread>;
  spans: TraceSpan[];
  spanMap: Record<string, TraceSpan>;
  instants: TraceInstant[];
  instantMap: Record<string, TraceInstant>;
  threadInstantMap: Record<string, TraceInstant[]>;
  counters: TraceCounter[];
  counterMap: Record<string, TraceCounter>;
  threadCounterMap: Record<string, TraceCounter[]>;
  sameProcessDependencies: TraceSameProcessDependency[];
  remoteDependencies: { processId: string; spanId: TraceSpanId }[];
  /** Additional data the application may want to preserve / attach */
  userData?: Record<string, unknown>;
};

/** This is a Trace stream with annotation data calculated for visualization */
export type TraceThread = {
  type: 'trace-thread';
  /** Human-friendly name for the stream */
  name: string;
  /** Whether the display name was synthesized because the trace source omitted a thread name. */
  isSyntheticName?: boolean;
  threadId: TraceThreadId;

  /** @todo - needed? TraceProcessId? */
  processId: string;

  /** Additional data the application may want to preserve / attach */
  userData?: Record<string, unknown>;
};

/** Trace objects that can appear in the graph */
export type TraceObject =
  | TraceThread
  | TraceSpan
  | TraceEvent
  | TraceInstant
  | TraceCounter
  | TraceSameProcessDependency
  | TraceCrossProcessDependency
  | TraceProcessInfoObject;

/** One graph-global point-in-time event rendered above all process rows. */
export type TraceEvent<UserDataT extends Record<string, unknown> = Record<string, unknown>> = {
  type: 'trace-event';
  /** Canonical chunk-row runtime ref when supplied by the producer. */
  eventRef?: EventRef;
  eventId: TraceEventId;
  name: string;
  atTimeMs: number;
  userData?: UserDataT;
};

/** One instant event in a trace */
export type TraceInstant<UserDataT extends Record<string, unknown> = Record<string, unknown>> = {
  type: 'trace-instant';
  /** Canonical chunk-row runtime ref when supplied by the producer. */
  instantRef?: InstantRef;
  instantId: TraceInstantId;
  threadId: TraceThreadId;
  name: string;
  atTimeMs: number;
  scope: 'g' | 'p' | 't';
  userData?: UserDataT;
};

/** One counter sample in a trace */
export type TraceCounter<UserDataT extends Record<string, unknown> = Record<string, unknown>> = {
  type: 'trace-counter';
  /** Canonical chunk-row runtime ref when supplied by the producer. */
  counterRef?: CounterRef;
  counterId: TraceCounterId;
  threadId: TraceThreadId;
  name: string;
  atTimeMs: number;
  totalValue: number;
  series: Record<string, number>;
  userData?: UserDataT;
};

export type TraceSpanTiming = {
  /** Completion status of block */
  status: 'not-started' | 'not-finished' | 'finished';
  /** Start time of block */
  startTimeMs: number;
  /** end time of block */
  endTimeMs: number;
  /** Duration in milliseconds */
  durationMs: number;
  /** Duration of block */
  durationMsAsString: string;
};

/** One trace block with annotation data calculated for visualization */
export type TraceSpan<UserDataT extends Record<string, unknown> = Record<string, unknown>> = {
  type: 'trace-span';
  /** Canonical packed runtime span reference when materialized by runtime graph helpers. */
  spanRef?: SpanRef;
  /** Global block id */
  spanId: TraceSpanId;
  /** Global stream id */
  threadId: TraceThreadId;
  /** Name of rank */
  processName: string;
  /** Name of block */
  name: string;
  /** Keywords */
  keywords?: string[];

  /** Key for the primary timing measurement. */
  primaryTimingKey: string;
  /** Map of timing measurements, keyed by source. */
  timings: Record<string, TraceSpanTiming>;

  /** Thread-relative top edge used when the owning trace opts into manual span layout. */
  layoutTopY?: number;
  /** Rendered span height used when the owning trace opts into manual span layout. */
  layoutHeight?: number;

  /** Ids to same-process dependencies of this block */
  sameProcessDependencyIds: TraceDependencyId[];
  /** Actual dependencies @todo - Can we drop this? */
  sameProcessDependencies: TraceDependency[];

  /** Shared endpoint-group id used to stitch unresolved cross-process dependencies. */
  crossProcessEndpointId: TraceCrossProcessEndpointId | null;
  /** Remote process endpoints waiting to be matched into cross-process dependencies. */
  crossProcessDependencyEndpoints: TraceCrossProcessEndpoint[];

  /** Additional data the application may want to preserve / attach */
  userData?: UserDataT;
};

export type TraceSpanTimingSource = Pick<TraceSpan, 'primaryTimingKey' | 'timings'> &
  Partial<Pick<TraceSpan, 'spanId'>>;

export function getPrimaryTiming(block: TraceSpanTimingSource): TraceSpanTiming {
  const primary = block.timings[block.primaryTimingKey];
  if (primary) {
    return primary;
  }
  const fallback = Object.values(block.timings)[0];
  if (fallback) {
    return fallback;
  }
  throw new Error(`TraceSpan ${String(block.spanId)} has no timing entries.`);
}

/** Union of same-process and cross-process dependency compatibility objects. */
export type TraceDependency = TraceSameProcessDependency | TraceCrossProcessDependency;

/**
 * Compatibility object for a dependency whose endpoints belong to the same graph process.
 *
 * Same-process is semantic and does not imply that both endpoint rows came from the same storage
 * chunk. Canonical runtime storage lives in process-keyed Arrow dependency tables.
 */
export type TraceSameProcessDependency<
  UserDataT extends Record<string, unknown> = Record<string, unknown>,
> = {
  /** Discriminator for same-process dependency compatibility objects. */
  type: 'trace-same-process-dependency';
  /** Canonical runtime dependency reference when materialized by runtime graph helpers. */
  dependencyRef?: TraceDependencyRef;
  /** Canonical runtime span ref for the dependency start span when available. */
  startSpanRef?: SpanRef;
  /** Canonical runtime span ref for the dependency end span when available. */
  endSpanRef?: SpanRef;
  /** Stable compatibility dependency id. */
  dependencyId: TraceDependencyId;
  /** Stable source id for the dependency start span. */
  startSpanId: TraceSpanId;
  /** Stable source id for the dependency end span. */
  endSpanId: TraceSpanId;

  /** Keyword labels used by dependency filtering and parent traversal. */
  keywords: Set<string>;

  /**
   * The wait mode for this dependency affects how waitTimeMs is calculated
   * 'end-to-start' -  from finish of first block to start of the second block (sequential dependency)
   * 'end-to-end' - from finish of first block to finish of second block (parallel dependency)
   * 'start-to-start' - from start of first block to start of the second block (submission of tasks to a queue can continue while the first task starts).
   * 'child-start-to-child-start' - from the child start clamped to its parent span through the child start.
   */
  waitMode: 'end-to-start' | 'end-to-end' | 'start-to-start' | 'child-start-to-child-start';
  /** Whether this dependency acts as a bidirectional synchronization edge. */
  bidirectional: boolean;
  /** Delay between endpoint spans under the selected wait mode, in milliseconds. */
  waitTimeMs: number;

  /** Additional application-owned metadata preserved at compatibility boundaries. */
  userData?: UserDataT;
};

/**
 * Compatibility object for a dependency whose endpoints belong to different graph processes.
 *
 * Canonical runtime storage lives in the graph-global Arrow cross-process dependency table.
 */
export type TraceCrossProcessDependency<
  UserDataT extends Record<string, unknown> = Record<string, unknown>,
> = {
  /** Discriminator for cross-process dependency compatibility objects. */
  type: 'trace-cross-process-dependency';
  /** Canonical runtime dependency reference when materialized by runtime graph helpers. */
  dependencyRef?: TraceDependencyRef;
  /** Canonical runtime span ref for the dependency start span when available. */
  startSpanRef?: SpanRef;
  /** Canonical runtime span ref for the dependency end span when available. */
  endSpanRef?: SpanRef;
  /** Stable compatibility dependency id. */
  dependencyId: TraceDependencyId;
  /** Stable unresolved endpoint-group id used while stitching loaded processes. */
  endpointId: TraceCrossProcessEndpointId;

  /** Source rank number retained for source-format compatibility. */
  startRankNum: number;
  /** Destination rank number retained for source-format compatibility. */
  endRankNum: number;

  /** Stable source id for the dependency start span. */
  startSpanId: TraceSpanId;
  /** Stable source id for the dependency end span. */
  endSpanId: TraceSpanId;

  /**
   * The wait mode for this dependency affects how waitTimeMs is calculated
   * 'end-to-start' -  from finish of first block to start of the second block (sequential dependency)
   * 'end-to-end' - from finish of first block to finish of second block (parallel dependency)
   * 'start-to-start' - from start of first block to start of the second block (submission of tasks to a queue can continue while the first task starts).
   * 'child-start-to-child-start' - from the child start clamped to its parent span through the child start.
   */
  waitMode: 'end-to-start' | 'end-to-end' | 'start-to-start' | 'child-start-to-child-start';

  /** Is this dependency bidirectional? */
  bidirectional: boolean;

  /** Cross-process dependency topology. */
  topology: string;

  waitTimeMs: number;
  waiting: boolean;
  waitNotFinished: boolean;

  /** Keywords */
  keywords: Set<string>;

  /** Additional data the application may want to preserve / attach */
  userData?: UserDataT;
};

/**
 * Type represents one endpoint of a cross-process dependency.
 * A source may identify the remote process and a shared endpoint group before the matching span
 * is loaded. The store resolves these endpoints into dependencies as their processes arrive.
 */
export type TraceCrossProcessEndpoint<
  UserDataT extends Record<string, unknown> = Record<string, unknown>,
> = {
  type: 'cross-process-dependency-endpoint';
  /** Shared endpoint-group identity used to match endpoints across processes. */
  endpointId: TraceCrossProcessEndpointId;
  /** Span id for the endpoint. */
  spanId: TraceSpanId;
  /** Packed runtime span ref for this endpoint when known. */
  spanRef?: SpanRef;
  /** Numeric runtime rank owning this endpoint's span. */
  startRankNum: number;
  /** Numeric runtime rank owning the remote endpoint. */
  endRankNum: number;
  /** Time we waited for the other rank */
  waitTimeMs: number;
  /** Are we still waiting? */
  waiting: boolean;
  /** Are we still waiting? @todo How is this different from "waiting" */
  waitNotFinished: boolean;

  /** Additional data the application may want to preserve / attach */
  userData?: UserDataT;
};

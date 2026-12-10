import type { TraceChunkData } from './trace-chunk-data';
import type { ChunkRef } from './trace-graph/trace-id-encoder';

/**
 * Inclusive time window used to select trace retrieval chunks for one visible view.
 */
export type TraceChunkSelectionWindow = {
  /** Inclusive UTC millisecond start of the requested selection window. */
  startTimeMs: number;
  /** Inclusive UTC millisecond end of the requested selection window. */
  endTimeMs: number;
};

/** Error raised when a caller intentionally leaves one chunk descriptor unloaded. */
export class TraceChunkStoreLoadSkippedError extends Error {
  /** Builds one retryable intentional chunk-load skip error. */
  constructor(message: string) {
    super(message);
    this.name = 'TraceChunkStoreLoadSkippedError';
  }
}

/** Returns whether one error intentionally leaves a chunk descriptor unloaded and retryable. */
export function isTraceChunkStoreLoadSkippedError(
  error: unknown,
): error is TraceChunkStoreLoadSkippedError {
  return error instanceof Error && error.name === 'TraceChunkStoreLoadSkippedError';
}

/** Error raised when a caller unloads one chunk while its load is still pending. */
export class TraceChunkStoreLoadCancelledError extends Error {
  /** Builds one retryable intentional chunk-load cancellation error. */
  constructor(message: string) {
    super(message);
    this.name = 'TraceChunkStoreLoadCancelledError';
  }
}

/** Returns whether one error marks a cancelled chunk load as unloaded and retryable. */
export function isTraceChunkStoreLoadCancelledError(
  error: unknown,
): error is TraceChunkStoreLoadCancelledError {
  return error instanceof Error && error.name === 'TraceChunkStoreLoadCancelledError';
}

/** One named inclusive UTC millisecond window used to materialize retained graph data. */
export type TraceChunkStoreWindow = {
  /** Stable window id used to identify materialized graph data. */
  id: string;
  /** Inclusive UTC millisecond start of the graph-materialization window. */
  minTimeMs: number;
  /** Inclusive UTC millisecond end of the graph-materialization window. */
  maxTimeMs: number;
};

/**
 * Generic descriptor for one fetchable trace retrieval chunk.
 *
 * {@link TraceChunkStore} freezes accepted descriptor records in place so its prepared catalog
 * indexes and advertised-span totals cannot drift from later caller mutations.
 */
export type TraceChunkDescriptor = {
  /** Stable store-local chunk key used for retention and in-flight deduplication. */
  readonly chunkKey: string;
  /** Stable chunk-family key used when policies preserve representative coverage. */
  readonly familyKey: string;
  /** Inclusive UTC millisecond start of the descriptor's advertised time envelope. */
  readonly startTimeMs: number;
  /** Inclusive UTC millisecond end of the descriptor's advertised time envelope. */
  readonly endTimeMs: number;
  /** Deterministic chronological leading-edge sort coordinate. */
  readonly sortStartTimeMs: number;
  /** Deterministic chronological trailing-edge sort coordinate. */
  readonly sortEndTimeMs: number;
  /** Advertised span count used by view-selection budget policies. */
  readonly advertisedSpanCount: number;
};

/** Complete ordered catalog of fetchable descriptors registered with one trace chunk store. */
export type TraceChunkDescriptorCatalog<
  TDescriptor extends TraceChunkDescriptor = TraceChunkDescriptor,
> = readonly TDescriptor[];

/**
 * Common summary emitted by stored chunk view-selection policies.
 */
export type TraceChunkSelectionSummary = {
  /** Maximum advertised spans allowed across the selected chunk set; null means unlimited. */
  spanBudget: number | null;
  /** Total advertised spans across all matching chunk descriptors. */
  matchedSpanCount: number;
  /** Total advertised spans across the selected visible chunk subset. */
  selectedSpanCount: number;
  /** Number of matching chunk descriptors selected for the visible subset. */
  selectedChunkCount: number;
  /** Number of matching chunk descriptors excluded from the visible subset. */
  omittedChunkCount: number;
  /** Total advertised spans excluded from the visible subset. */
  omittedSpanCount: number;
  /** Whether the visible subset was truncated by the configured span budget. */
  isSpanBudgetCapped: boolean;
};

/**
 * Descriptor selection returned by a trace chunk policy or store query.
 */
export type TraceChunkSelection<TDescriptor extends TraceChunkDescriptor> = {
  /** All catalog descriptors whose time envelopes overlap the requested window. */
  matchingDescriptors: readonly TDescriptor[];
  /** Matching descriptors chosen for the current visible subset. */
  selectedDescriptors: readonly TDescriptor[];
  /** Matching descriptors excluded from the current visible subset. */
  omittedDescriptors: readonly TDescriptor[];
  /** Aggregate selection metrics for status surfaces and diagnostics. */
  summary: TraceChunkSelectionSummary;
};

/**
 * Inputs provided to one pluggable trace chunk selection policy.
 */
export type TraceChunkSelectionPolicyParams<TDescriptor extends TraceChunkDescriptor> = {
  /** Registered chunk descriptors available to the active chunk store. */
  descriptors: TraceChunkDescriptorCatalog<TDescriptor>;
  /** Indexed, chronologically ordered catalog descriptors overlapping the requested window. */
  windowDescriptors?: TraceChunkDescriptorCatalog<TDescriptor>;
  /** Resolves one registered descriptor directly when a policy includes out-of-window pins. */
  getDescriptor?: (chunkKey: string) => TDescriptor | undefined;
  /** Inclusive UTC millisecond window requested by the caller. */
  window: TraceChunkSelectionWindow;
  /** Maximum advertised spans to materialize into the visible subset; null means unlimited. */
  spanBudget: number | null;
};

/**
 * Reusable policy contract for retaining many chunks while materializing one visible subset.
 */
export type TraceChunkSelectionPolicy<TDescriptor extends TraceChunkDescriptor> = {
  /** Select matching and visible chunk descriptors for one requested window. */
  select: (
    params: TraceChunkSelectionPolicyParams<TDescriptor>,
  ) => TraceChunkSelection<TDescriptor>;
};

/**
 * Payload returned by a caller-owned loader before the store records it as ready.
 *
 * Generic stores may return their payload directly. Trace chunk stores may instead return
 * parser-local {@link TraceChunkData}, which the store finalizes during insertion.
 */
export type TraceChunkStoreLoadResult<TPayload> = TPayload | TraceChunkData;

/** Opaque stable identity for one active descriptor-load generation. Preserve its object ref. */
export type TraceChunkStoreActiveDescriptorLoadRequestRef = {
  /** Stable identity of the chunk store that owns this request. */
  readonly storeIdentityKey: string;
  /** Monotonic store-local generation advanced only by accepted load commands. */
  readonly generation: number;
};

/** Lifecycle states reported for one active descriptor-load generation. */
export type TraceChunkStoreActiveDescriptorLoadStatus =
  'loading' | 'ready' | 'failed' | 'skipped' | 'cancelled' | 'superseded';

/** One ordinary chunk failure retained in an active descriptor-load outcome. */
export type TraceChunkStoreActiveDescriptorLoadFailure = {
  /** Stable key of the descriptor whose loader failed. */
  readonly chunkKey: string;
  /** Original loader or payload-finalization failure. */
  readonly error: unknown;
};

/** Immutable counters for one active descriptor-load generation. */
export type TraceChunkStoreActiveDescriptorLoadSummary = {
  /** Number of distinct registered descriptors requested by this generation. */
  readonly requestedChunkCount: number;
  /** Number of requested descriptors whose payloads are ready. */
  readonly readyChunkCount: number;
  /** Number of requested descriptors that have not settled yet. */
  readonly pendingChunkCount: number;
  /** Number of requested descriptors whose ordinary load attempt failed. */
  readonly failedChunkCount: number;
  /** Number of requested descriptors intentionally left unloaded and retryable. */
  readonly skippedChunkCount: number;
  /** Number of requested descriptors whose store-owned load was cancelled. */
  readonly cancelledChunkCount: number;
  /** Number of requested payloads already ready before this generation started. */
  readonly reusedReadyChunkCount: number;
  /** Number of requested payloads already being fetched when this generation started. */
  readonly reusedPendingChunkCount: number;
  /** Number of requested payloads newly fetched by this generation. */
  readonly fetchedChunkCount: number;
};

/** Immutable fields shared by loading snapshots and terminal outcomes. */
export type TraceChunkStoreActiveDescriptorLoadSnapshotBase = {
  /** Stable identity for the generation represented by this snapshot. */
  readonly request: TraceChunkStoreActiveDescriptorLoadRequestRef;
  /** Ordered canonical descriptor keys that define the requested selection. */
  readonly chunkKeys: readonly string[];
  /** Request-local progress, reuse, and settlement counters. */
  readonly summary: TraceChunkStoreActiveDescriptorLoadSummary;
  /** First ordinary failure observed for fail-fast compatibility adapters, when one exists. */
  readonly firstFailure: TraceChunkStoreActiveDescriptorLoadFailure | null;
};

/** Terminal immutable state resolved by an active descriptor-load handle. */
export type TraceChunkStoreActiveDescriptorLoadOutcome =
  TraceChunkStoreActiveDescriptorLoadSnapshotBase & {
    /** Terminal state; active load completions never resolve while still loading. */
    readonly status: Exclude<TraceChunkStoreActiveDescriptorLoadStatus, 'loading'>;
    /** Ordinary failures ordered by the requested descriptor selection. */
    readonly failures: readonly TraceChunkStoreActiveDescriptorLoadFailure[];
    /** Intentionally skipped chunk keys ordered by the requested descriptor selection. */
    readonly skippedChunkKeys: readonly string[];
    /** Cancelled chunk keys ordered by the requested descriptor selection. */
    readonly cancelledChunkKeys: readonly string[];
  };

/** Immutable observable state for one active descriptor-load generation. */
export type TraceChunkStoreActiveDescriptorLoadSnapshot =
  | (TraceChunkStoreActiveDescriptorLoadSnapshotBase & {
      /** Nonterminal state while at least one requested descriptor attempt remains unsettled. */
      readonly status: 'loading';
    })
  | TraceChunkStoreActiveDescriptorLoadOutcome;

/** Observable state transition emitted by the active descriptor-load lifecycle. */
export type TraceChunkStoreActiveDescriptorLoadEvent = {
  /** Stable identity of the generation that emitted this event. */
  readonly request: TraceChunkStoreActiveDescriptorLoadRequestRef;
  /** Immutable request snapshot, or null when direct mutation invalidates a terminal request. */
  readonly snapshot: TraceChunkStoreActiveDescriptorLoadSnapshot | null;
  /** Requested chunk keys whose request-local state changed in this transition. */
  readonly changedChunkKeys: readonly string[];
  /** Changed chunk keys that became ready in this transition. */
  readonly newReadyChunkKeys: readonly string[];
};

/** Listener invoked for active descriptor-load state transitions. */
export type TraceChunkStoreActiveDescriptorLoadListener = (
  event: TraceChunkStoreActiveDescriptorLoadEvent,
) => void;

/** Stable command result returned when an active descriptor load is accepted or reused. */
export type TraceChunkStoreActiveDescriptorLoadHandle = {
  /** Stable identity of the accepted or reused descriptor-load generation. */
  readonly request: TraceChunkStoreActiveDescriptorLoadRequestRef;
  /** Promise that always resolves with one explicit terminal lifecycle outcome. */
  readonly completion: Promise<TraceChunkStoreActiveDescriptorLoadOutcome>;
};

/** Inputs for accepting one idempotent active descriptor selection. */
export type TraceChunkStoreActiveDescriptorLoadParams<
  TPayload,
  TDescriptor extends TraceChunkDescriptor,
> = {
  /** Ordered registered descriptors that define the desired foreground selection. */
  readonly descriptors: readonly TDescriptor[];
  /** Optional complete descriptor catalog committed atomically with the foreground selection. */
  readonly catalog?: TraceChunkDescriptorCatalog<TDescriptor>;
  /** Source-owned async loader for one missing descriptor payload. */
  readonly loadChunk: (
    descriptor: TDescriptor,
    context: TraceChunkLoadContext,
  ) => Promise<TraceChunkStoreLoadResult<TPayload>>;
};

/** Explicit restart modes for the current active descriptor selection. */
export type TraceChunkStoreActiveDescriptorLoadRestartMode = 'retry' | 'reload';

/** Inputs for explicitly restarting the current active descriptor selection. */
export type TraceChunkStoreActiveDescriptorLoadRestartParams<
  TPayload,
  TDescriptor extends TraceChunkDescriptor,
> = {
  /** Current request ref required to prevent stale owners from restarting newer work. */
  readonly expectedRequest: TraceChunkStoreActiveDescriptorLoadRequestRef;
  /** Source-owned async loader for descriptors that must be fetched by the restart. */
  readonly loadChunk: (
    descriptor: TDescriptor,
    context: TraceChunkLoadContext,
  ) => Promise<TraceChunkStoreLoadResult<TPayload>>;
  /** Whether to preserve ready payloads or explicitly unload and refetch the full selection. */
  readonly mode: TraceChunkStoreActiveDescriptorLoadRestartMode;
};

/** Store-owned cancellation signal passed into one caller-owned chunk loader. */
export type TraceChunkLoadContext = {
  /** Abort signal fired when the store unloads one still-pending chunk. */
  readonly signal: AbortSignal;
};

/**
 * Progress reported while a trace chunk store ensures descriptor readiness.
 */
export type TraceChunkStoreProgress = {
  /** Number of requested chunk descriptors that are already ready or have finished loading. */
  loadedChunks: number;
  /** Number of requested chunk descriptors that must be ready before ensure completes. */
  totalChunks: number;
  /** Advertised spans across requested descriptors that are already ready or finished loading. */
  loadedSpanCount: number;
  /** Advertised spans across every requested descriptor in this ensure pass. */
  totalSpanCount: number;
};

/**
 * Ready descriptor and stored payload pair returned after ensure completes.
 */
export type TraceChunkStoreReadyChunk<TPayload, TDescriptor extends TraceChunkDescriptor> = {
  /** Stable store chunk slot encoded into published window span refs. */
  chunkIndex: number;
  /** Typed store chunk reference matching {@link chunkIndex}. */
  chunkRef: ChunkRef;
  /** Registered descriptor associated with the stored chunk payload. */
  descriptor: TDescriptor;
  /** Ready stored chunk payload returned by the caller-owned loader. */
  payload: TPayload;
};

/** Inputs accepted by one background chunk-prefetch request. */
export type TraceChunkStorePrefetchParams<TPayload, TDescriptor extends TraceChunkDescriptor> = {
  /** Registered chunk descriptors requested without changing the active foreground selection. */
  readonly descriptors: readonly TDescriptor[];
  /** Caller-owned async loader that fetches and lightly normalizes one descriptor payload. */
  readonly loadChunk: (
    descriptor: TDescriptor,
    context: TraceChunkLoadContext,
  ) => Promise<TraceChunkStoreLoadResult<TPayload>>;
  /** Optional readiness callback used by background-loading progress surfaces. */
  readonly onProgress?: (progress: TraceChunkStoreProgress) => void;
  /** Optional caller-owned signal that releases only this background request's ownership. */
  readonly signal?: AbortSignal;
};

/** Counts returned after one explicit background descriptor-prefetch request finishes. */
export type TraceChunkStorePrefetchResult = {
  /** Number of distinct registered descriptors requested by this prefetch. */
  readonly requestedChunkCount: number;
  /** Number of requested descriptor payloads ready when this prefetch finishes. */
  readonly readyChunkCount: number;
  /** Number of requested payloads already ready before this prefetch started. */
  readonly reusedReadyChunkCount: number;
  /** Number of requested payloads already being fetched by another store request. */
  readonly reusedPendingChunkCount: number;
  /** Number of requested payloads newly fetched by this prefetch. */
  readonly fetchedChunkCount: number;
};

/** Cheap retained-state counters owned by one mounted TraceChunkStore. */
export type TraceChunkStoreDiagnostics = {
  /** Number of catalog descriptors registered with the active store. */
  readonly descriptorCount: number;
  /** Number of ready stored payloads retained by the active store. */
  readonly readyChunkCount: number;
  /** Number of chunk payloads currently sharing in-flight loads. */
  readonly pendingChunkCount: number;
  /** Number of chunk keys whose latest load attempt failed and remains retryable. */
  readonly failedChunkCount: number;
  /** Number of currently accepted foreground descriptor selections retained by this store. */
  readonly activeDescriptorSelectionCount: number;
};

/** Current retained or in-flight state for one chunk key. */
export type TraceChunkLoadState = 'not-loaded' | 'pending' | 'ready' | 'failed';

/** Summary returned after explicitly unloading ready or pending chunk keys. */
export type TraceChunkStoreUnloadSummary = {
  /** Number of requested chunk keys passed into the unload call. */
  readonly requestedChunkCount: number;
  /** Number of ready stored payloads removed from retention. */
  readonly unloadedReadyChunkCount: number;
  /** Number of pending chunk loads cancelled and made retryable. */
  readonly cancelledPendingChunkCount: number;
  /** Number of failed chunk markers cleared so later loads can retry. */
  readonly clearedFailedChunkCount: number;
};

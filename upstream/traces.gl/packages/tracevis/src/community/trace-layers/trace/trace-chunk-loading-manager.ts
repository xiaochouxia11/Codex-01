import { log } from './log';
import {
  isTraceChunkStoreLoadCancelledError,
  isTraceChunkStoreLoadSkippedError,
  TraceChunkStoreLoadCancelledError,
} from './trace-chunk-loading-types';

import type {
  TraceChunkDescriptor,
  TraceChunkDescriptorCatalog,
  TraceChunkLoadContext,
  TraceChunkLoadState,
  TraceChunkSelection,
  TraceChunkSelectionPolicy,
  TraceChunkSelectionWindow,
  TraceChunkStoreActiveDescriptorLoadEvent,
  TraceChunkStoreActiveDescriptorLoadFailure,
  TraceChunkStoreActiveDescriptorLoadHandle,
  TraceChunkStoreActiveDescriptorLoadListener,
  TraceChunkStoreActiveDescriptorLoadOutcome,
  TraceChunkStoreActiveDescriptorLoadParams,
  TraceChunkStoreActiveDescriptorLoadRequestRef,
  TraceChunkStoreActiveDescriptorLoadRestartParams,
  TraceChunkStoreActiveDescriptorLoadSnapshot,
  TraceChunkStoreActiveDescriptorLoadStatus,
  TraceChunkStoreDiagnostics,
  TraceChunkStoreLoadResult,
  TraceChunkStorePrefetchParams,
  TraceChunkStorePrefetchResult,
  TraceChunkStoreProgress,
  TraceChunkStoreUnloadSummary,
} from './trace-chunk-loading-types';

/** Canonical ready envelope stored by the TraceChunkStore facade. @internal */
export type TraceChunkLoadingReadyPayload<TPayload> = {
  /** Finalized payload exposed to store readers and graph materializers. */
  readonly payload: TPayload;
  /** Optional source-owned publication handoff retained beside the finalized payload. */
  readonly sourceData: unknown;
};

/**
 * Synchronous canonical storage used only by {@link TraceChunkLoadingManager}.
 *
 * Implementations must not notify observers or call manager commands from these methods. The
 * manager owns every loading transaction and invokes storage mutations before draining events.
 * @internal
 */
export interface TraceChunkLoadingStorage<TPayload, TDescriptor extends TraceChunkDescriptor> {
  /** Return the complete descriptor catalog in registration order. */
  getDescriptorCatalog(): TraceChunkDescriptorCatalog<TDescriptor>;
  /** Return the number of currently registered descriptors without allocating a catalog copy. */
  getDescriptorCount(): number;
  /** Return one currently registered descriptor by stable chunk key. */
  getDescriptor(chunkKey: string): TDescriptor | undefined;
  /** Return canonical, deterministically ordered descriptors overlapping one requested window. */
  getDescriptorsOverlappingWindow(window: TraceChunkSelectionWindow): readonly TDescriptor[];
  /** Atomically install one complete descriptor catalog and its stable storage slots. */
  installDescriptorCatalog(catalog: TraceChunkDescriptorCatalog<TDescriptor>): void;
  /** Return one canonical ready envelope by stable chunk key. */
  getReadyPayload(chunkKey: string): TraceChunkLoadingReadyPayload<TPayload> | undefined;
  /** Return the number of canonical ready envelopes currently retained. */
  getReadyPayloadCount(): number;
  /** Store or replace one canonical ready envelope by stable chunk key. */
  setReadyPayload(chunkKey: string, readyPayload: TraceChunkLoadingReadyPayload<TPayload>): void;
  /** Delete one canonical ready envelope and return whether it existed. */
  deleteReadyPayload(chunkKey: string): boolean;
  /** Release every source-owned publication handoff without deleting finalized payloads. */
  releaseAllReadyPayloadSourceData(): void;
  /**
   * Finalize one caller-owned loader result without publishing it as ready.
   *
   * This method may throw when payload validation or finalization fails.
   */
  prepareLoadedPayload(
    descriptor: TDescriptor,
    loadedPayload: TraceChunkStoreLoadResult<TPayload>,
  ): TraceChunkLoadingReadyPayload<TPayload>;
}

/** Constructor dependencies for one private descriptor/payload loading manager. @internal */
type TraceChunkLoadingManagerOptions<TPayload, TDescriptor extends TraceChunkDescriptor> = {
  /** Stable active-run identity copied into foreground request refs. */
  readonly identityKey: string;
  /** Facade-owned canonical descriptor and ready-payload storage. */
  readonly storage: TraceChunkLoadingStorage<TPayload, TDescriptor>;
  /** Policy used to select matching and visible catalog descriptors. */
  readonly selectionPolicy: TraceChunkSelectionPolicy<TDescriptor>;
};

/** Inputs for publishing one already-finalized direct payload mutation. @internal */
type TraceChunkLoadingDirectReadyPayloadParams<TPayload> = {
  /** Stable chunk key whose canonical payload is replaced. */
  readonly chunkKey: string;
  /** Finalized payload and optional source-owned publication handoff. */
  readonly readyPayload: TraceChunkLoadingReadyPayload<TPayload>;
  /** Advertised span count retained while this payload remains ready. */
  readonly advertisedSpanCount: number;
};

type PendingTraceChunkLoad<TPayload> = {
  /** Caller-owned payload promise shared across overlapping ensure calls. */
  readonly promise: Promise<TPayload>;
  /** Abort controller fired when the manager unloads this pending chunk. */
  readonly abortController: AbortController;
  /** Monotonic generation used to ignore stale completions after unload or retry. */
  readonly loadGeneration: number;
};

type RemovedTraceChunkPayloads<TPayload> = {
  /** Public unload counters collected while canonical payload state was removed. */
  readonly summary: TraceChunkStoreUnloadSummary;
  /** Former pending attempts to abort only after replacement state is committed. */
  readonly pendingPayloadsToAbort: readonly PendingTraceChunkLoad<TPayload>[];
};

type TraceChunkPayloadLoadDisposition = 'ready' | 'pending' | 'fetched';

type TraceChunkPayloadLoad<TPayload> = {
  /** Whether the descriptor payload was reused or newly fetched for this caller. */
  readonly disposition: TraceChunkPayloadLoadDisposition;
  /** Ready or in-flight payload promise shared by every owner of this chunk key. */
  readonly promise: Promise<TPayload>;
  /** Synchronously available payload when {@link disposition} is `ready`. */
  readonly readyPayload?: TPayload;
};

type ActiveTraceChunkDescriptorLoad = {
  /** Stable manager-local request identity. */
  readonly request: TraceChunkStoreActiveDescriptorLoadRequestRef;
  /** Ordered canonical descriptor keys used for semantic request equality. */
  readonly chunkKeys: readonly string[];
  /** Constant-time ownership lookup for pending-load cancellation. */
  readonly chunkKeySet: ReadonlySet<string>;
  /** Stable handle returned for every idempotent repeat of this request. */
  readonly handle: TraceChunkStoreActiveDescriptorLoadHandle;
  /** Resolve function for the handle's terminal completion promise. */
  readonly resolveCompletion: (outcome: TraceChunkStoreActiveDescriptorLoadOutcome) => void;
  /** Requested chunk keys whose payloads are ready for this generation. */
  readonly readyChunkKeys: Set<string>;
  /** Requested chunk keys whose payload attempts have not settled yet. */
  readonly pendingChunkKeys: Set<string>;
  /** Ordinary payload failures keyed by requested chunk key. */
  readonly failuresByChunkKey: Map<string, unknown>;
  /** Requested chunk keys intentionally skipped by their loaders. */
  readonly skippedChunkKeys: Set<string>;
  /** Requested chunk keys whose manager-owned payload loads were cancelled. */
  readonly cancelledChunkKeys: Set<string>;
  /** Current immutable observable snapshot for this generation. */
  snapshot: TraceChunkStoreActiveDescriptorLoadSnapshot;
  /** Number of requested payloads already ready when this generation started. */
  reusedReadyChunkCount: number;
  /** Number of requested payloads already pending when this generation started. */
  reusedPendingChunkCount: number;
  /** Number of requested payloads newly fetched by this generation. */
  fetchedChunkCount: number;
  /** Whether the generation has emitted and resolved one terminal outcome. */
  isTerminal: boolean;
  /** Whether an identical desired selection may reuse this request after external mutations. */
  isReusable: boolean;
};

type StartActiveTraceChunkDescriptorLoadParams<
  TPayload,
  TDescriptor extends TraceChunkDescriptor,
> = {
  /** Canonical registered descriptors accepted for this generation. */
  readonly descriptors: readonly TDescriptor[];
  /** Source-owned loader for missing descriptor payloads. */
  readonly loadChunk: (
    descriptor: TDescriptor,
    context: TraceChunkLoadContext,
  ) => Promise<TraceChunkStoreLoadResult<TPayload>>;
  /** Whether to explicitly unload ready payloads before starting this generation. */
  readonly reloadReadyChunks: boolean;
};

/**
 * Canonical descriptor/payload loading lifecycle composed behind TraceChunkStore.
 *
 * The manager owns asynchronous state and transactions while the facade owns descriptor and ready
 * payload storage. It is private to the package until its standalone contract is intentionally
 * promoted through the public barrel.
 * @internal
 */
export class TraceChunkLoadingManager<
  TPayload,
  TDescriptor extends TraceChunkDescriptor = TraceChunkDescriptor,
> {
  /** Stable active-run identity string supplied by the facade. */
  readonly identityKey: string;

  private readonly storage: TraceChunkLoadingStorage<TPayload, TDescriptor>;
  private readonly selectionPolicy: TraceChunkSelectionPolicy<TDescriptor>;
  private readonly pendingPayloads = new Map<string, PendingTraceChunkLoad<TPayload>>();
  private readonly failedChunkErrors = new Map<string, unknown>();
  /** Advertised span counts owned by ready or pending payloads, including retired keys. */
  private readonly retainedAdvertisedSpanCounts = new Map<string, number>();
  /** Constant-time advertised span total across distinct ready or pending payloads. */
  private retainedAdvertisedSpanCount = 0;
  /** Active background-prefetch ownership counts keyed by canonical descriptor key. */
  private readonly backgroundChunkLoadOwnerCounts = new Map<string, number>();
  /** Store-wide observers of the canonical active descriptor-load lifecycle. */
  private readonly activeDescriptorLoadListeners =
    new Set<TraceChunkStoreActiveDescriptorLoadListener>();
  /** FIFO lifecycle event queue that preserves generation order across reentrant listeners. */
  private readonly activeDescriptorLoadEventQueue: TraceChunkStoreActiveDescriptorLoadEvent[] = [];
  /** Whether the lifecycle event queue is currently notifying an observer snapshot. */
  private isDispatchingActiveDescriptorLoadEvents = false;
  /** Nested mutation depth that defers lifecycle callbacks until canonical state is committed. */
  private activeDescriptorLoadEventDeferralDepth = 0;
  /** Current foreground descriptor selection and its observable request state. */
  private activeDescriptorLoad: ActiveTraceChunkDescriptorLoad | null = null;
  /** Monotonic generation advanced only by accepted foreground load commands. */
  private activeDescriptorLoadGeneration = 0;
  /** Latest canonical payload-attempt generation keyed by descriptor key. */
  private readonly chunkLoadGenerationByKey = new Map<string, number>();
  /** Whether this manager has permanently stopped accepting loading or mutation commands. */
  private disposed = false;

  /** Create one loading manager over facade-owned descriptor and ready-payload storage. */
  constructor(options: TraceChunkLoadingManagerOptions<TPayload, TDescriptor>) {
    this.identityKey = options.identityKey;
    this.storage = options.storage;
    this.selectionPolicy = options.selectionPolicy;
  }

  /** Whether this manager has permanently stopped loading while retaining ready payloads. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Publish one already-finalized direct payload as the canonical ready value. */
  storeReadyPayloadFromDirectMutation(
    params: TraceChunkLoadingDirectReadyPayloadParams<TPayload>,
  ): TPayload {
    this.assertNotDisposed();
    return this.withDeferredActiveDescriptorLoadEvents(() => {
      this.invalidateActiveDescriptorLoadForDirectMutation([params.chunkKey]);
      const removedPayloads = this.removeStoredChunks([params.chunkKey]);
      this.storage.setReadyPayload(params.chunkKey, params.readyPayload);
      this.retainChunkAdvertisedSpanCount(params.chunkKey, params.advertisedSpanCount);
      this.failedChunkErrors.delete(params.chunkKey);
      this.abortRemovedPendingPayloads(removedPayloads);
      this.cancelPendingChunksWithoutOwners();
      return params.readyPayload.payload;
    });
  }

  /** Replace the active descriptor catalog without evicting stored payloads. */
  replaceDescriptors(descriptors: TraceChunkDescriptorCatalog<TDescriptor>): void {
    this.assertNotDisposed();
    if (haveSameDescriptorCatalog(this.storage.getDescriptorCatalog(), descriptors)) {
      return;
    }
    this.withDeferredActiveDescriptorLoadEvents(() => {
      this.installDescriptorCatalog(descriptors);
      const retiredActiveChunkKeys =
        this.activeDescriptorLoad?.chunkKeys.filter(
          (chunkKey) => this.storage.getDescriptor(chunkKey) === undefined,
        ) ?? [];
      if (retiredActiveChunkKeys.length > 0) {
        this.invalidateActiveDescriptorLoadForExternalAttempt(retiredActiveChunkKeys);
      }
      this.cancelPendingChunksWithoutOwners();
    });
  }

  /** Return advertised spans retained by ready or pending chunks, including retired descriptors. */
  getRetainedAdvertisedSpanCount(): number {
    return this.retainedAdvertisedSpanCount;
  }

  /** Return cheap retained-state counters without walking stored payloads. */
  getDiagnostics(): TraceChunkStoreDiagnostics {
    const activeLoad = this.activeDescriptorLoad;
    return {
      descriptorCount: this.storage.getDescriptorCount(),
      readyChunkCount: this.storage.getReadyPayloadCount(),
      pendingChunkCount: this.pendingPayloads.size,
      failedChunkCount: this.failedChunkErrors.size,
      activeDescriptorSelectionCount:
        activeLoad &&
        activeLoad.snapshot.status !== 'cancelled' &&
        activeLoad.snapshot.status !== 'superseded'
          ? 1
          : 0,
    };
  }

  /** Explicitly unload retained ready chunks and cancel matching pending loads. */
  unloadChunks(chunkKeys: readonly string[]): TraceChunkStoreUnloadSummary {
    this.assertNotDisposed();
    return this.withDeferredActiveDescriptorLoadEvents(() => {
      this.invalidateActiveDescriptorLoadForDirectMutation(chunkKeys);
      const summary = this.unloadStoredChunks(chunkKeys);
      this.cancelPendingChunksWithoutOwners();
      return summary;
    });
  }

  /** Unload only chunks held by neither the active foreground selection nor a background lease. */
  unloadUnownedChunks(chunkKeys: readonly string[]): TraceChunkStoreUnloadSummary {
    this.assertNotDisposed();
    return this.withDeferredActiveDescriptorLoadEvents(() => {
      const activeLoad = this.activeDescriptorLoad;
      const foregroundChunkKeys =
        activeLoad &&
        activeLoad.snapshot.status !== 'cancelled' &&
        activeLoad.snapshot.status !== 'superseded'
          ? activeLoad.chunkKeySet
          : null;
      const unownedChunkKeys = chunkKeys.filter(
        (chunkKey) =>
          !foregroundChunkKeys?.has(chunkKey) && !this.backgroundChunkLoadOwnerCounts.has(chunkKey),
      );
      const summary = this.unloadStoredChunks(unownedChunkKeys);
      this.cancelPendingChunksWithoutOwners();
      return summary;
    });
  }

  /**
   * Accept one canonical foreground descriptor selection or reuse its current generation.
   *
   * Equality is defined only by the ordered registered chunk keys. Recreated arrays,
   * descriptors, loaders, renders, and subscribers therefore cannot restart active work.
   */
  setActiveChunkDescriptorSelectionAndLoad(
    params: TraceChunkStoreActiveDescriptorLoadParams<TPayload, TDescriptor>,
  ): TraceChunkStoreActiveDescriptorLoadHandle {
    this.assertNotDisposed();
    const catalog = params.catalog;
    const hasCatalogChange =
      catalog !== undefined &&
      !haveSameDescriptorCatalog(this.storage.getDescriptorCatalog(), catalog);
    const descriptorMap =
      hasCatalogChange && catalog !== undefined ? buildTraceChunkDescriptorMap(catalog) : undefined;
    if (hasCatalogChange && catalog !== undefined && descriptorMap?.size !== catalog.length) {
      throw new Error('Trace chunk descriptor catalogs must contain unique chunk keys.');
    }
    const descriptors = this.resolveRegisteredDescriptors(params.descriptors, descriptorMap);
    const chunkKeys = descriptors.map((descriptor) => descriptor.chunkKey);

    return this.withDeferredActiveDescriptorLoadEvents(() => {
      if (hasCatalogChange && catalog !== undefined) {
        this.installDescriptorCatalog(catalog);
      }
      const activeLoad = this.activeDescriptorLoad;
      if (
        activeLoad &&
        haveSameOrderedChunkKeys(activeLoad.chunkKeys, chunkKeys) &&
        activeLoad.isReusable &&
        activeLoad.snapshot.status !== 'cancelled' &&
        activeLoad.snapshot.status !== 'superseded' &&
        (activeLoad.snapshot.status !== 'ready' ||
          activeLoad.chunkKeys.every(
            (chunkKey) => this.storage.getReadyPayload(chunkKey) !== undefined,
          ))
      ) {
        if (hasCatalogChange) {
          this.cancelPendingChunksWithoutOwners();
        }
        return activeLoad.handle;
      }

      return this.startActiveDescriptorLoadCommitted({
        descriptors,
        loadChunk: params.loadChunk,
        reloadReadyChunks: false,
      });
    });
  }

  /** Explicitly retry missing payloads or reload every payload in the active selection. */
  restartActiveDescriptorLoad(
    params: TraceChunkStoreActiveDescriptorLoadRestartParams<TPayload, TDescriptor>,
  ): TraceChunkStoreActiveDescriptorLoadHandle | null {
    this.assertNotDisposed();
    const activeLoad = this.activeDescriptorLoad;
    if (!activeLoad || !areSameTraceChunkLoadRequests(activeLoad.request, params.expectedRequest)) {
      return null;
    }

    const descriptors = this.resolveRegisteredChunkKeys(activeLoad.chunkKeys);
    if (!descriptors) {
      activeLoad.isReusable = false;
      return null;
    }
    return this.startActiveDescriptorLoad({
      descriptors,
      loadChunk: params.loadChunk,
      reloadReadyChunks: params.mode === 'reload',
    });
  }

  /** Cancel the expected active descriptor generation without relying on observer lifetime. */
  cancelActiveDescriptorLoad(
    expectedRequest: TraceChunkStoreActiveDescriptorLoadRequestRef,
  ): boolean {
    if (this.disposed) {
      return false;
    }
    return this.withDeferredActiveDescriptorLoadEvents(() =>
      this.terminateActiveDescriptorLoad(expectedRequest, 'cancelled'),
    );
  }

  /** Supersede the expected generation when a higher-level owner replaces this manager. */
  supersedeActiveDescriptorLoad(
    expectedRequest: TraceChunkStoreActiveDescriptorLoadRequestRef,
  ): boolean {
    if (this.disposed) {
      return false;
    }
    return this.withDeferredActiveDescriptorLoadEvents(() =>
      this.terminateActiveDescriptorLoad(expectedRequest, 'superseded'),
    );
  }

  /** Return the current immutable foreground descriptor-load snapshot, when one exists. */
  getActiveDescriptorLoadSnapshot(): TraceChunkStoreActiveDescriptorLoadSnapshot | null {
    return this.activeDescriptorLoad?.snapshot ?? null;
  }

  /** Subscribe to foreground descriptor-load transitions without acquiring work ownership. */
  subscribeActiveDescriptorLoad(listener: TraceChunkStoreActiveDescriptorLoadListener): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.activeDescriptorLoadListeners.add(listener);
    return () => {
      this.activeDescriptorLoadListeners.delete(listener);
    };
  }

  /**
   * Fetch registered descriptors without changing the active foreground selection.
   */
  async prefetchChunks(
    params: TraceChunkStorePrefetchParams<TPayload, TDescriptor>,
  ): Promise<TraceChunkStorePrefetchResult> {
    this.assertNotDisposed();
    if (params.signal?.aborted) {
      throw new TraceChunkStoreLoadCancelledError('Trace chunk prefetch was cancelled.');
    }

    const descriptors: TDescriptor[] = [];
    const requestedChunkKeys = new Set<string>();
    params.descriptors.forEach((descriptor) => {
      if (requestedChunkKeys.has(descriptor.chunkKey)) {
        return;
      }
      const registeredDescriptor = this.storage.getDescriptor(descriptor.chunkKey);
      if (!registeredDescriptor) {
        throw new Error(`Unknown trace chunk descriptor ${descriptor.chunkKey}.`);
      }
      requestedChunkKeys.add(descriptor.chunkKey);
      descriptors.push(registeredDescriptor);
    });

    descriptors.forEach((descriptor) => {
      this.backgroundChunkLoadOwnerCounts.set(
        descriptor.chunkKey,
        (this.backgroundChunkLoadOwnerCounts.get(descriptor.chunkKey) ?? 0) + 1,
      );
    });

    let hasReleasedOwnership = false;
    const releaseOwnership = () => {
      if (hasReleasedOwnership) {
        return;
      }
      hasReleasedOwnership = true;
      descriptors.forEach((descriptor) => {
        const ownerCount = this.backgroundChunkLoadOwnerCounts.get(descriptor.chunkKey) ?? 0;
        if (ownerCount <= 1) {
          this.backgroundChunkLoadOwnerCounts.delete(descriptor.chunkKey);
          return;
        }
        this.backgroundChunkLoadOwnerCounts.set(descriptor.chunkKey, ownerCount - 1);
      });
      this.cancelPendingChunksWithoutOwners();
    };

    let rejectCancellation: ((error: TraceChunkStoreLoadCancelledError) => void) | undefined;
    const cancellationPromise = params.signal
      ? new Promise<never>((_resolve, reject) => {
          rejectCancellation = reject;
        })
      : null;
    const handleAbort = () => {
      releaseOwnership();
      rejectCancellation?.(
        new TraceChunkStoreLoadCancelledError('Trace chunk prefetch was cancelled.'),
      );
    };
    params.signal?.addEventListener('abort', handleAbort, { once: true });

    try {
      const loadPromise = this.loadDescriptors({
        descriptors,
        loadChunk: params.loadChunk,
        signal: params.signal,
        onProgress: (progress) => {
          if (!params.signal?.aborted) {
            params.onProgress?.(progress);
          }
        },
      });
      if (params.signal?.aborted) {
        this.cancelPendingChunksWithoutOwners();
      }
      return cancellationPromise
        ? await Promise.race([loadPromise, cancellationPromise])
        : await loadPromise;
    } finally {
      params.signal?.removeEventListener('abort', handleAbort);
      releaseOwnership();
      this.cancelPendingChunksWithoutOwners();
    }
  }

  /** Permanently stop loading and release source handoffs while retaining finalized payloads. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.activeDescriptorLoadListeners.clear();
    this.activeDescriptorLoadEventQueue.length = 0;
    this.withDeferredActiveDescriptorLoadEvents(() => {
      this.backgroundChunkLoadOwnerCounts.clear();
      const activeLoad = this.activeDescriptorLoad;
      if (activeLoad && !activeLoad.isTerminal) {
        this.terminateActiveDescriptorLoad(activeLoad.request, 'cancelled', false);
      }
      this.activeDescriptorLoad = null;
      this.storage.releaseAllReadyPayloadSourceData();
      this.failedChunkErrors.clear();
      this.cancelPendingChunksWithoutOwners();
    });
    this.activeDescriptorLoadEventQueue.length = 0;
  }

  /** Select matching and visible descriptors through the facade-provided policy. */
  select(params: {
    /** Inclusive UTC millisecond window requested by the caller. */
    window: TraceChunkSelectionWindow;
    /** Maximum advertised spans to select, or null for unlimited. */
    spanBudget: number | null;
  }): TraceChunkSelection<TDescriptor> {
    return this.selectionPolicy.select({
      descriptors: this.storage.getDescriptorCatalog(),
      windowDescriptors: this.storage.getDescriptorsOverlappingWindow(params.window),
      getDescriptor: (chunkKey) => this.storage.getDescriptor(chunkKey),
      window: params.window,
      spanBudget: params.spanBudget,
    });
  }

  /** Return current retained or in-flight state for one chunk key. */
  getChunkLoadState(chunkKey: string): TraceChunkLoadState {
    if (this.storage.getReadyPayload(chunkKey)) {
      return 'ready';
    }
    if (this.pendingPayloads.has(chunkKey)) {
      return 'pending';
    }
    if (this.failedChunkErrors.has(chunkKey)) {
      return 'failed';
    }
    return 'not-loaded';
  }

  /** Return the retained error from the latest failed load attempt, when available. */
  getChunkLoadError(chunkKey: string): unknown | null {
    return this.failedChunkErrors.get(chunkKey) ?? null;
  }

  /** Reject new loading or payload mutations after permanent owner disposal. */
  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('TraceChunkStore has been disposed.');
    }
  }

  /** Install one catalog and refresh retained counts without retiring foreground ownership. */
  private installDescriptorCatalog(descriptors: TraceChunkDescriptorCatalog<TDescriptor>): void {
    this.storage.installDescriptorCatalog(descriptors);
    for (const descriptor of descriptors) {
      if (this.retainedAdvertisedSpanCounts.has(descriptor.chunkKey)) {
        this.retainChunkAdvertisedSpanCount(descriptor.chunkKey, descriptor.advertisedSpanCount);
      }
    }
  }

  /** Invalidate a matching foreground request before direct payload mutation continues. */
  private invalidateActiveDescriptorLoadForDirectMutation(chunkKeys: readonly string[]): void {
    this.invalidateActiveDescriptorLoad(chunkKeys, 'cancelled', false);
  }

  /** Invalidate a matching foreground request before an out-of-band retry starts. */
  private invalidateActiveDescriptorLoadForExternalAttempt(chunkKeys: readonly string[]): void {
    this.invalidateActiveDescriptorLoad(chunkKeys, 'superseded', true);
  }

  /** Invalidate current request ownership when another command mutates a selected chunk. */
  private invalidateActiveDescriptorLoad(
    chunkKeys: readonly string[],
    pendingStatus: 'cancelled' | 'superseded',
    cancelUnownedPayloads: boolean,
  ): void {
    const activeLoad = this.activeDescriptorLoad;
    if (!activeLoad || !chunkKeys.some((chunkKey) => activeLoad.chunkKeySet.has(chunkKey))) {
      return;
    }
    activeLoad.isReusable = false;
    if (!activeLoad.isTerminal) {
      this.terminateActiveDescriptorLoad(activeLoad.request, pendingStatus, cancelUnownedPayloads);
      return;
    }
    this.activeDescriptorLoad = null;
    this.enqueueActiveDescriptorLoadEvent({
      request: activeLoad.request,
      snapshot: null,
      changedChunkKeys: filterOrderedChunkKeys(activeLoad.chunkKeys, new Set(chunkKeys)),
      newReadyChunkKeys: [],
    });
  }

  /** Unload retained payload state without changing a newly installed reload generation. */
  private unloadStoredChunks(chunkKeys: readonly string[]): TraceChunkStoreUnloadSummary {
    const removedPayloads = this.removeStoredChunks(chunkKeys);
    this.abortRemovedPendingPayloads(removedPayloads);
    return removedPayloads.summary;
  }

  /** Remove canonical payload state and defer AbortSignal callbacks until the caller is ready. */
  private removeStoredChunks(chunkKeys: readonly string[]): RemovedTraceChunkPayloads<TPayload> {
    let unloadedReadyChunkCount = 0;
    let cancelledPendingChunkCount = 0;
    let clearedFailedChunkCount = 0;
    const pendingPayloadsToAbort: PendingTraceChunkLoad<TPayload>[] = [];

    chunkKeys.forEach((chunkKey) => {
      this.invalidateChunkLoadGeneration(chunkKey);
      if (this.storage.deleteReadyPayload(chunkKey)) {
        unloadedReadyChunkCount += 1;
      }
      const pendingPayload = this.pendingPayloads.get(chunkKey);
      if (pendingPayload) {
        this.pendingPayloads.delete(chunkKey);
        pendingPayloadsToAbort.push(pendingPayload);
        cancelledPendingChunkCount += 1;
      }
      this.releaseRetainedChunkAdvertisedSpanCount(chunkKey);
      if (this.failedChunkErrors.delete(chunkKey)) {
        clearedFailedChunkCount += 1;
      }
    });

    return {
      summary: {
        requestedChunkCount: chunkKeys.length,
        unloadedReadyChunkCount,
        cancelledPendingChunkCount,
        clearedFailedChunkCount,
      },
      pendingPayloadsToAbort,
    };
  }

  /** Abort attempts whose canonical pending entries have already been removed. */
  private abortRemovedPendingPayloads(removedPayloads: RemovedTraceChunkPayloads<TPayload>): void {
    removedPayloads.pendingPayloadsToAbort.forEach((pendingPayload) => {
      pendingPayload.abortController.abort();
    });
  }

  /** Finish an expected foreground request with an explicit owner-level terminal reason. */
  private terminateActiveDescriptorLoad(
    expectedRequest: TraceChunkStoreActiveDescriptorLoadRequestRef,
    status: 'cancelled' | 'superseded',
    cancelUnownedPayloads = true,
  ): boolean {
    const activeLoad = this.activeDescriptorLoad;
    if (
      !activeLoad ||
      activeLoad.isTerminal ||
      !areSameTraceChunkLoadRequests(activeLoad.request, expectedRequest)
    ) {
      return false;
    }

    activeLoad.isReusable = false;
    if (status === 'cancelled') {
      activeLoad.pendingChunkKeys.forEach((chunkKey) => {
        activeLoad.cancelledChunkKeys.add(chunkKey);
      });
      activeLoad.pendingChunkKeys.clear();
    }
    this.finishActiveDescriptorLoad(activeLoad, status, activeLoad.chunkKeys, []);
    if (cancelUnownedPayloads) {
      this.cancelPendingChunksWithoutOwners();
    }
    return true;
  }

  /** Start one foreground descriptor-load generation after command validation. */
  private startActiveDescriptorLoad(
    params: StartActiveTraceChunkDescriptorLoadParams<TPayload, TDescriptor>,
  ): TraceChunkStoreActiveDescriptorLoadHandle {
    return this.withDeferredActiveDescriptorLoadEvents(() =>
      this.startActiveDescriptorLoadCommitted(params),
    );
  }

  /** Install one foreground generation before deferred lifecycle observers resume. */
  private startActiveDescriptorLoadCommitted(
    params: StartActiveTraceChunkDescriptorLoadParams<TPayload, TDescriptor>,
  ): TraceChunkStoreActiveDescriptorLoadHandle {
    const request: TraceChunkStoreActiveDescriptorLoadRequestRef = {
      storeIdentityKey: this.identityKey,
      generation: this.activeDescriptorLoadGeneration + 1,
    };
    this.activeDescriptorLoadGeneration = request.generation;
    let resolveCompletion: (outcome: TraceChunkStoreActiveDescriptorLoadOutcome) => void = () =>
      undefined;
    const completion = new Promise<TraceChunkStoreActiveDescriptorLoadOutcome>((resolve) => {
      resolveCompletion = resolve;
    });
    const chunkKeys = params.descriptors.map((descriptor) => descriptor.chunkKey);
    const handle: TraceChunkStoreActiveDescriptorLoadHandle = { request, completion };
    const activeLoad: ActiveTraceChunkDescriptorLoad = {
      request,
      chunkKeys,
      chunkKeySet: new Set(chunkKeys),
      handle,
      resolveCompletion,
      readyChunkKeys: new Set<string>(),
      pendingChunkKeys: new Set(chunkKeys),
      failuresByChunkKey: new Map<string, unknown>(),
      skippedChunkKeys: new Set<string>(),
      cancelledChunkKeys: new Set<string>(),
      snapshot: {
        request,
        status: 'loading',
        chunkKeys,
        summary: {
          requestedChunkCount: chunkKeys.length,
          readyChunkCount: 0,
          pendingChunkCount: chunkKeys.length,
          failedChunkCount: 0,
          skippedChunkCount: 0,
          cancelledChunkCount: 0,
          reusedReadyChunkCount: 0,
          reusedPendingChunkCount: 0,
          fetchedChunkCount: 0,
        },
        firstFailure: null,
      },
      reusedReadyChunkCount: 0,
      reusedPendingChunkCount: 0,
      fetchedChunkCount: 0,
      isTerminal: false,
      isReusable: true,
    };
    const previousActiveLoad = this.activeDescriptorLoad;
    this.activeDescriptorLoad = activeLoad;

    if (previousActiveLoad && !previousActiveLoad.isTerminal) {
      this.finishActiveDescriptorLoad(
        previousActiveLoad,
        'superseded',
        [...previousActiveLoad.pendingChunkKeys],
        [],
      );
    }
    if (activeLoad.isTerminal) {
      return handle;
    }
    if (params.reloadReadyChunks) {
      this.unloadStoredChunks(chunkKeys);
    }
    this.cancelPendingChunksWithoutOwners();
    if (activeLoad.isTerminal) {
      return handle;
    }

    const initiallyReadyChunkKeys: string[] = [];
    for (const descriptor of params.descriptors) {
      if (this.storage.getReadyPayload(descriptor.chunkKey)) {
        activeLoad.pendingChunkKeys.delete(descriptor.chunkKey);
        activeLoad.readyChunkKeys.add(descriptor.chunkKey);
        activeLoad.reusedReadyChunkCount += 1;
        initiallyReadyChunkKeys.push(descriptor.chunkKey);
      } else if (this.pendingPayloads.has(descriptor.chunkKey)) {
        activeLoad.reusedPendingChunkCount += 1;
      }
    }
    activeLoad.snapshot = this.buildActiveDescriptorLoadSnapshot(activeLoad, 'loading');

    for (const descriptor of params.descriptors) {
      if (activeLoad.readyChunkKeys.has(descriptor.chunkKey)) {
        continue;
      }
      const payloadLoad = this.getOrStartDescriptorPayloadLoad(
        descriptor,
        params.loadChunk,
        activeLoad.request,
        (disposition) => {
          if (disposition === 'fetched') {
            activeLoad.fetchedChunkCount += 1;
            activeLoad.snapshot = this.buildActiveDescriptorLoadSnapshot(activeLoad, 'loading');
          }
        },
      );
      if (activeLoad.isTerminal) {
        void payloadLoad.promise.catch(() => undefined);
        this.cancelPendingChunksWithoutOwners();
        break;
      }
      if (payloadLoad.disposition === 'ready') {
        this.recordActiveDescriptorChunkReady(activeLoad, descriptor);
        initiallyReadyChunkKeys.push(descriptor.chunkKey);
        continue;
      }
      void payloadLoad.promise.catch(() => undefined);
    }

    if (activeLoad.isTerminal) {
      return handle;
    }
    if (activeLoad.pendingChunkKeys.size === 0) {
      this.finishActiveDescriptorLoad(activeLoad, 'ready', chunkKeys, initiallyReadyChunkKeys);
    } else {
      activeLoad.snapshot = this.buildActiveDescriptorLoadSnapshot(activeLoad, 'loading');
      this.emitActiveDescriptorLoadEvent(activeLoad, chunkKeys, initiallyReadyChunkKeys);
    }
    return handle;
  }

  /** Record one synchronously reused ready descriptor without emitting an individual event. */
  private recordActiveDescriptorChunkReady(
    activeLoad: ActiveTraceChunkDescriptorLoad,
    descriptor: TDescriptor,
  ): void {
    if (!activeLoad.pendingChunkKeys.delete(descriptor.chunkKey)) {
      return;
    }
    activeLoad.readyChunkKeys.add(descriptor.chunkKey);
  }

  /** Settle one asynchronous descriptor attempt and publish its request-local transition. */
  private settleActiveDescriptorChunk(
    activeLoad: ActiveTraceChunkDescriptorLoad,
    chunkKey: string,
    status: 'ready' | 'failed' | 'skipped' | 'cancelled',
    error?: unknown,
  ): void {
    if (activeLoad.isTerminal || !activeLoad.pendingChunkKeys.delete(chunkKey)) {
      return;
    }

    const newReadyChunkKeys: string[] = [];
    if (status === 'ready') {
      activeLoad.readyChunkKeys.add(chunkKey);
      newReadyChunkKeys.push(chunkKey);
    } else if (status === 'failed') {
      activeLoad.failuresByChunkKey.set(chunkKey, error);
    } else if (status === 'skipped') {
      activeLoad.skippedChunkKeys.add(chunkKey);
    } else {
      activeLoad.cancelledChunkKeys.add(chunkKey);
    }

    if (activeLoad.pendingChunkKeys.size > 0) {
      activeLoad.snapshot = this.buildActiveDescriptorLoadSnapshot(activeLoad, 'loading');
      this.emitActiveDescriptorLoadEvent(activeLoad, [chunkKey], newReadyChunkKeys);
    } else {
      const terminalStatus = getActiveDescriptorLoadTerminalStatus(activeLoad);
      this.finishActiveDescriptorLoad(activeLoad, terminalStatus, [chunkKey], newReadyChunkKeys);
    }
  }

  /** Commit canonical settlement to the currently accepted foreground selection. */
  private commitDescriptorPayloadLoadSettlement(
    descriptor: TDescriptor,
    loadGeneration: number,
    status: 'ready' | 'failed' | 'skipped' | 'cancelled',
    error?: unknown,
  ): void {
    if (!this.isCurrentChunkLoad(descriptor.chunkKey, loadGeneration)) {
      return;
    }

    const activeLoad = this.activeDescriptorLoad;
    if (activeLoad?.pendingChunkKeys.has(descriptor.chunkKey)) {
      this.settleActiveDescriptorChunk(activeLoad, descriptor.chunkKey, status, error);
    }
  }

  /** Publish and resolve exactly one terminal state for a foreground generation. */
  private finishActiveDescriptorLoad(
    activeLoad: ActiveTraceChunkDescriptorLoad,
    status: Exclude<TraceChunkStoreActiveDescriptorLoadStatus, 'loading'>,
    changedChunkKeys: readonly string[],
    newReadyChunkKeys: readonly string[],
  ): void {
    if (activeLoad.isTerminal) {
      return;
    }
    activeLoad.isTerminal = true;
    const outcome = this.buildActiveDescriptorLoadOutcome(activeLoad, status);
    activeLoad.snapshot = outcome;
    activeLoad.readyChunkKeys.clear();
    activeLoad.pendingChunkKeys.clear();
    activeLoad.failuresByChunkKey.clear();
    activeLoad.skippedChunkKeys.clear();
    activeLoad.cancelledChunkKeys.clear();
    activeLoad.resolveCompletion(outcome);
    this.emitActiveDescriptorLoadEvent(activeLoad, changedChunkKeys, newReadyChunkKeys);
  }

  /** Build one immutable snapshot from current request-local descriptor settlements. */
  private buildActiveDescriptorLoadSnapshot(
    activeLoad: ActiveTraceChunkDescriptorLoad,
    status: 'loading',
  ): TraceChunkStoreActiveDescriptorLoadSnapshot {
    const firstFailureEntry = activeLoad.failuresByChunkKey.entries().next().value;
    return {
      request: activeLoad.request,
      status,
      chunkKeys: activeLoad.chunkKeys,
      summary: {
        requestedChunkCount: activeLoad.chunkKeys.length,
        readyChunkCount: activeLoad.readyChunkKeys.size,
        pendingChunkCount: activeLoad.pendingChunkKeys.size,
        failedChunkCount: activeLoad.failuresByChunkKey.size,
        skippedChunkCount: activeLoad.skippedChunkKeys.size,
        cancelledChunkCount: activeLoad.cancelledChunkKeys.size,
        reusedReadyChunkCount: activeLoad.reusedReadyChunkCount,
        reusedPendingChunkCount: activeLoad.reusedPendingChunkCount,
        fetchedChunkCount: activeLoad.fetchedChunkCount,
      },
      firstFailure: firstFailureEntry
        ? { chunkKey: firstFailureEntry[0], error: firstFailureEntry[1] }
        : null,
    };
  }

  /** Build detailed terminal state once for one request-ending transition. */
  private buildActiveDescriptorLoadOutcome(
    activeLoad: ActiveTraceChunkDescriptorLoad,
    status: Exclude<TraceChunkStoreActiveDescriptorLoadStatus, 'loading'>,
  ): TraceChunkStoreActiveDescriptorLoadOutcome {
    const snapshot = this.buildActiveDescriptorLoadSnapshot(activeLoad, 'loading');
    const failures = activeLoad.chunkKeys.flatMap((chunkKey) => {
      if (!activeLoad.failuresByChunkKey.has(chunkKey)) {
        return [];
      }
      return [
        {
          chunkKey,
          error: activeLoad.failuresByChunkKey.get(chunkKey),
        } satisfies TraceChunkStoreActiveDescriptorLoadFailure,
      ];
    });
    return {
      ...snapshot,
      status,
      failures,
      skippedChunkKeys: filterOrderedChunkKeys(activeLoad.chunkKeys, activeLoad.skippedChunkKeys),
      cancelledChunkKeys: filterOrderedChunkKeys(
        activeLoad.chunkKeys,
        activeLoad.cancelledChunkKeys,
      ),
    };
  }

  /** Notify lifecycle observers after state is committed, isolating observer failures. */
  private emitActiveDescriptorLoadEvent(
    activeLoad: ActiveTraceChunkDescriptorLoad,
    changedChunkKeys: readonly string[],
    newReadyChunkKeys: readonly string[],
  ): void {
    this.enqueueActiveDescriptorLoadEvent({
      request: activeLoad.request,
      snapshot: activeLoad.snapshot,
      changedChunkKeys: [...changedChunkKeys],
      newReadyChunkKeys: [...newReadyChunkKeys],
    });
  }

  /** Enqueue one lifecycle event and serialize delivery across reentrant commands. */
  private enqueueActiveDescriptorLoadEvent(event: TraceChunkStoreActiveDescriptorLoadEvent): void {
    this.activeDescriptorLoadEventQueue.push(event);
    this.drainActiveDescriptorLoadEvents();
  }

  /** Run one synchronous mutation before publishing lifecycle events it produces. */
  private withDeferredActiveDescriptorLoadEvents<TResult>(operation: () => TResult): TResult {
    this.activeDescriptorLoadEventDeferralDepth += 1;
    try {
      return operation();
    } finally {
      this.activeDescriptorLoadEventDeferralDepth -= 1;
      this.drainActiveDescriptorLoadEvents();
    }
  }

  /** Drain queued lifecycle events unless a mutation or earlier observer dispatch is active. */
  private drainActiveDescriptorLoadEvents(): void {
    if (
      this.isDispatchingActiveDescriptorLoadEvents ||
      this.activeDescriptorLoadEventDeferralDepth > 0
    ) {
      return;
    }

    this.isDispatchingActiveDescriptorLoadEvents = true;
    try {
      let nextEvent = this.activeDescriptorLoadEventQueue.shift();
      while (nextEvent) {
        const currentEvent = nextEvent;
        const listeners = [...this.activeDescriptorLoadListeners];
        listeners.forEach((listener) => {
          if (this.disposed) {
            return;
          }
          try {
            listener(currentEvent);
          } catch (error) {
            log.warn('TraceChunkStore active descriptor-load listener failed', error)();
          }
        });
        nextEvent = this.activeDescriptorLoadEventQueue.shift();
      }
    } finally {
      this.isDispatchingActiveDescriptorLoadEvents = false;
    }
  }

  /** Resolve and deduplicate requested descriptors without mutating active state. */
  private resolveRegisteredDescriptors(
    descriptors: readonly TDescriptor[],
    descriptorMap?: ReadonlyMap<string, TDescriptor>,
  ): readonly TDescriptor[] {
    const resolvedDescriptors: TDescriptor[] = [];
    const requestedChunkKeys = new Set<string>();
    descriptors.forEach((descriptor) => {
      if (requestedChunkKeys.has(descriptor.chunkKey)) {
        return;
      }
      const registeredDescriptor = descriptorMap
        ? descriptorMap.get(descriptor.chunkKey)
        : this.storage.getDescriptor(descriptor.chunkKey);
      if (!registeredDescriptor) {
        throw new Error(`Unknown trace chunk descriptor ${descriptor.chunkKey}.`);
      }
      requestedChunkKeys.add(descriptor.chunkKey);
      resolvedDescriptors.push(registeredDescriptor);
    });
    return resolvedDescriptors;
  }

  /** Resolve current descriptors for an accepted ordered selection after catalog refreshes. */
  private resolveRegisteredChunkKeys(chunkKeys: readonly string[]): readonly TDescriptor[] | null {
    const descriptors: TDescriptor[] = [];
    for (const chunkKey of chunkKeys) {
      const descriptor = this.storage.getDescriptor(chunkKey);
      if (!descriptor) {
        return null;
      }
      descriptors.push(descriptor);
    }
    return descriptors;
  }

  /** Reuse or start one manager-owned payload promise for a registered descriptor. */
  private getOrStartDescriptorPayloadLoad(
    descriptor: TDescriptor,
    loadChunk: (
      descriptor: TDescriptor,
      context: TraceChunkLoadContext,
    ) => Promise<TraceChunkStoreLoadResult<TPayload>>,
    activeRequestOwner?: TraceChunkStoreActiveDescriptorLoadRequestRef,
    onDisposition?: (disposition: TraceChunkPayloadLoadDisposition) => void,
  ): TraceChunkPayloadLoad<TPayload> {
    return this.withDeferredActiveDescriptorLoadEvents(() =>
      this.getOrStartDescriptorPayloadLoadCommitted(
        descriptor,
        loadChunk,
        activeRequestOwner,
        onDisposition,
      ),
    );
  }

  /** Reuse or install one canonical payload attempt before deferred observers resume. */
  private getOrStartDescriptorPayloadLoadCommitted(
    descriptor: TDescriptor,
    loadChunk: (
      descriptor: TDescriptor,
      context: TraceChunkLoadContext,
    ) => Promise<TraceChunkStoreLoadResult<TPayload>>,
    activeRequestOwner?: TraceChunkStoreActiveDescriptorLoadRequestRef,
    onDisposition?: (disposition: TraceChunkPayloadLoadDisposition) => void,
  ): TraceChunkPayloadLoad<TPayload> {
    if (this.disposed) {
      throw new TraceChunkStoreLoadCancelledError('Trace chunk loading store was disposed.');
    }
    const existingReadyPayload = this.storage.getReadyPayload(descriptor.chunkKey);
    if (existingReadyPayload) {
      onDisposition?.('ready');
      return {
        disposition: 'ready',
        promise: Promise.resolve(existingReadyPayload.payload),
        readyPayload: existingReadyPayload.payload,
      };
    }

    const pendingPayload = this.pendingPayloads.get(descriptor.chunkKey);
    if (pendingPayload) {
      onDisposition?.('pending');
      return { disposition: 'pending', promise: pendingPayload.promise };
    }

    const activeLoad = this.activeDescriptorLoad;
    if (
      activeLoad?.chunkKeySet.has(descriptor.chunkKey) &&
      activeLoad.request !== activeRequestOwner
    ) {
      this.invalidateActiveDescriptorLoadForExternalAttempt([descriptor.chunkKey]);
    }
    this.failedChunkErrors.delete(descriptor.chunkKey);
    const loadGeneration = this.invalidateChunkLoadGeneration(descriptor.chunkKey);
    const abortController = new AbortController();
    let resolveLoader: (payload: TraceChunkStoreLoadResult<TPayload>) => void = () => undefined;
    let rejectLoader: (error: unknown) => void = () => undefined;
    const loaderPromise = new Promise<TraceChunkStoreLoadResult<TPayload>>((resolve, reject) => {
      resolveLoader = resolve;
      rejectLoader = reject;
    });
    // Manager-owned waiters must settle even when a source ignores its cancellation signal.
    const rejectAbortedLoader = () => {
      rejectLoader(
        new TraceChunkStoreLoadCancelledError(
          `Trace chunk ${descriptor.chunkKey} load was cancelled.`,
        ),
      );
    };
    abortController.signal.addEventListener('abort', rejectAbortedLoader, { once: true });
    const fetchPromise = loaderPromise
      .then((loadedPayload) => {
        this.assertCurrentChunkLoad(descriptor.chunkKey, loadGeneration);
        const readyPayload = this.storage.prepareLoadedPayload(descriptor, loadedPayload);
        this.storage.setReadyPayload(descriptor.chunkKey, readyPayload);
        this.failedChunkErrors.delete(descriptor.chunkKey);
        return readyPayload.payload;
      })
      .catch((error: unknown) => {
        const normalizedError = normalizeTraceChunkLoadError({
          abortController,
          error,
          chunkKey: descriptor.chunkKey,
        });
        if (
          this.isCurrentChunkLoad(descriptor.chunkKey, loadGeneration) &&
          !isTraceChunkStoreLoadSkippedError(normalizedError) &&
          !isTraceChunkStoreLoadCancelledError(normalizedError)
        ) {
          this.failedChunkErrors.set(descriptor.chunkKey, normalizedError);
        }
        throw normalizedError;
      })
      .finally(() => {
        abortController.signal.removeEventListener('abort', rejectAbortedLoader);
        if (this.isCurrentChunkLoad(descriptor.chunkKey, loadGeneration)) {
          this.pendingPayloads.delete(descriptor.chunkKey);
          if (!this.storage.getReadyPayload(descriptor.chunkKey)) {
            this.releaseRetainedChunkAdvertisedSpanCount(descriptor.chunkKey);
          }
        }
      })
      .then(
        (payload) => {
          this.commitDescriptorPayloadLoadSettlement(descriptor, loadGeneration, 'ready');
          return payload;
        },
        (error: unknown) => {
          const status = isTraceChunkStoreLoadSkippedError(error)
            ? 'skipped'
            : isTraceChunkStoreLoadCancelledError(error)
              ? 'cancelled'
              : 'failed';
          this.commitDescriptorPayloadLoadSettlement(descriptor, loadGeneration, status, error);
          throw error;
        },
      );
    this.retainChunkAdvertisedSpanCount(descriptor.chunkKey, descriptor.advertisedSpanCount);
    this.pendingPayloads.set(descriptor.chunkKey, {
      promise: fetchPromise,
      abortController,
      loadGeneration,
    });
    onDisposition?.('fetched');
    try {
      void loadChunk(descriptor, { signal: abortController.signal }).then(
        resolveLoader,
        rejectLoader,
      );
    } catch (error) {
      rejectLoader(error);
    }
    return { disposition: 'fetched', promise: fetchPromise };
  }

  /** Load requested descriptors while reusing ready and pending payloads. */
  private async loadDescriptors(params: {
    /** Registered descriptors that must be ready before this load completes. */
    descriptors: readonly TDescriptor[];
    /** Caller-owned async loader for one descriptor payload. */
    loadChunk: (
      descriptor: TDescriptor,
      context: TraceChunkLoadContext,
    ) => Promise<TraceChunkStoreLoadResult<TPayload>>;
    /** Optional caller-owned signal used to stop launching additional source requests. */
    signal?: AbortSignal;
    /** Optional readiness callback used by app-level progress surfaces. */
    onProgress?: (progress: TraceChunkStoreProgress) => void;
  }): Promise<TraceChunkStorePrefetchResult> {
    let reusedReadyChunkCount = 0;
    let reusedPendingChunkCount = 0;
    let fetchedChunkCount = 0;
    let loadedChunks = 0;
    let loadedSpanCount = 0;
    const totalChunks = params.descriptors.length;
    const totalSpanCount = sumAdvertisedSpanCounts(params.descriptors);
    const reportProgress = () => {
      try {
        params.onProgress?.({ loadedChunks, totalChunks, loadedSpanCount, totalSpanCount });
      } catch (error) {
        log.warn('TraceChunkStore prefetch progress listener failed', error)();
      }
    };
    const reportChunkReady = (descriptor: TDescriptor) => {
      loadedChunks += 1;
      loadedSpanCount += descriptor.advertisedSpanCount;
      reportProgress();
    };

    const chunkPromises = params.descriptors.map(async (descriptor) => {
      if (params.signal?.aborted) {
        return false;
      }
      const payloadLoad = this.getOrStartDescriptorPayloadLoad(descriptor, params.loadChunk);
      if (payloadLoad.disposition === 'ready') {
        reusedReadyChunkCount += 1;
        loadedChunks += 1;
        loadedSpanCount += descriptor.advertisedSpanCount;
        return true;
      }

      if (payloadLoad.disposition === 'pending') {
        reusedPendingChunkCount += 1;
      } else {
        fetchedChunkCount += 1;
      }
      return await waitForReadyPayload({
        payloadPromise: payloadLoad.promise,
        reportChunkReady: () => reportChunkReady(descriptor),
      });
    });

    reportProgress();
    const readyPayloadCount = (await Promise.all(chunkPromises)).filter(Boolean).length;
    return {
      requestedChunkCount: totalChunks,
      readyChunkCount: readyPayloadCount,
      reusedReadyChunkCount,
      reusedPendingChunkCount,
      fetchedChunkCount,
    };
  }

  /** Cancel pending payloads with no foreground descriptor selection or background owner. */
  private cancelPendingChunksWithoutOwners(): void {
    const activeChunkKeys =
      this.activeDescriptorLoad && !this.activeDescriptorLoad.isTerminal
        ? this.activeDescriptorLoad.chunkKeySet
        : null;
    const pendingPayloadsToAbort: PendingTraceChunkLoad<TPayload>[] = [];
    [...this.pendingPayloads.entries()].forEach(([chunkKey, pendingPayload]) => {
      if (activeChunkKeys?.has(chunkKey) || this.backgroundChunkLoadOwnerCounts.has(chunkKey)) {
        return;
      }
      this.invalidateChunkLoadGeneration(chunkKey);
      this.pendingPayloads.delete(chunkKey);
      pendingPayloadsToAbort.push(pendingPayload);
      if (!this.storage.getReadyPayload(chunkKey)) {
        this.releaseRetainedChunkAdvertisedSpanCount(chunkKey);
      }
    });
    pendingPayloadsToAbort.forEach((pendingPayload) => {
      pendingPayload.abortController.abort();
    });
  }

  /** Record or refresh retained advertised spans without counting one payload twice. */
  private retainChunkAdvertisedSpanCount(chunkKey: string, advertisedSpanCount: number): void {
    const previousAdvertisedSpanCount = this.retainedAdvertisedSpanCounts.get(chunkKey) ?? 0;
    this.retainedAdvertisedSpanCounts.set(chunkKey, advertisedSpanCount);
    this.retainedAdvertisedSpanCount += advertisedSpanCount - previousAdvertisedSpanCount;
  }

  /** Remove advertised spans after both ready and pending ownership have ended. */
  private releaseRetainedChunkAdvertisedSpanCount(chunkKey: string): void {
    const advertisedSpanCount = this.retainedAdvertisedSpanCounts.get(chunkKey);
    if (advertisedSpanCount === undefined) {
      return;
    }
    this.retainedAdvertisedSpanCounts.delete(chunkKey);
    this.retainedAdvertisedSpanCount -= advertisedSpanCount;
  }

  /** Advance one chunk generation so stale completions cannot be retained. */
  private invalidateChunkLoadGeneration(chunkKey: string): number {
    const nextLoadGeneration = (this.chunkLoadGenerationByKey.get(chunkKey) ?? 0) + 1;
    this.chunkLoadGenerationByKey.set(chunkKey, nextLoadGeneration);
    return nextLoadGeneration;
  }

  /** Return whether one attempt still owns the latest generation for its chunk key. */
  private isCurrentChunkLoad(chunkKey: string, loadGeneration: number): boolean {
    return this.chunkLoadGenerationByKey.get(chunkKey) === loadGeneration;
  }

  /** Throw when one stale attempt completes after a newer load or unload won. */
  private assertCurrentChunkLoad(chunkKey: string, loadGeneration: number): void {
    if (this.isCurrentChunkLoad(chunkKey, loadGeneration)) {
      return;
    }
    throw new TraceChunkStoreLoadCancelledError(`Trace chunk ${chunkKey} load was cancelled.`);
  }
}

/** Return whether two request refs identify the same manager generation. */
function areSameTraceChunkLoadRequests(
  left: TraceChunkStoreActiveDescriptorLoadRequestRef,
  right: TraceChunkStoreActiveDescriptorLoadRequestRef,
): boolean {
  return left === right;
}

/** Compare canonical catalog references directly without constructing a serialized reuse key. */
function haveSameDescriptorCatalog<TDescriptor extends TraceChunkDescriptor>(
  current: TraceChunkDescriptorCatalog<TDescriptor>,
  candidate: TraceChunkDescriptorCatalog<TDescriptor>,
): boolean {
  return (
    current === candidate ||
    (current.length === candidate.length &&
      current.every((descriptor, index) => descriptor === candidate[index]))
  );
}

/** Compare canonical descriptor selections without constructing a serialized reuse key. */
function haveSameOrderedChunkKeys(
  leftChunkKeys: readonly string[],
  rightChunkKeys: readonly string[],
): boolean {
  return (
    leftChunkKeys.length === rightChunkKeys.length &&
    leftChunkKeys.every((chunkKey, index) => chunkKey === rightChunkKeys[index])
  );
}

/** Preserve request order while selecting keys contained in one transition set. */
function filterOrderedChunkKeys(
  orderedChunkKeys: readonly string[],
  selectedChunkKeys: ReadonlySet<string>,
): readonly string[] {
  return orderedChunkKeys.filter((chunkKey) => selectedChunkKeys.has(chunkKey));
}

/** Resolve aggregate terminal state after every requested descriptor attempt settles. */
function getActiveDescriptorLoadTerminalStatus(
  activeLoad: ActiveTraceChunkDescriptorLoad,
): 'ready' | 'failed' | 'skipped' | 'cancelled' {
  if (activeLoad.failuresByChunkKey.size > 0) {
    return 'failed';
  }
  if (activeLoad.skippedChunkKeys.size > 0) {
    return 'skipped';
  }
  if (activeLoad.cancelledChunkKeys.size > 0) {
    return 'cancelled';
  }
  return 'ready';
}

/** Await one payload and treat intentional skip or cancellation as not ready. */
async function waitForReadyPayload<TPayload>(params: {
  /** Ready or pending payload promise owned by the manager. */
  payloadPromise: Promise<TPayload>;
  /** Progress callback invoked only after a descriptor has a ready payload. */
  reportChunkReady: () => void;
}): Promise<boolean> {
  try {
    await params.payloadPromise;
    params.reportChunkReady();
    return true;
  } catch (error) {
    if (!isTraceChunkStoreLoadSkippedError(error) && !isTraceChunkStoreLoadCancelledError(error)) {
      throw error;
    }
    return false;
  }
}

/** Normalize aborted source failures into the manager's retryable cancellation error. */
function normalizeTraceChunkLoadError(params: {
  /** Abort controller attached to the load attempt that failed. */
  abortController: AbortController;
  /** Error rejected by the caller-owned loader or payload finalization. */
  error: unknown;
  /** Stable chunk key owned by the failed load attempt. */
  chunkKey: string;
}): unknown {
  if (isTraceChunkStoreLoadCancelledError(params.error) || !params.abortController.signal.aborted) {
    return params.error;
  }
  return new TraceChunkStoreLoadCancelledError(
    `Trace chunk ${params.chunkKey} load was cancelled.`,
  );
}

/** Build a stable chunk-key descriptor lookup in registration order. */
function buildTraceChunkDescriptorMap<TDescriptor extends TraceChunkDescriptor>(
  descriptors: readonly TDescriptor[],
): Map<string, TDescriptor> {
  const descriptorMap = new Map<string, TDescriptor>();
  descriptors.forEach((descriptor) => {
    descriptorMap.set(descriptor.chunkKey, descriptor);
  });
  return descriptorMap;
}

/** Sum advertised span counts across one descriptor list. */
function sumAdvertisedSpanCounts(descriptors: readonly TraceChunkDescriptor[]): number {
  return descriptors.reduce(
    (spanCount, descriptor) => spanCount + descriptor.advertisedSpanCount,
    0,
  );
}

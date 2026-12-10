import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import * as traceBarrel from './index';
import * as traceChunkStoreModule from './trace-chunk-store';
import * as traceStaticSourceAdapterModule from './trace-static-source-adapter';

import type { TraceChunkDescriptor } from './trace-chunk-store';

type StoredPayload = {
  /** Test-only value retained by the generic chunk store. */
  readonly value: string;
};

type TestDescriptor = TraceChunkDescriptor & {
  /** Test-only metadata used to distinguish catalog refreshes. */
  readonly revision: string;
};

type Deferred<T> = {
  /** Promise settled explicitly by the test. */
  readonly promise: Promise<T>;
  /** Resolve the deferred promise. */
  readonly resolve: (value: T) => void;
  /** Reject the deferred promise. */
  readonly reject: (error: unknown) => void;
};

type BarrelLoadingTypeSurface = readonly [
  import('./index').StaticTraceChunkStoreOptions,
  import('./index').StaticTraceGraphRuntimeSourceOptions,
  import('./index').TraceChunkDescriptor,
  import('./index').TraceChunkDescriptorCatalog<TestDescriptor>,
  import('./index').TraceChunkReadyMaterializerParams<StoredPayload, TestDescriptor>,
  import('./index').TraceChunkLoadContext,
  import('./index').TraceChunkSelection<TestDescriptor>,
  import('./index').TraceChunkSelectionPolicy<TestDescriptor>,
  import('./index').TraceChunkSelectionPolicyParams<TestDescriptor>,
  import('./index').TraceChunkSelectionSummary,
  import('./index').TraceChunkSelectionWindow,
  import('./index').TraceChunkStoreActiveDescriptorLoadEvent,
  import('./index').TraceChunkStoreActiveDescriptorLoadFailure,
  import('./index').TraceChunkStoreActiveDescriptorLoadHandle,
  import('./index').TraceChunkStoreActiveDescriptorLoadListener,
  import('./index').TraceChunkStoreActiveDescriptorLoadOutcome,
  import('./index').TraceChunkStoreActiveDescriptorLoadParams<StoredPayload, TestDescriptor>,
  import('./index').TraceChunkStoreActiveDescriptorLoadRequestRef,
  import('./index').TraceChunkStoreActiveDescriptorLoadRestartMode,
  import('./index').TraceChunkStoreActiveDescriptorLoadRestartParams<StoredPayload, TestDescriptor>,
  import('./index').TraceChunkStoreActiveDescriptorLoadSnapshot,
  import('./index').TraceChunkStoreActiveDescriptorLoadSnapshotBase,
  import('./index').TraceChunkStoreActiveDescriptorLoadStatus,
  import('./index').TraceChunkStoreActiveDescriptorLoadSummary,
  import('./index').TraceChunkStoreDiagnostics,
  import('./index').TraceChunkStoreLoadResult<StoredPayload>,
  import('./index').TraceChunkLoadState,
  import('./index').TraceChunkStoreOptions<TestDescriptor>,
  import('./index').TraceChunkStorePrefetchParams<StoredPayload, TestDescriptor>,
  import('./index').TraceChunkStorePrefetchResult,
  import('./index').TraceChunkStoreProgress,
  import('./index').TraceChunkStoreReadyChunk<StoredPayload, TestDescriptor>,
  import('./index').TraceChunkStoreUnloadSummary,
  import('./index').TraceChunkStoreWindow,
  import('./index').TraceSpanUrlCodec,
  import('./index').TraceSpanUrlDeserializeParams,
  import('./index').TraceSpanUrlSerializeParams,
  import('./index').TraceSpanUrlSource,
];

type DirectLoadingTypeSurface = readonly [
  import('./trace-chunk-store').StaticTraceChunkStoreOptions,
  import('./trace-chunk-store').StaticTraceGraphRuntimeSourceOptions,
  import('./trace-chunk-store').TraceChunkDescriptor,
  import('./trace-chunk-store').TraceChunkDescriptorCatalog<TestDescriptor>,
  import('./trace-chunk-store').TraceChunkReadyMaterializerParams<StoredPayload, TestDescriptor>,
  import('./trace-chunk-store').TraceChunkLoadContext,
  import('./trace-chunk-store').TraceChunkSelection<TestDescriptor>,
  import('./trace-chunk-store').TraceChunkSelectionPolicy<TestDescriptor>,
  import('./trace-chunk-store').TraceChunkSelectionPolicyParams<TestDescriptor>,
  import('./trace-chunk-store').TraceChunkSelectionSummary,
  import('./trace-chunk-store').TraceChunkSelectionWindow,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadEvent,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadFailure,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadHandle,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadListener,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadOutcome,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadParams<
    StoredPayload,
    TestDescriptor
  >,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadRequestRef,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadRestartMode,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadRestartParams<
    StoredPayload,
    TestDescriptor
  >,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadSnapshot,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadSnapshotBase,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadStatus,
  import('./trace-chunk-store').TraceChunkStoreActiveDescriptorLoadSummary,
  import('./trace-chunk-store').TraceChunkStoreDiagnostics,
  import('./trace-chunk-store').TraceChunkStoreLoadResult<StoredPayload>,
  import('./trace-chunk-store').TraceChunkLoadState,
  import('./trace-chunk-store').TraceChunkStoreOptions<TestDescriptor>,
  import('./trace-chunk-store').TraceChunkStorePrefetchParams<StoredPayload, TestDescriptor>,
  import('./trace-chunk-store').TraceChunkStorePrefetchResult,
  import('./trace-chunk-store').TraceChunkStoreProgress,
  import('./trace-chunk-store').TraceChunkStoreReadyChunk<StoredPayload, TestDescriptor>,
  import('./trace-chunk-store').TraceChunkStoreUnloadSummary,
  import('./trace-chunk-store').TraceChunkStoreWindow,
  import('./trace-chunk-store').TraceSpanUrlCodec,
  import('./trace-chunk-store').TraceSpanUrlDeserializeParams,
  import('./trace-chunk-store').TraceSpanUrlSerializeParams,
  import('./trace-chunk-store').TraceSpanUrlSource,
];

type BarrelStaticSourceAdapterTypeSurface = readonly [
  import('./index').StaticTraceGraphRuntimeSource,
  import('./index').LoadStaticTraceGraphRuntimeSourceParams<string, number>,
  import('./index').TraceStaticSourceAdapter<string, number>,
  import('./index').TraceStaticSourceLoadContext<number>,
];

type DirectStaticSourceAdapterTypeSurface = readonly [
  import('./trace-chunk-store').StaticTraceGraphRuntimeSource,
  import('./trace-static-source-adapter').LoadStaticTraceGraphRuntimeSourceParams<string, number>,
  import('./trace-static-source-adapter').TraceStaticSourceAdapter<string, number>,
  import('./trace-static-source-adapter').TraceStaticSourceLoadContext<number>,
];

describe('Trace chunk loading canonical public contract', () => {
  it('preserves public runtime loading exports and error identity through the trace barrel', () => {
    expect(traceBarrel.TraceChunkStore).toBe(traceChunkStoreModule.TraceChunkStore);
    expect(traceBarrel.TraceChunkStoreLoadCancelledError).toBe(
      traceChunkStoreModule.TraceChunkStoreLoadCancelledError,
    );
    expect(traceBarrel.TraceChunkStoreLoadSkippedError).toBe(
      traceChunkStoreModule.TraceChunkStoreLoadSkippedError,
    );
    expect(traceBarrel.TRACE_EXTERNAL_SPAN_ID_URL_CODEC).toBe(
      traceChunkStoreModule.TRACE_EXTERNAL_SPAN_ID_URL_CODEC,
    );
    expect(traceBarrel.createChronologicalTraceChunkSpanBudgetPolicy).toBe(
      traceChunkStoreModule.createChronologicalTraceChunkSpanBudgetPolicy,
    );
    expect(traceBarrel.createStaticTraceChunkStore).toBe(
      traceChunkStoreModule.createStaticTraceChunkStore,
    );
    expect(traceBarrel.createStaticTraceGraphRuntimeSource).toBe(
      traceChunkStoreModule.createStaticTraceGraphRuntimeSource,
    );
    expect(traceBarrel.loadStaticTraceGraphRuntimeSource).toBe(
      traceStaticSourceAdapterModule.loadStaticTraceGraphRuntimeSource,
    );
    const cancelledError = new traceChunkStoreModule.TraceChunkStoreLoadCancelledError(
      'cancelled through the direct module',
    );
    expect(cancelledError).toBeInstanceOf(traceBarrel.TraceChunkStoreLoadCancelledError);
    expect(cancelledError).toBeInstanceOf(traceChunkStoreModule.TraceChunkStoreLoadCancelledError);

    const skippedError = new traceBarrel.TraceChunkStoreLoadSkippedError(
      'skipped through the public barrel',
    );
    expect(skippedError).toBeInstanceOf(traceChunkStoreModule.TraceChunkStoreLoadSkippedError);
    expect(skippedError).toBeInstanceOf(traceBarrel.TraceChunkStoreLoadSkippedError);
    expect(traceBarrel.TraceChunkStore.prototype).not.toHaveProperty('loadWindow');
    expect(traceBarrel.TraceChunkStore.prototype).not.toHaveProperty('clearActiveWindow');
  });

  it('preserves the exact public loading type surface through the trace barrel', () => {
    expectTypeOf<BarrelLoadingTypeSurface>().toEqualTypeOf<DirectLoadingTypeSurface>();
    expectTypeOf<BarrelStaticSourceAdapterTypeSurface>().toEqualTypeOf<DirectStaticSourceAdapterTypeSurface>();
  });

  it('publishes an atomic catalog successor before aborts, source invocation, or observers', async () => {
    const sharedDescriptor = createDescriptor('shared', 0, 'old');
    const orphanDescriptor = createDescriptor('orphan', 1, 'old');
    const refreshedSharedDescriptor = {
      ...sharedDescriptor,
      advertisedSpanCount: 8,
      revision: 'refreshed',
    } satisfies TestDescriptor;
    const addedDescriptor = createDescriptor('added', 2, 'new');
    const store = createStore([sharedDescriptor, orphanDescriptor]);
    const sharedDeferred = createDeferred<StoredPayload>();
    const orphanDeferred = createDeferred<StoredPayload>();
    const addedDeferred = createDeferred<StoredPayload>();
    let sharedSignal: AbortSignal | undefined;
    let orphanSignal: AbortSignal | undefined;
    const initialLoader = vi.fn(
      async (descriptor: TestDescriptor, context: traceChunkStoreModule.TraceChunkLoadContext) => {
        if (descriptor.chunkKey === sharedDescriptor.chunkKey) {
          sharedSignal = context.signal;
          return sharedDeferred.promise;
        }
        orphanSignal = context.signal;
        return orphanDeferred.promise;
      },
    );
    const firstHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [sharedDescriptor, orphanDescriptor],
      loadChunk: initialLoader,
    });
    const successorGeneration = firstHandle.request.generation + 1;
    const observedEventOrder: string[] = [];

    orphanSignal?.addEventListener(
      'abort',
      () => {
        expect(store.getDescriptors()).toEqual([refreshedSharedDescriptor, addedDescriptor]);
        expect(store.getDescriptors()[0]).toBe(refreshedSharedDescriptor);
        expect(store.getDescriptors()[1]).toBe(addedDescriptor);
        expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
          request: { generation: successorGeneration },
          status: 'loading',
          chunkKeys: [sharedDescriptor.chunkKey, addedDescriptor.chunkKey],
        });
        expect(store.getChunkLoadState(sharedDescriptor.chunkKey)).toBe('pending');
        expect(store.getChunkLoadState(orphanDescriptor.chunkKey)).toBe('not-loaded');
        expect(sharedSignal?.aborted).toBe(false);
      },
      { once: true },
    );
    store.subscribeActiveDescriptorLoad((event) => {
      expect(store.getDescriptors()).toEqual([refreshedSharedDescriptor, addedDescriptor]);
      expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
        request: { generation: successorGeneration },
        chunkKeys: [sharedDescriptor.chunkKey, addedDescriptor.chunkKey],
      });
      observedEventOrder.push(`${event.request.generation}:${event.snapshot?.status}`);
    });
    const successorLoader = vi.fn(
      async (descriptor: TestDescriptor, context: traceChunkStoreModule.TraceChunkLoadContext) => {
        expect(descriptor).toBe(addedDescriptor);
        expect(context.signal.aborted).toBe(false);
        expect(store.getDescriptors()).toEqual([refreshedSharedDescriptor, addedDescriptor]);
        expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
          request: { generation: successorGeneration },
          status: 'loading',
          chunkKeys: [sharedDescriptor.chunkKey, addedDescriptor.chunkKey],
        });
        return addedDeferred.promise;
      },
    );

    const successorHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      catalog: [refreshedSharedDescriptor, addedDescriptor],
      descriptors: [refreshedSharedDescriptor, addedDescriptor],
      loadChunk: successorLoader,
    });

    expect(successorHandle.request.generation).toBe(successorGeneration);
    expect(orphanSignal?.aborted).toBe(true);
    expect(sharedSignal?.aborted).toBe(false);
    expect(initialLoader.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual([
      sharedDescriptor.chunkKey,
      orphanDescriptor.chunkKey,
    ]);
    expect(successorLoader).toHaveBeenCalledTimes(1);
    expect(observedEventOrder).toEqual([
      `${firstHandle.request.generation}:superseded`,
      `${successorGeneration}:loading`,
    ]);
    await expect(firstHandle.completion).resolves.toMatchObject({ status: 'superseded' });

    const sharedPayload = { value: 'shared payload' };
    const addedPayload = { value: 'added payload' };
    sharedDeferred.resolve(sharedPayload);
    addedDeferred.resolve(addedPayload);
    await expect(successorHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(store.getLoadedChunk(sharedDescriptor.chunkKey)).toBe(sharedPayload);
    expect(store.getLoadedChunk(addedDescriptor.chunkKey)).toBe(addedPayload);

    orphanDeferred.resolve({ value: 'stale orphan payload' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(orphanDescriptor.chunkKey)).toBeUndefined();
  });

  it('commits the exact ready payload before publishing its terminal notification', async () => {
    const descriptor = createDescriptor('ready', 0, 'initial');
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    const payload = { value: 'canonical payload' };
    const readyEvents: traceChunkStoreModule.TraceChunkStoreActiveDescriptorLoadEvent[] = [];
    store.subscribeActiveDescriptorLoad((event) => {
      if (!event.newReadyChunkKeys.includes(descriptor.chunkKey)) {
        return;
      }
      expect(store.getLoadedChunk(descriptor.chunkKey)).toBe(payload);
      expect(store.getChunkLoadState(descriptor.chunkKey)).toBe('ready');
      expect(store.getDiagnostics().pendingChunkCount).toBe(0);
      expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
        request: event.request,
        status: 'ready',
        summary: { readyChunkCount: 1, pendingChunkCount: 0 },
      });
      expect(event.snapshot).toMatchObject({
        status: 'ready',
        summary: { readyChunkCount: 1, pendingChunkCount: 0 },
      });
      readyEvents.push(event);
    });
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async () => deferred.promise,
    });

    deferred.resolve(payload);

    await expect(handle.completion).resolves.toMatchObject({
      request: handle.request,
      status: 'ready',
      summary: { readyChunkCount: 1, pendingChunkCount: 0 },
    });
    expect(readyEvents).toHaveLength(1);
    expect(readyEvents[0]?.request).toBe(handle.request);
  });

  it('disposes loading without observation while retaining canonical ready keeper state', async () => {
    const readyDescriptor = createDescriptor('ready', 0, 'initial');
    const pendingDescriptor = createDescriptor('pending', 1, 'initial');
    const store = createStore([readyDescriptor, pendingDescriptor]);
    const readyPayload = { value: 'retained ready payload' };
    await store.prefetchChunks({
      descriptors: [readyDescriptor],
      loadChunk: async () => readyPayload,
    });
    const pendingDeferred = createDeferred<StoredPayload>();
    let pendingSignal: AbortSignal | undefined;
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [pendingDescriptor],
      loadChunk: async (_descriptor, context) => {
        pendingSignal = context.signal;
        return pendingDeferred.promise;
      },
    });
    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);

    store.dispose();

    expect(store.isDisposed).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(pendingSignal?.aborted).toBe(true);
    await expect(handle.completion).resolves.toMatchObject({
      status: 'cancelled',
      cancelledChunkKeys: [pendingDescriptor.chunkKey],
    });
    expect(store.getActiveDescriptorLoadSnapshot()).toBeNull();
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    expect(store.getChunkLoadState(pendingDescriptor.chunkKey)).toBe('not-loaded');
    expect(store.getDescriptors()).toEqual([readyDescriptor, pendingDescriptor]);
    expect(store.getDescriptors()[0]).toBe(readyDescriptor);
    expect(store.getDescriptors()[1]).toBe(pendingDescriptor);
    expect(store.getLoadedChunk(readyDescriptor.chunkKey)).toBe(readyPayload);
    expect(store.getRetainedAdvertisedSpanCount()).toBe(readyDescriptor.advertisedSpanCount);
    expect(store.getDiagnostics()).toEqual({
      descriptorCount: 2,
      readyChunkCount: 1,
      pendingChunkCount: 0,
      failedChunkCount: 0,
      activeDescriptorSelectionCount: 0,
    });
    expect(() => store.replaceDescriptors([readyDescriptor])).toThrow(/disposed/i);
    expect(() => store.unloadChunks([readyDescriptor.chunkKey])).toThrow(/disposed/i);
    const disposedListener = vi.fn();
    expect(() => store.subscribeActiveDescriptorLoad(disposedListener)()).not.toThrow();

    store.dispose();
    expect(listener).not.toHaveBeenCalled();
    expect(disposedListener).not.toHaveBeenCalled();

    pendingDeferred.resolve({ value: 'stale pending payload' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(pendingDescriptor.chunkKey)).toBeUndefined();
    expect(store.getLoadedChunk(readyDescriptor.chunkKey)).toBe(readyPayload);
  });
});

/** Build one registered descriptor with deterministic chronological metadata. */
function createDescriptor(chunkKey: string, index: number, revision: string): TestDescriptor {
  return {
    chunkKey,
    familyKey: chunkKey,
    startTimeMs: index * 10,
    endTimeMs: index * 10 + 9,
    sortStartTimeMs: index * 10,
    sortEndTimeMs: index * 10 + 9,
    advertisedSpanCount: 5,
    revision,
  };
}

/** Build one generic store used to characterize the loading façade. */
function createStore(descriptors: readonly TestDescriptor[]) {
  return new traceChunkStoreModule.TraceChunkStore<StoredPayload, TestDescriptor>({
    identityKey: 'trace-chunk-loading-contract',
    descriptors,
    selectionPolicy:
      traceChunkStoreModule.createChronologicalTraceChunkSpanBudgetPolicy<TestDescriptor>(),
  });
}

/** Build one promise whose settlement is controlled explicitly by a test. */
function createDeferred<T>(): Deferred<T> {
  let resolve: Deferred<T>['resolve'] = () => undefined;
  let reject: Deferred<T>['reject'] = () => undefined;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/** Flush promise continuations used by stale source-settlement checks. */
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

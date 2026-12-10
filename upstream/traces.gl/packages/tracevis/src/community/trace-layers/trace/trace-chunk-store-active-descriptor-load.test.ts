import { describe, expect, it, vi } from 'vitest';

import {
  buildArrowTraceSameProcessDependencyTable,
  buildArrowTraceSameProcessDependencyTableFromColumns,
  buildArrowTraceSpanTableFromColumns,
} from './ingestion/arrow-trace';
import {
  createChronologicalTraceChunkSpanBudgetPolicy,
  TraceChunkStore,
  TraceChunkStoreLoadSkippedError,
} from './trace-chunk-store';
import { encodeSpanRef } from './trace-graph/trace-id-encoder';

import type { TraceChunk } from './trace-chunk';
import type { TraceChunkData } from './trace-chunk-data';
import type {
  TraceChunkDescriptor,
  TraceChunkStoreActiveDescriptorLoadEvent,
} from './trace-chunk-store';

type StoredPayload = {
  /** Stable test marker kept by the generic store. */
  value: string;
};

type TestDescriptor = TraceChunkDescriptor & {
  /** Stable test marker preserved as caller-owned descriptor metadata. */
  label: string;
};

type Deferred<T> = {
  /** Promise consumed by the store call under test. */
  promise: Promise<T>;
  /** Resolve the deferred promise. */
  resolve: (value: T) => void;
  /** Reject the deferred promise. */
  reject: (error: Error) => void;
};

describe('TraceChunkStore active descriptor loads', () => {
  it('reuses the exact request for the same ordered keys independent of object and subscriber identity', async () => {
    const descriptor = createDescriptor('shared', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    const loadChunk = vi.fn(async () => deferred.promise);
    const firstListener = vi.fn();
    const unsubscribeFirst = store.subscribeActiveDescriptorLoad(firstListener);

    const firstHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk,
    });
    unsubscribeFirst();

    const secondListener = vi.fn();
    const unsubscribeSecond = store.subscribeActiveDescriptorLoad(secondListener);
    const replacementLoader = vi.fn(async () => ({ value: 'unexpected duplicate' }));
    const sameHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [{ ...descriptor, label: 'new object with the same key' }],
      loadChunk: replacementLoader,
    });
    unsubscribeSecond();

    expect(sameHandle).toBe(firstHandle);
    expect(sameHandle.completion).toBe(firstHandle.completion);
    expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
      request: firstHandle.request,
      status: 'loading',
      chunkKeys: ['shared'],
    });
    expect(loadChunk).toHaveBeenCalledTimes(1);
    expect(replacementLoader).not.toHaveBeenCalled();

    deferred.resolve({ value: 'shared' });
    await expect(firstHandle.completion).resolves.toMatchObject({
      request: firstHandle.request,
      status: 'ready',
    });
    expect(store.getLoadedChunk('shared')).toEqual({ value: 'shared' });
  });

  it('reuses the immutable installed catalog and foreground generation without reinstalling', async () => {
    const descriptor = createDescriptor('unchanged-catalog', 0);
    const store = createStore([descriptor]);
    const catalog = store.getDescriptors();
    const deferred = createDeferred<StoredPayload>();
    const loader = vi.fn(async () => deferred.promise);
    const firstHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      catalog,
      descriptors: [descriptor],
      loadChunk: loader,
    });

    const repeatedHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      catalog,
      descriptors: [descriptor],
      loadChunk: async () => ({ value: 'unexpected duplicate' }),
    });

    expect(Object.isFrozen(catalog)).toBe(true);
    expect(store.getDescriptors()).toBe(catalog);
    expect(repeatedHandle).toBe(firstHandle);
    expect(loader).toHaveBeenCalledOnce();

    deferred.resolve({ value: 'unchanged-catalog' });
    await expect(repeatedHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(store.getDescriptors()).toBe(catalog);
  });

  it('treats reversed descriptor order as a distinct selection while sharing pending payloads', async () => {
    const firstDescriptor = createDescriptor('first', 0);
    const secondDescriptor = createDescriptor('second', 1);
    const store = createStore([firstDescriptor, secondDescriptor]);
    const deferredByChunkKey = new Map([
      ['first', createDeferred<StoredPayload>()],
      ['second', createDeferred<StoredPayload>()],
    ]);
    const loadChunk = vi.fn(
      async (descriptor: TestDescriptor) => deferredByChunkKey.get(descriptor.chunkKey)!.promise,
    );

    const firstHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [firstDescriptor, secondDescriptor],
      loadChunk,
    });
    const reversedHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [secondDescriptor, firstDescriptor],
      loadChunk,
    });

    expect(reversedHandle).not.toBe(firstHandle);
    expect(reversedHandle.request.generation).toBe(firstHandle.request.generation + 1);
    expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
      request: reversedHandle.request,
      chunkKeys: ['second', 'first'],
      summary: { reusedPendingChunkCount: 2, fetchedChunkCount: 0 },
    });
    expect(loadChunk).toHaveBeenCalledTimes(2);
    await expect(firstHandle.completion).resolves.toMatchObject({ status: 'superseded' });

    deferredByChunkKey.get('first')!.resolve({ value: 'first' });
    deferredByChunkKey.get('second')!.resolve({ value: 'second' });
    await expect(reversedHandle.completion).resolves.toMatchObject({ status: 'ready' });
  });

  it('publishes source handoffs after canonical commit across ready and pending reuse', async () => {
    const readyDescriptor = createDescriptor('source-ready', 0);
    const pendingDescriptor = createDescriptor('source-pending', 1);
    const store = createTraceChunkStore([readyDescriptor, pendingDescriptor]);
    const readySourceData = { marker: 'ready source data' };
    const pendingSourceData = { marker: 'pending source data' };
    await store.prefetchChunks({
      descriptors: [readyDescriptor],
      loadChunk: async () => ({
        ...createEmptyTraceChunkData(readyDescriptor.chunkKey),
        sourceData: readySourceData,
      }),
    });
    const readyPayload = store.getLoadedChunk(readyDescriptor.chunkKey);
    if (!readyPayload) {
      throw new Error('Expected the prefetched ready payload');
    }
    const pendingDeferred = createDeferred<TraceChunkData>();
    const pendingPrefetch = store.prefetchChunks({
      descriptors: [pendingDescriptor],
      loadChunk: async () => pendingDeferred.promise,
    });
    const observations: Array<{
      readonly status: string | undefined;
      readonly readyPayload: TraceChunk | undefined;
      readonly readySourceData: unknown;
      readonly pendingPayload: TraceChunk | undefined;
      readonly pendingSourceData: unknown;
    }> = [];
    const listener = vi.fn((event: TraceChunkStoreActiveDescriptorLoadEvent) => {
      observations.push({
        status: event.snapshot?.status,
        readyPayload: store.getLoadedChunk(readyDescriptor.chunkKey),
        readySourceData: store.getLoadedChunkSourceData(readyDescriptor.chunkKey),
        pendingPayload: store.getLoadedChunk(pendingDescriptor.chunkKey),
        pendingSourceData: store.getLoadedChunkSourceData(pendingDescriptor.chunkKey),
      });
    });
    store.subscribeActiveDescriptorLoad(listener);
    const unexpectedLoader = vi.fn(async () =>
      createEmptyTraceChunkData('unexpected-duplicate-source-load'),
    );

    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [readyDescriptor, pendingDescriptor],
      loadChunk: unexpectedLoader,
    });

    expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
      status: 'loading',
      summary: {
        reusedReadyChunkCount: 1,
        reusedPendingChunkCount: 1,
        fetchedChunkCount: 0,
      },
    });
    expect(unexpectedLoader).not.toHaveBeenCalled();
    expect(observations).toEqual([
      {
        status: 'loading',
        readyPayload,
        readySourceData,
        pendingPayload: undefined,
        pendingSourceData: undefined,
      },
    ]);

    pendingDeferred.resolve({
      ...createEmptyTraceChunkData(pendingDescriptor.chunkKey),
      sourceData: pendingSourceData,
    });
    await expect(handle.completion).resolves.toMatchObject({
      status: 'ready',
      summary: {
        reusedReadyChunkCount: 1,
        reusedPendingChunkCount: 1,
        fetchedChunkCount: 0,
      },
    });
    await expect(pendingPrefetch).resolves.toMatchObject({ readyChunkCount: 1 });
    const pendingPayload = store.getLoadedChunk(pendingDescriptor.chunkKey);
    if (!pendingPayload) {
      throw new Error('Expected the shared pending payload to become ready');
    }
    expect(observations.at(-1)).toEqual({
      status: 'ready',
      readyPayload,
      readySourceData,
      pendingPayload,
      pendingSourceData,
    });
    expect(Object.hasOwn(readyPayload, 'sourceData')).toBe(false);
    expect(Object.hasOwn(pendingPayload, 'sourceData')).toBe(false);

    const lifecycleEventCount = listener.mock.calls.length;
    expect(
      store.releaseLoadedChunkSourceData(
        pendingDescriptor.chunkKey,
        pendingPayload,
        pendingSourceData,
      ),
    ).toBe(true);
    expect(listener).toHaveBeenCalledTimes(lifecycleEventCount);
    expect(store.getLoadedChunkSourceData(pendingDescriptor.chunkKey)).toBeUndefined();
  });

  it('does not retain a cancelled active loader source handoff after stale completion', async () => {
    const descriptor = createDescriptor('cancelled-source-data', 0);
    const store = createTraceChunkStore([descriptor]);
    const deferred = createDeferred<TraceChunkData>();
    const sourceData = { marker: 'cancelled source data' };
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async () => deferred.promise,
    });

    store.dispose();
    await expect(handle.completion).resolves.toMatchObject({ status: 'cancelled' });
    expect(store.getLoadedChunkSourceData(descriptor.chunkKey)).toBeUndefined();

    deferred.resolve({
      ...createEmptyTraceChunkData(descriptor.chunkKey),
      sourceData,
    });
    await flushMicrotasks();
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
    expect(store.getLoadedChunkSourceData(descriptor.chunkKey)).toBeUndefined();
  });

  it('fails malformed active parser output without publishing its source handoff', async () => {
    const descriptor = createDescriptor('malformed-source-data', 0);
    const store = createTraceChunkStore([descriptor]);
    const sourceData = { marker: 'must not become ready' };
    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);
    const malformedData = {
      ...createEmptyTraceChunkData(descriptor.chunkKey),
      sourceData,
      resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTableFromColumns({
        startSpanRef: [encodeSpanRef(0, 0)],
        endSpanRef: [encodeSpanRef(0, 0)],
        waitMode: ['end-to-start'],
        bidirectional: [false],
        waitTimeMs: [0],
        keywords: [[]],
        hasParentKeyword: [false],
      }),
    } satisfies TraceChunkData;

    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async () => malformedData,
    });

    await expect(handle.completion).resolves.toMatchObject({
      status: 'failed',
      summary: { readyChunkCount: 0, failedChunkCount: 1 },
    });
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
    expect(store.getLoadedChunkSourceData(descriptor.chunkKey)).toBeUndefined();
    expect(
      listener.mock.calls.some(
        ([event]) =>
          event.snapshot?.status === 'ready' ||
          event.newReadyChunkKeys.includes(descriptor.chunkKey),
      ),
    ).toBe(false);
  });

  it('isolates a throwing active listener from canonical payload and later observers', async () => {
    const descriptor = createDescriptor('listener-isolation', 0);
    const store = createStore([descriptor]);
    const laterListener = vi.fn();
    store.subscribeActiveDescriptorLoad(() => {
      throw new Error('active listener failed');
    });
    store.subscribeActiveDescriptorLoad(laterListener);

    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async () => ({ value: 'ready despite listener' }),
    });

    await expect(handle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(store.getLoadedChunk('listener-isolation')).toEqual({
      value: 'ready despite listener',
    });
    expect(laterListener).toHaveBeenLastCalledWith(
      expect.objectContaining({ snapshot: expect.objectContaining({ status: 'ready' }) }),
    );
  });

  it('supersedes a changed selection immediately while sharing overlapping pending chunks', async () => {
    const descriptors = [
      createDescriptor('first', 0),
      createDescriptor('shared', 1),
      createDescriptor('last', 2),
    ];
    const store = createStore(descriptors);
    const deferredByChunkKey = new Map(
      descriptors.map((descriptor) => [descriptor.chunkKey, createDeferred<StoredPayload>()]),
    );
    const signalByChunkKey = new Map<string, AbortSignal>();
    const loadChunk = vi.fn(
      async (descriptor: TestDescriptor, context: { signal: AbortSignal }) => {
        signalByChunkKey.set(descriptor.chunkKey, context.signal);
        return deferredByChunkKey.get(descriptor.chunkKey)!.promise;
      },
    );

    const firstHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: descriptors.slice(0, 2),
      loadChunk,
    });
    const replacementHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: descriptors.slice(1),
      loadChunk,
    });

    await expect(firstHandle.completion).resolves.toMatchObject({
      request: firstHandle.request,
      status: 'superseded',
    });
    expect(replacementHandle.request.generation).toBe(firstHandle.request.generation + 1);
    expect(signalByChunkKey.get('first')?.aborted).toBe(true);
    expect(signalByChunkKey.get('shared')?.aborted).toBe(false);
    expect(loadChunk.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual([
      'first',
      'shared',
      'last',
    ]);
    expect(store.getChunkLoadState('first')).toBe('not-loaded');
    expect(store.getChunkLoadState('shared')).toBe('pending');

    deferredByChunkKey.get('shared')!.resolve({ value: 'shared' });
    deferredByChunkKey.get('last')!.resolve({ value: 'last' });
    await expect(replacementHandle.completion).resolves.toMatchObject({
      status: 'ready',
      summary: {
        requestedChunkCount: 2,
        readyChunkCount: 2,
        pendingChunkCount: 0,
        reusedPendingChunkCount: 1,
        fetchedChunkCount: 1,
      },
    });

    deferredByChunkKey.get('first')!.resolve({ value: 'stale first' });
    await flushMicrotasks();
    expect(store.getLoadedChunk('first')).toBeUndefined();
  });

  it('atomically replaces the catalog and selection while preserving overlapping pending work', async () => {
    const retiredDescriptor = createDescriptor('retired', 0);
    const sharedDescriptor = createDescriptor('shared-catalog', 1);
    const store = createStore([retiredDescriptor, sharedDescriptor]);
    const refreshedSharedDescriptor: TestDescriptor = {
      ...sharedDescriptor,
      advertisedSpanCount: 17,
      label: 'refreshed shared metadata',
    };
    const addedDescriptor = createDescriptor('added', 2);
    const deferredByChunkKey = new Map([
      [retiredDescriptor.chunkKey, createDeferred<StoredPayload>()],
      [sharedDescriptor.chunkKey, createDeferred<StoredPayload>()],
      [addedDescriptor.chunkKey, createDeferred<StoredPayload>()],
    ]);
    const signalByChunkKey = new Map<string, AbortSignal>();
    const loadChunk = vi.fn(async (descriptor: TestDescriptor, context) => {
      signalByChunkKey.set(descriptor.chunkKey, context.signal);
      return deferredByChunkKey.get(descriptor.chunkKey)!.promise;
    });
    const observations: Array<{
      readonly eventGeneration: number;
      readonly eventStatus: string | undefined;
      readonly catalog: readonly TestDescriptor[];
      readonly currentGeneration: number | undefined;
      readonly currentChunkKeys: readonly string[] | undefined;
    }> = [];
    store.subscribeActiveDescriptorLoad((event) => {
      observations.push({
        eventGeneration: event.request.generation,
        eventStatus: event.snapshot?.status,
        catalog: store.getDescriptors(),
        currentGeneration: store.getActiveDescriptorLoadSnapshot()?.request.generation,
        currentChunkKeys: store.getActiveDescriptorLoadSnapshot()?.chunkKeys,
      });
    });
    const firstHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [retiredDescriptor, sharedDescriptor],
      loadChunk,
    });
    observations.length = 0;

    const replacementHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      catalog: [refreshedSharedDescriptor, addedDescriptor],
      descriptors: [refreshedSharedDescriptor, addedDescriptor],
      loadChunk,
    });

    await expect(firstHandle.completion).resolves.toMatchObject({ status: 'superseded' });
    expect(store.getDescriptors()).toEqual([refreshedSharedDescriptor, addedDescriptor]);
    expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
      request: replacementHandle.request,
      status: 'loading',
      chunkKeys: [sharedDescriptor.chunkKey, addedDescriptor.chunkKey],
      summary: { reusedPendingChunkCount: 1, fetchedChunkCount: 1 },
    });
    expect(signalByChunkKey.get(retiredDescriptor.chunkKey)?.aborted).toBe(true);
    expect(signalByChunkKey.get(sharedDescriptor.chunkKey)?.aborted).toBe(false);
    expect(loadChunk.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual([
      retiredDescriptor.chunkKey,
      sharedDescriptor.chunkKey,
      addedDescriptor.chunkKey,
    ]);
    expect(loadChunk.mock.calls.at(-1)?.[0]).toBe(addedDescriptor);
    expect(observations.slice(0, 2)).toEqual([
      {
        eventGeneration: firstHandle.request.generation,
        eventStatus: 'superseded',
        catalog: [refreshedSharedDescriptor, addedDescriptor],
        currentGeneration: replacementHandle.request.generation,
        currentChunkKeys: [sharedDescriptor.chunkKey, addedDescriptor.chunkKey],
      },
      {
        eventGeneration: replacementHandle.request.generation,
        eventStatus: 'loading',
        catalog: [refreshedSharedDescriptor, addedDescriptor],
        currentGeneration: replacementHandle.request.generation,
        currentChunkKeys: [sharedDescriptor.chunkKey, addedDescriptor.chunkKey],
      },
    ]);

    deferredByChunkKey.get(sharedDescriptor.chunkKey)!.resolve({ value: 'shared ready' });
    deferredByChunkKey.get(addedDescriptor.chunkKey)!.resolve({ value: 'added ready' });
    await expect(replacementHandle.completion).resolves.toMatchObject({ status: 'ready' });
    deferredByChunkKey.get(retiredDescriptor.chunkKey)!.resolve({ value: 'stale retired' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(retiredDescriptor.chunkKey)).toBeUndefined();
  });

  it('updates catalog metadata without replacing the identical active generation', async () => {
    const descriptor = createDescriptor('atomic-metadata', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    const initialLoader = vi.fn(async () => deferred.promise);
    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: initialLoader,
    });
    const eventCountBeforeRefresh = listener.mock.calls.length;
    const refreshedDescriptor: TestDescriptor = {
      ...descriptor,
      advertisedSpanCount: 23,
      label: 'atomic refreshed metadata',
    };
    const unexpectedLoader = vi.fn(async () => ({ value: 'unexpected duplicate' }));

    const sameHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      catalog: [refreshedDescriptor],
      descriptors: [{ ...descriptor, label: 'stale caller metadata' }],
      loadChunk: unexpectedLoader,
    });

    expect(sameHandle).toBe(handle);
    expect(sameHandle.completion).toBe(handle.completion);
    expect(store.getDescriptors()).toEqual([refreshedDescriptor]);
    expect(listener).toHaveBeenCalledTimes(eventCountBeforeRefresh);
    expect(initialLoader).toHaveBeenCalledTimes(1);
    expect(unexpectedLoader).not.toHaveBeenCalled();

    deferred.resolve({ value: 'initial ready' });
    await expect(handle.completion).resolves.toMatchObject({ status: 'ready' });
    const reloadLoader = vi.fn(async (currentDescriptor: TestDescriptor) => ({
      value: currentDescriptor.label,
    }));
    const reloadHandle = store.restartActiveDescriptorLoad({
      expectedRequest: handle.request,
      loadChunk: reloadLoader,
      mode: 'reload',
    });
    expect(reloadHandle).not.toBeNull();
    if (!reloadHandle) {
      throw new Error('Expected the metadata-refreshed selection to reload');
    }
    await expect(reloadHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(reloadLoader.mock.calls[0]?.[0]).toBe(refreshedDescriptor);
  });

  it('validates an atomic catalog command before changing catalog or active work', () => {
    const descriptor = createDescriptor('validated', 0);
    const missingDescriptor = createDescriptor('missing', 1);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    let signal: AbortSignal | undefined;
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        signal = context.signal;
        return deferred.promise;
      },
    });
    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);

    expect(() =>
      store.setActiveChunkDescriptorSelectionAndLoad({
        catalog: [descriptor],
        descriptors: [missingDescriptor],
        loadChunk: async () => ({ value: 'unexpected missing load' }),
      }),
    ).toThrow();
    expect(() =>
      store.setActiveChunkDescriptorSelectionAndLoad({
        catalog: [descriptor, { ...descriptor, label: 'duplicate' }],
        descriptors: [descriptor],
        loadChunk: async () => ({ value: 'unexpected duplicate load' }),
      }),
    ).toThrow();
    expect(store.getDescriptors()).toEqual([descriptor]);
    expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
      request: handle.request,
      status: 'loading',
      chunkKeys: [descriptor.chunkKey],
    });
    expect(signal?.aborted).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('atomically accepts an empty catalog and selection as a reusable ready generation', async () => {
    const descriptor = createDescriptor('cleared-catalog', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    let signal: AbortSignal | undefined;
    const oldHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        signal = context.signal;
        return deferred.promise;
      },
    });
    const unexpectedLoader = vi.fn(async () => ({ value: 'unexpected empty load' }));

    const emptyHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      catalog: [],
      descriptors: [],
      loadChunk: unexpectedLoader,
    });
    const sameEmptyHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      catalog: [],
      descriptors: [],
      loadChunk: unexpectedLoader,
    });

    await expect(oldHandle.completion).resolves.toMatchObject({ status: 'superseded' });
    await expect(emptyHandle.completion).resolves.toMatchObject({
      status: 'ready',
      summary: { requestedChunkCount: 0, readyChunkCount: 0 },
    });
    expect(sameEmptyHandle).toBe(emptyHandle);
    expect(store.getDescriptors()).toEqual([]);
    expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
      request: emptyHandle.request,
      status: 'ready',
      chunkKeys: [],
    });
    expect(signal?.aborted).toBe(true);
    expect(unexpectedLoader).not.toHaveBeenCalled();

    deferred.resolve({ value: 'stale cleared payload' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
  });

  it('lets a supersession listener observe and reuse the fully committed atomic command', async () => {
    const oldDescriptor = createDescriptor('atomic-old', 0);
    const newDescriptor = createDescriptor('atomic-new', 1);
    const store = createStore([oldDescriptor]);
    const oldDeferred = createDeferred<StoredPayload>();
    const newDeferred = createDeferred<StoredPayload>();
    const oldHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [oldDescriptor],
      loadChunk: async () => oldDeferred.promise,
    });
    const newLoader = vi.fn(async () => newDeferred.promise);
    let reentrantHandle:
      ReturnType<typeof store.setActiveChunkDescriptorSelectionAndLoad> | undefined;
    let observedCatalog: readonly TestDescriptor[] | undefined;
    let observedSelection: readonly string[] | undefined;
    store.subscribeActiveDescriptorLoad((event) => {
      if (event.request !== oldHandle.request || event.snapshot?.status !== 'superseded') {
        return;
      }
      observedCatalog = store.getDescriptors();
      observedSelection = store.getActiveDescriptorLoadSnapshot()?.chunkKeys;
      reentrantHandle = store.setActiveChunkDescriptorSelectionAndLoad({
        catalog: [newDescriptor],
        descriptors: [newDescriptor],
        loadChunk: newLoader,
      });
    });

    const replacementHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      catalog: [newDescriptor],
      descriptors: [newDescriptor],
      loadChunk: newLoader,
    });

    expect(observedCatalog).toEqual([newDescriptor]);
    expect(observedSelection).toEqual([newDescriptor.chunkKey]);
    expect(reentrantHandle).toBe(replacementHandle);
    expect(newLoader).toHaveBeenCalledTimes(1);
    await expect(oldHandle.completion).resolves.toMatchObject({ status: 'superseded' });
    newDeferred.resolve({ value: 'new ready' });
    await expect(replacementHandle.completion).resolves.toMatchObject({ status: 'ready' });
    oldDeferred.resolve({ value: 'stale old' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(oldDescriptor.chunkKey)).toBeUndefined();
  });

  it('delivers reentrant selection changes to every listener in FIFO generation order', async () => {
    const oldDescriptor = createDescriptor('old', 0);
    const newDescriptor = createDescriptor('new', 1);
    const store = createStore([oldDescriptor, newDescriptor]);
    const listenerBEvents: Array<{ generation: number; status: string }> = [];
    let didReplaceSelection = false;
    const replacement: {
      /** Handle installed reentrantly by listener A. */
      handle: ReturnType<typeof store.setActiveChunkDescriptorSelectionAndLoad> | null;
    } = { handle: null };
    store.subscribeActiveDescriptorLoad(() => {
      if (didReplaceSelection) {
        return;
      }
      didReplaceSelection = true;
      replacement.handle = store.setActiveChunkDescriptorSelectionAndLoad({
        descriptors: [newDescriptor],
        loadChunk: async () => ({ value: 'new payload' }),
      });
    });
    store.subscribeActiveDescriptorLoad((event) => {
      if (!event.snapshot) {
        return;
      }
      listenerBEvents.push({
        generation: event.request.generation,
        status: event.snapshot.status,
      });
    });
    let oldSignal: AbortSignal | undefined;
    const oldLoader = vi.fn(
      async (_descriptor: TestDescriptor, context: { signal: AbortSignal }) => {
        oldSignal = context.signal;
        return { value: 'stale old payload' };
      },
    );

    const oldHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [oldDescriptor],
      loadChunk: oldLoader,
    });
    const newHandle = replacement.handle;
    expect(newHandle).not.toBeNull();
    if (!newHandle) {
      throw new Error('Expected listener A to install the replacement selection');
    }
    await expect(oldHandle.completion).resolves.toMatchObject({ status: 'superseded' });
    await expect(newHandle.completion).resolves.toMatchObject({ status: 'ready' });

    expect(listenerBEvents.slice(0, 3)).toEqual([
      { generation: oldHandle.request.generation, status: 'loading' },
      { generation: oldHandle.request.generation, status: 'superseded' },
      { generation: newHandle.request.generation, status: 'loading' },
    ]);
    const firstNewGenerationIndex = listenerBEvents.findIndex(
      (event) => event.generation === newHandle.request.generation,
    );
    expect(firstNewGenerationIndex).toBeGreaterThan(1);
    expect(
      listenerBEvents
        .slice(firstNewGenerationIndex)
        .every((event) => event.generation === newHandle.request.generation),
    ).toBe(true);
    expect(listenerBEvents.at(-1)).toEqual({
      generation: newHandle.request.generation,
      status: 'ready',
    });
    expect(oldLoader).toHaveBeenCalledTimes(1);
    expect(oldSignal?.aborted).toBe(true);
    expect(store.getLoadedChunk('old')).toBeUndefined();
  });

  it('requires the opaque request ref to restart and supersedes pending work with a new selection', async () => {
    const descriptor = createDescriptor('pending', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    let payloadSignal: AbortSignal | undefined;
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        payloadSignal = context.signal;
        return deferred.promise;
      },
    });
    const reconstructedRequest = { ...handle.request };
    const unexpectedRestartLoader = vi.fn(async () => ({ value: 'unexpected restart' }));

    expect(
      store.restartActiveDescriptorLoad({
        expectedRequest: reconstructedRequest,
        loadChunk: unexpectedRestartLoader,
        mode: 'retry',
      }),
    ).toBeNull();
    expect(unexpectedRestartLoader).not.toHaveBeenCalled();
    expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({ status: 'loading' });

    const emptyHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [],
      loadChunk: unexpectedRestartLoader,
    });
    await expect(handle.completion).resolves.toMatchObject({
      request: handle.request,
      status: 'superseded',
    });
    await expect(emptyHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(payloadSignal?.aborted).toBe(true);
    expect(store.getChunkLoadState('pending')).toBe('not-loaded');

    const nextLoader = vi.fn(async () => ({ value: 'next generation' }));
    const nextHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: nextLoader,
    });
    expect(nextHandle.request.generation).toBe(emptyHandle.request.generation + 1);
    await expect(nextHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(nextLoader).toHaveBeenCalledTimes(1);

    deferred.resolve({ value: 'stale generation' });
    await flushMicrotasks();
    expect(store.getLoadedChunk('pending')).toEqual({ value: 'next generation' });
  });

  it('publishes atomic superseded state after a replacement selection aborts active-only work', async () => {
    const descriptor = createDescriptor('atomic-supersede', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    let payloadSignal: AbortSignal | undefined;
    let observedLoadState: ReturnType<typeof store.getChunkLoadState> | undefined;
    let observedSignalAborted: boolean | undefined;
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        payloadSignal = context.signal;
        return deferred.promise;
      },
    });
    const listener = vi.fn((event) => {
      if (event.snapshot?.status !== 'superseded') {
        return;
      }
      observedLoadState = store.getChunkLoadState(descriptor.chunkKey);
      observedSignalAborted = payloadSignal?.aborted;
    });
    store.subscribeActiveDescriptorLoad(listener);

    const replacementHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [],
      loadChunk: async () => ({ value: 'unexpected replacement payload' }),
    });

    expect(
      listener.mock.calls.filter(([event]) => event.snapshot?.status === 'superseded'),
    ).toHaveLength(1);
    expect(observedLoadState).toBe('not-loaded');
    expect(observedSignalAborted).toBe(true);
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    await expect(handle.completion).resolves.toMatchObject({ status: 'superseded' });
    await expect(replacementHandle.completion).resolves.toMatchObject({ status: 'ready' });

    deferred.resolve({ value: 'stale payload' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
  });

  it('cancels active-only work without notifying lifecycle listeners when the owner disposes', async () => {
    const descriptor = createDescriptor('atomic-dispose', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    let payloadSignal: AbortSignal | undefined;
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        payloadSignal = context.signal;
        return deferred.promise;
      },
    });
    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);

    store.dispose();

    expect(listener).not.toHaveBeenCalled();
    expect(payloadSignal?.aborted).toBe(true);
    expect(store.getChunkLoadState(descriptor.chunkKey)).toBe('not-loaded');
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    await expect(handle.completion).resolves.toMatchObject({ status: 'cancelled' });

    deferred.resolve({ value: 'stale payload' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
  });

  it.each([
    { action: 'cancel', terminalStatus: 'cancelled' },
    { action: 'supersede', terminalStatus: 'superseded' },
  ] as const)(
    'counts only the first fetched disposition after its loader synchronously $action(s)',
    async ({ action, terminalStatus }) => {
      const firstDescriptor = createDescriptor(`reentrant-${action}-first`, 0);
      const readyDescriptor = createDescriptor(`reentrant-${action}-ready`, 1);
      const pendingDescriptor = createDescriptor(`reentrant-${action}-pending`, 2);
      const laterDescriptor = createDescriptor(`reentrant-${action}-later`, 3);
      const store = createStore([
        firstDescriptor,
        readyDescriptor,
        pendingDescriptor,
        laterDescriptor,
      ]);
      await store.prefetchChunks({
        descriptors: [readyDescriptor],
        loadChunk: async () => ({ value: 'already ready' }),
      });
      const backgroundDeferred = createDeferred<StoredPayload>();
      let backgroundSignal: AbortSignal | undefined;
      const backgroundLoad = store.prefetchChunks({
        descriptors: [pendingDescriptor],
        loadChunk: async (_descriptor, context) => {
          backgroundSignal = context.signal;
          return backgroundDeferred.promise;
        },
      });
      const firstDeferred = createDeferred<StoredPayload>();
      let firstSignal: AbortSignal | undefined;
      const activeLoader = vi.fn(async (_descriptor: TestDescriptor, context) => {
        firstSignal = context.signal;
        if (!store.getActiveDescriptorLoadSnapshot()?.request) {
          throw new Error('Expected the first loader to observe its active request');
        }
        if (action === 'cancel') {
          store.dispose();
        } else {
          store.setActiveChunkDescriptorSelectionAndLoad({
            descriptors: [],
            loadChunk: async () => ({ value: 'unexpected replacement payload' }),
          });
        }
        return firstDeferred.promise;
      });

      const handle = store.setActiveChunkDescriptorSelectionAndLoad({
        descriptors: [firstDescriptor, readyDescriptor, pendingDescriptor, laterDescriptor],
        loadChunk: activeLoader,
      });

      expect(activeLoader).toHaveBeenCalledTimes(1);
      expect(activeLoader.mock.calls[0]?.[0]).toBe(firstDescriptor);
      const outcome = await handle.completion;
      expect(outcome).toMatchObject({
        status: terminalStatus,
        summary: {
          readyChunkCount: 1,
          reusedReadyChunkCount: 1,
          reusedPendingChunkCount: 1,
          fetchedChunkCount: 1,
        },
      });
      expect(outcome.cancelledChunkKeys).not.toContain(readyDescriptor.chunkKey);
      if (action === 'cancel') {
        expect(outcome.cancelledChunkKeys).toContain(pendingDescriptor.chunkKey);
      } else {
        expect(outcome.cancelledChunkKeys).not.toContain(pendingDescriptor.chunkKey);
      }
      expect(firstSignal?.aborted).toBe(true);
      expect(backgroundSignal?.aborted).toBe(action === 'cancel');
      expect(store.getChunkLoadState(readyDescriptor.chunkKey)).toBe('ready');
      expect(store.getChunkLoadState(pendingDescriptor.chunkKey)).toBe(
        action === 'cancel' ? 'not-loaded' : 'pending',
      );
      expect(store.getChunkLoadState(laterDescriptor.chunkKey)).toBe('not-loaded');

      firstDeferred.resolve({ value: 'stale first payload' });
      backgroundDeferred.resolve({ value: 'background payload' });
      await expect(backgroundLoad).resolves.toMatchObject({
        readyChunkCount: action === 'cancel' ? 0 : 1,
      });
      await flushMicrotasks();
      expect(store.getLoadedChunk(firstDescriptor.chunkKey)).toBeUndefined();
      expect(store.getLoadedChunk(pendingDescriptor.chunkKey)).toEqual(
        action === 'cancel' ? undefined : { value: 'background payload' },
      );
      expect(store.getLoadedChunk(laterDescriptor.chunkKey)).toBeUndefined();
    },
  );

  it('lets an unload abort listener resubmit the same descriptor as a distinct live generation', async () => {
    const descriptor = createDescriptor('resubmitted', 0);
    const store = createStore([descriptor]);
    const staleDeferred = createDeferred<StoredPayload>();
    const replacement: {
      /** Active handle installed synchronously by the old payload's abort listener. */
      handle: ReturnType<typeof store.setActiveChunkDescriptorSelectionAndLoad> | null;
    } = { handle: null };
    let oldSignal: AbortSignal | undefined;
    const oldHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        oldSignal = context.signal;
        context.signal.addEventListener(
          'abort',
          () => {
            replacement.handle = store.setActiveChunkDescriptorSelectionAndLoad({
              descriptors: [descriptor],
              loadChunk: async () => ({ value: 'replacement payload' }),
            });
          },
          { once: true },
        );
        return staleDeferred.promise;
      },
    });

    expect(store.unloadChunks(['resubmitted'])).toEqual({
      requestedChunkCount: 1,
      unloadedReadyChunkCount: 0,
      cancelledPendingChunkCount: 1,
      clearedFailedChunkCount: 0,
    });
    expect(oldSignal?.aborted).toBe(true);
    await expect(oldHandle.completion).resolves.toMatchObject({ status: 'cancelled' });
    const replacementHandle = replacement.handle;
    expect(replacementHandle).not.toBeNull();
    if (!replacementHandle) {
      throw new Error('Expected the abort listener to resubmit the selected descriptor');
    }
    expect(replacementHandle).not.toBe(oldHandle);
    expect(replacementHandle.request.generation).toBe(oldHandle.request.generation + 1);
    await expect(replacementHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(store.getLoadedChunk('resubmitted')).toEqual({ value: 'replacement payload' });

    staleDeferred.resolve({ value: 'stale payload' });
    await flushMicrotasks();
    expect(store.getLoadedChunk('resubmitted')).toEqual({ value: 'replacement payload' });
  });

  it('starts a new identical generation after a selected ready chunk is unloaded', async () => {
    const descriptor = createDescriptor('ready', 0);
    const store = createStore([descriptor]);
    const firstLoader = vi.fn(async () => ({ value: 'first payload' }));
    const firstHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: firstLoader,
    });
    await expect(firstHandle.completion).resolves.toMatchObject({ status: 'ready' });

    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);
    expect(store.unloadChunks(['ready'])).toMatchObject({ unloadedReadyChunkCount: 1 });
    expect(store.getActiveDescriptorLoadSnapshot()).toBeNull();
    expect(listener).toHaveBeenLastCalledWith({
      request: firstHandle.request,
      snapshot: null,
      changedChunkKeys: ['ready'],
      newReadyChunkKeys: [],
    });
    await expect(firstHandle.completion).resolves.toMatchObject({ status: 'ready' });
    const secondLoader = vi.fn(async () => ({ value: 'second payload' }));
    const secondHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: secondLoader,
    });

    expect(secondHandle).not.toBe(firstHandle);
    expect(secondHandle.request.generation).toBe(firstHandle.request.generation + 1);
    await expect(secondHandle.completion).resolves.toMatchObject({
      status: 'ready',
      summary: { reusedReadyChunkCount: 0, fetchedChunkCount: 1 },
    });
    expect(firstLoader).toHaveBeenCalledTimes(1);
    expect(secondLoader).toHaveBeenCalledTimes(1);
    expect(store.getLoadedChunk('ready')).toEqual({ value: 'second payload' });
  });

  it('waits for sibling attempts before reporting a terminal failure and notifying subscribers', async () => {
    const failedDescriptor = createDescriptor('failed', 0);
    const slowDescriptor = createDescriptor('slow', 1);
    const store = createStore([failedDescriptor, slowDescriptor]);
    const failedDeferred = createDeferred<StoredPayload>();
    const slowDeferred = createDeferred<StoredPayload>();
    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);
    const failure = new Error('failed chunk');
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [failedDescriptor, slowDescriptor],
      loadChunk: async (descriptor) =>
        descriptor.chunkKey === 'failed' ? failedDeferred.promise : slowDeferred.promise,
    });
    const onCompletion = vi.fn();
    void handle.completion.then(onCompletion);

    failedDeferred.reject(failure);
    await vi.waitFor(() => {
      expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
        status: 'loading',
        summary: { failedChunkCount: 1, pendingChunkCount: 1 },
        firstFailure: { chunkKey: 'failed', error: failure },
      });
    });
    expect(onCompletion).not.toHaveBeenCalled();

    slowDeferred.resolve({ value: 'slow' });
    await expect(handle.completion).resolves.toMatchObject({
      request: handle.request,
      status: 'failed',
      summary: { readyChunkCount: 1, failedChunkCount: 1, pendingChunkCount: 0 },
      failures: [{ chunkKey: 'failed', error: failure }],
    });
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({
        request: handle.request,
        snapshot: expect.objectContaining({ status: 'failed' }),
      }),
    );
    expect(store.getLoadedChunk('slow')).toEqual({ value: 'slow' });
    expect(store.getChunkLoadError('failed')).toBe(failure);
  });

  it('keeps metadata refresh inert while restart resolves the current registered descriptor', async () => {
    const initialDescriptor = createDescriptor('refreshed', 0);
    const store = createStore([initialDescriptor]);
    const initialDeferred = createDeferred<StoredPayload>();
    const initialHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [initialDescriptor],
      loadChunk: async () => initialDeferred.promise,
    });
    const refreshedDescriptor: TestDescriptor = {
      ...initialDescriptor,
      advertisedSpanCount: 17,
      label: 'current metadata',
    };
    store.replaceDescriptors([refreshedDescriptor]);
    const unexpectedLoader = vi.fn(async () => ({ value: 'unexpected duplicate' }));

    const sameHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [refreshedDescriptor],
      loadChunk: unexpectedLoader,
    });
    expect(sameHandle).toBe(initialHandle);
    expect(unexpectedLoader).not.toHaveBeenCalled();

    initialDeferred.resolve({ value: 'initial payload' });
    await expect(initialHandle.completion).resolves.toMatchObject({ status: 'ready' });
    const restartLoader = vi.fn(async (descriptor: TestDescriptor) => ({
      value: descriptor.label,
    }));
    const restartHandle = store.restartActiveDescriptorLoad({
      expectedRequest: initialHandle.request,
      loadChunk: restartLoader,
      mode: 'reload',
    });
    expect(restartHandle).not.toBeNull();
    if (!restartHandle) {
      throw new Error('Expected refreshed descriptor metadata to remain restartable');
    }
    await expect(restartHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(restartLoader.mock.calls[0]?.[0]).toBe(refreshedDescriptor);
    expect(store.getLoadedChunk('refreshed')).toEqual({ value: 'current metadata' });

    store.replaceDescriptors([]);
    const retiredLoader = vi.fn(async () => ({ value: 'unexpected retired reload' }));
    expect(
      store.restartActiveDescriptorLoad({
        expectedRequest: restartHandle.request,
        loadChunk: retiredLoader,
        mode: 'reload',
      }),
    ).toBeNull();
    expect(retiredLoader).not.toHaveBeenCalled();
  });

  it('starts a fresh generation after background work retries a terminal failed or skipped chunk', async () => {
    for (const terminalStatus of ['failed', 'skipped'] as const) {
      const descriptor = createDescriptor(terminalStatus, 0);
      const store = createStore([descriptor]);
      const oldHandle = store.setActiveChunkDescriptorSelectionAndLoad({
        descriptors: [descriptor],
        loadChunk: async () => {
          if (terminalStatus === 'skipped') {
            throw new TraceChunkStoreLoadSkippedError('retry later');
          }
          throw new Error('initial failure');
        },
      });
      await expect(oldHandle.completion).resolves.toMatchObject({ status: terminalStatus });

      await expect(
        store.prefetchChunks({
          descriptors: [descriptor],
          loadChunk: async () => ({ value: `background:${terminalStatus}` }),
        }),
      ).resolves.toMatchObject({ readyChunkCount: 1, fetchedChunkCount: 1 });

      const unexpectedLoader = vi.fn(async () => ({ value: 'unexpected active fetch' }));
      const nextHandle = store.setActiveChunkDescriptorSelectionAndLoad({
        descriptors: [descriptor],
        loadChunk: unexpectedLoader,
      });
      expect(nextHandle).not.toBe(oldHandle);
      expect(nextHandle.request.generation).toBe(oldHandle.request.generation + 1);
      await expect(nextHandle.completion).resolves.toMatchObject({
        status: 'ready',
        summary: { reusedReadyChunkCount: 1, fetchedChunkCount: 0 },
      });
      expect(unexpectedLoader).not.toHaveBeenCalled();
      expect(store.getLoadedChunk(terminalStatus)).toEqual({
        value: `background:${terminalStatus}`,
      });
    }
  });

  it('reports skipped loads as terminal and leaves their chunks retryable', async () => {
    const readyDescriptor = createDescriptor('ready', 0);
    const skippedDescriptor = createDescriptor('skipped', 1);
    const store = createStore([readyDescriptor, skippedDescriptor]);
    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [readyDescriptor, skippedDescriptor],
      loadChunk: async (descriptor) => {
        if (descriptor.chunkKey === 'skipped') {
          throw new TraceChunkStoreLoadSkippedError('not available yet');
        }
        return { value: descriptor.label };
      },
    });

    await expect(handle.completion).resolves.toMatchObject({
      status: 'skipped',
      skippedChunkKeys: ['skipped'],
      summary: { readyChunkCount: 1, skippedChunkCount: 1, pendingChunkCount: 0 },
    });
    expect(store.getChunkLoadState('skipped')).toBe('not-loaded');
    expect(store.getChunkLoadError('skipped')).toBeNull();
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({ snapshot: expect.objectContaining({ status: 'skipped' }) }),
    );

    const retryLoader = vi.fn(async (descriptor: TestDescriptor) => ({
      value: `retried:${descriptor.label}`,
    }));
    const retryHandle = store.restartActiveDescriptorLoad({
      expectedRequest: handle.request,
      loadChunk: retryLoader,
      mode: 'retry',
    });
    expect(retryHandle).not.toBeNull();
    if (!retryHandle) {
      throw new Error('Expected the active skipped request to be retryable');
    }

    await expect(retryHandle.completion).resolves.toMatchObject({
      status: 'ready',
      summary: {
        requestedChunkCount: 2,
        readyChunkCount: 2,
        reusedReadyChunkCount: 1,
        fetchedChunkCount: 1,
      },
    });
    expect(retryLoader.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual(['skipped']);
  });

  it('reports active supersession while preserving a shared background owner', async () => {
    const descriptor = createDescriptor('shared', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    let sharedSignal: AbortSignal | undefined;
    const backgroundLoad = store.prefetchChunks({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        sharedSignal = context.signal;
        return deferred.promise;
      },
    });
    const duplicateLoader = vi.fn(async () => ({ value: 'unexpected duplicate' }));
    const activeHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: duplicateLoader,
    });
    let observedLoadState: ReturnType<typeof store.getChunkLoadState> | undefined;
    let observedSignalAborted: boolean | undefined;
    const listener = vi.fn((event) => {
      if (event.snapshot?.status !== 'superseded') {
        return;
      }
      observedLoadState = store.getChunkLoadState(descriptor.chunkKey);
      observedSignalAborted = sharedSignal?.aborted;
    });
    store.subscribeActiveDescriptorLoad(listener);

    const emptyHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [],
      loadChunk: duplicateLoader,
    });
    await expect(activeHandle.completion).resolves.toMatchObject({
      request: activeHandle.request,
      status: 'superseded',
    });
    await expect(emptyHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(
      listener.mock.calls.filter(([event]) => event.snapshot?.status === 'superseded'),
    ).toHaveLength(1);
    expect(observedLoadState).toBe('pending');
    expect(observedSignalAborted).toBe(false);
    expect(store.getActiveDescriptorLoadSnapshot()).toMatchObject({
      request: emptyHandle.request,
      status: 'ready',
    });
    expect(sharedSignal?.aborted).toBe(false);
    expect(store.getChunkLoadState('shared')).toBe('pending');
    expect(duplicateLoader).not.toHaveBeenCalled();

    const resumedHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: duplicateLoader,
    });
    expect(resumedHandle).not.toBe(activeHandle);
    expect(resumedHandle.request.generation).toBe(emptyHandle.request.generation + 1);
    expect(
      store.restartActiveDescriptorLoad({
        expectedRequest: activeHandle.request,
        loadChunk: duplicateLoader,
        mode: 'retry',
      }),
    ).toBeNull();

    deferred.resolve({ value: 'shared background' });
    await expect(backgroundLoad).resolves.toMatchObject({ readyChunkCount: 1 });
    await expect(resumedHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(duplicateLoader).not.toHaveBeenCalled();
    expect(store.getLoadedChunk('shared')).toEqual({ value: 'shared background' });
  });

  it('settles an active request when unloading a pending chunk whose loader ignores abort', async () => {
    const descriptor = createDescriptor('pending', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    let payloadSignal: AbortSignal | undefined;
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        payloadSignal = context.signal;
        return deferred.promise;
      },
    });

    expect(store.unloadChunks(['pending'])).toEqual({
      requestedChunkCount: 1,
      unloadedReadyChunkCount: 0,
      cancelledPendingChunkCount: 1,
      clearedFailedChunkCount: 0,
    });
    expect(payloadSignal?.aborted).toBe(true);
    await expect(handle.completion).resolves.toMatchObject({
      request: handle.request,
      status: 'cancelled',
      cancelledChunkKeys: ['pending'],
      summary: { pendingChunkCount: 0, cancelledChunkCount: 1 },
    });
    expect(store.getChunkLoadState('pending')).toBe('not-loaded');

    deferred.resolve({ value: 'ignored abort' });
    await flushMicrotasks();
    expect(store.getLoadedChunk('pending')).toBeUndefined();
  });

  it('settles an unloaded background prefetch before its abort-ignoring source resolves', async () => {
    const descriptor = createDescriptor('unloaded-background', 0);
    const store = createStore([descriptor]);
    const sourceDeferred = createDeferred<StoredPayload>();
    let sourceSignal: AbortSignal | undefined;
    const prefetchPromise = store.prefetchChunks({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        sourceSignal = context.signal;
        return sourceDeferred.promise;
      },
    });
    const onResolved = vi.fn();
    const onRejected = vi.fn();
    void prefetchPromise.then(onResolved, onRejected);

    expect(store.unloadChunks([descriptor.chunkKey])).toEqual({
      requestedChunkCount: 1,
      unloadedReadyChunkCount: 0,
      cancelledPendingChunkCount: 1,
      clearedFailedChunkCount: 0,
    });
    expect(sourceSignal?.aborted).toBe(true);
    await vi.waitFor(() => expect(onResolved).toHaveBeenCalledTimes(1));
    expect(onRejected).not.toHaveBeenCalled();
    await expect(prefetchPromise).resolves.toEqual({
      requestedChunkCount: 1,
      readyChunkCount: 0,
      reusedReadyChunkCount: 0,
      reusedPendingChunkCount: 0,
      fetchedChunkCount: 1,
    });
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    expect(store.getChunkLoadState(descriptor.chunkKey)).toBe('not-loaded');

    sourceDeferred.resolve({ value: 'stale unloaded background' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
    expect(store.getChunkLoadError(descriptor.chunkKey)).toBeNull();
  });

  it('stops a multi-descriptor prefetch when its first loader synchronously aborts the caller', async () => {
    const descriptors = [
      createDescriptor('caller-abort-first', 0),
      createDescriptor('caller-abort-second', 1),
      createDescriptor('caller-abort-third', 2),
    ];
    const store = createStore(descriptors);
    const controller = new AbortController();
    let firstSourceSignal: AbortSignal | undefined;
    const loadChunk = vi.fn(async (descriptor: TestDescriptor, context) => {
      if (descriptor.chunkKey === descriptors[0]!.chunkKey) {
        firstSourceSignal = context.signal;
        controller.abort();
      }
      return { value: `unexpected:${descriptor.chunkKey}` };
    });

    const prefetchPromise = store.prefetchChunks({
      descriptors,
      loadChunk,
      signal: controller.signal,
    });

    await expect(prefetchPromise).rejects.toMatchObject({
      name: 'TraceChunkStoreLoadCancelledError',
      message: 'Trace chunk prefetch was cancelled.',
    });
    await flushMicrotasks();
    expect(loadChunk.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual([
      descriptors[0]!.chunkKey,
    ]);
    expect(firstSourceSignal?.aborted).toBe(true);
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    descriptors.forEach((descriptor) => {
      expect(store.getChunkLoadState(descriptor.chunkKey)).toBe('not-loaded');
      expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
    });
  });

  it('aborts every orphaned pending payload when unloading part of a pure active selection', async () => {
    const descriptors = [createDescriptor('native-a', 0), createDescriptor('native-b', 1)];
    const store = createStore(descriptors);
    const deferredByChunkKey = new Map(
      descriptors.map((descriptor) => [descriptor.chunkKey, createDeferred<StoredPayload>()]),
    );
    const signalByChunkKey = new Map<string, AbortSignal>();
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors,
      loadChunk: async (descriptor, context) => {
        signalByChunkKey.set(descriptor.chunkKey, context.signal);
        return deferredByChunkKey.get(descriptor.chunkKey)!.promise;
      },
    });

    expect(store.unloadChunks(['native-a'])).toEqual({
      requestedChunkCount: 1,
      unloadedReadyChunkCount: 0,
      cancelledPendingChunkCount: 1,
      clearedFailedChunkCount: 0,
    });
    expect(signalByChunkKey.get('native-a')?.aborted).toBe(true);
    expect(signalByChunkKey.get('native-b')?.aborted).toBe(true);
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    await expect(handle.completion).resolves.toMatchObject({
      status: 'cancelled',
      cancelledChunkKeys: ['native-a', 'native-b'],
      summary: { pendingChunkCount: 0, cancelledChunkCount: 2 },
    });

    deferredByChunkKey.get('native-a')!.resolve({ value: 'stale:a' });
    deferredByChunkKey.get('native-b')!.resolve({ value: 'stale:b' });
    await flushMicrotasks();
    expect(store.getLoadedChunk('native-a')).toBeUndefined();
    expect(store.getLoadedChunk('native-b')).toBeUndefined();
  });

  it('commits direct add before an abort listener resubmits and aborts every old orphan', async () => {
    const firstDescriptor = createDescriptor('direct-native-a', 0);
    const secondDescriptor = createDescriptor('direct-native-b', 1);
    const store = createTraceChunkStore([firstDescriptor, secondDescriptor]);
    const firstDeferred = createDeferred<TraceChunkData>();
    const secondDeferred = createDeferred<TraceChunkData>();
    const signalByChunkKey = new Map<string, AbortSignal>();
    const replacementLoader = vi.fn(async () =>
      createEmptyTraceChunkData(firstDescriptor.chunkKey),
    );
    let payloadSeenByAbortListener: TraceChunk | undefined;
    let replacementCompletion:
      ReturnType<typeof store.setActiveChunkDescriptorSelectionAndLoad>['completion'] | undefined;
    let replacementGeneration: number | undefined;
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [firstDescriptor, secondDescriptor],
      loadChunk: async (descriptor, context) => {
        signalByChunkKey.set(descriptor.chunkKey, context.signal);
        if (descriptor.chunkKey === firstDescriptor.chunkKey) {
          context.signal.addEventListener(
            'abort',
            () => {
              payloadSeenByAbortListener = store.getLoadedChunk(firstDescriptor.chunkKey);
              const replacementHandle = store.setActiveChunkDescriptorSelectionAndLoad({
                descriptors: [firstDescriptor],
                loadChunk: replacementLoader,
              });
              replacementCompletion = replacementHandle.completion;
              replacementGeneration = replacementHandle.request.generation;
            },
            { once: true },
          );
          return firstDeferred.promise;
        }
        return secondDeferred.promise;
      },
    });

    const directChunk = store.add(createEmptyTraceChunkData(firstDescriptor.chunkKey));

    expect(signalByChunkKey.get(firstDescriptor.chunkKey)?.aborted).toBe(true);
    expect(signalByChunkKey.get(secondDescriptor.chunkKey)?.aborted).toBe(true);
    expect(payloadSeenByAbortListener).toBe(directChunk);
    expect(replacementLoader).not.toHaveBeenCalled();
    expect(replacementGeneration).toBe(handle.request.generation + 1);
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    await expect(handle.completion).resolves.toMatchObject({
      status: 'cancelled',
      cancelledChunkKeys: [firstDescriptor.chunkKey, secondDescriptor.chunkKey],
    });
    if (!replacementCompletion) {
      throw new Error('Expected the direct-add abort listener to resubmit the ready descriptor');
    }
    await expect(replacementCompletion).resolves.toMatchObject({
      status: 'ready',
      summary: { reusedReadyChunkCount: 1, fetchedChunkCount: 0 },
    });

    firstDeferred.resolve(createEmptyTraceChunkData(firstDescriptor.chunkKey));
    secondDeferred.resolve(createEmptyTraceChunkData(secondDescriptor.chunkKey));
    await flushMicrotasks();
    expect(store.getLoadedChunk(firstDescriptor.chunkKey)).toBe(directChunk);
    expect(store.getLoadedChunk(secondDescriptor.chunkKey)).toBeUndefined();
  });

  it('keeps a direct TraceChunk add authoritative over a stale background-owned fetch', async () => {
    const descriptor = createDescriptor('direct', 0);
    const store = createTraceChunkStore([descriptor]);
    const staleDeferred = createDeferred<TraceChunkData>();
    let staleSignal: AbortSignal | undefined;
    const backgroundLoad = store.prefetchChunks({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        staleSignal = context.signal;
        return staleDeferred.promise;
      },
    });

    const directChunk = store.add(createEmptyTraceChunkData('direct'));
    expect(staleSignal?.aborted).toBe(true);
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    expect(store.getLoadedChunk('direct')).toBe(directChunk);

    staleDeferred.resolve(createEmptyTraceChunkData('direct'));
    await expect(backgroundLoad).resolves.toMatchObject({
      requestedChunkCount: 1,
      readyChunkCount: 0,
      fetchedChunkCount: 1,
    });
    expect(store.getLoadedChunk('direct')).toBe(directChunk);
    expect(store.getReadyChunks([descriptor]).map(({ payload }) => payload)).toEqual([directChunk]);
  });

  it('disposes mixed foreground and background ownership exactly once before notifying', async () => {
    const sharedDescriptor = createDescriptor('disposed-shared', 0);
    const activeOnlyDescriptor = createDescriptor('disposed-active', 1);
    const backgroundOnlyDescriptor = createDescriptor('disposed-background', 2);
    const descriptors = [sharedDescriptor, activeOnlyDescriptor, backgroundOnlyDescriptor];
    const store = createStore(descriptors);
    const deferredByChunkKey = new Map(
      descriptors.map((descriptor) => [descriptor.chunkKey, createDeferred<StoredPayload>()]),
    );
    const signalByChunkKey = new Map<string, AbortSignal>();
    const backgroundLoad = store.prefetchChunks({
      descriptors: [sharedDescriptor, backgroundOnlyDescriptor],
      loadChunk: async (descriptor, context) => {
        signalByChunkKey.set(descriptor.chunkKey, context.signal);
        return deferredByChunkKey.get(descriptor.chunkKey)!.promise;
      },
    });
    const activeLoader = vi.fn(async (descriptor: TestDescriptor, context) => {
      signalByChunkKey.set(descriptor.chunkKey, context.signal);
      return deferredByChunkKey.get(descriptor.chunkKey)!.promise;
    });
    const activeHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [sharedDescriptor, activeOnlyDescriptor],
      loadChunk: activeLoader,
    });
    const listener = vi.fn();
    store.subscribeActiveDescriptorLoad(listener);

    store.dispose();

    expect(store.isDisposed).toBe(true);
    await expect(activeHandle.completion).resolves.toMatchObject({
      status: 'cancelled',
      cancelledChunkKeys: [sharedDescriptor.chunkKey, activeOnlyDescriptor.chunkKey],
      summary: { pendingChunkCount: 0, cancelledChunkCount: 2 },
    });
    await expect(backgroundLoad).resolves.toMatchObject({
      requestedChunkCount: 2,
      readyChunkCount: 0,
    });
    expect(activeLoader.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual([
      activeOnlyDescriptor.chunkKey,
    ]);
    expect(descriptors.map((descriptor) => store.getChunkLoadState(descriptor.chunkKey))).toEqual([
      'not-loaded',
      'not-loaded',
      'not-loaded',
    ]);
    expect(
      descriptors.map((descriptor) => signalByChunkKey.get(descriptor.chunkKey)?.aborted),
    ).toEqual([true, true, true]);
    expect(listener).not.toHaveBeenCalled();
    expect(store.getDiagnostics()).toMatchObject({
      pendingChunkCount: 0,
      failedChunkCount: 0,
      activeDescriptorSelectionCount: 0,
    });
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    expect(store.getActiveDescriptorLoadSnapshot()).toBeNull();
    store.dispose();
    expect(listener).not.toHaveBeenCalled();

    descriptors.forEach((descriptor) => {
      deferredByChunkKey.get(descriptor.chunkKey)!.resolve({
        value: `stale:${descriptor.chunkKey}`,
      });
    });
    await flushMicrotasks();
    descriptors.forEach((descriptor) => {
      expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
    });
  });

  it('stops a queued lifecycle notification when an earlier listener disposes the store', async () => {
    const descriptor = createDescriptor('listener-disposed', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    let signal: AbortSignal | undefined;
    const laterListener = vi.fn();
    store.subscribeActiveDescriptorLoad(() => store.dispose());
    store.subscribeActiveDescriptorLoad(laterListener);

    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        signal = context.signal;
        return deferred.promise;
      },
    });

    await expect(handle.completion).resolves.toMatchObject({ status: 'cancelled' });
    expect(store.isDisposed).toBe(true);
    expect(signal?.aborted).toBe(true);
    expect(laterListener).not.toHaveBeenCalled();

    deferred.resolve({ value: 'stale listener-disposed payload' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
  });

  it('stops starting descriptor payloads when the first loader disposes the store reentrantly', async () => {
    const firstDescriptor = createDescriptor('reentrant-dispose-first', 0);
    const secondDescriptor = createDescriptor('reentrant-dispose-second', 1);
    const store = createStore([firstDescriptor, secondDescriptor]);
    const deferred = createDeferred<StoredPayload>();
    let firstSignal: AbortSignal | undefined;
    const loadChunk = vi.fn(async (_descriptor: TestDescriptor, context) => {
      firstSignal = context.signal;
      store.dispose();
      return deferred.promise;
    });

    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [firstDescriptor, secondDescriptor],
      loadChunk,
    });

    expect(loadChunk.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual([
      firstDescriptor.chunkKey,
    ]);
    expect(firstSignal?.aborted).toBe(true);
    expect(store.isDisposed).toBe(true);
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    await expect(handle.completion).resolves.toMatchObject({
      status: 'cancelled',
      cancelledChunkKeys: [firstDescriptor.chunkKey, secondDescriptor.chunkKey],
      summary: { pendingChunkCount: 0, cancelledChunkCount: 2 },
    });

    deferred.resolve({ value: 'stale after reentrant disposal' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(firstDescriptor.chunkKey)).toBeUndefined();
    expect(store.getLoadedChunk(secondDescriptor.chunkKey)).toBeUndefined();
  });

  it('rejects an abort-listener attempt to resurrect work while disposal is in progress', async () => {
    const descriptor = createDescriptor('dispose-resurrection', 0);
    const store = createStore([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    const replacementLoader = vi.fn(async () => ({ value: 'resurrected' }));
    let resurrectionError: unknown;
    const handle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_descriptor, context) => {
        context.signal.addEventListener(
          'abort',
          () => {
            try {
              store.setActiveChunkDescriptorSelectionAndLoad({
                descriptors: [descriptor],
                loadChunk: replacementLoader,
              });
            } catch (error) {
              resurrectionError = error;
            }
          },
          { once: true },
        );
        return deferred.promise;
      },
    });

    store.dispose();

    await expect(handle.completion).resolves.toMatchObject({ status: 'cancelled' });
    expect(resurrectionError).toBeInstanceOf(Error);
    expect(replacementLoader).not.toHaveBeenCalled();
    expect(store.isDisposed).toBe(true);
    expect(store.getDiagnostics().pendingChunkCount).toBe(0);
    expect(store.getActiveDescriptorLoadSnapshot()).toBeNull();

    deferred.resolve({ value: 'stale resurrection payload' });
    await flushMicrotasks();
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBeUndefined();
  });

  it('releases source data retained by a ready descriptor retired before disposal', () => {
    const descriptor = createDescriptor('retired-ready-source', 0);
    const store = createTraceChunkStore([descriptor]);
    const sourceData = { marker: 'retired private handoff' };
    const readyPayload = store.add({
      ...createEmptyTraceChunkData(descriptor.chunkKey),
      sourceData,
    });
    store.replaceDescriptors([]);
    expect(store.getLoadedChunkSourceData(descriptor.chunkKey)).toBe(sourceData);

    store.dispose();

    expect(store.getDescriptors()).toEqual([]);
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBe(readyPayload);
    expect(store.getLoadedChunkSourceData(descriptor.chunkKey)).toBeUndefined();
  });

  it('preserves finalized ready reads but releases source data and rejects mutations after disposal', async () => {
    const descriptor = createDescriptor('disposed-ready', 0);
    const store = createTraceChunkStore([descriptor]);
    const sourceData: { self?: unknown } = {};
    sourceData.self = sourceData;
    const readyPayload = store.add({
      ...createEmptyTraceChunkData(descriptor.chunkKey),
      sourceData,
    });
    const readyHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async () => createEmptyTraceChunkData('unexpected-ready-load'),
    });
    await expect(readyHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(store.getLoadedChunkSourceData(descriptor.chunkKey)).toBe(sourceData);

    store.dispose();

    expect(store.isDisposed).toBe(true);
    expect(store.getDescriptors()).toEqual([descriptor]);
    expect(store.getDescriptors()[0]).toBe(descriptor);
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBe(readyPayload);
    expect(store.getReadyChunks([descriptor])[0]?.payload).toBe(readyPayload);
    expect(store.getReadyChunks([descriptor]).map(({ payload }) => payload)).toEqual([
      readyPayload,
    ]);
    expect(store.getChunkLoadState(descriptor.chunkKey)).toBe('ready');
    expect(store.getLoadedChunkSourceData(descriptor.chunkKey)).toBeUndefined();
    expect(store.releaseLoadedChunkSourceData(descriptor.chunkKey, readyPayload, sourceData)).toBe(
      false,
    );
    expect(store.getDiagnostics()).toMatchObject({
      descriptorCount: 1,
      readyChunkCount: 1,
      pendingChunkCount: 0,
      failedChunkCount: 0,
      activeDescriptorSelectionCount: 0,
    });

    const unexpectedLoader = vi.fn(async () => createEmptyTraceChunkData(descriptor.chunkKey));
    expect(() => store.add(createEmptyTraceChunkData(descriptor.chunkKey))).toThrow();
    expect(() => store.replaceDescriptors([descriptor])).toThrow();
    expect(() => store.unloadChunks([descriptor.chunkKey])).toThrow();
    expect(() =>
      store.setActiveChunkDescriptorSelectionAndLoad({
        descriptors: [descriptor],
        loadChunk: unexpectedLoader,
      }),
    ).toThrow();
    expect(() =>
      store.restartActiveDescriptorLoad({
        expectedRequest: readyHandle.request,
        loadChunk: unexpectedLoader,
        mode: 'reload',
      }),
    ).toThrow();
    await expect(
      store.prefetchChunks({ descriptors: [descriptor], loadChunk: unexpectedLoader }),
    ).rejects.toThrow();
    expect(unexpectedLoader).not.toHaveBeenCalled();
    expect(store.getLoadedChunk(descriptor.chunkKey)).toBe(readyPayload);
  });

  it('distinguishes retry from forced reload and rejects stale restart ownership', async () => {
    const firstDescriptor = createDescriptor('first', 0);
    const secondDescriptor = createDescriptor('second', 1);
    const store = createStore([firstDescriptor, secondDescriptor]);
    const initialFailure = new Error('second failed');
    const initialHandle = store.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [firstDescriptor, secondDescriptor],
      loadChunk: async (descriptor) => {
        if (descriptor.chunkKey === 'second') {
          throw initialFailure;
        }
        return { value: 'initial:first' };
      },
    });
    await expect(initialHandle.completion).resolves.toMatchObject({ status: 'failed' });

    const retryLoader = vi.fn(async (descriptor: TestDescriptor) => ({
      value: `retry:${descriptor.chunkKey}`,
    }));
    const retryHandle = store.restartActiveDescriptorLoad({
      expectedRequest: initialHandle.request,
      loadChunk: retryLoader,
      mode: 'retry',
    });
    expect(retryHandle).not.toBeNull();
    if (!retryHandle) {
      throw new Error('Expected retry to start from the active failed request');
    }
    await expect(retryHandle.completion).resolves.toMatchObject({
      status: 'ready',
      summary: { reusedReadyChunkCount: 1, fetchedChunkCount: 1 },
    });
    expect(retryLoader.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual(['second']);
    expect(store.getLoadedChunk('first')).toEqual({ value: 'initial:first' });
    expect(
      store.restartActiveDescriptorLoad({
        expectedRequest: initialHandle.request,
        loadChunk: retryLoader,
        mode: 'retry',
      }),
    ).toBeNull();

    const reloadLoader = vi.fn(async (descriptor: TestDescriptor) => ({
      value: `reload:${descriptor.chunkKey}`,
    }));
    const reloadHandle = store.restartActiveDescriptorLoad({
      expectedRequest: retryHandle.request,
      loadChunk: reloadLoader,
      mode: 'reload',
    });
    expect(reloadHandle).not.toBeNull();
    if (!reloadHandle) {
      throw new Error('Expected reload to start from the active ready request');
    }
    await expect(reloadHandle.completion).resolves.toMatchObject({
      status: 'ready',
      summary: { reusedReadyChunkCount: 0, fetchedChunkCount: 2 },
    });
    expect(reloadLoader.mock.calls.map(([descriptor]) => descriptor.chunkKey)).toEqual([
      'first',
      'second',
    ]);
    expect(store.getLoadedChunk('first')).toEqual({ value: 'reload:first' });
    expect(store.getLoadedChunk('second')).toEqual({ value: 'reload:second' });
  });
});

/** Create one generic chunk store configured with the chronological span-budget policy. */
function createStore(
  descriptors: readonly TestDescriptor[],
): TraceChunkStore<StoredPayload, TestDescriptor> {
  return new TraceChunkStore<StoredPayload, TestDescriptor>({
    identityKey: 'active-descriptor-load-test',
    descriptors,
    selectionPolicy: createChronologicalTraceChunkSpanBudgetPolicy<TestDescriptor>(),
  });
}

/** Create a TraceChunk-backed store for direct parser-output insertion tests. */
function createTraceChunkStore(
  descriptors: readonly TestDescriptor[],
): TraceChunkStore<TraceChunk, TestDescriptor> {
  return new TraceChunkStore<TraceChunk, TestDescriptor>({
    identityKey: 'active-descriptor-trace-chunk-test',
    descriptors,
    selectionPolicy: createChronologicalTraceChunkSpanBudgetPolicy<TestDescriptor>(),
  });
}

/** Create one registered test descriptor with a deterministic chronological envelope. */
function createDescriptor(chunkKey: string, position: number): TestDescriptor {
  const startTimeMs = position * 10;
  const endTimeMs = startTimeMs + 9;
  return {
    chunkKey,
    familyKey: 'test',
    startTimeMs,
    endTimeMs,
    sortStartTimeMs: startTimeMs,
    sortEndTimeMs: endTimeMs,
    advertisedSpanCount: 5,
    label: chunkKey,
  };
}

/** Create a caller-controlled promise for deterministic async lifecycle tests. */
function createDeferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve'];
  let reject!: Deferred<T>['reject'];
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

/** Create empty parser-local chunk data that still exercises store finalization and identity. */
function createEmptyTraceChunkData(chunkKey: string): TraceChunkData {
  return {
    type: 'trace-chunk-data',
    chunkKey,
    processes: [],
    processId: null,
    spanTable: buildArrowTraceSpanTableFromColumns({
      process_ref: [],
      thread_ref: [],
      span_id: [],
      external_span_id: [],
      thread_id: [],
      name: [],
      source: [],
      primary_timing_key: [],
      status: [],
      start_time_ms: [],
      end_time_ms: [],
      duration_ms: [],
    }),
    resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTable([]),
    diagnostics: {
      rowCount: 0,
      notStartedSpanCount: 0,
      unfinishedSpanCount: 0,
      invalidRecordCount: 0,
      minTimeMs: null,
      maxTimeMs: null,
      warningCounters: {},
    },
    refState: 'parser-local',
  };
}

/** Flush nested promise continuations without advancing timers. */
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

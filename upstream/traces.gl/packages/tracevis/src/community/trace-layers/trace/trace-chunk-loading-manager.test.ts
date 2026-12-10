import { describe, expect, it, vi } from 'vitest';

import { TraceChunkLoadingManager } from './trace-chunk-loading-manager';

import type {
  TraceChunkLoadingReadyPayload,
  TraceChunkLoadingStorage,
} from './trace-chunk-loading-manager';
import type {
  TraceChunkDescriptor,
  TraceChunkDescriptorCatalog,
  TraceChunkSelectionPolicy,
  TraceChunkSelectionWindow,
  TraceChunkStoreLoadResult,
} from './trace-chunk-loading-types';

type StoredPayload = {
  /** Test-only payload value committed through the fake canonical storage boundary. */
  readonly value: string;
};

type TestDescriptor = TraceChunkDescriptor & {
  /** Test-only metadata used to distinguish descriptor catalog revisions. */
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

/**
 * Minimal synchronous keeper used to test the loading manager without the TraceChunkStore facade.
 */
class FakeTraceChunkLoadingStorage implements TraceChunkLoadingStorage<
  StoredPayload,
  TestDescriptor
> {
  private catalog: TraceChunkDescriptorCatalog<TestDescriptor>;
  private descriptorsByChunkKey: ReadonlyMap<string, TestDescriptor>;
  private readonly readyPayloads = new Map<string, TraceChunkLoadingReadyPayload<StoredPayload>>();
  private readonly preparedSourceDataByPayload = new Map<StoredPayload, unknown>();

  /** Create one fake canonical keeper with the supplied descriptor catalog. */
  constructor(catalog: TraceChunkDescriptorCatalog<TestDescriptor>) {
    this.catalog = catalog;
    this.descriptorsByChunkKey = buildDescriptorMap(catalog);
  }

  /** Associate one loader payload with source data returned by the preparation seam. */
  setPreparedSourceData(payload: StoredPayload, sourceData: unknown): void {
    this.preparedSourceDataByPayload.set(payload, sourceData);
  }

  /** Return the exact complete catalog reference currently installed by the manager. */
  getDescriptorCatalog(): TraceChunkDescriptorCatalog<TestDescriptor> {
    return this.catalog;
  }

  /** Return the number of descriptors in the canonical catalog without materializing a copy. */
  getDescriptorCount(): number {
    return this.catalog.length;
  }

  /** Return one registered descriptor by its stable chunk key. */
  getDescriptor(chunkKey: string): TestDescriptor | undefined {
    return this.descriptorsByChunkKey.get(chunkKey);
  }

  /** Return exact inclusive descriptor overlaps for the fake manager selection contract. */
  getDescriptorsOverlappingWindow(window: TraceChunkSelectionWindow): readonly TestDescriptor[] {
    return this.catalog
      .filter(
        (descriptor) =>
          descriptor.endTimeMs >= window.startTimeMs && descriptor.startTimeMs <= window.endTimeMs,
      )
      .sort((left, right) => left.sortStartTimeMs - right.sortStartTimeMs);
  }

  /** Install one complete catalog while preserving its descriptor object identities. */
  installDescriptorCatalog(catalog: TraceChunkDescriptorCatalog<TestDescriptor>): void {
    this.catalog = catalog;
    this.descriptorsByChunkKey = buildDescriptorMap(catalog);
  }

  /** Return one canonical ready envelope by stable chunk key. */
  getReadyPayload(chunkKey: string): TraceChunkLoadingReadyPayload<StoredPayload> | undefined {
    return this.readyPayloads.get(chunkKey);
  }

  /** Return the number of canonical ready envelopes retained by this keeper. */
  getReadyPayloadCount(): number {
    return this.readyPayloads.size;
  }

  /** Store one canonical ready envelope without initiating lifecycle work. */
  setReadyPayload(
    chunkKey: string,
    readyPayload: TraceChunkLoadingReadyPayload<StoredPayload>,
  ): void {
    this.readyPayloads.set(chunkKey, readyPayload);
  }

  /** Delete one canonical ready envelope. */
  deleteReadyPayload(chunkKey: string): boolean {
    return this.readyPayloads.delete(chunkKey);
  }

  /** Release source handoffs while preserving exact finalized payload identities. */
  releaseAllReadyPayloadSourceData(): void {
    for (const [chunkKey, readyPayload] of this.readyPayloads) {
      this.readyPayloads.set(chunkKey, {
        payload: readyPayload.payload,
        sourceData: undefined,
      });
    }
  }

  /** Prepare one source result as a ready envelope without committing it. */
  prepareLoadedPayload(
    _descriptor: TestDescriptor,
    loadedPayload: TraceChunkStoreLoadResult<StoredPayload>,
  ): TraceChunkLoadingReadyPayload<StoredPayload> {
    if (!isStoredPayload(loadedPayload)) {
      throw new Error('Fake loading storage accepts only StoredPayload loader results.');
    }
    return {
      payload: loadedPayload,
      sourceData: this.preparedSourceDataByPayload.get(loadedPayload),
    };
  }
}

describe('TraceChunkLoadingManager', () => {
  it('isolates cancellation and canonical publication between manager instances', async () => {
    const descriptor = createDescriptor('shared-key', 0, 'initial');
    const first = createHarness([descriptor], 'first-manager');
    const second = createHarness([descriptor], 'second-manager');
    const firstDeferred = createDeferred<StoredPayload>();
    const secondDeferred = createDeferred<StoredPayload>();
    let firstSignal: AbortSignal | undefined;
    let secondSignal: AbortSignal | undefined;

    const firstHandle = first.manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_selectedDescriptor, context) => {
        firstSignal = context.signal;
        return firstDeferred.promise;
      },
    });
    const secondHandle = second.manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async (_selectedDescriptor, context) => {
        secondSignal = context.signal;
        return secondDeferred.promise;
      },
    });

    expect(first.manager.getDiagnostics()).toMatchObject({
      pendingChunkCount: 1,
      activeDescriptorSelectionCount: 1,
    });
    expect(second.manager.getDiagnostics()).toMatchObject({
      pendingChunkCount: 1,
      activeDescriptorSelectionCount: 1,
    });
    expect(first.storage.getReadyPayload(descriptor.chunkKey)).toBeUndefined();
    expect(second.storage.getReadyPayload(descriptor.chunkKey)).toBeUndefined();

    const reconstructedRequest = { ...firstHandle.request };
    expect(first.manager.cancelActiveDescriptorLoad(reconstructedRequest)).toBe(false);
    expect(first.manager.supersedeActiveDescriptorLoad(reconstructedRequest)).toBe(false);
    expect(first.manager.cancelActiveDescriptorLoad(firstHandle.request)).toBe(true);

    await expect(firstHandle.completion).resolves.toMatchObject({
      status: 'cancelled',
      cancelledChunkKeys: [descriptor.chunkKey],
    });
    expect(first.manager.getDiagnostics().activeDescriptorSelectionCount).toBe(0);
    expect(firstSignal?.aborted).toBe(true);
    expect(secondSignal?.aborted).toBe(false);
    expect(second.manager.getActiveDescriptorLoadSnapshot()).toMatchObject({
      request: secondHandle.request,
      status: 'loading',
    });

    const secondPayload = { value: 'second canonical payload' };
    secondDeferred.resolve(secondPayload);
    await expect(secondHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(second.manager.getDiagnostics().activeDescriptorSelectionCount).toBe(1);
    expect(second.storage.getReadyPayload(descriptor.chunkKey)?.payload).toBe(secondPayload);
    expect(first.storage.getReadyPayload(descriptor.chunkKey)).toBeUndefined();

    firstDeferred.resolve({ value: 'stale cancelled payload' });
    await flushMicrotasks();
    expect(first.storage.getReadyPayload(descriptor.chunkKey)).toBeUndefined();
  });

  it('commits the prepared ready envelope before publishing its ready observation', async () => {
    const descriptor = createDescriptor('ready', 0, 'initial');
    const { manager, storage } = createHarness([descriptor]);
    const deferred = createDeferred<StoredPayload>();
    const payload = { value: 'canonical payload' };
    const sourceData = { warning: 'test source handoff' };
    storage.setPreparedSourceData(payload, sourceData);
    const readyEvents = vi.fn();
    manager.subscribeActiveDescriptorLoad((event) => {
      if (!event.newReadyChunkKeys.includes(descriptor.chunkKey)) {
        return;
      }
      expect(storage.getReadyPayload(descriptor.chunkKey)).toEqual({ payload, sourceData });
      expect(storage.getReadyPayload(descriptor.chunkKey)?.payload).toBe(payload);
      expect(manager.getActiveDescriptorLoadSnapshot()).toMatchObject({
        request: event.request,
        status: 'ready',
      });
      readyEvents(event);
    });

    const handle = manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [descriptor],
      loadChunk: async () => deferred.promise,
    });
    deferred.resolve(payload);

    await expect(handle.completion).resolves.toMatchObject({
      request: handle.request,
      status: 'ready',
    });
    expect(readyEvents).toHaveBeenCalledTimes(1);
  });

  it('installs an atomic successor catalog before aborts, source work, and observers', async () => {
    const sharedDescriptor = createDescriptor('shared', 0, 'old');
    const orphanDescriptor = createDescriptor('orphan', 1, 'old');
    const refreshedSharedDescriptor = {
      ...sharedDescriptor,
      advertisedSpanCount: 13,
      revision: 'refreshed',
    } satisfies TestDescriptor;
    const addedDescriptor = createDescriptor('added', 2, 'new');
    const { manager, storage } = createHarness([sharedDescriptor, orphanDescriptor]);
    const sharedDeferred = createDeferred<StoredPayload>();
    const orphanDeferred = createDeferred<StoredPayload>();
    const addedDeferred = createDeferred<StoredPayload>();
    let sharedSignal: AbortSignal | undefined;
    let orphanSignal: AbortSignal | undefined;

    const firstHandle = manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [sharedDescriptor, orphanDescriptor],
      loadChunk: async (descriptor, context) => {
        if (descriptor.chunkKey === sharedDescriptor.chunkKey) {
          sharedSignal = context.signal;
          return sharedDeferred.promise;
        }
        orphanSignal = context.signal;
        return orphanDeferred.promise;
      },
    });
    const successorGeneration = firstHandle.request.generation + 1;
    const observedEvents: string[] = [];
    const assertSuccessorIsCurrent = () => {
      expect(storage.getDescriptorCatalog()).toEqual([refreshedSharedDescriptor, addedDescriptor]);
      expect(storage.getDescriptorCatalog()[0]).toBe(refreshedSharedDescriptor);
      expect(storage.getDescriptorCatalog()[1]).toBe(addedDescriptor);
      expect(manager.getActiveDescriptorLoadSnapshot()).toMatchObject({
        request: { generation: successorGeneration },
        status: 'loading',
        chunkKeys: [sharedDescriptor.chunkKey, addedDescriptor.chunkKey],
      });
    };
    orphanSignal?.addEventListener('abort', assertSuccessorIsCurrent, { once: true });
    const unsubscribe = manager.subscribeActiveDescriptorLoad((event) => {
      assertSuccessorIsCurrent();
      observedEvents.push(`${event.request.generation}:${event.snapshot?.status}`);
    });
    const successorLoader = vi.fn(async (descriptor: TestDescriptor) => {
      expect(descriptor).toBe(addedDescriptor);
      assertSuccessorIsCurrent();
      return addedDeferred.promise;
    });

    const successorHandle = manager.setActiveChunkDescriptorSelectionAndLoad({
      catalog: [refreshedSharedDescriptor, addedDescriptor],
      descriptors: [refreshedSharedDescriptor, addedDescriptor],
      loadChunk: successorLoader,
    });

    expect(successorHandle.request.generation).toBe(successorGeneration);
    expect(orphanSignal?.aborted).toBe(true);
    expect(sharedSignal?.aborted).toBe(false);
    expect(successorLoader).toHaveBeenCalledTimes(1);
    expect(observedEvents).toEqual([
      `${firstHandle.request.generation}:superseded`,
      `${successorGeneration}:loading`,
    ]);
    unsubscribe();
    await expect(firstHandle.completion).resolves.toMatchObject({ status: 'superseded' });

    const sharedPayload = { value: 'shared payload' };
    const addedPayload = { value: 'added payload' };
    sharedDeferred.resolve(sharedPayload);
    addedDeferred.resolve(addedPayload);
    await expect(successorHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(storage.getReadyPayload(sharedDescriptor.chunkKey)?.payload).toBe(sharedPayload);
    expect(storage.getReadyPayload(addedDescriptor.chunkKey)?.payload).toBe(addedPayload);

    orphanDeferred.resolve({ value: 'stale orphan payload' });
    await flushMicrotasks();
    expect(storage.getReadyPayload(orphanDescriptor.chunkKey)).toBeUndefined();
  });

  it('publishes a disjoint direct payload without replacing active work', async () => {
    const directDescriptor = createDescriptor('direct', 0, 'initial');
    const pendingDescriptor = createDescriptor('pending', 1, 'initial');
    const { manager, storage } = createHarness([directDescriptor, pendingDescriptor]);
    const pendingDeferred = createDeferred<StoredPayload>();
    let pendingSignal: AbortSignal | undefined;
    const activeHandle = manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [pendingDescriptor],
      loadChunk: async (_descriptor, context) => {
        pendingSignal = context.signal;
        return pendingDeferred.promise;
      },
    });
    const directPayload = { value: 'direct payload' };
    const directSourceData = { marker: 'direct source data' };

    const publishedPayload = manager.storeReadyPayloadFromDirectMutation({
      chunkKey: directDescriptor.chunkKey,
      readyPayload: { payload: directPayload, sourceData: directSourceData },
      advertisedSpanCount: directDescriptor.advertisedSpanCount,
    });

    expect(publishedPayload).toBe(directPayload);
    expect(storage.getReadyPayload(directDescriptor.chunkKey)).toEqual({
      payload: directPayload,
      sourceData: directSourceData,
    });
    expect(pendingSignal?.aborted).toBe(false);
    expect(manager.getActiveDescriptorLoadSnapshot()).toMatchObject({
      request: activeHandle.request,
      status: 'loading',
      chunkKeys: [pendingDescriptor.chunkKey],
    });
    const repeatedHandle = manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [pendingDescriptor],
      loadChunk: vi.fn(async () => ({ value: 'unexpected replacement' })),
    });
    expect(repeatedHandle).toBe(activeHandle);

    const pendingPayload = { value: 'pending payload' };
    pendingDeferred.resolve(pendingPayload);
    await expect(activeHandle.completion).resolves.toMatchObject({ status: 'ready' });
    expect(storage.getReadyPayload(pendingDescriptor.chunkKey)?.payload).toBe(pendingPayload);
    expect(storage.getReadyPayload(directDescriptor.chunkKey)?.payload).toBe(directPayload);
  });

  it('commits an overlapping direct payload before cancelling the old selection and its orphans', async () => {
    const directDescriptor = createDescriptor('direct-overlap', 0, 'initial');
    const siblingDescriptor = createDescriptor('orphaned-sibling', 1, 'initial');
    const { manager, storage } = createHarness([directDescriptor, siblingDescriptor]);
    const directDeferred = createDeferred<StoredPayload>();
    const siblingDeferred = createDeferred<StoredPayload>();
    const signals = new Map<string, AbortSignal>();
    const directPayload = { value: 'authoritative direct payload' };
    const directReadyPayload = {
      payload: directPayload,
      sourceData: { marker: 'authoritative source data' },
    } satisfies TraceChunkLoadingReadyPayload<StoredPayload>;
    const activeHandle = manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [directDescriptor, siblingDescriptor],
      loadChunk: async (descriptor, context) => {
        signals.set(descriptor.chunkKey, context.signal);
        context.signal.addEventListener(
          'abort',
          () => {
            expect(storage.getReadyPayload(directDescriptor.chunkKey)).toBe(directReadyPayload);
          },
          { once: true },
        );
        return descriptor.chunkKey === directDescriptor.chunkKey
          ? directDeferred.promise
          : siblingDeferred.promise;
      },
    });

    expect(
      manager.storeReadyPayloadFromDirectMutation({
        chunkKey: directDescriptor.chunkKey,
        readyPayload: directReadyPayload,
        advertisedSpanCount: directDescriptor.advertisedSpanCount,
      }),
    ).toBe(directPayload);

    await expect(activeHandle.completion).resolves.toMatchObject({
      status: 'cancelled',
      cancelledChunkKeys: [directDescriptor.chunkKey, siblingDescriptor.chunkKey],
    });
    expect(signals.get(directDescriptor.chunkKey)?.aborted).toBe(true);
    expect(signals.get(siblingDescriptor.chunkKey)?.aborted).toBe(true);
    expect(manager.getDiagnostics().pendingChunkCount).toBe(0);
    expect(storage.getReadyPayload(directDescriptor.chunkKey)).toBe(directReadyPayload);
    expect(storage.getReadyPayload(siblingDescriptor.chunkKey)).toBeUndefined();

    directDeferred.resolve({ value: 'stale direct source payload' });
    siblingDeferred.resolve({ value: 'stale sibling source payload' });
    await flushMicrotasks();
    expect(storage.getReadyPayload(directDescriptor.chunkKey)).toBe(directReadyPayload);
    expect(storage.getReadyPayload(siblingDescriptor.chunkKey)).toBeUndefined();
  });

  it('evicts only unowned chunks while foreground and concurrent background leases remain active', async () => {
    const foregroundDescriptor = createDescriptor('foreground', 0, 'initial');
    const backgroundReadyDescriptor = createDescriptor('background-ready', 1, 'initial');
    const backgroundPendingDescriptor = createDescriptor('background-pending', 2, 'initial');
    const unownedDescriptor = createDescriptor('unowned', 3, 'initial');
    const { manager, storage } = createHarness([
      foregroundDescriptor,
      backgroundReadyDescriptor,
      backgroundPendingDescriptor,
      unownedDescriptor,
    ]);
    for (const descriptor of [foregroundDescriptor, backgroundReadyDescriptor, unownedDescriptor]) {
      manager.storeReadyPayloadFromDirectMutation({
        chunkKey: descriptor.chunkKey,
        readyPayload: { payload: { value: descriptor.chunkKey }, sourceData: undefined },
        advertisedSpanCount: descriptor.advertisedSpanCount,
      });
    }
    const foreground = manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [foregroundDescriptor],
      loadChunk: async () => ({ value: 'unexpected foreground reload' }),
    });
    await foreground.completion;
    const backgroundDeferred = createDeferred<StoredPayload>();
    let backgroundSignal: AbortSignal | undefined;
    const background = manager.prefetchChunks({
      descriptors: [backgroundReadyDescriptor, backgroundPendingDescriptor],
      loadChunk: async (_descriptor, context) => {
        backgroundSignal = context.signal;
        return backgroundDeferred.promise;
      },
    });

    expect(
      manager.unloadUnownedChunks([
        foregroundDescriptor.chunkKey,
        backgroundReadyDescriptor.chunkKey,
        backgroundPendingDescriptor.chunkKey,
        unownedDescriptor.chunkKey,
      ]),
    ).toEqual({
      requestedChunkCount: 1,
      unloadedReadyChunkCount: 1,
      cancelledPendingChunkCount: 0,
      clearedFailedChunkCount: 0,
    });
    expect(storage.getReadyPayload(foregroundDescriptor.chunkKey)?.payload.value).toBe(
      'foreground',
    );
    expect(storage.getReadyPayload(backgroundReadyDescriptor.chunkKey)?.payload.value).toBe(
      'background-ready',
    );
    expect(storage.getReadyPayload(unownedDescriptor.chunkKey)).toBeUndefined();
    expect(backgroundSignal?.aborted).toBe(false);
    expect(manager.getActiveDescriptorLoadSnapshot()?.request).toBe(foreground.request);

    backgroundDeferred.resolve({ value: 'background-pending' });
    await background;

    expect(
      manager.unloadUnownedChunks([
        foregroundDescriptor.chunkKey,
        backgroundReadyDescriptor.chunkKey,
        backgroundPendingDescriptor.chunkKey,
      ]),
    ).toMatchObject({ requestedChunkCount: 2, unloadedReadyChunkCount: 2 });
    expect(storage.getReadyPayload(foregroundDescriptor.chunkKey)).toBeDefined();
    expect(manager.getActiveDescriptorLoadSnapshot()?.request).toBe(foreground.request);
  });

  it('disposes loading without observation while retaining ready keeper payloads', async () => {
    const readyDescriptor = createDescriptor('ready', 0, 'initial');
    const pendingDescriptor = createDescriptor('pending', 1, 'initial');
    const { manager, storage } = createHarness([readyDescriptor, pendingDescriptor]);
    const readyPayload = { value: 'retained ready payload' };
    const sourceData = { marker: 'source handoff released by disposal' };
    manager.storeReadyPayloadFromDirectMutation({
      chunkKey: readyDescriptor.chunkKey,
      readyPayload: { payload: readyPayload, sourceData },
      advertisedSpanCount: readyDescriptor.advertisedSpanCount,
    });
    const pendingDeferred = createDeferred<StoredPayload>();
    let pendingSignal: AbortSignal | undefined;
    const activeHandle = manager.setActiveChunkDescriptorSelectionAndLoad({
      descriptors: [pendingDescriptor],
      loadChunk: async (_descriptor, context) => {
        pendingSignal = context.signal;
        return pendingDeferred.promise;
      },
    });
    const listener = vi.fn();
    manager.subscribeActiveDescriptorLoad(listener);

    manager.dispose();

    expect(manager.isDisposed).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(pendingSignal?.aborted).toBe(true);
    await expect(activeHandle.completion).resolves.toMatchObject({
      status: 'cancelled',
      cancelledChunkKeys: [pendingDescriptor.chunkKey],
    });
    expect(manager.getActiveDescriptorLoadSnapshot()).toBeNull();
    expect(manager.getDiagnostics().pendingChunkCount).toBe(0);
    expect(storage.getDescriptorCatalog()).toEqual([readyDescriptor, pendingDescriptor]);
    expect(storage.getReadyPayload(readyDescriptor.chunkKey)).toEqual({
      payload: readyPayload,
      sourceData: undefined,
    });
    expect(storage.getReadyPayload(readyDescriptor.chunkKey)?.payload).toBe(readyPayload);
    expect(storage.getReadyPayload(pendingDescriptor.chunkKey)).toBeUndefined();
    expect(manager.getRetainedAdvertisedSpanCount()).toBe(readyDescriptor.advertisedSpanCount);
    expect(manager.getDiagnostics()).toEqual({
      descriptorCount: 2,
      readyChunkCount: 1,
      pendingChunkCount: 0,
      failedChunkCount: 0,
      activeDescriptorSelectionCount: 0,
    });

    manager.dispose();
    expect(listener).not.toHaveBeenCalled();

    pendingDeferred.resolve({ value: 'stale disposed payload' });
    await flushMicrotasks();
    expect(storage.getReadyPayload(pendingDescriptor.chunkKey)).toBeUndefined();
    expect(storage.getReadyPayload(readyDescriptor.chunkKey)?.payload).toBe(readyPayload);
  });
});

/** Build one deterministic registered descriptor. */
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

/** Build one manager and its directly observable fake canonical keeper. */
function createHarness(
  descriptors: TraceChunkDescriptorCatalog<TestDescriptor>,
  identityKey = 'test-loading-manager',
): {
  /** Loading lifecycle under test. */
  readonly manager: TraceChunkLoadingManager<StoredPayload, TestDescriptor>;
  /** Synchronous canonical keeper observed by the test. */
  readonly storage: FakeTraceChunkLoadingStorage;
} {
  const storage = new FakeTraceChunkLoadingStorage(descriptors);
  return {
    manager: new TraceChunkLoadingManager({
      identityKey,
      storage,
      selectionPolicy: createSelectionPolicy(),
    }),
    storage,
  };
}

/** Build a deterministic select-all policy for manager tests. */
function createSelectionPolicy(): TraceChunkSelectionPolicy<TestDescriptor> {
  return {
    select: ({ descriptors, window, spanBudget }) => {
      const matchingDescriptors = descriptors.filter(
        (descriptor) =>
          descriptor.endTimeMs >= window.startTimeMs && descriptor.startTimeMs <= window.endTimeMs,
      );
      const selectedSpanCount = matchingDescriptors.reduce(
        (sum, descriptor) => sum + descriptor.advertisedSpanCount,
        0,
      );
      return {
        matchingDescriptors,
        selectedDescriptors: matchingDescriptors,
        omittedDescriptors: [],
        summary: {
          spanBudget,
          matchedSpanCount: selectedSpanCount,
          selectedSpanCount,
          selectedChunkCount: matchingDescriptors.length,
          omittedChunkCount: 0,
          omittedSpanCount: 0,
          isSpanBudgetCapped: false,
        },
      };
    },
  };
}

/** Build a stable key lookup for one complete fake descriptor catalog. */
function buildDescriptorMap(
  descriptors: TraceChunkDescriptorCatalog<TestDescriptor>,
): ReadonlyMap<string, TestDescriptor> {
  return new Map(descriptors.map((descriptor) => [descriptor.chunkKey, descriptor]));
}

/** Return whether a fake source result is the payload shape accepted by the keeper. */
function isStoredPayload(value: TraceChunkStoreLoadResult<StoredPayload>): value is StoredPayload {
  return 'value' in value && typeof value.value === 'string';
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

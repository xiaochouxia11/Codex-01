import { describe, expect, it, vi } from 'vitest';

import { loadStaticTraceGraphRuntimeSource, TraceChunkStoreLoadCancelledError } from './index';

import type { StaticTraceGraphRuntimeSourceOptions, TraceStaticSourceAdapter } from './index';

describe('static trace source adapter', () => {
  it('passes source, cancellation, and progress through without retaining the source', async () => {
    const source = { privateHandle: 'app-owned-handle' };
    const abortController = new AbortController();
    const onProgress = vi.fn();
    let reportProgress: (progress: number) => void = () => undefined;
    const adapter: TraceStaticSourceAdapter<typeof source, number> = {
      async load(receivedSource, context) {
        expect(receivedSource).toBe(source);
        expect(context.signal).toBe(abortController.signal);
        reportProgress = context.reportProgress;
        context.reportProgress(1);
        return createEmptyRuntimeOptions('static-source');
      },
    };

    const runtimeSource = await loadStaticTraceGraphRuntimeSource({
      source,
      adapter,
      signal: abortController.signal,
      onProgress,
    });

    expect(onProgress).toHaveBeenCalledWith(1);
    expect(runtimeSource.traceDataset.name).toBe('static-source');
    expect(runtimeSource.traceStore.identityKey).toBe('static-source');
    expect(runtimeSource).not.toHaveProperty('source');
    reportProgress(2);
    expect(onProgress).toHaveBeenCalledTimes(1);
  });

  it('rejects an already-cancelled load without calling the adapter', async () => {
    const abortController = new AbortController();
    abortController.abort(new Error('sensitive cancellation reason'));
    const adapter: TraceStaticSourceAdapter<string> = {
      load: vi.fn(async () => createEmptyRuntimeOptions('unreachable')),
    };

    const completion = loadStaticTraceGraphRuntimeSource({
      source: 'source',
      adapter,
      signal: abortController.signal,
    });

    await expect(completion).rejects.toBeInstanceOf(TraceChunkStoreLoadCancelledError);
    await expect(completion).rejects.toMatchObject({
      message: 'Static trace source load cancelled.',
    });
    expect(adapter.load).not.toHaveBeenCalled();
  });

  it('rejects promptly and suppresses progress when cancellation wins an active load', async () => {
    const abortController = new AbortController();
    const onProgress = vi.fn();
    let finishLoad: (options: StaticTraceGraphRuntimeSourceOptions) => void = () => undefined;
    let reportProgress: (progress: string) => void = () => undefined;
    const adapter: TraceStaticSourceAdapter<string, string> = {
      load: vi.fn(
        async (_source, context) =>
          await new Promise<StaticTraceGraphRuntimeSourceOptions>((resolve) => {
            finishLoad = resolve;
            reportProgress = context.reportProgress;
          }),
      ),
    };
    const completion = loadStaticTraceGraphRuntimeSource({
      source: 'source',
      adapter,
      signal: abortController.signal,
      onProgress,
    });
    await Promise.resolve();

    abortController.abort();
    await expect(completion).rejects.toBeInstanceOf(TraceChunkStoreLoadCancelledError);
    reportProgress('late');
    finishLoad(createEmptyRuntimeOptions('late'));
    await Promise.resolve();

    expect(onProgress).not.toHaveBeenCalled();
  });

  it('preserves ordinary adapter failures', async () => {
    const expectedError = new Error('parse failed');
    const adapter: TraceStaticSourceAdapter<string> = {
      async load() {
        throw expectedError;
      },
    };

    await expect(
      loadStaticTraceGraphRuntimeSource({
        source: 'source',
        adapter,
        signal: new AbortController().signal,
      }),
    ).rejects.toBe(expectedError);
  });
});

/** Build a valid empty static runtime without introducing row-heavy fixtures. */
function createEmptyRuntimeOptions(identityKey: string): StaticTraceGraphRuntimeSourceOptions {
  return { identityKey, name: identityKey, chunks: [] };
}

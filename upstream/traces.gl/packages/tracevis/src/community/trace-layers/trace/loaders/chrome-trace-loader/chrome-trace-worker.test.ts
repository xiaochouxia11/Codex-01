import { describe, expect, it, vi } from 'vitest';

import {
  ChromeTraceWorkerLoadCancelledError,
  installChromeTraceWorkerHost,
  isChromeTraceWorkerLoadCancelledError,
  loadChromeTraceInWorker,
  prepareChromeTraceWorkerResult,
} from './chrome-trace-worker';

import type {
  ChromeTraceWorkerHostScope,
  ChromeTraceWorkerLike,
  ChromeTraceWorkerResult,
} from './chrome-trace-worker';

const TRACE_BYTES = new TextEncoder().encode(
  JSON.stringify({
    traceEvents: [
      { name: 'process_name', ph: 'M', pid: 1, tid: 1, args: { name: 'Browser' } },
      { name: 'thread_name', ph: 'M', pid: 1, tid: 1, args: { name: 'Main' } },
      { name: 'RunTask', ph: 'X', pid: 1, tid: 1, ts: 1_000, dur: 2_000 },
    ],
  }),
).buffer;

const CROSS_PROCESS_TRACE_BYTES = new TextEncoder().encode(
  JSON.stringify({
    traceEvents: [
      { name: 'process_name', ph: 'M', pid: 1, tid: 11, args: { name: 'Browser' } },
      { name: 'process_name', ph: 'M', pid: 2, tid: 22, args: { name: 'GPU' } },
      { name: 'Submit', ph: 'X', pid: 1, tid: 11, ts: 1_000, dur: 2_000 },
      { name: 'Execute', ph: 'X', pid: 2, tid: 22, ts: 4_000, dur: 2_000 },
      { name: 'GPU flow', ph: 's', pid: 1, tid: 11, ts: 2_000, id: 'flow-1' },
      { name: 'GPU flow', ph: 'f', pid: 2, tid: 22, ts: 5_000, id: 'flow-1' },
    ],
  }),
).buffer;

const ACTIVITY_TRACE_BYTES = new TextEncoder().encode(
  JSON.stringify({
    traceEvents: [
      { name: 'process_name', ph: 'M', pid: 1, tid: 1, args: { name: 'GPU 🙂' } },
      {
        name: 'ncclAllReduce',
        ph: 'X',
        cat: 'kernel',
        pid: 1,
        tid: 1,
        ts: 1_000,
        dur: 2_000,
        args: {
          'Collective name': 'all_reduce 🙂',
          nested: { βeta: '漢🙂' },
          undeclared: 'must not become an Arrow span column',
        },
      },
    ],
  }),
).buffer;

describe('Chrome trace worker preparation', () => {
  it('prepares graph inputs while publishing bounded phase progress', () => {
    const onProgress = vi.fn();

    const result = prepareChromeTraceWorkerResult(TRACE_BYTES.slice(0), { onProgress });

    expect(result.ranks).toHaveLength(1);
    expect(result.ranks[0]?.name).toBe('Browser');
    expect(result.ranks[0]?.spans.map(({ name }) => name)).toEqual(['RunTask']);
    expect(onProgress.mock.calls.map(([progress]) => progress.phase)).toEqual([
      'parsing',
      'normalizing',
      'building',
    ]);
    expect(onProgress.mock.calls.at(-1)?.[0]).toMatchObject({
      completedSteps: 2,
      totalSteps: 3,
      processedBytes: TRACE_BYTES.byteLength,
      totalBytes: TRACE_BYTES.byteLength,
      parsedEvents: 3,
    });
  });

  it('parses top-level arrays and publishes byte progress for multiple source batches', () => {
    const events = Array.from({ length: 20_000 }, (_, index) => ({
      name: `task-${index}`,
      ph: 'X',
      pid: 1,
      tid: 1,
      ts: index * 10,
      dur: 5,
    }));
    const source = new TextEncoder().encode(JSON.stringify(events)).buffer;
    const onProgress = vi.fn();

    const result = prepareChromeTraceWorkerResult(source, { onProgress });
    const parsingProgress = onProgress.mock.calls
      .map(([progress]) => progress)
      .filter(({ phase }) => phase === 'parsing');

    expect(source.byteLength).toBeGreaterThan(1024 * 1024);
    expect(result.ranks[0]?.spans).toHaveLength(events.length);
    expect(parsingProgress.length).toBeGreaterThan(1);
    expect(parsingProgress.at(-1)).toMatchObject({
      processedBytes: source.byteLength,
      totalBytes: source.byteLength,
      parsedEvents: events.length,
    });
  });

  it('rejects invalid payloads and configured byte limits', () => {
    expect(() => prepareChromeTraceWorkerResult(new TextEncoder().encode('{}').buffer)).toThrow(
      'not a supported Chrome Trace',
    );
    expect(() =>
      prepareChromeTraceWorkerResult(new TextEncoder().encode('{"traceEvents":[]').buffer),
    ).toThrow('not a supported Chrome Trace');
    expect(() =>
      prepareChromeTraceWorkerResult(
        new TextEncoder().encode('{"traceEvents":[]} trailing').buffer,
      ),
    ).toThrow('not a supported Chrome Trace');
    expect(() =>
      prepareChromeTraceWorkerResult(TRACE_BYTES.slice(0), { maxInputBytes: 1 }),
    ).toThrow('exceeds the 1 byte limit');
    expect(() =>
      prepareChromeTraceWorkerResult(new TextEncoder().encode('{"traceEvents":[null]}').buffer),
    ).toThrow('not valid Chrome Trace JSON');
    expect(() =>
      prepareChromeTraceWorkerResult(
        new TextEncoder().encode(
          '{"traceEvents":[{"name":"valid","ph":"X","pid":1,"tid":1} garbage]}',
        ).buffer,
      ),
    ).toThrow('not valid Chrome Trace JSON');
  });

  it('does not promote a nested displayTimeUnit into root timestamp scaling', () => {
    const source = new TextEncoder().encode(
      JSON.stringify({
        traceEvents: [
          {
            name: 'RunTask',
            ph: 'X',
            pid: 1,
            tid: 1,
            ts: 1_000,
            dur: 2_000,
            args: { displayTimeUnit: 'ms' },
          },
        ],
      }),
    ).buffer;

    const result = prepareChromeTraceWorkerResult(source);

    expect(result.ranks[0]?.spans[0]?.timings.trace).toMatchObject({
      startTimeMs: 0,
      endTimeMs: 2,
      durationMs: 2,
    });
  });

  it('reads a trailing root displayTimeUnit after multi-batch nested metadata', () => {
    const source = new TextEncoder().encode(
      JSON.stringify({
        traceEvents: [
          {
            name: 'RunTask',
            ph: 'X',
            pid: 1,
            tid: 1,
            ts: 1,
            dur: 2,
          },
        ],
        metadata: { payload: 'x'.repeat(2 * 1024 * 1024) },
        displayTimeUnit: 'ms',
      }),
    ).buffer;

    const result = prepareChromeTraceWorkerResult(source);

    expect(result.ranks[0]?.spans[0]?.timings.trace).toMatchObject({
      startTimeMs: 0,
      endTimeMs: 2,
      durationMs: 2,
    });
  });

  it('does not scan a multi-batch partial event as root metadata', () => {
    const source = new TextEncoder().encode(
      JSON.stringify({
        traceEvents: [
          {
            name: 'RunTask',
            ph: 'X',
            pid: 1,
            tid: 1,
            ts: 1_000,
            dur: 2_000,
            args: {
              displayTimeUnit: 'ms',
              payload: 'x'.repeat(2 * 1024 * 1024),
            },
          },
        ],
      }),
    ).buffer;

    const result = prepareChromeTraceWorkerResult(source);

    expect(result.ranks[0]?.spans[0]?.timings.trace).toMatchObject({
      startTimeMs: 0,
      endTimeMs: 2,
      durationMs: 2,
    });
  });
});

describe('loadChromeTraceInWorker', () => {
  it('forwards progress, transfers optional input ownership, and terminates after success', async () => {
    const worker = new FakeWorker();
    const onProgress = vi.fn();
    const result: ChromeTraceWorkerResult = { ranks: [], crossProcessDependencies: [] };
    const input = TRACE_BYTES.slice(0);
    const promise = loadChromeTraceInWorker(input, {
      createWorker: () => worker,
      onProgress,
      transferInput: true,
    });

    expect(worker.messages[0]?.transfer).toEqual([input]);
    worker.emitMessage({
      type: 'tracevis.chrome-trace.progress',
      progress: {
        phase: 'parsing',
        message: 'Parsing trace JSON…',
        completedSteps: 0,
        totalSteps: 3,
        processedBytes: 64,
        totalBytes: TRACE_BYTES.byteLength,
        parsedEvents: 1,
      },
    });
    worker.emitMessage({ type: 'tracevis.chrome-trace.result', result });

    await expect(promise).resolves.toEqual({
      chunks: [],
      crossProcessDependencies: result.crossProcessDependencies,
    });
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('forwards declared activity attributes without changing legacy worker compatibility', async () => {
    const worker = new FakeWorker();
    const paths = [['category'], ['Collective name'], ['nested', 'βeta']] as const;
    const promise = loadChromeTraceInWorker(ACTIVITY_TRACE_BYTES.slice(0), {
      createWorker: () => worker,
      declaredSpanAttributePaths: paths,
    });

    expect(worker.messages[0]?.message).toMatchObject({
      type: 'tracevis.chrome-trace.load',
      declaredSpanAttributePaths: paths,
    });
    expect(Object.keys(worker.messages[0]?.message as object)).toHaveLength(4);

    worker.emitMessage({
      type: 'tracevis.chrome-trace.result',
      result: prepareChromeTraceWorkerResult(ACTIVITY_TRACE_BYTES.slice(0)),
    });
    const result = await promise;
    const table = result.chunks[0]!.spanTable as unknown as {
      getChild(name: string): { get(index: number): any } | null;
    };

    expect(table.getChild('category')?.get(0)).toBe('kernel');
    expect(table.getChild('Collective name')?.get(0)).toBe('all_reduce 🙂');
    expect(table.getChild('nested')?.get(0)?.['βeta']).toBe('漢🙂');
    expect(table.getChild('undeclared')).toBeNull();
  });

  it('forwards the opt-in lean sidecar flag while preserving declared attributes', async () => {
    const worker = new FakeWorker();
    const paths = [['category'], ['Collective name']] as const;
    const promise = loadChromeTraceInWorker(ACTIVITY_TRACE_BYTES.slice(0), {
      createWorker: () => worker,
      declaredSpanAttributePaths: paths,
      retainSpanUserDataJson: false,
    });

    expect(worker.messages[0]?.message).toMatchObject({
      type: 'tracevis.chrome-trace.load',
      declaredSpanAttributePaths: paths,
      retainSpanUserDataJson: false,
    });
    expect(Object.keys(worker.messages[0]?.message as object)).toHaveLength(5);

    worker.emitMessage({
      type: 'tracevis.chrome-trace.result',
      result: prepareChromeTraceWorkerResult(ACTIVITY_TRACE_BYTES.slice(0)),
    });
    const result = await promise;
    const spanTable = result.chunks[0]!.spanTable as unknown as {
      getChild(name: string): { get(index: number): unknown } | null;
    };

    expect(spanTable.getChild('category')?.get(0)).toBe('kernel');
    expect(spanTable.getChild('Collective name')?.get(0)).toBe('all_reduce 🙂');
    expect(result.chunks[0]?.spanSidecarTable?.getChild('userDataJson')?.get(0)).toBeNull();
  });

  it.each([
    null,
    'category',
    [[]],
    [[1]],
    [['']],
    [['__proto__']],
    [['constructor']],
    [['prototype']],
    [['x'.repeat(257)]],
    [Array.from({ length: 9 }, () => 'nested')],
    Array.from({ length: 65 }, () => ['category']),
  ])('rejects invalid declared attribute paths before worker creation: %o', async (paths) => {
    const createWorker = vi.fn(() => new FakeWorker());

    await expect(
      loadChromeTraceInWorker(ACTIVITY_TRACE_BYTES.slice(0), {
        createWorker,
        declaredSpanAttributePaths: paths as unknown as readonly (readonly string[])[],
      }),
    ).rejects.toThrow('declared span attribute paths are invalid');
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('rejects invalid sidecar retention before worker creation', async () => {
    const createWorker = vi.fn(() => new FakeWorker());

    await expect(
      loadChromeTraceInWorker(ACTIVITY_TRACE_BYTES.slice(0), {
        createWorker,
        retainSpanUserDataJson: 'false' as unknown as boolean,
      }),
    ).rejects.toThrow('sidecar retention is invalid');
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('preserves inferred parent edges through worker Arrow transport', async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        traceEvents: [
          { name: 'forward', ph: 'X', cat: 'user_annotation', pid: 1, tid: 1, ts: 0, dur: 100 },
          { name: 'matmul', ph: 'X', cat: 'cpu_op', pid: 1, tid: 1, ts: 10, dur: 20 },
        ],
      }),
    ).buffer;
    const scope = new FakeWorkerScope();
    installChromeTraceWorkerHost(scope);
    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: bytes.slice(0),
      maxInputBytes: bytes.byteLength,
    });
    const response = structuredClone(scope.messages.at(-1)!, {
      transfer: scope.transferLists.at(-1)!,
    });
    const worker = new FakeWorker();
    const promise = loadChromeTraceInWorker(bytes, { createWorker: () => worker });
    worker.emitMessage(response);
    const result = await promise;
    const table = result.chunks[0]!.resolvedSameProcessDependencyTable;
    expect(table.numRows).toBe(1);
    expect(Array.from(table.getChild('keywords')!.get(0)!)).toEqual(['PARENT', 'INFERRED']);
    expect(table.getChild('waitTimeMs')?.get(0)).toBe(0);
    expect(table.getChild('startSpanRef')?.get(0)).not.toBe(table.getChild('endSpanRef')?.get(0));
    expect(JSON.parse(String(table.getChild('userDataJson')?.get(0)))).toMatchObject({
      inferred: true,
    });
  });

  it('hydrates transferred Arrow chunks without rebuilding spans or dependencies on the page', async () => {
    const scope = new FakeWorkerScope();
    installChromeTraceWorkerHost(scope);
    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: TRACE_BYTES.slice(0),
      maxInputBytes: TRACE_BYTES.byteLength,
    });
    const response = scope.messages.at(-1)!;
    const transferables = scope.transferLists.at(-1)!;

    expect(response.type).toBe('tracevis.chrome-trace.result');
    expect(response.result.chunks).toHaveLength(1);
    expect(response.result).not.toHaveProperty('ranks');
    expect(response.result).not.toHaveProperty('crossProcessDependencies');
    expect(response.result.crossProcessDependencyTable).toMatchObject({
      shape: 'arrow-table',
      transport: 'arrow-js',
    });
    expect(transferables.length).toBeGreaterThan(0);
    expect(new Set(transferables).size).toBe(transferables.length);

    const transported = structuredClone(response, { transfer: transferables });
    expect(transferables.every((buffer) => (buffer as ArrayBuffer).byteLength === 0)).toBe(true);
    const worker = new FakeWorker();
    const promise = loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
      createWorker: () => worker,
    });
    worker.emitMessage(transported);
    const result = await promise;

    expect(result.chunks[0]?.processes[0]?.name).toBe('Browser');
    expect(result.chunks[0]?.spanTable.getChild('name')?.get(0)).toBe('RunTask');
    expect(result.chunks[0]?.diagnostics.rowCount).toBe(1);
    expect(result.chunks[0]?.refState).toBe('parser-local');
    expect(result.crossProcessDependencyTable?.numRows).toBe(0);
    expect(result.crossProcessDependencies).toEqual([]);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('transfers cross-process Arrow dependencies and materializes compatibility objects only on demand', async () => {
    const legacyResult = prepareChromeTraceWorkerResult(CROSS_PROCESS_TRACE_BYTES.slice(0));
    const scope = new FakeWorkerScope();
    installChromeTraceWorkerHost(scope);
    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: CROSS_PROCESS_TRACE_BYTES.slice(0),
      maxInputBytes: CROSS_PROCESS_TRACE_BYTES.byteLength,
    });
    const response = scope.messages.at(-1)!;
    const transferables = scope.transferLists.at(-1)!;

    expect(legacyResult.crossProcessDependencies).toHaveLength(1);
    expect(response.result).not.toHaveProperty('crossProcessDependencies');
    expect(response.result.crossProcessDependencyTable.schema.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'dependencyId' }),
        expect.objectContaining({ name: 'startSpanId' }),
        expect.objectContaining({ name: 'endSpanId' }),
      ]),
    );

    const transported = structuredClone(response, { transfer: transferables });
    expect(transferables.every((buffer) => (buffer as ArrayBuffer).byteLength === 0)).toBe(true);
    const worker = new FakeWorker();
    const promise = loadChromeTraceInWorker(CROSS_PROCESS_TRACE_BYTES.slice(0), {
      createWorker: () => worker,
    });
    worker.emitMessage(transported);
    const result = await promise;
    const dependencyTable = result.crossProcessDependencyTable;

    expect(dependencyTable?.numRows).toBe(1);
    expect(Object.getOwnPropertyDescriptor(result, 'crossProcessDependencies')?.get).toEqual(
      expect.any(Function),
    );
    const readColumn = vi.spyOn(dependencyTable!, 'getChild');
    expect(readColumn).not.toHaveBeenCalled();
    expect(result.crossProcessDependencies).toEqual(legacyResult.crossProcessDependencies);
    expect(readColumn).toHaveBeenCalled();
  });

  it('continues accepting transferable chunks from older object-dependency worker hosts', async () => {
    const legacyResult = prepareChromeTraceWorkerResult(CROSS_PROCESS_TRACE_BYTES.slice(0));
    const scope = new FakeWorkerScope();
    installChromeTraceWorkerHost(scope);
    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: CROSS_PROCESS_TRACE_BYTES.slice(0),
      maxInputBytes: CROSS_PROCESS_TRACE_BYTES.byteLength,
    });
    const modernResponse = scope.messages.at(-1)!;
    const worker = new FakeWorker();
    const promise = loadChromeTraceInWorker(CROSS_PROCESS_TRACE_BYTES.slice(0), {
      createWorker: () => worker,
    });

    worker.emitMessage({
      type: 'tracevis.chrome-trace.result',
      result: {
        chunks: structuredClone(modernResponse.result.chunks),
        crossProcessDependencies: legacyResult.crossProcessDependencies,
      },
    });
    const result = await promise;

    expect(result.chunks).toHaveLength(2);
    expect(result.crossProcessDependencyTable).toBeUndefined();
    expect(result.crossProcessDependencies).toBe(legacyResult.crossProcessDependencies);
  });

  it('cancels before worker creation and while a worker is active', async () => {
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    const createWorker = vi.fn(() => new FakeWorker());
    await expect(
      loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
        createWorker,
        signal: alreadyAborted.signal,
      }),
    ).rejects.toBeInstanceOf(ChromeTraceWorkerLoadCancelledError);
    expect(createWorker).not.toHaveBeenCalled();

    const worker = new FakeWorker();
    const activeAbort = new AbortController();
    const promise = loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
      createWorker: () => worker,
      signal: activeAbort.signal,
    });
    activeAbort.abort();
    await expect(promise).rejects.toSatisfy(isChromeTraceWorkerLoadCancelledError);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('cancels when worker creation aborts the request before listeners are installed', async () => {
    const abortController = new AbortController();
    const worker = new FakeWorker();
    const promise = loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
      createWorker: () => {
        abortController.abort();
        return worker;
      },
      signal: abortController.signal,
    });

    await expect(promise).rejects.toSatisfy(isChromeTraceWorkerLoadCancelledError);
    expect(worker.messages).toEqual([]);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('rejects oversized input before worker creation', async () => {
    const createWorker = vi.fn(() => new FakeWorker());
    await expect(
      loadChromeTraceInWorker(TRACE_BYTES.slice(0), { createWorker, maxInputBytes: 1 }),
    ).rejects.toThrow('exceeds the 1 byte limit');
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('rejects malformed responses, worker errors, and progress callback failures safely', async () => {
    const malformedWorker = new FakeWorker();
    const malformedPromise = loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
      createWorker: () => malformedWorker,
    });
    malformedWorker.emitMessage({ type: 'unexpected' });
    await expect(malformedPromise).rejects.toThrow('invalid response');

    const failedWorker = new FakeWorker();
    const failedPromise = loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
      createWorker: () => failedWorker,
    });
    failedWorker.emitError('worker exploded');
    await expect(failedPromise).rejects.toThrow('worker exploded');

    const callbackWorker = new FakeWorker();
    const callbackPromise = loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
      createWorker: () => callbackWorker,
      onProgress: () => {
        throw new Error('callback exploded');
      },
    });
    callbackWorker.emitMessage({
      type: 'tracevis.chrome-trace.progress',
      progress: {
        phase: 'building',
        message: 'Building processes and tracks…',
        completedSteps: 2,
        totalSteps: 3,
        processedBytes: TRACE_BYTES.byteLength,
        totalBytes: TRACE_BYTES.byteLength,
        parsedEvents: 3,
      },
    });
    await expect(callbackPromise).rejects.toThrow('callback exploded');
  });

  it('rejects malformed transferable chunk envelopes and safely redacts hydration failures', async () => {
    const invalidChunkWorker = new FakeWorker();
    const invalidChunkPromise = loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
      createWorker: () => invalidChunkWorker,
    });
    invalidChunkWorker.emitMessage({
      type: 'tracevis.chrome-trace.result',
      result: {
        chunks: [{ type: 'dehydrated-trace-chunk-data', chunkKey: 'missing-tables' }],
        crossProcessDependencies: [],
      },
    });
    await expect(invalidChunkPromise).rejects.toThrow('invalid response');

    const brokenTableWorker = new FakeWorker();
    const brokenTablePromise = loadChromeTraceInWorker(TRACE_BYTES.slice(0), {
      createWorker: () => brokenTableWorker,
    });
    brokenTableWorker.emitMessage({
      type: 'tracevis.chrome-trace.result',
      result: {
        chunks: [
          {
            type: 'dehydrated-trace-chunk-data',
            chunkKey: 'broken-arrow',
            processes: [],
            spanTable: {},
            resolvedSameProcessDependencyTable: {},
            diagnostics: {},
          },
        ],
        crossProcessDependencies: [],
      },
    });
    await expect(brokenTablePromise).rejects.toBeInstanceOf(Error);
    expect(brokenTableWorker.terminate).toHaveBeenCalledTimes(1);
  });
});

describe('installChromeTraceWorkerHost', () => {
  it('publishes progress and a graph result, then cleans up idempotently', () => {
    const scope = new FakeWorkerScope();
    const cleanup = installChromeTraceWorkerHost(scope);

    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: TRACE_BYTES.slice(0),
      maxInputBytes: TRACE_BYTES.byteLength,
    });

    expect(scope.messages.map((message) => message.type)).toEqual([
      'tracevis.chrome-trace.progress',
      'tracevis.chrome-trace.progress',
      'tracevis.chrome-trace.progress',
      'tracevis.chrome-trace.result',
    ]);
    expect(scope.messages.at(-1)?.result.chunks[0]?.type).toBe('dehydrated-trace-chunk-data');
    expect(scope.transferLists.slice(0, -1)).toEqual([undefined, undefined, undefined]);
    expect(scope.transferLists.at(-1)?.length).toBeGreaterThan(0);
    const responseCount = scope.messages.length;
    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: TRACE_BYTES.slice(0),
      maxInputBytes: TRACE_BYTES.byteLength,
    });
    expect(scope.messages).toHaveLength(responseCount);
    cleanup();
    cleanup();
    expect(scope.removeEventListener).toHaveBeenCalledTimes(1);
  });

  it('projects declared Unicode activity attributes into transferable worker-owned Arrow chunks', async () => {
    const paths = [['category'], ['Collective name'], ['nested', 'βeta']] as const;
    const scope = new FakeWorkerScope();
    installChromeTraceWorkerHost(scope);
    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: ACTIVITY_TRACE_BYTES.slice(0),
      maxInputBytes: ACTIVITY_TRACE_BYTES.byteLength,
      declaredSpanAttributePaths: paths,
    });
    const response = scope.messages.at(-1)!;
    const transferables = scope.transferLists.at(-1)!;

    expect(response.type).toBe('tracevis.chrome-trace.result');
    expect(response.result).not.toHaveProperty('ranks');
    expect(response.result).not.toHaveProperty('crossProcessDependencies');
    expect(response.result.crossProcessDependencyTable).toMatchObject({
      shape: 'arrow-table',
      transport: 'arrow-js',
    });
    expect(response.result.chunks[0].spanTable.schema.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'category' }),
        expect.objectContaining({ name: 'Collective name' }),
        expect.objectContaining({ name: 'nested' }),
      ]),
    );
    expect(transferables.length).toBeGreaterThan(0);
    expect(new Set(transferables).size).toBe(transferables.length);

    const transported = structuredClone(response, { transfer: transferables });
    expect(transferables.every((buffer) => (buffer as ArrayBuffer).byteLength === 0)).toBe(true);
    const worker = new FakeWorker();
    const promise = loadChromeTraceInWorker(ACTIVITY_TRACE_BYTES.slice(0), {
      createWorker: () => worker,
      declaredSpanAttributePaths: paths,
    });
    worker.emitMessage(transported);
    const result = await promise;
    const table = result.chunks[0]!.spanTable as unknown as {
      getChild(name: string): { get(index: number): any } | null;
    };

    expect(table.getChild('category')?.get(0)).toBe('kernel');
    expect(table.getChild('Collective name')?.get(0)).toBe('all_reduce 🙂');
    expect(table.getChild('nested')?.get(0)?.['βeta']).toBe('漢🙂');
    expect(table.getChild('undeclared')).toBeNull();
    expect(result.crossProcessDependencyTable?.numRows).toBe(0);
  });

  it('keeps declared activity columns while omitting opted-out sidecar user data', async () => {
    const paths = [['category'], ['Collective name']] as const;
    const scope = new FakeWorkerScope();
    installChromeTraceWorkerHost(scope);
    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: ACTIVITY_TRACE_BYTES.slice(0),
      maxInputBytes: ACTIVITY_TRACE_BYTES.byteLength,
      declaredSpanAttributePaths: paths,
      retainSpanUserDataJson: false,
    });
    const response = scope.messages.at(-1)!;
    const transferables = scope.transferLists.at(-1)!;
    const transported = structuredClone(response, { transfer: transferables });
    const worker = new FakeWorker();
    const promise = loadChromeTraceInWorker(ACTIVITY_TRACE_BYTES.slice(0), {
      createWorker: () => worker,
      declaredSpanAttributePaths: paths,
      retainSpanUserDataJson: false,
    });
    worker.emitMessage(transported);
    const result = await promise;
    const spanTable = result.chunks[0]!.spanTable as unknown as {
      getChild(name: string): { get(index: number): unknown } | null;
    };

    expect(spanTable.getChild('category')?.get(0)).toBe('kernel');
    expect(spanTable.getChild('Collective name')?.get(0)).toBe('all_reduce 🙂');
    expect(result.chunks[0]?.spanSidecarTable?.getChild('userDataJson')?.get(0)).toBeNull();
  });

  it('rejects malformed declared attribute requests while accepting the strict legacy envelope', () => {
    const scope = new FakeWorkerScope();
    installChromeTraceWorkerHost(scope);

    for (const declaredSpanAttributePaths of [
      null,
      [[]],
      [[1]],
      [['__proto__']],
      [Array.from({ length: 9 }, () => 'nested')],
      Array.from({ length: 65 }, () => ['category']),
    ]) {
      scope.emitMessage({
        type: 'tracevis.chrome-trace.load',
        source: ACTIVITY_TRACE_BYTES.slice(0),
        maxInputBytes: ACTIVITY_TRACE_BYTES.byteLength,
        declaredSpanAttributePaths,
      });
    }
    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: ACTIVITY_TRACE_BYTES.slice(0),
      maxInputBytes: ACTIVITY_TRACE_BYTES.byteLength,
      declaredSpanAttributePaths: [['category']],
      unknown: true,
    });
    expect(scope.messages).toEqual([]);

    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: ACTIVITY_TRACE_BYTES.slice(0),
      maxInputBytes: ACTIVITY_TRACE_BYTES.byteLength,
    });
    expect(scope.messages.at(-1)?.type).toBe('tracevis.chrome-trace.result');
  });

  it('redacts worker failures to a bounded message-only response', () => {
    const scope = new FakeWorkerScope();
    installChromeTraceWorkerHost(scope);

    scope.emitMessage({
      type: 'tracevis.chrome-trace.load',
      source: new TextEncoder().encode('{broken').buffer,
      maxInputBytes: 1024,
    });

    expect(scope.messages.at(-1)).toEqual({
      type: 'tracevis.chrome-trace.error',
      error: expect.objectContaining({ message: expect.any(String) }),
    });
    const error = scope.messages.at(-1)?.error as { message: string };
    expect(Object.keys(error)).toEqual(['message']);
    expect(error.message.length).toBeLessThanOrEqual(512);
  });
});

/** In-memory browser worker double used by the loader-client tests. */
class FakeWorker implements ChromeTraceWorkerLike {
  readonly messages: Array<{ message: unknown; transfer?: Transferable[] }> = [];
  readonly terminate = vi.fn();
  private readonly listeners = new Map<'message' | 'error', Set<EventListener>>();

  /** Records one client request. */
  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.messages.push({ message, transfer });
  }

  /** Adds one worker listener. */
  addEventListener(type: 'message' | 'error', listener: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  /** Removes one worker listener. */
  removeEventListener(type: 'message' | 'error', listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  /** Publishes one protocol message to the client. */
  emitMessage(data: unknown): void {
    const event = new MessageEvent('message', { data });
    for (const listener of this.listeners.get('message') ?? []) {
      listener(event);
    }
  }

  /** Publishes one browser worker runtime error. */
  emitError(message: string): void {
    const event = new ErrorEvent('error', { message });
    for (const listener of this.listeners.get('error') ?? []) {
      listener(event);
    }
  }
}

/** In-memory worker global double used by host-protocol tests. */
class FakeWorkerScope implements ChromeTraceWorkerHostScope {
  readonly messages: Array<Record<string, any>> = [];
  readonly transferLists: Array<Transferable[] | undefined> = [];
  readonly removeEventListener = vi.fn((_: 'message', listener: EventListener) => {
    this.listeners.delete(listener);
  });
  private readonly listeners = new Set<EventListener>();

  /** Records one host response. */
  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.messages.push(message as Record<string, any>);
    this.transferLists.push(transfer);
  }

  /** Adds one host request listener. */
  addEventListener(_: 'message', listener: EventListener): void {
    this.listeners.add(listener);
  }

  /** Publishes one client request to the host. */
  emitMessage(data: unknown): void {
    const event = new MessageEvent('message', { data });
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

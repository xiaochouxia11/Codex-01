import { describe, expect, it, vi } from 'vitest';

import { loadTrace, TraceChunkStoreLoadCancelledError, TraceGraph } from './index';

import type { ChromeTraceFileSchema } from './loaders/chrome-trace-loader';

describe('loadTrace', () => {
  it('loads parsed Chrome trace JSON into a ready graph without exposing runtime plumbing', async () => {
    const graph = await loadTrace(createTraceFixture());

    expect(graph).toBeInstanceOf(TraceGraph);
    expect(graph.name).toBe('Trace');
    expect(graph.stats).toMatchObject({ processCount: 1, threadCount: 1, spanCount: 1 });
  });

  it('loads browser-selected files and uses their filenames by default', async () => {
    const file = new File([JSON.stringify(createTraceFixture())], 'request.trace.json', {
      type: 'application/json',
    });

    const graph = await loadTrace(file);

    expect(graph.name).toBe('request.trace.json');
    expect(graph.stats.spanCount).toBe(1);
    expect(graph).not.toHaveProperty('source');
    expect(graph).not.toHaveProperty('file');
  });

  it('loads JSON strings, complete buffers, sliced views, blobs, and bare event arrays', async () => {
    const fixture = createTraceFixture();
    const encodedTrace = new TextEncoder().encode(JSON.stringify(fixture));
    const paddedBytes = new Uint8Array(encodedTrace.length + 4);
    paddedBytes.set(encodedTrace, 2);

    const sources = [
      JSON.stringify(fixture),
      encodedTrace.buffer,
      paddedBytes.subarray(2, encodedTrace.length + 2),
      new Blob([JSON.stringify(fixture)]),
      fixture.traceEvents,
    ];

    for (const source of sources) {
      const graph = await loadTrace(source, { name: 'Selected trace' });
      expect(graph.name).toBe('Selected trace');
      expect(graph.stats.spanCount).toBe(1);
    }
  });

  it('rejects a cancelled source without reading it or exposing its abort reason', async () => {
    const controller = new AbortController();
    controller.abort(new Error('private cancellation details'));
    const source = new Blob([JSON.stringify(createTraceFixture())]);
    const read = vi.spyOn(source, 'text');

    await expect(loadTrace(source, { signal: controller.signal })).rejects.toMatchObject({
      name: 'TraceChunkStoreLoadCancelledError',
      message: 'Static trace source load cancelled.',
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('cancels promptly while an asynchronous file read is still pending', async () => {
    const controller = new AbortController();
    const source = new Blob();
    let finishRead: (value: string) => void = () => undefined;
    vi.spyOn(source, 'text').mockImplementation(
      async () =>
        await new Promise<string>((resolve) => {
          finishRead = resolve;
        }),
    );

    const loading = loadTrace(source, { signal: controller.signal });
    await Promise.resolve();
    controller.abort();

    await expect(loading).rejects.toBeInstanceOf(TraceChunkStoreLoadCancelledError);
    finishRead(JSON.stringify(createTraceFixture()));
  });

  it('rejects malformed JSON and objects that are not Chrome traces', async () => {
    await expect(loadTrace('{invalid')).rejects.toBeInstanceOf(SyntaxError);
    await expect(loadTrace('{}')).rejects.toThrow(
      'The source does not contain a valid Chrome trace.',
    );
  });
});

/** Create one small valid Chrome trace without retaining raw production trace data. */
function createTraceFixture(): ChromeTraceFileSchema {
  return {
    traceEvents: [
      {
        name: 'request',
        ph: 'X',
        pid: 1,
        tid: 7,
        ts: 1_000,
        dur: 2_000,
      },
    ],
  };
}

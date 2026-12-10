import { describe, expect, it } from 'vitest';

import { parseChromeTrace } from './loaders/chrome-trace-loader/parse-chrome-trace';
import { materializeStaticTraceGraphRuntime } from './static-trace-graph-runtime';
import { buildTraceRanksFromChromeTrace } from './trace-chrome/build-trace-graph-from-chrome-trace';

describe('materializeStaticTraceGraphRuntime', () => {
  it('materializes parsed Chrome JSON into one shared graph, dataset, and chunk-store owner', () => {
    const runtime = materializeStaticTraceGraphRuntime({
      identityKey: 'static:chrome-json',
      name: 'Uploaded Chrome trace',
      input: { kind: 'chrome-trace-json', traceJson: createChromeTraceFixture() },
      declaredSpanAttributePaths: [['service', 'name']],
    });

    expect(runtime.runtimeSource.traceStore).toBe(runtime.traceChunkStore);
    expect(runtime.traceGraph.traceDataset).toBe(runtime.runtimeSource.traceDataset);
    expect(runtime.traceGraph.name).toBe('Uploaded Chrome trace');
    expect(runtime.traceGraph.stats.processCount).toBe(2);
    expect(runtime.traceGraph.stats.spanCount).toBe(2);
    expect(runtime.traceGraph.stats.crossProcessDependencyCount).toBe(1);
    expect(runtime.traceGraph.hasSpanAttribute(['service', 'name'])).toBe(true);
    const firstSpanRef = runtime.traceGraph.traceDataset.spanRefSourcesByProcessIndex[0]!.at(0)!;
    expect(runtime.traceGraph.getSpanAttribute(firstSpanRef, ['service', 'name'])).toBe('gpu');
  });

  it('decodes an ArrayBuffer Chrome trace without a separate JSON or graph ownership layer', () => {
    const traceBytes = new TextEncoder().encode(JSON.stringify(createChromeTraceFixture()));
    const traceBuffer = new ArrayBuffer(traceBytes.byteLength);
    new Uint8Array(traceBuffer).set(traceBytes);
    const runtime = materializeStaticTraceGraphRuntime({
      identityKey: 'static:chrome-array-buffer',
      input: { kind: 'chrome-trace-bytes', bytes: traceBuffer },
    });

    expect(runtime.traceGraph.name).toBe('static:chrome-array-buffer');
    expect(runtime.traceGraph.stats.spanCount).toBe(2);
    expect(runtime.runtimeSource.traceStore).toBe(runtime.traceChunkStore);
  });

  it('decodes only the byte range exposed by a typed-array subview', () => {
    const traceBytes = new TextEncoder().encode(JSON.stringify(createChromeTraceFixture()));
    const framedBytes = new Uint8Array(traceBytes.byteLength + 4);
    framedBytes.set([255, 254], 0);
    framedBytes.set(traceBytes, 2);
    framedBytes.set([253, 252], traceBytes.byteLength + 2);

    const runtime = materializeStaticTraceGraphRuntime({
      identityKey: 'static:chrome-byte-view',
      input: {
        kind: 'chrome-trace-bytes',
        bytes: framedBytes.subarray(2, traceBytes.byteLength + 2),
      },
    });

    expect(runtime.traceGraph.stats.spanCount).toBe(2);
    expect(runtime.traceGraph.stats.crossProcessDependencyCount).toBe(1);
  });

  it('accepts top-level Chrome event arrays from parsed JSON and bytes', () => {
    const traceEvents = createChromeTraceFixture().traceEvents;
    const parsedRuntime = materializeStaticTraceGraphRuntime({
      identityKey: 'static:chrome-event-array-json',
      input: { kind: 'chrome-trace-json', traceJson: traceEvents },
    });
    const byteRuntime = materializeStaticTraceGraphRuntime({
      identityKey: 'static:chrome-event-array-bytes',
      input: {
        kind: 'chrome-trace-bytes',
        bytes: new TextEncoder().encode(JSON.stringify(traceEvents)),
      },
    });

    expect(parsedRuntime.traceGraph.stats.spanCount).toBe(2);
    expect(byteRuntime.traceGraph.stats.spanCount).toBe(2);
    expect(parsedRuntime.traceGraph.stats.crossProcessDependencyCount).toBe(1);
    expect(byteRuntime.traceGraph.stats.crossProcessDependencyCount).toBe(1);
  });

  it('preserves normalized process dependencies, manual layout, and declared span attributes', () => {
    const normalizedTrace = buildTraceRanksFromChromeTrace(
      parseChromeTrace(createChromeTraceFixture()),
    );
    const runtime = materializeStaticTraceGraphRuntime({
      identityKey: 'static:normalized-processes',
      input: {
        kind: 'trace-processes',
        processes: normalizedTrace.ranks,
        crossProcessDependencies: normalizedTrace.crossProcessDependencies,
        spanLayout: 'manual',
      },
      declaredSpanAttributePaths: [['service', 'name']],
    });

    expect(runtime.traceGraph.spanLayout).toBe('manual');
    expect(runtime.traceGraph.stats.processCount).toBe(2);
    expect(runtime.traceGraph.stats.spanCount).toBe(2);
    expect(runtime.traceGraph.stats.crossProcessDependencyCount).toBe(1);
    expect(runtime.traceGraph.hasSpanAttribute(['service', 'name'])).toBe(true);
  });

  it('uses automatic layout and no dependencies for processes without optional metadata', () => {
    const normalizedTrace = buildTraceRanksFromChromeTrace(
      parseChromeTrace(createChromeTraceFixture()),
    );
    const runtime = materializeStaticTraceGraphRuntime({
      identityKey: 'static:normalized-defaults',
      input: { kind: 'trace-processes', processes: normalizedTrace.ranks },
    });

    expect(runtime.traceGraph.spanLayout).toBe('auto');
    expect(runtime.traceGraph.stats.crossProcessDependencyCount).toBe(0);
  });

  it('rejects malformed Chrome JSON bytes at the ingestion boundary', () => {
    expect(() =>
      materializeStaticTraceGraphRuntime({
        identityKey: 'static:malformed-json',
        input: {
          kind: 'chrome-trace-bytes',
          bytes: new TextEncoder().encode('{not valid JSON'),
        },
      }),
    ).toThrow(SyntaxError);
  });

  it('rejects invalid parsed Chrome trace documents through the existing schema validator', () => {
    expect(() =>
      materializeStaticTraceGraphRuntime({
        identityKey: 'static:invalid-schema',
        input: { kind: 'chrome-trace-json', traceJson: { traceEvents: 'invalid' } },
      }),
    ).toThrow(/traceEvents/);
  });
});

/** Creates two linked Chrome Trace spans with one declared nested user-data attribute. */
function createChromeTraceFixture() {
  return {
    traceEvents: [
      {
        name: 'process_name',
        ph: 'M',
        pid: 1,
        tid: 1,
        args: { name: 'Sender' },
      },
      {
        name: 'send',
        ph: 'X',
        pid: 1,
        tid: 1,
        ts: 1_000,
        dur: 1_000,
        args: { service: { name: 'gpu' } },
      },
      {
        name: 'receive',
        ph: 'X',
        pid: 2,
        tid: 2,
        ts: 3_000,
        dur: 1_000,
        args: { service: { name: 'cpu' } },
      },
      {
        name: 'transfer',
        ph: 's',
        pid: 1,
        tid: 1,
        ts: 1_500,
        id: 'flow-1',
      },
      {
        name: 'transfer',
        ph: 'f',
        pid: 2,
        tid: 2,
        ts: 3_500,
        id: 'flow-1',
      },
    ],
  };
}

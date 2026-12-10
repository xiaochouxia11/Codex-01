import { describe, expect, it } from 'vitest';

import {
  createChromeTraceIncrementalParser,
  MAX_CHROME_TRACE_RETAINED_SPAN_INTERVALS,
} from './chrome-trace-incremental-parser';
import {
  consumeChromeTraceArrowStream,
  consumeChromeTraceEventStream,
  consumeChromeTraceFileStream,
  streamChromeTraceArrowChunks,
  streamChromeTraceEventChunks,
  streamChromeTraceFileChunks,
} from './chrome-trace-stream';
import {
  parseChromeTraceToArrowRecordBatches,
  parseChromeTraceToArrowTable,
} from './loaders/chrome-trace-loader/chrome-trace-arrow-parser';
import { createTraceStreamSession } from './trace-stream-session';

import type { ChromeTraceArrowSourceItem } from './loaders/chrome-trace-loader/chrome-trace-arrow-adapter';
import type {
  ChromeTraceEventSchema,
  ChromeTraceFileSchema,
} from './loaders/chrome-trace-loader/chrome-trace-schema';
import type { TraceSpanId } from './trace-graph/trace-types';
import type { TraceStreamChunk } from './trace-stream-session';

function copyBytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);
  return arrayBuffer;
}

/** Creates one minimal Chrome trace metadata event. */
function createMetadataEvent(
  name: 'process_name' | 'thread_name',
  tid: number,
  args: Record<string, unknown>,
): ChromeTraceEventSchema {
  return {
    name,
    ph: 'M',
    ts: 0,
    pid: 1,
    tid,
    args,
  };
}

/** Creates one minimal complete-duration Chrome trace span event. */
function createCompleteSpanEvent(name: string, ts: number, dur: number): ChromeTraceEventSchema {
  return {
    name,
    ph: 'X',
    ts,
    dur,
    pid: 1,
    tid: 1,
    cat: 'blink',
    args: {},
  };
}

/** Builds one compact Chrome trace file fixture for streaming tests. */
function createChromeTraceFixture(): ChromeTraceFileSchema {
  return {
    displayTimeUnit: 'us',
    metadata: {
      stream: true,
    },
    traceEvents: [
      createMetadataEvent('process_name', 0, { name: 'proc-1' }),
      createMetadataEvent('thread_name', 1, { name: 'main' }),
      {
        name: 'async-start',
        ph: 'b',
        ts: 200,
        pid: 'worker',
        tid: 7,
        id: 77,
        s: 'p',
      },
      createCompleteSpanEvent('span-1', 1_000, 2_000),
      createCompleteSpanEvent('span-2', 4_000, 1_000),
    ],
  };
}

/** Encodes one Chrome trace fixture into an ArrayBuffer. */
function encodeChromeTraceFixture(traceFile: ChromeTraceFileSchema): ArrayBuffer {
  const bytes = new TextEncoder().encode(JSON.stringify(traceFile));
  return copyBytesToArrayBuffer(bytes);
}

/** Streams one Chrome trace fixture in small ArrayBuffer chunks. */
async function* streamChromeTraceFixture(
  traceFile: ChromeTraceFileSchema,
): AsyncIterable<ArrayBuffer> {
  const text = JSON.stringify(traceFile);
  for (let startIndex = 0; startIndex < text.length; startIndex += 37) {
    const slice = text.slice(startIndex, startIndex + 37);
    const bytes = new TextEncoder().encode(slice);
    yield copyBytesToArrayBuffer(bytes);
  }
}

/** Parses one Chrome trace fixture into an Arrow table through the public parser API. */
async function parseChromeTraceArrowTable(traceFile: ChromeTraceFileSchema) {
  return parseChromeTraceToArrowTable(encodeChromeTraceFixture(traceFile));
}

/** Parses one streamed Chrome trace fixture into Arrow record batches through the public parser API. */
async function parseChromeTraceArrowBatches(traceFile: ChromeTraceFileSchema, batchSize: number) {
  const batches: ChromeTraceArrowSourceItem[] = [];
  for await (const batch of parseChromeTraceToArrowRecordBatches(
    streamChromeTraceFixture(traceFile),
    { batchSize },
  )) {
    batches.push(batch as ChromeTraceArrowSourceItem);
  }
  return batches;
}

/** Creates a compact comparable summary for one streamed replacement chunk sequence. */
function summarizeChunks(chunks: TraceStreamChunk[]): unknown[] {
  return chunks.map((chunk) => ({
    name: chunk.name,
    processCount: chunk.processUpserts?.length,
    processNames: chunk.processUpserts?.map((process) => process.name),
    spanCount: chunk.appendSpans?.length,
    crossProcessDependencyCount: chunk.appendCrossProcessDependencies?.length,
  }));
}

describe('chrome-trace-stream', () => {
  it('publishes delta snapshots while consuming parsed event streams', async () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const snapshots: number[] = [];
    session.subscribe((snapshot) => {
      snapshots.push(snapshot.sequence);
    });

    async function* source() {
      yield [
        createMetadataEvent('process_name', 0, { name: 'proc-1' }),
        createMetadataEvent('thread_name', 1, { name: 'main' }),
      ];
      yield createCompleteSpanEvent('span-1', 1_000, 2_000);
      yield createCompleteSpanEvent('span-2', 4_000, 1_000);
    }

    const snapshot = await consumeChromeTraceEventStream(session, source(), {
      name: 'streamed-events',
      publishEveryEvents: 1,
    });

    expect(snapshot?.traceGraph.getSpanRefById('span:1:1:span-2:4:5' as TraceSpanId)).toBeDefined();
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
  });

  it('tokenizes chunked Chrome trace files and publishes the final snapshot', async () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const chunks = [
      '{"displayTimeUnit":"us","traceEvents":[{"name":"process_name","ph":"M","ts":0,"pid":1,',
      '"tid":0,"args":{"name":"proc-1"}},{"name":"thread_name","ph":"M","ts":0,"pid":1,"tid":1,',
      '"args":{"name":"main"}},{"name":"span-1","ph":"X","ts":1000,"dur":2000,"pid":1,"tid":1,',
      '"cat":"blink","args":{}}]}',
    ];

    async function* source() {
      for (const chunk of chunks) {
        yield chunk;
      }
    }

    const snapshot = await consumeChromeTraceFileStream(session, source(), {
      name: 'streamed-file',
      publishEveryEvents: 1,
    });

    expect(snapshot?.traceDataset.name).toBe('streamed-file');
    expect(snapshot?.traceGraph.getSpanRefById('span:1:1:span-1:1:3' as TraceSpanId)).toBeDefined();
  });

  it('streams Chrome trace files whose metadata events omit timestamps', async () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const chunks = [
      '{"displayTimeUnit":"us","traceEvents":[{"name":"process_name","ph":"M","pid":1,',
      '"tid":0,"args":{"name":"proc-1"}},{"name":"thread_name","ph":"M","pid":1,"tid":1,',
      '"args":{"name":"main"}},{"name":"span-1","ph":"X","ts":1000,"dur":2000,"pid":1,"tid":1,',
      '"cat":"blink","args":{}}]}',
    ];

    async function* source() {
      for (const chunk of chunks) {
        yield chunk;
      }
    }

    const snapshot = await consumeChromeTraceFileStream(session, source(), {
      name: 'streamed-file-metadata-without-ts',
      publishEveryEvents: 1,
    });

    expect(snapshot?.traceGraph.getSpanRefById('span:1:1:span-1:1:3' as TraceSpanId)).toBeDefined();
  });

  it('applies a trailing root display time unit before publishing multi-batch file events', async () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const traceText = JSON.stringify({
      traceEvents: [
        createCompleteSpanEvent('first', 1_000, 1_000),
        createCompleteSpanEvent('second', 4_000, 1_000),
      ],
      displayTimeUnit: 'ms',
    });

    const snapshot = await consumeChromeTraceFileStream(
      session,
      (async function* source() {
        for (let index = 0; index < traceText.length; index += 23) {
          yield traceText.slice(index, index + 23);
        }
      })(),
      { batchSize: 1, publishEveryEvents: 1 },
    );

    const firstSpanRef = snapshot?.traceGraph.getSpanRefById(
      'block:1:1:first:1000:2000' as TraceSpanId,
    );
    const secondSpanRef = snapshot?.traceGraph.getSpanRefById(
      'block:1:1:second:4000:5000' as TraceSpanId,
    );
    expect(
      firstSpanRef == null
        ? null
        : snapshot?.traceGraph.getSpanDetailSource(firstSpanRef)?.timings.trace,
    ).toMatchObject({
      startTimeMs: 0,
      endTimeMs: 1_000,
    });
    expect(
      secondSpanRef == null
        ? null
        : snapshot?.traceGraph.getSpanDetailSource(secondSpanRef)?.timings.trace,
    ).toMatchObject({
      startTimeMs: 3_000,
      endTimeMs: 4_000,
    });
  });

  it('routes file streaming through the Arrow parser and matches the Arrow chunk path', async () => {
    const traceFile = createChromeTraceFixture();
    const fileChunks: TraceStreamChunk[] = [];
    const arrowChunks: TraceStreamChunk[] = [];
    const arrowBatches = await parseChromeTraceArrowBatches(traceFile, 2);

    for await (const chunk of streamChromeTraceFileChunks(streamChromeTraceFixture(traceFile), {
      name: 'streamed-file',
      publishEveryEvents: 1,
      batchSize: 2,
    })) {
      fileChunks.push(chunk);
    }

    async function* batchSource(): AsyncIterable<ChromeTraceArrowSourceItem> {
      for (const batch of arrowBatches) {
        yield batch;
      }
    }

    for await (const chunk of streamChromeTraceArrowChunks(batchSource(), {
      name: 'streamed-file',
      publishEveryEvents: 1,
    })) {
      arrowChunks.push(chunk);
    }

    expect(summarizeChunks(fileChunks)).toEqual(summarizeChunks(arrowChunks));
  });

  it('publishes equivalent snapshots for file and Arrow stream consumption', async () => {
    const traceFile = createChromeTraceFixture();
    const fileSession = createTraceStreamSession({ publishIntervalMs: 0 });
    const arrowSession = createTraceStreamSession({ publishIntervalMs: 0 });
    const arrowBatches = await parseChromeTraceArrowBatches(traceFile, 2);

    const fileSnapshot = await consumeChromeTraceFileStream(
      fileSession,
      streamChromeTraceFixture(traceFile),
      {
        name: 'streamed-file',
        publishEveryEvents: 1,
        batchSize: 2,
      },
    );

    async function* batchSource(): AsyncIterable<ChromeTraceArrowSourceItem> {
      for (const batch of arrowBatches) {
        yield batch;
      }
    }

    const arrowSnapshot = await consumeChromeTraceArrowStream(arrowSession, batchSource(), {
      name: 'streamed-file',
      publishEveryEvents: 1,
    });

    expect(arrowSnapshot?.traceDataset.name).toBe(fileSnapshot?.traceDataset.name);
    expect(arrowSnapshot?.traceGraph.processes.length).toBe(
      fileSnapshot?.traceGraph.processes.length,
    );
    expect(
      arrowSnapshot?.traceGraph.getSpanRefById('span:1:1:span-2:4:5' as TraceSpanId),
    ).toBeDefined();
    expect(
      fileSnapshot?.traceGraph.getSpanRefById('span:1:1:span-2:4:5' as TraceSpanId),
    ).toBeDefined();
  });

  it('pipes Arrow record batches into streamChromeTraceArrowChunks', async () => {
    const traceFile = createChromeTraceFixture();
    const batchIterable = parseChromeTraceToArrowRecordBatches(
      streamChromeTraceFixture(traceFile),
      {
        batchSize: 2,
      },
    );

    const chunks: TraceStreamChunk[] = [];
    for await (const chunk of streamChromeTraceArrowChunks(
      batchIterable as AsyncIterable<ChromeTraceArrowSourceItem>,
      {
        name: 'loader-batches',
        publishEveryEvents: 1,
      },
    )) {
      chunks.push(chunk);
    }

    expect(
      chunks.flatMap((chunk) => chunk.processUpserts ?? []).map((process) => process.name),
    ).toContain('proc-1');
  });

  it('preserves async scope when consuming a public Arrow table stream', async () => {
    const traceFile = createChromeTraceFixture();
    const table = await parseChromeTraceArrowTable(traceFile);
    const session = createTraceStreamSession({ publishIntervalMs: 0 });

    async function* tableSource(): AsyncIterable<ChromeTraceArrowSourceItem> {
      yield table as ChromeTraceArrowSourceItem;
    }

    const snapshot = await consumeChromeTraceArrowStream(session, tableSource(), {
      name: 'public-arrow-table',
      publishEveryEvents: 1,
    });

    expect(snapshot?.traceGraph.getSpanRefById('span:1:1:span-2:4:5' as TraceSpanId)).toBeDefined();
  });

  it('emits only newly parsed rows instead of replaying prior events', async () => {
    async function* source() {
      yield createCompleteSpanEvent('span-1', 1_000, 1_000);
      yield createCompleteSpanEvent('span-2', 3_000, 1_000);
      yield createCompleteSpanEvent('span-3', 5_000, 1_000);
    }

    const chunks: TraceStreamChunk[] = [];
    for await (const chunk of streamChromeTraceEventChunks(source(), {
      publishEveryEvents: 1,
    })) {
      chunks.push(chunk);
    }

    expect(chunks).toHaveLength(3);
    expect(chunks.every((chunk) => chunk.replaceSnapshot == null)).toBe(true);
    expect(chunks.map((chunk) => chunk.appendSpans?.length)).toEqual([1, 1, 1]);
    expect(
      chunks.flatMap((chunk) => chunk.appendSpans ?? []).map((update) => update.span.name),
    ).toEqual(['span-1', 'span-2', 'span-3']);
  });

  it('completes begin/end spans across source and publish boundaries', async () => {
    async function* source(): AsyncIterable<ChromeTraceEventSchema> {
      yield { name: 'nested', ph: 'B', ts: 1_000, pid: 1, tid: 1 };
      yield { name: 'nested', ph: 'E', ts: 4_000, pid: 1, tid: 1 };
    }

    const chunks: TraceStreamChunk[] = [];
    for await (const chunk of streamChromeTraceEventChunks(source(), {
      publishEveryEvents: 1,
    })) {
      chunks.push(chunk);
    }

    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.appendSpans).toHaveLength(0);
    expect(chunks[1]?.appendSpans?.[0]?.span.timings.trace).toMatchObject({
      startTimeMs: 0,
      endTimeMs: 3,
      durationMs: 3,
    });
  });

  it('stitches flow dependencies between spans without replaying source history', () => {
    const parser = createChromeTraceIncrementalParser({ displayTimeUnit: 'us' });
    parser.push([
      createCompleteSpanEvent('source', 0, 1_000),
      createCompleteSpanEvent('target', 2_000, 1_000),
      { name: 'handoff', ph: 's', ts: 500, pid: 1, tid: 1, id: 9 },
      { name: 'handoff', ph: 'f', ts: 2_500, pid: 1, tid: 1, id: 9 },
    ]);

    const chunk = parser.flush();

    expect(chunk?.appendSpans).toHaveLength(2);
    expect(chunk?.appendSameProcessDependencies).toHaveLength(1);
    expect(chunk?.appendSameProcessDependencies?.[0]?.dependency.waitTimeMs).toBe(1);
    expect(parser.getDiagnostics()).toMatchObject({
      sourceEventCount: 4,
      emittedSpanCount: 2,
      emittedDependencyCount: 1,
      pendingBeginSpanCount: 0,
      retainedFlowAnchorCount: 0,
      pendingFlowEdgeCount: 0,
    });
  });

  it('retains flow edges until spans that arrive later can provide their anchors', () => {
    const parser = createChromeTraceIncrementalParser({ displayTimeUnit: 'us' });
    parser.push([
      { name: 'handoff', ph: 's', ts: 500, pid: 1, tid: 1, id: 9 },
      { name: 'handoff', ph: 'f', ts: 2_500, pid: 1, tid: 1, id: 9 },
    ]);

    expect(parser.flush()?.appendSameProcessDependencies).toHaveLength(0);
    expect(parser.getDiagnostics().pendingFlowEdgeCount).toBe(1);

    parser.push([
      createCompleteSpanEvent('source', 0, 1_000),
      createCompleteSpanEvent('target', 2_000, 1_000),
    ]);
    const chunk = parser.flush();

    expect(chunk?.appendSpans).toHaveLength(2);
    expect(chunk?.appendSameProcessDependencies).toHaveLength(1);
    expect(chunk?.appendSameProcessDependencies?.[0]?.dependency.waitTimeMs).toBe(1);
    expect(parser.getDiagnostics()).toMatchObject({
      emittedDependencyCount: 1,
      retainedFlowAnchorCount: 0,
      pendingFlowEdgeCount: 0,
    });
  });

  it('uses a stable first-observed origin while preserving source-based span ids', () => {
    const parser = createChromeTraceIncrementalParser({ displayTimeUnit: 'us' });
    parser.push([
      createCompleteSpanEvent('first', 9_000_000_000, 1_000),
      createCompleteSpanEvent('second', 9_000_003_000, 1_000),
    ]);

    const chunk = parser.flush();

    expect(chunk?.appendSpans?.map(({ span }) => span.timings.trace.startTimeMs)).toEqual([0, 3]);
    expect(chunk?.appendSpans?.map(({ span }) => span.spanId)).toEqual([
      'block:1:1:first:9000000:9000001',
      'block:1:1:second:9000003:9000004',
    ]);
    expect(parser.getDiagnostics().sourceTimeOriginMs).toBe(9_000_000);
    expect(() => parser.setDisplayTimeUnit('ms')).toThrow('cannot change after live events begin');
    expect(() => parser.setDisplayTimeUnit('us')).not.toThrow();
  });

  it('keeps output batches bounded during long incremental ingestion', () => {
    const parser = createChromeTraceIncrementalParser({ displayTimeUnit: 'us' });
    let emittedSpanCount = 0;

    for (let batchIndex = 0; batchIndex < 100; batchIndex += 1) {
      const events = Array.from({ length: 10 }, (_, eventIndex) =>
        createCompleteSpanEvent(
          `span-${batchIndex}-${eventIndex}`,
          (batchIndex * 10 + eventIndex) * 2_000,
          1_000,
        ),
      );
      parser.push(events);
      const chunk = parser.flush();
      expect(chunk?.appendSpans).toHaveLength(10);
      emittedSpanCount += chunk?.appendSpans?.length ?? 0;
    }

    expect(emittedSpanCount).toBe(1_000);
    expect(parser.flush()).toBeNull();
    expect(parser.getDiagnostics()).toMatchObject({
      sourceEventCount: 1_000,
      emittedSpanCount: 1_000,
      pendingBeginSpanCount: 0,
      retainedFlowAnchorCount: 0,
      pendingFlowEdgeCount: 0,
      retainedSpanIntervalCount: 1_000,
    });
  });

  it('bounds completed-span anchors retained for later flow correlation', () => {
    const parser = createChromeTraceIncrementalParser({ displayTimeUnit: 'us' });
    const spanCount = MAX_CHROME_TRACE_RETAINED_SPAN_INTERVALS + 17;

    for (let startIndex = 0; startIndex < spanCount; startIndex += 512) {
      parser.push(
        Array.from({ length: Math.min(512, spanCount - startIndex) }, (_, eventIndex) => {
          const spanIndex = startIndex + eventIndex;
          return createCompleteSpanEvent(`span-${spanIndex}`, spanIndex * 2_000, 1_000);
        }),
      );
      parser.flush();
    }

    expect(parser.getDiagnostics()).toMatchObject({
      emittedSpanCount: spanCount,
      retainedSpanIntervalCount: MAX_CHROME_TRACE_RETAINED_SPAN_INTERVALS,
      evictedSpanIntervalCount: 17,
    });
  });

  it('bounds completed interval retention without dropping visible spans', () => {
    const parser = createChromeTraceIncrementalParser({
      displayTimeUnit: 'us',
      budget: { maxRetainedSpanIntervals: 2 },
    });
    parser.push([
      createCompleteSpanEvent('span-1', 0, 1_000),
      createCompleteSpanEvent('span-2', 2_000, 1_000),
      createCompleteSpanEvent('span-3', 4_000, 1_000),
    ]);

    expect(parser.flush()?.appendSpans).toHaveLength(3);
    expect(parser.getDiagnostics()).toMatchObject({
      budgetState: 'degraded',
      retainedSpanIntervalCount: 2,
      evictedSpanIntervalCount: 1,
    });
  });

  it('keeps recent spans available for flow correlation after interval eviction', () => {
    const parser = createChromeTraceIncrementalParser({
      displayTimeUnit: 'us',
      budget: { maxRetainedSpanIntervals: 2 },
    });
    parser.push([
      createCompleteSpanEvent('span-1', 0, 1_000),
      createCompleteSpanEvent('span-2', 2_000, 1_000),
      createCompleteSpanEvent('span-3', 4_000, 1_000),
    ]);
    parser.flush();
    parser.push([
      { name: 'flow', ph: 's', ts: 2_500, pid: 1, tid: 1, id: 1 },
      { name: 'flow', ph: 'f', ts: 4_500, pid: 1, tid: 1, id: 1 },
    ]);

    expect(parser.flush()?.appendSameProcessDependencies).toHaveLength(1);
    expect(parser.getDiagnostics()).toMatchObject({
      retainedSpanIntervalCount: 2,
      evictedSpanIntervalCount: 1,
      pendingFlowEdgeCount: 0,
    });
  });

  it('supports disabling completed interval retention', () => {
    const parser = createChromeTraceIncrementalParser({
      displayTimeUnit: 'us',
      budget: { maxRetainedSpanIntervals: 0 },
    });
    parser.push([createCompleteSpanEvent('span-1', 0, 1_000)]);

    expect(parser.flush()?.appendSpans).toHaveLength(1);
    expect(parser.getDiagnostics()).toMatchObject({
      budgetState: 'degraded',
      retainedSpanIntervalCount: 0,
      evictedSpanIntervalCount: 1,
    });
  });

  it('balances dropped nested begin events so later ends still close retained durations', () => {
    const parser = createChromeTraceIncrementalParser({
      displayTimeUnit: 'us',
      budget: { maxPendingBeginSpans: 1 },
    });
    parser.push([
      { name: 'outer', ph: 'B', ts: 0, pid: 1, tid: 1 },
      { name: 'inner', ph: 'B', ts: 1_000, pid: 1, tid: 1 },
      { name: 'inner', ph: 'E', ts: 2_000, pid: 1, tid: 1 },
      { name: 'outer', ph: 'E', ts: 3_000, pid: 1, tid: 1 },
    ]);

    expect(parser.flush()?.appendSpans?.map(({ span }) => span.name)).toEqual(['outer']);
    expect(parser.getDiagnostics()).toMatchObject({
      budgetState: 'degraded',
      pendingBeginSpanCount: 0,
      droppedBeginSpanCount: 1,
    });
  });

  it('keeps dropping nested begins on a skipped track after another track frees capacity', () => {
    const parser = createChromeTraceIncrementalParser({
      displayTimeUnit: 'us',
      budget: { maxPendingBeginSpans: 1 },
    });
    parser.push([
      { name: 'accepted', ph: 'B', ts: 0, pid: 1, tid: 1 },
      { name: 'dropped-outer', ph: 'B', ts: 1_000, pid: 1, tid: 2 },
      { name: 'accepted', ph: 'E', ts: 2_000, pid: 1, tid: 1 },
      { name: 'dropped-inner', ph: 'B', ts: 3_000, pid: 1, tid: 2 },
      { name: 'dropped-inner', ph: 'E', ts: 4_000, pid: 1, tid: 2 },
      { name: 'dropped-outer', ph: 'E', ts: 5_000, pid: 1, tid: 2 },
      { name: 'recovered', ph: 'B', ts: 6_000, pid: 1, tid: 2 },
      { name: 'recovered', ph: 'E', ts: 7_000, pid: 1, tid: 2 },
    ]);

    expect(parser.flush()?.appendSpans?.map(({ span }) => span.name)).toEqual([
      'accepted',
      'recovered',
    ]);
    expect(parser.getDiagnostics()).toMatchObject({
      pendingBeginSpanCount: 0,
      droppedBeginSpanCount: 2,
    });
  });

  it('bounds retained owners, active flow anchors, and deferred flow edges', () => {
    const parser = createChromeTraceIncrementalParser({
      displayTimeUnit: 'us',
      budget: {
        maxProcesses: 1,
        maxThreads: 1,
        maxRetainedFlowAnchors: 1,
        maxPendingFlowEdges: 0,
      },
    });
    parser.push([
      createCompleteSpanEvent('span-1', 0, 1_000),
      { name: 'dropped-process', ph: 'X', ts: 0, dur: 1_000, pid: 2, tid: 2 },
      { name: 'dropped-thread', ph: 'X', ts: 0, dur: 1_000, pid: 1, tid: 2 },
      { name: 'outer', ph: 'B', ts: 2_000, pid: 1, tid: 1 },
      { name: 'flow', ph: 's', ts: 2_100, pid: 1, tid: 1, id: 1 },
      { name: 'inner', ph: 'B', ts: 2_200, pid: 1, tid: 1 },
      { name: 'flow', ph: 't', ts: 2_300, pid: 1, tid: 1, id: 1 },
      { name: 'other-flow', ph: 's', ts: 2_400, pid: 1, tid: 1, id: 2 },
    ]);

    parser.flush();
    expect(parser.getDiagnostics()).toMatchObject({
      budgetState: 'degraded',
      retainedProcessCount: 1,
      retainedThreadCount: 1,
      retainedFlowAnchorCount: 1,
      pendingFlowEdgeCount: 0,
      droppedFlowAnchorCount: 1,
      droppedFlowEdgeCount: 1,
      droppedOwnerEventCount: 2,
    });
  });

  it('applies process metadata without admitting its metadata-only thread', () => {
    const parser = createChromeTraceIncrementalParser({
      displayTimeUnit: 'us',
      budget: { maxThreads: 1 },
    });
    parser.push([
      createCompleteSpanEvent('span-1', 0, 1_000),
      createMetadataEvent('process_name', 0, { name: 'renamed-process' }),
    ]);

    const chunk = parser.flush();
    expect(chunk?.processUpserts?.at(-1)?.name).toBe('renamed-process');
    expect(parser.getDiagnostics()).toMatchObject({
      retainedThreadCount: 1,
      droppedOwnerEventCount: 0,
    });
  });

  it('validates parser retained-state budgets', () => {
    expect(() =>
      createChromeTraceIncrementalParser({ budget: { maxPendingFlowEdges: -1 } }),
    ).toThrow('maxPendingFlowEdges must be a non-negative safe integer');
  });
});

import { describe, expect, it, vi } from 'vitest';

import { createTraceStreamReplaceChunk, createTraceStreamSession } from './trace-stream-session';

import type {
  TraceCounter,
  TraceCrossProcessDependency,
  TraceEvent,
  TraceInstant,
  TraceProcess,
  TraceSameProcessDependency,
  TraceSpan,
  TraceThread,
} from './index';

/**
 * Create one minimal thread for a streamed process.
 */
function createThread(processId: string, threadId: string): TraceThread {
  return {
    type: 'trace-thread',
    name: threadId,
    threadId: threadId as TraceThread['threadId'],
    processId,
  };
}

/**
 * Create one minimal span for streamed-session tests.
 */
function createSpan(
  processId: string,
  threadId: string,
  spanId: string,
  startTimeMs: number,
): TraceSpan {
  return {
    type: 'trace-span',
    spanId: spanId as TraceSpan['spanId'],
    threadId: threadId as TraceSpan['threadId'],
    processName: processId,
    name: spanId,
    primaryTimingKey: 'default',
    timings: {
      default: {
        status: 'finished',
        startTimeMs,
        endTimeMs: startTimeMs + 1,
        durationMs: 1,
        durationMsAsString: '1 ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
}

/** Create one minimal instant for streamed-session tests. */
function createInstant(threadId: string, instantId: string): TraceInstant {
  return {
    type: 'trace-instant',
    instantId: instantId as TraceInstant['instantId'],
    threadId: threadId as TraceInstant['threadId'],
    name: instantId,
    atTimeMs: 0,
    scope: 't',
  };
}

/** Create one minimal counter for streamed-session tests. */
function createCounter(threadId: string, counterId: string): TraceCounter {
  return {
    type: 'trace-counter',
    counterId: counterId as TraceCounter['counterId'],
    threadId: threadId as TraceCounter['threadId'],
    name: counterId,
    atTimeMs: 0,
    totalValue: 1,
    series: { value: 1 },
  };
}

/** Create one minimal graph-global event for streamed-session tests. */
function createEvent(eventId: string): TraceEvent {
  return {
    type: 'trace-event',
    eventId: eventId as TraceEvent['eventId'],
    name: eventId,
    atTimeMs: 0,
  };
}

/**
 * Create one minimal same-process dependency for streamed-session tests.
 */
function createSameProcessDependency(
  startSpanId: string,
  endSpanId: string,
  dependencyId: string,
): TraceSameProcessDependency {
  return {
    type: 'trace-same-process-dependency',
    dependencyId: dependencyId as TraceSameProcessDependency['dependencyId'],
    startSpanId: startSpanId as TraceSameProcessDependency['startSpanId'],
    endSpanId: endSpanId as TraceSameProcessDependency['endSpanId'],
    keywords: new Set(),
    waitMode: 'end-to-start',
    bidirectional: false,
    waitTimeMs: 1,
  };
}

/**
 * Create one minimal cross-process dependency for streamed-session tests.
 */
function createCrossProcessDependency(
  startSpanId: string,
  endSpanId: string,
  dependencyId: string,
): TraceCrossProcessDependency {
  return {
    type: 'trace-cross-process-dependency',
    dependencyId: dependencyId as TraceCrossProcessDependency['dependencyId'],
    endpointId: `${dependencyId}:endpoint` as TraceCrossProcessDependency['endpointId'],
    startRankNum: 0,
    endRankNum: 1,
    startSpanId: startSpanId as TraceCrossProcessDependency['startSpanId'],
    endSpanId: endSpanId as TraceCrossProcessDependency['endSpanId'],
    waitMode: 'end-to-start',
    bidirectional: false,
    topology: 'test',
    waitTimeMs: 1,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set(),
  };
}

/**
 * Create one minimal immutable process snapshot.
 */
function createProcess(processId: string, rankNum: number, spans: TraceSpan[]): TraceProcess {
  const thread = createThread(processId, `${processId}-thread`);
  return {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum,
    stepNum: 0,
    threads: [thread],
    threadMap: {
      [thread.threadId]: thread,
    },
    spans: spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  };
}

describe('createTraceStreamSession', () => {
  it('publishes appended spans with stable row ordering', () => {
    const session = createTraceStreamSession({ name: 'stream', publishIntervalMs: 0 });
    const processId = 'rank-a';
    const threadId = `${processId}-thread`;

    session.applyChunk({
      processUpserts: [{ processId: processId, name: processId, rankNum: 0 }],
      threadUpserts: [{ processId, thread: createThread(processId, threadId) }],
      appendSpans: [
        { processId, span: createSpan(processId, threadId, 'span-a', 0) },
        { processId, span: createSpan(processId, threadId, 'span-b', 1) },
      ],
    });
    const firstSnapshot = session.publishSnapshot();

    session.applyChunk({
      upsertSpans: [{ processId, span: createSpan(processId, threadId, 'span-a', 10) }],
    });
    const secondSnapshot = session.publishSnapshot();

    expect(firstSnapshot?.traceDataset.stats.spanCount).toBe(2);
    expect(firstSnapshot?.traceGraph.traceDataset).toBe(firstSnapshot?.traceDataset);
    expect(secondSnapshot?.traceGraph.getSpanRefById('span-a' as TraceSpan['spanId'])).toBe(
      firstSnapshot?.traceGraph.getSpanRefById('span-a' as TraceSpan['spanId']),
    );
    const updatedSpanRef =
      secondSnapshot?.traceGraph.getSpanRefById('span-a' as TraceSpan['spanId']) ?? null;
    expect(
      updatedSpanRef == null
        ? null
        : secondSnapshot?.traceGraph.getSpanDetailSource(updatedSpanRef)?.timings.default
            .startTimeMs,
    ).toBe(10);
  });

  it('replaces mutable state from an immutable snapshot', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const process = createProcess('rank-a', 0, [
      createSpan('rank-a', 'rank-a-thread', 'span-a', 0),
    ]);
    process.processOrder = 7;
    process.remoteDependencies = [
      {
        processId: 'rank-b',
        spanId: 'remote-span' as TraceSpan['spanId'],
      },
    ];

    session.applyChunk(
      createTraceStreamReplaceChunk({
        name: 'replacement',
        processes: [process],
        crossProcessDependencies: [],
      }),
    );
    const snapshot = session.publishSnapshot();

    expect(snapshot?.traceDataset.name).toBe('replacement');
    expect(snapshot?.traceDataset.stats.spanCount).toBe(1);
    const spanRef = snapshot?.traceGraph.getSpanRefById('span-a' as TraceSpan['spanId']) ?? null;
    expect(spanRef == null ? null : snapshot?.traceGraph.getSpanDetailSource(spanRef)?.name).toBe(
      'span-a',
    );
    expect(snapshot?.traceDataset.processes[0]?.processOrder).toBe(7);
    expect(snapshot?.traceDataset.processes[0]?.remoteDependencies).toEqual([
      { processId: 'rank-b', spanId: 'remote-span' },
    ]);
  });

  it('upserts replacement-owned threads without scanning or changing prior snapshots', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const processId = 'rank-a';
    const originalThread = {
      ...createThread(processId, 'first-thread'),
      name: 'Original thread',
      userData: { generation: 'original' },
      legacyField: 'removed by replacement',
    };
    const secondThread = createThread(processId, 'second-thread');
    const process = {
      ...createProcess(processId, 0, []),
      threads: [originalThread, secondThread],
      threadMap: {
        [originalThread.threadId]: originalThread,
        [secondThread.threadId]: secondThread,
      },
    } satisfies TraceProcess;

    session.applyChunk(
      createTraceStreamReplaceChunk({
        name: 'replacement',
        processes: [process],
        crossProcessDependencies: [],
      }),
    );
    const originalSnapshot = session.publishSnapshot();
    const threadArraySearch = vi.spyOn(Array.prototype, 'findIndex');
    let threadArraySearchCount = 0;
    try {
      session.applyChunk({
        threadUpserts: [
          {
            processId,
            thread: { ...createThread(processId, 'first-thread'), name: 'Updated thread' },
          },
          { processId, thread: createThread(processId, 'third-thread') },
        ],
      });
      threadArraySearchCount = threadArraySearch.mock.calls.length;
    } finally {
      threadArraySearch.mockRestore();
    }
    const updatedSnapshot = session.publishSnapshot();
    const originalThreads = originalSnapshot?.traceDataset.processes[0]?.threads ?? [];
    const updatedThreads = updatedSnapshot?.traceDataset.processes[0]?.threads ?? [];

    expect(threadArraySearchCount).toBe(0);
    expect(originalThreads.map((thread) => thread.name)).toEqual([
      'Original thread',
      'second-thread',
    ]);
    expect(originalThreads[0]?.userData).toEqual({ generation: 'original' });
    expect(updatedThreads.map((thread) => thread.name)).toEqual([
      'Updated thread',
      'second-thread',
      'third-thread',
    ]);
    expect(updatedThreads[0]?.userData).toBeUndefined();
    expect(Object.hasOwn(updatedThreads[0] ?? {}, 'legacyField')).toBe(false);
    expect(originalThread.userData).toEqual({ generation: 'original' });
    expect(originalThread.legacyField).toBe('removed by replacement');
  });

  it('preserves JSON-owned prototype-shaped thread metadata without changing object prototypes', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const processId = 'rank-a';
    const threadId = 'rank-a-thread';
    const updatedThread = JSON.parse(
      '{"type":"trace-thread","processId":"rank-a","threadId":"rank-a-thread","name":"Updated thread","__proto__":{"polluted":true}}',
    ) as TraceThread;

    try {
      session.applyChunk({
        processUpserts: [{ processId, name: processId, rankNum: 0 }],
        threadUpserts: [{ processId, thread: createThread(processId, threadId) }],
      });
      const originalSnapshot = session.publishSnapshot();

      expect(Object.hasOwn(updatedThread, '__proto__')).toBe(true);
      expect(Object.getPrototypeOf(updatedThread)).toBe(Object.prototype);
      session.applyChunk({ threadUpserts: [{ processId, thread: updatedThread }] });
      const updatedSnapshot = session.publishSnapshot();
      const originalPublishedThread = originalSnapshot?.traceDataset.processes[0]?.threads[0];
      const updatedPublishedThread = updatedSnapshot?.traceDataset.processes[0]?.threads[0];

      if (!originalPublishedThread || !updatedPublishedThread) {
        throw new Error('Expected the thread to remain in both published snapshots.');
      }
      expect(Object.getPrototypeOf(originalPublishedThread)).toBe(Object.prototype);
      expect(Object.getPrototypeOf(updatedPublishedThread)).toBe(Object.prototype);
      expect(Object.hasOwn(originalPublishedThread, '__proto__')).toBe(false);
      expect(Object.hasOwn(updatedPublishedThread, '__proto__')).toBe(true);
      expect(Object.getOwnPropertyDescriptor(updatedPublishedThread, '__proto__')?.value).toEqual({
        polluted: true,
      });
      expect(originalPublishedThread.name).toBe(threadId);
      expect(updatedPublishedThread.name).toBe('Updated thread');
    } finally {
      session.close();
    }
  });

  it('publishes prototype-shaped thread ids without inherited graph buckets', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const processId = 'rank-a';
    const threadIds = ['constructor', 'toString', '__proto__'];

    try {
      session.applyChunk({
        processUpserts: [{ processId, name: processId, rankNum: 0 }],
        threadUpserts: threadIds.map((threadId) => ({
          processId,
          thread: createThread(processId, threadId),
        })),
      });
      const snapshot = session.publishSnapshot();

      for (const threadId of threadIds) {
        expect(Object.hasOwn(snapshot?.traceGraph.threadMap ?? {}, threadId)).toBe(true);
        expect(Object.hasOwn(snapshot?.traceGraph.threadInstantMap ?? {}, threadId)).toBe(true);
        expect(Object.hasOwn(snapshot?.traceGraph.threadCounterMap ?? {}, threadId)).toBe(true);
        expect(snapshot?.traceGraph.threadInstantMap[threadId as TraceThread['threadId']]).toEqual(
          [],
        );
        expect(snapshot?.traceGraph.threadCounterMap[threadId as TraceThread['threadId']]).toEqual(
          [],
        );
      }
    } finally {
      session.close();
    }
  });

  it('groups streamed thread instants and counters without mutating older owner arrays', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const processId = 'rank-a';
    const threadId = 'rank-a-thread' as TraceThread['threadId'];
    const instantUpdates = Array.from({ length: 64 }, (_, index) => ({
      processId,
      instant: {
        type: 'trace-instant',
        instantId: ('instant-' + index) as TraceInstant['instantId'],
        threadId,
        name: 'instant-' + index,
        atTimeMs: index,
        scope: 't',
      } satisfies TraceInstant,
    }));
    const counterUpdates = Array.from({ length: 64 }, (_, index) => ({
      processId,
      counter: {
        type: 'trace-counter',
        counterId: ('counter-' + index) as TraceCounter['counterId'],
        threadId,
        name: 'counter-' + index,
        atTimeMs: index,
        totalValue: index,
        series: { sample: index },
      } satisfies TraceCounter,
    }));

    session.applyChunk({
      processUpserts: [{ processId, name: processId, rankNum: 0 }],
      threadUpserts: [{ processId, thread: createThread(processId, threadId) }],
      appendInstants: instantUpdates.slice(0, 32),
      appendCounters: counterUpdates.slice(0, 32),
    });
    const originalSnapshot = session.publishSnapshot();

    session.applyChunk({
      appendInstants: instantUpdates.slice(32),
      appendCounters: counterUpdates.slice(32),
    });
    const updatedSnapshot = session.publishSnapshot();

    const originalProcess = originalSnapshot?.traceDataset.processes[0];
    const updatedProcess = updatedSnapshot?.traceDataset.processes[0];

    expect(originalProcess?.threadInstantMap[threadId]).toHaveLength(32);
    expect(originalProcess?.threadCounterMap[threadId]).toHaveLength(32);
    expect(updatedProcess?.threadInstantMap[threadId]?.map((instant) => instant.instantId)).toEqual(
      instantUpdates.map(({ instant }) => instant.instantId),
    );
    expect(updatedProcess?.threadCounterMap[threadId]?.map((counter) => counter.counterId)).toEqual(
      counterUpdates.map(({ counter }) => counter.counterId),
    );
  });

  it('publishes local and cross process dependencies with listeners', async () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const listener = vi.fn();
    const processA = 'rank-a';
    const processB = 'rank-b';
    const streamA = `${processA}-thread`;
    const streamB = `${processB}-thread`;
    session.subscribe(listener);

    session.applyChunk({
      processUpserts: [
        { processId: processA, name: processA, rankNum: 0 },
        { processId: processB, name: processB, rankNum: 1 },
      ],
      threadUpserts: [
        { processId: processA, thread: createThread(processA, streamA) },
        { processId: processB, thread: createThread(processB, streamB) },
      ],
      appendSpans: [
        { processId: processA, span: createSpan(processA, streamA, 'span-a', 0) },
        { processId: processA, span: createSpan(processA, streamA, 'span-b', 1) },
        { processId: processB, span: createSpan(processB, streamB, 'span-c', 2) },
      ],
      appendSameProcessDependencies: [
        {
          processId: processA,
          dependency: createSameProcessDependency('span-a', 'span-b', 'local-dep'),
        },
      ],
      appendCrossProcessDependencies: [
        createCrossProcessDependency('span-b', 'span-c', 'cross-dep'),
      ],
    });

    const snapshot = session.publishSnapshot();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(snapshot?.traceDataset.stats.dependencyCount).toBe(2);
    expect(snapshot?.traceGraph.processes[0]?.sameProcessDependencies).toBeUndefined();
    expect(
      snapshot?.traceGraph.getSameProcessDependencyRefs(snapshot.traceGraph.getProcessRefs()[0]!),
    ).toHaveLength(1);
    expect(
      Array.from(snapshot?.traceGraph.iterateVisibleCrossProcessDependencyRefs() ?? []).flatMap(
        (dependencyRef) => {
          const dependency = snapshot?.traceGraph.getDependencySource(dependencyRef);
          return dependency?.type === 'trace-cross-process-dependency' ? [dependency] : [];
        },
      ),
    ).toHaveLength(1);
  });

  it('reports retained rows after many append batches without retaining snapshot history', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const processId = 'rank-a';
    const threadId = `${processId}-thread`;
    session.applyChunk({
      processUpserts: [{ processId, name: processId }],
      threadUpserts: [{ processId, thread: createThread(processId, threadId) }],
    });

    for (let batchIndex = 0; batchIndex < 100; batchIndex += 1) {
      session.applyChunk({
        appendSpans: Array.from({ length: 10 }, (_, spanIndex) => ({
          processId,
          span: createSpan(
            processId,
            threadId,
            `span-${batchIndex}-${spanIndex}`,
            batchIndex * 10 + spanIndex,
          ),
        })),
      });
    }
    const snapshot = session.publishSnapshot();

    expect(snapshot?.traceDataset.stats.spanCount).toBe(1_000);
    expect(session.getPublishedSnapshot()).toBe(snapshot);
    expect(session.getDiagnostics()).toMatchObject({
      sequence: 1,
      processCount: 1,
      threadCount: 1,
      spanCount: 1_000,
      dependencyCount: 0,
      instantCount: 0,
      counterCount: 0,
      eventCount: 0,
      budgetState: 'within-budget',
      droppedCounts: {
        processCount: 0,
        threadCount: 0,
        spanCount: 0,
        dependencyCount: 0,
        instantCount: 0,
        counterCount: 0,
        eventCount: 0,
      },
      dirty: false,
    });
    expect(snapshot?.diagnostics).toEqual(session.getDiagnostics());
  });

  it('deterministically omits new rows after each category budget while allowing existing upserts', () => {
    const session = createTraceStreamSession({
      publishIntervalMs: 0,
      budget: {
        maxProcesses: 1,
        maxThreads: 1,
        maxSpans: 1,
        maxDependencies: 1,
        maxInstants: 1,
        maxCounters: 1,
        maxEvents: 1,
      },
    });
    const processId = 'rank-a';
    const threadId = 'rank-a-thread';

    session.applyChunk({
      processUpserts: [
        { processId, name: processId },
        { processId: 'rank-b', name: 'rank-b' },
      ],
      threadUpserts: [
        { processId, thread: createThread(processId, threadId) },
        { processId, thread: createThread(processId, 'rank-a-thread-2') },
      ],
      appendSpans: [
        { processId, span: createSpan(processId, threadId, 'span-a', 0) },
        { processId, span: createSpan(processId, threadId, 'span-b', 1) },
      ],
      appendSameProcessDependencies: [
        {
          processId,
          dependency: createSameProcessDependency('span-a', 'span-a', 'dep-a'),
        },
        {
          processId,
          dependency: createSameProcessDependency('span-a', 'span-b', 'dep-b'),
        },
      ],
      appendInstants: [
        { processId, instant: createInstant(threadId, 'instant-a') },
        { processId, instant: createInstant(threadId, 'instant-b') },
      ],
      appendCounters: [
        { processId, counter: createCounter(threadId, 'counter-a') },
        { processId, counter: createCounter(threadId, 'counter-b') },
      ],
      appendEvents: [createEvent('event-a'), createEvent('event-b')],
    });
    session.applyChunk({
      upsertSpans: [{ processId, span: createSpan(processId, threadId, 'span-a', 10) }],
    });

    const snapshot = session.publishSnapshot();
    const spanRef = snapshot?.traceGraph.getSpanRefById('span-a' as TraceSpan['spanId']) ?? null;

    expect(snapshot?.traceDataset.stats).toMatchObject({
      processCount: 1,
      spanCount: 1,
      dependencyCount: 1,
    });
    expect(
      spanRef == null
        ? null
        : snapshot?.traceGraph.getSpanDetailSource(spanRef)?.timings.default.startTimeMs,
    ).toBe(10);
    expect(session.getDiagnostics()).toMatchObject({
      budgetState: 'degraded',
      processCount: 1,
      threadCount: 1,
      spanCount: 1,
      dependencyCount: 1,
      instantCount: 1,
      counterCount: 1,
      eventCount: 1,
      droppedCounts: {
        processCount: 1,
        threadCount: 1,
        spanCount: 1,
        dependencyCount: 1,
        instantCount: 1,
        counterCount: 1,
        eventCount: 1,
      },
    });
  });

  it('keeps the latest good snapshot after the publication budget is exhausted', () => {
    const session = createTraceStreamSession({
      publishIntervalMs: 0,
      budget: { maxPublishedSnapshots: 1 },
    });
    const processId = 'rank-a';
    const threadId = 'rank-a-thread';
    session.applyChunk({
      appendSpans: [{ processId, span: createSpan(processId, threadId, 'span-a', 0) }],
    });
    const firstSnapshot = session.publishSnapshot();

    session.applyChunk({
      appendSpans: [{ processId, span: createSpan(processId, threadId, 'span-b', 1) }],
    });

    expect(session.publishSnapshot()).toBe(firstSnapshot);
    expect(session.getDiagnostics()).toMatchObject({
      sequence: 1,
      spanCount: 1,
      budgetState: 'snapshot-limit-reached',
      discardedChunkCount: 1,
      discardedOperationCount: 1,
      dirty: false,
    });
  });

  it('does not publish identical generations for chunks containing only over-budget rows', () => {
    const session = createTraceStreamSession({
      publishIntervalMs: 0,
      budget: { maxSpans: 1, maxPublishedSnapshots: 3 },
    });
    const processId = 'rank-a';
    const threadId = 'rank-a-thread';
    session.applyChunk({
      appendSpans: [{ processId, span: createSpan(processId, threadId, 'span-a', 0) }],
    });
    const firstSnapshot = session.publishSnapshot();

    session.applyChunk({
      appendSpans: [{ processId, span: createSpan(processId, threadId, 'span-b', 1) }],
    });

    expect(session.publishSnapshot()).toBe(firstSnapshot);
    expect(session.getDiagnostics()).toMatchObject({
      sequence: 1,
      spanCount: 1,
      budgetState: 'degraded',
      dirty: false,
      droppedCounts: { spanCount: 1 },
    });

    session.applyChunk({
      upsertSpans: [{ processId, span: createSpan(processId, threadId, 'span-a', 10) }],
    });
    expect(session.publishSnapshot()?.sequence).toBe(2);
  });

  it('applies the same stable-prefix budget to replacement snapshots', () => {
    const session = createTraceStreamSession({
      publishIntervalMs: 0,
      budget: { maxSpans: 1 },
    });
    const process = createProcess('rank-a', 0, [
      createSpan('rank-a', 'rank-a-thread', 'span-a', 0),
      createSpan('rank-a', 'rank-a-thread', 'span-b', 1),
    ]);

    session.applyChunk(
      createTraceStreamReplaceChunk({
        name: 'bounded replacement',
        processes: [process],
        crossProcessDependencies: [],
      }),
    );
    const snapshot = session.publishSnapshot();

    expect(snapshot?.traceGraph.getSpanRefById('span-a' as TraceSpan['spanId'])).toBeDefined();
    expect(snapshot?.traceGraph.getSpanRefById('span-b' as TraceSpan['spanId'])).toBeNull();
    expect(session.getDiagnostics()).toMatchObject({
      budgetState: 'degraded',
      spanCount: 1,
      droppedCounts: { spanCount: 1 },
    });
  });

  it('validates row and publication budgets before accepting data', () => {
    expect(() => createTraceStreamSession({ budget: { maxSpans: -1 } })).toThrow(
      'maxSpans must be a non-negative safe integer',
    );
    expect(() => createTraceStreamSession({ budget: { maxPublishedSnapshots: 0 } })).toThrow(
      'maxPublishedSnapshots must be a positive safe integer',
    );
  });
});

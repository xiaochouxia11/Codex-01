import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_TRACE_STYLE } from '../trace-style/trace-style';
import { createTraceStreamSession } from '../trace-stream-session';
import { DEFAULT_VIS_SETTINGS } from './trace-view-settings';
import { createTraceStreamEngineController } from './trace-stream-engine-controller';

import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { TraceSpan, TraceThread } from '../trace-graph/trace-types';

const STREAM_SETTINGS = {
  ...DEFAULT_VIS_SETTINGS,
  showDependencies: true,
  showCrossProcessDependencies: true,
  sameProcessDependencyMode: 'all',
  minSpanTimeMs: 0,
} satisfies TraceVisSettings;

describe('createTraceStreamEngineController', () => {
  it('retains one engine, stable refs, and mounted selection across graph generations', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const listener = vi.fn();
    const controller = createTraceStreamEngineController({
      session,
      getInputs: ({ streamSnapshot }) => ({
        traceGraph: streamSnapshot.traceGraph,
        traceStyle: DEFAULT_TRACE_STYLE,
        paths: [],
        settings: STREAM_SETTINGS,
        defaultExpandProcess: true,
      }),
    });
    controller.subscribe(listener);

    const processId = 'process-1';
    const thread = createThread(processId, 'thread-1');
    session.applyChunk({
      processUpserts: [{ processId, name: processId }],
      threadUpserts: [{ processId, thread }],
      appendSpans: [{ processId, span: createSpan(thread, 'span-1', 0) }],
    });
    const firstStreamSnapshot = session.publishSnapshot();
    const firstControllerSnapshot = controller.getSnapshot();
    expect(controller.getSnapshot()).toBe(firstControllerSnapshot);
    const engine = firstControllerSnapshot.engine;
    const selectedSpanRef = firstStreamSnapshot?.traceGraph.getSpanRefById(
      'span-1' as TraceSpan['spanId'],
    );
    if (!engine || selectedSpanRef == null) {
      throw new Error('Expected the first stream generation to create an engine and span ref.');
    }
    engine.dispatch({ type: 'selectSpan', spanRef: selectedSpanRef });
    const selectedControllerSnapshot = controller.getSnapshot();
    expect(selectedControllerSnapshot).not.toBe(firstControllerSnapshot);
    expect(controller.getSnapshot()).toBe(selectedControllerSnapshot);
    expect(selectedControllerSnapshot.generation).toBe(1);
    expect(selectedControllerSnapshot.engineSnapshot?.selectedSpanRefs).toEqual([selectedSpanRef]);
    const firstEngineRevision = engine.getSnapshot().revision;

    session.applyChunk({
      appendSpans: [{ processId, span: createSpan(thread, 'span-2', 2) }],
    });
    session.publishSnapshot();
    const secondControllerSnapshot = controller.getSnapshot();

    expect(secondControllerSnapshot.engine).toBe(engine);
    expect(secondControllerSnapshot.generation).toBe(2);
    expect(secondControllerSnapshot.streamSequence).toBe(2);
    expect(secondControllerSnapshot.engineSnapshot?.revision).toBeGreaterThan(firstEngineRevision);
    expect(secondControllerSnapshot.engineSnapshot?.selectedSpanRefs).toEqual([selectedSpanRef]);
    expect(
      secondControllerSnapshot.engine
        ?.getSnapshot()
        .traceGraphs[0]?.getSpanRefById('span-2' as TraceSpan['spanId']),
    ).toBeDefined();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('refreshes host inputs without advancing the stream generation', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    let defaultExpandProcess = true;
    const controller = createTraceStreamEngineController({
      session,
      getInputs: ({ streamSnapshot }) => ({
        traceGraph: streamSnapshot.traceGraph,
        traceStyle: DEFAULT_TRACE_STYLE,
        paths: [],
        settings: STREAM_SETTINGS,
        defaultExpandProcess,
      }),
    });
    const processId = 'process-1';
    const thread = createThread(processId, 'thread-1');
    session.applyChunk({
      processUpserts: [{ processId, name: processId }],
      threadUpserts: [{ processId, thread }],
      appendSpans: [{ processId, span: createSpan(thread, 'span-1', 0) }],
    });
    session.publishSnapshot();

    defaultExpandProcess = false;
    const refreshed = controller.refresh();

    expect(refreshed.generation).toBe(1);
    expect(refreshed.streamSequence).toBe(1);
    expect(refreshed.engine).toBe(controller.getEngine());
  });

  it('detaches idempotently without closing the caller-owned session', () => {
    const session = createTraceStreamSession({ publishIntervalMs: 0 });
    const controller = createTraceStreamEngineController({
      session,
      getInputs: ({ streamSnapshot }) => ({
        traceGraph: streamSnapshot.traceGraph,
        traceStyle: DEFAULT_TRACE_STYLE,
        paths: [],
        settings: STREAM_SETTINGS,
        defaultExpandProcess: true,
      }),
    });

    controller.close();
    controller.close();
    session.applyChunk({ processUpserts: [{ processId: 'process-1', name: 'process-1' }] });

    expect(session.publishSnapshot()?.sequence).toBe(1);
    expect(controller.getSnapshot()).toMatchObject({
      generation: 0,
      streamSequence: null,
      engine: null,
    });
    expect(() => controller.refresh()).toThrow('already been closed');
  });
});

/** Creates one minimal streamed thread. */
function createThread(processId: string, threadId: string): TraceThread {
  return {
    type: 'trace-thread',
    name: threadId,
    threadId: threadId as TraceThread['threadId'],
    processId,
  };
}

/** Creates one minimal streamed span. */
function createSpan(thread: TraceThread, spanId: string, startTimeMs: number): TraceSpan {
  return {
    type: 'trace-span',
    spanId: spanId as TraceSpan['spanId'],
    threadId: thread.threadId,
    processName: thread.processId,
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

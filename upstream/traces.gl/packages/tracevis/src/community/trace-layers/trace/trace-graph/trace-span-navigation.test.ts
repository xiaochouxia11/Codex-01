import { describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import { TraceGraph } from './trace-graph';
import { createRuntimeTraceGraph } from './trace-graph-test-fixtures';
import { getRequiredSpanRef } from './trace-graph-test-utils';
import {
  getCrossProcessEndpointNavigation,
  getSameNameNavigation,
  getThreadNavigation,
} from './trace-span-navigation';

import type {
  TraceCrossProcessEndpoint,
  TraceCrossProcessEndpointId,
  TraceProcess,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from './trace-types';

function createTestTraceGraph(
  traceGraph: Parameters<typeof createRuntimeTraceGraph>[0],
  options?: Parameters<typeof createRuntimeTraceGraph>[1],
): TraceGraph {
  return createRuntimeTraceGraph(traceGraph, options);
}

describe('getThreadNavigation', () => {
  it('returns previous and next spans ordered by stream timing', () => {
    const threadId = 'stream-1' as TraceThreadId;
    const thread: TraceThread = {
      type: 'trace-thread',
      name: 'main-stream',
      threadId,
      processId: 'rank-1',
    };
    const spans: TraceSpan[] = [
      createBlock({
        spanId: 'later' as TraceSpanId,
        threadId,
        startTimeMs: 20,
        endTimeMs: 25,
      }),
      createBlock({
        spanId: 'earlier' as TraceSpanId,
        threadId,
        startTimeMs: 10,
        endTimeMs: 12,
      }),
      createBlock({
        spanId: 'selected' as TraceSpanId,
        threadId,
        startTimeMs: 15,
        endTimeMs: 16,
      }),
    ];
    const process: TraceProcess = {
      type: 'trace-process',
      processId: 'rank-1',
      name: 'rank-1',
      rankNum: 3,
      stepNum: 0,
      threads: [thread],
      threadMap: { [threadId]: thread },
      spans,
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
    const sourceTraceGraph = buildJSONTrace([process], [], { name: 'stream-navigation' });
    const traceGraph = createTestTraceGraph(sourceTraceGraph);

    expect(getThreadNavigation(getRequiredSpanRef(traceGraph, spans[2]!), traceGraph)).toEqual({
      previousSpanRef: getRequiredSpanRef(traceGraph, spans[1]!),
      nextSpanRef: getRequiredSpanRef(traceGraph, spans[0]!),
      previousSpanId: 'earlier',
      nextSpanId: 'later',
      streamName: 'main-stream',
      positionLabel: '2 / 3',
      rankNum: 3,
    });
  });

  it('returns the empty state when the span is not in the graph', () => {
    const sourceTraceGraph = buildJSONTrace([], [], { name: 'empty-stream-navigation' });
    const traceGraph = createTestTraceGraph(sourceTraceGraph);
    expect(getThreadNavigation(0 as never, traceGraph)).toEqual({
      previousSpanRef: null,
      nextSpanRef: null,
      previousSpanId: null,
      nextSpanId: null,
      streamName: null,
      positionLabel: null,
      rankNum: null,
    });
  });

  it('uses exact thread rows instead of scanning every process span', () => {
    const threadId = 'stream-1' as TraceThreadId;
    const thread: TraceThread = {
      type: 'trace-thread',
      name: 'main-stream',
      threadId,
      processId: 'rank-1',
    };
    const spans: TraceSpan[] = [
      createBlock({
        spanId: 'selected' as TraceSpanId,
        threadId,
        startTimeMs: 15,
        endTimeMs: 16,
      }),
      createBlock({
        spanId: 'later' as TraceSpanId,
        threadId,
        startTimeMs: 20,
        endTimeMs: 25,
      }),
    ];
    const process: TraceProcess = {
      type: 'trace-process',
      processId: 'rank-1',
      name: 'rank-1',
      rankNum: 3,
      stepNum: 0,
      threads: [thread],
      threadMap: { [threadId]: thread },
      spans,
      spanMap: Object.fromEntries(spans.map((candidate) => [candidate.spanId, candidate])),
      instants: [],
      instantMap: {},
      threadInstantMap: {},
      counters: [],
      counterMap: {},
      threadCounterMap: {},
      sameProcessDependencies: [],
      remoteDependencies: [],
    };
    const sourceTraceGraph = buildJSONTrace([process], [], {
      name: 'stream-navigation-no-process-spans',
    });
    const traceGraph = createTestTraceGraph(sourceTraceGraph);
    const getProcessSpanRefsSpy = vi.spyOn(traceGraph, 'iterateVisibleSpanRefsByProcess');

    expect(
      getThreadNavigation(getRequiredSpanRef(traceGraph, spans[0]!), traceGraph),
    ).toMatchObject({
      nextSpanRef: getRequiredSpanRef(traceGraph, spans[1]!),
      nextSpanId: 'later',
      previousSpanRef: null,
      previousSpanId: null,
      positionLabel: '1 / 2',
    });

    expect(getProcessSpanRefsSpy).not.toHaveBeenCalled();
    getProcessSpanRefsSpy.mockRestore();
  });
});

describe('getSameNameNavigation', () => {
  it('navigates exact case-sensitive name matches in graph search order', () => {
    const endpointId = 'same-name-navigation' as TraceCrossProcessEndpointId;
    const prefixOnly = createCommunicationProcess({
      endpointId,
      name: 'Exact Target extended',
      rankNum: 0,
      spanId: 'prefix-only',
      startTimeMs: 10,
    });
    const previous = createCommunicationProcess({
      endpointId,
      name: 'Exact Target',
      rankNum: 1,
      spanId: 'previous-exact-match',
      startTimeMs: 20,
    });
    const differentCase = createCommunicationProcess({
      endpointId,
      name: 'exact target',
      rankNum: 2,
      spanId: 'different-case',
      startTimeMs: 30,
    });
    const selected = createCommunicationProcess({
      endpointId,
      name: 'Exact Target',
      rankNum: 3,
      spanId: 'selected-exact-match',
      startTimeMs: 40,
    });
    const next = createCommunicationProcess({
      endpointId,
      name: 'Exact Target',
      rankNum: 4,
      spanId: 'next-exact-match',
      startTimeMs: 50,
    });
    const traceGraph = createTestTraceGraph(
      buildJSONTrace([prefixOnly, previous, differentCase, selected, next], [], {
        name: 'exact-same-name-navigation',
      }),
    );

    expect(
      getSameNameNavigation(getRequiredSpanRef(traceGraph, selected.spans[0]!), traceGraph),
    ).toEqual({
      previousSpanRef: getRequiredSpanRef(traceGraph, previous.spans[0]!),
      nextSpanRef: getRequiredSpanRef(traceGraph, next.spans[0]!),
      spanName: 'Exact Target',
      positionLabel: '2',
    });
  });

  it('includes filtered exact-name matches when resolving adjacent graph spans', () => {
    const endpointId = 'filtered-same-name-navigation' as TraceCrossProcessEndpointId;
    const previous = createCommunicationProcess({
      endpointId,
      name: 'Filtered Target',
      rankNum: 1,
      spanId: 'previous-filtered-match',
      startTimeMs: 10,
    });
    const selected = createCommunicationProcess({
      endpointId,
      name: 'Filtered Target',
      rankNum: 2,
      spanId: 'selected-filtered-match',
      startTimeMs: 20,
    });
    const next = createCommunicationProcess({
      endpointId,
      name: 'Filtered Target',
      rankNum: 3,
      spanId: 'next-filtered-match',
      startTimeMs: 30,
    });
    const traceGraph = createTestTraceGraph(
      buildJSONTrace([previous, selected, next], [], { name: 'filtered-same-name-navigation' }),
      { spanFilters: ['Filtered Target'] },
    );
    const previousSpanRef = getRequiredSpanRef(traceGraph, previous.spans[0]!);
    const selectedSpanRef = getRequiredSpanRef(traceGraph, selected.spans[0]!);
    const nextSpanRef = getRequiredSpanRef(traceGraph, next.spans[0]!);

    expect(traceGraph.spanIsFiltered(previousSpanRef)).toBe(true);
    expect(traceGraph.spanIsFiltered(selectedSpanRef)).toBe(true);
    expect(traceGraph.spanIsFiltered(nextSpanRef)).toBe(true);
    expect(getSameNameNavigation(selectedSpanRef, traceGraph)).toEqual({
      previousSpanRef,
      nextSpanRef,
      spanName: 'Filtered Target',
      positionLabel: '2',
    });
  });

  it('uses chunk exact-name search when the runtime omits a dense span-ref list', () => {
    const endpointId = 'chunk-same-name-navigation' as TraceCrossProcessEndpointId;
    const noise = createCommunicationProcess({
      endpointId,
      name: 'Unrelated Span',
      rankNum: 0,
      spanId: 'unrelated-chunk-span',
      startTimeMs: 5,
    });
    const selected = createCommunicationProcess({
      endpointId,
      name: 'Chunk Target',
      rankNum: 1,
      spanId: 'selected-chunk-match',
      startTimeMs: 10,
    });
    const next = createCommunicationProcess({
      endpointId,
      name: 'Chunk Target',
      rankNum: 2,
      spanId: 'next-chunk-match',
      startTimeMs: 20,
    });
    const traceGraph = createTestTraceGraph(
      buildJSONTrace([noise, selected, next], [], { name: 'chunk-same-name-navigation' }),
    );
    const noiseSpanRef = getRequiredSpanRef(traceGraph, noise.spans[0]!);
    const selectedSpanRef = getRequiredSpanRef(traceGraph, selected.spans[0]!);
    const nextSpanRef = getRequiredSpanRef(traceGraph, next.spans[0]!);
    Object.defineProperty(traceGraph, 'spanRefs', { value: undefined });
    const getSpanNameSpy = vi.spyOn(traceGraph, 'getSpanName');

    expect(getSameNameNavigation(selectedSpanRef, traceGraph)).toMatchObject({
      nextSpanRef,
      spanName: 'Chunk Target',
      positionLabel: '1',
    });
    expect(getSpanNameSpy.mock.calls).not.toContainEqual([noiseSpanRef]);
  });

  it('returns the empty state when the selected span is not in the graph', () => {
    const traceGraph = createTestTraceGraph(
      buildJSONTrace([], [], { name: 'empty-same-name-navigation' }),
    );

    expect(getSameNameNavigation(0 as never, traceGraph)).toEqual({
      previousSpanRef: null,
      nextSpanRef: null,
      spanName: null,
      positionLabel: null,
    });
  });
});

describe('getCrossProcessEndpointNavigation', () => {
  it('navigates loaded endpoint-group matches in rank order without relying on names', () => {
    const endpointId = 'comm-group(group-a:42)' as TraceCrossProcessEndpointId;
    const previous = createCommunicationProcess({
      endpointId,
      name: 'rank-specific-split-a',
      rankNum: 1,
      spanId: 'previous-comm',
      startTimeMs: 20,
      endpointCount: 2,
    });
    const selected = createCommunicationProcess({
      endpointId,
      name: 'rank-specific-split-b',
      rankNum: 3,
      spanId: 'selected-comm',
      startTimeMs: 15,
    });
    const next = createCommunicationProcess({
      endpointId,
      name: 'rank-specific-split-c',
      rankNum: 7,
      spanId: 'next-comm',
      startTimeMs: 10,
    });
    const sameSeqnoDifferentGroup = createCommunicationProcess({
      endpointId: 'comm-group(group-b:42)' as TraceCrossProcessEndpointId,
      name: 'different-group',
      rankNum: 2,
      spanId: 'different-group-comm',
      startTimeMs: 12,
    });
    const sourceTraceGraph = buildJSONTrace(
      [previous, selected, next, sameSeqnoDifferentGroup],
      [],
      { name: 'endpoint-navigation' },
    );
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {
      spanFilters: ['rank-specific-split-a'],
    });
    const selectedSpanRef = getRequiredSpanRef(traceGraph, selected.spans[0]!);
    const previousSpanRef = getRequiredSpanRef(traceGraph, previous.spans[0]!);
    const nextSpanRef = getRequiredSpanRef(traceGraph, next.spans[0]!);

    expect(getCrossProcessEndpointNavigation(selectedSpanRef, traceGraph)).toEqual({
      previousSpanRef,
      nextSpanRef,
      matchingSpanRefs: [previousSpanRef, selectedSpanRef, nextSpanRef],
      endpointId,
      positionLabel: '2 / 3',
    });
  });

  it('returns the empty state for a span without a cross-process endpoint id', () => {
    const sourceTraceGraph = buildJSONTrace([], [], { name: 'empty-endpoint-navigation' });
    const traceGraph = createTestTraceGraph(sourceTraceGraph);

    expect(getCrossProcessEndpointNavigation(0 as never, traceGraph)).toEqual({
      previousSpanRef: null,
      nextSpanRef: null,
      matchingSpanRefs: [],
      endpointId: null,
      positionLabel: null,
    });
  });
});

function createBlock(params: {
  spanId: TraceSpanId;
  threadId: TraceThreadId;
  startTimeMs: number;
  endTimeMs: number;
}): TraceSpan {
  return {
    type: 'trace-span',
    spanId: params.spanId,
    threadId: params.threadId,
    processName: 'rank-1',
    name: String(params.spanId),
    keywords: [],
    primaryTimingKey: 'default',
    timings: {
      default: {
        status: 'finished',
        startTimeMs: params.startTimeMs,
        endTimeMs: params.endTimeMs,
        durationMs: params.endTimeMs - params.startTimeMs,
        durationMsAsString: `${params.endTimeMs - params.startTimeMs}ms`,
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
}

/**
 * Builds one process with a communication span whose endpoint group can be matched across ranks.
 */
function createCommunicationProcess(params: {
  endpointId: TraceCrossProcessEndpointId;
  name: string;
  rankNum: number;
  spanId: string;
  startTimeMs: number;
  endpointCount?: number;
}): TraceProcess {
  const processId = `rank-${params.rankNum}`;
  const threadId = `${processId}:stream-1` as TraceThreadId;
  const spanId = params.spanId as TraceSpanId;
  const endpointCount = params.endpointCount ?? 1;
  const endpoints: TraceCrossProcessEndpoint[] = Array.from(
    { length: endpointCount },
    (_, endpointIndex) => ({
      type: 'cross-process-dependency-endpoint',
      endpointId: params.endpointId,
      spanId,
      startRankNum: params.rankNum,
      endRankNum: params.rankNum + endpointIndex + 10,
      waitTimeMs: 0,
      waiting: false,
      waitNotFinished: false,
    }),
  );
  const span: TraceSpan = {
    ...createBlock({
      spanId,
      threadId,
      startTimeMs: params.startTimeMs,
      endTimeMs: params.startTimeMs + 1,
    }),
    processName: processId,
    name: params.name,
    crossProcessEndpointId: params.endpointId,
    crossProcessDependencyEndpoints: endpoints,
  };
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'main-stream',
    threadId,
    processId,
  };

  return {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: params.rankNum,
    stepNum: 0,
    threads: [thread],
    threadMap: { [threadId]: thread },
    spans: [span],
    spanMap: { [spanId]: span },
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

import { describe, expect, it, vi } from 'vitest';

import {
  buildJSONTrace,
  DEFAULT_TRACE_STYLE,
  materializeJSONTrace,
  TraceGraph,
} from '../../../../../trace';
import { createRuntimeTraceGraph } from '../../../../../trace/trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../../../../../trace/trace-graph/trace-graph-test-utils';
import { buildTraceSpanCardConfiguration } from './trace-span-card-configuration';

import type {
  JSONTrace,
  TraceDependencyId,
  TraceProcess,
  TraceSameProcessDependency,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
  TraceVisSettings,
} from '../../../../../trace';

function createTestTraceGraph(
  traceGraph: Parameters<typeof createRuntimeTraceGraph>[0],
  options?: Parameters<typeof createRuntimeTraceGraph>[1],
): TraceGraph {
  return createRuntimeTraceGraph(traceGraph, options);
}

describe('buildTraceSpanCardConfiguration', () => {
  it('preserves custom source fields without interpreting them as communication metadata', () => {
    const userData = Object.freeze({
      custom_identifier: 'item-1',
      'transfer.label': 'copy',
      'transfer.bytes': 2048,
    });
    const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph({ userData });
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});
    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.operation).toBe('');
    expect(configuration.topology).toBe('');
    expect(configuration.hasCommBytes).toBe(false);
    expect(configuration.tabAvailability['cross-rank']).toBe(false);
    for (const [key, value] of Object.entries(userData)) {
      expect(configuration.userDataRows).toContainEqual({
        key,
        value: String(value),
        isPresentInSourcePayload: true,
      });
    }
    expect(Object.keys(userData)).toEqual([
      'custom_identifier',
      'transfer.label',
      'transfer.bytes',
    ]);
  });

  it('uses one exact-span lookup for caller-prepared communication metadata', () => {
    const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph();
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});
    const spanRef = getRequiredSpanRef(traceGraph, span);
    const communication = Object.freeze({
      operation: 'copy (display text)',
      topology: 'direct',
      recvBytes: 0,
      sendBytes: 2048,
    });
    const getSpanCommunicationDetails = vi.fn(() => communication);
    const getDependencySource = vi.spyOn(traceGraph, 'getDependencySource');
    const configuration = buildTraceSpanCardConfiguration({
      spanRef,
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
      tabOptions: { getSpanCommunicationDetails },
    });

    expect(getSpanCommunicationDetails).toHaveBeenCalledExactlyOnceWith({ spanRef, traceGraph });
    expect(getDependencySource).not.toHaveBeenCalled();
    expect(configuration).toMatchObject({ ...communication, hasCommBytes: true });
    expect(configuration.tabAvailability['cross-rank']).toBe(true);
  });

  it.each([null, undefined])(
    'leaves communication hidden when its lookup returns %s',
    (details) => {
      const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph();
      const traceGraph = createTestTraceGraph(sourceTraceGraph, {});
      const configuration = buildTraceSpanCardConfiguration({
        spanRef: getRequiredSpanRef(traceGraph, span),
        traceGraph,
        traceLabels: DEFAULT_TRACE_STYLE.labels,
        traceSettings: {} as TraceVisSettings,
        tabOptions: { getSpanCommunicationDetails: () => details },
      });

      expect(configuration.hasCommBytes).toBe(false);
      expect(configuration.operation).toBe('');
      expect(configuration.tabAvailability['cross-rank']).toBe(false);
    },
  );

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'ignores invalid caller-provided byte counts: %s',
    (bytes) => {
      const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph();
      const traceGraph = createTestTraceGraph(sourceTraceGraph, {});
      const configuration = buildTraceSpanCardConfiguration({
        spanRef: getRequiredSpanRef(traceGraph, span),
        traceGraph,
        traceLabels: DEFAULT_TRACE_STYLE.labels,
        traceSettings: {} as TraceVisSettings,
        tabOptions: {
          getSpanCommunicationDetails: () => ({ recvBytes: bytes, sendBytes: bytes }),
        },
      });

      expect(configuration.recvBytes).toBeUndefined();
      expect(configuration.sendBytes).toBeUndefined();
      expect(configuration.hasCommBytes).toBe(false);
      expect(configuration.tabAvailability['cross-rank']).toBe(false);
    },
  );

  it('defers inactive dependency directions until their tab data is read', () => {
    const { span, traceGraph: sourceTraceGraph } = createConfiguredTraceGraph();
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});
    const getDependencySourceSpy = vi.spyOn(traceGraph, 'getDependencySource');

    const configuration = buildTraceSpanCardConfiguration({
      traceGraph,
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(getDependencySourceSpy).not.toHaveBeenCalled();
    expect(configuration.inDependencies).toHaveLength(1);
    expect(getDependencySourceSpy).toHaveBeenCalledTimes(1);
    expect(configuration.outDependencies).toHaveLength(1);
    expect(getDependencySourceSpy).toHaveBeenCalledTimes(2);
  });

  it('derives tab availability in the configured tab order', () => {
    const { span, traceGraph } = createConfiguredTraceGraph();

    const configuration = buildTraceSpanCardConfiguration({
      traceGraph: createTestTraceGraph(traceGraph, {}),
      spanRef: getRequiredSpanRef(createTestTraceGraph(traceGraph, {}), span),
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: { traceRunSummaryAggregationKey: 'latest' } as TraceVisSettings,
      interactive: true,
      tabOptions: {
        dependencyLabel: 'Parents',
        showChildren: true,
        dependencyMetric: 'duration',
      },
    });

    expect(configuration.availableTabs).toEqual([
      'all',
      'dependencies',
      'children',
      'histogram',
      'timings',
      'span-data',
    ]);
    expect(configuration.tabAvailability['all']).toBe(true);
    expect(configuration.tabAvailability['dependencies']).toBe(true);
    expect(configuration.tabAvailability['children']).toBe(true);
    expect(configuration.tabAvailability['histogram']).toBe(true);
    expect(configuration.tabAvailability['timings']).toBe(true);
    expect(configuration.tabAvailability['span-data']).toBe(true);
    expect(configuration.activeTimingKey).toBe('latest');
    expect(configuration.highlightedTimingColumnIndex).toBe(
      configuration.spanTimings?.timingKeys.indexOf('latest'),
    );
    expect(configuration.spanTimings?.durationCv).toBe('0.8');
    expect(configuration.spanTimings?.variance).toBe('1600000000');
  });

  it('keeps data tabs visible when alwaysShowAll is enabled', () => {
    const { span, traceGraph } = createConfiguredTraceGraph();
    const traceGraphOptions = {
      ...DEFAULT_TRACE_STYLE.labels,
      processLabel: 'Process',
      spanLabel: 'Span',
    };

    const defaultOptionsConfiguration = buildTraceSpanCardConfiguration({
      traceGraph: createTestTraceGraph(traceGraph, {}),
      spanRef: getRequiredSpanRef(createTestTraceGraph(traceGraph, {}), span),
      traceLabels: traceGraphOptions,
      traceSettings: { traceRunSummaryAggregationKey: 'latest' } as TraceVisSettings,
      interactive: true,
      tabOptions: {
        dependencyLabel: 'Parents',
        showChildren: false,
      },
    });
    const deprecatedOptionsConfiguration = buildTraceSpanCardConfiguration({
      traceGraph: createTestTraceGraph(traceGraph, {}),
      spanRef: getRequiredSpanRef(createTestTraceGraph(traceGraph, {}), span),
      traceLabels: traceGraphOptions,
      traceSettings: { traceRunSummaryAggregationKey: 'latest' } as TraceVisSettings,
      interactive: true,
      tabOptions: {
        dependencyLabel: 'Parents',
        allDependencyLabel: 'All Parents',
        alwaysShowAll: true,
        showChildren: false,
      },
    });

    expect(deprecatedOptionsConfiguration.tabOptions.dependencyLabel).toBe('Parents');
    expect(deprecatedOptionsConfiguration.tabOptions.allDependencyLabel).toBe('All Parents');
    expect(deprecatedOptionsConfiguration.tabOptions.alwaysShowAll).toBe(true);
    expect(defaultOptionsConfiguration.availableTabs).toEqual([
      'dependencies',
      'histogram',
      'timings',
      'span-data',
    ]);
    expect(deprecatedOptionsConfiguration.availableTabs).toEqual([
      'dependencies',
      'histogram',
      'timings',
      'span-data',
    ]);
  });

  it('keeps empty data tabs visible when alwaysShowAll is enabled', () => {
    const traceGraphOptions = {
      ...DEFAULT_TRACE_STYLE.labels,
      processLabel: 'Process',
      spanLabel: 'Span',
    };
    const { span, traceGraph } = createLeafTraceGraph();
    const graph = createTestTraceGraph(traceGraph, {});
    const configuration = buildTraceSpanCardConfiguration({
      traceGraph: graph,
      spanRef: getRequiredSpanRef(graph, span),
      traceLabels: traceGraphOptions,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
      tabOptions: {
        dependencyLabel: 'Parents',
        alwaysShowAll: true,
        showChildren: false,
      },
    });

    expect(configuration.histogramSpecs).toEqual([]);
    expect(configuration.spanTimings).toBeNull();
    expect(configuration.tabAvailability['histogram']).toBe(true);
    expect(configuration.tabAvailability['timings']).toBe(true);
    expect(configuration.tabAvailability['span-data']).toBe(true);
    expect(configuration.availableTabs).toEqual([
      'dependencies',
      'histogram',
      'timings',
      'span-data',
    ]);
  });

  it('prefers mean timings for aggregated duration summaries and duration-column defaults', () => {
    const { span, traceGraph: sourceTraceGraph } = createConfiguredTraceGraph();
    span.timings.envelope = createTiming(8, 52);
    span.timings.mean = createTiming(12, 17);
    span.timings.p50 = createTiming(13, 19);
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});

    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });
    expect(configuration.aggregatedDurationSummary).toMatchObject({
      envelopeTiming: expect.objectContaining({
        durationMs: 44,
        durationMsAsString: '44 ms',
      }),
      representativeTiming: expect.objectContaining({
        durationMs: 5,
        durationMsAsString: '5 ms',
      }),
      representativeTimingKey: 'mean',
    });
    expect(configuration.defaultDependencyDurationTimingKeys).toEqual(['envelope', 'mean']);
  });

  it('falls back to p50 for aggregated duration summaries when mean is unavailable', () => {
    const { span, traceGraph: sourceTraceGraph } = createConfiguredTraceGraph();
    span.timings.envelope = createTiming(8, 52);
    span.timings.p50 = createTiming(13, 19);
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});

    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.aggregatedDurationSummary).toMatchObject({
      envelopeTiming: expect.objectContaining({
        durationMs: 44,
        durationMsAsString: '44 ms',
      }),
      representativeTiming: expect.objectContaining({
        durationMs: 6,
        durationMsAsString: '6 ms',
      }),
      representativeTimingKey: 'p50',
    });
    expect(configuration.defaultDependencyDurationTimingKeys).toEqual(['envelope', 'p50']);
  });

  it('leaves the aggregated representative duration empty when mean and p50 are unavailable', () => {
    const { span, traceGraph: sourceTraceGraph } = createConfiguredTraceGraph();
    span.timings.envelope = createTiming(8, 52);
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});

    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.aggregatedDurationSummary).toMatchObject({
      envelopeTiming: expect.objectContaining({
        durationMs: 44,
        durationMsAsString: '44 ms',
      }),
      representativeTiming: null,
      representativeTimingKey: null,
    });
  });

  it('builds unfiltered dependency rows without graph-wide projection', () => {
    const { span, traceGraph: sourceTraceGraph } = createConfiguredTraceGraph();
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});
    const spanRef = getRequiredSpanRef(traceGraph, span);

    const configuration = buildTraceSpanCardConfiguration({
      spanRef,
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: false,
    });

    expect(configuration.inDependencies.map((entry) => entry.dependency.dependencyId)).toEqual([
      'dep-parent',
    ]);
    expect(configuration.fullInDependencies.map((entry) => entry.dependency.dependencyId)).toEqual([
      'dep-parent',
    ]);
  });

  it('derives aggregated span labels and summary timing from aggregate metadata', () => {
    const { span, traceGraph } = createConfiguredTraceGraph();

    const configuration = buildTraceSpanCardConfiguration({
      traceGraph: createTestTraceGraph(traceGraph, {}),
      spanRef: getRequiredSpanRef(createTestTraceGraph(traceGraph, {}), span),
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: { traceRunSummaryAggregationKey: 'latest' } as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.isAggregatedSpan).toBe(true);
    expect(configuration.aggregateParticipantsLabel).toBe('(2 source spans)');
    expect(configuration.blockTiming.startTimeMs).toBe(span.timings.latest!.startTimeMs);
    expect(configuration.relativeStartTimeMs).toBe(
      span.timings.latest!.startTimeMs - materializeJSONTrace(traceGraph).minTimeMs,
    );
  });

  it('keeps the dependencies tab available even when a span has no dependencies', () => {
    const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph();
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});

    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.hasDependencyTab).toBe(false);
    expect(configuration.tabAvailability['dependencies']).toBe(true);
    expect(configuration.availableTabs).toEqual(['dependencies', 'span-data']);
  });

  it('shows clean, semantically ordered Arrow span fields in the span data tab', () => {
    const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph();
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});

    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.tabAvailability['span-data']).toBe(true);
    expect(configuration.userDataRows).toContainEqual({
      key: 'internal_span_id',
      value: 'leaf',
      isPresentInSourcePayload: false,
    });
    expect(configuration.userDataRows).toContainEqual({
      key: 'name',
      value: 'leaf',
      isPresentInSourcePayload: false,
    });
    expect(configuration.userDataRows).toContainEqual({
      key: 'duration_ms',
      value: '1',
      isPresentInSourcePayload: false,
    });
    expect(configuration.userDataRows.slice(0, 2).map((row) => row.key)).toEqual([
      'name',
      'internal_span_id',
    ]);
    expect(configuration.userDataRows.map((row) => row.key)).not.toContain('span_id');
    expect(configuration.userDataRows.map((row) => row.key)).not.toContain('process_ref');
    expect(configuration.userDataRows.map((row) => row.key)).not.toContain('thread_ref');
    expect(configuration.userDataRows.map((row) => row.key)).not.toContain('layout_top_y');
    expect(configuration.userDataRows.map((row) => row.key)).not.toContain('layout_height');
    expect(configuration.userDataRows.map((row) => row.key)).not.toContain('userDataJson');
  });

  it('distinguishes internal span identifiers from deduplicated external source identifiers', () => {
    const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph({
      userData: {
        name: 'source-span-name',
        // Synthetic signed-64-bit identifier beyond Number.MAX_SAFE_INTEGER.
        span_id: 1_234_567_890_123_456_789n,
        component: 'scheduler',
        custom_label: 'source-only',
        process_ref: 123,
        dependencyRefs: [456],
        userDataJson: '{"duplicate":true}',
        layout_top_y: 789,
      },
    });
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});

    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.userDataRows.filter((row) => row.key === 'name')).toEqual([
      {
        key: 'name',
        value: 'source-span-name',
        isPresentInSourcePayload: true,
      },
    ]);
    expect(configuration.userDataRows.filter((row) => row.key === 'internal_span_id')).toEqual([
      {
        key: 'internal_span_id',
        value: 'leaf',
        isPresentInSourcePayload: false,
      },
    ]);
    expect(configuration.userDataRows.filter((row) => row.key === 'external_span_id')).toEqual([
      {
        key: 'external_span_id',
        value: '1234567890123456789',
        isPresentInSourcePayload: true,
      },
    ]);
    expect(configuration.userDataRows.map((row) => row.key)).not.toContain('span_id');
    expect(configuration.userDataRows).toContainEqual({
      key: 'custom_label',
      value: 'source-only',
      isPresentInSourcePayload: true,
    });
    expect(configuration.userDataRows.map((row) => row.key)).not.toEqual(
      expect.arrayContaining(['process_ref', 'dependencyRefs', 'userDataJson', 'layout_top_y']),
    );
  });

  it('reads the span source from the Arrow span table', () => {
    const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph({
      userData: { source: 'worker-trace.json' },
    });
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});

    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.spanSource).toBe('worker-trace.json');
    expect(configuration.headerMetadata).toEqual({
      label: 'SOURCE',
      value: 'worker-trace.json',
    });
  });

  it('preserves full source paths for interactive cards while formatting static hover cards', () => {
    const sourcePath = '/workspace/project/module/worker-trace.json';
    const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph({
      userData: { source: sourcePath },
    });
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});
    const formatSpanSource = (source: string) => `…/${source.split('/').slice(-2).join('/')}`;
    const spanRef = getRequiredSpanRef(traceGraph, span);

    const interactiveConfiguration = buildTraceSpanCardConfiguration({
      spanRef,
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
      tabOptions: { formatSpanSource },
    });
    const staticConfiguration = buildTraceSpanCardConfiguration({
      spanRef,
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: false,
      tabOptions: { formatSpanSource },
    });

    expect(interactiveConfiguration.headerMetadata).toEqual({
      label: 'SOURCE',
      value: sourcePath,
    });
    expect(staticConfiguration.headerMetadata).toEqual({
      label: 'SOURCE',
      value: '…/module/worker-trace.json',
    });
  });

  it('prefers component metadata over source in the compact header slot', () => {
    const { span, traceGraph: sourceTraceGraph } = createLeafTraceGraph({
      userData: { component: 'scheduler', source: 'worker-trace.json' },
    });
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {});

    const configuration = buildTraceSpanCardConfiguration({
      spanRef: getRequiredSpanRef(traceGraph, span),
      traceGraph,
      traceLabels: DEFAULT_TRACE_STYLE.labels,
      traceSettings: {} as TraceVisSettings,
      interactive: true,
    });

    expect(configuration.headerMetadata).toEqual({
      label: 'COMPONENT',
      value: 'scheduler',
    });
  });
});

/** Builds a synthetic graph with two chosen microsecond durations and population statistics. */
function createConfiguredTraceGraph(): {
  span: TraceSpan;
  traceGraph: JSONTrace;
} {
  const durationLowerUs = 10_000;
  const durationUpperUs = 90_000;
  const durationMeanUs = (durationLowerUs + durationUpperUs) / 2;
  const durationDeviationUs = (durationUpperUs - durationLowerUs) / 2;
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };
  const parentBlock = createBlock({
    spanId: 'parent',
    threadId: thread.threadId,
    processName: processId,
    name: 'parent',
    startTimeMs: 0,
    endTimeMs: 10,
  });
  const currentBlock = createBlock({
    spanId: 'current',
    threadId: thread.threadId,
    processName: processId,
    name: 'current',
    startTimeMs: 10,
    endTimeMs: 30,
    userData: {
      parent: {
        span_id: '123',
      },
      aggregates: {
        participants: 2,
        variance: durationDeviationUs ** 2,
        duration_cv: durationDeviationUs / durationMeanUs,
        duration_distribution_us: {
          lower_bound: durationLowerUs,
          upper_bound: durationUpperUs,
          buckets: [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
        },
        completion_distribution_us: {
          lower_bound: 10_000_000 + durationLowerUs,
          upper_bound: 10_000_000 + durationUpperUs,
          buckets: [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
        },
      },
    },
    timings: {
      default: {
        status: 'finished',
        startTimeMs: 10,
        endTimeMs: 30,
        durationMs: 20,
        durationMsAsString: '20ms',
      },
      latest: {
        status: 'finished',
        startTimeMs: 12,
        endTimeMs: 42,
        durationMs: 30,
        durationMsAsString: '30ms',
      },
    },
  });
  const childBlock = createBlock({
    spanId: 'child',
    threadId: thread.threadId,
    processName: processId,
    name: 'child',
    startTimeMs: 32,
    endTimeMs: 48,
  });
  const parentDependency = createDependency({
    dependencyId: 'dep-parent',
    startSpanId: parentBlock.spanId,
    endSpanId: currentBlock.spanId,
    keywords: ['PARENT'],
  });
  const childDependency = createDependency({
    dependencyId: 'dep-child',
    startSpanId: currentBlock.spanId,
    endSpanId: childBlock.spanId,
    keywords: ['SUBMIT'],
  });

  currentBlock.sameProcessDependencyIds = [parentDependency.dependencyId];
  childBlock.sameProcessDependencyIds = [childDependency.dependencyId];

  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [parentBlock, currentBlock, childBlock],
    spanMap: {
      [parentBlock.spanId]: parentBlock,
      [currentBlock.spanId]: currentBlock,
      [childBlock.spanId]: childBlock,
    },
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [parentDependency, childDependency],
    remoteDependencies: [],
  };

  return {
    span: currentBlock,
    traceGraph: buildJSONTrace([process], [], { name: 'trace-span-card-configuration' }),
  };
}

function createBlock(params: {
  spanId: string;
  threadId: TraceThreadId;
  processName: string;
  name: string;
  startTimeMs: number;
  endTimeMs: number;
  timings?: TraceSpan['timings'];
  userData?: Record<string, unknown>;
}): TraceSpan {
  return {
    type: 'trace-span',
    spanId: params.spanId as TraceSpanId,
    threadId: params.threadId,
    processName: params.processName,
    name: params.name,
    keywords: [],
    primaryTimingKey: 'default',
    timings: params.timings ?? {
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
    userData: params.userData,
  };
}

/** Build one finished timing fixture with a compact duration label. */
function createTiming(startTimeMs: number, endTimeMs: number): TraceSpan['timings'][string] {
  return {
    status: 'finished',
    startTimeMs,
    endTimeMs,
    durationMs: endTimeMs - startTimeMs,
    durationMsAsString: `${endTimeMs - startTimeMs}ms`,
  };
}

function createDependency(params: {
  dependencyId: string;
  startSpanId: TraceSpanId;
  endSpanId: TraceSpanId;
  keywords: string[];
}): TraceSameProcessDependency {
  return {
    type: 'trace-same-process-dependency',
    dependencyId: params.dependencyId as TraceDependencyId,
    startSpanId: params.startSpanId,
    endSpanId: params.endSpanId,
    keywords: new Set(params.keywords),
    waitMode: 'start-to-start',
    bidirectional: false,
    waitTimeMs: 0,
  };
}

function createLeafTraceGraph(params?: { userData?: Record<string, unknown> }): {
  span: TraceSpan;
  traceGraph: JSONTrace;
} {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };
  const span = createBlock({
    spanId: 'leaf',
    threadId: thread.threadId,
    processName: processId,
    name: 'leaf',
    startTimeMs: 0,
    endTimeMs: 1,
    userData: params?.userData,
  });
  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [span],
    spanMap: { [span.spanId]: span },
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  };

  return {
    span,
    traceGraph: buildJSONTrace([process], [], { name: 'trace-span-card-configuration-leaf' }),
  };
}

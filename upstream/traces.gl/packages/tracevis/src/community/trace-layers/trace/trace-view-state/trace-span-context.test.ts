import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import { createRuntimeTraceGraph } from '../trace-graph/trace-graph-test-fixtures';
import {
  buildTraceSpanContext,
  formatTraceSpanInvestigationPrompt,
  MAX_TRACE_SPAN_CONTEXT_DEPENDENCIES,
  MAX_TRACE_SPAN_CONTEXT_LENGTH,
  sanitizeTraceSpanContextAttributes,
  serializeTraceSpanContext,
} from './trace-span-context';

import type {
  TraceDependencyId,
  TraceProcess,
  TraceProcessId,
  TraceSameProcessDependency,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../trace-graph/trace-types';
import type { TraceSpanContextV1 } from './trace-span-context';

describe('selected-span context', () => {
  it('captures stable identity, timings, sanitized attributes, and immediate dependencies', () => {
    const parent = createSpan('parent', 0, 4);
    const selected = createSpan('selected', 5, 12, {
      keywords: ['render', 'gpu'],
      userData: { url: 'https://example.com/frame', frame: 7 },
    });
    const child = createSpan('child', 13, 20);
    const graph = createGraph({
      spans: [parent, selected, child],
      dependencies: [
        createDependency('incoming', parent.spanId, selected.spanId, 1),
        createDependency('outgoing', selected.spanId, child.spanId, 2),
      ],
    });
    const selectedSpanRef = graph.getSpanRefById(selected.spanId)!;

    const context = buildTraceSpanContext(graph, selectedSpanRef);

    expect(context).toMatchObject({
      version: 1,
      span: {
        spanId: 'selected',
        name: 'selected',
        processName: 'renderer',
        processRank: 3,
        threadId: 'main-thread',
        threadName: 'Main thread',
        traceName: 'context-test',
        primaryTimingKey: 'primary',
        keywords: ['render', 'gpu'],
        attributes: { url: 'https://example.com/frame', frame: 7 },
        filtered: false,
      },
      dependencies: {
        incoming: {
          totalCount: 1,
          truncated: false,
          entries: [{ type: 'same-process', waitTimeMs: 1, peer: { spanId: 'parent' } }],
        },
        outgoing: {
          totalCount: 1,
          truncated: false,
          entries: [{ type: 'same-process', waitTimeMs: 2, peer: { spanId: 'child' } }],
        },
      },
      truncated: { timings: false, keywords: false, attributes: false },
    });
    expect(context?.span.timings).toEqual([
      {
        key: 'primary',
        status: 'finished',
        startTimeMs: 5,
        endTimeMs: 12,
        durationMs: 7,
      },
    ]);
  });

  it('returns null for a ref outside the graph', () => {
    const graph = createGraph({ spans: [createSpan('selected', 0, 1)] });
    expect(buildTraceSpanContext(graph, 999_999 as never)).toBeNull();
  });

  it('bounds timing, keyword, dependency, collection, depth, and string fields', () => {
    const attributes: Record<string, unknown> = {
      long: 'x'.repeat(5_000),
      nonfinite: Number.POSITIVE_INFINITY,
      deep: { a: { b: { c: { d: { e: 'omitted' } } } } },
      array: Array.from({ length: 40 }, (_, index) => index),
      bigint: 123n,
      ...Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`field-${index}`, index])),
    };

    const selected = createSpan('selected', 0, 1, {
      keywords: Array.from({ length: 40 }, (_, index) => `keyword-${index}`),
      timings: Object.fromEntries(
        Array.from({ length: 20 }, (_, index) => [
          `timing-${index}`,
          {
            status: 'finished',
            startTimeMs: index,
            endTimeMs: index + 1,
            durationMs: 1,
            durationMsAsString: '1ms',
          },
        ]),
      ),
      primaryTimingKey: 'timing-0',
      userData: attributes,
    });
    const peers = Array.from({ length: 20 }, (_, index) => createSpan(`peer-${index}`, 2, 3));
    const graph = createGraph({
      spans: [selected, ...peers],
      dependencies: peers.map((peer, index) =>
        createDependency(`dep-${index}`, selected.spanId, peer.spanId, index),
      ),
    });

    const context = buildTraceSpanContext(graph, graph.getSpanRefById(selected.spanId)!);
    const contextAttributes = context?.span.attributes as Record<string, unknown>;

    expect(context?.span.timings).toHaveLength(16);
    expect(context?.span.keywords).toHaveLength(32);
    expect(context?.dependencies.outgoing.entries).toHaveLength(
      MAX_TRACE_SPAN_CONTEXT_DEPENDENCIES,
    );
    expect(context?.dependencies.outgoing).toMatchObject({ totalCount: 20, truncated: true });
    expect(context?.truncated).toEqual({ timings: true, keywords: true, attributes: true });
    expect(JSON.stringify(contextAttributes).length).toBeLessThan(30_000);
    expect(serializeTraceSpanContext(context!)!.length).toBeLessThanOrEqual(
      MAX_TRACE_SPAN_CONTEXT_LENGTH,
    );
  });

  it('does not invoke accessors and removes cyclic or unsupported attribute values', () => {
    const value: Record<string, unknown> = {
      supported: true,
      unsupported: () => undefined,
      nonPlain: new Date(0),
    };
    const accessor = () => {
      throw new Error('must not run');
    };
    Object.defineProperty(value, 'computed', { get: accessor, enumerable: true });
    value.self = value;

    const sanitized = sanitizeTraceSpanContextAttributes(value);

    expect(sanitized).toEqual({ value: { supported: true }, truncated: true });
  });

  it('rejects oversized serialization and drops oversized attributes while building', () => {
    const oversized = createMinimalContext();
    oversized.span.name = 'x'.repeat(MAX_TRACE_SPAN_CONTEXT_LENGTH);
    expect(serializeTraceSpanContext(oversized)).toBeNull();
    const multibyteOversized = createMinimalContext();
    multibyteOversized.span.name = '😀'.repeat(20_000);
    expect(multibyteOversized.span.name.length).toBeLessThan(MAX_TRACE_SPAN_CONTEXT_LENGTH);
    expect(serializeTraceSpanContext(multibyteOversized)).toBeNull();

    const selected = createSpan('selected', 0, 1, {
      userData: Object.fromEntries(
        Array.from({ length: 32 }, (_, index) => [`field-${index}`, 'x'.repeat(2_048)]),
      ),
    });
    const graph = createGraph({ spans: [selected] });
    const context = buildTraceSpanContext(graph, graph.getSpanRefById(selected.spanId)!);

    expect(context).not.toBeNull();
    expect(context?.span.attributes).toBeNull();
    expect(context?.truncated.attributes).toBe(true);
    expect(serializeTraceSpanContext(context!)).not.toBeNull();
  });

  it('formats an LLM-ready prompt without adding unbounded trace access', () => {
    const context = createMinimalContext();
    const prompt = formatTraceSpanInvestigationPrompt(context);

    expect(prompt).toContain('direct typed operations');
    expect(prompt).toContain('tracevis_get_snapshot only when source or readiness is unknown');
    expect(prompt).toContain('Distinguish evidence from hypotheses');
    expect(prompt).toContain('"spanId": "selected"');
    expect(prompt).toContain('Do not request raw trace extraction');
  });
});

function createGraph(params: { spans: TraceSpan[]; dependencies?: TraceSameProcessDependency[] }) {
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'Main thread',
    threadId: 'main-thread' as TraceThreadId,
    processId: 'renderer' as TraceProcessId,
  };
  const process: TraceProcess = {
    type: 'trace-process',
    processId: 'renderer' as TraceProcessId,
    name: 'renderer',
    rankNum: 3,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: params.spans,
    spanMap: Object.fromEntries(params.spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: params.dependencies ?? [],
    remoteDependencies: [],
  };
  return createRuntimeTraceGraph(buildJSONTrace([process], [], { name: 'context-test' }));
}

function createSpan(
  spanId: string,
  startTimeMs: number,
  endTimeMs: number,
  overrides: Partial<TraceSpan> = {},
): TraceSpan {
  return {
    type: 'trace-span',
    spanId: spanId as TraceSpanId,
    threadId: 'main-thread' as TraceThreadId,
    processName: 'renderer',
    name: spanId,
    keywords: [],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
        status: 'finished',
        startTimeMs,
        endTimeMs,
        durationMs: endTimeMs - startTimeMs,
        durationMsAsString: `${endTimeMs - startTimeMs}ms`,
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
    ...overrides,
  };
}

function createDependency(
  dependencyId: string,
  startSpanId: TraceSpanId,
  endSpanId: TraceSpanId,
  waitTimeMs: number,
): TraceSameProcessDependency {
  return {
    type: 'trace-same-process-dependency',
    dependencyId: dependencyId as TraceDependencyId,
    startSpanId,
    endSpanId,
    keywords: new Set(['PARENT']),
    waitMode: 'end-to-start',
    bidirectional: false,
    waitTimeMs,
  };
}

function createMinimalContext(): TraceSpanContextV1 {
  return {
    version: 1,
    span: {
      traceName: 'trace',
      spanId: 'selected',
      name: 'selected',
      processName: 'renderer',
      processRank: 0,
      threadId: 'main',
      threadName: 'Main',
      primaryTimingKey: 'primary',
      timings: [],
      keywords: [],
      attributes: null,
      filtered: false,
    },
    dependencies: {
      incoming: { totalCount: 0, truncated: false, entries: [] },
      outgoing: { totalCount: 0, truncated: false, entries: [] },
    },
    truncated: { timings: false, keywords: false, attributes: false },
  };
}

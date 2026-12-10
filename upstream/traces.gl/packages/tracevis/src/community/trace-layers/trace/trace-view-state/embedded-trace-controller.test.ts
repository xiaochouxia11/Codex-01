import { describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import {
  buildEmbeddedTraceContext,
  createEmbeddedTraceControllerAdapter,
} from './embedded-trace-controller';
import { getTraceSelectedSpanFromRef } from './trace-view-selection';

import type {
  SpanRef,
  TraceProcess,
  TraceProcessId,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../trace-graph/trace-types';
import type { EmbeddedTraceViewportPort } from './embedded-trace-controller';
import type { TraceEngine, TraceEngineAction } from './trace-engine';
import type { TraceSelectedSpan } from './trace-view-selection';

describe('embedded trace controller', () => {
  it('selects and focuses uniquely resolved spans', () => {
    const engine = buildEngine([
      { spanRef: 1 as SpanRef, spanId: 'one' },
      { spanRef: 2 as SpanRef, spanId: 'two' },
    ]);
    const viewportPort = buildViewportPort();
    const adapter = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => viewportPort,
    });

    expect(adapter.controller.selectSpan('one' as never)).toMatchObject({ ok: true });
    expect(engine.dispatch).toHaveBeenLastCalledWith({ type: 'selectSpan', spanRef: 1 });
    expect(viewportPort.zoomToSpanRef).not.toHaveBeenCalled();
    expect(adapter.controller.focusSpan('two' as never)).toMatchObject({ ok: true });
    expect(engine.dispatch).toHaveBeenLastCalledWith({
      type: 'selectSpan',
      spanRef: 2,
      isExtendedSelection: true,
    });
    expect(viewportPort.zoomToSpanRef).toHaveBeenLastCalledWith(2);
  });

  it('returns explicit missing, ambiguous, and empty-selection errors', () => {
    const engine = buildEngine([
      { spanRef: 1 as SpanRef, spanId: 'duplicate' },
      { spanRef: 2 as SpanRef, spanId: 'duplicate' },
    ]);
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    }).controller;

    expect(controller.selectSpan('missing' as never)).toMatchObject({
      ok: false,
      error: { code: 'span_not_found' },
    });
    const ambiguous = controller.selectSpan('duplicate' as never);
    expect(ambiguous).toMatchObject({
      ok: false,
      error: {
        code: 'span_id_ambiguous',
        candidates: [
          expect.objectContaining({ spanId: 'duplicate' }),
          expect.objectContaining({ spanId: 'duplicate' }),
        ],
      },
    });
    if (!ambiguous.ok) {
      const selector = ambiguous.error.candidates?.[1]?.spanSelector;
      expect(controller.selectSpan('duplicate' as never, selector)).toMatchObject({
        ok: true,
      });
      expect(controller.selectSpan('duplicate' as never, 'candidate:0:2')).toMatchObject({
        ok: false,
        error: { code: 'span_not_found' },
      });
    }
    controller.clearSelection();
    expect(controller.focusSpan()).toMatchObject({
      ok: false,
      error: { code: 'selection_empty' },
    });
  });

  it('finds bounded literal matches and resolves every returned opaque selector', () => {
    const spans = Array.from({ length: 20 }, (_, index) =>
      createRuntimeSpan('duplicate', `worker task ${index}`, index, index + index + 1),
    );
    const engine = buildRuntimeEngine(createRuntimeGraph(spans));
    const viewportPort = buildViewportPort();
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => viewportPort,
    }).controller;

    const result = controller.findSpans('worker task', 16, 'name');

    expect(result).toMatchObject({
      ok: true,
      query: 'worker task',
      matchCount: 20,
      matchesTruncated: true,
    });
    if (!result.ok) {
      throw new Error('Expected the loaded-span search to succeed.');
    }
    expect(result.matches).toHaveLength(16);
    expect(result.matches[0]).toMatchObject({
      spanId: 'duplicate',
      name: 'worker task 19',
      durationMs: 20,
      filtered: false,
    });
    expect(
      controller.selectSpan(
        result.matches[0]!.spanId as TraceSpanId,
        result.matches[0]!.spanSelector,
      ),
    ).toMatchObject({ ok: true });
    expect(controller.getContext().selectedSpans[0]?.name).toBe('worker task 19');
    expect(
      controller.zoomToSpan(
        result.matches[0]!.spanId as TraceSpanId,
        result.matches[0]!.spanSelector,
      ),
    ).toMatchObject({ ok: true });
    expect(viewportPort.zoomToSpanRef).toHaveBeenCalledTimes(1);
  });

  it('rejects empty, oversized, and regular-expression discovery queries', () => {
    const engine = buildRuntimeEngine(
      createRuntimeGraph([createRuntimeSpan('one', 'worker task', 0, 1)]),
    );
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    }).controller;

    for (const query of ['', '/worker.*/i', 'x'.repeat(257)]) {
      expect(controller.findSpans(query)).toMatchObject({
        ok: false,
        error: { code: 'invalid_query' },
      });
    }
    expect(controller.findSpans('worker', 0)).toMatchObject({
      ok: false,
      error: { code: 'invalid_query' },
    });
    expect(controller.findSpans('worker', 17)).toMatchObject({
      ok: false,
      error: { code: 'invalid_query' },
    });
  });

  it('returns bounded structured context for the current or exact span', () => {
    const graph = createRuntimeGraph([
      createRuntimeSpan('one', 'Prepare frame', 0, 3, { userData: { frame: 7 } }),
      createRuntimeSpan('two', 'Render frame', 4, 10),
    ]);
    const engine = buildRuntimeEngine(graph);
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    }).controller;

    expect(controller.getSpanContext()).toMatchObject({
      ok: false,
      error: { code: 'selection_empty' },
    });
    expect(controller.getSpanContext('one' as TraceSpanId)).toMatchObject({
      ok: true,
      spanContext: {
        version: 1,
        span: { spanId: 'one', name: 'Prepare frame', attributes: { frame: 7 } },
      },
    });
    controller.selectSpan('two' as TraceSpanId);
    expect(controller.getSpanContext()).toMatchObject({
      ok: true,
      spanContext: { span: { spanId: 'two', name: 'Render frame' } },
    });
  });

  it('returns bounded why-slow evidence and a multi-hop dossier without mutating selection', () => {
    const fastPeer = createBlockForProcess({
      spanId: 'fast-peer',
      processId: 'rank-1',
      threadId: 'thread-1',
      name: 'render frame',
      startTimeMs: 0,
      endTimeMs: 2,
    });
    const blocker = createBlockForProcess({
      spanId: 'blocker',
      processId: 'rank-1',
      threadId: 'thread-1',
      name: 'prepare frame',
      startTimeMs: 3,
      endTimeMs: 7,
    });
    const selected = createBlockForProcess({
      spanId: 'selected',
      processId: 'rank-1',
      threadId: 'thread-1',
      name: 'render frame',
      startTimeMs: 10,
      endTimeMs: 30,
    });
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [fastPeer, blocker, selected],
        [createControllerDependency('blocker-to-selected', blocker.spanId, selected.spanId, 3)],
      ),
    );
    const engine = buildRuntimeEngine(graph);
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    }).controller;

    expect(controller.investigateSpan?.()).toMatchObject({
      ok: false,
      error: { code: 'selection_empty' },
    });
    const evidence = controller.investigateSpan?.({
      spanId: 'selected' as TraceSpanId,
      dependencyLimit: 1,
    });
    expect(evidence).toMatchObject({
      ok: true,
      context: { selectedSpanCount: 0 },
      evidence: {
        version: 1,
        selectedSpan: { spanId: 'selected', durationMs: 20 },
        incomingDependencies: [
          expect.objectContaining({ dependencyId: 'blocker-to-selected', waitTimeMs: 3 }),
        ],
        peerComparison: {
          status: 'ready',
          sampleCount: 1,
          medianDurationMs: 2,
          slowdownRatio: 10,
        },
      },
    });
    expect(engine.getSelectedSpanRefs()).toEqual([]);
    expect(JSON.stringify(evidence)).not.toContain('spanRef');

    const dossier = controller.investigateSpanDossier?.({
      spanId: 'selected' as TraceSpanId,
      maxDepth: 2,
    });
    expect(dossier).toMatchObject({
      ok: true,
      dossier: {
        version: 1,
        selectedSpan: { spanId: 'selected' },
        causalChain: [
          expect.objectContaining({ span: expect.objectContaining({ spanId: 'selected' }) }),
          expect.objectContaining({ span: expect.objectContaining({ spanId: 'blocker' }) }),
        ],
      },
    });
    expect(controller.investigateSpanDossier?.({ maxDepth: 9 })).toMatchObject({
      ok: false,
      error: { code: 'invalid_query' },
    });
  });

  it('returns bounded causal paths, summaries, and critical-path candidates', () => {
    const first = createControllerTimedSpan('first', 0, 2);
    const origin = createControllerTimedSpan('origin', 4, 8);
    const last = createControllerTimedSpan('last', 10, 13);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [first, origin, last],
        [
          createControllerDependency('first-to-origin', first.spanId, origin.spanId, 2),
          createControllerDependency('origin-to-last', origin.spanId, last.spanId, 4),
        ],
      ),
    );
    const engine = buildRuntimeEngine(graph);
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    }).controller;

    expect(controller.getDependencyPaths()).toMatchObject({
      ok: false,
      error: { code: 'selection_empty' },
    });
    expect(
      controller.getDependencyPaths({
        spanId: 'origin' as TraceSpanId,
        direction: 'downstream',
        maxDepth: 2,
        maxSpans: 3,
        maxDependencies: 4,
      }),
    ).toMatchObject({
      ok: true,
      paths: {
        status: 'ready',
        direction: 'downstream',
        origin: { spanId: 'origin' },
        upstream: null,
        downstream: {
          spans: [{ spanId: 'last' }],
          dependencies: [{ dependencyId: 'origin-to-last', waitTimeMs: 4 }],
        },
      },
    });
    controller.selectSpan('origin' as TraceSpanId);
    expect(controller.getDependencySummary()).toMatchObject({
      ok: true,
      summary: {
        status: 'ready',
        neighborhoodEdgeCount: 2,
        totalWaitTimeMs: 6,
        blockedTimeMs: 2,
      },
    });
    expect(controller.getCriticalPath()).toMatchObject({
      ok: true,
      criticalPath: {
        status: 'ready',
        semanticsId: 'duration-plus-wait',
        spans: [
          { span: { spanId: 'first' } },
          { span: { spanId: 'origin' } },
          { span: { spanId: 'last' } },
        ],
        totalWeightMs: 15,
        isComplete: true,
      },
    });
  });

  it('rejects invalid or ambiguous causal queries before traversing dependencies', () => {
    const engine = buildEngine([
      { spanRef: 1 as SpanRef, spanId: 'duplicate' },
      { spanRef: 2 as SpanRef, spanId: 'duplicate' },
    ]);
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    }).controller;

    expect(controller.getDependencyPaths({ maxDepth: 9 })).toMatchObject({
      ok: false,
      error: { code: 'invalid_query' },
    });
    expect(controller.getDependencySummary({ spanId: 'duplicate' as TraceSpanId })).toMatchObject({
      ok: false,
      error: { code: 'span_id_ambiguous', candidates: expect.any(Array) },
    });
    expect(controller.getCriticalPath({ spanSelector: 'candidate:0:0' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_query' },
    });
  });

  it('prepares stable span-id resolution once for a mounted graph', () => {
    const engine = buildEngine([
      { spanRef: 1 as SpanRef, spanId: 'one' },
      { spanRef: 2 as SpanRef, spanId: 'two' },
    ]);
    const getSpanId = vi.spyOn(engine.getSnapshot().primaryTraceGraph, 'getSpanId');
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    }).controller;

    expect(controller.selectSpan('one' as never)).toMatchObject({ ok: true });
    expect(getSpanId).toHaveBeenCalledTimes(3);
    getSpanId.mockClear();
    expect(controller.selectSpan('missing' as never)).toMatchObject({
      ok: false,
      error: { code: 'span_not_found' },
    });
    expect(getSpanId).not.toHaveBeenCalled();
    expect(controller.selectSpan('two' as never)).toMatchObject({ ok: true });
    expect(getSpanId).toHaveBeenCalledOnce();
  });

  it('routes viewport operations through the mounted viewport port', () => {
    const engine = buildEngine([{ spanRef: 3 as SpanRef, spanId: 'target' }]);
    const viewportPort = buildViewportPort();
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => viewportPort,
    }).controller;

    expect(controller.zoomToSpan('target' as never)).toMatchObject({ ok: true });
    expect(viewportPort.zoomToSpanRef).toHaveBeenCalledWith(3);
    expect(controller.centerOnTime(42)).toMatchObject({ ok: true });
    expect(viewportPort.centerOnTime).toHaveBeenCalledWith(42);
    expect(controller.fitTimeWindow(12, 18)).toMatchObject({ ok: true });
    expect(viewportPort.fitTimeWindow).toHaveBeenCalledWith(12, 18);
    expect(controller.resetView()).toMatchObject({ ok: true });
    expect(viewportPort.resetView).toHaveBeenCalledOnce();
    expect(controller.centerOnTime(Number.NaN)).toMatchObject({
      ok: false,
      error: { code: 'invalid_time' },
    });
    expect(controller.fitTimeWindow(18, 12)).toMatchObject({
      ok: false,
      error: { code: 'invalid_time' },
    });
  });

  it('reports a not-ready error for viewport-only actions', () => {
    const engine = buildEngine([{ spanRef: 3 as SpanRef, spanId: 'target' }]);
    const controller = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    }).controller;

    expect(controller.zoomToSpan('target' as never)).toMatchObject({
      ok: false,
      error: { code: 'viewer_not_ready' },
    });
    expect(controller.resetView()).toMatchObject({
      ok: false,
      error: { code: 'viewer_not_ready' },
    });
    expect(controller.fitTimeWindow(10, 20)).toMatchObject({
      ok: false,
      error: { code: 'viewer_not_ready' },
    });
  });

  it('publishes bounded selection, process, time-window, and revision context', () => {
    const longName = 'x'.repeat(400);
    const spans = Array.from({ length: 20 }, (_, index) => ({
      spanRef: (index + 1) as SpanRef,
      spanId: `span-${index}`,
    }));
    const selectedSpans = spans.map(({ spanRef, spanId }) =>
      buildSelectedSpan(spanRef, spanId, longName),
    );
    const engine = buildEngine(spans, selectedSpans);

    const context = buildEmbeddedTraceContext(engine, longName, {
      startTimeMs: 12,
      endTimeMs: 18,
    });

    expect(context).toMatchObject({
      version: 1,
      engineRevision: 1,
      selectedSpanCount: 20,
      selectedSpansTruncated: true,
      visibleTimeWindow: { startTimeMs: 12, endTimeMs: 18 },
      displayedProcessCount: 2,
      totalProcessCount: 3,
    });
    expect(context.selectedSpans).toHaveLength(16);
    expect(context.sourceKind.length).toBe(256);
    expect(context.selectedSpans[0]?.name.length).toBe(256);
  });

  it('publishes viewport changes once and dispatches expansion and clearing actions', () => {
    const engine = buildEngine([{ spanRef: 1 as SpanRef, spanId: 'one' }]);
    const adapter = createEmbeddedTraceControllerAdapter({
      engine,
      sourceKind: 'chrome-trace',
      getViewportPort: () => null,
    });
    const listener = vi.fn();
    const unsubscribe = adapter.controller.subscribe(listener);

    adapter.setVisibleTimeWindow({ startTimeMs: 11, endTimeMs: 15 });
    adapter.setVisibleTimeWindow({ startTimeMs: 11, endTimeMs: 15 });
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({ visibleTimeWindow: { startTimeMs: 11, endTimeMs: 15 } }),
    );

    adapter.controller.setAllProcessesExpanded(false);
    expect(engine.dispatch).toHaveBeenLastCalledWith({
      type: 'setAllProcessesExpanded',
      expand: false,
    });
    adapter.controller.clearSelection();
    expect(engine.dispatch).toHaveBeenLastCalledWith({ type: 'clearSelection' });
    unsubscribe();
  });
});

type TestSpan = {
  readonly spanRef: SpanRef;
  readonly spanId: string;
};

function buildEngine(
  spans: readonly TestSpan[],
  initialSelectedSpans: readonly TraceSelectedSpan[] = [],
): TraceEngine {
  let selectedSpans = [...initialSelectedSpans];
  let selectedSpanRefs = selectedSpans.map(({ spanRef }) => spanRef);
  let revision = 1;
  const traceGraph = {
    spanRefs: spans.map(({ spanRef }) => spanRef),
    minTimeMs: 10,
    maxTimeMs: 20,
    stats: { processCount: 2 },
    traceDataset: { processes: [{}, {}, {}] },
    getSpanId: (spanRef: SpanRef) =>
      spans.find((candidate) => candidate.spanRef === spanRef)?.spanId ?? null,
    getSpanRefById: (spanId: string) => {
      const matches = spans.filter((candidate) => candidate.spanId === spanId);
      return matches.length === 1 ? matches[0]!.spanRef : null;
    },
    getSpanName: (spanRef: SpanRef) =>
      spans.find((candidate) => candidate.spanRef === spanRef)?.spanId ?? null,
    getSpanRankName: () => 'process',
    getSpanStreamId: () => 'thread',
  };
  const dispatch = vi.fn((action: TraceEngineAction) => {
    revision += 1;
    if (action.type === 'selectSpan') {
      selectedSpanRefs = [action.spanRef];
      const spanId = traceGraph.getSpanId(action.spanRef) ?? 'unknown';
      selectedSpans = [buildSelectedSpan(action.spanRef, spanId, spanId)];
    } else if (action.type === 'clearSelection') {
      selectedSpanRefs = [];
      selectedSpans = [];
    }
    return {} as ReturnType<TraceEngine['dispatch']>;
  });
  return {
    dispatch,
    getSelectedSpanRefs: () => selectedSpanRefs,
    getSnapshot: () => ({
      revision,
      selectedSpans,
      traceGraphs: [traceGraph],
      primaryTraceGraph: traceGraph,
    }),
  } as unknown as TraceEngine;
}

function buildSelectedSpan(spanRef: SpanRef, spanId: string, name: string): TraceSelectedSpan {
  return {
    spanRef,
    span: {
      spanRef,
      spanId: spanId as TraceSelectedSpan['span']['spanId'],
      threadId: `thread-${spanId}` as TraceSelectedSpan['span']['threadId'],
      processName: `process-${spanId}`,
      name,
      crossProcessEndpointId: null,
      crossProcessDependencyEndpoints: [],
      primaryTimingKey: 'duration',
      timings: {},
      filterMask: 0,
      isFiltered: false,
    },
  };
}

/** Builds one mutable engine test double backed by a real runtime graph. */
function buildRuntimeEngine(traceGraph: ReturnType<typeof createRuntimeGraph>): TraceEngine {
  let selectedSpanRefs: SpanRef[] = [];
  let selectedSpans: TraceSelectedSpan[] = [];
  let revision = 1;
  const dispatch = vi.fn((action: TraceEngineAction) => {
    revision += 1;
    if (action.type === 'selectSpan') {
      selectedSpanRefs = [action.spanRef];
      const span = getTraceSelectedSpanFromRef(traceGraph, action.spanRef);
      selectedSpans = span ? [{ spanRef: action.spanRef, span }] : [];
    } else if (action.type === 'clearSelection') {
      selectedSpanRefs = [];
      selectedSpans = [];
    }
    return {} as ReturnType<TraceEngine['dispatch']>;
  });
  return {
    dispatch,
    getSelectedSpanRefs: () => selectedSpanRefs,
    getSnapshot: () => ({
      revision,
      selectedSpans,
      traceGraphs: [traceGraph],
      primaryTraceGraph: traceGraph,
    }),
  } as unknown as TraceEngine;
}

/** Creates one runtime graph containing the supplied spans. */
function createRuntimeGraph(spans: readonly TraceSpan[]) {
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
    spans: [...spans],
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
  return createRuntimeTraceGraph(buildJSONTrace([process], [], { name: 'controller-test' }));
}

/** Creates one minimal runtime span with a finished primary timing. */
function createRuntimeSpan(
  spanId: string,
  name: string,
  startTimeMs: number,
  endTimeMs: number,
  overrides: Partial<TraceSpan> = {},
): TraceSpan {
  return {
    type: 'trace-span',
    spanId: spanId as TraceSpanId,
    threadId: 'main-thread' as TraceThreadId,
    processName: 'renderer',
    name,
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

/** Creates one controller test span with controlled timing. */
function createControllerTimedSpan(spanId: string, startTimeMs: number, endTimeMs: number) {
  return createBlockForProcess({
    spanId,
    processId: 'rank-1',
    threadId: 'thread-1',
    startTimeMs,
    endTimeMs,
  });
}

/** Creates one controller test dependency with a controlled wait. */
function createControllerDependency(
  dependencyId: string,
  startSpanId: Parameters<typeof createSameProcessDependency>[1],
  endSpanId: Parameters<typeof createSameProcessDependency>[2],
  waitTimeMs: number,
) {
  return {
    ...createSameProcessDependency(dependencyId, startSpanId, endSpanId),
    waitTimeMs,
  };
}

function buildViewportPort(): EmbeddedTraceViewportPort {
  return {
    zoomToSpanRef: vi.fn(),
    centerOnTime: vi.fn(),
    fitTimeWindow: vi.fn(),
    resetView: vi.fn(),
  };
}

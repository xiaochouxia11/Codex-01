import { describe, expect, it } from 'vitest';

import { buildJSONTrace, buildTraceLayouts, buildTracePreparedProcessRows } from '../../trace';
import { createRuntimeTraceGraph } from '../../trace/trace-graph/trace-graph-test-fixtures';
import { TraceProcessLayer } from './trace-process-layer';

import type {
  JSONTrace,
  SpanRef,
  TraceProcess,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
  TraceVisSettings,
} from '../../trace';

describe('TraceProcessLayer text labels', () => {
  it('uses deferred stock-compatible span labels unless FastTextLayer is enabled', () => {
    const { graph, process } = createGraphFixture();
    const getBlockLabelLayerName = (enableFastTextLayer?: boolean) => {
      const rankLayer = createTraceProcessLayer({
        enableFastTextLayer,
        graph,
        process,
      });
      const layer = rankLayer
        .renderLayers()
        ?.find((sublayer) => sublayer?.id.endsWith('block-labels-above')) as
        | {
            constructor: {
              layerName?: string;
            };
          }
        | undefined;
      return layer?.constructor.layerName;
    };

    expect(getBlockLabelLayerName()).toBe('TraceDeferredTextLayer');
    expect(getBlockLabelLayerName(false)).toBe('TraceDeferredTextLayer');
    expect(getBlockLabelLayerName(true)).toBe('TraceSpanLabelFastTextLayer');
  });

  it('projects span labels in common units so vertical zoom scales both text paths', () => {
    const { graph, process } = createGraphFixture();

    for (const enableFastTextLayer of [false, true]) {
      const labelLayer = createTraceProcessLayer({ enableFastTextLayer, graph, process })
        .renderLayers()
        ?.find((sublayer) => sublayer?.id.endsWith('block-labels-above'));
      const labelProps = labelLayer?.props as
        | {
            size?: number;
            getSize?: number;
            sizeUnits?: string;
          }
        | undefined;

      expect(labelProps?.sizeUnits).toBe('common');
      expect(labelProps?.size ?? labelProps?.getSize).toBeGreaterThan(0);
    }
  });

  it('bounds expanded glyphs before either text implementation prepares attributes', () => {
    const process = createProcess([
      'first-long-span-label',
      'second-long-span-label',
      'third-long-span-label',
      'fourth-long-span-label',
    ]);
    const graph = buildJSONTrace([process], [], { name: 'bounded-labels' });

    for (const enableFastTextLayer of [false, true]) {
      const labelLayer = createTraceProcessLayer({
        enableFastTextLayer,
        graph,
        process,
        spanLabelGlyphBudget: 12,
      })
        .renderLayers()
        ?.find((sublayer) => sublayer?.id.endsWith('block-labels-above'));
      const labelProps = labelLayer?.props as
        | {
            data: Iterable<SpanRef>;
            getText: (span: SpanRef, objectInfo: { readonly index: number }) => string;
          }
        | undefined;
      if (!labelProps) {
        throw new Error('Expected a bounded span label layer.');
      }

      const spanRefs = Array.from(labelProps.data);
      const labels = spanRefs.map((spanRef, index) => labelProps.getText(spanRef, { index }));
      expect(spanRefs).toHaveLength(1);
      expect(labels.reduce((sum, label) => sum + label.length, 0)).toBeLessThanOrEqual(12);
      expect(labels.some((label) => label.length > 0)).toBe(true);
    }
  });

  it.each([
    { description: 'ASCII labels', label: 'alphabet', expected: 'alph' },
    { description: 'accented characters', label: 'ééééé', expected: 'éééé' },
    { description: 'emoji surrogate pairs', label: '🙂🙂🙂🙂🙂', expected: '🙂🙂🙂🙂' },
    { description: 'mixed-width Unicode', label: 'Aé🙂中Z', expected: 'Aé🙂中' },
    { description: 'emoji at the truncation boundary', label: 'abc🙂def', expected: 'abc🙂' },
  ])('truncates $description identically in stock and FastText labels', ({ label, expected }) => {
    const process = createProcess([label]);
    const graph = buildJSONTrace([process], [], { name: 'unicode-label-budget' });

    for (const enableFastTextLayer of [false, true]) {
      const labelLayer = createTraceProcessLayer({
        enableFastTextLayer,
        graph,
        process,
        spanLabelGlyphBudget: 4,
      })
        .renderLayers()
        ?.find((sublayer) => sublayer?.id.endsWith('block-labels-above'));
      const labelProps = labelLayer?.props as
        | {
            data: Iterable<SpanRef>;
            getText: (span: SpanRef, objectInfo: { readonly index: number }) => string;
            getTextUtf8?: (
              span: SpanRef,
              out: { data: Uint8Array; start: number; end: number },
              objectInfo: { index: number; data: SpanRef[]; target: never[] },
            ) => boolean;
          }
        | undefined;
      if (!labelProps) {
        throw new Error('Expected a Unicode-aware span label layer.');
      }

      const spanRefs = Array.from(labelProps.data);
      const spanRef = spanRefs[0];
      if (spanRef == null) {
        throw new Error('Expected one sampled Unicode span label.');
      }
      expect(labelProps.getText(spanRef, { index: 0 })).toBe(expected);

      if (labelProps.getTextUtf8) {
        const utf8View = { data: new Uint8Array(), start: 0, end: 0 };
        expect(
          labelProps.getTextUtf8(spanRef, utf8View, {
            index: 0,
            data: spanRefs,
            target: [],
          }),
        ).toBe(true);
        expect(new TextDecoder().decode(utf8View.data.subarray(utf8View.start, utf8View.end))).toBe(
          expected,
        );
      }
    }
  });

  it('retains no glyph rows when a process has no label budget', () => {
    const process = createProcess(['first-span', 'second-span']);
    const graph = buildJSONTrace([process], [], { name: 'hidden-labels' });

    for (const enableFastTextLayer of [false, true]) {
      const labelLayer = createTraceProcessLayer({
        enableFastTextLayer,
        graph,
        process,
        spanLabelGlyphBudget: 0,
      })
        .renderLayers()
        ?.find((sublayer) => sublayer?.id.endsWith('block-labels-above'));

      expect(Array.from((labelLayer?.props.data as Iterable<SpanRef>) ?? [])).toEqual([]);
    }
  });
});

/** Builds one process layer instance for span-label layer implementation tests. */
function createTraceProcessLayer(params: {
  /** Whether the experimental fast text label layer is enabled. */
  readonly enableFastTextLayer?: boolean;
  /** JSON trace fixture used to build the dataset-backed process-row layout. */
  readonly graph: JSONTrace;
  /** Source process rendered by the process layer. */
  readonly process: TraceProcess;
  /** Maximum glyphs this process may retain in its stock or FastText child. */
  readonly spanLabelGlyphBudget?: number;
}): TraceProcessLayer {
  const settings = getTraceSettings(params.enableFastTextLayer);
  const traceGraph = createRuntimeTraceGraph(params.graph);
  const layout = buildTraceLayouts({
    traceGraphs: [traceGraph],
    settings,
  })[0]!;
  const preparedRow = buildTracePreparedProcessRows({
    graph: layout.traceGraph,
    layout,
    settings,
  })[0];
  if (preparedRow?.binaryBlockData == null || preparedRow.binaryDependencyLineData == null) {
    throw new Error('Expected prepared binary process-row data.');
  }

  return new TraceProcessLayer({
    id: `rank-label-layer-${params.enableFastTextLayer === true ? 'fast' : 'default'}`,
    threads: params.process.threads,
    binaryBlockData: preparedRow.binaryBlockData,
    binaryDependencyLineData: preparedRow.binaryDependencyLineData,
    selectedSpanRefs: [],
    selectedDependencies: [],
    rankIndex: 0,
    processId: params.process.processId,
    rankNum: params.process.rankNum,
    stepNum: 0,
    onSpanClick: () => undefined,
    traceLayout: layout,
    settings,
    ...(params.spanLabelGlyphBudget === undefined
      ? {}
      : { spanLabelGlyphBudget: params.spanLabelGlyphBudget }),
  });
}

/** Builds the one-process graph fixture used by label implementation tests. */
function createGraphFixture(): {
  /** JSON trace fixture used by dataset-backed layout construction. */
  graph: JSONTrace;
  /** Source process contained by the graph. */
  process: TraceProcess;
} {
  const process = createProcess();
  return {
    graph: buildJSONTrace([process], [], { name: 'labels' }),
    process,
  };
}

/** Builds one process with one thread and one finished span per requested label. */
function createProcess(spanNames: readonly string[] = ['span-0']): TraceProcess {
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread',
    threadId: 'thread' as TraceThreadId,
    processId: 'rank-0',
  };
  const spans: TraceSpan[] = spanNames.map((name, index) => ({
    type: 'trace-span',
    spanRef: index as SpanRef,
    spanId: `span-${index}` as TraceSpanId,
    threadId: thread.threadId,
    processName: 'rank-0',
    name,
    keywords: [],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
        status: 'finished',
        startTimeMs: index,
        endTimeMs: index + 1,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  }));

  return {
    type: 'trace-process',
    processId: 'rank-0',
    name: 'rank-0',
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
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
}

/** Returns trace settings with only the text implementation flag varied by tests. */
function getTraceSettings(enableFastTextLayer?: boolean): TraceVisSettings {
  return {
    dependencyDisplayMode: 'all',
    dependencyKeywords: [],
    dependencyOpacity: 1,
    enableFastTextLayer,
    highlightFadeFactor: 1,
    layoutDensity: 'comfortable',
    lineRoutingMode: 'straight',
    sameProcessDependencyMode: 'all',
    minSpanTimeMs: 0,
    processLayoutMode: 'interleaved',
    showCounters: true,
    showCrossProcessDependencies: true,
    showDependencies: true,
    showEmptyProcesses: false,
    showInstants: true,
    showOverview: false,
    showPathsOnly: false,
    sortThreads: false,
    threadDisplayMode: 'all',
    traceColorSchemeId: 'processes',
    traceOffsetMs: 0,
    traceScale: 1,
    trackAggregationMode: 'separate-threads',
    transitions: false,
  };
}

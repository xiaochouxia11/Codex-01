import { describe, expect, it, vi } from 'vitest';

import { FastTextLayer } from '../../../infovis-layers';
import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
} from '../../trace/test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../../trace/trace-chunk-graph-assembler';
import { TraceGraph } from '../../trace/trace-graph/trace-graph';
import { encodeSpanRef } from '../../trace/trace-graph/trace-id-encoder';
import { buildTraceLayout } from '../../trace/trace-layout/trace-geometry-layout';
import { PROCESS_TRACE_COLOR_SCHEME } from '../../trace/trace-style/trace-color-scheme';
import { buildTraceViewSnapshot } from '../../trace/trace-view-snapshot';
import { buildTracePreparedProcessRows } from '../../trace/trace-view-state/trace-prepared-scene';
import { buildTraceDenseSpanRefSource } from '../../trace/trace-view-state/trace-ref-source';
import { DEFAULT_VIS_SETTINGS } from '../../trace/trace-view-state/trace-view-settings';
import { TraceDeferredTextLayer } from './trace-deferred-text-layer';
import { TraceProcessLayer } from './trace-process-layer';

import type { SpanRef, TraceDeckBinaryBlockData, TraceVisSettings } from '../../trace';
import type { TraceSpanRefSource } from '../../trace/trace-view-state/trace-ref-source';

const FILTERED_LABEL_SETTINGS = {
  ...DEFAULT_VIS_SETTINGS,
  showDependencies: false,
  showCrossProcessDependencies: false,
  sameProcessDependencyMode: 'all',
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
  trackAggregationMode: 'separate-threads',
  highlightFadeFactor: 0.25,
} satisfies TraceVisSettings;

describe('TraceProcessLayer filtered dense span rows', () => {
  it('streams masked search opacity and replacement colors without indexed span scans', () => {
    const fixture = createFilteredProcessFixture({ masked: true, rowCount: 16 });
    const matchedRefs = new Set([fixture.visibleSpanRefs[1]!, fixture.visibleSpanRefs[6]!]);
    const layer = createFilteredProcessLayer(fixture, {
      spanLabelGlyphBudget: 0,
      blockFadeHighlightedSpanRefs: matchedRefs,
      highlightedSpanRefs: new Set([fixture.visibleSpanRefs[0]!]),
      blockFadeOpacityMultiplier: 0.25,
    });

    const rectangles = layer
      .renderLayers()
      ?.find((candidate) => candidate?.id.endsWith('block-rectangles'));
    const attributes = (rectangles?.props.data as TraceDeckBinaryBlockData['data'])?.attributes;

    expect(Array.from(attributes?.getOpacity?.value ?? [])).toEqual([
      0.5, 1, 0.5, 0.5, 0.5, 0.5, 1, 0.5,
    ]);
    expect(Array.from(attributes?.getColorOverride?.value ?? [])).toEqual([1, 0, 1, 1, 1, 1, 0, 1]);
    expect(attributes?.getPosition?.value).toBe(
      fixture.binaryBlockData.data.attributes.getPosition?.value,
    );
    expect(attributes?.getSize?.value).toBe(fixture.binaryBlockData.data.attributes.getSize?.value);
    expect(fixture.sourceAt).not.toHaveBeenCalled();
    expect(fixture.sourceIterator).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    'samples exact evenly spaced masked refs for the fast-text=%s implementation',
    (enableFastTextLayer) => {
      const fixture = createFilteredProcessFixture({ masked: true, rowCount: 16 });
      const layer = createFilteredProcessLayer(fixture, {
        enableFastTextLayer,
        spanLabelGlyphBudget: 64,
      });

      const labelLayer = getProcessLabelLayer(layer);
      const sampledSpanRefs = Array.from(labelLayer.props.data as Iterable<SpanRef>);
      const labelState = getProcessLabelState(layer);

      expect(labelLayer).toBeInstanceOf(
        enableFastTextLayer ? FastTextLayer : TraceDeferredTextLayer,
      );
      expect(labelState.spanLabelSourceIndices).toEqual(new Uint32Array([3, 7]));
      expect(sampledSpanRefs).toEqual([fixture.visibleSpanRefs[3], fixture.visibleSpanRefs[7]]);
      expect(labelState.spanLabelSpans).toEqual(sampledSpanRefs);
      expect(labelState.spanLabelSpans).not.toBe(fixture.binaryBlockData.spans);
      expect(fixture.sourceAt).not.toHaveBeenCalled();
      expect(fixture.sourceIterator).toHaveBeenCalledOnce();

      const getPosition = labelLayer.props.getPosition;
      const getContentBox = labelLayer.props.getContentBox;
      const positions = fixture.binaryBlockData.data.attributes.getPosition?.value;
      const sizes = fixture.binaryBlockData.data.attributes.getSize?.value;
      if (
        !positions ||
        !sizes ||
        typeof getPosition !== 'function' ||
        typeof getContentBox !== 'function'
      ) {
        throw new Error('Expected borrowed binary span geometry and label accessors.');
      }

      for (const [sampleIndex, spanRef] of sampledSpanRefs.entries()) {
        const sourceIndex = labelState.spanLabelSourceIndices![sampleIndex]!;
        const accessorContext = {
          index: sampleIndex,
          data: labelState.spanLabelSpans,
          target: [],
        };
        const position = getPosition(spanRef, accessorContext);
        const contentBox = getContentBox(spanRef, accessorContext);

        expect(position[0]).toBe(positions[sourceIndex * 3]);
        expect(contentBox[2]).toBeCloseTo(sizes[sourceIndex * 2]!);
      }
      const mismatchedContext = { index: 1, data: labelState.spanLabelSpans, target: [] };
      expect(getPosition(sampledSpanRefs[0]!, mismatchedContext)).toEqual([0, -1_000_000]);
      expect(getContentBox(sampledSpanRefs[0]!, mismatchedContext)).toEqual([0, 0, 0, 0]);
      expect(
        getPosition(sampledSpanRefs[0]!, {
          index: 20,
          data: labelState.spanLabelSpans,
          target: [],
        }),
      ).toEqual([0, -1_000_000]);
      expect(fixture.sourceAt).not.toHaveBeenCalled();
      expect(fixture.binaryBlockData.spans.denseRanges?.[0]?.filterMaskByRow).toBe(
        fixture.borrowedMask,
      );
    },
  );

  it('keeps under-budget masked labels bounded without quadratic geometry validation', () => {
    const fixture = createFilteredProcessFixture({ masked: true, rowCount: 16 });
    const layer = createFilteredProcessLayer(fixture, { spanLabelGlyphBudget: 1_024 });

    const labelLayer = getProcessLabelLayer(layer);
    const labelState = getProcessLabelState(layer);
    const labelRefs = Array.from(labelLayer.props.data as Iterable<SpanRef>);

    expect(labelRefs).toEqual(fixture.visibleSpanRefs);
    expect(labelState.spanLabelSourceIndices).toEqual(
      Uint32Array.from({ length: fixture.visibleSpanRefs.length }, (_, index) => index),
    );
    expect(labelState.spanLabelSpans).not.toBe(fixture.binaryBlockData.spans);
    const getPosition = labelLayer.props.getPosition;
    if (typeof getPosition !== 'function') {
      throw new Error('Expected one functional span-label position accessor.');
    }
    for (const [index, spanRef] of labelRefs.entries()) {
      expect(
        getPosition(spanRef, { index, data: labelState.spanLabelSpans, target: [] }),
      ).not.toEqual([0, -1_000_000]);
    }
    expect(fixture.sourceAt).not.toHaveBeenCalled();
    expect(fixture.sourceIterator).toHaveBeenCalledOnce();
  });

  it('keeps unmasked dense label owners and indexed opacity fast paths unchanged', () => {
    const fixture = createFilteredProcessFixture({ masked: false, rowCount: 12 });
    const layer = createFilteredProcessLayer(fixture, {
      spanLabelGlyphBudget: 1_024,
      blockFadeHighlightedSpanRefs: new Set([fixture.visibleSpanRefs[1]!]),
      blockFadeOpacityMultiplier: 0.25,
    });

    const labelLayer = getProcessLabelLayer(layer);
    const labelState = getProcessLabelState(layer);

    expect(labelLayer.props.data).toBe(fixture.binaryBlockData.spans);
    expect(labelState.spanLabelSpans).toBe(fixture.binaryBlockData.spans);
    expect(labelState.spanLabelSourceIndices).toBeUndefined();
    expect(fixture.sourceAt).toHaveBeenCalledTimes(fixture.visibleSpanRefs.length);
    expect(fixture.sourceIterator).not.toHaveBeenCalled();
  });

  it('samples mixed masked ranges by compacted output positions rather than canonical rows', () => {
    const fixture = createFilteredProcessFixture({ masked: false, processCount: 2, rowCount: 16 });
    const firstMask = new Uint8Array([0, 0, 2, 0, 8, 0, 0, 0]);
    const mixedSource = buildTraceDenseSpanRefSource([
      { chunkIndex: 0, rowStart: 1, rowCount: 4, filterMaskByRow: firstMask },
      { chunkIndex: 1, rowStart: 2, rowCount: 6 },
    ]);
    const expectedRefs = Array.from(mixedSource);
    const trackedSource = trackSpanSource(mixedSource);
    const mixedFixture = {
      ...fixture,
      binaryBlockData: { ...fixture.binaryBlockData, spans: trackedSource.source },
      sourceAt: trackedSource.at,
      sourceIterator: trackedSource.iterator,
      visibleSpanRefs: expectedRefs,
    };
    const layer = createFilteredProcessLayer(mixedFixture, { spanLabelGlyphBudget: 64 });

    const labelLayer = getProcessLabelLayer(layer);

    expect(expectedRefs).toEqual([
      encodeSpanRef(0, 1),
      encodeSpanRef(0, 3),
      encodeSpanRef(1, 2),
      encodeSpanRef(1, 3),
      encodeSpanRef(1, 4),
      encodeSpanRef(1, 5),
      encodeSpanRef(1, 6),
      encodeSpanRef(1, 7),
    ]);
    expect(Array.from(labelLayer.props.data as Iterable<SpanRef>)).toEqual([
      expectedRefs[3],
      expectedRefs[7],
    ]);
    expect(getProcessLabelState(layer).spanLabelSourceIndices).toEqual(new Uint32Array([3, 7]));
    expect(trackedSource.at).not.toHaveBeenCalled();
    expect(trackedSource.iterator).toHaveBeenCalledOnce();
    expect(mixedSource.denseRanges?.[0]?.filterMaskByRow).toBe(firstMask);
  });

  it('keeps a zero-budget filtered source empty without scanning its borrowed mask', () => {
    const fixture = createFilteredProcessFixture({ masked: true, rowCount: 16 });
    const layer = createFilteredProcessLayer(fixture, { spanLabelGlyphBudget: 0 });

    const labelLayer = getProcessLabelLayer(layer);

    expect(labelLayer.props.data).toEqual([]);
    expect(getProcessLabelState(layer).spanLabelSourceIndices).toBeUndefined();
    expect(fixture.sourceAt).not.toHaveBeenCalled();
    expect(fixture.sourceIterator).not.toHaveBeenCalled();
  });
});

/** Builds one canonical Arrow graph and a spyable dense source for filtered label preparation. */
function createFilteredProcessFixture(params: {
  /** Whether the immutable view snapshot should borrow a text-filter visibility mask. */
  readonly masked: boolean;
  /** Number of canonical process chunks needed for mixed-range ownership tests. */
  readonly processCount?: number;
  /** Total number of canonical Arrow span rows distributed across fixture processes. */
  readonly rowCount: number;
}) {
  const fixture = buildSyntheticArrowTraceFixture({
    identityKey: 'trace-process-filtered-labels',
    processCount: params.processCount ?? 1,
    rowCount: params.rowCount,
    threadsPerProcess: 2,
    textFilterMatchEvery: 2,
  });
  const traceDataset = buildTraceDatasetFromReadyTraceChunks({
    name: 'trace-process-filtered-labels',
    ...fixture.materializationInputs,
  });
  const snapshot = params.masked
    ? buildTraceViewSnapshot(traceDataset, {
        spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
      })
    : undefined;
  const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore }, snapshot);
  const layout = buildTraceLayout({ traceGraph: graph, settings: FILTERED_LABEL_SETTINGS });
  const preparedRow = buildTracePreparedProcessRows({
    graph,
    layout,
    settings: FILTERED_LABEL_SETTINGS,
    colorScheme: PROCESS_TRACE_COLOR_SCHEME,
  })[0];
  const originalSource = preparedRow?.binaryBlockData?.spans;
  if (!preparedRow?.binaryBlockData || !preparedRow.binaryDependencyLineData || !originalSource) {
    throw new Error('Expected canonical binary span and dependency rows.');
  }
  const visibleSpanRefs = Array.from(originalSource);
  const trackedSource = trackSpanSource(originalSource);
  return {
    graph,
    layout,
    preparedRow,
    borrowedMask: snapshot?.chunks[0]?.filterMaskByRow,
    binaryBlockData: { ...preparedRow.binaryBlockData, spans: trackedSource.source },
    visibleSpanRefs,
    sourceAt: trackedSource.at,
    sourceIterator: trackedSource.iterator,
  };
}

/** Wraps one immutable source with operation spies while preserving borrowed range ownership. */
function trackSpanSource(source: TraceSpanRefSource) {
  const at = vi.fn(source.at.bind(source));
  const iterator = vi.fn(source[Symbol.iterator].bind(source));
  return {
    at,
    iterator,
    source: Object.freeze({ ...source, at, [Symbol.iterator]: iterator }),
  };
}

/** Creates one process layer from already-prepared Arrow geometry and optional visual overrides. */
function createFilteredProcessLayer(
  fixture: ReturnType<typeof createFilteredProcessFixture>,
  options: {
    /** Whether to use the optional FastText implementation instead of stock-compatible text. */
    readonly enableFastTextLayer?: boolean;
    /** Optional span refs that remain opaque under ordinary selection highlighting. */
    readonly highlightedSpanRefs?: ReadonlySet<SpanRef>;
    /** Optional exact search-match refs used for opacity and replacement-color attributes. */
    readonly blockFadeHighlightedSpanRefs?: ReadonlySet<SpanRef>;
    /** Requested opacity for nonmatching search blocks. */
    readonly blockFadeOpacityMultiplier?: number;
    /** Maximum glyph count retained by this prepared process label layer. */
    readonly spanLabelGlyphBudget: number;
  },
): TraceProcessLayer {
  const row = fixture.preparedRow.row;
  return new TraceProcessLayer({
    id: 'trace-process-filtered-labels',
    threads: row.threads,
    binaryBlockData: fixture.binaryBlockData,
    binaryDependencyLineData: fixture.preparedRow.binaryDependencyLineData!,
    selectedSpanRefs: [],
    selectedDependencies: [],
    rankIndex: row.rankIndex,
    processId: row.processId,
    rankNum: row.rankIndex,
    rankProcessRef: row.processRef,
    stepNum: 0,
    onSpanClick: () => false,
    traceLayout: fixture.layout,
    settings: {
      ...FILTERED_LABEL_SETTINGS,
      enableFastTextLayer: options.enableFastTextLayer,
    },
    colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    spanLabelGlyphBudget: options.spanLabelGlyphBudget,
    ...(options.highlightedSpanRefs ? { highlightedSpanRefs: options.highlightedSpanRefs } : {}),
    ...(options.blockFadeHighlightedSpanRefs
      ? { blockFadeHighlightedSpanRefs: options.blockFadeHighlightedSpanRefs }
      : {}),
    ...(options.blockFadeOpacityMultiplier != null
      ? { blockFadeOpacityMultiplier: options.blockFadeOpacityMultiplier }
      : {}),
  });
}

/** Returns the process's stock-compatible or experimental ordinary span-label sublayer. */
function getProcessLabelLayer(
  layer: TraceProcessLayer,
): TraceDeferredTextLayer<SpanRef> | FastTextLayer<SpanRef> {
  const labelLayer = layer
    .renderLayers()
    ?.find((candidate) => candidate?.id.endsWith('block-labels-above'));
  if (!(labelLayer instanceof TraceDeferredTextLayer) && !(labelLayer instanceof FastTextLayer)) {
    throw new Error('Expected one ordinary process label layer.');
  }
  return labelLayer;
}

/** Reads only the bounded prepared label owners retained by one mounted process layer. */
function getProcessLabelState(layer: TraceProcessLayer): {
  /** Immutable sampled label span refs consumed by the stock or FastText child. */
  readonly spanLabelSpans: TraceSpanRefSource;
  /** Binary span-row indexes aligned with the bounded sampled label source. */
  readonly spanLabelSourceIndices?: Uint32Array;
} {
  return layer.state as {
    /** Immutable sampled label span refs consumed by the stock or FastText child. */
    readonly spanLabelSpans: TraceSpanRefSource;
    /** Binary span-row indexes aligned with the bounded sampled label source. */
    readonly spanLabelSourceIndices?: Uint32Array;
  };
}

import { describe, expect, it, vi } from 'vitest';

import {
  createBlockForProcess,
  createDatasetRuntimeTraceGraphForTest,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../trace-graph/trace-graph-test-utils';
import {
  buildTraceComparisonVisualOverlay,
  MAX_TRACE_COMPARISON_VISUAL_PAIR_LIMIT,
} from './trace-comparison-visual';

import type { SpanRef } from '../trace-graph/trace-types';
import type { TraceComparisonAnalysisTrace } from './trace-comparison-analysis';

describe('buildTraceComparisonVisualOverlay', () => {
  it('builds regression metrics and role-local markers from one exact pair', () => {
    const primarySpan = createTestSpan('primary', 'Render frame', 0, 10);
    const primaryChildSpan = createTestSpan('primary-child', 'Child', 10, 12);
    const comparisonSpan = createTestSpan('comparison', 'Render frame', 100, 115);
    const primary = createTestTrace(
      'baseline',
      [primarySpan, primaryChildSpan],
      [createSameProcessDependency('edge', primarySpan.spanId, primaryChildSpan.spanId)],
    );
    const comparison = createTestTrace('candidate', [comparisonSpan]);
    const primarySpanRef = getRequiredSpanRef(primary.traceGraph, primarySpan);
    const comparisonSpanRef = getRequiredSpanRef(comparison.traceGraph, comparisonSpan);
    const primaryDurationReads = vi.spyOn(primary.traceGraph, 'getSpanDurationMs');
    const comparisonDurationReads = vi.spyOn(comparison.traceGraph, 'getSpanDurationMs');

    const overlay = buildTraceComparisonVisualOverlay({
      primary,
      comparison,
      label: 'Frame regression',
      pairs: [{ id: 'frame', primarySpanRef, comparisonSpanRef }],
    });

    expect(overlay).toMatchObject({
      version: 1,
      status: 'ready',
      primaryTraceId: 'baseline',
      comparisonTraceId: 'candidate',
      label: 'Frame regression',
      inspectedPairCount: 1,
      totalPairCount: 1,
      omittedPairCount: 0,
      invalidPairCount: 0,
      complete: true,
    });
    expect(overlay.pairs).toHaveLength(1);
    expect(overlay.pairs[0]).toMatchObject({
      label: 'Render frame',
      change: 'changed',
      direction: 'regression',
      primary: {
        role: 'primary',
        spanRef: primarySpanRef,
        durationMs: 10,
        outgoingDependencyCount: 1,
      },
      comparison: {
        role: 'comparison',
        spanRef: comparisonSpanRef,
        durationMs: 15,
        outgoingDependencyCount: 0,
      },
      delta: { durationMs: 5, outgoingDependencyCount: -1 },
      ratio: { duration: 1.5, outgoingDependencyCount: 0 },
    });
    expect(overlay.markers.map(({ role, spanRef }) => ({ role, spanRef }))).toEqual([
      { role: 'primary', spanRef: primarySpanRef },
      { role: 'comparison', spanRef: comparisonSpanRef },
    ]);
    expect(primaryDurationReads).toHaveBeenCalledTimes(1);
    expect(comparisonDurationReads).toHaveBeenCalledTimes(1);
  });

  it('classifies added, removed, improved, and thresholded unchanged pairs', () => {
    const primarySlow = createTestSpan('primary-slow', 'Slow', 0, 20);
    const primaryRemoved = createTestSpan('primary-removed', 'Removed', 20, 25);
    const comparisonFast = createTestSpan('comparison-fast', 'Slow', 100, 110);
    const comparisonAdded = createTestSpan('comparison-added', 'Added', 110, 116);
    const primary = createTestTrace('baseline', [primarySlow, primaryRemoved]);
    const comparison = createTestTrace('candidate', [comparisonFast, comparisonAdded]);
    const primarySlowRef = getRequiredSpanRef(primary.traceGraph, primarySlow);
    const comparisonFastRef = getRequiredSpanRef(comparison.traceGraph, comparisonFast);
    const primaryRemovedRef = getRequiredSpanRef(primary.traceGraph, primaryRemoved);
    const comparisonAddedRef = getRequiredSpanRef(comparison.traceGraph, comparisonAdded);

    const overlay = buildTraceComparisonVisualOverlay({
      primary,
      comparison,
      durationChangeThresholdMs: 10,
      pairs: [
        { primarySpanRef: primarySlowRef, comparisonSpanRef: comparisonFastRef },
        { primarySpanRef: primaryRemovedRef },
        { comparisonSpanRef: comparisonAddedRef },
      ],
    });

    expect(overlay.pairs.map(({ change, direction }) => ({ change, direction }))).toEqual([
      { change: 'unchanged', direction: 'neutral' },
      { change: 'removed', direction: 'neutral' },
      { change: 'added', direction: 'neutral' },
    ]);

    const improved = buildTraceComparisonVisualOverlay({
      primary,
      comparison,
      durationChangeThresholdMs: 0,
      pairs: [{ primarySpanRef: primarySlowRef, comparisonSpanRef: comparisonFastRef }],
    });
    expect(improved.pairs[0]).toMatchObject({ change: 'changed', direction: 'improvement' });
  });

  it('keeps dependency-only changes visibly distinct from unchanged pairs', () => {
    const primarySpan = createTestSpan('primary', 'Parent', 0, 10);
    const primaryChild = createTestSpan('primary-child', 'Child', 10, 12);
    const comparisonSpan = createTestSpan('comparison', 'Parent', 100, 110);
    const primary = createTestTrace(
      'baseline',
      [primarySpan, primaryChild],
      [createSameProcessDependency('edge', primarySpan.spanId, primaryChild.spanId)],
    );
    const comparison = createTestTrace('candidate', [comparisonSpan]);

    const overlay = buildTraceComparisonVisualOverlay({
      primary,
      comparison,
      pairs: [
        {
          primarySpanRef: getRequiredSpanRef(primary.traceGraph, primarySpan),
          comparisonSpanRef: getRequiredSpanRef(comparison.traceGraph, comparisonSpan),
        },
      ],
    });

    expect(overlay.pairs[0]).toMatchObject({
      change: 'changed',
      direction: 'neutral',
      style: {
        fillColor: [245, 158, 11, 44],
        lineColor: [245, 158, 11, 255],
      },
    });
  });

  it('preserves unique caller-order suffixes when long pair ids are bounded', () => {
    const primarySpan = createTestSpan('primary', 'A', 0, 10);
    const comparisonSpan = createTestSpan('comparison', 'A', 0, 10);
    const primary = createTestTrace('baseline', [primarySpan]);
    const comparison = createTestTrace('candidate', [comparisonSpan]);
    const primarySpanRef = getRequiredSpanRef(primary.traceGraph, primarySpan);
    const comparisonSpanRef = getRequiredSpanRef(comparison.traceGraph, comparisonSpan);
    const id = 'pair-id-'.repeat(30);

    const overlay = buildTraceComparisonVisualOverlay({
      primary,
      comparison,
      pairs: [
        { id, primarySpanRef, comparisonSpanRef },
        { id, primarySpanRef, comparisonSpanRef },
      ],
    });

    expect(overlay.pairs.map((pair) => pair.id)).toEqual([
      expect.stringMatching(/:0$/u),
      expect.stringMatching(/:1$/u),
    ]);
    expect(new Set(overlay.pairs.map((pair) => pair.id)).size).toBe(2);
  });

  it('keeps invalid and pair-limit omissions explicit without reading unrelated spans', () => {
    const primarySpan = createTestSpan('primary', 'A', 0, 10);
    const comparisonSpan = createTestSpan('comparison', 'A', 0, 10);
    const primary = createTestTrace('baseline', [primarySpan]);
    const comparison = createTestTrace('candidate', [comparisonSpan]);
    const primarySpanRef = getRequiredSpanRef(primary.traceGraph, primarySpan);
    const comparisonSpanRef = getRequiredSpanRef(comparison.traceGraph, comparisonSpan);

    const overlay = buildTraceComparisonVisualOverlay({
      primary,
      comparison,
      maxPairs: 2,
      pairs: [
        { primarySpanRef, comparisonSpanRef },
        { primarySpanRef: 999_999 as SpanRef, comparisonSpanRef },
        { comparisonSpanRef },
      ],
    });

    expect(overlay).toMatchObject({
      status: 'partial',
      inspectedPairCount: 2,
      totalPairCount: 3,
      omittedPairCount: 1,
      invalidPairCount: 1,
      pairLimit: 2,
      complete: false,
    });
    expect(overlay.pairs).toHaveLength(1);
  });

  it('hard-caps retained exact pairs and normalizes caller-owned palette bytes', () => {
    const primarySpan = createTestSpan('primary', 'A', 0, 10);
    const comparisonSpan = createTestSpan('comparison', 'A', 0, 20);
    const primary = createTestTrace('baseline', [primarySpan]);
    const comparison = createTestTrace('candidate', [comparisonSpan]);
    const primarySpanRef = getRequiredSpanRef(primary.traceGraph, primarySpan);
    const comparisonSpanRef = getRequiredSpanRef(comparison.traceGraph, comparisonSpan);
    const pairs = Array.from({ length: MAX_TRACE_COMPARISON_VISUAL_PAIR_LIMIT + 1 }, () => ({
      primarySpanRef,
      comparisonSpanRef,
    }));

    const overlay = buildTraceComparisonVisualOverlay({
      primary,
      comparison,
      pairs,
      maxPairs: Number.MAX_SAFE_INTEGER,
      palette: {
        added: { fillColor: [-1, 1.4, 300, Number.NaN], lineColor: [1, 2, 3, 4] },
        removed: { fillColor: [1, 2, 3, 4], lineColor: [1, 2, 3, 4] },
        regression: { fillColor: [-1, 1.4, 300, Number.NaN], lineColor: [1, 2, 3, 999] },
        improvement: { fillColor: [1, 2, 3, 4], lineColor: [1, 2, 3, 4] },
        changed: { fillColor: [1, 2, 3, 4], lineColor: [1, 2, 3, 4] },
        unchanged: { fillColor: [1, 2, 3, 4], lineColor: [1, 2, 3, 4] },
      },
    });

    expect(overlay.pairLimit).toBe(MAX_TRACE_COMPARISON_VISUAL_PAIR_LIMIT);
    expect(overlay.pairs).toHaveLength(MAX_TRACE_COMPARISON_VISUAL_PAIR_LIMIT);
    expect(overlay.omittedPairCount).toBe(1);
    expect(overlay.pairs[0]?.style).toEqual({
      fillColor: [0, 1, 255, 0],
      lineColor: [1, 2, 3, 255],
    });
  });

  it('reports unavailable comparison traces without reading primary spans', () => {
    const primarySpan = createTestSpan('primary', 'A', 0, 10);
    const primary = createTestTrace('baseline', [primarySpan]);
    const primarySpanRef = getRequiredSpanRef(primary.traceGraph, primarySpan);
    const durationReads = vi.spyOn(primary.traceGraph, 'getSpanDurationMs');

    const overlay = buildTraceComparisonVisualOverlay({
      primary,
      comparison: null,
      pairs: [{ primarySpanRef }],
    });

    expect(overlay).toMatchObject({
      status: 'unavailable',
      comparisonTraceId: null,
      pairs: [],
      markers: [],
      inspectedPairCount: 0,
      omittedPairCount: 1,
      complete: false,
    });
    expect(durationReads).not.toHaveBeenCalled();
  });

  it('rejects unsafe or colliding host-owned trace ids instead of truncating them', () => {
    const primarySpan = createTestSpan('primary', 'A', 0, 10);
    const primary = createTestTrace('x'.repeat(121), [primarySpan]);
    const whitespacePrimary = createTestTrace('   ', [primarySpan]);

    expect(() =>
      buildTraceComparisonVisualOverlay({
        primary,
        comparison: null,
        pairs: [],
      }),
    ).toThrow('primary trace id');
    expect(() =>
      buildTraceComparisonVisualOverlay({
        primary: whitespacePrimary,
        comparison: null,
        pairs: [],
      }),
    ).toThrow('primary trace id');
  });

  it('marks dependency metrics unavailable when sparse adjacency is absent', () => {
    const primarySpan = createTestSpan('primary', 'A', 0, 10);
    const primaryWithAdjacency = createTestTrace('baseline', [primarySpan]);
    const primaryGraph = createDatasetRuntimeTraceGraphForTest({
      ...primaryWithAdjacency.traceGraph.traceDataset,
      outgoingDependencyAdjacency: undefined,
    });
    const comparisonSpan = createTestSpan('comparison', 'A', 0, 10);
    const comparison = createTestTrace('candidate', [comparisonSpan]);
    const primarySpanRef = getRequiredSpanRef(primaryGraph, primarySpan);
    const comparisonSpanRef = getRequiredSpanRef(comparison.traceGraph, comparisonSpan);
    const dependencyReads = vi.spyOn(primaryGraph, 'getSpanOutgoingDependencyRefs');

    const overlay = buildTraceComparisonVisualOverlay({
      primary: { id: 'baseline', traceGraph: primaryGraph },
      comparison,
      pairs: [{ primarySpanRef, comparisonSpanRef }],
    });

    expect(overlay.pairs[0]).toMatchObject({
      primary: { outgoingDependencyCount: null },
      comparison: { outgoingDependencyCount: 0 },
      delta: { outgoingDependencyCount: null },
      ratio: { outgoingDependencyCount: null },
    });
    expect(dependencyReads).not.toHaveBeenCalled();
  });
});

/** Creates one single-process test span. */
function createTestSpan(spanId: string, name: string, startTimeMs: number, endTimeMs: number) {
  return createBlockForProcess({
    spanId,
    processId: 'rank-1',
    threadId: 'thread-1',
    name,
    startTimeMs,
    endTimeMs,
  });
}

/** Creates one role-ready runtime trace from test spans and dependencies. */
function createTestTrace(
  id: string,
  spans: readonly ReturnType<typeof createTestSpan>[],
  dependencies: readonly ReturnType<typeof createSameProcessDependency>[] = [],
): TraceComparisonAnalysisTrace {
  return {
    id,
    traceGraph: createRuntimeTraceGraph(createGraphWithBlocks([...spans], [...dependencies])),
  };
}

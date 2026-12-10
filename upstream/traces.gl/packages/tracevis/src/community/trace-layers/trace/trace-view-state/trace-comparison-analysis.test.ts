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
  buildTraceComparisonAggregateAnalysis,
  MAX_TRACE_COMPARISON_AGGREGATE_GROUP_LIMIT,
  MAX_TRACE_COMPARISON_MATCH_SCAN_LIMIT,
  resolveTraceComparisonSpanMatch,
} from './trace-comparison-analysis';

import type { SpanRef } from '../trace-graph/trace-types';
import type {
  TraceComparisonAnalysisTrace,
  TraceComparisonMatchingAdapter,
} from './trace-comparison-analysis';

describe('resolveTraceComparisonSpanMatch', () => {
  it('matches one exact adapter key in either direction without retaining an index', () => {
    const primarySpan = createTestSpan('primary-id', 'Shared operation', 0, 10);
    const comparisonSpan = createTestSpan('comparison-id', 'Shared operation', 100, 115);
    const primary = createTestTrace('baseline', [primarySpan]);
    const comparison = createTestTrace('candidate', [comparisonSpan]);
    const primarySpanRef = getRequiredSpanRef(primary.traceGraph, primarySpan);
    const comparisonSpanRef = getRequiredSpanRef(comparison.traceGraph, comparisonSpan);

    expect(
      resolveTraceComparisonSpanMatch({
        sourceRole: 'primary',
        sourceTrace: primary,
        targetTrace: comparison,
        sourceSpanRef: primarySpanRef,
        adapter: SPAN_NAME_ADAPTER,
      }),
    ).toEqual({
      version: 1,
      status: 'matched',
      adapterId: 'span-name',
      adapterLabel: 'Exact span name',
      sourceRole: 'primary',
      targetRole: 'comparison',
      sourceSpanRef: primarySpanRef,
      targetSpanRef: comparisonSpanRef,
      matchKey: 'Shared operation',
      inspectedSpanCount: 1,
      scanLimit: 1_000_000,
      error: null,
    });
    expect(
      resolveTraceComparisonSpanMatch({
        sourceRole: 'comparison',
        sourceTrace: comparison,
        targetTrace: primary,
        sourceSpanRef: comparisonSpanRef,
        adapter: SPAN_NAME_ADAPTER,
      }),
    ).toMatchObject({
      status: 'matched',
      sourceRole: 'comparison',
      targetRole: 'primary',
      targetSpanRef: primarySpanRef,
    });
  });

  it('never guesses when a key is missing, absent, duplicated, or beyond the scan limit', () => {
    const sourceSpan = createTestSpan('source', 'Target', 0, 1);
    const source = createTestTrace('baseline', [sourceSpan]);
    const sourceSpanRef = getRequiredSpanRef(source.traceGraph, sourceSpan);
    const first = createTestSpan('first', 'Other', 0, 1);
    const second = createTestSpan('second', 'Target', 1, 2);
    const target = createTestTrace('candidate', [first, second]);

    expect(
      resolveTraceComparisonSpanMatch({
        sourceRole: 'primary',
        sourceTrace: source,
        targetTrace: null,
        sourceSpanRef,
        adapter: SPAN_NAME_ADAPTER,
      }),
    ).toMatchObject({ status: 'unavailable', targetSpanRef: null, inspectedSpanCount: 0 });
    expect(
      resolveTraceComparisonSpanMatch({
        sourceRole: 'primary',
        sourceTrace: source,
        targetTrace: createTestTrace('candidate', [first]),
        sourceSpanRef,
        adapter: SPAN_NAME_ADAPTER,
      }),
    ).toMatchObject({ status: 'unresolved', targetSpanRef: null, inspectedSpanCount: 1 });
    expect(
      resolveTraceComparisonSpanMatch({
        sourceRole: 'primary',
        sourceTrace: source,
        targetTrace: target,
        sourceSpanRef,
        adapter: SPAN_NAME_ADAPTER,
        maxInspectedSpans: 1,
      }),
    ).toMatchObject({
      status: 'truncated',
      targetSpanRef: null,
      inspectedSpanCount: 1,
      scanLimit: 1,
    });

    const duplicateTarget = createTestTrace('candidate', [
      createTestSpan('duplicate-a', 'Target', 0, 1),
      createTestSpan('duplicate-b', 'Target', 1, 2),
    ]);
    expect(
      resolveTraceComparisonSpanMatch({
        sourceRole: 'primary',
        sourceTrace: source,
        targetTrace: duplicateTarget,
        sourceSpanRef,
        adapter: SPAN_NAME_ADAPTER,
      }),
    ).toMatchObject({ status: 'ambiguous', targetSpanRef: null, inspectedSpanCount: 2 });

    const missingKeyAdapter: TraceComparisonMatchingAdapter = {
      ...SPAN_NAME_ADAPTER,
      getSpanMatchKey: () => null,
    };
    expect(
      resolveTraceComparisonSpanMatch({
        sourceRole: 'primary',
        sourceTrace: source,
        targetTrace: target,
        sourceSpanRef,
        adapter: missingKeyAdapter,
      }),
    ).toMatchObject({ status: 'missing-key', matchKey: null, inspectedSpanCount: 0 });
    expect(
      resolveTraceComparisonSpanMatch({
        sourceRole: 'primary',
        sourceTrace: source,
        targetTrace: target,
        sourceSpanRef: 999_999 as SpanRef,
        adapter: SPAN_NAME_ADAPTER,
      }),
    ).toMatchObject({ status: 'unresolved', matchKey: null, inspectedSpanCount: 0 });
  });

  it('normalizes limits and rejects invalid keys with bounded stack-free errors', () => {
    const sourceSpan = createTestSpan('source', 'Target', 0, 1);
    const targetSpan = createTestSpan('target', 'Target', 1, 2);
    const source = createTestTrace('baseline', [sourceSpan]);
    const target = createTestTrace('candidate', [targetSpan]);
    const sourceSpanRef = getRequiredSpanRef(source.traceGraph, sourceSpan);
    const error = new Error('adapter failed', { cause: new Error('nested private cause') });
    error.stack = 'private stack';
    const throwingAdapter: TraceComparisonMatchingAdapter = {
      ...SPAN_NAME_ADAPTER,
      getSpanMatchKey: () => {
        throw error;
      },
    };
    const invalid = resolveTraceComparisonSpanMatch({
      sourceRole: 'primary',
      sourceTrace: source,
      targetTrace: target,
      sourceSpanRef,
      adapter: throwingAdapter,
      maxInspectedSpans: -5,
    });
    expect(invalid).toMatchObject({
      status: 'invalid-adapter',
      targetSpanRef: null,
      scanLimit: 1,
      error: 'adapter failed',
    });
    expect(invalid.error).not.toContain('private stack');
    expect(invalid.error).not.toContain('nested private cause');

    const overlongAdapter: TraceComparisonMatchingAdapter = {
      ...SPAN_NAME_ADAPTER,
      id: 'i'.repeat(200),
      label: 'l'.repeat(200),
      getSpanMatchKey: () => 'k'.repeat(257),
    };
    const overlong = resolveTraceComparisonSpanMatch({
      sourceRole: 'primary',
      sourceTrace: source,
      targetTrace: target,
      sourceSpanRef,
      adapter: overlongAdapter,
      maxInspectedSpans: Number.POSITIVE_INFINITY,
    });
    expect(overlong.status).toBe('invalid-adapter');
    expect(overlong.adapterId).toHaveLength(120);
    expect(overlong.adapterLabel).toHaveLength(120);
    expect(overlong.scanLimit).toBe(1_000_000);
    expect(overlong.error?.length).toBeLessThanOrEqual(240);

    const hardCapped = resolveTraceComparisonSpanMatch({
      sourceRole: 'primary',
      sourceTrace: source,
      targetTrace: target,
      sourceSpanRef,
      adapter: SPAN_NAME_ADAPTER,
      maxInspectedSpans: Number.MAX_SAFE_INTEGER,
    });
    expect(hardCapped.scanLimit).toBe(MAX_TRACE_COMPARISON_MATCH_SCAN_LIMIT);
  });
});

describe('buildTraceComparisonAggregateAnalysis', () => {
  it('builds deterministic totals, deltas, ratios, and added/removed/changed groups', () => {
    const primaryA = createTestSpan('primary-a', 'A', 0, 10);
    const primaryB = createTestSpan('primary-b', 'B', 10, 30);
    const comparisonA = createTestSpan('comparison-a', 'A', 100, 115);
    const comparisonC = createTestSpan('comparison-c', 'C', 115, 120);
    const primary = createTestTrace(
      'baseline',
      [primaryA, primaryB],
      [createSameProcessDependency('primary-dependency', primaryA.spanId, primaryB.spanId)],
    );
    const comparison = createTestTrace(
      'candidate',
      [comparisonA, comparisonC],
      [
        createSameProcessDependency(
          'comparison-dependency',
          comparisonA.spanId,
          comparisonC.spanId,
        ),
      ],
    );
    const primaryDependencyReads = vi.spyOn(primary.traceGraph, 'getSpanOutgoingDependencyRefs');
    const comparisonDependencyReads = vi.spyOn(
      comparison.traceGraph,
      'getSpanOutgoingDependencyRefs',
    );

    const analysis = buildTraceComparisonAggregateAnalysis({
      primary,
      comparison,
      adapter: SPAN_NAME_ADAPTER,
    });

    expect(analysis).toMatchObject({
      version: 1,
      status: 'ready',
      adapterId: 'span-name',
      adapterLabel: 'Exact span name',
      primary: { spanCount: 2, durationMs: 30, dependencyCount: 1 },
      comparison: { spanCount: 2, durationMs: 20, dependencyCount: 1 },
      delta: { spanCount: 0, durationMs: -10, dependencyCount: 0 },
      ratio: { spanCount: 1, durationMs: 2 / 3, dependencyCount: 1 },
      overflow: null,
      totalsComplete: true,
      groupsComplete: true,
      groupLimit: 64,
      error: null,
    });
    expect(analysis.primaryScan).toEqual({
      role: 'primary',
      inspectedSpanCount: 2,
      totalSpanCount: 2,
      scanLimit: 1_000_000,
      truncated: false,
      ungroupedSpanCount: 0,
    });
    expect(analysis.groups.map(({ id, change }) => ({ id, change }))).toEqual([
      { id: 'B', change: 'removed' },
      { id: 'C', change: 'added' },
      { id: 'A', change: 'changed' },
    ]);
    expect(analysis.groups.find((group) => group.id === 'A')).toMatchObject({
      id: 'A',
      primary: { spanCount: 1, durationMs: 10, dependencyCount: 1 },
      comparison: { spanCount: 1, durationMs: 15, dependencyCount: 1 },
      delta: { spanCount: 0, durationMs: 5, dependencyCount: 0 },
      ratio: { spanCount: 1, durationMs: 1.5, dependencyCount: 1 },
    });
    expect(primaryDependencyReads).toHaveBeenCalledTimes(2);
    expect(comparisonDependencyReads).toHaveBeenCalledTimes(2);
  });

  it('keeps scan truncation and group overflow explicit and bounded', () => {
    const primary = createTestTrace('baseline', [
      createTestSpan('primary-a', 'A', 0, 10),
      createTestSpan('primary-b', 'B', 10, 30),
    ]);
    const comparison = createTestTrace('candidate', [
      createTestSpan('comparison-a', 'A', 0, 15),
      createTestSpan('comparison-c', 'C', 15, 20),
    ]);

    const overflow = buildTraceComparisonAggregateAnalysis({
      primary,
      comparison,
      adapter: SPAN_NAME_ADAPTER,
      maxGroups: 1,
    });
    expect(overflow).toMatchObject({
      status: 'truncated',
      totalsComplete: true,
      groupsComplete: false,
      groupLimit: 1,
      overflow: {
        primary: { spanCount: 1, durationMs: 20 },
        comparison: { spanCount: 1, durationMs: 5 },
      },
    });
    expect(overflow.groups.map((group) => group.id)).toEqual(['A']);

    const scanLimited = buildTraceComparisonAggregateAnalysis({
      primary,
      comparison,
      adapter: SPAN_NAME_ADAPTER,
      maxInspectedSpansPerTrace: 1.9,
      maxGroups: Number.MAX_SAFE_INTEGER,
    });
    expect(scanLimited).toMatchObject({
      status: 'truncated',
      primary: { spanCount: 1, durationMs: 10 },
      comparison: { spanCount: 1, durationMs: 15 },
      totalsComplete: false,
      groupsComplete: false,
      groupLimit: MAX_TRACE_COMPARISON_AGGREGATE_GROUP_LIMIT,
    });
    expect(scanLimited.primaryScan).toMatchObject({
      inspectedSpanCount: 1,
      totalSpanCount: 2,
      scanLimit: 1,
      truncated: true,
    });
    expect(scanLimited.comparisonScan).toMatchObject({
      inspectedSpanCount: 1,
      totalSpanCount: 2,
      scanLimit: 1,
      truncated: true,
    });
  });

  it('reports ungrouped spans, default grouping, zero baselines, and unavailable peers', () => {
    const primary = createTestTrace('baseline', []);
    const comparisonSpan = createTestSpan('comparison-a', 'A', 0, 5);
    const comparison = createTestTrace('candidate', [comparisonSpan]);
    const adapterWithoutGrouping: TraceComparisonMatchingAdapter = {
      id: 'default-groups',
      label: 'Default groups',
      getSpanMatchKey: (_role, traceGraph, spanRef) => traceGraph.getSpanId(spanRef),
    };

    const defaultGrouped = buildTraceComparisonAggregateAnalysis({
      primary,
      comparison,
      adapter: adapterWithoutGrouping,
    });
    expect(defaultGrouped).toMatchObject({
      status: 'ready',
      primary: { spanCount: 0, durationMs: 0 },
      comparison: { spanCount: 1, durationMs: 5 },
      ratio: { spanCount: null, durationMs: null },
    });
    expect(defaultGrouped.groups).toHaveLength(1);
    expect(defaultGrouped.groups[0]).toMatchObject({
      id: 'all-spans',
      label: 'All spans',
      change: 'added',
    });

    const ungroupedAdapter: TraceComparisonMatchingAdapter = {
      ...SPAN_NAME_ADAPTER,
      getAggregateGroup: () => null,
    };
    const ungrouped = buildTraceComparisonAggregateAnalysis({
      primary,
      comparison,
      adapter: ungroupedAdapter,
    });
    expect(ungrouped.groups).toEqual([]);
    expect(ungrouped.comparisonScan?.ungroupedSpanCount).toBe(1);
    expect(ungrouped.groupsComplete).toBe(true);

    const unavailable = buildTraceComparisonAggregateAnalysis({
      primary: comparison,
      comparison: null,
      adapter: SPAN_NAME_ADAPTER,
    });
    expect(unavailable).toMatchObject({
      status: 'unavailable',
      primary: { spanCount: 0, durationMs: 0 },
      comparison: { spanCount: 0, durationMs: 0 },
      comparisonScan: null,
      totalsComplete: false,
      groupsComplete: false,
    });
  });

  it('marks dependency metrics unavailable when exact sparse adjacency is absent', () => {
    const primaryWithAdjacency = createTestTrace('baseline', [
      createTestSpan('primary-a', 'A', 0, 10),
    ]);
    const primaryGraph = createDatasetRuntimeTraceGraphForTest({
      ...primaryWithAdjacency.traceGraph.traceDataset,
      outgoingDependencyAdjacency: undefined,
    });
    const primaryDependencyReads = vi.spyOn(primaryGraph, 'getSpanOutgoingDependencyRefs');
    const comparison = createTestTrace('candidate', [createTestSpan('comparison-a', 'A', 0, 15)]);

    const analysis = buildTraceComparisonAggregateAnalysis({
      primary: { id: 'baseline', traceGraph: primaryGraph },
      comparison,
      adapter: SPAN_NAME_ADAPTER,
    });

    expect(analysis.primary.dependencyCount).toBeNull();
    expect(analysis.comparison.dependencyCount).toBe(0);
    expect(analysis.delta.dependencyCount).toBeNull();
    expect(analysis.ratio.dependencyCount).toBeNull();
    expect(analysis.groups[0]).toMatchObject({
      primary: { dependencyCount: null },
      comparison: { dependencyCount: 0 },
      delta: { dependencyCount: null },
      ratio: { dependencyCount: null },
    });
    expect(primaryDependencyReads).not.toHaveBeenCalled();
  });

  it('saturates duration sums and ratios to finite JSON values', () => {
    const primary = createTestTrace('baseline', [
      createTestSpan('primary-a', 'A', 0, Number.MAX_VALUE),
      createTestSpan('primary-b', 'B', 0, Number.MAX_VALUE),
    ]);
    const comparison = createTestTrace('candidate', [
      createTestSpan('comparison-a', 'A', 0, Number.MAX_VALUE),
    ]);

    const analysis = buildTraceComparisonAggregateAnalysis({
      primary,
      comparison,
      adapter: SPAN_NAME_ADAPTER,
    });

    expect(analysis.primary.durationMs).toBe(Number.MAX_VALUE);
    expect(analysis.comparison.durationMs).toBe(Number.MAX_VALUE);
    expect(analysis.delta.durationMs).toBe(0);
    expect(analysis.ratio.durationMs).toBe(1);
    expect(Number.isFinite(analysis.primary.durationMs)).toBe(true);
    expect(Number.isFinite(analysis.ratio.durationMs)).toBe(true);
  });

  it('rejects invalid group output without exposing partial metrics or nested errors', () => {
    const primary = createTestTrace('baseline', [createTestSpan('primary-a', 'A', 0, 10)]);
    const comparison = createTestTrace('candidate', [createTestSpan('comparison-a', 'A', 0, 15)]);
    const failure = new Error('group adapter failed', {
      cause: new Error('nested private cause'),
    });
    failure.stack = 'private stack';
    const adapter: TraceComparisonMatchingAdapter = {
      ...SPAN_NAME_ADAPTER,
      getAggregateGroup: () => {
        throw failure;
      },
    };

    const invalid = buildTraceComparisonAggregateAnalysis({ primary, comparison, adapter });
    expect(invalid).toMatchObject({
      status: 'invalid-adapter',
      primary: { spanCount: 0, durationMs: 0, dependencyCount: null },
      comparison: { spanCount: 0, durationMs: 0, dependencyCount: null },
      groups: [],
      overflow: null,
      totalsComplete: false,
      groupsComplete: false,
      error: 'group adapter failed',
    });
    expect(invalid.error).not.toContain('private stack');
    expect(invalid.error).not.toContain('nested private cause');

    const invalidId = buildTraceComparisonAggregateAnalysis({
      primary,
      comparison,
      adapter: {
        ...SPAN_NAME_ADAPTER,
        getAggregateGroup: () => 'x'.repeat(257),
      },
    });
    expect(invalidId.status).toBe('invalid-adapter');
    expect(invalidId.error?.length).toBeLessThanOrEqual(240);

    const boundedError = buildTraceComparisonAggregateAnalysis({
      primary,
      comparison,
      adapter: {
        ...SPAN_NAME_ADAPTER,
        getAggregateGroup: () => {
          throw new Error('x'.repeat(500));
        },
      },
    });
    expect(boundedError.error).toHaveLength(240);
  });
});

const SPAN_NAME_ADAPTER: TraceComparisonMatchingAdapter = {
  id: 'span-name',
  label: 'Exact span name',
  getSpanMatchKey: (_role, traceGraph, spanRef) => traceGraph.getSpanName(spanRef),
  getAggregateGroup: (_role, traceGraph, spanRef) => traceGraph.getSpanName(spanRef),
};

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

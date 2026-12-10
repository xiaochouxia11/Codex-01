import { describe, expect, it, vi } from 'vitest';

import {
  createBlockForProcess,
  createGraphWithBlocks,
  createProcessAwareSelectedCardGraph,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../trace-graph/trace-graph-test-utils';
import { TraceComparisonController } from './trace-comparison-controller';

import type { SpanRef } from '../trace-graph/trace-types';
import type { TraceComparisonMatchingAdapter } from './trace-comparison-analysis';
import type { TraceComparisonViewportPort } from './trace-comparison-controller';

describe('TraceComparisonController', () => {
  it('publishes stable role metadata and observes role-label changes', () => {
    const primarySpan = createTestSpan('primary', 100, 200);
    const comparisonSpan = createTestSpan('comparison', 1_000, 1_100);
    const primary = createTestGraph([primarySpan]);
    const comparison = createTestGraph([comparisonSpan]);
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', label: 'Baseline', traceGraph: primary },
      comparison: { id: 'candidate', label: 'Candidate', traceGraph: comparison },
    });

    expect(controller.getSnapshot()).toMatchObject({
      version: 1,
      revision: 1,
      primary: {
        role: 'primary',
        id: 'baseline',
        label: 'Baseline',
        minTimeMs: 100,
        maxTimeMs: 200,
        durationMs: 100,
        processCount: 1,
        threadCount: 1,
        spanCount: 1,
        dependencyCount: 0,
      },
      comparison: {
        role: 'comparison',
        id: 'candidate',
        label: 'Candidate',
        minTimeMs: 1_000,
        maxTimeMs: 1_100,
        durationMs: 100,
      },
      alignment: { mode: 'manual', traceOffsetMs: 0, traceScale: 1, anchors: [] },
      selection: { sourceRole: null, linkStatus: 'empty' },
      primaryVisibleTimeWindow: { startTimeMs: 100, endTimeMs: 200 },
      comparisonVisibleTimeWindow: { startTimeMs: 1_000, endTimeMs: 1_100 },
    });
    expect(controller.getTraceGraph('primary')).toBe(primary);
    expect(controller.getTraceGraph('comparison')).toBe(comparison);

    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);
    const initialSnapshot = controller.getSnapshot();
    expect(
      controller.syncTraces({
        primary: { id: 'baseline', label: 'Baseline', traceGraph: primary },
        comparison: { id: 'candidate', label: 'Candidate', traceGraph: comparison },
      }),
    ).toBe(initialSnapshot);
    expect(listener).not.toHaveBeenCalled();

    controller.syncTraces({
      primary: { id: 'baseline', label: 'Reference', traceGraph: primary },
      comparison: { id: 'candidate', label: 'Experiment', traceGraph: comparison },
    });
    expect(controller.getSnapshot()).toMatchObject({
      revision: 2,
      primary: { label: 'Reference' },
      comparison: { label: 'Experiment' },
    });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    controller.setTransform(5, 1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('aligns starts, ends, bounds, and caller-supplied anchors', () => {
    const controller = createTimedController();

    expect(controller.alignStarts().alignment).toEqual({
      mode: 'starts',
      traceOffsetMs: 0,
      traceScale: 1,
      anchors: [{ primaryTimeMs: 100, comparisonTimeMs: 1_000, label: 'Trace start' }],
    });
    expect(controller.alignEnds().alignment).toEqual({
      mode: 'ends',
      traceOffsetMs: 100,
      traceScale: 1,
      anchors: [{ primaryTimeMs: 300, comparisonTimeMs: 1_100, label: 'Trace end' }],
    });
    expect(controller.alignBounds().alignment).toEqual({
      mode: 'bounds',
      traceOffsetMs: 0,
      traceScale: 2,
      anchors: [
        { primaryTimeMs: 100, comparisonTimeMs: 1_000, label: 'Trace start' },
        { primaryTimeMs: 300, comparisonTimeMs: 1_100, label: 'Trace end' },
      ],
    });
    expect(controller.convertTime(1_050, 'comparison', 'primary')).toBe(200);
    expect(controller.convertTime(200, 'primary', 'comparison')).toBe(1_050);
    expect(controller.convertTime(123, 'primary', 'primary')).toBe(123);

    expect(
      controller.alignAnchors(
        [{ primaryTimeMs: 180, comparisonTimeMs: 1_020, label: 'Request start' }],
        1.5,
      ).alignment,
    ).toEqual({
      mode: 'anchors',
      traceOffsetMs: 50,
      traceScale: 1.5,
      anchors: [{ primaryTimeMs: 180, comparisonTimeMs: 1_020, label: 'Request start' }],
    });
    expect(
      controller.alignAnchors([
        { primaryTimeMs: 150, comparisonTimeMs: 1_025 },
        { primaryTimeMs: 250, comparisonTimeMs: 1_075 },
      ]).alignment,
    ).toMatchObject({ mode: 'anchors', traceOffsetMs: 0, traceScale: 2 });
  });

  it('links exact stable span ids across graph-local refs and accepts explicit matches', () => {
    const primaryLead = createTestSpan('primary-lead', 100, 110);
    const primaryShared = createTestSpan('shared', 120, 130, 'Primary shared');
    const comparisonShared = createTestSpan('shared', 1_000, 1_010, 'Comparison shared');
    const comparisonTail = createTestSpan('comparison-tail', 1_020, 1_030);
    const primary = createTestGraph([primaryLead, primaryShared]);
    const comparison = createTestGraph([comparisonShared, comparisonTail]);
    const primarySharedRef = getRequiredSpanRef(primary, primaryShared);
    const comparisonSharedRef = getRequiredSpanRef(comparison, comparisonShared);
    const comparisonTailRef = getRequiredSpanRef(comparison, comparisonTail);
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: primary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });

    expect(controller.selectSpan('primary', primarySharedRef).selection).toEqual({
      sourceRole: 'primary',
      primary: {
        role: 'primary',
        spanRef: primarySharedRef,
        spanId: 'shared',
        name: 'Primary shared',
      },
      comparison: {
        role: 'comparison',
        spanRef: comparisonSharedRef,
        spanId: 'shared',
        name: 'Comparison shared',
      },
      linkSelectionBySpanId: true,
      linkStatus: 'exact-id',
    });
    expect(controller.setLinkSelectionBySpanId(false).selection).toMatchObject({
      sourceRole: 'primary',
      primary: { spanRef: primarySharedRef },
      comparison: null,
      linkSelectionBySpanId: false,
      linkStatus: 'disabled',
    });
    expect(controller.setLinkSelectionBySpanId(true).selection).toMatchObject({
      comparison: { spanRef: comparisonSharedRef },
      linkStatus: 'exact-id',
    });
    expect(controller.selectSpan('comparison', comparisonSharedRef).selection).toMatchObject({
      sourceRole: 'comparison',
      primary: { spanRef: primarySharedRef },
      comparison: { spanRef: comparisonSharedRef },
    });
    expect(
      controller.setLinkedSelection({
        sourceRole: 'primary',
        primarySpanRef: primarySharedRef,
        comparisonSpanRef: comparisonTailRef,
      }).selection,
    ).toMatchObject({
      primary: { spanId: 'shared' },
      comparison: { spanId: 'comparison-tail' },
      linkStatus: 'explicit',
    });
    expect(controller.setLinkSelectionBySpanId(false).selection).toMatchObject({
      primary: { spanRef: primarySharedRef },
      comparison: { spanRef: comparisonTailRef },
      linkSelectionBySpanId: false,
      linkStatus: 'explicit',
    });
    expect(controller.setLinkSelectionBySpanId(true).selection).toMatchObject({
      primary: { spanRef: primarySharedRef },
      comparison: { spanRef: comparisonTailRef },
      linkSelectionBySpanId: true,
      linkStatus: 'explicit',
    });
    expect(controller.clearSelection().selection).toMatchObject({
      sourceRole: null,
      primary: null,
      comparison: null,
      linkStatus: 'empty',
    });
  });

  it('reports unresolved exact-id links when the peer id is ambiguous', () => {
    const primarySpan = createTestSpan('selected', 0, 1);
    const primary = createTestGraph([primarySpan]);
    const { graph: duplicateIdGraph } = createProcessAwareSelectedCardGraph();
    const comparison = createRuntimeTraceGraph(duplicateIdGraph);
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: primary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });

    expect(
      controller.selectSpan('primary', getRequiredSpanRef(primary, primarySpan)).selection,
    ).toMatchObject({
      sourceRole: 'primary',
      primary: { spanId: 'selected' },
      comparison: null,
      linkStatus: 'unresolved',
    });
  });

  it('rebinds stable selections across graph facades and resets replaced roles', () => {
    const originalShared = createTestSpan('shared', 100, 110);
    const originalPrimary = createTestGraph([originalShared]);
    const comparisonShared = createTestSpan('shared', 1_000, 1_010);
    const comparison = createTestGraph([comparisonShared]);
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: originalPrimary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });
    controller.alignAnchors(
      [{ primaryTimeMs: 105, comparisonTimeMs: 1_005, label: 'Shared event' }],
      1,
    );
    controller.selectSpan('primary', getRequiredSpanRef(originalPrimary, originalShared));

    const replacementLead = createTestSpan('lead', 50, 60);
    const replacementShared = createTestSpan('shared', 100, 110);
    const replacementPrimary = createTestGraph([replacementLead, replacementShared]);
    const reboundSnapshot = controller.syncTraces({
      primary: { id: 'baseline', label: 'Rebuilt baseline', traceGraph: replacementPrimary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });
    expect(reboundSnapshot.alignment).toMatchObject({
      mode: 'anchors',
      traceOffsetMs: 50,
      traceScale: 1,
      anchors: [{ primaryTimeMs: 105, comparisonTimeMs: 1_005, label: 'Shared event' }],
    });
    expect(reboundSnapshot.selection).toMatchObject({
      primary: { spanRef: getRequiredSpanRef(replacementPrimary, replacementShared) },
      comparison: { spanRef: getRequiredSpanRef(comparison, comparisonShared) },
      linkStatus: 'exact-id',
    });
    expect(reboundSnapshot.primary.label).toBe('Rebuilt baseline');

    const newPrimary = createTestGraph([createTestSpan('new-span', 500, 600)]);
    const resetSnapshot = controller.syncTraces({
      primary: { id: 'replacement-baseline', traceGraph: newPrimary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });
    expect(resetSnapshot.selection.linkStatus).toBe('empty');
    expect(resetSnapshot.alignment.mode).toBe('starts');
    expect(resetSnapshot.primaryVisibleTimeWindow).toEqual({ startTimeMs: 500, endTimeMs: 600 });
  });

  it('recomputes derived alignment and preserves manual offsets after same-id bounds refreshes', () => {
    const primary = createTestGraph([createTestSpan('primary', 100, 300)]);
    const comparison = createTestGraph([createTestSpan('comparison', 1_000, 1_100)]);
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: primary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });
    controller.alignBounds();

    const rebuiltPrimary = createTestGraph([createTestSpan('primary', 50, 350)]);
    const rebuiltComparison = createTestGraph([createTestSpan('comparison', 900, 1_100)]);
    expect(
      controller.syncTraces({
        primary: { id: 'baseline', traceGraph: rebuiltPrimary },
        comparison: { id: 'candidate', traceGraph: rebuiltComparison },
      }).alignment,
    ).toEqual({
      mode: 'bounds',
      traceOffsetMs: 0,
      traceScale: 1.5,
      anchors: [
        { primaryTimeMs: 50, comparisonTimeMs: 900, label: 'Trace start' },
        { primaryTimeMs: 350, comparisonTimeMs: 1_100, label: 'Trace end' },
      ],
    });

    controller.setTransform(42, 2);
    const refreshedPrimary = createTestGraph([createTestSpan('primary', 0, 400)]);
    const refreshedComparison = createTestGraph([createTestSpan('comparison', 800, 1_200)]);
    expect(
      controller.syncTraces({
        primary: { id: 'baseline', traceGraph: refreshedPrimary },
        comparison: { id: 'candidate', traceGraph: refreshedComparison },
      }).alignment,
    ).toEqual({
      mode: 'manual',
      traceOffsetMs: 42,
      traceScale: 2,
      anchors: [],
    });
  });

  it('publishes synchronized windows and maps navigation into the primary clock', () => {
    const centerOnTime = vi.fn();
    const fitTimeWindow = vi.fn();
    const resetView = vi.fn();
    const controller = createTimedController({
      centerOnTime,
      fitTimeWindow,
      resetView,
    });
    controller.alignBounds();

    expect(
      controller.observePrimaryVisibleTimeWindow({ startTimeMs: 150, endTimeMs: 250 }),
    ).toMatchObject({
      primaryVisibleTimeWindow: { startTimeMs: 150, endTimeMs: 250 },
      comparisonVisibleTimeWindow: { startTimeMs: 1_025, endTimeMs: 1_075 },
    });
    expect(controller.centerOnTime('comparison', 1_050)).toBe(true);
    expect(centerOnTime).toHaveBeenCalledWith(200);
    expect(controller.fitTimeWindow('comparison', { startTimeMs: 1_025, endTimeMs: 1_075 })).toBe(
      true,
    );
    expect(fitTimeWindow).toHaveBeenCalledWith(150, 250);
    expect(controller.fitTimeWindow('primary', { startTimeMs: 125, endTimeMs: 175 })).toBe(true);
    expect(fitTimeWindow).toHaveBeenLastCalledWith(125, 175);
    expect(controller.resetView()).toBe(true);
    expect(resetView).toHaveBeenCalledTimes(1);

    const unavailableController = createTimedController();
    expect(unavailableController.centerOnTime('primary', 150)).toBe(false);
    expect(
      unavailableController.fitTimeWindow('primary', { startTimeMs: 125, endTimeMs: 175 }),
    ).toBe(false);
    expect(unavailableController.resetView()).toBe(false);
  });

  it('normalizes zero-width graph bounds and viewport requests', () => {
    const primary = createTestGraph([createTestSpan('primary-point', 42, 42)]);
    const comparison = createTestGraph([createTestSpan('comparison-point', 1_000, 1_000)]);
    const fitTimeWindow = vi.fn();
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: primary },
      comparison: { id: 'candidate', traceGraph: comparison },
      getViewportPort: () => ({
        centerOnTime: vi.fn(),
        fitTimeWindow,
        resetView: vi.fn(),
      }),
    });

    expect(controller.getSnapshot()).toMatchObject({
      primaryVisibleTimeWindow: { startTimeMs: 42, endTimeMs: 43 },
      comparisonVisibleTimeWindow: { startTimeMs: 1_000, endTimeMs: 1_001 },
    });
    expect(controller.observePrimaryVisibleTimeWindow({ startTimeMs: 42, endTimeMs: 42 })).toBe(
      controller.getSnapshot(),
    );
    expect(controller.fitTimeWindow('comparison', { startTimeMs: 1_000, endTimeMs: 1_000 })).toBe(
      true,
    );
    expect(fitTimeWindow).toHaveBeenCalledWith(42, 43);
  });

  it('publishes adapter-defined matches and clears adapter peers across graph facades', () => {
    const primarySpan = createTestSpan('primary-id', 0, 10, 'Shared operation');
    const comparisonSpan = createTestSpan('comparison-id', 100, 115, 'Shared operation');
    const primary = createTestGraph([primarySpan]);
    const comparison = createTestGraph([comparisonSpan]);
    const primarySpanRef = getRequiredSpanRef(primary, primarySpan);
    const comparisonSpanRef = getRequiredSpanRef(comparison, comparisonSpan);
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: primary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });

    const result = controller.selectSpanWithMatchingAdapter(
      'primary',
      primarySpanRef,
      SPAN_NAME_ADAPTER,
    );
    expect(result.match).toMatchObject({
      status: 'matched',
      sourceSpanRef: primarySpanRef,
      targetSpanRef: comparisonSpanRef,
      matchKey: 'Shared operation',
    });
    expect(result.snapshot.selection).toMatchObject({
      sourceRole: 'primary',
      primary: { spanId: 'primary-id' },
      comparison: { spanId: 'comparison-id' },
      linkStatus: 'adapter-key',
    });
    expect(result.visualOverlay).toMatchObject({
      status: 'ready',
      pairLimit: 1,
      pairs: [
        expect.objectContaining({
          id: 'active-selection:0',
          change: 'changed',
          direction: 'regression',
        }),
      ],
    });
    expect(controller.setLinkSelectionBySpanId(false).selection).toMatchObject({
      comparison: { spanId: 'comparison-id' },
      linkSelectionBySpanId: false,
      linkStatus: 'adapter-key',
    });
    expect(controller.setLinkSelectionBySpanId(true).selection).toMatchObject({
      comparison: { spanId: 'comparison-id' },
      linkSelectionBySpanId: true,
      linkStatus: 'adapter-key',
    });

    const replacementPrimarySpan = createTestSpan('primary-id', 20, 30, 'Shared operation');
    const replacementComparisonSpan = createTestSpan(
      'comparison-id',
      120,
      135,
      'Different operation',
    );
    const replacementPrimary = createTestGraph([
      createTestSpan('primary-lead', 0, 1),
      replacementPrimarySpan,
    ]);
    const replacementComparison = createTestGraph([
      createTestSpan('comparison-lead', 100, 101),
      replacementComparisonSpan,
    ]);
    expect(
      controller.syncTraces({
        primary: { id: 'baseline', traceGraph: replacementPrimary },
        comparison: { id: 'candidate', traceGraph: replacementComparison },
      }).selection,
    ).toMatchObject({
      primary: { spanRef: getRequiredSpanRef(replacementPrimary, replacementPrimarySpan) },
      comparison: null,
      linkStatus: 'adapter-unresolved',
    });
  });

  it('retains adapter sources while unresolved matches cross preferences and graph facades', () => {
    const primarySpan = createTestSpan('shared-id', 0, 10, 'Primary operation');
    const comparisonSpan = createTestSpan('shared-id', 100, 115, 'Different operation');
    const primary = createTestGraph([primarySpan]);
    const comparison = createTestGraph([comparisonSpan]);
    const primarySpanRef = getRequiredSpanRef(primary, primarySpan);
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: primary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });

    const unresolved = controller.selectSpanWithMatchingAdapter(
      'primary',
      primarySpanRef,
      SPAN_NAME_ADAPTER,
    );
    expect(unresolved.snapshot.selection).toMatchObject({
      primary: { spanId: 'shared-id' },
      comparison: null,
      linkStatus: 'adapter-unresolved',
    });
    expect(unresolved.visualOverlay).toMatchObject({
      status: 'ready',
      pairs: [expect.objectContaining({ change: 'removed', direction: 'neutral' })],
    });
    expect(controller.setLinkSelectionBySpanId(false).selection).toMatchObject({
      comparison: null,
      linkSelectionBySpanId: false,
      linkStatus: 'adapter-unresolved',
    });
    expect(controller.setLinkSelectionBySpanId(true).selection).toMatchObject({
      comparison: null,
      linkSelectionBySpanId: true,
      linkStatus: 'adapter-unresolved',
    });

    const replacementPrimarySpan = createTestSpan('shared-id', 20, 30, 'Primary operation');
    const replacementComparisonSpan = createTestSpan('shared-id', 120, 135, 'Different operation');
    expect(
      controller.syncTraces({
        primary: { id: 'baseline', traceGraph: createTestGraph([replacementPrimarySpan]) },
        comparison: {
          id: 'candidate',
          traceGraph: createTestGraph([replacementComparisonSpan]),
        },
      }).selection,
    ).toMatchObject({
      primary: { spanId: 'shared-id' },
      comparison: null,
      linkStatus: 'adapter-unresolved',
    });
  });

  it('maps bounded adapter outcomes and exposes aggregate analysis through the controller', () => {
    const sourceSpan = createTestSpan('source', 0, 10, 'Target');
    const primary = createTestGraph([sourceSpan]);
    const sourceSpanRef = getRequiredSpanRef(primary, sourceSpan);
    const firstTarget = createTestSpan('first-target', 100, 105, 'Other');
    const matchingTarget = createTestSpan('matching-target', 105, 115, 'Target');
    const comparison = createTestGraph([firstTarget, matchingTarget]);
    const controller = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: primary },
      comparison: { id: 'candidate', traceGraph: comparison },
    });

    const truncated = controller.selectSpanWithMatchingAdapter(
      'primary',
      sourceSpanRef,
      SPAN_NAME_ADAPTER,
      {
        maxInspectedSpans: 1,
      },
    );
    expect(truncated.snapshot.selection.linkStatus).toBe('match-truncated');
    expect(truncated.visualOverlay).toBeNull();
    expect(
      controller.selectSpanWithMatchingAdapter('primary', sourceSpanRef, {
        ...SPAN_NAME_ADAPTER,
        getSpanMatchKey: () => null,
      }).snapshot.selection.linkStatus,
    ).toBe('missing-match-key');
    expect(
      controller.selectSpanWithMatchingAdapter('primary', sourceSpanRef, {
        ...SPAN_NAME_ADAPTER,
        getSpanMatchKey: () => {
          throw new Error('invalid adapter');
        },
      }).snapshot.selection.linkStatus,
    ).toBe('invalid-adapter');

    const ambiguousComparison = createTestGraph([
      createTestSpan('duplicate-a', 100, 105, 'Target'),
      createTestSpan('duplicate-b', 105, 115, 'Target'),
    ]);
    controller.syncTraces({
      primary: { id: 'baseline', traceGraph: primary },
      comparison: { id: 'candidate', traceGraph: ambiguousComparison },
    });
    expect(
      controller.selectSpanWithMatchingAdapter('primary', sourceSpanRef, SPAN_NAME_ADAPTER).snapshot
        .selection.linkStatus,
    ).toBe('ambiguous-match-key');

    const analysis = controller.buildAggregateAnalysis(SPAN_NAME_ADAPTER, { maxGroups: 1 });
    expect(analysis).toMatchObject({
      status: 'ready',
      primary: { spanCount: 1, durationMs: 10 },
      comparison: { spanCount: 2, durationMs: 15 },
      groupLimit: 1,
      groupsComplete: true,
    });

    const primaryOnlyController = new TraceComparisonController({
      primary: { id: 'baseline', traceGraph: primary },
    });
    expect(
      primaryOnlyController.selectSpanWithMatchingAdapter(
        'primary',
        sourceSpanRef,
        SPAN_NAME_ADAPTER,
      ).snapshot.selection.linkStatus,
    ).toBe('adapter-unresolved');
    expect(primaryOnlyController.buildAggregateAnalysis(SPAN_NAME_ADAPTER).status).toBe(
      'unavailable',
    );
  });

  it('rejects invalid alignment, selection, trace, and lifecycle inputs', () => {
    const primarySpan = createTestSpan('primary', 0, 1);
    const primary = createTestGraph([primarySpan]);
    expect(
      () =>
        new TraceComparisonController({
          primary: { id: '  ', traceGraph: primary },
        }),
    ).toThrow('non-empty stable id');

    const controller = new TraceComparisonController({
      primary: { id: 'primary', traceGraph: primary },
    });
    expect(() => controller.alignStarts()).toThrow('comparison trace is required');
    expect(() => controller.convertTime(0, 'primary', 'comparison')).toThrow(
      'comparison trace is required',
    );
    expect(() => controller.setTransform(Number.NaN, 1)).toThrow('finite number');
    expect(() => controller.setTransform(0, 0)).toThrow('greater than zero');
    expect(() =>
      controller.observePrimaryVisibleTimeWindow({ startTimeMs: 1, endTimeMs: 0 }),
    ).toThrow('greater than startTimeMs');
    expect(() => controller.selectSpan('primary', 999_999 as SpanRef)).toThrow('not available');
    expect(() =>
      controller.setLinkedSelection({
        sourceRole: 'primary',
        primarySpanRef: null,
        comparisonSpanRef: null,
      }),
    ).toThrow('primary source selection');

    const timedController = createTimedController();
    expect(() => timedController.alignAnchors([])).toThrow('one or two');
    expect(() =>
      timedController.alignAnchors([
        { primaryTimeMs: 100, comparisonTimeMs: 1_000 },
        { primaryTimeMs: 200, comparisonTimeMs: 1_000 },
      ]),
    ).toThrow('distinct comparison timestamps');
    expect(() =>
      timedController.alignAnchors(
        [
          { primaryTimeMs: 100, comparisonTimeMs: 1_000 },
          { primaryTimeMs: 300, comparisonTimeMs: 1_100 },
        ],
        1,
      ),
    ).toThrow('conflicts');
    timedController.dispose();
    timedController.dispose();
    expect(() => timedController.setTransform(0, 1)).toThrow('disposed');
    expect(() => timedController.subscribe(() => undefined)).toThrow('disposed');
  });
});

const SPAN_NAME_ADAPTER: TraceComparisonMatchingAdapter = {
  id: 'span-name',
  label: 'Exact span name',
  getSpanMatchKey: (_role, traceGraph, spanRef) => traceGraph.getSpanName(spanRef),
  getAggregateGroup: (_role, traceGraph, spanRef) => traceGraph.getSpanName(spanRef),
};

/** Creates one single-process test span. */
function createTestSpan(spanId: string, startTimeMs: number, endTimeMs: number, name = spanId) {
  return createBlockForProcess({
    spanId,
    processId: 'rank-1',
    threadId: 'thread-1',
    name,
    startTimeMs,
    endTimeMs,
  });
}

/** Creates one runtime graph from test spans. */
function createTestGraph(
  spans: readonly ReturnType<typeof createTestSpan>[],
  dependencies: readonly ReturnType<typeof createSameProcessDependency>[] = [],
) {
  return createRuntimeTraceGraph(createGraphWithBlocks([...spans], [...dependencies]));
}

/** Creates the standard different-duration comparison fixture. */
function createTimedController(viewportPort?: TraceComparisonViewportPort) {
  const primary = createTestGraph([createTestSpan('primary', 100, 300)]);
  const comparison = createTestGraph([createTestSpan('comparison', 1_000, 1_100)]);
  return new TraceComparisonController({
    primary: { id: 'baseline', traceGraph: primary },
    comparison: { id: 'candidate', traceGraph: comparison },
    getViewportPort: viewportPort ? () => viewportPort : undefined,
  });
}

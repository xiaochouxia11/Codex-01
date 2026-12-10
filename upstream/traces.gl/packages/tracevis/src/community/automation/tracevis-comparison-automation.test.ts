import { describe, expect, it, vi } from 'vitest';

import { CommandManager } from '../panels/lib/commands/command-manager';
import {
  buildTracevisAutomationComparisonSummaryResult,
  registerTraceComparisonAutomationCommands,
  TRACEVIS_COMPARISON_AUTOMATION_COMMAND_IDS,
} from './tracevis-comparison-automation';

import type {
  EmbeddedTraceContext,
  EmbeddedTraceController,
  TraceComparisonController,
  TraceComparisonMatchingAdapter,
} from '../trace-layers/trace';
import type { TracevisAutomationComparisonSource } from './tracevis-comparison-automation';

describe('traces.gl comparison automation provider', () => {
  it('registers a bounded optional command and cleans it up idempotently', () => {
    const manager = new CommandManager();
    const cleanup = registerTraceComparisonAutomationCommands({
      manager,
      getController: () => null,
      getComparisonSource: () => null,
    });

    expect(manager.listCommands({ exposure: 'automation' }).map(({ id }) => id)).toEqual(
      TRACEVIS_COMPARISON_AUTOMATION_COMMAND_IDS,
    );
    cleanup();
    cleanup();
    expect(manager.hasCommand('tracevis.trace.getComparisonSummary')).toBe(false);
  });

  it('preserves unloaded and comparison-not-ready results', async () => {
    const manager = new CommandManager();
    let controller: EmbeddedTraceController | null = null;
    registerTraceComparisonAutomationCommands({
      manager,
      getController: () => controller,
      getComparisonSource: () => null,
    });

    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.getComparisonSummary',
        {},
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({ error: { code: 'viewer_not_ready' }, context: null });

    controller = createController();
    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.getComparisonSummary',
        {},
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({
      error: { code: 'comparison_not_ready' },
      comparison: null,
      context: { sourceKind: 'test' },
    });
  });

  it('uses the current comparison provider and strips refs and theme colors', async () => {
    const manager = new CommandManager();
    const controller = createController();
    let fixture = createComparisonSource('candidate-a', 1.5);
    registerTraceComparisonAutomationCommands({
      manager,
      getController: () => controller,
      getComparisonSource: () => fixture.source,
    });

    const first = await manager.executeCommandAsync(
      'tracevis.trace.getComparisonSummary',
      { maxInspectedSpansPerTrace: 12_000, maxGroups: 7 },
      { exposure: 'automation' },
    );
    expect(first).toMatchObject({
      ok: true,
      comparison: {
        primary: { id: 'primary', label: 'Primary trace' },
        comparison: { id: 'comparison', label: 'Comparison trace' },
        selectedPair: {
          change: 'changed',
          primary: { spanId: 'primary-span', durationMs: 10 },
          comparison: { spanId: 'comparison-span', durationMs: 15 },
        },
        analysis: { ratio: { durationMs: 1.5 } },
      },
    });
    expect(JSON.stringify(first)).not.toContain('spanRef');
    expect(JSON.stringify(first)).not.toContain('style');
    expect(fixture.buildAggregateAnalysis).toHaveBeenCalledWith(fixture.matchingAdapter, {
      maxInspectedSpansPerTrace: 12_000,
      maxGroups: 7,
    });

    fixture = createComparisonSource('candidate-b', 0.5);
    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.getComparisonSummary',
        { includeSelection: false },
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({
      comparison: { comparison: { id: 'comparison' }, selectedPair: null },
    });
    expect(fixture.buildSelectionVisualOverlay).not.toHaveBeenCalled();
  });

  it('rejects unknown and out-of-bounds command arguments before dispatch', async () => {
    const manager = new CommandManager();
    const fixture = createComparisonSource('candidate', 1);
    registerTraceComparisonAutomationCommands({
      manager,
      getController: () => createController(),
      getComparisonSource: () => fixture.source,
    });

    for (const args of [
      { maxGroups: 65 },
      { maxInspectedSpansPerTrace: 250_001 },
      { includeSelection: 'yes' },
      { rawTrace: true },
    ]) {
      await expect(
        manager.executeCommandAsync('tracevis.trace.getComparisonSummary', args, {
          exposure: 'automation',
        }),
      ).resolves.toBeInstanceOf(Error);
    }
    expect(fixture.buildAggregateAnalysis).not.toHaveBeenCalled();
  });

  it('enforces limits and redacts host trace identities in the direct summary builder', () => {
    const fixture = createComparisonSource('/workspace/private-candidate.json', 1);
    const result = buildTracevisAutomationComparisonSummaryResult(
      createController(),
      fixture.source,
    );

    expect(result).toMatchObject({
      comparison: {
        primary: { id: 'primary', label: 'Primary trace' },
        comparison: { id: 'comparison', label: 'Comparison trace' },
      },
    });
    expect(JSON.stringify(result)).not.toContain('/workspace');

    for (const options of [
      { maxInspectedSpansPerTrace: 250_001 },
      { maxGroups: 65 },
      { maxGroups: 1.5 },
    ]) {
      expect(() =>
        buildTracevisAutomationComparisonSummaryResult(createController(), fixture.source, options),
      ).toThrow(/must be an integer between/);
    }
    expect(fixture.buildAggregateAnalysis).toHaveBeenCalledTimes(1);
  });
});

/** Creates one bounded primary controller for comparison provider tests. */
function createController(): EmbeddedTraceController {
  const context: EmbeddedTraceContext = {
    version: 1,
    sourceKind: 'test',
    engineRevision: 1,
    selectedSpanCount: 0,
    selectedSpans: [],
    selectedSpansTruncated: false,
    visibleTimeWindow: { startTimeMs: 0, endTimeMs: 10 },
    displayedProcessCount: 1,
    totalProcessCount: 1,
  };
  return { getContext: () => context } as unknown as EmbeddedTraceController;
}

/** Creates one replaceable comparison source without exposing graph objects. */
function createComparisonSource(comparisonId: string, durationRatio: number) {
  const comparisonDurationMs = 10 * durationRatio;
  const matchingAdapter = {
    id: 'exact-name',
    label: 'Exact name',
  } as TraceComparisonMatchingAdapter;
  const buildAggregateAnalysis = vi.fn(() => ({
    version: 1,
    status: 'ready',
    adapterId: matchingAdapter.id,
    adapterLabel: matchingAdapter.label,
    primary: { spanCount: 1, durationMs: 10, dependencyCount: 0 },
    comparison: { spanCount: 1, durationMs: comparisonDurationMs, dependencyCount: 0 },
    delta: { spanCount: 0, durationMs: comparisonDurationMs - 10, dependencyCount: 0 },
    ratio: { spanCount: 1, durationMs: durationRatio, dependencyCount: null },
    groups: [],
    overflow: null,
    primaryScan: {
      role: 'primary',
      inspectedSpanCount: 1,
      totalSpanCount: 1,
      scanLimit: 100_000,
      truncated: false,
      ungroupedSpanCount: 0,
    },
    comparisonScan: {
      role: 'comparison',
      inspectedSpanCount: 1,
      totalSpanCount: 1,
      scanLimit: 100_000,
      truncated: false,
      ungroupedSpanCount: 0,
    },
    totalsComplete: true,
    groupsComplete: true,
    groupLimit: 32,
    error: null,
  }));
  const buildSelectionVisualOverlay = vi.fn(() => ({
    pairs: [
      {
        id: 'selection',
        label: 'render',
        primary: {
          role: 'primary',
          spanRef: 1,
          name: 'render',
          startTimeMs: 0,
          durationMs: 10,
          outgoingDependencyCount: 0,
        },
        comparison: {
          role: 'comparison',
          spanRef: 2,
          name: 'render',
          startTimeMs: 100,
          durationMs: comparisonDurationMs,
          outgoingDependencyCount: 0,
        },
        change: 'changed',
        direction: durationRatio > 1 ? 'regression' : 'improvement',
        delta: { durationMs: comparisonDurationMs - 10, outgoingDependencyCount: 0 },
        ratio: { duration: durationRatio, outgoingDependencyCount: null },
        style: { fillColor: [1, 2, 3, 4], lineColor: [1, 2, 3, 4] },
      },
    ],
  }));
  const controller = {
    getSnapshot: () => ({
      version: 1,
      revision: 3,
      primary: {
        role: 'primary',
        id: 'baseline',
        label: 'Baseline',
        minTimeMs: 0,
        maxTimeMs: 10,
        durationMs: 10,
        processCount: 1,
        threadCount: 1,
        spanCount: 1,
        dependencyCount: 0,
      },
      comparison: {
        role: 'comparison',
        id: comparisonId,
        label: `Candidate ${comparisonId}`,
        minTimeMs: 100,
        maxTimeMs: 100 + comparisonDurationMs,
        durationMs: comparisonDurationMs,
        processCount: 1,
        threadCount: 1,
        spanCount: 1,
        dependencyCount: 0,
      },
      alignment: { mode: 'starts', traceOffsetMs: 0, traceScale: 1, anchors: [] },
      selection: {
        sourceRole: 'primary',
        primary: { role: 'primary', spanRef: 1, spanId: 'primary-span', name: 'render' },
        comparison: {
          role: 'comparison',
          spanRef: 2,
          spanId: 'comparison-span',
          name: 'render',
        },
        linkSelectionBySpanId: true,
        linkStatus: 'explicit',
      },
      primaryVisibleTimeWindow: { startTimeMs: 0, endTimeMs: 10 },
      comparisonVisibleTimeWindow: { startTimeMs: 100, endTimeMs: 110 },
    }),
    buildAggregateAnalysis,
    buildSelectionVisualOverlay,
  } as unknown as TraceComparisonController;
  return {
    source: { controller, matchingAdapter } as TracevisAutomationComparisonSource,
    matchingAdapter,
    buildAggregateAnalysis,
    buildSelectionVisualOverlay,
  };
}

import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import { resolveTraceSpanTimingEndTimeFields } from '../trace-graph-accessors';
import { TraceGraph } from '../trace-graph/trace-graph';
import { createRuntimeTraceGraph as createDatasetRuntimeTraceGraph } from '../trace-graph/trace-graph-test-fixtures';
import { getRequiredThreadRef } from '../trace-graph/trace-graph-test-utils';
import { buildTraceLayoutGeometryDerivationContext } from '../trace-layout/trace-derived-geometry';
import {
  buildTraceLayoutForSpanRefs,
  buildTraceLayouts,
} from '../trace-layout/trace-geometry-layout';
import { fillGeneratedPrimarySpanBoundingBoxFromFields } from '../trace-layout/trace-geometry-layout-computation';
import {
  fillTraceLayoutSpanGeometry,
  getTraceLayoutSpanLaneIndex,
  hasTraceLayoutSpanLaneIndex,
} from '../trace-layout/trace-layout';

import type { ProcessRef, ThreadRef } from '../trace-graph/trace-id-encoder';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type {
  SpanRef,
  TraceProcess,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../trace-graph/trace-types';
import type { TraceLayout } from '../trace-layout/trace-layout';

describe('buildTraceLayoutForSpanRefs focused selection layout', () => {
  const baseSettings: Pick<
    TraceVisSettings,
    | 'sameProcessDependencyMode'
    | 'layoutDensity'
    | 'sortThreads'
    | 'maxVisibleLanesPerThread'
    | 'maxVisibleLanesUnlimited'
    | 'trackAggregationMode'
    | 'showCrossProcessDependencies'
    | 'threadDisplayMode'
    | 'selectedThreadNames'
    | 'processLayoutMode'
    | 'spanFilter'
  > = {
    showCrossProcessDependencies: true,
    threadDisplayMode: 'all',
    selectedThreadNames: undefined,
    sortThreads: false,
    sameProcessDependencyMode: 'all',
    processLayoutMode: 'interleaved',
    layoutDensity: 'comfortable',
    maxVisibleLanesPerThread: undefined,
    maxVisibleLanesUnlimited: undefined,
    trackAggregationMode: 'separate-threads',
    spanFilter: '',
  };

  it('hides processes with no focused spans and preserves selected process row metadata', () => {
    const unselectedRank = createRankWithSpans('rank-unselected', 0, [{ start: 20, end: 21 }]);
    const selectedRank = createRankWithSpans('rank-selected', 1, [
      { start: 0, end: 20 },
      { start: 1, end: 19 },
      { start: 2, end: 18 },
    ]);
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace([unselectedRank, selectedRank], [], { name: 'focused-process-filter' }),
    );
    const [layout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: baseSettings,
    });
    const selectedSpan = selectedRank.spans[2]!;
    const selectedSpanRef = getLayoutSpanRef(layout, selectedSpan.spanId);
    const selectedProcessRef = getRequiredProcessRef(traceGraph, selectedRank.processId);
    const selectedThreadRef = traceGraph.getThreadRefsByProcessRef(selectedProcessRef)[0];
    const selectedLaneIndex = getTraceLayoutSpanLaneIndex(layout, selectedSpanRef);

    const focusedLayout = buildFocusedLayout({
      traceGraph,
      traceLayout: layout,
      spanRefs: [selectedSpanRef],
    });

    expect(selectedLaneIndex).toBeGreaterThan(0);
    const selectedRow = focusedLayout.renderRows.find(
      (row) => row.processId === selectedRank.processId,
    );

    expect(selectedRow).toMatchObject({
      processId: selectedRank.processId,
      processRef: selectedProcessRef,
      name: selectedRank.name,
      rankNum: selectedRank.rankNum,
    });
    expect(selectedRow?.threadRefs).toEqual([selectedThreadRef]);
    expect(getLayoutThread(focusedLayout, unselectedRank.threads[0]!.threadId)?.visible).not.toBe(
      true,
    );
    expect(
      getLayoutThread(focusedLayout, selectedSpan.threadId)?.lanes?.visibleLaneIndices,
    ).toEqual([selectedLaneIndex]);
    expect(
      getLayoutThread(focusedLayout, selectedSpan.threadId)?.lanes?.laneYPositions,
    ).toHaveLength(1);
  });

  it.each(['separate-threads', 'combine-threads'] as const)(
    'hides unrelated spans sharing a focused lane in %s mode',
    (trackAggregationMode) => {
      const rank = createRankWithSpans('rank-focused-shared-lane', 0, [
        { start: 0, end: 10 },
        { start: 11, end: 20 },
      ]);
      const traceGraph = createRuntimeTraceGraph(
        buildJSONTrace([rank], [], { name: 'focused-shared-lane' }),
      );
      const settings = { ...baseSettings, trackAggregationMode };
      const [layout] = buildTraceLayouts({ traceGraphs: [traceGraph], settings });
      const focusedSpanRef = getProcessSpanRef(traceGraph, rank.processId, rank.spans[0]!.spanId);
      const unrelatedSpanRef = getProcessSpanRef(traceGraph, rank.processId, rank.spans[1]!.spanId);
      const focusedGeometry = { x1: -1, y1: -1, x2: -1, y2: -1 };
      const unrelatedGeometry = { x1: -1, y1: -1, x2: -1, y2: -1 };

      expect(getTraceLayoutSpanLaneIndex(layout, focusedSpanRef)).toBe(
        getTraceLayoutSpanLaneIndex(layout, unrelatedSpanRef),
      );

      const focusedLayout = buildTraceLayoutForSpanRefs({
        traceGraph,
        traceLayout: layout,
        spanRefs: [focusedSpanRef],
        settings,
      });

      expect(hasTraceLayoutSpanLaneIndex(focusedLayout, focusedSpanRef)).toBe(true);
      expect(hasTraceLayoutSpanLaneIndex(focusedLayout, unrelatedSpanRef)).toBe(false);
      expect(
        fillTraceLayoutSpanGeometry({
          traceLayout: focusedLayout,
          spanRef: focusedSpanRef,
          target: focusedGeometry,
        }),
      ).toBe(true);
      expect(
        fillTraceLayoutSpanGeometry({
          traceLayout: focusedLayout,
          spanRef: unrelatedSpanRef,
          target: unrelatedGeometry,
        }),
      ).toBe(false);
      expect(unrelatedGeometry).toEqual({ x1: 0, y1: 0, x2: 0, y2: 0 });
    },
  );

  it('includes focused spans from processes hidden by the source thread filter', () => {
    const selectedRank = createRankWithSpans('rank-selected', 0, [{ start: 0, end: 10 }]);
    const dependencyRank = createRankWithSpans('rank-dependency', 1, [{ start: 1, end: 9 }]);
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace([selectedRank, dependencyRank], [], { name: 'focused-hidden-process' }),
    );
    const [layout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: {
        ...baseSettings,
        threadDisplayMode: 'selected',
        selectedThreadNames: [selectedRank.threads[0]!.name],
      },
    });
    const selectedSpanRef = getProcessSpanRef(
      traceGraph,
      selectedRank.processId,
      selectedRank.spans[0]!.spanId,
    );
    const dependencySpanRef = getProcessSpanRef(
      traceGraph,
      dependencyRank.processId,
      dependencyRank.spans[0]!.spanId,
    );
    const dependencyGeometry = { x1: 0, y1: 0, x2: 0, y2: 0 };

    expect(getLayoutThread(layout, dependencyRank.threads[0]!.threadId)?.visible).not.toBe(true);

    const focusedLayout = buildFocusedLayout({
      traceGraph,
      traceLayout: layout,
      spanRefs: [selectedSpanRef, dependencySpanRef],
    });

    expect(focusedLayout.renderRows.map((row) => row.processId)).toEqual([
      selectedRank.processId,
      dependencyRank.processId,
    ]);
    expect(getLayoutThread(focusedLayout, dependencyRank.threads[0]!.threadId)?.visible).toBe(true);
    expect(hasTraceLayoutSpanLaneIndex(focusedLayout, dependencySpanRef)).toBe(true);
    expect(
      fillTraceLayoutSpanGeometry({
        traceLayout: focusedLayout,
        spanRef: dependencySpanRef,
        target: dependencyGeometry,
      }),
    ).toBe(true);
  });

  it.each(['process', 'thread'] as const)(
    'expands focused dependency spans hidden by a collapsed %s',
    (collapsedOwner) => {
      const selectedRank = createRankWithSpans('rank-selected', 0, [{ start: 0, end: 10 }]);
      const dependencyRank = createRankWithSpans('rank-dependency', 1, [
        { start: 0, end: 10 },
        { start: 1, end: 9 },
      ]);
      const traceGraph = createRuntimeTraceGraph(
        buildJSONTrace([selectedRank, dependencyRank], [], {
          name: 'focused-collapsed-dependency',
        }),
      );
      const dependencyProcessRef = getRequiredProcessRef(traceGraph, dependencyRank.processId);
      const dependencyThreadRef = getRequiredThreadRef(
        traceGraph,
        dependencyRank.threads[0]!.threadId,
      );
      const collapseState = {
        graphs: [
          {
            collapsedProcessRefs: new Set<ProcessRef>(
              collapsedOwner === 'process' ? [dependencyProcessRef] : [],
            ),
            collapsedThreadRefs: new Set<ThreadRef>(
              collapsedOwner === 'thread' ? [dependencyThreadRef] : [],
            ),
            expandedThreadRefs: new Set<ThreadRef>(),
          },
        ],
      };
      const [layout] = buildTraceLayouts({
        traceGraphs: [traceGraph],
        settings: baseSettings,
        collapseState,
      });
      const selectedSpanRef = getProcessSpanRef(
        traceGraph,
        selectedRank.processId,
        selectedRank.spans[0]!.spanId,
      );
      const dependencySpanRef = getProcessSpanRef(
        traceGraph,
        dependencyRank.processId,
        dependencyRank.spans[1]!.spanId,
      );
      const dependencyGeometry = { x1: 0, y1: 0, x2: 0, y2: 0 };

      expect(
        fillTraceLayoutSpanGeometry({
          traceLayout: layout,
          spanRef: dependencySpanRef,
          target: dependencyGeometry,
        }),
      ).toBe(false);

      const focusedLayout = buildTraceLayoutForSpanRefs({
        traceGraph,
        traceLayout: layout,
        spanRefs: [selectedSpanRef, dependencySpanRef],
        settings: baseSettings,
        collapseState,
      });

      expect(focusedLayout.renderRows.map((row) => row.processId)).toEqual([
        selectedRank.processId,
        dependencyRank.processId,
      ]);
      expect(focusedLayout.threadLayoutMapByRef.get(dependencyThreadRef)?.visible).toBe(true);
      expect(focusedLayout.threadLayoutMapByRef.get(dependencyThreadRef)?.lanes?.isCollapsed).toBe(
        false,
      );
      expect(
        fillTraceLayoutSpanGeometry({
          traceLayout: focusedLayout,
          spanRef: dependencySpanRef,
          target: dependencyGeometry,
        }),
      ).toBe(true);
    },
  );

  it.each(['separate-threads', 'combine-threads'] as const)(
    'shows focused dependency lanes beyond the source overflow limit in %s mode',
    (trackAggregationMode) => {
      const selectedRank = createRankWithSpans('rank-selected', 0, [{ start: 0, end: 10 }]);
      const dependencyRank = createRankWithSpans('rank-dependency', 1, [
        { start: 0, end: 10 },
        { start: 1, end: 9 },
        { start: 2, end: 8 },
        { start: 3, end: 7 },
      ]);
      const traceGraph = createRuntimeTraceGraph(
        buildJSONTrace([selectedRank, dependencyRank], [], { name: 'focused-overflow-dependency' }),
      );
      const limitedSettings = {
        ...baseSettings,
        trackAggregationMode,
        maxVisibleLanesPerThread: 2,
        maxVisibleLanesUnlimited: false,
      };
      const [layout] = buildTraceLayouts({
        traceGraphs: [traceGraph],
        settings: limitedSettings,
      });
      const selectedSpanRef = getProcessSpanRef(
        traceGraph,
        selectedRank.processId,
        selectedRank.spans[0]!.spanId,
      );
      const dependencySpanRef = getProcessSpanRef(
        traceGraph,
        dependencyRank.processId,
        dependencyRank.spans[3]!.spanId,
      );
      const sourceLaneIndex = getTraceLayoutSpanLaneIndex(layout, dependencySpanRef);
      const dependencyGeometry = { x1: 0, y1: 0, x2: 0, y2: 0 };

      expect(sourceLaneIndex).toBeGreaterThanOrEqual(2);
      expect(
        fillTraceLayoutSpanGeometry({
          traceLayout: layout,
          spanRef: dependencySpanRef,
          target: dependencyGeometry,
        }),
      ).toBe(false);

      const focusedLayout = buildTraceLayoutForSpanRefs({
        traceGraph,
        traceLayout: layout,
        spanRefs: [selectedSpanRef, dependencySpanRef],
        settings: limitedSettings,
      });

      expect(
        getLayoutThread(focusedLayout, dependencyRank.threads[0]!.threadId)?.lanes
          ?.visibleLaneIndices,
      ).toEqual([sourceLaneIndex]);
      expect(
        fillTraceLayoutSpanGeometry({
          traceLayout: focusedLayout,
          spanRef: dependencySpanRef,
          target: dependencyGeometry,
        }),
      ).toBe(true);
    },
  );

  it('anchors focused rows through the ref index when compatibility rows are absent', () => {
    const unselectedRank = createRankWithSpans('rank-unselected', 0, [{ start: 20, end: 21 }]);
    const selectedRank = createRankWithSpans('rank-selected', 1, [
      { start: 0, end: 20 },
      { start: 1, end: 19 },
    ]);
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace([unselectedRank, selectedRank], [], { name: 'focused-ref-anchor' }),
    );
    const [layout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: baseSettings,
    });
    const selectedProcessRef = getRequiredProcessRef(traceGraph, selectedRank.processId);
    const sourceYOffset = layout.processLayoutMapByRef.get(selectedProcessRef)?.yOffset;
    const selectedSpanRef = getLayoutSpanRef(layout, selectedRank.spans[1]!.spanId);
    const sourceLayoutWithoutRows = {
      ...layout,
      renderRows: [],
    } satisfies TraceLayout;

    const focusedLayout = buildFocusedLayout({
      traceGraph,
      traceLayout: sourceLayoutWithoutRows,
      spanRefs: [selectedSpanRef],
    });

    expect(sourceYOffset).toBeDefined();
    expect(focusedLayout.processLayoutMapByRef.get(selectedProcessRef)?.yOffset).toBeCloseTo(
      sourceYOffset!,
      6,
    );
  });

  it('keeps the source layout when focused span refs do not match visible spans', () => {
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createRankWithSpans('rank-1', 0, [{ start: 0, end: 1 }]),
          createRankWithSpans('rank-2', 1, [{ start: 1, end: 2 }]),
        ],
        [],
        { name: 'focused-no-match' },
      ),
    );
    const [layout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: baseSettings,
    });

    const focusedLayout = buildFocusedLayout({
      traceGraph,
      traceLayout: layout,
      spanRefs: [999999 as SpanRef],
    });

    expect(focusedLayout).toBe(layout);
  });

  it('filters focused geometry by exact span ref when processes share a span id', () => {
    const sharedSpanId = 'shared-span' as TraceSpanId;
    const unselectedRank = createRankWithSpans('rank-unselected', 0, [
      { start: 0, end: 10, spanId: sharedSpanId },
    ]);
    const selectedRank = createRankWithSpans('rank-selected', 1, [
      { start: 5, end: 15, spanId: sharedSpanId },
    ]);
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace([unselectedRank, selectedRank], [], { name: 'focused-ref-exactness' }),
    );
    const [layout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: baseSettings,
    });
    const selectedSpanRef = getProcessSpanRef(traceGraph, selectedRank.processId, sharedSpanId);

    const focusedLayout = buildFocusedLayout({
      traceGraph,
      traceLayout: layout,
      spanRefs: [selectedSpanRef],
    });

    expect(focusedLayout.renderRows.some((row) => row.processId === selectedRank.processId)).toBe(
      true,
    );
    expect(getLayoutThread(focusedLayout, selectedRank.threads[0]!.threadId)?.visible).toBe(true);
    expect(getLayoutThread(focusedLayout, unselectedRank.threads[0]!.threadId)?.visible).not.toBe(
      true,
    );
  });

  it('keeps focused lane geometry on exact thread refs when processes share a thread id', () => {
    const sharedThreadId = 'shared-thread' as TraceThreadId;
    const selectedRank = retargetSingleThreadRankThreadId(
      createRankWithSpans('rank-selected', 0, [
        { start: 0, end: 20 },
        { start: 1, end: 19 },
      ]),
      sharedThreadId,
    );
    const otherRank = retargetSingleThreadRankThreadId(
      createRankWithSpans('rank-other', 1, [{ start: 30, end: 31 }]),
      sharedThreadId,
    );
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace([selectedRank, otherRank], [], { name: 'focused-thread-ref-exactness' }),
    );
    const [layout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: baseSettings,
    });
    const selectedSpan = selectedRank.spans[1]!;
    const selectedSpanRef = getProcessSpanRef(
      traceGraph,
      selectedRank.processId,
      selectedSpan.spanId,
    );
    const selectedProcessRef = getRequiredProcessRef(traceGraph, selectedRank.processId);
    const selectedThreadRef = traceGraph.getThreadRefsByProcessRef(selectedProcessRef)[0];
    if (selectedThreadRef == null) {
      throw new Error(`Expected thread ref for ${selectedRank.processId}`);
    }

    const focusedLayout = buildFocusedLayout({
      traceGraph,
      traceLayout: layout,
      spanRefs: [selectedSpanRef],
    });
    const selectedThreadLayout = focusedLayout.threadLayoutMapByRef.get(selectedThreadRef);
    const geometry = { x1: 0, y1: 0, x2: 0, y2: 0 };

    expect(selectedThreadLayout).toBeDefined();
    expect(hasTraceLayoutSpanLaneIndex(focusedLayout, selectedSpanRef)).toBe(true);
    expect(
      fillTraceLayoutSpanGeometry({
        traceLayout: focusedLayout,
        spanRef: selectedSpanRef,
        target: geometry,
      }),
    ).toBe(true);
    expect(geometry.x2).toBeGreaterThan(geometry.x1);
    expect(geometry.y2).toBeGreaterThan(geometry.y1);
  });

  it('writes focused visible geometry and clears lane-hidden or collapsed spans', () => {
    const rank = createRankWithSpans('rank-focused-fused-geometry', 0, [
      { start: 0, end: 20 },
      { start: 1, end: 19 },
    ]);
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace([rank], [], { name: 'focused-fused-geometry' }),
    );
    const [layout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: baseSettings,
    });
    const hiddenSpanRef = getProcessSpanRef(traceGraph, rank.processId, rank.spans[0]!.spanId);
    const visibleSpanRef = getProcessSpanRef(traceGraph, rank.processId, rank.spans[1]!.spanId);
    const focusedLayout = buildFocusedLayout({
      traceGraph,
      traceLayout: layout,
      spanRefs: [visibleSpanRef],
    });
    const processRef = getRequiredProcessRef(traceGraph, rank.processId);
    const threadRef = getRequiredThreadRef(traceGraph, rank.threads[0]!.threadId);
    const visibleLaneIndex = getTraceLayoutSpanLaneIndex(focusedLayout, visibleSpanRef);
    const hiddenLaneIndex = getTraceLayoutSpanLaneIndex(layout, hiddenSpanRef);
    if (visibleLaneIndex == null || hiddenLaneIndex == null) {
      throw new Error('Expected source lane indices for focused geometry parity test.');
    }
    expect(hasTraceLayoutSpanLaneIndex(focusedLayout, hiddenSpanRef)).toBe(false);
    const focusedGeometryContext = buildTraceLayoutGeometryDerivationContext(focusedLayout);
    const visibleTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };
    const scalarVisibleTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };
    const hiddenTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };
    const scalarHiddenTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };

    expect(
      fillTraceLayoutSpanGeometry({
        traceLayout: focusedLayout,
        spanRef: visibleSpanRef,
        target: visibleTarget,
      }),
    ).toBe(true);
    expect(visibleTarget.x2).toBeGreaterThan(visibleTarget.x1);
    expect(visibleTarget.y2).toBeGreaterThan(visibleTarget.y1);
    expect(
      fillGeneratedPrimarySpanBoundingBoxFromFields(
        processRef,
        threadRef,
        visibleLaneIndex,
        1,
        resolveTraceSpanTimingEndTimeFields('finished', 1, 19, focusedGeometryContext.maxTimeMs),
        focusedGeometryContext.layoutLookup,
        focusedGeometryContext.minTimeMs,
        scalarVisibleTarget,
        focusedGeometryContext.spanHeight,
      ),
    ).toBe(true);
    expect(scalarVisibleTarget).toEqual(visibleTarget);
    expect(
      fillTraceLayoutSpanGeometry({
        traceLayout: focusedLayout,
        spanRef: hiddenSpanRef,
        target: hiddenTarget,
      }),
    ).toBe(false);
    expect(hiddenTarget).toEqual({ x1: 0, y1: 0, x2: 0, y2: 0 });
    expect(
      fillGeneratedPrimarySpanBoundingBoxFromFields(
        processRef,
        threadRef,
        hiddenLaneIndex,
        0,
        resolveTraceSpanTimingEndTimeFields('finished', 0, 20, focusedGeometryContext.maxTimeMs),
        focusedGeometryContext.layoutLookup,
        focusedGeometryContext.minTimeMs,
        scalarHiddenTarget,
        focusedGeometryContext.spanHeight,
      ),
    ).toBe(false);
    expect(scalarHiddenTarget).toEqual({ x1: 0, y1: 0, x2: 0, y2: 0 });

    const focusedThreadLayout = focusedLayout.threadLayoutMapByRef.get(threadRef);
    if (!focusedThreadLayout?.lanes) {
      throw new Error('Expected focused lane layout for collapsed-thread visibility test.');
    }
    const collapsedThreadLayout = {
      ...focusedThreadLayout,
      lanes: {
        ...focusedThreadLayout.lanes,
        isCollapsed: true,
        collapseMode: 'top-only' as const,
      },
    };
    const collapsedFocusedLayout = {
      ...focusedLayout,
      threadLayoutMapByRef: new Map(focusedLayout.threadLayoutMapByRef).set(
        threadRef,
        collapsedThreadLayout,
      ),
    };
    const collapsedLaneTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };
    const scalarCollapsedLaneTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };
    expect(
      fillTraceLayoutSpanGeometry({
        traceLayout: collapsedFocusedLayout,
        spanRef: visibleSpanRef,
        target: collapsedLaneTarget,
      }),
    ).toBe(false);
    expect(collapsedLaneTarget).toEqual({ x1: 0, y1: 0, x2: 0, y2: 0 });
    const collapsedFocusedGeometryContext =
      buildTraceLayoutGeometryDerivationContext(collapsedFocusedLayout);
    expect(
      fillGeneratedPrimarySpanBoundingBoxFromFields(
        processRef,
        threadRef,
        visibleLaneIndex,
        1,
        resolveTraceSpanTimingEndTimeFields(
          'finished',
          1,
          19,
          collapsedFocusedGeometryContext.maxTimeMs,
        ),
        collapsedFocusedGeometryContext.layoutLookup,
        collapsedFocusedGeometryContext.minTimeMs,
        scalarCollapsedLaneTarget,
        collapsedFocusedGeometryContext.spanHeight,
      ),
    ).toBe(false);
    expect(scalarCollapsedLaneTarget).toEqual({ x1: 0, y1: 0, x2: 0, y2: 0 });

    const [collapsedLayout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: baseSettings,
      collapseState: {
        graphs: [
          {
            collapsedProcessRefs: new Set([processRef]),
            collapsedThreadRefs: new Set(),
            expandedThreadRefs: new Set(),
          },
        ],
      },
    });
    const collapsedTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };
    expect(
      fillTraceLayoutSpanGeometry({
        traceLayout: collapsedLayout,
        spanRef: visibleSpanRef,
        target: collapsedTarget,
      }),
    ).toBe(false);
    expect(collapsedTarget).toEqual({ x1: 0, y1: 0, x2: 0, y2: 0 });
  });

  it('preserves manual span geometry and clears malformed manual spans', () => {
    const rank = createRankWithSpans('rank-focused-manual-geometry', 0, [
      { start: 0, end: 10, layoutTopY: 0.5, layoutHeight: 1.25 },
      { start: 1, end: 2, layoutTopY: -1, layoutHeight: 1 },
    ]);
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace([rank], [], { name: 'focused-manual-geometry', spanLayout: 'manual' }),
    );
    const [layout] = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: baseSettings,
    });
    const visibleSpanRef = getProcessSpanRef(traceGraph, rank.processId, rank.spans[0]!.spanId);
    const malformedSpanRef = getProcessSpanRef(traceGraph, rank.processId, rank.spans[1]!.spanId);
    const visibleTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };
    const malformedTarget = { x1: -1, y1: -1, x2: -1, y2: -1 };

    expect(
      fillTraceLayoutSpanGeometry({
        traceLayout: layout,
        spanRef: visibleSpanRef,
        target: visibleTarget,
      }),
    ).toBe(true);
    expect(visibleTarget.x2).toBeGreaterThan(visibleTarget.x1);
    expect(visibleTarget.y2 - visibleTarget.y1).toBeCloseTo(1.25);
    expect(
      fillTraceLayoutSpanGeometry({
        traceLayout: layout,
        spanRef: malformedSpanRef,
        target: malformedTarget,
      }),
    ).toBe(false);
    expect(malformedTarget).toEqual({ x1: 0, y1: 0, x2: 0, y2: 0 });
  });

  function buildFocusedLayout(params: {
    traceGraph: TraceGraph;
    traceLayout: TraceLayout;
    spanRefs: readonly SpanRef[];
  }): TraceLayout {
    return buildTraceLayoutForSpanRefs({
      ...params,
      settings: baseSettings,
    });
  }

  function createRuntimeTraceGraph(
    traceGraph: Parameters<typeof createDatasetRuntimeTraceGraph>[0],
  ) {
    return createDatasetRuntimeTraceGraph(traceGraph);
  }

  function createRankWithSpans(
    processId: string,
    rankNum: number,
    spansConfig: ReadonlyArray<{
      start: number;
      end: number;
      /** Optional exact span id for duplicate-id focused-selection cases. */
      spanId?: TraceSpanId;
      /** Optional thread-relative top edge for manual-layout fixtures. */
      layoutTopY?: number;
      /** Optional rendered height for manual-layout fixtures. */
      layoutHeight?: number;
    }>,
  ): TraceProcess {
    const thread: TraceThread = {
      type: 'trace-thread',
      name: `${processId}-stream`,
      threadId: `${processId}-stream` as TraceThreadId,
      processId,
    };
    const spans: TraceSpan[] = spansConfig.map((spanConfig, index) => ({
      type: 'trace-span',
      spanId: spanConfig.spanId ?? (`${processId}-span-${index}` as TraceSpanId),
      threadId: thread.threadId,
      processName: processId,
      name: `${processId}-span-${index}`,
      keywords: [],
      primaryTimingKey: 'test',
      timings: {
        test: {
          status: 'finished',
          startTimeMs: spanConfig.start,
          endTimeMs: spanConfig.end,
          durationMs: spanConfig.end - spanConfig.start,
          durationMsAsString: `${spanConfig.end - spanConfig.start}ms`,
        },
      },
      sameProcessDependencyIds: [],
      sameProcessDependencies: [],
      crossProcessEndpointId: null,
      crossProcessDependencyEndpoints: [],
      ...(spanConfig.layoutTopY == null ? {} : { layoutTopY: spanConfig.layoutTopY }),
      ...(spanConfig.layoutHeight == null ? {} : { layoutHeight: spanConfig.layoutHeight }),
    }));
    return {
      type: 'trace-process',
      processId,
      name: processId,
      rankNum,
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
    } satisfies TraceProcess;
  }

  /** Rewrites one single-thread process to reuse a process-local thread id across processes. */
  function retargetSingleThreadRankThreadId(
    process: TraceProcess,
    threadId: TraceThreadId,
  ): TraceProcess {
    const thread = process.threads[0];
    if (!thread) {
      throw new Error(`Expected one thread for ${process.processId}`);
    }
    const retargetedThread = { ...thread, threadId } satisfies TraceThread;
    const spans = process.spans.map((span) => ({ ...span, threadId })) satisfies TraceSpan[];

    return {
      ...process,
      threads: [retargetedThread],
      threadMap: { [threadId]: retargetedThread },
      spans,
      spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    } satisfies TraceProcess;
  }

  function getLayoutSpanRef(layout: TraceLayout, spanId: TraceSpanId): SpanRef {
    const spanRef = layout.traceGraph.getSpanRefById(spanId);
    if (spanRef == null) {
      throw new Error(`Expected span ref for span ${spanId}`);
    }
    return spanRef;
  }

  /** Returns one runtime thread layout by fixture thread id when retained by the layout. */
  function getLayoutThread(layout: TraceLayout, threadId: TraceThreadId) {
    const threadRef = getRequiredThreadRef(layout.traceGraph, threadId);
    return layout.threadLayoutMapByRef.get(threadRef);
  }

  function getRequiredProcessRef(traceGraph: TraceGraph, processId: string): ProcessRef {
    const processIndex = traceGraph.processes.findIndex(
      (process) => process.processId === processId,
    );
    const processRef =
      processIndex >= 0 ? (traceGraph.getProcessRefs()[processIndex] ?? null) : null;
    if (processRef == null) {
      throw new Error(`Expected process ref for ${processId}`);
    }
    return processRef;
  }

  /** Returns the exact span ref for a span id inside one process. */
  function getProcessSpanRef(
    traceGraph: TraceGraph,
    processId: string,
    spanId: TraceSpanId,
  ): SpanRef {
    const processRef = getRequiredProcessRef(traceGraph, processId);
    const spanRef = Array.from(traceGraph.iterateVisibleSpanRefsByProcess(processRef)).find(
      (candidateSpanRef) => traceGraph.getSpanId(candidateSpanRef) === spanId,
    );
    if (spanRef == null) {
      throw new Error(`Expected span ref for ${processId}:${spanId}`);
    }
    return spanRef;
  }
});

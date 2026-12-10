import { Matrix4 } from '@math.gl/core';
import { describe, expect, it } from 'vitest';

import { buildTracePreparedLaneFoldToolbarRows } from './trace-prepared-scene';

import type { ProcessRef, ThreadRef } from '../trace-graph/trace-id-encoder';
import type { BuildTracePreparedLaneFoldToolbarRowsParams } from './trace-prepared-scene';

describe('buildTracePreparedLaneFoldToolbarRows', () => {
  it('prepares canonical ownership, lane counts, overflow, and row geometry', () => {
    expect(buildTracePreparedLaneFoldToolbarRows(createLaneFoldToolbarParams())).toEqual([
      {
        id: '0:1:2',
        graphIndex: 0,
        processRef: 1,
        threadRef: 2,
        y: 2.5,
        totalLaneCount: 30,
        visibleLaneCount: 20,
        deepestVisibleLaneIndex: 19,
        hiddenSpanCount: 3,
      },
    ]);
  });

  it('prepares process-owned controls for a combined-thread layout', () => {
    const rows = buildTracePreparedLaneFoldToolbarRows(
      createLaneFoldToolbarParams({ combinedThreads: true }),
    );

    expect(rows).toEqual([
      expect.objectContaining({ id: '0:1:process', processRef: 1, threadRef: undefined }),
    ]);
  });

  it('prepares the deepest canonical lane for sparse focused lane visibility', () => {
    const rows = buildTracePreparedLaneFoldToolbarRows(
      createLaneFoldToolbarParams({ laneCount: 11, visibleLaneIndices: [8, 10] }),
    );

    expect(rows).toEqual([
      expect.objectContaining({
        totalLaneCount: 30,
        visibleLaneCount: 2,
        deepestVisibleLaneIndex: 10,
      }),
    ]);
  });

  it('omits the toolbar for a collapsed thread with sparse lanes', () => {
    const rows = buildTracePreparedLaneFoldToolbarRows(
      createLaneFoldToolbarParams({
        laneCount: 11,
        visibleLaneIndices: [8, 10],
        lanesCollapsed: true,
      }),
    );

    expect(rows).toEqual([]);
  });

  it('resolves a process by canonical ref when the rank index is not aligned', () => {
    const rows = buildTracePreparedLaneFoldToolbarRows(
      createLaneFoldToolbarParams({ rankIndex: 1 }),
    );

    expect(rows).toEqual([expect.objectContaining({ processRef: 1, threadRef: 2 })]);
  });

  it('prepares the comparison-transformed anchor and graph-scoped row identity', () => {
    const rows = buildTracePreparedLaneFoldToolbarRows(
      createLaneFoldToolbarParams({
        graphIndex: 3,
        modelMatrix: new Matrix4().identity().translate([0, 10, 0]),
      }),
    );

    expect(rows).toEqual([expect.objectContaining({ id: '3:1:2', graphIndex: 3, y: 12.5 })]);
  });

  it.each([
    ['collapsed process', { isCollapsed: true }],
    ['hidden thread', { visible: false }],
    ['thread without span lane assignments', { hasSpanLaneAssignments: false }],
    ['empty lane assignment', { assignedLaneCount: 0, laneCount: 0 }],
    ['fully visible lanes below the configured limit', { assignedLaneCount: 12, laneCount: 12 }],
  ] satisfies readonly (readonly [string, CreateLaneFoldToolbarParamsOptions])[])(
    'omits a %s from prepared toolbar rows',
    (_description, options) => {
      expect(buildTracePreparedLaneFoldToolbarRows(createLaneFoldToolbarParams(options))).toEqual(
        [],
      );
    },
  );
});

/** Targeted foreground-layout variations used to exercise toolbar preparation. */
type CreateLaneFoldToolbarParamsOptions = {
  /** Graph index used to scope prepared toolbar ownership. */
  readonly graphIndex?: number;
  /** Comparison transform applied before rows reach a render surface. */
  readonly modelMatrix?: Matrix4;
  /** Whether one layout thread represents multiple combined source threads. */
  readonly combinedThreads?: boolean;
  /** Prepared-row rank index used to exercise canonical process-ref fallback. */
  readonly rankIndex?: number;
  /** Whether the owning process is collapsed. */
  readonly isCollapsed?: boolean;
  /** Whether the owning thread is visible. */
  readonly visible?: boolean;
  /** Whether the thread has generated span lane assignments. */
  readonly hasSpanLaneAssignments?: boolean;
  /** Number of source lanes assigned before folding. */
  readonly assignedLaneCount?: number;
  /** Number of lanes represented by the current layout. */
  readonly laneCount?: number;
  /** Sparse canonical lane indices retained by a focused or explicitly folded layout. */
  readonly visibleLaneIndices?: readonly number[];
  /** Whether the thread itself is collapsed to its first visible canonical lane. */
  readonly lanesCollapsed?: boolean;
  /** Maximum number of lanes shown before folding controls are needed. */
  readonly maxVisibleLanesPerThread?: number;
  /** Whether the lane limit is disabled. */
  readonly maxVisibleLanesUnlimited?: boolean;
};

/** Creates the minimal engine-owned foreground layout required for toolbar preparation. */
function createLaneFoldToolbarParams(
  options: CreateLaneFoldToolbarParamsOptions = {},
): BuildTracePreparedLaneFoldToolbarRowsParams {
  const processRef = 1 as ProcessRef;
  const threadRef = 2 as ThreadRef;
  const laneCount = options.laneCount ?? 20;
  const processLayout = {
    processRef,
    isCollapsed: options.isCollapsed ?? false,
    yOffset: 0,
    yHeight: 3,
    threadLayouts: [
      {
        visible: options.visible ?? true,
        yPosition: 1,
        hasSpanLaneAssignments: options.hasSpanLaneAssignments ?? true,
        threadRef,
        overflowSpanCount: 3,
        lanes: {
          assignedLaneCount: options.assignedLaneCount ?? 30,
          laneCount,
          renderedLaneCount: laneCount,
          laneYPositions: [1, 2],
          visibleLaneIndices: options.visibleLaneIndices,
          isCollapsed: options.lanesCollapsed,
        },
      },
    ],
  };

  return {
    layout: {
      processLayouts: [processLayout],
      processLayoutMapByRef: new Map([[processRef, processLayout]]),
    } as unknown as BuildTracePreparedLaneFoldToolbarRowsParams['layout'],
    rows: [
      {
        row: {
          processRef,
          rankIndex: options.rankIndex ?? 0,
          threadRefs: options.combinedThreads ? [threadRef, 3 as ThreadRef] : [threadRef],
        },
      },
    ] as unknown as BuildTracePreparedLaneFoldToolbarRowsParams['rows'],
    graphIndex: options.graphIndex ?? 0,
    settings: {
      maxVisibleLanesPerThread: options.maxVisibleLanesPerThread ?? 20,
      maxVisibleLanesUnlimited: options.maxVisibleLanesUnlimited ?? false,
    },
    modelMatrix: options.modelMatrix,
  };
}

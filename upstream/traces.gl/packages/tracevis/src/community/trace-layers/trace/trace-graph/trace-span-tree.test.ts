import { describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createGraphWithBlocks,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from './trace-graph-test-fixtures';
import { getRequiredSpanRef } from './trace-graph-test-utils';
import {
  buildTraceSpanTreeProjection,
  createInitialTraceSpanTreeState,
  DEFAULT_TRACE_SPAN_TREE_MIN_DURATION_MS,
  pruneTraceSpanTreeState,
  reduceTraceSpanTreeState,
} from './trace-span-tree';

import type { TraceDependencyRef } from './trace-id-encoder';
import type { TraceSpanTreeState } from './trace-span-tree';
import type { SpanRef, TraceSpan } from './trace-types';

describe('TraceGraph parent dependency refs', () => {
  it('streams source and visible PARENT refs once while excluding non-parent edges', () => {
    const rootA = createBlockForProcess({
      spanId: 'root-a',
      processId: 'rank-a',
      threadId: 'thread-a',
    });
    const visibleChildA = createBlockForProcess({
      spanId: 'visible-child-a',
      processId: 'rank-a',
      threadId: 'thread-a',
    });
    const filteredChildA = createBlockForProcess({
      spanId: 'filtered-child-a',
      processId: 'rank-a',
      threadId: 'thread-a',
    });
    const rootB = createBlockForProcess({
      spanId: 'root-b',
      processId: 'rank-b',
      threadId: 'thread-b',
    });
    const graph = buildJSONTrace(
      [
        createProcess({
          processId: 'rank-a',
          rankNum: 0,
          threadId: 'thread-a',
          spans: [rootA, visibleChildA, filteredChildA],
          sameProcessDependencies: [
            createSameProcessDependency('visible-parent', rootA.spanId, visibleChildA.spanId, [
              'PARENT',
            ]),
            createSameProcessDependency('filtered-parent', rootA.spanId, filteredChildA.spanId, [
              'PARENT',
            ]),
            createSameProcessDependency('non-parent', rootA.spanId, visibleChildA.spanId),
          ],
        }),
        createProcess({
          processId: 'rank-b',
          rankNum: 1,
          threadId: 'thread-b',
          spans: [rootB],
        }),
      ],
      [
        createCrossProcessDependency(
          'cross-parent',
          'cross-parent-endpoint',
          rootA.spanId,
          rootB.spanId,
          0,
          1,
          'parent',
        ),
        createCrossProcessDependency(
          'cross-non-parent',
          'cross-non-parent-endpoint',
          rootA.spanId,
          rootB.spanId,
          0,
          1,
          'ring',
        ),
      ],
    );
    const traceGraph = createRuntimeTraceGraph(graph, { spanFilters: ['filtered'] });

    expect(
      Array.from(traceGraph.iterateParentDependencyRefs({ visibility: 'source' })).map(
        (dependencyRef) => traceGraph.getDependencyId(dependencyRef),
      ),
    ).toEqual(['visible-parent', 'filtered-parent', 'cross-parent']);
    expect(
      Array.from(traceGraph.iterateParentDependencyRefs({ visibility: 'visible' })).map(
        (dependencyRef) => traceGraph.getDependencyId(dependencyRef),
      ),
    ).toEqual(['visible-parent', 'cross-parent']);
  });
});

describe('trace span tree state', () => {
  it('starts without a minimum-duration filter', () => {
    expect(DEFAULT_TRACE_SPAN_TREE_MIN_DURATION_MS).toBe(0);
    expect(createInitialTraceSpanTreeState().minDurationMs).toBe(0);
  });

  it('reduces root, expansion, focus, back, duration, and clear actions', () => {
    const root = 10 as SpanRef;
    const child = 11 as SpanRef;
    let state = createInitialTraceSpanTreeState();

    expect(state.minDurationMs).toBe(DEFAULT_TRACE_SPAN_TREE_MIN_DURATION_MS);
    state = reduceTraceSpanTreeState(state, { type: 'set-root', spanRef: root });
    state = reduceTraceSpanTreeState(state, { type: 'toggle-expanded', spanRef: root });
    state = reduceTraceSpanTreeState(state, { type: 'focus', spanRef: child });
    expect(state.rootSpanRef).toBe(child);
    expect(state.focusStack).toEqual([root]);
    expect(state.expandedSpanRefs.has(root)).toBe(true);

    state = reduceTraceSpanTreeState(state, { type: 'back' });
    expect(state.rootSpanRef).toBe(root);
    expect(state.focusStack).toEqual([]);

    const unchangedState = reduceTraceSpanTreeState(state, {
      type: 'set-min-duration',
      minDurationMs: -1,
    });
    expect(unchangedState).toBe(state);
    state = reduceTraceSpanTreeState(state, {
      type: 'set-min-duration',
      minDurationMs: 10,
    });
    expect(state.minDurationMs).toBe(10);

    state = reduceTraceSpanTreeState(state, { type: 'clear' });
    expect(state.rootSpanRef).toBeNull();
    expect(state.expandedSpanRefs.size).toBe(0);
    expect(state.focusStack).toEqual([]);
    expect(state.minDurationMs).toBe(10);
  });

  it('prunes missing graph refs and clears a missing root', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const child = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-1',
      threadId: 'thread-1',
    });
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, child],
        [createSameProcessDependency('parent', root.spanId, child.spanId, ['PARENT'])],
      ),
    );
    const rootSpanRef = getRequiredSpanRef(traceGraph, root);
    const childSpanRef = getRequiredSpanRef(traceGraph, child);
    const missingSpanRef = 999_999 as SpanRef;
    const state: TraceSpanTreeState = {
      rootSpanRef,
      expandedSpanRefs: new Set([rootSpanRef, childSpanRef, missingSpanRef]),
      focusStack: [missingSpanRef, childSpanRef],
      minDurationMs: 1,
    };

    const prunedState = pruneTraceSpanTreeState(traceGraph, state);
    expect(Array.from(prunedState.expandedSpanRefs)).toEqual([rootSpanRef, childSpanRef]);
    expect(prunedState.focusStack).toEqual([childSpanRef]);

    const clearedState = pruneTraceSpanTreeState(traceGraph, {
      ...state,
      rootSpanRef: missingSpanRef,
    });
    expect(clearedState.rootSpanRef).toBeNull();
    expect(clearedState.expandedSpanRefs.size).toBe(0);
    expect(clearedState.focusStack).toEqual([]);
  });
});

describe('buildTraceSpanTreeProjection', () => {
  it('projects collapsed and expanded children in deterministic timing order', () => {
    const root = createTimedSpan('root', 0, 100);
    const lateChild = createTimedSpan('late-child', 30, 40);
    const earlyChild = createTimedSpan('early-child', 10, 20);
    const shortChild = createTimedSpan('short-child', 25, 25.5);
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, lateChild, earlyChild, shortChild],
        [
          createSameProcessDependency('late-parent', root.spanId, lateChild.spanId, ['PARENT']),
          createSameProcessDependency('early-parent', root.spanId, earlyChild.spanId, ['PARENT']),
          createSameProcessDependency('short-parent', root.spanId, shortChild.spanId, ['PARENT']),
        ],
      ),
    );
    const rootSpanRef = getRequiredSpanRef(traceGraph, root);
    const collapsedState = reduceTraceSpanTreeState(createInitialTraceSpanTreeState(), {
      type: 'set-root',
      spanRef: rootSpanRef,
    });

    const collapsedProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state: collapsedState,
    });
    expect(collapsedProjection.rows.map((row) => row.type)).toEqual(['span']);
    expect(collapsedProjection.rows[0]).toMatchObject({
      type: 'span',
      spanRef: rootSpanRef,
      hasChildren: true,
      isExpanded: false,
    });

    const expandedState = reduceTraceSpanTreeState(collapsedState, {
      type: 'toggle-expanded',
      spanRef: rootSpanRef,
    });
    const expandedProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state: expandedState,
    });
    expect(
      expandedProjection.rows.flatMap((row) => (row.type === 'span' ? [row.name] : [])),
    ).toEqual(['root', 'early-child', 'short-child', 'late-child']);
    expect(expandedProjection.rows[0]).toMatchObject({
      type: 'span',
      isExpanded: true,
      durationRatio: 1,
    });

    const filteredState = reduceTraceSpanTreeState(expandedState, {
      type: 'set-min-duration',
      minDurationMs: 1,
    });
    const filteredProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state: filteredState,
    });
    expect(
      filteredProjection.rows.flatMap((row) => (row.type === 'span' ? [row.name] : [])),
    ).toEqual(['root', 'early-child', 'late-child']);
  });

  it('projects same-process and cross-process descendants across duration-filtered parent spans', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 0,
      endTimeMs: 100,
    });
    const visibleSameProcessChild = createBlockForProcess({
      spanId: 'visible-same-process-child',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 20,
      endTimeMs: 30,
    });
    const filteredBridge = createBlockForProcess({
      spanId: 'filtered-bridge',
      processId: 'rank-b',
      threadId: 'thread-b',
      startTimeMs: 10,
      endTimeMs: 11,
    });
    const visibleCrossProcessChild = createBlockForProcess({
      spanId: 'visible-cross-process-child',
      processId: 'rank-b',
      threadId: 'thread-b',
      startTimeMs: 40,
      endTimeMs: 50,
    });
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [root, visibleSameProcessChild],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'thread-b',
            spans: [filteredBridge, visibleCrossProcessChild],
            sameProcessDependencies: [
              createSameProcessDependency(
                'filtered-to-cross-child',
                filteredBridge.spanId,
                visibleCrossProcessChild.spanId,
                ['PARENT'],
              ),
            ],
          }),
        ],
        [
          createCrossProcessDependency(
            'root-to-filtered',
            'root-to-filtered-endpoint',
            root.spanId,
            filteredBridge.spanId,
            0,
            1,
            'parent',
          ),
          createCrossProcessDependency(
            'filtered-to-same-child',
            'filtered-to-same-child-endpoint',
            filteredBridge.spanId,
            visibleSameProcessChild.spanId,
            1,
            0,
            'parent',
          ),
        ],
      ),
      { durationSpanFilter: { timingKey: 'test', minDurationMs: 10 } },
    );
    const rootSpanRef = getRequiredSpanRef(traceGraph, root);
    const collapsedState = reduceTraceSpanTreeState(createInitialTraceSpanTreeState(), {
      type: 'set-root',
      spanRef: rootSpanRef,
    });

    const collapsedProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state: collapsedState,
    });
    expect(collapsedProjection.rows).toEqual([
      expect.objectContaining({
        type: 'span',
        spanRef: rootSpanRef,
        hasChildren: true,
        isExpanded: false,
      }),
    ]);

    const expandedProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state: expandRoot(rootSpanRef),
      completeTimeWindow: { startTimeMs: 0, endTimeMs: 100 },
    });
    expect(
      expandedProjection.rows.flatMap((row) => (row.type === 'span' ? [row.name] : [])),
    ).toEqual(['root', 'visible-same-process-child', 'visible-cross-process-child']);
    expect(expandedProjection.rows.some((row) => row.type === 'untracked')).toBe(false);
  });

  it('expands a nested collapsed parent across duration-filtered same-process and cross-process bridges', () => {
    const outerRoot = createBlockForProcess({
      spanId: 'outer-root',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 0,
      endTimeMs: 200,
    });
    const selectedParent = createBlockForProcess({
      spanId: 'selected-parent',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 10,
      endTimeMs: 110,
    });
    const visibleSameProcessChild = createBlockForProcess({
      spanId: 'visible-same-process-child',
      processId: 'rank-a',
      threadId: 'thread-a',
      startTimeMs: 30,
      endTimeMs: 40,
    });
    const filteredBridge = createBlockForProcess({
      spanId: 'filtered-bridge',
      processId: 'rank-b',
      threadId: 'thread-b',
      startTimeMs: 20,
      endTimeMs: 21,
    });
    const visibleCrossProcessChild = createBlockForProcess({
      spanId: 'visible-cross-process-child',
      processId: 'rank-b',
      threadId: 'thread-b',
      startTimeMs: 50,
      endTimeMs: 60,
    });
    const traceGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [outerRoot, selectedParent, visibleSameProcessChild],
            sameProcessDependencies: [
              createSameProcessDependency(
                'outer-to-selected',
                outerRoot.spanId,
                selectedParent.spanId,
                ['PARENT'],
              ),
            ],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'thread-b',
            spans: [filteredBridge, visibleCrossProcessChild],
            sameProcessDependencies: [
              createSameProcessDependency(
                'filtered-to-cross-child',
                filteredBridge.spanId,
                visibleCrossProcessChild.spanId,
                ['PARENT'],
              ),
            ],
          }),
        ],
        [
          createCrossProcessDependency(
            'selected-to-filtered',
            'selected-to-filtered-endpoint',
            selectedParent.spanId,
            filteredBridge.spanId,
            0,
            1,
            'parent',
          ),
          createCrossProcessDependency(
            'filtered-to-same-child',
            'filtered-to-same-child-endpoint',
            filteredBridge.spanId,
            visibleSameProcessChild.spanId,
            1,
            0,
            'parent',
          ),
        ],
      ),
      { durationSpanFilter: { timingKey: 'test', minDurationMs: 10 } },
    );
    const outerRootSpanRef = getRequiredSpanRef(traceGraph, outerRoot);
    const selectedParentSpanRef = getRequiredSpanRef(traceGraph, selectedParent);
    const collapsedNestedState = expandRoot(outerRootSpanRef);

    expect(collapsedNestedState.focusStack).toEqual([]);
    const collapsedNestedProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state: collapsedNestedState,
    });
    expect(
      collapsedNestedProjection.rows.flatMap((row) => (row.type === 'span' ? [row.name] : [])),
    ).toEqual(['outer-root', 'selected-parent']);
    expect(collapsedNestedProjection.rows[1]).toMatchObject({
      type: 'span',
      spanRef: selectedParentSpanRef,
      hasChildren: true,
      isExpanded: false,
    });

    const expandedNestedProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state: reduceTraceSpanTreeState(collapsedNestedState, {
        type: 'toggle-expanded',
        spanRef: selectedParentSpanRef,
      }),
    });
    expect(
      expandedNestedProjection.rows.flatMap((row) => (row.type === 'span' ? [row.name] : [])),
    ).toEqual([
      'outer-root',
      'selected-parent',
      'visible-same-process-child',
      'visible-cross-process-child',
    ]);
  });

  it('retains the visible root-to-parent path as separate focus context', () => {
    const root = createTimedSpan('root', 0, 100);
    const child = createTimedSpan('child', 10, 90);
    const grandchild = createTimedSpan('grandchild', 20, 30);
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, child, grandchild],
        [
          createSameProcessDependency('root-parent', root.spanId, child.spanId, ['PARENT']),
          createSameProcessDependency('child-parent', child.spanId, grandchild.spanId, ['PARENT']),
        ],
      ),
    );
    const rootSpanRef = getRequiredSpanRef(traceGraph, root);
    const childSpanRef = getRequiredSpanRef(traceGraph, child);
    const grandchildSpanRef = getRequiredSpanRef(traceGraph, grandchild);
    let state = reduceTraceSpanTreeState(createInitialTraceSpanTreeState(), {
      type: 'set-root',
      spanRef: rootSpanRef,
    });

    expect(buildTraceSpanTreeProjection({ traceGraph, state }).focusAncestorRows).toEqual([]);

    state = reduceTraceSpanTreeState(state, { type: 'focus', spanRef: childSpanRef });
    state = reduceTraceSpanTreeState(state, { type: 'focus', spanRef: grandchildSpanRef });
    const projection = buildTraceSpanTreeProjection({ traceGraph, state });

    expect(
      projection.focusAncestorRows.map((row) => ({
        spanRef: row.spanRef,
        name: row.name,
        depth: row.depth,
        hasChildren: row.hasChildren,
      })),
    ).toEqual([
      { spanRef: rootSpanRef, name: 'root', depth: 0, hasChildren: true },
      { spanRef: childSpanRef, name: 'child', depth: 1, hasChildren: true },
    ]);
    expect(projection.rows[0]).toMatchObject({
      type: 'span',
      spanRef: grandchildSpanRef,
      name: 'grandchild',
    });
  });

  it.each([
    { parentKind: 'distinct visible', duplicateParents: false, parentsAreVisible: true },
    { parentKind: 'duplicate visible', duplicateParents: true, parentsAreVisible: true },
    { parentKind: 'distinct hidden', duplicateParents: false, parentsAreVisible: false },
  ])(
    'bounds focused ancestor traversal with high-fan-in $parentKind parents',
    ({ duplicateParents, parentsAreVisible }) => {
      const originalRoot = createTimedSpan('original-root', 0, 100);
      const focusedRoot = createTimedSpan('focused-root', 10, 90);
      const traceGraph = createRuntimeTraceGraph(
        createGraphWithBlocks([originalRoot, focusedRoot], []),
      );
      const originalRootSpanRef = getRequiredSpanRef(traceGraph, originalRoot);
      const focusedRootSpanRef = getRequiredSpanRef(traceGraph, focusedRoot);
      const maxAncestorCount = 8;
      const incomingDependencyRefs = Array.from(
        { length: maxAncestorCount * 8 },
        (_, index) => index as TraceDependencyRef,
      );
      vi.spyOn(traceGraph, 'getVisibleIncomingParentDependencyRefs').mockReturnValue(
        incomingDependencyRefs,
      );
      const dependencyStartSpy = vi
        .spyOn(traceGraph, 'getDependencyStartSpan')
        .mockImplementation(
          (dependencyRef) => (1_000 + (duplicateParents ? 0 : Number(dependencyRef))) as SpanRef,
        );
      vi.spyOn(traceGraph, 'isSpanVisible').mockImplementation(
        (spanRef) =>
          spanRef === focusedRootSpanRef ||
          spanRef === originalRootSpanRef ||
          (parentsAreVisible && Number(spanRef) >= 1_000),
      );

      const projection = buildTraceSpanTreeProjection({
        traceGraph,
        state: {
          ...createInitialTraceSpanTreeState(),
          rootSpanRef: focusedRootSpanRef,
          focusStack: [originalRootSpanRef],
        },
        maxRows: maxAncestorCount,
      });

      expect(projection.focusAncestorRows).toEqual([]);
      expect(dependencyStartSpy).toHaveBeenCalledTimes(maxAncestorCount);
    },
  );

  it('uses hidden direct-child timing when inferring conservative untracked gaps', () => {
    const root = createTimedSpan('root', 0, 100);
    const visibleChild = createTimedSpan('visible-child', 20, 30);
    const filteredChild = createTimedSpan('filtered-child', 50, 70);
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, visibleChild, filteredChild],
        [
          createSameProcessDependency('visible-parent', root.spanId, visibleChild.spanId, [
            'PARENT',
          ]),
          createSameProcessDependency('filtered-parent', root.spanId, filteredChild.spanId, [
            'PARENT',
          ]),
        ],
      ),
      { spanFilters: ['filtered'] },
    );
    const rootSpanRef = getRequiredSpanRef(traceGraph, root);
    const state = expandRoot(rootSpanRef);

    const projection = buildTraceSpanTreeProjection({
      traceGraph,
      state,
      completeTimeWindow: { startTimeMs: 0, endTimeMs: 100 },
    });
    expect(
      projection.rows.flatMap((row) =>
        row.type === 'untracked' ? [[row.startTimeMs, row.endTimeMs]] : [],
      ),
    ).toEqual([
      [0, 20],
      [30, 50],
      [70, 100],
    ]);
    expect(
      projection.rows.some((row) => row.type === 'span' && row.name === 'filtered-child'),
    ).toBe(false);

    const partialProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state,
      completeTimeWindow: null,
    });
    expect(partialProjection.rows.some((row) => row.type === 'untracked')).toBe(false);
  });

  it('suppresses untracked rows for unfinished timing', () => {
    const root = createTimedSpan('root', 0, 100);
    const unfinishedChild = createUnfinishedTimedSpan('unfinished-child', 20, 30);
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, unfinishedChild],
        [createSameProcessDependency('parent', root.spanId, unfinishedChild.spanId, ['PARENT'])],
      ),
    );
    const state = reduceTraceSpanTreeState(expandRoot(getRequiredSpanRef(traceGraph, root)), {
      type: 'set-min-duration',
      minDurationMs: 0,
    });
    const projection = buildTraceSpanTreeProjection({
      traceGraph,
      state,
      completeTimeWindow: { startTimeMs: 0, endTimeMs: 100 },
    });

    expect(projection.rows.some((row) => row.type === 'untracked')).toBe(false);
  });

  it('keeps untracked gaps around finished zero-duration direct children', () => {
    const root = createTimedSpan('root', 0, 100);
    const pointChild = createTimedSpan('point-child', 50, 50);
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, pointChild],
        [createSameProcessDependency('parent', root.spanId, pointChild.spanId, ['PARENT'])],
      ),
    );
    const state = reduceTraceSpanTreeState(expandRoot(getRequiredSpanRef(traceGraph, root)), {
      type: 'set-min-duration',
      minDurationMs: 0,
    });
    const projection = buildTraceSpanTreeProjection({
      traceGraph,
      state,
      completeTimeWindow: { startTimeMs: 0, endTimeMs: 100 },
    });

    expect(
      projection.rows.flatMap((row) =>
        row.type === 'untracked' ? [[row.startTimeMs, row.endTimeMs]] : [],
      ),
    ).toEqual([[0, 100]]);
  });

  it('deduplicates duplicate parent edges, emits cycle references, and truncates bounded rows', () => {
    const root = createTimedSpan('root', 0, 100);
    const child = createTimedSpan('child', 10, 20);
    const sibling = createTimedSpan('sibling', 30, 40);
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, child, sibling],
        [
          createSameProcessDependency('parent-a', root.spanId, child.spanId, ['PARENT']),
          createSameProcessDependency('parent-b', root.spanId, child.spanId, ['PARENT']),
          createSameProcessDependency('cycle', child.spanId, root.spanId, ['PARENT']),
          createSameProcessDependency('sibling', root.spanId, sibling.spanId, ['PARENT']),
        ],
      ),
    );
    const rootSpanRef = getRequiredSpanRef(traceGraph, root);
    const childSpanRef = getRequiredSpanRef(traceGraph, child);
    let state = expandRoot(rootSpanRef);
    state = reduceTraceSpanTreeState(state, {
      type: 'toggle-expanded',
      spanRef: childSpanRef,
    });

    const projection = buildTraceSpanTreeProjection({ traceGraph, state });
    expect(
      projection.rows.filter((row) => row.type === 'span' && row.name === 'child'),
    ).toHaveLength(1);
    expect(projection.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'reference',
          spanRef: rootSpanRef,
          targetSpanRef: rootSpanRef,
        }),
      ]),
    );

    const truncatedProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state,
      maxRows: 2,
    });
    expect(truncatedProjection.isTruncated).toBe(true);
    expect(truncatedProjection.rows).toHaveLength(2);
    expect(truncatedProjection.rows.at(-1)).toMatchObject({ type: 'truncated' });

    const oneRowProjection = buildTraceSpanTreeProjection({
      traceGraph,
      state,
      maxRows: 1,
    });
    expect(oneRowProjection.isTruncated).toBe(true);
    expect(oneRowProjection.rows).toHaveLength(1);
    expect(oneRowProjection.rows[0]).toMatchObject({ type: 'truncated' });
  });

  it('uses only scalar graph accessors and one parent-ref pass', () => {
    const root = createTimedSpan('root', 0, 100);
    const child = createTimedSpan('child', 10, 20);
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, child],
        [createSameProcessDependency('parent', root.spanId, child.spanId, ['PARENT'])],
      ),
    );
    const detailSpy = vi.spyOn(traceGraph, 'getSpanDetailSource');
    const parentIteratorSpy = vi.spyOn(traceGraph, 'iterateParentDependencyRefs');

    buildTraceSpanTreeProjection({
      traceGraph,
      state: expandRoot(getRequiredSpanRef(traceGraph, root)),
    });

    expect(detailSpy).not.toHaveBeenCalled();
    expect(parentIteratorSpy).toHaveBeenCalledTimes(1);
  });
});

function createTimedSpan(spanId: string, startTimeMs: number, endTimeMs: number): TraceSpan {
  return createBlockForProcess({
    spanId,
    processId: 'rank-1',
    threadId: 'thread-1',
    startTimeMs,
    endTimeMs,
  });
}

function createUnfinishedTimedSpan(
  spanId: string,
  startTimeMs: number,
  endTimeMs: number,
): TraceSpan {
  const span = createTimedSpan(spanId, startTimeMs, endTimeMs);
  return {
    ...span,
    timings: {
      ...span.timings,
      test: {
        ...span.timings.test!,
        status: 'not-finished',
      },
    },
  };
}

function expandRoot(rootSpanRef: SpanRef): TraceSpanTreeState {
  return reduceTraceSpanTreeState(
    reduceTraceSpanTreeState(createInitialTraceSpanTreeState(), {
      type: 'set-root',
      spanRef: rootSpanRef,
    }),
    {
      type: 'toggle-expanded',
      spanRef: rootSpanRef,
    },
  );
}

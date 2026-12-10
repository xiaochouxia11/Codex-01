import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlock,
  createBlockForProcess,
  createCrossProcessDependency,
  createDatasetRuntimeTraceGraphForTest,
  createGraphWithBlocks,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
  createTraceDatasetFromJSONTraceForTest,
} from './trace-graph-test-fixtures';
import { getRequiredSpanRef } from './trace-graph-test-utils';
import {
  buildTraceCriticalPathAnalysis,
  MAX_TRACE_CRITICAL_PATH_WEIGHT_MS,
} from './trace-critical-path-analysis';
import { buildTraceDependencyTraversalProjection } from './trace-dependency-traversal';

import type { TraceCriticalPathSemantics } from './trace-critical-path-analysis';
import type { TraceDataset } from '../trace-dataset';

describe('buildTraceCriticalPathAnalysis', () => {
  it('builds a weighted path through the origin with the existing render contract', () => {
    const upstream = createTimedSpan('upstream', 0, 2);
    const origin = createTimedSpan('origin', 3, 8);
    const downstream = createTimedSpan('downstream', 9, 12);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [upstream, origin, downstream],
        [
          createWeightedDependency('upstream-to-origin', upstream.spanId, origin.spanId, 1),
          createWeightedDependency('origin-to-downstream', origin.spanId, downstream.spanId, 2),
        ],
      ),
    );

    const analysis = buildTraceCriticalPathAnalysis({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, origin),
      }),
    });

    expect(analysis.status).toBe('ready');
    expect(analysis.spans.map((entry) => entry.span.spanId)).toEqual([
      'upstream',
      'origin',
      'downstream',
    ]);
    expect(analysis.spans.map((entry) => entry.weightMs)).toEqual([2, 5, 3]);
    expect(analysis.spans.map((entry) => entry.cumulativeWeightMs)).toEqual([2, 8, 13]);
    expect(analysis.dependencies.map((entry) => entry.weightMs)).toEqual([1, 2]);
    expect(analysis).toMatchObject({
      spanWeightMs: 10,
      dependencyWeightMs: 3,
      totalWeightMs: 13,
      isComplete: true,
    });
    expect(analysis.path?.orderedSpanRefs).toEqual(
      analysis.spans.map((entry) => entry.span.spanRef),
    );
    expect(analysis.path?.visibleSameProcessDependencyRefSet.size).toBe(2);
    expect(analysis.path?.visibleCrossProcessDependencyRefSet.size).toBe(0);
    expect(analysis.path?.pathId).toContain('duration-plus-wait');
  });

  it('retains cross-process dependencies in the existing render contract', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-0',
      threadId: 'thread-0',
      startTimeMs: 0,
      endTimeMs: 2,
    });
    const child = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-1',
      threadId: 'thread-1',
      startTimeMs: 3,
      endTimeMs: 5,
    });
    const graph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-0',
            rankNum: 0,
            threadId: 'thread-0',
            spans: [root],
          }),
          createProcess({
            processId: 'rank-1',
            rankNum: 1,
            threadId: 'thread-1',
            spans: [child],
          }),
        ],
        [
          createCrossProcessDependency(
            'root-to-child',
            'endpoint',
            root.spanId,
            child.spanId,
            0,
            1,
            'send',
          ),
        ],
        { name: 'critical-path-cross-process-test' },
      ),
    );

    const analysis = buildTraceCriticalPathAnalysis({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, root),
      }),
    });

    expect(analysis.status).toBe('ready');
    expect(analysis.path?.visibleSameProcessDependencyRefSet.size).toBe(0);
    expect(analysis.path?.visibleCrossProcessDependencyRefSet.size).toBe(1);
  });

  it('chooses the heaviest branch through a converging diamond', () => {
    const root = createTimedSpan('root', 0, 1);
    const shortBranch = createTimedSpan('short', 1, 3);
    const longBranch = createTimedSpan('long', 1, 7);
    const end = createTimedSpan('end', 7, 8);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, shortBranch, longBranch, end],
        [
          createWeightedDependency('root-to-short', root.spanId, shortBranch.spanId, 0),
          createWeightedDependency('root-to-long', root.spanId, longBranch.spanId, 0),
          createWeightedDependency('short-to-end', shortBranch.spanId, end.spanId, 0),
          createWeightedDependency('long-to-end', longBranch.spanId, end.spanId, 0),
        ],
      ),
    );

    const analysis = buildTraceCriticalPathAnalysis({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, root),
      }),
    });

    expect(analysis.spans.map((entry) => entry.span.spanId)).toEqual(['root', 'long', 'end']);
    expect(analysis.totalWeightMs).toBe(8);
  });

  it('retains accumulated upstream weight across intermediate spans', () => {
    const chainStart = createTimedSpan('chain-start', 0, 10);
    const chainMiddle = createTimedSpan('chain-middle', 10, 11);
    const direct = createTimedSpan('direct', 0, 9);
    const origin = createTimedSpan('origin', 11, 12);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [chainStart, chainMiddle, direct, origin],
        [
          createWeightedDependency(
            'chain-start-to-middle',
            chainStart.spanId,
            chainMiddle.spanId,
            0,
          ),
          createWeightedDependency('chain-middle-to-origin', chainMiddle.spanId, origin.spanId, 0),
          createWeightedDependency('direct-to-origin', direct.spanId, origin.spanId, 0),
        ],
      ),
    );

    const analysis = buildTraceCriticalPathAnalysis({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, origin),
      }),
    });

    expect(analysis.spans.map((entry) => entry.span.spanId)).toEqual([
      'chain-start',
      'chain-middle',
      'origin',
    ]);
    expect(analysis.totalWeightMs).toBe(12);
  });

  it('supports adapter-defined eligibility and weights without graph access', () => {
    const root = createBlock('root');
    const preferred = createBlock('preferred');
    const excluded = createBlock('excluded');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, preferred, excluded],
        [
          createSameProcessDependency('preferred-edge', root.spanId, preferred.spanId),
          createSameProcessDependency('excluded-edge', root.spanId, excluded.spanId),
        ],
      ),
    );
    const semantics: TraceCriticalPathSemantics = {
      id: 'test-semantic',
      label: 'Test semantic',
      includeDependency: (dependency) => dependency.dependencyId !== 'excluded-edge',
      getSpanWeightMs: () => 0,
      getDependencyWeightMs: (dependency) =>
        dependency.dependencyId === 'preferred-edge' ? 7 : 100,
    };

    const analysis = buildTraceCriticalPathAnalysis({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, root),
      }),
      semantics,
    });

    expect(analysis.semanticsId).toBe('test-semantic');
    expect(analysis.spans.map((entry) => entry.span.spanId)).toEqual(['root', 'preferred']);
    expect(analysis.totalWeightMs).toBe(7);
  });

  it('preserves deterministic projection order when candidate scores tie', () => {
    const root = createBlock('root');
    const first = createBlock('first');
    const second = createBlock('second');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, first, second],
        [
          createSameProcessDependency('root-to-first', root.spanId, first.spanId),
          createSameProcessDependency('root-to-second', root.spanId, second.spanId),
        ],
      ),
    );

    const analysis = buildTraceCriticalPathAnalysis({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, root),
      }),
    });

    expect(analysis.spans.map((entry) => entry.span.spanId)).toEqual(['root', 'first']);
  });

  it('declines to claim a longest path for cyclic eligible graphs', () => {
    const spans = ['a', 'b', 'c'].map(createBlock);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(spans, [
        createSameProcessDependency('a-to-b', spans[0]!.spanId, spans[1]!.spanId),
        createSameProcessDependency('b-to-c', spans[1]!.spanId, spans[2]!.spanId),
        createSameProcessDependency('c-to-a', spans[2]!.spanId, spans[0]!.spanId),
      ]),
    );
    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, spans[0]!),
    });

    const cyclic = buildTraceCriticalPathAnalysis({ projection });
    const acyclic = buildTraceCriticalPathAnalysis({
      projection,
      semantics: {
        id: 'exclude-cycle-closing-edge',
        label: 'Exclude cycle-closing edge',
        includeDependency: (dependency) => dependency.dependencyId !== 'c-to-a',
        getSpanWeightMs: (span) => span.durationMs ?? 0,
        getDependencyWeightMs: () => 0,
      },
    });

    expect(cyclic.status).toBe('cycle-detected');
    expect(cyclic.path).toBeNull();
    expect(cyclic.cycleSpanRefs).toHaveLength(3);
    expect(acyclic.status).toBe('ready');
    expect(acyclic.spans.map((entry) => entry.span.spanId)).toEqual(['a', 'b', 'c']);
  });

  it('marks bounded candidates incomplete when traversal omitted reachable work', () => {
    const spans = ['a', 'b', 'c'].map(createBlock);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(spans, [
        createSameProcessDependency('a-to-b', spans[0]!.spanId, spans[1]!.spanId),
        createSameProcessDependency('b-to-c', spans[1]!.spanId, spans[2]!.spanId),
      ]),
    );

    const analysis = buildTraceCriticalPathAnalysis({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, spans[0]!),
        maxDepth: 1,
      }),
    });

    expect(analysis.status).toBe('ready');
    expect(analysis.isComplete).toBe(false);
    expect(analysis.truncations).toContainEqual({ direction: 'downstream', reason: 'depth' });
    expect(analysis.spans.map((entry) => entry.span.spanId)).toEqual(['a', 'b']);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, MAX_TRACE_CRITICAL_PATH_WEIGHT_MS + 1])(
    'rejects invalid adapter weight %s',
    (weight) => {
      const root = createBlock('root');
      const graph = createRuntimeTraceGraph(createGraphWithBlocks([root], []));
      const analysis = buildTraceCriticalPathAnalysis({
        projection: buildTraceDependencyTraversalProjection({
          traceGraph: graph,
          originSpanRef: getRequiredSpanRef(graph, root),
        }),
        semantics: {
          id: 'invalid-weight',
          label: 'Invalid weight',
          getSpanWeightMs: () => weight,
          getDependencyWeightMs: () => 0,
        },
      });

      expect(analysis).toMatchObject({ status: 'invalid-semantics', path: null });
    },
  );

  it('returns bounded safe failures for thrown adapter semantics', () => {
    const root = createBlock('root');
    const graph = createRuntimeTraceGraph(createGraphWithBlocks([root], []));
    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, root),
    });

    const thrown = buildTraceCriticalPathAnalysis({
      projection,
      semantics: {
        id: 'throws',
        label: 'Throws',
        getSpanWeightMs: () => {
          throw new Error(`adapter\nfailed ${'x'.repeat(400)}`);
        },
        getDependencyWeightMs: () => 0,
      },
    });

    expect(thrown.status).toBe('invalid-semantics');
    expect(thrown.error).toMatch(/^adapter failed/);
    expect(thrown.error?.length).toBeLessThanOrEqual(240);
    expect(thrown.error).not.toContain('\n');
  });

  it('reports unavailable adjacency without falling back to graph scans', () => {
    const root = createBlock('root');
    const dataset = createTraceDatasetFromJSONTraceForTest(createGraphWithBlocks([root], []));
    const { outgoingDependencyAdjacency: _adjacency, ...legacyDataset } = dataset;
    const graph = createDatasetRuntimeTraceGraphForTest(legacyDataset as TraceDataset);

    const analysis = buildTraceCriticalPathAnalysis({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, root),
      }),
    });

    expect(analysis).toMatchObject({ status: 'unavailable', path: null, isComplete: false });
    expect(analysis.truncations).toEqual([
      { direction: 'upstream', reason: 'adjacency-unavailable' },
      { direction: 'downstream', reason: 'adjacency-unavailable' },
    ]);
  });
});

/** Creates one same-process test span with a controlled primary duration. */
function createTimedSpan(spanId: string, startTimeMs: number, endTimeMs: number) {
  return createBlockForProcess({
    spanId,
    processId: 'rank-1',
    threadId: 'thread-1',
    startTimeMs,
    endTimeMs,
  });
}

/** Creates one same-process test dependency with a controlled wait contribution. */
function createWeightedDependency(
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

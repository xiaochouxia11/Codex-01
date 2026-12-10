import { describe, expect, it } from 'vitest';

import {
  createBlockForProcess,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from './trace-graph-test-fixtures';
import { getRequiredSpanRef } from './trace-graph-test-utils';
import { buildTraceDependencySummary } from './trace-dependency-summary';
import { buildTraceDependencyTraversalProjection } from './trace-dependency-traversal';

describe('buildTraceDependencySummary', () => {
  it('summarizes direct fan-in/out and bounded neighborhood waits', () => {
    const upstream = createTimedSpan('upstream', 0, 2);
    const origin = createTimedSpan('origin', 4, 8);
    const first = createTimedSpan('first', 10, 12);
    const second = createTimedSpan('second', 14, 16);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [upstream, origin, first, second],
        [
          createWeightedDependency('upstream-to-origin', upstream.spanId, origin.spanId, 3, [
            'RPC',
          ]),
          createWeightedDependency('origin-to-first', origin.spanId, first.spanId, 2, ['DATA']),
          createWeightedDependency('first-to-second', first.spanId, second.spanId, 5, ['DATA']),
        ],
      ),
    );

    const summary = buildTraceDependencySummary({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, origin),
      }),
    });

    expect(summary).toMatchObject({
      status: 'ready',
      neighborhoodEdgeCount: 3,
      totalWaitTimeMs: 10,
      blockedTimeMs: 3,
      isComplete: true,
      upstream: { directEdgeCount: 1, neighborhoodEdgeCount: 1, directWaitTimeMs: 3 },
      downstream: { directEdgeCount: 1, neighborhoodEdgeCount: 2, totalWaitTimeMs: 7 },
    });
    expect(summary.longestWait?.dependency.dependencyId).toBe('first-to-second');
    expect(summary.longestWait?.relatedSpan?.spanId).toBe('second');
    expect(summary.processGroups.map((group) => [group.label, group.edgeCount])).toEqual([
      ['rank-1', 3],
    ]);
    expect(summary.categoryGroups.map((group) => [group.label, group.edgeCount])).toEqual([
      ['DATA', 2],
      ['RPC', 1],
    ]);
  });

  it('keeps the first longest wait deterministically', () => {
    const origin = createTimedSpan('origin', 0, 1);
    const first = createTimedSpan('first', 2, 3);
    const second = createTimedSpan('second', 4, 5);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [origin, first, second],
        [
          createWeightedDependency('first', origin.spanId, first.spanId, 4),
          createWeightedDependency('second', origin.spanId, second.spanId, 4),
        ],
      ),
    );

    const summary = buildTraceDependencySummary({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, origin),
      }),
    });

    expect(summary.totalWaitTimeMs).toBe(8);
    expect(summary.longestWait?.dependency.dependencyId).toBe('first');
  });

  it('saturates wait aggregates before finite additions overflow', () => {
    const origin = createTimedSpan('origin', 0, 1);
    const first = createTimedSpan('first', 2, 3);
    const second = createTimedSpan('second', 4, 5);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [origin, first, second],
        [
          createWeightedDependency('first', origin.spanId, first.spanId, Number.MAX_VALUE),
          createWeightedDependency('second', origin.spanId, second.spanId, Number.MAX_VALUE),
        ],
      ),
    );

    const summary = buildTraceDependencySummary({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, origin),
      }),
    });

    expect(summary.totalWaitTimeMs).toBe(Number.MAX_VALUE);
    expect(summary.downstream.totalWaitTimeMs).toBe(Number.MAX_VALUE);
    expect(summary.processGroups[0]?.totalWaitTimeMs).toBe(Number.MAX_VALUE);
    expect(summary.categoryGroups[0]?.totalWaitTimeMs).toBe(Number.MAX_VALUE);
    expect(JSON.parse(JSON.stringify(summary)).totalWaitTimeMs).toBe(Number.MAX_VALUE);
  });

  it('inherits traversal truncation instead of claiming completeness', () => {
    const spans = [
      createTimedSpan('a', 0, 1),
      createTimedSpan('b', 2, 3),
      createTimedSpan('c', 4, 5),
    ];
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(spans, [
        createWeightedDependency('a-to-b', spans[0]!.spanId, spans[1]!.spanId, 1),
        createWeightedDependency('b-to-c', spans[1]!.spanId, spans[2]!.spanId, 1),
      ]),
    );

    const summary = buildTraceDependencySummary({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: getRequiredSpanRef(graph, spans[0]!),
        maxDepth: 1,
      }),
    });

    expect(summary.isComplete).toBe(false);
    expect(summary.truncations).toEqual([{ direction: 'downstream', reason: 'depth' }]);
  });

  it('returns an explicit empty summary when no origin is selected', () => {
    const graph = createRuntimeTraceGraph(createGraphWithBlocks([createTimedSpan('a', 0, 1)], []));

    const summary = buildTraceDependencySummary({
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: graph,
        originSpanRef: null,
      }),
    });

    expect(summary).toMatchObject({
      status: 'empty',
      origin: null,
      neighborhoodEdgeCount: 0,
      processGroups: [],
      categoryGroups: [],
    });
  });
});

/** Creates one same-process test span with controlled timing. */
function createTimedSpan(spanId: string, startTimeMs: number, endTimeMs: number) {
  return createBlockForProcess({
    spanId,
    processId: 'rank-1',
    threadId: 'thread-1',
    startTimeMs,
    endTimeMs,
  });
}

/** Creates one test dependency with a controlled wait and category. */
function createWeightedDependency(
  dependencyId: string,
  startSpanId: Parameters<typeof createSameProcessDependency>[1],
  endSpanId: Parameters<typeof createSameProcessDependency>[2],
  waitTimeMs: number,
  keywords: string[] = [],
) {
  return {
    ...createSameProcessDependency(dependencyId, startSpanId, endSpanId, keywords),
    waitTimeMs,
  };
}

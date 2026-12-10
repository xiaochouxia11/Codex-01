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
import { buildTraceDependencyTraversalProjection } from './trace-dependency-traversal';

import type { TraceDataset } from '../trace-dataset';

describe('buildTraceDependencyTraversalProjection', () => {
  it('prepares deterministic upstream and downstream breadth-first paths', () => {
    const graph = createChainGraph(['a', 'b', 'c', 'd']);
    const originSpanRef = getRequiredSpanRef(graph, createBlock('b'));

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef,
    });

    expect(projection.origin?.spanId).toBe('b');
    expect(projection.upstream.spans.map((span) => [span.spanId, span.depth])).toEqual([['a', 1]]);
    expect(projection.downstream.spans.map((span) => [span.spanId, span.depth])).toEqual([
      ['c', 1],
      ['d', 2],
    ]);
    expect(projection.downstream.dependencies.map((edge) => edge.dependencyId)).toEqual([
      'b-to-c',
      'c-to-d',
    ]);
    expect(projection.downstream.isTruncated).toBe(false);
  });

  it('terminates dependency cycles and reports repeated references without duplicate spans', () => {
    const spans = ['a', 'b', 'c'].map(createBlock);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(spans, [
        createSameProcessDependency('a-to-b', spans[0]!.spanId, spans[1]!.spanId),
        createSameProcessDependency('b-to-c', spans[1]!.spanId, spans[2]!.spanId),
        createSameProcessDependency('c-to-a', spans[2]!.spanId, spans[0]!.spanId),
      ]),
    );
    const originSpanRef = getRequiredSpanRef(graph, spans[0]!);

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef,
      maxDepth: 16,
    });

    expect(projection.downstream.spans.map((span) => span.spanId)).toEqual(['b', 'c']);
    expect(new Set(projection.downstream.spans.map((span) => span.spanRef)).size).toBe(2);
    expect(projection.downstream.dependencies).toHaveLength(3);
    expect(projection.downstream.dependencies.at(-1)?.repeatedTarget).toBe(true);
    expect(projection.downstream.repeatedSpanCount).toBe(1);
    expect(projection.upstream.spans.map((span) => span.spanId)).toEqual(['c', 'b']);
    expect(projection.upstream.repeatedSpanCount).toBe(1);
  });

  it('stops at the configured depth and reports reachable omitted work', () => {
    const graph = createChainGraph(['a', 'b', 'c', 'd']);
    const originSpanRef = getRequiredSpanRef(graph, createBlock('a'));

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef,
      maxDepth: 1,
    });

    expect(projection.downstream.spans.map((span) => span.spanId)).toEqual(['b']);
    expect(projection.downstream.truncationReasons).toEqual(['depth']);
  });

  it('bounds wide fan-out by related-span count', () => {
    const root = createBlock('root');
    const children = Array.from({ length: 20 }, (_, index) => createBlock(`child-${index}`));
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, ...children],
        children.map((child, index) =>
          createSameProcessDependency(`edge-${index}`, root.spanId, child.spanId),
        ),
      ),
    );

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, root),
      maxSpans: 3,
      maxDependencies: 10,
    });

    expect(projection.downstream.spans).toHaveLength(3);
    expect(projection.downstream.dependencies).toHaveLength(3);
    expect(projection.downstream.truncationReasons).toEqual(['spans']);
  });

  it('bounds inspected and retained fan-out by dependency count', () => {
    const root = createBlock('root');
    const children = Array.from({ length: 20 }, (_, index) => createBlock(`child-${index}`));
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, ...children],
        children.map((child, index) =>
          createSameProcessDependency(`edge-${index}`, root.spanId, child.spanId),
        ),
      ),
    );

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, root),
      maxSpans: 20,
      maxDependencies: 2,
    });

    expect(projection.downstream.spans).toHaveLength(2);
    expect(projection.downstream.dependencies).toHaveLength(2);
    expect(projection.downstream.inspectedDependencyCount).toBe(2);
    expect(projection.downstream.truncationReasons).toEqual(['dependencies']);
  });

  it('charges rejected keyword candidates to the dependency work budget', () => {
    const root = createBlock('root');
    const children = Array.from({ length: 20 }, (_, index) => createBlock(`child-${index}`));
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, ...children],
        children.map((child, index) =>
          createSameProcessDependency(`edge-${index}`, root.spanId, child.spanId, ['DATA']),
        ),
      ),
    );

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, root),
      dependencyKeywords: ['parent'],
      maxDependencies: 3,
    });

    expect(projection.downstream.spans).toEqual([]);
    expect(projection.downstream.dependencies).toEqual([]);
    expect(projection.downstream.inspectedDependencyCount).toBe(3);
    expect(projection.downstream.truncationReasons).toEqual(['dependencies']);
  });

  it('charges filtered-out adjacency candidates to the dependency work budget', () => {
    const root = createBlock('root');
    const hiddenChildren = Array.from({ length: 8 }, (_, index) =>
      createBlock(`hidden-child-${index}`),
    );
    const visibleChild = createBlock('visible-child');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, ...hiddenChildren, visibleChild],
        [...hiddenChildren, visibleChild].map((child, index) =>
          createSameProcessDependency(`edge-${index}`, root.spanId, child.spanId),
        ),
      ),
      { spanFilters: ['hidden-child'] },
    );

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, root),
      maxDependencies: 3,
    });

    expect(projection.downstream.spans).toEqual([]);
    expect(projection.downstream.dependencies).toEqual([]);
    expect(projection.downstream.inspectedDependencyCount).toBe(3);
    expect(projection.downstream.truncationReasons).toEqual(['dependencies']);
  });

  it('declines traversal safely when a legacy dataset has no sparse adjacency', () => {
    const root = createBlock('root');
    const child = createBlock('child');
    const dataset = createTraceDatasetFromJSONTraceForTest(
      createGraphWithBlocks(
        [root, child],
        [createSameProcessDependency('root-to-child', root.spanId, child.spanId)],
      ),
    );
    const { outgoingDependencyAdjacency: _outgoingDependencyAdjacency, ...legacyDataset } = dataset;
    const graph = createDatasetRuntimeTraceGraphForTest(legacyDataset as TraceDataset);

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, root),
    });

    expect(projection.adjacencyAvailable).toBe(false);
    expect(projection.downstream.spans).toEqual([]);
    expect(projection.downstream.truncationReasons).toEqual(['adjacency-unavailable']);
  });

  it('filters traversal by dependency keyword without materializing unrelated branches', () => {
    const root = createBlock('root');
    const dataChild = createBlock('data-child');
    const parentChild = createBlock('parent-child');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, dataChild, parentChild],
        [
          createSameProcessDependency('data-edge', root.spanId, dataChild.spanId, ['DATA']),
          createSameProcessDependency('parent-edge', root.spanId, parentChild.spanId, ['PARENT']),
        ],
      ),
    );

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, root),
      dependencyKeywords: ['parent'],
    });

    expect(projection.downstream.spans.map((span) => span.spanId)).toEqual(['parent-child']);
    expect(projection.downstream.dependencies[0]).toMatchObject({
      dependencyId: 'parent-edge',
      isParent: true,
      keywords: ['PARENT'],
    });
  });

  it('matches topology-only cross-process parent dependencies with the PARENT filter', () => {
    const root = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-0',
      threadId: 'thread-0',
    });
    const child = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-1',
      threadId: 'thread-1',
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
            'parent-edge',
            'parent-endpoint',
            root.spanId,
            child.spanId,
            0,
            1,
            'parent',
          ),
        ],
        { name: 'topology-parent-test' },
      ),
    );

    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, root),
      dependencyKeywords: ['parent'],
    });

    expect(projection.downstream.spans.map((span) => span.spanId)).toEqual(['child']);
    expect(projection.downstream.dependencies[0]).toMatchObject({
      dependencyId: 'parent-edge',
      isParent: true,
      keywords: [],
    });
  });
});

/** Creates one deterministic same-process dependency chain for traversal tests. */
function createChainGraph(spanIds: readonly string[]) {
  const spans = spanIds.map(createBlock);
  return createRuntimeTraceGraph(
    createGraphWithBlocks(
      spans,
      spans
        .slice(0, -1)
        .map((span, index) =>
          createSameProcessDependency(
            `${String(span.spanId)}-to-${String(spans[index + 1]!.spanId)}`,
            span.spanId,
            spans[index + 1]!.spanId,
          ),
        ),
    ),
  );
}

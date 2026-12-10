import { describe, expect, it, vi } from 'vitest';

import {
  createBlockForProcess,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from './trace-graph-test-fixtures';
import { getRequiredSpanRef } from './trace-graph-test-utils';
import { TraceSpanTreeController } from './trace-span-tree-controller';

describe('TraceSpanTreeController', () => {
  it('prepares expansion projections and publishes only state changes', () => {
    const { traceGraph, rootSpanRef, childSpanRef } = createTreeGraph();
    const controller = new TraceSpanTreeController({ traceGraph, rootSpanRef });
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    expect(controller.getSnapshot().projection.rows).toHaveLength(1);
    controller.dispatch({ type: 'toggle-expanded', spanRef: rootSpanRef });
    expect(controller.getSnapshot().projection.rows).toMatchObject([
      { type: 'span', spanRef: rootSpanRef, isExpanded: true },
      { type: 'span', spanRef: childSpanRef },
    ]);
    expect(listener).toHaveBeenCalledTimes(1);

    controller.dispatch({ type: 'focus', spanRef: childSpanRef });
    controller.dispatch({ type: 'focus', spanRef: childSpanRef });
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    unsubscribe();
  });

  it('prunes an unavailable root when the graph is replaced', () => {
    const { traceGraph, rootSpanRef } = createTreeGraph();
    const replacement = createRuntimeTraceGraph(createGraphWithBlocks([], []));
    const controller = new TraceSpanTreeController({ traceGraph, rootSpanRef });

    controller.syncTraceGraph(replacement);

    expect(controller.getSnapshot().state.rootSpanRef).toBeNull();
    expect(controller.getSnapshot().projection.rows).toEqual([]);
  });
});

/** Creates one two-level parent tree fixture. */
function createTreeGraph() {
  const root = createBlockForProcess({
    spanId: 'root',
    processId: 'rank-1',
    threadId: 'thread-1',
    name: 'Root task',
    startTimeMs: 0,
    endTimeMs: 20,
  });
  const child = createBlockForProcess({
    spanId: 'child',
    processId: 'rank-1',
    threadId: 'thread-1',
    name: 'Child task',
    startTimeMs: 5,
    endTimeMs: 10,
  });
  const traceGraph = createRuntimeTraceGraph(
    createGraphWithBlocks(
      [root, child],
      [createSameProcessDependency('parent', root.spanId, child.spanId, ['PARENT'])],
    ),
  );
  return {
    traceGraph,
    rootSpanRef: getRequiredSpanRef(traceGraph, root),
    childSpanRef: getRequiredSpanRef(traceGraph, child),
  };
}

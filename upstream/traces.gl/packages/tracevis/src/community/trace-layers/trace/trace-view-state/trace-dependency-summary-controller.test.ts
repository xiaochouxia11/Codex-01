import { describe, expect, it, vi } from 'vitest';

import {
  createBlock,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../trace-graph/trace-graph-test-utils';
import { createEmbeddedTraceEngine } from './create-embedded-trace-engine';
import { TraceDependencySummaryController } from './trace-dependency-summary-controller';
import { TraceDependencyTraversalController } from './trace-dependency-traversal-controller';

describe('TraceDependencySummaryController', () => {
  it('summarizes traversal publications and ignores unrelated engine updates', () => {
    const root = createBlock('root');
    const child = createBlock('child');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, child],
        [{ ...createSameProcessDependency('edge', root.spanId, child.spanId), waitTimeMs: 7 }],
      ),
    );
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    const traversalController = new TraceDependencyTraversalController({ engine });
    const controller = new TraceDependencySummaryController({ traversalController });
    const listener = vi.fn();
    controller.subscribe(listener);

    expect(controller.getSnapshot().summary.status).toBe('empty');
    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(graph, root) });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().summary).toMatchObject({
      status: 'ready',
      neighborhoodEdgeCount: 1,
      totalWaitTimeMs: 7,
    });

    engine.dispatch({ type: 'setAllProcessesExpanded', expand: false });
    expect(listener).toHaveBeenCalledTimes(1);
    traversalController.dispatch({ type: 'set-max-depth', maxDepth: 1 });
    expect(listener).toHaveBeenCalledTimes(2);

    controller.dispose();
    controller.dispose();
    traversalController.dispatch({ type: 'set-max-depth', maxDepth: 2 });
    expect(listener).toHaveBeenCalledTimes(2);
    traversalController.dispose();
  });
});

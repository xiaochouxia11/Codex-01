import { describe, expect, it, vi } from 'vitest';

import {
  createBlock,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../trace-graph/trace-graph-test-utils';
import { createEmbeddedTraceEngine } from './create-embedded-trace-engine';
import { TraceCriticalPathController } from './trace-critical-path-controller';
import { TraceDependencyTraversalController } from './trace-dependency-traversal-controller';

describe('TraceCriticalPathController', () => {
  it('analyzes traversal publications and ignores unrelated engine updates', () => {
    const root = createBlock('root');
    const child = createBlock('child');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, child],
        [createSameProcessDependency('root-to-child', root.spanId, child.spanId)],
      ),
    );
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    const traversalController = new TraceDependencyTraversalController({ engine });
    const criticalPathController = new TraceCriticalPathController({ traversalController });
    const listener = vi.fn();
    criticalPathController.subscribe(listener);

    expect(criticalPathController.getSnapshot().analysis.status).toBe('empty');
    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(graph, root) });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(
      criticalPathController.getSnapshot().analysis.spans.map((entry) => entry.span.spanId),
    ).toEqual(['root', 'child']);

    engine.dispatch({ type: 'setAllProcessesExpanded', expand: false });
    expect(listener).toHaveBeenCalledTimes(1);

    traversalController.dispatch({ type: 'set-max-depth', maxDepth: 1 });
    expect(listener).toHaveBeenCalledTimes(2);

    criticalPathController.dispose();
    criticalPathController.dispose();
    traversalController.dispatch({ type: 'set-max-depth', maxDepth: 2 });
    expect(listener).toHaveBeenCalledTimes(2);
    traversalController.dispose();
  });

  it('retains fixed adapter semantics across selected-span changes', () => {
    const root = createBlock('root');
    const child = createBlock('child');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, child],
        [createSameProcessDependency('root-to-child', root.spanId, child.spanId)],
      ),
    );
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    const traversalController = new TraceDependencyTraversalController({ engine });
    const criticalPathController = new TraceCriticalPathController({
      traversalController,
      semantics: {
        id: 'edge-only',
        label: 'Edge only',
        getSpanWeightMs: () => 0,
        getDependencyWeightMs: () => 7,
      },
    });

    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(graph, root) });
    expect(criticalPathController.getSnapshot().analysis).toMatchObject({
      semanticsId: 'edge-only',
      totalWeightMs: 7,
    });
    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(graph, child) });
    expect(criticalPathController.getSnapshot().analysis).toMatchObject({
      semanticsId: 'edge-only',
      totalWeightMs: 7,
    });

    criticalPathController.dispose();
    traversalController.dispose();
  });
});

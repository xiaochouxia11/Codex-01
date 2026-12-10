import { describe, expect, it, vi } from 'vitest';

import {
  createBlock,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../trace-graph/trace-graph-test-utils';
import { createEmbeddedTraceEngine } from './create-embedded-trace-engine';
import { TraceDependencyTraversalController } from './trace-dependency-traversal-controller';

describe('TraceDependencyTraversalController', () => {
  it('prepares selected-span paths and ignores unrelated engine publications', () => {
    const root = createBlock('root');
    const child = createBlock('child');
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [root, child],
        [createSameProcessDependency('root-to-child', root.spanId, child.spanId)],
      ),
    );
    const engine = createEmbeddedTraceEngine({ traceGraph });
    const controller = new TraceDependencyTraversalController({ engine });
    const listener = vi.fn();
    controller.subscribe(listener);

    expect(controller.getSnapshot().projection.origin).toBeNull();
    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(traceGraph, root) });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().projection.origin?.spanId).toBe('root');
    expect(controller.getSnapshot().projection.downstream.spans[0]?.spanId).toBe('child');

    engine.dispatch({ type: 'setAllProcessesExpanded', expand: false });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('normalizes depth actions, republishes once, and disposes idempotently', () => {
    const traceGraph = createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], []));
    const rootSpanRef = getRequiredSpanRef(traceGraph, createBlock('root'));
    const engine = createEmbeddedTraceEngine({ traceGraph });
    engine.dispatch({ type: 'selectSpan', spanRef: rootSpanRef });
    const controller = new TraceDependencyTraversalController({ engine, maxDepth: 4 });
    const listener = vi.fn();
    controller.subscribe(listener);

    controller.dispatch({ type: 'set-max-depth', maxDepth: 1_000 });

    expect(controller.getSnapshot().state.maxDepth).toBe(16);
    expect(listener).toHaveBeenCalledTimes(1);
    controller.dispatch({ type: 'set-max-depth', maxDepth: 16 });
    expect(listener).toHaveBeenCalledTimes(1);

    controller.dispose();
    controller.dispose();
    engine.dispatch({ type: 'clearSelection' });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

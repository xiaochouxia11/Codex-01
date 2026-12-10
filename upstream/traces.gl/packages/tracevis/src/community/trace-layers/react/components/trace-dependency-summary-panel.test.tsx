import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createBlock,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../../trace/trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../../trace/trace-graph/trace-graph-test-utils';
import {
  createEmbeddedTraceEngine,
  TraceDependencySummaryController,
  TraceDependencyTraversalController,
} from '../../trace';
import { TraceDependencySummaryPanel } from './trace-dependency-summary-panel';

import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let summaryController: TraceDependencySummaryController | null = null;
let traversalController: TraceDependencyTraversalController | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  summaryController?.dispose();
  summaryController = null;
  traversalController?.dispose();
  traversalController = null;
  container?.remove();
  container = null;
});

describe('TraceDependencySummaryPanel', () => {
  it('renders prepared metrics and delegates longest-wait span actions', () => {
    const rootSpan = createBlock('root');
    const childSpan = createBlock('child');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [rootSpan, childSpan],
        [
          {
            ...createSameProcessDependency('root-to-child', rootSpan.spanId, childSpan.spanId, [
              'RPC',
            ]),
            waitTimeMs: 7,
          },
        ],
      ),
    );
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(graph, rootSpan) });
    traversalController = new TraceDependencyTraversalController({ engine });
    summaryController = new TraceDependencySummaryController({ traversalController });
    const onSelectSpanRef = vi.fn();
    const onZoomToSpanRef = vi.fn();
    const rendered = renderPanel({
      controller: summaryController,
      defaultOpen: true,
      onSelectSpanRef,
      onZoomToSpanRef,
    });

    expect(rendered.textContent).toContain('1 edge · 7.0 ms');
    expect(rendered.textContent).toContain('1Fan-out');
    expect(rendered.textContent).toContain('RPC');
    const longestWaitButton = Array.from(
      rendered.querySelectorAll<HTMLButtonElement>('button'),
    ).find((button) => button.textContent?.includes('Longest wait'));
    flushSync(() => longestWaitButton?.click());
    longestWaitButton?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onSelectSpanRef).toHaveBeenCalledWith(getRequiredSpanRef(graph, childSpan));
    expect(onZoomToSpanRef).toHaveBeenCalledWith(getRequiredSpanRef(graph, childSpan));
  });

  it('starts collapsed and prompts for a selection', () => {
    const graph = createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], []));
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    traversalController = new TraceDependencyTraversalController({ engine });
    summaryController = new TraceDependencySummaryController({ traversalController });
    const rendered = renderPanel({ controller: summaryController });

    expect(rendered.textContent).toContain('select a span');
    expect(rendered.querySelector('[aria-expanded="false"]')).not.toBeNull();
    expect(rendered.textContent).not.toContain('Select a visible span to summarize');
  });
});

/** Mounts one dependency-summary panel for interaction assertions. */
function renderPanel(props: Parameters<typeof TraceDependencySummaryPanel>[0]): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => root?.render(<TraceDependencySummaryPanel {...props} />));
  return container;
}

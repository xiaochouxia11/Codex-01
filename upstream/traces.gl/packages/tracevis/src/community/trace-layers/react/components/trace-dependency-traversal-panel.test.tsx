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
import { createEmbeddedTraceEngine, TraceDependencyTraversalController } from '../../trace';
import { TraceDependencyTraversalPanel } from './trace-dependency-traversal-panel';

import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let controller: TraceDependencyTraversalController | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  controller?.dispose();
  controller = null;
  container?.remove();
  container = null;
});

describe('TraceDependencyTraversalPanel', () => {
  it('renders prepared paths, updates depth, and delegates row interactions', () => {
    const origin = createBlock('origin');
    const child = createBlock('child');
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [origin, child],
        [
          createSameProcessDependency('origin-to-child', origin.spanId, child.spanId),
          createSameProcessDependency('child-to-origin', child.spanId, origin.spanId),
        ],
      ),
    );
    const originSpanRef = getRequiredSpanRef(traceGraph, origin);
    const childSpanRef = getRequiredSpanRef(traceGraph, child);
    const engine = createEmbeddedTraceEngine({ traceGraph });
    engine.dispatch({ type: 'selectSpan', spanRef: originSpanRef });
    controller = new TraceDependencyTraversalController({ engine });
    const onSelectSpanRef = vi.fn();
    const onZoomToSpanRef = vi.fn();
    const rendered = renderPanel(controller, onSelectSpanRef, onZoomToSpanRef);

    expect(rendered.textContent).not.toContain('1 upstream · 1 downstream');
    expect(rendered.textContent).toContain('Upstream1 span');
    expect(rendered.textContent).toContain('Downstream1 span');
    expect(rendered.textContent).toContain('repeated or cyclic reference skipped');
    const childButtons = Array.from(rendered.querySelectorAll<HTMLButtonElement>('button')).filter(
      (button) => button.textContent?.includes('child'),
    );
    flushSync(() => childButtons.at(-1)?.click());
    childButtons.at(-1)?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    expect(onSelectSpanRef).toHaveBeenCalledWith(childSpanRef);
    expect(onZoomToSpanRef).toHaveBeenCalledWith(childSpanRef);

    const depthSelect = rendered.querySelector<HTMLSelectElement>(
      '[aria-label="Maximum dependency traversal depth"]',
    );
    if (!depthSelect) {
      throw new Error('Missing traversal depth selector');
    }
    depthSelect.value = '1';
    flushSync(() => depthSelect.dispatchEvent(new Event('change', { bubbles: true })));
    expect(controller.getSnapshot().state.maxDepth).toBe(1);
  });

  it('starts collapsed unless the host opts into an open section', () => {
    const traceGraph = createRuntimeTraceGraph(createGraphWithBlocks([createBlock('origin')], []));
    const engine = createEmbeddedTraceEngine({ traceGraph });
    engine.dispatch({
      type: 'selectSpan',
      spanRef: getRequiredSpanRef(traceGraph, createBlock('origin')),
    });
    controller = new TraceDependencyTraversalController({ engine });
    const rendered = renderPanel(controller, vi.fn(), vi.fn(), false);

    expect(rendered.querySelector('[aria-expanded="false"]')).not.toBeNull();
    expect(rendered.querySelector('[aria-label="Maximum dependency traversal depth"]')).toBeNull();
  });
});

/** Mounts one traversal panel for interaction assertions. */
function renderPanel(
  traversalController: TraceDependencyTraversalController,
  onSelectSpanRef: Parameters<typeof TraceDependencyTraversalPanel>[0]['onSelectSpanRef'],
  onZoomToSpanRef: Parameters<typeof TraceDependencyTraversalPanel>[0]['onZoomToSpanRef'],
  defaultOpen = true,
): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(
      <TraceDependencyTraversalPanel
        controller={traversalController}
        defaultOpen={defaultOpen}
        onSelectSpanRef={onSelectSpanRef}
        onZoomToSpanRef={onZoomToSpanRef}
      />,
    );
  });
  return container;
}

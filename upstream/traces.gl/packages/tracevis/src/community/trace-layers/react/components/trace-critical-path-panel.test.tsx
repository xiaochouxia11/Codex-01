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
  TraceCriticalPathController,
  TraceDependencyTraversalController,
} from '../../trace';
import { TraceCriticalPathPanel } from './trace-critical-path-panel';

import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let criticalPathController: TraceCriticalPathController | null = null;
let traversalController: TraceDependencyTraversalController | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  criticalPathController?.dispose();
  criticalPathController = null;
  traversalController?.dispose();
  traversalController = null;
  container?.remove();
  container = null;
});

describe('TraceCriticalPathPanel', () => {
  it('renders prepared weights and delegates path and span actions', () => {
    const rootSpan = createBlock('root');
    const childSpan = createBlock('child');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [rootSpan, childSpan],
        [createSameProcessDependency('root-to-child', rootSpan.spanId, childSpan.spanId)],
      ),
    );
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(graph, rootSpan) });
    traversalController = new TraceDependencyTraversalController({ engine });
    criticalPathController = new TraceCriticalPathController({ traversalController });
    const onSelectSpanRef = vi.fn();
    const onZoomToSpanRef = vi.fn();
    const onHighlightPath = vi.fn();
    const rendered = renderPanel({
      controller: criticalPathController,
      defaultOpen: true,
      onSelectSpanRef,
      onZoomToSpanRef,
      onHighlightPath,
    });

    expect(rendered.textContent).toContain('Critical path candidate');
    expect(rendered.textContent).toContain('2 spans · 2.0 ms');
    expect(rendered.textContent).toContain('Duration + wait');
    expect(rendered.textContent).toContain('Selected');
    expect(rendered.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
    expect(rendered.querySelector('[aria-current="true"]')?.textContent).toContain('root');

    clickButton(rendered, 'Highlight path');
    expect(onHighlightPath).toHaveBeenCalledWith(
      criticalPathController.getSnapshot().analysis.path,
    );

    const childButton = Array.from(rendered.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.includes('child'),
    );
    flushSync(() => childButton?.click());
    childButton?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onSelectSpanRef).toHaveBeenCalledWith(getRequiredSpanRef(graph, childSpan));
    expect(onZoomToSpanRef).toHaveBeenCalledWith(getRequiredSpanRef(graph, childSpan));
  });

  it('clears an active highlighted candidate', () => {
    const rootSpan = createBlock('root');
    const graph = createRuntimeTraceGraph(createGraphWithBlocks([rootSpan], []));
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(graph, rootSpan) });
    traversalController = new TraceDependencyTraversalController({ engine });
    criticalPathController = new TraceCriticalPathController({ traversalController });
    const onClearHighlight = vi.fn();
    const rendered = renderPanel({
      controller: criticalPathController,
      defaultOpen: true,
      highlighted: true,
      onClearHighlight,
    });

    expect(rendered.textContent).toContain('only the selected span');
    expect(rendered.querySelector('[aria-pressed="true"]')).not.toBeNull();
    clickButton(rendered, 'Clear highlight');
    expect(onClearHighlight).toHaveBeenCalledTimes(1);
  });

  it('explains why cyclic candidates are not claimed', () => {
    const spans = ['a', 'b'].map(createBlock);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(spans, [
        createSameProcessDependency('a-to-b', spans[0]!.spanId, spans[1]!.spanId),
        createSameProcessDependency('b-to-a', spans[1]!.spanId, spans[0]!.spanId),
      ]),
    );
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    engine.dispatch({ type: 'selectSpan', spanRef: getRequiredSpanRef(graph, spans[0]!) });
    traversalController = new TraceDependencyTraversalController({ engine });
    criticalPathController = new TraceCriticalPathController({ traversalController });
    const rendered = renderPanel({
      controller: criticalPathController,
      defaultOpen: true,
    });

    expect(rendered.textContent).toContain('cycle detected');
    expect(rendered.textContent).toContain('No candidate is claimed');
    expect(rendered.textContent).not.toContain('Clear highlight');
  });

  it('starts collapsed and prompts for a selection', () => {
    const graph = createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], []));
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    traversalController = new TraceDependencyTraversalController({ engine });
    criticalPathController = new TraceCriticalPathController({ traversalController });
    const rendered = renderPanel({ controller: criticalPathController });

    expect(rendered.textContent).toContain('select a span');
    expect(rendered.querySelector('[aria-expanded="false"]')).not.toBeNull();
    expect(rendered.textContent).not.toContain('Select a visible span to compute');
  });
});

/** Mounts one critical-path panel for interaction assertions. */
function renderPanel(props: Parameters<typeof TraceCriticalPathPanel>[0]): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => root?.render(<TraceCriticalPathPanel {...props} />));
  return container;
}

/** Clicks one button by exact visible label. */
function clickButton(rendered: HTMLDivElement, label: string): void {
  const button = Array.from(rendered.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!button) {
    throw new Error(`Missing button: ${label}`);
  }
  flushSync(() => button.click());
}

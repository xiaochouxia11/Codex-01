import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createBlockForProcess,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../../trace/trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../../trace/trace-graph/trace-graph-test-utils';
import { TraceSpanTreeController } from '../../trace';
import { TraceSpanTreePanel } from './trace-span-tree-panel';

import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceSpanTreePanel', () => {
  it('expands prepared rows, selects spans, focuses, and returns', () => {
    const rootSpan = createBlockForProcess({
      spanId: 'root',
      processId: 'rank-1',
      threadId: 'thread-1',
      name: 'Root task',
      startTimeMs: 0,
      endTimeMs: 20,
    });
    const childSpan = createBlockForProcess({
      spanId: 'child',
      processId: 'rank-1',
      threadId: 'thread-1',
      name: 'Child task',
      startTimeMs: 5,
      endTimeMs: 10,
    });
    const traceGraph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [rootSpan, childSpan],
        [createSameProcessDependency('parent', rootSpan.spanId, childSpan.spanId, ['PARENT'])],
      ),
    );
    const rootSpanRef = getRequiredSpanRef(traceGraph, rootSpan);
    const childSpanRef = getRequiredSpanRef(traceGraph, childSpan);
    const controller = new TraceSpanTreeController({ traceGraph, rootSpanRef });
    const onSelectSpanRef = vi.fn();
    const onZoomToSpanRef = vi.fn();
    const rendered = renderPanel(controller, rootSpanRef, onSelectSpanRef, onZoomToSpanRef);

    flushSync(() =>
      rendered.querySelector<HTMLButtonElement>('[aria-label="Expand Root task"]')?.click(),
    );
    const childButton = Array.from(rendered.querySelectorAll('button')).find(
      (button) => button.textContent === 'Child task',
    );
    flushSync(() => childButton?.click());
    childButton?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    expect(onSelectSpanRef).toHaveBeenCalledWith(childSpanRef);
    expect(onZoomToSpanRef).toHaveBeenCalledWith(childSpanRef);

    flushSync(() =>
      rendered
        .querySelector<HTMLButtonElement>('[aria-label="Focus Span Tree on Child task"]')
        ?.click(),
    );
    expect(rendered.textContent).toContain('Back');
    flushSync(() =>
      rendered
        .querySelector<HTMLButtonElement>('[aria-label="Return to previous Span Tree root"]')
        ?.click(),
    );
    expect(rendered.textContent).toContain('Root task');
  });
});

/** Renders one panel into an isolated test container. */
function renderPanel(
  controller: TraceSpanTreeController,
  selectedSpanRef: Parameters<typeof TraceSpanTreePanel>[0]['selectedSpanRef'],
  onSelectSpanRef: Parameters<typeof TraceSpanTreePanel>[0]['onSelectSpanRef'],
  onZoomToSpanRef: Parameters<typeof TraceSpanTreePanel>[0]['onZoomToSpanRef'],
): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(
      <TraceSpanTreePanel
        controller={controller}
        selectedSpanRef={selectedSpanRef}
        onSelectSpanRef={onSelectSpanRef}
        onZoomToSpanRef={onZoomToSpanRef}
      />,
    );
  });
  return container;
}

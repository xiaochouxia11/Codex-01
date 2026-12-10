import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceComparisonInspectorPanel } from './trace-comparison-inspector-panel';

import type { Root } from 'react-dom/client';
import type { SpanRef, TraceComparisonVisualPair } from '../../trace';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceComparisonInspectorPanel', () => {
  it('renders prepared scalar evidence and delegates role-qualified actions', () => {
    const onSelectSpan = vi.fn();
    const onZoomToSpan = vi.fn();
    const rendered = renderPanel({
      comparison: createComparisonPair(),
      primaryLabel: 'Baseline',
      comparisonLabel: 'Candidate',
      onSelectSpan,
      onZoomToSpan,
    });

    expect(rendered.textContent).toContain('Render frame');
    expect(rendered.textContent).toContain('Regression');
    expect(rendered.textContent).toContain('Baseline');
    expect(rendered.textContent).toContain('Candidate');
    expect(rendered.textContent).toContain('+5 ms');
    expect(rendered.textContent).toContain('1.5×');
    expect(rendered.textContent).toContain('+2');

    clickButton(rendered, 'Select', 1);
    clickButton(rendered, 'Zoom', 0);
    expect(onSelectSpan).toHaveBeenCalledWith('comparison', 22 as SpanRef);
    expect(onZoomToSpan).toHaveBeenCalledWith('primary', 11 as SpanRef);
  });

  it('renders missing-role evidence without exposing graph access', () => {
    const pair = createComparisonPair();
    const rendered = renderPanel({
      comparison: {
        ...pair,
        primary: null,
        change: 'added',
        direction: 'neutral',
        delta: { durationMs: null, outgoingDependencyCount: null },
        ratio: { duration: null, outgoingDependencyCount: null },
      },
    });

    expect(rendered.textContent).toContain('Added');
    expect(rendered.textContent).toContain('Not present');
    expect(rendered.textContent).toContain('n/a');
  });
});

/** Mounts one comparison inspector panel for DOM assertions. */
function renderPanel(props: Parameters<typeof TraceComparisonInspectorPanel>[0]): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => root?.render(<TraceComparisonInspectorPanel {...props} />));
  return container;
}

/** Clicks the indexed button with the supplied visible label. */
function clickButton(rendered: HTMLDivElement, label: string, index: number): void {
  const button = Array.from(rendered.querySelectorAll<HTMLButtonElement>('button')).filter(
    (candidate) => candidate.textContent?.trim() === label,
  )[index];
  if (!button) {
    throw new Error(`Missing button: ${label} at index ${index}`);
  }
  flushSync(() => button.click());
}

/** Creates one fully prepared comparison pair without a graph dependency. */
function createComparisonPair(): TraceComparisonVisualPair {
  return {
    id: 'frame:0',
    label: 'Render frame',
    primary: {
      role: 'primary',
      spanRef: 11 as SpanRef,
      name: 'Render frame',
      startTimeMs: 1,
      durationMs: 10,
      outgoingDependencyCount: 1,
    },
    comparison: {
      role: 'comparison',
      spanRef: 22 as SpanRef,
      name: 'Render frame',
      startTimeMs: 101,
      durationMs: 15,
      outgoingDependencyCount: 3,
    },
    change: 'changed',
    direction: 'regression',
    delta: { durationMs: 5, outgoingDependencyCount: 2 },
    ratio: { duration: 1.5, outgoingDependencyCount: 3 },
    style: {
      fillColor: [239, 68, 68, 52],
      lineColor: [239, 68, 68, 255],
    },
  };
}

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY } from './span-inspector-popup-utils';
import { useSpanInspectorPresentation } from './use-span-inspector-presentation';

import type { SpanInspectorPresentation } from './span-inspector-popup-utils';
import type { Root } from 'react-dom/client';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  window.localStorage.removeItem(SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY);
});

describe('useSpanInspectorPresentation', () => {
  it('updates an unpersisted fallback when the active view changes', () => {
    renderPresentation('overlay');
    expect(container?.textContent).toBe('overlay');

    renderPresentation('sidebar');
    expect(container?.textContent).toBe('sidebar');
  });

  it('keeps a persisted preference when the active view changes', () => {
    window.localStorage.setItem(SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY, 'sidebar');

    renderPresentation('overlay');
    expect(container?.textContent).toBe('sidebar');

    renderPresentation('sidebar');
    expect(container?.textContent).toBe('sidebar');
  });
});

/** Render or update the hook harness with one view-specific fallback. */
function renderPresentation(defaultPresentation: SpanInspectorPresentation): void {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => root?.render(<PresentationHarness defaultPresentation={defaultPresentation} />));
}

/** Props for the presentation hook test harness. */
type PresentationHarnessProps = {
  /** View-specific fallback used when the user has not saved a preference. */
  defaultPresentation: SpanInspectorPresentation;
};

/** Expose the shared hook's current presentation as testable text. */
function PresentationHarness(props: PresentationHarnessProps) {
  const [presentation] = useSpanInspectorPresentation(props.defaultPresentation);
  return <div>{presentation}</div>;
}

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceSpanInspectorNavigation } from './trace-span-inspector-navigation';

import type { TraceSpanInspectorNavigationScope } from './trace-span-inspector-navigation';
import type { SpanRef } from '../../trace';
import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceSpanInspectorNavigation', () => {
  it('renders the first scope and navigates only to enabled targets', () => {
    const onNavigateToSpanRef = vi.fn();
    const rendered = renderNavigation({
      scopes: [
        createScope({
          id: 'communication',
          label: 'Communication',
          positionLabel: '3 / 12',
          previousSpanRef: null,
          nextSpanRef: 12 as SpanRef,
        }),
      ],
      onNavigateToSpanRef,
    });

    const previousButton = rendered.querySelector<HTMLButtonElement>(
      '[aria-label="Previous block in Communication"]',
    );
    const nextButton = rendered.querySelector<HTMLButtonElement>(
      '[aria-label="Next block in Communication"]',
    );

    expect(rendered.textContent).toContain('Navigate');
    expect(rendered.textContent).toContain('3 / 12');
    expect(previousButton?.disabled).toBe(true);
    expect(nextButton?.disabled).toBe(false);

    flushSync(() => nextButton?.click());
    expect(onNavigateToSpanRef).toHaveBeenCalledWith(12 as SpanRef);
  });

  it('preserves a selected scope and falls back when it disappears', async () => {
    const communication = createScope({ id: 'communication', label: 'Communication' });
    const stream = createScope({ id: 'stream', label: 'Stream' });
    const rendered = renderNavigation({ scopes: [communication, stream] });
    const selector = rendered.querySelector<HTMLSelectElement>('[aria-label="Navigation scope"]');

    flushSync(() => {
      if (selector) {
        selector.value = 'stream';
        selector.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    expect(selector?.value).toBe('stream');

    flushSync(() => {
      root?.render(
        <TraceSpanInspectorNavigation scopes={[communication]} onNavigateToSpanRef={vi.fn()} />,
      );
    });
    await Promise.resolve();

    expect(
      rendered.querySelector<HTMLSelectElement>('[aria-label="Navigation scope"]')?.value,
    ).toBe('communication');
  });

  it('restores a host-owned scope after the inspector remounts for another span', () => {
    const communication = createScope({ id: 'communication', label: 'Communication' });
    const sameName = createScope({ id: 'same-name', label: 'Same name' });
    let selectedScopeId: TraceSpanInspectorNavigationScope['id'] | null = null;
    const onSelectedScopeIdChange = (
      nextScopeId: TraceSpanInspectorNavigationScope['id'] | null,
    ) => {
      selectedScopeId = nextScopeId;
    };
    const rendered = renderNavigation({
      scopes: [communication, sameName],
      selectedScopeId,
      onSelectedScopeIdChange,
      navigationKey: 'span-a',
    });
    const selector = rendered.querySelector<HTMLSelectElement>('[aria-label="Navigation scope"]');

    flushSync(() => {
      if (selector) {
        selector.value = 'same-name';
        selector.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    expect(selectedScopeId).toBe('same-name');

    flushSync(() => {
      root?.render(
        <TraceSpanInspectorNavigation
          key="span-b"
          scopes={[communication, sameName]}
          selectedScopeId={selectedScopeId}
          onSelectedScopeIdChange={onSelectedScopeIdChange}
          onNavigateToSpanRef={vi.fn()}
        />,
      );
    });

    expect(
      rendered.querySelector<HTMLSelectElement>('[aria-label="Navigation scope"]')?.value,
    ).toBe('same-name');
  });
});

/** Renders the navigation dock into one isolated test container. */
function renderNavigation(params: {
  /** Available navigation scopes. */
  readonly scopes: readonly TraceSpanInspectorNavigationScope[];
  /** Optional navigation callback. */
  readonly onNavigateToSpanRef?: (spanRef: SpanRef) => void;
  /** Optional host-owned selected scope. */
  readonly selectedScopeId?: TraceSpanInspectorNavigationScope['id'] | null;
  /** Optional callback retaining host-owned scope changes. */
  readonly onSelectedScopeIdChange?: (
    scopeId: TraceSpanInspectorNavigationScope['id'] | null,
  ) => void;
  /** Optional key simulating the selected-span inspector lifecycle. */
  readonly navigationKey?: string;
}): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(
      <TraceSpanInspectorNavigation
        key={params.navigationKey}
        scopes={params.scopes}
        selectedScopeId={params.selectedScopeId}
        onSelectedScopeIdChange={params.onSelectedScopeIdChange}
        onNavigateToSpanRef={params.onNavigateToSpanRef ?? vi.fn()}
      />,
    );
  });
  return container;
}

/** Creates one small navigation scope for component tests. */
function createScope(
  overrides: Partial<TraceSpanInspectorNavigationScope>,
): TraceSpanInspectorNavigationScope {
  return {
    id: 'stream',
    label: 'Stream',
    description: 'Spans in compute.high',
    positionLabel: '2 / 8',
    previousSpanRef: 1 as SpanRef,
    nextSpanRef: 3 as SpanRef,
    ...overrides,
  };
}

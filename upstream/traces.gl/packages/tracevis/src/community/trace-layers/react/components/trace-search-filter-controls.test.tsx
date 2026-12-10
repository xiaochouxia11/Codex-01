import { useCallback, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { createTraceSearchFilterState } from '../../trace';
import { OMNI_BOX_QUERY_ACTION_EVENT } from '../../../widgets';
import {
  TRACE_SEARCH_FILTER_OMNIBOX_QUERY_ACTION,
  TraceSearchFilterControls,
  useTraceSearchFilterOmniBoxAction,
} from './trace-search-filter-controls';

import type { TraceSearchFilterState } from '../../trace';
import type { ReactNode } from 'react';
import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceSearchFilterControls', () => {
  it('adds scoped modes and supports disable, show-only, mode, and removal actions', () => {
    const rendered = renderElement(<ControlledSearchFilters />);

    changeInput(rendered, 'Search filter query', 'worker');
    changeSelect(rendered, 'Search filter scope', 'all-fields');
    changeSelect(rendered, 'Search filter mode', 'exclude');
    clickButton(rendered, 'Add');

    expect(rendered.textContent).toContain('worker');
    expect(rendered.textContent).toContain('All fields');
    expect(getSelect(rendered, 'Mode for filter worker').value).toBe('exclude');

    clickCheckbox(rendered, 'Enable filter worker');
    expect(getCheckbox(rendered, 'Enable filter worker').checked).toBe(false);

    clickButton(rendered, 'Show only worker');
    expect(getButton(rendered, 'Show all filters').getAttribute('aria-pressed')).toBe('true');

    changeSelect(rendered, 'Mode for filter worker', 'include');
    expect(getSelect(rendered, 'Mode for filter worker').value).toBe('include');

    clickButton(rendered, 'Remove filter worker');
    expect(rendered.textContent).toContain('Add a filter here');
  });

  it('promotes a matching OmniBox action into a name-scoped inclusion filter', () => {
    const rendered = renderElement(<OmniBoxActionHarness />);
    const anchor = rendered.querySelector<HTMLElement>('[data-testid="anchor"]');
    if (!anchor) {
      throw new Error('Missing OmniBox action anchor');
    }

    flushSync(() => {
      anchor.dispatchEvent(
        new CustomEvent(OMNI_BOX_QUERY_ACTION_EVENT, {
          bubbles: true,
          detail: { action: TRACE_SEARCH_FILTER_OMNIBOX_QUERY_ACTION, query: ' GPU.Work ' },
        }),
      );
    });

    expect(rendered.textContent).toContain('GPU.Work');
    expect(rendered.textContent).toContain('Name');
    expect(getSelect(rendered, 'Mode for filter GPU.Work').value).toBe('include');
  });
});

function ControlledSearchFilters() {
  const [state, setState] = useState<TraceSearchFilterState>(createTraceSearchFilterState);
  return <TraceSearchFilterControls state={state} onChange={setState} />;
}

function OmniBoxActionHarness() {
  const [state, setState] = useState<TraceSearchFilterState>(createTraceSearchFilterState);
  const [anchorElement, setAnchorElement] = useState<HTMLDivElement | null>(null);
  const anchorRef = useCallback((element: HTMLDivElement | null) => setAnchorElement(element), []);
  useTraceSearchFilterOmniBoxAction({
    anchorElement,
    state,
    onChange: setState,
  });
  return (
    <div>
      <div ref={anchorRef} data-testid="anchor" />
      <TraceSearchFilterControls state={state} onChange={setState} />
    </div>
  );
}

function renderElement(element: ReactNode): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => root?.render(element));
  return container;
}

function getButton(rendered: HTMLDivElement, label: string): HTMLButtonElement {
  const button = Array.from(rendered.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent === label,
  );
  if (!button) {
    throw new Error(`Missing button: ${label}`);
  }
  return button;
}

function clickButton(rendered: HTMLDivElement, label: string): void {
  flushSync(() => getButton(rendered, label).click());
}

function getSelect(rendered: HTMLDivElement, label: string): HTMLSelectElement {
  const select = rendered.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  if (!select) {
    throw new Error(`Missing select: ${label}`);
  }
  return select;
}

function changeSelect(rendered: HTMLDivElement, label: string, value: string): void {
  const select = getSelect(rendered, label);
  select.value = value;
  flushSync(() => select.dispatchEvent(new Event('change', { bubbles: true })));
}

function changeInput(rendered: HTMLDivElement, label: string, value: string): void {
  const input = rendered.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) {
    throw new Error(`Missing input: ${label}`);
  }
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  valueSetter?.call(input, value);
  flushSync(() => input.dispatchEvent(new Event('input', { bubbles: true })));
}

function getCheckbox(rendered: HTMLDivElement, label: string): HTMLInputElement {
  const checkbox = rendered.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!checkbox) {
    throw new Error(`Missing checkbox: ${label}`);
  }
  return checkbox;
}

function clickCheckbox(rendered: HTMLDivElement, label: string): void {
  flushSync(() => getCheckbox(rendered, label).click());
}

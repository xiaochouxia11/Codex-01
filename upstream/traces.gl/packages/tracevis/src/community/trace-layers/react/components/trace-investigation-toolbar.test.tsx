import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTraceSearchFilterState, DEFAULT_VIS_SETTINGS } from '../../trace';
import { TraceInvestigationToolbar } from './trace-investigation-toolbar';

import type { TraceInvestigationToolbarCommand } from './trace-investigation-toolbar';
import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceInvestigationToolbar', () => {
  it('dispatches typed viewer commands without depending on a host command registry', () => {
    const onCommand = vi.fn<(command: TraceInvestigationToolbarCommand) => void>();
    const rendered = renderToolbar(onCommand);

    clickButton(rendered, 'Measure time');
    clickButton(rendered, 'Span Tree');
    clickButton(rendered, 'Reset view');
    clickButton(rendered, 'Visualization settings');

    expect(onCommand.mock.calls.map(([command]) => command)).toEqual([
      { type: 'time-measure.toggle' },
      { type: 'span-tree.set-open', open: true },
      { type: 'view.reset' },
      { type: 'settings.open' },
    ]);
  });

  it('publishes filter, dependency, layout, and color changes through one command contract', () => {
    const onCommand = vi.fn<(command: TraceInvestigationToolbarCommand) => void>();
    const rendered = renderToolbar(onCommand);

    clickButton(rendered, 'Filters');
    changeInput(rendered, 'Minimum span duration', '23.6');
    changeSelect(rendered, 'Stream filter', 'selected');
    clickCheckbox(rendered, 'GPU');

    clickButton(rendered, 'Filters');
    expect(getButton(rendered, 'Color').textContent).toContain('Processes');
    clickButton(rendered, 'Dependency arrows');
    clickButton(rendered, 'Dependency arrows');
    clickButton(rendered, 'Trace layout');
    changeSelect(rendered, 'Span spacing', 'flamegraph');

    expect(onCommand.mock.calls.map(([command]) => command)).toEqual([
      { type: 'settings.update', settings: { minBlockTimeMs: 24 } },
      { type: 'settings.update', settings: { threadDisplayMode: 'selected' } },
      { type: 'settings.update', settings: { selectedThreadNames: ['gpu'] } },
      { type: 'settings.update', settings: { layoutDensity: 'flamegraph' } },
    ]);
  });

  it('keeps trace actions disabled before a trace is mounted', () => {
    const rendered = renderToolbar(vi.fn(), false);

    expect(getButton(rendered, 'Measure time').disabled).toBe(true);
    expect(getButton(rendered, 'Span Tree').disabled).toBe(true);
    expect(getButton(rendered, 'Reset view').disabled).toBe(true);
    expect(getButton(rendered, 'Visualization settings').disabled).toBe(false);
  });

  it('closes trace-specific panels when the mounted trace disappears', () => {
    const rendered = renderToolbar(vi.fn());

    clickButton(rendered, 'Dependency arrows');
    expect(rendered.querySelector('#tracevis-dependency-panel')).not.toBeNull();

    rerenderToolbar(vi.fn(), false);

    expect(rendered.querySelector('#tracevis-dependency-panel')).toBeNull();
    expect(getButton(rendered, 'Dependency arrows').getAttribute('aria-expanded')).toBe('false');
  });

  it('publishes reusable search-filter state through the typed command contract', () => {
    const onCommand = vi.fn<(command: TraceInvestigationToolbarCommand) => void>();
    const rendered = renderToolbar(onCommand);

    clickButton(rendered, 'Filters');
    changeInput(rendered, 'Search filter query', 'worker');
    clickButton(rendered, 'Add');

    expect(onCommand).toHaveBeenCalledWith({
      type: 'search-filters.change',
      state: {
        filters: [
          {
            id: 'name\u0000worker',
            query: 'worker',
            searchScope: 'name',
            mode: 'include',
            enabled: true,
          },
        ],
        isolatedFilterId: null,
      },
    });
  });
});

function renderToolbar(
  onCommand: (command: TraceInvestigationToolbarCommand) => void,
  traceAvailable = true,
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  rerenderToolbar(onCommand, traceAvailable);
  return container;
}

/** Renders new toolbar props into the current test root without resetting local state. */
function rerenderToolbar(
  onCommand: (command: TraceInvestigationToolbarCommand) => void,
  traceAvailable = true,
) {
  flushSync(() => {
    root?.render(
      <TraceInvestigationToolbar
        colorSchemes={[
          { id: 'processes', name: 'Processes' },
          { id: 'categories', name: 'Categories' },
        ]}
        searchFilterState={createTraceSearchFilterState()}
        themeMode="dark"
        threadNameOptions={[{ value: 'gpu', label: 'GPU' }]}
        traceAvailable={traceAvailable}
        visSettings={{
          ...DEFAULT_VIS_SETTINGS,
          traceColorSchemeId: 'processes',
          selectedThreadNames: [],
        }}
        onCommand={onCommand}
      />,
    );
  });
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

function clickButton(rendered: HTMLDivElement, label: string) {
  flushSync(() => getButton(rendered, label).click());
}

function changeSelect(rendered: HTMLDivElement, label: string, value: string) {
  const select = rendered.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  if (!select) {
    throw new Error(`Missing select: ${label}`);
  }
  select.value = value;
  flushSync(() => select.dispatchEvent(new Event('change', { bubbles: true })));
}

function changeInput(rendered: HTMLDivElement, label: string, value: string) {
  const input = rendered.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) {
    throw new Error(`Missing input: ${label}`);
  }
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  valueSetter?.call(input, value);
  flushSync(() => input.dispatchEvent(new Event('input', { bubbles: true })));
}

function clickCheckbox(rendered: HTMLDivElement, label: string) {
  const checkbox = Array.from(
    rendered.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ).find((input) => input.parentElement?.textContent?.includes(label));
  if (!checkbox) {
    throw new Error(`Missing checkbox: ${label}`);
  }
  flushSync(() => checkbox.click());
}

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceLayoutControls } from './trace-layout-controls';

import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceLayoutControls', () => {
  it('publishes row, overview, lane, and startup changes', () => {
    const onSettingsChange = vi.fn();
    const rendered = renderControls(onSettingsChange);

    changeSelect(rendered, 'Span spacing', 'flamegraph');
    changeSelect(rendered, 'Span compaction', 'combine-threads');
    changeSelect(rendered, 'Process overviews', 'icicle');
    changeInput(rendered, 'Lane limit', '12');
    clickCheckbox(rendered, 'Show empty processes');
    changeSelect(rendered, 'Starting processes', 'all-collapsed');

    expect(onSettingsChange.mock.calls.map(([settings]) => settings)).toEqual([
      { layoutDensity: 'flamegraph' },
      { trackAggregationMode: 'combine-threads' },
      { processOverviewAggregation: 'icicle' },
      { maxVisibleLanesPerThread: 12, maxVisibleLanesUnlimited: false },
      { showEmptyProcesses: true },
      { startingProcessesMode: 'all-collapsed' },
    ]);
  });

  it('represents unlimited lanes as zero and preserves current values', () => {
    const rendered = renderControls(vi.fn());

    expect(getInput(rendered, 'Lane limit').value).toBe('0');
    expect(getSelect(rendered, 'Span spacing').value).toBe('compact');
    expect(getSelect(rendered, 'Span compaction').value).toBe('separate-threads');
    expect(getSelect(rendered, 'Process overviews').value).toBe('density');
    expect(getSelect(rendered, 'Starting processes').value).toBe('all-expanded');
  });
});

/** Renders layout controls with one representative settings snapshot. */
function renderControls(
  onSettingsChange: Parameters<typeof TraceLayoutControls>[0]['onSettingsChange'],
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(
      <TraceLayoutControls
        settings={{
          layoutDensity: 'compact',
          trackAggregationMode: 'separate-threads',
          processOverviewAggregation: 'density',
          maxVisibleLanesPerThread: 8,
          maxVisibleLanesUnlimited: true,
          showEmptyProcesses: false,
          startingProcessesMode: 'all-expanded',
        }}
        onSettingsChange={onSettingsChange}
      />,
    );
  });
  return container;
}

/** Returns a required select by accessible label. */
function getSelect(rendered: HTMLDivElement, label: string): HTMLSelectElement {
  const select = rendered.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  if (!select) {
    throw new Error(`Missing select: ${label}`);
  }
  return select;
}

/** Returns a required input by accessible label. */
function getInput(rendered: HTMLDivElement, label: string): HTMLInputElement {
  const input = rendered.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) {
    throw new Error(`Missing input: ${label}`);
  }
  return input;
}

/** Changes one select and publishes its native change event. */
function changeSelect(rendered: HTMLDivElement, label: string, value: string) {
  const select = getSelect(rendered, label);
  select.value = value;
  flushSync(() => select.dispatchEvent(new Event('change', { bubbles: true })));
}

/** Changes one labeled input and publishes its native change event. */
function changeInput(rendered: HTMLDivElement, label: string, value: string) {
  const input = getInput(rendered, label);
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  valueSetter?.call(input, value);
  flushSync(() => input.dispatchEvent(new Event('input', { bubbles: true })));
}

/** Clicks a checkbox by its visible label. */
function clickCheckbox(rendered: HTMLDivElement, label: string) {
  const checkbox = Array.from(
    rendered.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ).find((input) => input.parentElement?.textContent?.includes(label));
  if (!checkbox) {
    throw new Error(`Missing checkbox: ${label}`);
  }
  flushSync(() => checkbox.click());
}

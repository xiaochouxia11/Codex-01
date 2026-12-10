import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceDependencyControls } from './trace-dependency-controls';

import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceDependencyControls', () => {
  it('publishes bounded density, alignment, and opacity changes', () => {
    const onSettingsChange = vi.fn();
    const rendered = renderControls(onSettingsChange);

    changeInput(rendered, 'Dependency opacity', '0.4');
    clickButton(rendered, 'Advanced');
    changeInput(rendered, 'Dependency keywords', ' parent, submit, parent ');
    changeInput(rendered, 'Minimum wait (ms)', '2.5');
    changeInput(rendered, 'Max arrows / layer', '1200');
    clickButton(rendered, 'Apply density filters');
    clickCheckbox(rendered, 'Vertical RPC arrows');

    expect(onSettingsChange.mock.calls.map(([settings]) => settings)).toEqual([
      { dependencyOpacity: 0.4 },
      {
        dependencyKeywords: ['PARENT', 'SUBMIT'],
        minDependencyWaitTimeMs: 2.5,
        maxDependencyEdgesPerLayer: 1200,
      },
      { renderRpcDependenciesVertically: true },
    ]);
  });

  it('renders current values and keeps advanced density controls collapsed', () => {
    const rendered = renderControls(vi.fn());

    expect(getCombobox(rendered, 'Same process').textContent).toContain('Warnings');
    expect(getCombobox(rendered, 'Cross process').textContent).toContain('None');
    expect(getCombobox(rendered, 'Arrow layout').textContent).toContain('Straight');
    expect(rendered.textContent).toContain('0.25');
    expect(rendered.querySelector('[aria-label="Keyword filter"]')).toBeNull();
    clickButton(rendered, 'Advanced');
    expect(getCombobox(rendered, 'Keyword filter').textContent).toContain('Off');
    expect(getCombobox(rendered, 'Duplicate endpoints').textContent).toContain('Keep separate');
  });

  it('shows prepared degradation evidence without deriving it in React', () => {
    const rendered = renderControls(vi.fn(), {
      inputDependencyCount: 50_000,
      matchedDependencyCount: 30_000,
      sampledDependencyCount: 20_000,
      aggregatedDependencyCount: 2_000,
      renderedDependencyCount: 18_000,
      omittedDependencyCount: 10_000,
    });

    clickButton(rendered, 'Advanced');
    expect(rendered.textContent).toContain('18,000 of 30,000 matching arrows rendered');
    expect(rendered.textContent).toContain('2,000 combined');
    expect(rendered.textContent).toContain('10,000 sampled out');
  });

  it('clamps the user-facing density limit to the engine hard bound', () => {
    const onSettingsChange = vi.fn();
    const rendered = renderControls(onSettingsChange);

    clickButton(rendered, 'Advanced');
    changeInput(rendered, 'Max arrows / layer', '999999');
    clickButton(rendered, 'Apply density filters');

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxDependencyEdgesPerLayer: 100_000 }),
    );
  });
});

/** Renders dependency controls with one representative settings snapshot. */
function renderControls(
  onSettingsChange: Parameters<typeof TraceDependencyControls>[0]['onSettingsChange'],
  renderStats?: Parameters<typeof TraceDependencyControls>[0]['renderStats'],
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(
      <TraceDependencyControls
        settings={{
          sameProcessDependencyMode: 'warnings',
          crossProcessDependencyMode: 'none',
          lineRoutingMode: 'straight',
          renderRpcDependenciesVertically: false,
          dependencyOpacity: 0.25,
          dependencyDisplayMode: 'all',
          dependencyKeywords: [],
          minDependencyWaitTimeMs: 0,
          dependencyAggregationMode: 'none',
          maxDependencyEdgesPerLayer: 20_000,
        }}
        onSettingsChange={onSettingsChange}
        renderStats={renderStats}
      />,
    );
  });
  return container;
}

/** Clicks a button by its visible label. */
function clickButton(rendered: HTMLDivElement, label: string) {
  const button = Array.from(rendered.querySelectorAll('button')).find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!button) {
    throw new Error(`Missing button: ${label}`);
  }
  flushSync(() => button.click());
}

/** Returns a required Radix select trigger by accessible label. */
function getCombobox(rendered: HTMLDivElement, label: string): HTMLButtonElement {
  const combobox = rendered.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!combobox) {
    throw new Error(`Missing combobox: ${label}`);
  }
  return combobox;
}

/** Changes one labeled range input and publishes its native change event. */
function changeInput(rendered: HTMLDivElement, label: string, value: string) {
  const input = rendered.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) {
    throw new Error(`Missing input: ${label}`);
  }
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

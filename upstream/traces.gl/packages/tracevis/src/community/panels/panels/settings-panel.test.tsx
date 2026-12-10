/** @jsxImportSource preact */

import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AccordeonPanel, TabbedPanel } from './panel-containers';
import { SettingsPanel } from './settings-panel';

import type { SettingsSchema, SettingsState } from '../lib/settings/settings';

const TEST_SCHEMA: SettingsSchema = {
  title: 'Test settings',
  sections: [
    {
      id: 'visibility',
      name: 'Visibility',
      settings: [
        {
          name: 'flags.enabled',
          label: 'Enabled',
          type: 'boolean',
        },
        {
          name: 'render.opacity',
          label: 'Opacity',
          type: 'number',
          min: 0,
          max: 1,
          step: 0.1,
        },
      ],
    },
    {
      id: 'mode',
      name: 'Mode',
      settings: [
        {
          name: 'mode',
          label: 'Mode',
          type: 'select',
          options: [
            'all',
            {
              label: 'critical-path',
              value: 'critical-path',
              description: 'Only show spans on the critical path.',
            },
            'selected-only',
          ],
        },
        {
          name: 'streams',
          label: 'Streams',
          type: 'multi-select',
          options: [
            'worker-1',
            {
              label: 'worker-2',
              value: 'worker-2',
              description: 'Only include the second worker stream.',
            },
          ],
        },
      ],
    },
  ],
};

const INITIAL_SETTINGS: SettingsState = {
  flags: { enabled: true },
  render: { opacity: 0.4 },
  mode: 'all',
  streams: [],
};

/**
 * Renders one settings panel into the document body for interaction tests.
 */
function renderSettingsPanel(options?: {
  /** Optional initial settings snapshot override. */
  settings?: SettingsState;
  /** Optional change handler spy. */
  onSettingsChange?: (settings: SettingsState) => void;
}) {
  const root = document.createElement('div');
  document.body.append(root);
  const panel = new SettingsPanel({
    label: 'Visualization settings',
    schema: TEST_SCHEMA,
    settings: options?.settings ?? INITIAL_SETTINGS,
    onSettingsChange: options?.onSettingsChange,
  });

  render(panel.content, root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('SettingsPanel', () => {
  it('creates section panels with stable ids and preserves section order', () => {
    const panels = SettingsPanel.createSectionPanels({
      schema: TEST_SCHEMA,
      settings: INITIAL_SETTINGS,
    });

    expect(Object.keys(panels)).toEqual(['visibility', 'mode']);
    expect(panels.visibility?.title).toBe('Visibility');
    expect(panels.mode?.title).toBe('Mode');
  });

  it('emits updated boolean, numeric, and select setting values', async () => {
    const onSettingsChange = vi.fn<(settings: SettingsState) => void>();
    const root = renderSettingsPanel({ onSettingsChange });
    const toggles = root.querySelectorAll('button[aria-expanded]');

    (toggles[0] as HTMLButtonElement).click();
    await Promise.resolve();
    const checkbox = root.querySelector('input[type="checkbox"]') as HTMLInputElement;
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
    expect(onSettingsChange).toHaveBeenCalledWith(
      expect.objectContaining({ flags: expect.objectContaining({ enabled: false }) }),
    );

    const numberInput = root.querySelector('input[type="number"]') as HTMLInputElement;
    numberInput.value = '2';
    numberInput.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ render: expect.objectContaining({ opacity: 1 }) }),
    );

    (toggles[1] as HTMLButtonElement).click();
    await Promise.resolve();
    const selectButton = root.querySelector('button[aria-label="Mode"]') as HTMLButtonElement;
    selectButton.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain('Only show spans on the critical path.');
    const option = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((candidate) => candidate.textContent?.includes('critical-path'));
    option?.click();
    await Promise.resolve();
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'critical-path' }),
    );

    const streamsButton = root.querySelector('button[aria-label="Streams"]') as HTMLButtonElement;
    streamsButton.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain('Only include the second worker stream.');
    const streamOption = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((candidate) => candidate.textContent?.includes('worker-2'));
    streamOption?.click();
    await Promise.resolve();
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ streams: ['worker-2'] }),
    );
  });

  it('composes section panels into tabbed and accordion wrappers', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const panels = SettingsPanel.createSectionPanels({
      schema: TEST_SCHEMA,
      settings: INITIAL_SETTINGS,
    });

    const tabbedPanel = new TabbedPanel({ panels });
    render(tabbedPanel.content, root);
    expect(root.textContent).toContain('Visibility');
    expect(root.textContent).toContain('Mode');

    const accordeonPanel = new AccordeonPanel({ panels });
    render(accordeonPanel.content, root);
    expect(root.textContent).toContain('Visibility');
    expect(root.textContent).toContain('Mode');
  });
});

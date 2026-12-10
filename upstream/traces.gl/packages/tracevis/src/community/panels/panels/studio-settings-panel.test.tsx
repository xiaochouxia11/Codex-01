/** @jsxImportSource preact */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createStudioSettingsWidget } from '../../widgets';
import { getStudioSettingsTriggerIcon } from './studio-settings-icons';
import { StudioSettingsPanel } from './studio-settings-panel';

import type { SettingsSchema, SettingsState } from '../lib/settings/settings';

const TEST_SCHEMA: SettingsSchema = {
  title: 'Visualization Settings',
  sections: [
    {
      id: 'colors',
      name: 'Colors',
      settings: [
        {
          name: 'traceColorSchemeId',
          label: 'Span Colors',
          description: 'Color spans by semantic category',
          type: 'select',
          defaultValue: 'processes',
          options: [
            { label: 'Processes', value: 'processes' },
            {
              label: 'Block Type',
              value: 'block-type',
              description: 'Color spans by trace block type.',
            },
          ],
        },
        {
          name: 'highlightFadeFactor',
          label: 'Highlight',
          description: 'Background emphasis opacity',
          advanced: true,
          type: 'number',
          min: 0,
          max: 1,
          step: 0.01,
          sliderDebounceMs: 75,
          defaultValue: 0.2,
        },
      ],
    },
    {
      id: 'layout',
      name: 'Layout',
      settings: [
        {
          name: 'maxVisibleLanesUnlimited',
          label: 'Lane Limit',
          description: 'Maximum lanes per track before collapsing',
          type: 'boolean',
          defaultValue: true,
          group: 'Lane Limits',
        },
        {
          name: 'threadDisplayMode',
          label: 'Stream Filter',
          description: 'Choose which streams remain visible',
          type: 'select',
          defaultValue: 'active',
          options: ['active', 'all', 'minimal', 'selected'],
          group: 'Stream Filtering',
        },
        {
          name: 'selectedThreadNames',
          label: 'Selected Streams',
          description: 'Choose which streams remain visible',
          advanced: true,
          type: 'multi-select',
          defaultValue: [],
          options: [
            'stream-1',
            {
              label: 'stream-2',
              value: 'stream-2',
              description: 'Only include the second stream.',
            },
          ],
          group: 'Stream Filtering',
        },
      ],
    },
    {
      id: 'dependencies',
      name: 'Dependencies',
      settings: [
        {
          name: 'sameProcessDependencyMode',
          label: 'Local',
          description: 'Same-rank dependency visibility',
          type: 'select',
          defaultValue: 'warnings',
          options: ['all', 'warnings', 'none'],
        },
        {
          name: 'dependencyOpacity',
          label: 'Opacity',
          description: 'Line visibility in dense traces',
          type: 'number',
          min: 0,
          max: 1,
          step: 0.01,
          defaultValue: 0.05,
        },
        {
          name: 'lineRoutingMode',
          label: 'Shape',
          type: 'select',
          defaultValue: 'straight',
          options: [
            { label: 'Straight', value: 'straight' },
            { label: 'Arc', value: 'curve' },
          ],
        },
      ],
    },
  ],
};

const TEST_APPLICATION_SCHEMA: SettingsSchema = {
  sections: [
    {
      id: 'application',
      name: 'Application',
      settings: [
        {
          name: 'timezone',
          label: 'Timezone',
          description: 'Choose which timezone is used for timeline timestamps.',
          type: 'select',
          defaultValue: 'UTC',
          options: ['UTC', 'Local'],
        },
      ],
    },
  ],
};

const TEST_SETTINGS: SettingsState = {
  traceColorSchemeId: 'processes',
  highlightFadeFactor: 0.2,
  maxVisibleLanesUnlimited: true,
  threadDisplayMode: 'active',
  selectedThreadNames: [],
  sameProcessDependencyMode: 'warnings',
  dependencyOpacity: 0.05,
  lineRoutingMode: 'straight',
  timezone: 'UTC',
};

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  window.localStorage.clear();
});

describe('StudioSettingsPanel', () => {
  it('renders the expected tabs and uses deck widget theme variables', () => {
    const root = renderStudioPanel();

    expect(root.textContent).toContain('Colors');
    expect(root.textContent).toContain('Layout');
    expect(root.textContent).toContain('Dependencies');
    expect(root.textContent).toContain('Visualization');
    expect(root.textContent).toContain('Application');

    const shell = root.firstElementChild as HTMLElement | null;
    expect(shell).toBeTruthy();
    const source = readFileSync(
      join(process.cwd(), 'src/community/panels/panels/studio-settings-panel.tsx'),
      'utf8',
    );
    expect(source).toContain('var(--menu-background');
    expect(source).toContain('var(--menu-text');
    expect(source).toContain('var(--menu-border');
    expect(source).toContain('var(--menu-shadow');
    expect(source).toContain('var(--menu-item-hover');
    expect(source).toContain('var(--button-background');
    expect(source).toContain('var(--button-text');
    expect(source).toContain('var(--button-icon-hover');
    expect(source).toContain("height: 'min(calc(100vh - 56px), 680px)'");
    expect(source).toContain("overflowY: 'auto'");
    expect(source).toContain("overscrollBehavior: 'contain'");
  });

  it('renders application settings in a separate rail group', async () => {
    const onSettingsChange = vi.fn();
    const root = renderStudioPanel(onSettingsChange);

    getButtonByText(root, 'Application').click();
    await Promise.resolve();

    expect(root.textContent).toContain('Timezone');
    const timezoneButton = root.querySelector('button[aria-label="Timezone"]') as HTMLButtonElement;
    timezoneButton.click();
    await Promise.resolve();
    getButtonByText(root, 'Local').click();
    await Promise.resolve();

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      { ...TEST_SETTINGS, timezone: 'Local' },
      expect.arrayContaining([expect.objectContaining({ name: 'timezone', nextValue: 'Local' })]),
    );
  });

  it('collapses navigation into one scrollable settings pane and remembers the mode', async () => {
    const root = renderStudioPanel();
    const source = readFileSync(
      join(process.cwd(), 'src/community/panels/panels/studio-settings-panel.tsx'),
      'utf8',
    );
    expect(source).toContain("width: 'min(calc(100vw - 56px), 720px)'");
    expect(source).toContain("width: 'min(calc(100vw - 56px), 420px)'");
    expect(source).toContain("gridTemplateColumns: 'minmax(50%, 1fr) minmax(0, 1fr)'");
    expect(source).toContain('headerActions');
    expect(source).toContain("flex: '0 0 58px'");
    expect(source).toContain("lineHeight: '18px'");
    expect(source).toContain('tracevis:studio-settings:navigation-collapsed');
    expect(source).toContain('mainCollapsed');

    const collapseToggle = getButtonByLabel(root, 'Collapse settings dialog');
    const header = root.querySelector('[data-studio-settings-drag-handle="true"]') as HTMLElement;
    expect(header.style.height).toBe('58px');
    expect(header.style.minHeight).toBe('58px');
    expect(header.style.maxHeight).toBe('58px');
    expect(header.style.flex).toBe('0 0 58px');
    expect(collapseToggle.getAttribute('aria-pressed')).toBe('false');
    expect(collapseToggle.textContent).toBe('Expanded');
    expect(getButtonByLabel(root, 'Close').getAttribute('data-modal-widget-close')).toBe('true');
    const sideNavigation = root.querySelector(
      'nav[aria-label="Visualization settings sections"]',
    ) as HTMLElement | null;
    expect(sideNavigation?.style.overflowY).toBe('auto');
    expect(sideNavigation?.style.overflowX).toBe('');

    collapseToggle.click();
    await Promise.resolve();

    const expandToggle = getButtonByLabel(root, 'Expand settings dialog');
    expect(header.style.height).toBe('58px');
    expect(header.style.minHeight).toBe('58px');
    expect(header.style.maxHeight).toBe('58px');
    expect(header.style.flex).toBe('0 0 58px');
    expect(expandToggle.getAttribute('aria-pressed')).toBe('true');
    expect(expandToggle.textContent).toBe('Compact');
    expect(root.querySelector('nav[aria-label="Visualization settings sections"]')).toBeNull();
    expect(root.querySelector('main[aria-label="All settings sections"]')).toBeTruthy();
    expect(root.textContent).toContain('Span Colors');
    expect(root.textContent).toContain('Lane Limit');
    expect(root.textContent).toContain('Local');
    expect(root.textContent).toContain('Timezone');
    expect(root.textContent).not.toContain('Enabled');
    expect(root.textContent).not.toContain('Disabled');
    expect(root.textContent).not.toContain('Highlight');
    expect(root.textContent).not.toContain('Selected Streams');
    expect(root.textContent).not.toContain('Color spans by semantic category');
    expect(root.textContent).not.toContain('Maximum lanes per track before collapsing');
    expect(window.localStorage.getItem('tracevis:studio-settings:navigation-collapsed')).toBe(
      'true',
    );

    render(null, root);
    root.remove();
    const reopenedRoot = renderStudioPanel();
    await Promise.resolve();

    expect(getButtonByLabel(reopenedRoot, 'Expand settings dialog').textContent).toBe('Compact');
    expect(reopenedRoot.querySelector('main[aria-label="All settings sections"]')).toBeTruthy();

    getButtonByLabel(reopenedRoot, 'Expand settings dialog').click();
    await Promise.resolve();

    expect(getButtonByLabel(reopenedRoot, 'Collapse settings dialog')).toBeTruthy();
    expect(window.localStorage.getItem('tracevis:studio-settings:navigation-collapsed')).toBe(
      'false',
    );
  });

  it('shows advanced settings in expanded mode and discloses them per compact section', async () => {
    const root = renderStudioPanel();

    expect(root.textContent).toContain('Highlight');
    expect(root.textContent).not.toContain('Enabled');
    expect(root.textContent).not.toContain('Disabled');
    expect(root.querySelector('button[aria-label="Show advanced settings for Colors"]')).toBeNull();

    getButtonByLabel(root, 'Collapse settings dialog').click();
    await Promise.resolve();

    const colorsDisclosure = getButtonByLabel(root, 'Show advanced settings for Colors');
    expect(colorsDisclosure.getAttribute('aria-expanded')).toBe('false');
    expect(colorsDisclosure.textContent).toContain('1');
    expect(root.textContent).not.toContain('Highlight');
    expect(
      root.querySelector('button[aria-label="Show advanced settings for Dependencies"]'),
    ).toBeNull();

    colorsDisclosure.click();
    await Promise.resolve();

    const hideDisclosure = getButtonByLabel(root, 'Hide advanced settings for Colors');
    expect(hideDisclosure.getAttribute('aria-expanded')).toBe('true');
    expect(root.textContent).toContain('Highlight');
  });

  it('applies an optional panel font family', () => {
    const root = renderStudioPanel(vi.fn(), { fontFamily: 'Studio Test Sans, sans-serif' });

    expect((root.firstElementChild as HTMLElement | null)?.style.fontFamily).toBe(
      '"Studio Test Sans", sans-serif',
    );
  });

  it('lets callers size compact setting rows from their labels', async () => {
    const root = renderStudioPanel(vi.fn(), { settingRowLayout: 'fit-labels' });
    const expandedRow = root.querySelector(
      '[data-studio-settings-row="traceColorSchemeId"]',
    ) as HTMLElement | null;

    expect(expandedRow?.dataset.studioSettingsRowLayout).toBe('fit-labels');
    expect(expandedRow?.style.gridTemplateColumns).toBe('minmax(50%, max-content) minmax(0, 1fr)');
    const expandedHint = expandedRow?.querySelector('[style*="overflow-wrap"]') as HTMLElement;
    expect(expandedHint?.style.width).toBe('0px');
    expect(expandedHint?.style.minWidth).toBe('100%');

    getButtonByLabel(root, 'Collapse settings dialog').click();
    await Promise.resolve();

    const compactRow = root.querySelector(
      '[data-studio-settings-row="traceColorSchemeId"]',
    ) as HTMLElement | null;
    expect(compactRow?.style.gridTemplateColumns).toBe('minmax(50%, max-content) minmax(0, 1fr)');
  });

  it('merges sequential settings in the same compact setting group', async () => {
    const root = renderStudioPanel();

    getButtonByLabel(root, 'Collapse settings dialog').click();
    await Promise.resolve();

    const hiddenStreamFilteringGroup = root.querySelector(
      '[data-studio-settings-compact-group="Stream Filtering"]',
    ) as HTMLElement | null;
    const laneLimitsGroup = root.querySelector(
      '[data-studio-settings-compact-group="Lane Limits"]',
    ) as HTMLElement | null;
    expect(hiddenStreamFilteringGroup).toBeNull();
    expect(laneLimitsGroup).toBeNull();

    getButtonByLabel(root, 'Show advanced settings for Layout').click();
    await Promise.resolve();

    const streamFilteringGroup = root.querySelector(
      '[data-studio-settings-compact-group="Stream Filtering"]',
    ) as HTMLElement | null;
    expect(streamFilteringGroup).toBeTruthy();
    expect(streamFilteringGroup?.children).toHaveLength(2);

    const streamFilterRow = streamFilteringGroup?.querySelector(
      '[data-studio-settings-row="threadDisplayMode"]',
    ) as HTMLElement | null;
    const selectedStreamsRow = streamFilteringGroup?.querySelector(
      '[data-studio-settings-row="selectedThreadNames"]',
    ) as HTMLElement | null;
    expect(streamFilterRow).toBeTruthy();
    expect(selectedStreamsRow).toBeTruthy();
    expect(streamFilterRow?.style.boxShadow).toBe('');
    expect(selectedStreamsRow?.style.boxShadow).toBe('');
    expect(
      readFileSync(
        join(process.cwd(), 'src/community/panels/panels/studio-settings-panel.tsx'),
        'utf8',
      ),
    ).toContain('settingPillCollapsedGroupedAfterFirst');
  });

  it('emits updated settings for select, boolean, and number controls', async () => {
    const onSettingsChange = vi.fn();
    const root = renderStudioPanel(onSettingsChange);

    const selectButton = root.querySelector(
      'button[aria-label="Span Colors"]',
    ) as HTMLButtonElement;
    selectButton.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain('Color spans by trace block type.');
    getButtonByText(root, 'Block Type').click();
    await Promise.resolve();

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      { ...TEST_SETTINGS, traceColorSchemeId: 'block-type' },
      expect.arrayContaining([
        expect.objectContaining({ name: 'traceColorSchemeId', nextValue: 'block-type' }),
      ]),
    );

    const numberInput = root.querySelector(
      'input[aria-label="Highlight value"]',
    ) as HTMLInputElement;
    numberInput.value = '0.5';
    numberInput.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      { ...TEST_SETTINGS, traceColorSchemeId: 'block-type', highlightFadeFactor: 0.5 },
      expect.arrayContaining([
        expect.objectContaining({ name: 'highlightFadeFactor', nextValue: 0.5 }),
      ]),
    );

    getButtonByText(root, 'Layout').click();
    await Promise.resolve();
    const laneLimitSwitch = root.querySelector(
      '[data-studio-settings-row="maxVisibleLanesUnlimited"] button[aria-pressed]',
    ) as HTMLButtonElement;
    expect(root.textContent).not.toContain('Enabled');
    expect(root.textContent).not.toContain('Disabled');
    expect(laneLimitSwitch.parentElement?.parentElement?.style.gridTemplateColumns).toBe(
      'minmax(0, 1fr) auto',
    );
    laneLimitSwitch.click();
    await Promise.resolve();

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      {
        ...TEST_SETTINGS,
        traceColorSchemeId: 'block-type',
        highlightFadeFactor: 0.5,
        maxVisibleLanesUnlimited: false,
      },
      expect.arrayContaining([
        expect.objectContaining({ name: 'maxVisibleLanesUnlimited', nextValue: false }),
      ]),
    );
  });

  it('renders multi-select controls and preserves selected values outside current options', async () => {
    const onSettingsChange = vi.fn();
    const root = renderStudioPanel(onSettingsChange, {
      settings: { ...TEST_SETTINGS, selectedThreadNames: ['missing-stream'] },
    });

    getButtonByText(root, 'Layout').click();
    await Promise.resolve();

    const multiSelectButton = root.querySelector(
      'button[aria-label="Selected Streams"]',
    ) as HTMLButtonElement;
    expect(multiSelectButton.textContent).toContain('missing-stream');

    multiSelectButton.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain('Only include the second stream.');
    getOptionButtonByText('stream-2').click();
    await Promise.resolve();

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      { ...TEST_SETTINGS, selectedThreadNames: ['missing-stream', 'stream-2'] },
      expect.arrayContaining([
        expect.objectContaining({
          name: 'selectedThreadNames',
          nextValue: ['missing-stream', 'stream-2'],
        }),
      ]),
    );

    getOptionButtonByText('missing-stream').click();
    await Promise.resolve();

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      { ...TEST_SETTINGS, selectedThreadNames: ['stream-2'] },
      expect.arrayContaining([
        expect.objectContaining({
          name: 'selectedThreadNames',
          nextValue: ['stream-2'],
        }),
      ]),
    );
  });

  it('debounces range-slider setting changes while keeping the input responsive', async () => {
    vi.useFakeTimers();
    const onSettingsChange = vi.fn();
    const root = renderStudioPanel(onSettingsChange);

    const rangeInput = root.querySelector(
      'input[aria-label="Highlight slider"]',
    ) as HTMLInputElement;
    await act(async () => {
      rangeInput.value = '0.4';
      rangeInput.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onSettingsChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(74);
    expect(onSettingsChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    await Promise.resolve();

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      { ...TEST_SETTINGS, highlightFadeFactor: 0.4 },
      expect.arrayContaining([
        expect.objectContaining({ name: 'highlightFadeFactor', nextValue: 0.4 }),
      ]),
    );
  });

  it('renders SVG dependency shape toggles and updates lineRoutingMode on click', async () => {
    const onSettingsChange = vi.fn();
    const root = renderStudioPanel(onSettingsChange);

    getButtonByText(root, 'Dependencies').click();
    await Promise.resolve();

    expect(root.textContent).toContain('Dependencies');
    expect(root.textContent).toContain('Straight');
    expect(root.textContent).toContain('Arc');
    expect(root.textContent).not.toContain('Step');
    expect(root.textContent).not.toContain('rank aware');
    expect(root.querySelectorAll('svg').length).toBeGreaterThanOrEqual(4);
    expect(getButtonByText(root, 'Straight').getAttribute('aria-pressed')).toBe('true');
    expect(getButtonByText(root, 'Arc').getAttribute('aria-pressed')).toBe('false');

    getButtonByText(root, 'Arc').click();
    await Promise.resolve();

    expect(onSettingsChange).toHaveBeenLastCalledWith(
      { ...TEST_SETTINGS, lineRoutingMode: 'curve' },
      expect.arrayContaining([
        expect.objectContaining({ name: 'lineRoutingMode', nextValue: 'curve' }),
      ]),
    );
  });

  it('creates the Studio settings widget as a non-blocking floating modal', () => {
    const widget = createStudioSettingsWidget({
      schema: TEST_SCHEMA,
      applicationSchema: TEST_APPLICATION_SCHEMA,
      settings: TEST_SETTINGS,
      hideTrigger: true,
    });

    expect(widget.props.presentation).toBe('floating');
    expect(widget.props.dialogPlacement).toBe('left');
    expect(widget.props.title).toBe('Settings');
    expect(widget.props.triggerLabel).toBe('Settings');
    expect(widget.props.triggerButtonStyle).toBeUndefined();
    expect(widget.props.triggerIcon).toBe(getStudioSettingsTriggerIcon());
    expect(widget.props.triggerIconStyle).toBeUndefined();
    expect(widget.props.dialogStyle?.width).toBeUndefined();
    expect(widget.props.dialogStyle?.maxWidth).toBe('calc(100vw - 48px)');
    expect(widget.props.hideCloseButton).toBe(true);
    expect(widget.props.hideTrigger).toBe(true);
    expect(widget.props.draggable).toBe(true);
    expect(widget.props.dragHandleSelector).toBe('[data-studio-settings-drag-handle="true"]');
    expect(widget.props.contentStyle).toMatchObject({ padding: 0 });
    expect(widget.props.panel?.content).toBeTruthy();
  });

  it('forwards Studio row layout to the panel content', () => {
    const widget = createStudioSettingsWidget({
      schema: TEST_SCHEMA,
      applicationSchema: TEST_APPLICATION_SCHEMA,
      settings: TEST_SETTINGS,
      settingRowLayout: 'fit-labels',
    });
    const panelContent = widget.props.panel?.content as { props?: { settingRowLayout?: string } };

    expect(panelContent.props?.settingRowLayout).toBe('fit-labels');
  });
});

/**
 * Renders the Studio panel into a detached DOM root.
 */
function renderStudioPanel(
  onSettingsChange = vi.fn(),
  props: Partial<Parameters<typeof StudioSettingsPanel>[0]> = {},
) {
  const root = document.createElement('div');
  document.body.append(root);
  render(
    <StudioSettingsPanel
      schema={TEST_SCHEMA}
      applicationSchema={TEST_APPLICATION_SCHEMA}
      settings={TEST_SETTINGS}
      onSettingsChange={onSettingsChange}
      presetLabel="Trace Debugging"
      {...props}
    />,
    root,
  );
  return root;
}

/**
 * Finds the first button whose text contains `text`.
 */
function getButtonByText(_root: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(document.body.querySelectorAll('button')).find((candidate) =>
    candidate.textContent?.includes(text),
  ) as HTMLButtonElement | undefined;
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

/**
 * Finds the first listbox option button whose text contains `text`.
 */
function getOptionButtonByText(text: string): HTMLButtonElement {
  const button = Array.from(document.body.querySelectorAll('button[role="option"]')).find(
    (candidate) => candidate.textContent?.includes(text),
  ) as HTMLButtonElement | undefined;
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

/**
 * Finds a button by exact aria-label.
 */
function getButtonByLabel(root: HTMLElement, label: string): HTMLButtonElement {
  const button = root.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

/** @jsxImportSource preact */
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  TRACEVIS_EXAMPLE_TRACES,
  TRACEVIS_EXAMPLE_WORKSPACES,
} from '../examples/tracevis-examples';
import { TraceCatalogPanel } from './trace-catalog-widget';

import type { AppState } from '../tracevis-store';

let container: HTMLDivElement | null = null;

/** Mounts the trace catalog widget body and returns a test-only store publisher. */
function renderCatalog(
  state: AppState,
  onTrackManagerContainerChange?: (container: HTMLDivElement | null) => void,
  onOpenSqlAnalysis?: () => void,
  onExampleWorkspaceSelect?: (traceIds: readonly string[]) => void,
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  let currentState = state;
  let storeListener: (() => void) | null = null;
  let storeUpdatePending = false;
  const panel = new TraceCatalogPanel({
    store: {
      getState: () => currentState,
      subscribe: (listener) => {
        storeListener = listener;
        if (storeUpdatePending) {
          storeUpdatePending = false;
          listener();
        }
        return () => {
          storeListener = null;
        };
      },
    },
    onTrackManagerContainerChange,
    onOpenSqlAnalysis,
    onExampleWorkspaceSelect,
  });
  render(panel.content, container);
  return {
    /** Publishes one replacement application snapshot to the mounted panel. */
    updateState(nextState: AppState) {
      currentState = nextState;
      if (storeListener) {
        storeListener();
      } else {
        storeUpdatePending = true;
      }
    },
  };
}

afterEach(() => {
  if (container) {
    render(null, container);
    container.remove();
  }
  container = null;
  vi.useRealTimers();
});

describe('TraceCatalogPanel', () => {
  it('offers both dataset presets and reapplies without selecting or loading another sample', () => {
    const applyExamplePreset = vi.fn();
    const setExampleTraceSelectionMap = vi.fn();
    renderCatalog({
      tracevis: {
        exampleTraceSelectionMap: { 'all-ranks-distributed-trace': true },
        examplePresetRequest: {
          traceId: 'all-ranks-distributed-trace',
          presetId: 'cpu-gpu-causality',
        },
        uploadedTraceMetadatas: [],
        uploadedTraceSelectionMap: {},
        applyExamplePreset,
        setExampleTraceSelectionMap,
      },
    } as unknown as AppState);
    const select = container!.querySelector<HTMLSelectElement>('[aria-label="Dataset preset"]')!;
    expect(select.id).toBe('dataset-preset-all-ranks-distributed-trace');
    expect(container!.querySelector('label[for="' + select.id + '"]')?.textContent).toBe(
      'Dataset preset',
    );
    expect(Array.from(select.options, (option) => option.text)).toEqual([
      'CPU–GPU causality',
      'Distributed communication',
    ]);
    select.value = 'distributed-communication';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(applyExamplePreset).toHaveBeenCalledWith(
      'all-ranks-distributed-trace',
      'distributed-communication',
    );
    const reapply = Array.from(container!.querySelectorAll('button')).find(
      (button) => button.textContent === 'Reapply preset',
    )!;
    reapply.click();
    expect(applyExamplePreset).toHaveBeenLastCalledWith(
      'all-ranks-distributed-trace',
      'cpu-gpu-causality',
    );
    expect(setExampleTraceSelectionMap).not.toHaveBeenCalled();
  });

  it('mounts track controls in the expanded panel-system Tracks section', () => {
    const onTrackManagerContainerChange = vi.fn();

    renderCatalog(
      {
        tracevis: {
          exampleTraceSelectionMap: {},
          uploadedTraceMetadatas: [],
          uploadedTraceSelectionMap: {},
          uploadTraceFiles: vi.fn(),
          setExampleTraceSelectionMap: vi.fn(),
          setUploadedTraceSelectionMap: vi.fn(),
        },
      } as unknown as AppState,
      onTrackManagerContainerChange,
    );

    const trackManagerContainer = container?.querySelector<HTMLDivElement>(
      '[data-testid="trace-track-manager-slot"]',
    );
    expect(trackManagerContainer).not.toBeNull();
    expect(onTrackManagerContainerChange).toHaveBeenLastCalledWith(trackManagerContainer);
    const trackTrigger = getAccordionTrigger('Tracks');
    expect(trackTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(trackTrigger.getAttribute('aria-controls')).toBe('tracks-accordeon-content');

    render(null, container!);

    expect(onTrackManagerContainerChange).toHaveBeenLastCalledWith(null);
  });

  it('separates trace datasets and feature demos without mounting SQL in the sidebar', async () => {
    renderCatalog({
      tracevis: {
        exampleTraceSelectionMap: {},
        uploadedTraceMetadatas: [],
        uploadedTraceSelectionMap: {},
        uploadTraceFiles: vi.fn(),
        setExampleTraceSelectionMap: vi.fn(),
        setUploadedTraceSelectionMap: vi.fn(),
      },
    } as unknown as AppState);

    expect(
      container?.querySelector('[role="group"][aria-label="traces.gl sidebar sections"]'),
    ).not.toBeNull();
    expect(
      container?.querySelector('[data-sidebar-section][aria-pressed="true"]')?.textContent,
    ).toBe('Traces');
    expect(container?.querySelector('[data-testid="trace-sql-panel-slot"]')).toBeNull();
    expect(container?.textContent).toContain('Sample traces');
    expect(container?.textContent).not.toContain('traces.gl feature demos');

    getSidebarTab('Demos').click();
    await Promise.resolve();

    expect(getSidebarTab('Demos').getAttribute('aria-pressed')).toBe('true');
    expect(container?.textContent).toContain('traces.gl feature demos');
    expect(container?.textContent).not.toContain('Sample traces');
  });

  it('opens the bottom SQL drawer for a restored local-SQL workspace', async () => {
    const sqlWorkspace = TRACEVIS_EXAMPLE_WORKSPACES.find(
      (workspace) => workspace.feature === 'local-sql',
    );
    expect(sqlWorkspace).toBeDefined();

    const onOpenSqlAnalysis = vi.fn();
    renderCatalog(
      {
        tracevis: {
          exampleTraceSelectionMap: Object.fromEntries(
            sqlWorkspace!.traceIds.map((traceId) => [traceId, true]),
          ),
          uploadedTraceMetadatas: [],
          uploadedTraceSelectionMap: {},
          uploadTraceFiles: vi.fn(),
          setExampleTraceSelectionMap: vi.fn(),
          setUploadedTraceSelectionMap: vi.fn(),
        },
      } as unknown as AppState,
      undefined,
      onOpenSqlAnalysis,
    );

    await vi.waitFor(() => expect(onOpenSqlAnalysis).toHaveBeenCalledOnce());
  });

  it('opens the bottom SQL drawer when URL restoration publishes the local-SQL workspace', async () => {
    /** Builds the minimum catalog state for one restored SQL-workspace selection. */
    const createState = (selected: boolean) =>
      ({
        tracevis: {
          exampleTraceSelectionMap: selected ? { 'manual-layout-trace': true } : {},
          uploadedTraceMetadatas: [],
          uploadedTraceSelectionMap: {},
          uploadTraceFiles: vi.fn(),
          setExampleTraceSelectionMap: vi.fn(),
          setUploadedTraceSelectionMap: vi.fn(),
        },
      }) as unknown as AppState;
    const onOpenSqlAnalysis = vi.fn();
    const rendered = renderCatalog(createState(false), undefined, onOpenSqlAnalysis);
    await Promise.resolve();

    rendered.updateState(createState(true));

    await vi.waitFor(() => expect(onOpenSqlAnalysis).toHaveBeenCalledOnce());
  });

  it('shows the expanded sample dataset section with a compact selection summary', () => {
    const example = TRACEVIS_EXAMPLE_TRACES[0];

    renderCatalog({
      tracevis: {
        exampleTraceSelectionMap: { [example.traceId]: true },
        uploadedTraceMetadatas: [],
        uploadedTraceSelectionMap: {},
        uploadTraceFiles: vi.fn(),
        setExampleTraceSelectionMap: vi.fn(),
        setUploadedTraceSelectionMap: vi.fn(),
      },
    } as unknown as AppState);

    const sampleTrigger = getAccordionTrigger('Sample traces');
    expect(sampleTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(sampleTrigger.textContent).toContain('1 selected');
    expect(container?.textContent).toContain(example.name);
  });

  it('renders the synthetic example tile and updates example selection', async () => {
    const example = TRACEVIS_EXAMPLE_TRACES[0];
    const setExampleTraceSelectionMap = vi.fn();

    renderCatalog({
      tracevis: {
        exampleTraceSelectionMap: {},
        uploadedTraceMetadatas: [],
        uploadedTraceSelectionMap: {},
        uploadTraceFiles: vi.fn(),
        setExampleTraceSelectionMap,
        setUploadedTraceSelectionMap: vi.fn(),
      },
    } as unknown as AppState);

    await expandAccordionPanel('Sample traces');

    expect(container?.textContent).toContain(example.name);
    expect(container?.textContent).toContain('1 process');
    expect(container?.textContent).toContain('2 threads');
    expect(container?.textContent).toContain('4 spans');
    expect(container?.textContent).toContain('1 dependency');
    expect(container?.querySelector('[data-testid="trace-track-manager-slot"]')).toBeNull();

    const exampleCheckbox = container?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(exampleCheckbox).not.toBeNull();
    const disclosure = container?.querySelector('summary');
    expect(disclosure?.closest('label')).toBeNull();
    disclosure?.click();
    expect(exampleCheckbox?.checked).toBe(false);
    expect(setExampleTraceSelectionMap).not.toHaveBeenCalled();
    exampleCheckbox!.checked = true;
    exampleCheckbox!.dispatchEvent(new Event('change', { bubbles: true }));

    expect(setExampleTraceSelectionMap).toHaveBeenCalledWith({
      [example.traceId]: true,
    });
  });

  it.each([
    ['hta-h100-gpu-trace', 'all-ranks-distributed-trace'],
    ['all-ranks-distributed-trace', 'hta-h100-gpu-trace'],
    ['chrome-devtools-yahoo-news', 'chrome-devtools-threejs-gpu'],
    ['all-ranks-distributed-trace', 'chrome-devtools-threejs-gpu'],
    ['simple-synthetic-chrome-trace', 'manual-layout-trace'],
  ])('replaces selected sample %s when sample %s is selected', (existingId, nextId) => {
    const setExampleTraceSelectionMap = vi.fn();
    const nextExample = TRACEVIS_EXAMPLE_TRACES.find((example) => example.traceId === nextId)!;

    renderCatalog({
      tracevis: {
        exampleTraceSelectionMap: { [existingId]: true },
        uploadedTraceMetadatas: [],
        uploadedTraceSelectionMap: {},
        uploadTraceFiles: vi.fn(),
        setExampleTraceSelectionMap,
        setUploadedTraceSelectionMap: vi.fn(),
      },
    } as unknown as AppState);

    const nextCheckbox = [...(container?.querySelectorAll<HTMLLabelElement>('label') ?? [])].find(
      (label) => label.textContent?.includes(nextExample.name),
    )?.control as HTMLInputElement | undefined;
    expect(nextCheckbox).not.toBeUndefined();
    nextCheckbox!.checked = true;
    nextCheckbox!.dispatchEvent(new Event('change', { bubbles: true }));

    expect(setExampleTraceSelectionMap).toHaveBeenCalledWith({ [nextId]: true });
  });

  it('clears the sample selection when the selected trace is unchecked', () => {
    const existingId = 'all-ranks-distributed-trace';
    const setExampleTraceSelectionMap = vi.fn();
    const existingExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === existingId,
    )!;

    renderCatalog({
      tracevis: {
        exampleTraceSelectionMap: { [existingId]: true },
        uploadedTraceMetadatas: [],
        uploadedTraceSelectionMap: {},
        uploadTraceFiles: vi.fn(),
        setExampleTraceSelectionMap,
        setUploadedTraceSelectionMap: vi.fn(),
      },
    } as unknown as AppState);

    const selectedCheckbox = [
      ...(container?.querySelectorAll<HTMLLabelElement>('label') ?? []),
    ].find((label) => label.textContent?.includes(existingExample.name))?.control as
      HTMLInputElement | undefined;
    expect(selectedCheckbox).not.toBeUndefined();
    selectedCheckbox!.checked = false;
    selectedCheckbox!.dispatchEvent(new Event('change', { bubbles: true }));

    expect(setExampleTraceSelectionMap).toHaveBeenCalledWith({});
  });

  it('opens curated comparison, small-multiple, and local-SQL workspaces', async () => {
    const setExampleTraceSelectionMap = vi.fn();
    const setUploadedTraceSelectionMap = vi.fn();
    const onExampleWorkspaceSelect = vi.fn();
    const onOpenSqlAnalysis = vi.fn();

    renderCatalog(
      {
        tracevis: {
          exampleTraceSelectionMap: {},
          uploadedTraceMetadatas: [],
          uploadedTraceSelectionMap: { uploaded: true },
          uploadTraceFiles: vi.fn(),
          setExampleTraceSelectionMap,
          setUploadedTraceSelectionMap,
        },
      } as unknown as AppState,
      undefined,
      onOpenSqlAnalysis,
      onExampleWorkspaceSelect,
    );

    getSidebarTab('Demos').click();
    await Promise.resolve();

    const featureDemoTrigger = getAccordionTrigger('traces.gl feature demos');
    expect(featureDemoTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(featureDemoTrigger.textContent).toContain('3 new');
    expect(container?.textContent).toContain('Launch a ready-made workspace.');
    expect(container?.textContent).toContain('Compare two traces');
    expect(container?.textContent).toContain('Navigate small multiples');
    expect(container?.textContent).toContain('Query trace data with SQL');
    expect(container?.textContent).toContain('Demo data · 2 sample traces');
    for (const workspace of TRACEVIS_EXAMPLE_WORKSPACES) {
      const button = [...(container?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
        (candidate) => candidate.textContent?.includes(workspace.name),
      );
      expect(button).toBeDefined();
      button!.click();
      await Promise.resolve();

      expect(setUploadedTraceSelectionMap).toHaveBeenLastCalledWith({});
      expect(onExampleWorkspaceSelect).toHaveBeenLastCalledWith(workspace.traceIds);
      expect(setExampleTraceSelectionMap).toHaveBeenLastCalledWith(
        Object.fromEntries(
          TRACEVIS_EXAMPLE_TRACES.map((example) => [
            example.traceId,
            workspace.traceIds.includes(example.traceId),
          ]),
        ),
      );
    }

    expect(onOpenSqlAnalysis).toHaveBeenCalledOnce();
  });

  it('labels lazy remote examples with source, size, and loading state', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-28T12:00:00.000Z'));
    const remoteExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'chrome-devtools-yahoo-news',
    )!;

    renderCatalog({
      tracevis: {
        exampleTraceSelectionMap: { [remoteExample.traceId]: true },
        loadingTraceIdMap: { [remoteExample.traceId]: true },
        traceLoadStartedAtMsMap: { [remoteExample.traceId]: Date.now() },
        traceLoadProgressMap: {
          [remoteExample.traceId]: {
            phase: 'downloading',
            message: 'Downloading and decompressing trace…',
            loadedBytes: remoteExample.remoteSource!.uncompressedSizeBytes / 2,
            totalBytes: remoteExample.remoteSource!.uncompressedSizeBytes,
          },
        },
        uploadedTraceMetadatas: [],
        uploadedTraceSelectionMap: {},
        uploadTraceFiles: vi.fn(),
        setExampleTraceSelectionMap: vi.fn(),
        setUploadedTraceSelectionMap: vi.fn(),
      },
    } as unknown as AppState);

    await expandAccordionPanel('Sample traces');

    expect(container?.textContent).toContain('Yahoo News Page Load');
    expect(container?.textContent).toContain('16.2 MiB download');
    expect(container?.textContent).toContain('128.5 MiB JSON');
    expect(container?.textContent).toContain('Downloading and decompressing trace… 50%');
    expect(container?.textContent).toContain('· 0s');
    expect(container?.querySelector('.tracevis-loading-spinner')).not.toBeNull();
    expect(
      container
        ?.querySelector('[data-testid="trace-catalog-loading-elapsed-time"]')
        ?.getAttribute('aria-hidden'),
    ).toBe('true');
    await vi.advanceTimersByTimeAsync(1000);
    expect(container?.textContent).toContain('· 1s');
    expect(container?.querySelector<HTMLAnchorElement>('a')?.href).toContain(
      'ChromeDevTools/devtools-frontend/tree/cf5c715e767d1f153dec32047921c4c69e537a29',
    );
  });

  it('counts selected examples and uploads together for overflow messaging', () => {
    const example = TRACEVIS_EXAMPLE_TRACES[0];
    const uploadedTraceMetadatas = Array.from({ length: 8 }, (_, index) => ({
      traceId: `uploaded-${index}`,
      runId: null,
      type: 'chrome_trace',
      name: `uploaded-${index}`,
    }));

    renderCatalog({
      tracevis: {
        exampleTraceSelectionMap: {
          [example.traceId]: true,
        },
        uploadedTraceMetadatas,
        uploadedTraceSelectionMap: Object.fromEntries(
          uploadedTraceMetadatas.map(({ traceId }) => [traceId, true]),
        ),
        uploadTraceFiles: vi.fn(),
        setExampleTraceSelectionMap: vi.fn(),
        setUploadedTraceSelectionMap: vi.fn(),
      },
    } as unknown as AppState);

    expect(container?.textContent).toContain('Only the first 8 selected traces render.');
    expect(container?.textContent).toContain('Deselect 1 extra trace');
  });
});

/** Returns one named sidebar tab from the application-owned catalog. */
function getSidebarTab(label: 'Traces' | 'Demos'): HTMLButtonElement {
  const tab = [
    ...(container?.querySelectorAll<HTMLButtonElement>('[data-sidebar-section]') ?? []),
  ].find((candidate) => candidate.textContent === label);
  if (!tab) {
    throw new Error(`Expected sidebar tab: ${label}`);
  }
  return tab;
}

/** Returns one panel-system accordion trigger by its visible title prefix. */
function getAccordionTrigger(titlePrefix: string): HTMLButtonElement {
  const trigger = [...(container?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (candidate) => candidate.textContent?.startsWith(titlePrefix),
  );
  if (!trigger) {
    throw new Error(`Expected accordion trigger: ${titlePrefix}`);
  }
  return trigger;
}

/** Expands one collapsed panel-system accordion section and flushes its Preact update. */
async function expandAccordionPanel(titlePrefix: string): Promise<void> {
  const trigger = getAccordionTrigger(titlePrefix);
  if (trigger.getAttribute('aria-expanded') === 'true') {
    return;
  }
  trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await Promise.resolve();
}

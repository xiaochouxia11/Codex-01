import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildTracePreparedTrackState } from '../../../trace';
import { TraceTrackManager } from './trace-track-manager';

import type { TraceTrackDescriptor } from '../../../trace';
import type { TraceTrackManagerProps } from './trace-track-manager';
import type { ReactElement } from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('TraceTrackManager', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('renders engine-prepared ranks and processes in stable presentation order', () => {
    const onToggleTrackVisibility = vi.fn();
    const view = renderTrackManager({
      trackState: createPreparedTrackState({
        trackOrder: ['cpu-worker', 'rank-0', 'gpu-1'],
        hiddenTrackIds: ['rank-0'],
      }),
      onToggleTrackVisibility,
    });

    expect(getRenderedTrackIds(view.container)).toEqual(['cpu-worker', 'rank-0', 'gpu-1']);
    expect(view.container.textContent).toContain('3 of 3 tracks');
    const visibilityButton = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Show GPU 0"]',
    );
    expect(visibilityButton?.getAttribute('aria-pressed')).toBe('false');

    act(() => visibilityButton?.click());

    expect(onToggleTrackVisibility).toHaveBeenCalledWith('rank-0');
    view.cleanup();
  });

  it('searches prepared labels, stable identities, and host-defined track types', () => {
    const view = renderTrackManager();

    setSearchText(view.container, 'worker');
    expect(getRenderedTrackIds(view.container)).toEqual(['cpu-worker']);
    expect(view.container.textContent).toContain('1 of 3 tracks');

    setSearchText(view.container, 'RANK-0');
    expect(getRenderedTrackIds(view.container)).toEqual(['rank-0']);

    setSearchText(view.container, 'accelerator');
    expect(getRenderedTrackIds(view.container)).toEqual(['gpu-1']);
    view.cleanup();
  });

  it('moves searched tracks with accessible arrow keys while preserving the full arrangement', () => {
    const onTrackOrderChange = vi.fn();
    const view = renderTrackManager({ onTrackOrderChange });
    const handle = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Reorder GPU 0; use the up and down arrow keys"]',
    );

    act(() => {
      handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    expect(onTrackOrderChange).toHaveBeenCalledWith(['cpu-worker', 'rank-0', 'gpu-1']);
    expect(getRenderedTrackIds(view.container)).toEqual(['rank-0', 'cpu-worker', 'gpu-1']);
    view.cleanup();
  });

  it('preserves unmatched stable identities when reordering filtered track rows', () => {
    const onTrackOrderChange = vi.fn();
    const view = renderTrackManager({ onTrackOrderChange });
    setSearchText(view.container, 'gpu');
    const handle = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Reorder GPU 0; use the up and down arrow keys"]',
    );

    act(() => {
      handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    expect(onTrackOrderChange).toHaveBeenCalledWith(['cpu-worker', 'gpu-1', 'rank-0']);
    view.cleanup();
  });

  it('moves native drag payloads and publishes source and insertion feedback', () => {
    const onTrackOrderChange = vi.fn();
    const view = renderTrackManager({ onTrackOrderChange });
    const sourceHandle = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Reorder GPU 0; use the up and down arrow keys"]',
    );
    const target = view.container.querySelector<HTMLLIElement>('[data-track-id="gpu-1"]');
    if (!sourceHandle || !target) {
      throw new Error('Expected source handle and target track');
    }

    act(() => {
      sourceHandle.dispatchEvent(createTrackDragEvent('dragstart', 'rank-0'));
      target.dispatchEvent(createTrackDragEvent('dragenter', 'rank-0'));
    });

    expect(sourceHandle.closest('li')?.getAttribute('data-drag-state')).toBe('source');
    expect(target.getAttribute('data-drag-state')).toBe('target');
    expect(target.getAttribute('data-drop-position')).toBe('after');

    act(() => {
      target.dispatchEvent(createTrackDragEvent('drop', 'rank-0'));
      sourceHandle.dispatchEvent(createTrackDragEvent('dragend', 'rank-0'));
    });

    expect(onTrackOrderChange).toHaveBeenCalledWith(['cpu-worker', 'gpu-1', 'rank-0']);
    expect(target.hasAttribute('data-drag-state')).toBe(false);
    view.cleanup();
  });

  it('moves complete group subtrees and nested siblings while rejecting cross-parent drops', () => {
    const onTrackOrderChange = vi.fn();
    const trackState = buildTracePreparedTrackState({
      tracks: [
        { id: 'host-a', label: 'Host A', kind: 'group', type: 'host' },
        { id: 'gpu-a', label: 'GPU A', kind: 'leaf', type: 'rank', parentId: 'host-a' },
        { id: 'cpu-a', label: 'CPU A', kind: 'leaf', type: 'process', parentId: 'host-a' },
        { id: 'host-b', label: 'Host B', kind: 'group', type: 'host' },
        { id: 'gpu-b', label: 'GPU B', kind: 'leaf', type: 'rank', parentId: 'host-b' },
      ],
    });
    const view = renderTrackManager({ trackState, onTrackOrderChange });
    const groupTarget = view.container.querySelector<HTMLLIElement>('[data-track-id="host-b"]');
    const nestedTarget = view.container.querySelector<HTMLLIElement>('[data-track-id="gpu-a"]');
    if (!groupTarget || !nestedTarget) {
      throw new Error('Expected hierarchy drop targets');
    }

    act(() => {
      groupTarget.dispatchEvent(createTrackDragEvent('drop', 'host-a'));
      nestedTarget.dispatchEvent(createTrackDragEvent('drop', 'cpu-a'));
      groupTarget.dispatchEvent(createTrackDragEvent('drop', 'gpu-a'));
    });

    expect(onTrackOrderChange.mock.calls).toEqual([
      [['host-b', 'gpu-b', 'host-a', 'gpu-a', 'cpu-a']],
      [['host-a', 'cpu-a', 'gpu-a', 'host-b', 'gpu-b']],
    ]);
    view.cleanup();
  });

  it('keeps ordering and visibility controls optional for read-only host surfaces', () => {
    const view = renderTrackManager();
    const handles = view.container.querySelectorAll<HTMLButtonElement>(
      'button[aria-label^="Reorder"]',
    );

    expect([...handles].every((handle) => handle.disabled)).toBe(true);
    expect(view.container.querySelector('[aria-label="Hide GPU 0"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Show all');
    view.cleanup();
  });

  it('publishes optional bulk visibility actions without editing prepared rows', () => {
    const onSetAllTracksVisible = vi.fn();
    const view = renderTrackManager({ onSetAllTracksVisible });
    const bulkButtons = [...view.container.querySelectorAll<HTMLButtonElement>('button')];

    act(() => {
      bulkButtons.find((button) => button.textContent === 'Show all')?.click();
      bulkButtons.find((button) => button.textContent === 'Hide all')?.click();
    });

    expect(onSetAllTracksVisible.mock.calls).toEqual([[true], [false]]);
    expect(getRenderedTrackIds(view.container)).toEqual(['rank-0', 'cpu-worker', 'gpu-1']);
    view.cleanup();
  });

  it('renders application-defined prepared labels, row actions, and section names', () => {
    const view = renderTrackManager({
      title: 'Distributed tracks',
      searchPlaceholder: 'Find ranks',
      renderTrackLabel: (track) => `${track.type}: ${track.label}`,
      renderTrackActions: (track) => <button type="button">Inspect {track.id}</button>,
    });

    expect(view.container.querySelector('section')?.getAttribute('aria-label')).toBe(
      'Distributed tracks',
    );
    expect(view.container.querySelector('input')?.getAttribute('aria-label')).toBe('Find ranks');
    expect(view.container.textContent).toContain('rank: GPU 0');
    expect(view.container.textContent).toContain('Inspect cpu-worker');
    view.cleanup();
  });

  it('keeps hidden tracks available while suppressing descendants of collapsed groups', () => {
    const trackState = buildTracePreparedTrackState({
      tracks: [
        { id: 'host', label: 'Host 17', kind: 'group', type: 'host' },
        { id: 'gpu', label: 'GPU 0', kind: 'leaf', type: 'rank', parentId: 'host' },
        { id: 'worker', label: 'CPU Worker', kind: 'leaf', type: 'process' },
      ],
      arrangement: { collapsedTrackIds: ['host'], hiddenTrackIds: ['worker'] },
    });
    const view = renderTrackManager({ trackState, onTrackOrderChange: vi.fn() });

    expect(getRenderedTrackIds(view.container)).toEqual(['host', 'worker']);
    expect(
      view.container.querySelector<HTMLButtonElement>(
        '[aria-label="Reorder Host 17; use the up and down arrow keys"]',
      )?.disabled,
    ).toBe(false);
    view.cleanup();
  });

  it('suppresses directly hidden descendants beneath a collapsed group', () => {
    const trackState = buildTracePreparedTrackState({
      tracks: [
        { id: 'host', label: 'Host 17', kind: 'group', type: 'host' },
        { id: 'gpu', label: 'GPU 0', kind: 'leaf', type: 'rank', parentId: 'host' },
        { id: 'worker', label: 'CPU Worker', kind: 'leaf', type: 'process' },
      ],
      arrangement: { collapsedTrackIds: ['host'], hiddenTrackIds: ['gpu', 'worker'] },
    });
    const view = renderTrackManager({ trackState, onToggleTrackVisibility: vi.fn() });

    expect(getRenderedTrackIds(view.container)).toEqual(['host', 'worker']);
    expect(view.container.querySelector('[aria-label="Show GPU 0"]')).toBeNull();
    expect(view.container.querySelector('[aria-label="Show CPU Worker"]')).not.toBeNull();
    view.cleanup();
  });

  it('publishes accessible group collapse actions without editing prepared state', () => {
    const onToggleTrackCollapse = vi.fn();
    const trackState = buildTracePreparedTrackState({
      tracks: [
        { id: 'host', label: 'Host 17', kind: 'group', type: 'host' },
        { id: 'gpu', label: 'GPU 0', kind: 'leaf', type: 'rank', parentId: 'host' },
      ],
    });
    const view = renderTrackManager({ trackState, onToggleTrackCollapse });
    const collapseButton = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Collapse Host 17"]',
    );

    expect(collapseButton?.getAttribute('aria-expanded')).toBe('true');
    act(() => collapseButton?.click());
    expect(onToggleTrackCollapse).toHaveBeenCalledWith('host');
    expect(trackState.arrangement.collapsedTrackIds).toEqual([]);
    view.cleanup();
  });

  it('renders customizable loading, empty, and search-empty content', () => {
    const emptyTrackState = buildTracePreparedTrackState({ tracks: [] });
    const loadingView = renderTrackManager({
      trackState: emptyTrackState,
      isLoading: true,
      loadingContent: 'Waiting for processes',
    });
    expect(loadingView.container.textContent).toBe('Waiting for processes');
    loadingView.cleanup();

    const emptyView = renderTrackManager({
      trackState: emptyTrackState,
      emptyContent: 'Nothing loaded',
    });
    expect(emptyView.container.textContent).toBe('Nothing loaded');
    emptyView.cleanup();

    const noResultsView = renderTrackManager({ noResultsContent: 'Nothing matches your filter' });
    setSearchText(noResultsView.container, 'not-a-track');
    expect(noResultsView.container.textContent).toContain('Nothing matches your filter');
    noResultsView.cleanup();
  });
});

/** Builds metadata-only rank, process, and accelerator tracks for one controlled UI fixture. */
function createPreparedTrackState(arrangement?: {
  /** Optional stable-ID display ordering supplied by the test host. */
  readonly trackOrder?: readonly string[];
  /** Optional stable identities directly hidden by the test host. */
  readonly hiddenTrackIds?: readonly string[];
}) {
  const tracks: TraceTrackDescriptor[] = [
    { id: 'rank-0', label: 'GPU 0', kind: 'leaf', type: 'rank' },
    { id: 'cpu-worker', label: 'CPU Worker', kind: 'leaf', type: 'process' },
    { id: 'gpu-1', label: 'GPU 1', kind: 'leaf', type: 'accelerator' },
  ];
  return buildTracePreparedTrackState({ tracks, arrangement });
}

/** Mounts one controlled manager fixture and provides explicit React cleanup. */
function renderTrackManager(overrides: Partial<TraceTrackManagerProps> = {}) {
  const element: ReactElement = (
    <TraceTrackManager trackState={createPreparedTrackState()} {...overrides} />
  );
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(element);
  });

  return {
    container,
    cleanup() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

/** Reads presented stable identities without inspecting graph owners or Arrow rows. */
function getRenderedTrackIds(container: HTMLElement): string[] {
  return [...container.querySelectorAll<HTMLLIElement>('[data-track-id]')].map(
    (track) => track.dataset.trackId ?? '',
  );
}

/** Updates the local search input through React's native controlled-input value setter. */
function setSearchText(container: HTMLElement, value: string): void {
  const input = container.querySelector<HTMLInputElement>('input[type="search"]');
  const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!input || !setInputValue) {
    throw new Error('Expected accessible track search input');
  }
  act(() => {
    setInputValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Creates a browser-compatible native drag event carrying only one stable track identity. */
function createTrackDragEvent(type: string, trackId: string): Event {
  const values = new Map([['application/x-tracevis-track', trackId]]);
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      effectAllowed: 'none',
      dropEffect: 'none',
      getData: (format: string) => values.get(format) ?? '',
      setData: (format: string, value: string) => values.set(format, value),
    },
  });
  return event;
}

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildTraceTrackDropHandlers, TraceTrackDragHandle } from './trace-track-drag';

import type { ReactElement } from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('TraceTrackDragHandle', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('moves tracks with accessible up and down arrow-key interactions', () => {
    const onMoveUp = vi.fn();
    const onMoveDown = vi.fn();
    const view = renderElement(
      <TraceTrackDragHandle
        trackId="track-1"
        trackLabel="GPU 0"
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
      />,
    );
    const handle = getDragHandle(view.container);

    act(() => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    expect(handle.getAttribute('aria-label')).toBe('Reorder GPU 0; use the up and down arrow keys');
    expect(onMoveUp).toHaveBeenCalledOnce();
    expect(onMoveDown).toHaveBeenCalledOnce();
    view.cleanup();
  });

  it('publishes generic and plain-text drag payloads and clears active drag state', () => {
    const onDragStateChange = vi.fn();
    const view = renderElement(
      <TraceTrackDragHandle
        trackId="track-1"
        trackLabel="GPU 0"
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
        onDragStateChange={onDragStateChange}
      />,
    );
    const handle = getDragHandle(view.container);
    const dragStart = createTrackDragEvent('dragstart');

    act(() => {
      handle.dispatchEvent(dragStart.event);
    });

    expect(dragStart.dataTransfer.effectAllowed).toBe('move');
    expect(dragStart.dataTransfer.getData('application/x-tracevis-track')).toBe('track-1');
    expect(dragStart.dataTransfer.getData('text/plain')).toBe('track-1');
    expect(onDragStateChange).toHaveBeenCalledWith('track-1');

    act(() => {
      handle.dispatchEvent(createTrackDragEvent('dragend').event);
    });

    expect(onDragStateChange).toHaveBeenLastCalledWith(null);
    view.cleanup();
  });

  it('marks unavailable track handles as disabled and non-draggable', () => {
    const view = renderElement(
      <TraceTrackDragHandle
        trackId="track-1"
        trackLabel="GPU 0"
        disabled
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
      />,
    );
    const handle = getDragHandle(view.container);

    expect(handle.disabled).toBe(true);
    expect(handle.getAttribute('draggable')).toBe('false');
    view.cleanup();
  });
});

describe('buildTraceTrackDropHandlers', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('publishes active drop targets and moves generic track payloads', () => {
    const onMove = vi.fn();
    const onDropTargetChange = vi.fn();
    const view = renderElement(
      <div
        data-track-target="target"
        {...buildTraceTrackDropHandlers<HTMLDivElement>({
          targetTrackId: 'target',
          onMove,
          onDropTargetChange,
        })}
      />,
    );
    const target = getDropTarget(view.container);
    const dragOver = createTrackDragEvent('dragover', {
      'application/x-tracevis-track': 'source',
    });

    act(() => {
      target.dispatchEvent(createTrackDragEvent('dragenter').event);
      target.dispatchEvent(dragOver.event);
    });

    expect(dragOver.dataTransfer.dropEffect).toBe('move');
    expect(onDropTargetChange).toHaveBeenCalledWith('target');

    act(() => {
      target.dispatchEvent(
        createTrackDragEvent('drop', { 'application/x-tracevis-track': 'source' }).event,
      );
    });

    expect(onMove).toHaveBeenCalledWith('source', 'target');
    expect(onDropTargetChange).toHaveBeenLastCalledWith(null);
    view.cleanup();
  });

  it('accepts a plain-text fallback and ignores empty or unchanged track drops', () => {
    const onMove = vi.fn();
    const view = renderElement(
      <div
        data-track-target="target"
        {...buildTraceTrackDropHandlers<HTMLDivElement>({
          targetTrackId: 'target',
          onMove,
        })}
      />,
    );
    const target = getDropTarget(view.container);

    act(() => {
      target.dispatchEvent(createTrackDragEvent('drop', { 'text/plain': 'source' }).event);
      target.dispatchEvent(createTrackDragEvent('drop', { 'text/plain': 'target' }).event);
      target.dispatchEvent(createTrackDragEvent('drop').event);
    });

    expect(onMove).toHaveBeenCalledOnce();
    expect(onMove).toHaveBeenCalledWith('source', 'target');
    view.cleanup();
  });

  it('does not attach drop handlers to disabled track targets', () => {
    expect(
      buildTraceTrackDropHandlers({
        targetTrackId: 'target',
        onMove: vi.fn(),
        disabled: true,
      }),
    ).toEqual({});
  });
});

/** Finds the accessible track handle rendered by one test fixture. */
function getDragHandle(container: HTMLElement): HTMLButtonElement {
  const handle = container.querySelector<HTMLButtonElement>('button');
  if (!handle) {
    throw new Error('Missing trace track drag handle');
  }
  return handle;
}

/** Finds the track drop target rendered by one test fixture. */
function getDropTarget(container: HTMLElement): HTMLDivElement {
  const target = container.querySelector<HTMLDivElement>('[data-track-target]');
  if (!target) {
    throw new Error('Missing trace track drop target');
  }
  return target;
}

/** Creates a native drag event with an inspectable, browser-compatible transfer payload. */
function createTrackDragEvent(type: string, initialValues: Record<string, string> = {}) {
  const values = new Map(Object.entries(initialValues));
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = {
    effectAllowed: 'none',
    dropEffect: 'none',
    getData: (format: string) => values.get(format) ?? '',
    setData: (format: string, value: string) => values.set(format, value),
  };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  return { event, dataTransfer };
}

/** Mounts one isolated React fixture and returns its explicit cleanup callback. */
function renderElement(element: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(element);
  });

  return {
    container,
    cleanup() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

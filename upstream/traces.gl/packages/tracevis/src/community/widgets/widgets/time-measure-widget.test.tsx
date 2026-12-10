import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { commandManager } from '../../panels';
import { TRACEVIS_TIME_MEASURE_COMMAND_ID, TimeMeasureWidget } from './time-measure-widget';

import type { PickingInfo, Viewport, WidgetPlacement } from '@deck.gl/core';
import type { EventManager } from 'mjolnir.js';

type EventManagerHandler = (event: any) => void;
type EventHandlerOptions = { priority?: number; srcElement?: 'root' | HTMLElement };

/**
 * Minimal event-manager double used to trigger widget keyboard listeners in tests.
 */
class TestEventManager {
  handlers = new Map<string, EventManagerHandler>();
  handlerOptions = new Map<string, EventHandlerOptions>();
  registrations = new Map<
    string,
    { handler: EventManagerHandler; options: EventHandlerOptions }[]
  >();

  /** Creates an event manager whose root may be the canvas or an enclosing element. */
  constructor(private readonly element: HTMLElement = document.createElement('div')) {}

  /** Returns the actual root used by mjolnir's event registrar. */
  getElement(): HTMLElement {
    return this.element;
  }

  /**
   * Registers one event handler.
   */
  on(eventName: string, handler: EventManagerHandler, options: EventHandlerOptions = {}) {
    this.handlers.set(eventName, handler);
    this.handlerOptions.set(eventName, options);
    const registrations = this.registrations.get(eventName) ?? [];
    registrations.push({ handler, options });
    registrations.sort(
      (left, right) => (right.options.priority ?? 0) - (left.options.priority ?? 0),
    );
    this.registrations.set(eventName, registrations);
  }

  /**
   * Unregisters one event handler.
   */
  off(eventName: string, handler: EventManagerHandler) {
    if (this.handlers.get(eventName) === handler) {
      this.handlers.delete(eventName);
      this.handlerOptions.delete(eventName);
    }
    const registrations = this.registrations
      .get(eventName)
      ?.filter((entry) => entry.handler !== handler);
    if (registrations?.length) {
      this.registrations.set(eventName, registrations);
    } else {
      this.registrations.delete(eventName);
    }
  }

  /** Dispatches handlers with mjolnir's element bubbling and same-root priority semantics. */
  dispatch(eventName: string, event: ReturnType<typeof createGestureEvent>, target = this.element) {
    const registrations = this.registrations.get(eventName) ?? [];
    const eventSources: ('root' | HTMLElement)[] = [];
    let currentElement: HTMLElement | null = target;
    while (currentElement && currentElement !== this.element) {
      eventSources.push(currentElement);
      currentElement = currentElement.parentElement;
    }
    eventSources.push('root');

    for (const eventSource of eventSources) {
      for (const registration of registrations) {
        if ((registration.options.srcElement ?? 'root') !== eventSource) {
          continue;
        }
        registration.handler(event);
        if (event.stopImmediatePropagation.mock.calls.length > 0) {
          return;
        }
      }
      if (event.stopPropagation.mock.calls.length > 0) {
        return;
      }
    }
  }
}

/**
 * Returns a minimal PickingInfo payload for the time-measure widget tests.
 */
function createPickingInfo(timeMs: number): PickingInfo {
  return {
    coordinate: [timeMs, 0, 0],
    viewport: createViewport(),
  } as PickingInfo;
}

/** Returns the shared test viewport used for synchronous gesture interception. */
function createViewport(): Viewport {
  return {
    id: 'main',
    x: 0,
    project: ([x]: number[]) => [x, 0],
    unproject: ([x]: number[]) => [x, 0],
    containsPixel: ({ x, y }: { x: number; y: number }) =>
      x >= 0 && x <= 1000 && y >= 0 && y <= 1000,
  } as unknown as Viewport;
}

/**
 * Returns a minimal left-click gesture event carrying a keyboard modifier state.
 */
function createGestureEvent(
  keyState: Partial<
    Pick<MouseEvent, 'button' | 'buttons' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
  > = {},
  position = { x: 0, y: 0 },
) {
  return {
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
    stopPropagation: vi.fn(),
    srcEvent: {
      button: 0,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      ...keyState,
    },
    center: position,
    offsetCenter: position,
  };
}

/**
 * Renders one time-measure widget and wires it to a fake event manager.
 */
function renderWidget({
  eventRoot = 'wrapper',
  placement = 'top-left',
}: {
  eventRoot?: 'canvas' | 'wrapper';
  placement?: WidgetPlacement;
} = {}) {
  const canvas = document.createElement('canvas');
  const eventRootElement = eventRoot === 'canvas' ? canvas : document.createElement('div');
  if (eventRootElement !== canvas) {
    eventRootElement.appendChild(canvas);
  }
  const eventManager = new TestEventManager(eventRootElement);
  const onRangeChange = vi.fn<(range: { startTimeMs: number; endTimeMs: number } | null) => void>();
  const onActivate = vi.fn();
  const onDeactivate = vi.fn();
  const onSelectionChange = vi.fn();
  const widget = new TimeMeasureWidget({
    placement,
    eventViewId: 'main',
    projectionViewId: 'main',
    onRangeChange,
    onActivate,
    onDeactivate,
    onSelectionChange,
  });
  const viewport = createViewport();
  const deck = {
    eventManager,
    getCanvas: () => canvas,
    isInitialized: true,
    getViewports: () => [viewport],
  } as unknown as { eventManager: EventManager };
  (widget as unknown as { deck: typeof deck }).deck = deck;
  const root = widget.onAdd({ deck: deck as never, viewId: null }) as HTMLDivElement;
  widget.onRenderHTML(root);
  document.body.appendChild(root);

  return {
    canvas,
    eventManager,
    onActivate,
    onDeactivate,
    onRangeChange,
    onSelectionChange,
    root,
    widget,
    cleanup() {
      widget.onRemove();
      root.remove();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('TimeMeasureWidget', () => {
  it('renders a styled trigger tooltip instead of a native title', () => {
    const { root, cleanup } = renderWidget();
    const button = root.querySelector('button');

    expect(TimeMeasureWidget.defaultProps.commandId).toBe(TRACEVIS_TIME_MEASURE_COMMAND_ID);
    expect(button?.getAttribute('aria-label')).toBe('Measure time');
    expect(button?.hasAttribute('title')).toBe(false);
    expect(
      root.querySelector('.deck-widget-tooltip-anchor')?.getAttribute('data-tooltip-placement'),
    ).toBe('right');
    expect(root.querySelector('[role="tooltip"]')?.textContent).toContain('Measure time');

    cleanup();
  });

  it('positions the tooltip toward the deck when the widget is right-aligned', () => {
    const { root, cleanup } = renderWidget({ placement: 'top-right' });

    expect(
      root.querySelector('.deck-widget-tooltip-anchor')?.getAttribute('data-tooltip-placement'),
    ).toBe('left');

    cleanup();
  });

  it('accepts caller-owned tooltip HTML and command wiring', () => {
    const onActivate = vi.fn();
    const widget = new TimeMeasureWidget({
      commandId: 'test.time-measure.external',
      eventViewId: 'main',
      onActivate,
      renderTooltipHTML: () => '<span>Measure from caller <kbd>M</kbd></span>',
    });
    const eventManager = new TestEventManager();
    const deck = {
      eventManager,
      getCanvas: () => document.createElement('canvas'),
    } as unknown as { eventManager: EventManager };
    const root = widget.onAdd({ deck: deck as never, viewId: null }) as HTMLDivElement;
    document.body.appendChild(root);
    widget.onRenderHTML(root);

    expect(root.querySelector('[role="tooltip"]')?.innerHTML).toContain('<kbd>M</kbd>');

    commandManager.registerCommand({
      id: widget.commandId,
      do: () => TimeMeasureWidget.performAction({ widget }),
    });
    commandManager.executeCommand('test.time-measure.external');

    expect(onActivate).toHaveBeenCalledTimes(1);

    widget.onRemove();
    root.remove();
  });

  it('keeps the selected time range when Shift is pressed with Command', async () => {
    const { eventManager, onRangeChange, root, widget, cleanup } = renderWidget();
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
      widget.onClick(createPickingInfo(10), createGestureEvent() as never);
      widget.onClick(createPickingInfo(25), createGestureEvent() as never);
    });

    expect(onRangeChange).toHaveBeenLastCalledWith({ startTimeMs: 10, endTimeMs: 25 });
    const rangeChangeCallCount = onRangeChange.mock.calls.length;

    const keydownHandler = eventManager.handlers.get('keydown');
    expect(keydownHandler).toBeDefined();

    await act(async () => {
      keydownHandler?.({
        srcEvent: new KeyboardEvent('keydown', {
          key: 'Shift',
          metaKey: true,
        }),
      });
    });

    expect(onRangeChange).toHaveBeenCalledTimes(rangeChangeCallCount);
    expect(onRangeChange).toHaveBeenLastCalledWith({ startTimeMs: 10, endTimeMs: 25 });

    cleanup();
  });

  it('uses neutral colors while selecting and after completing the range', async () => {
    const { root, widget, cleanup } = renderWidget();
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
    });
    widget.onRenderHTML(root);

    const selectingIcon = root.querySelector('.deck-widget-icon');
    if (!(selectingIcon instanceof HTMLDivElement)) {
      throw new Error('Missing time-measure widget icon while selecting');
    }
    expect(selectingIcon.getAttribute('style') || '').toContain('#4b5563');

    await act(async () => {
      widget.onClick(createPickingInfo(10), createGestureEvent() as never);
      widget.onClick(createPickingInfo(25), createGestureEvent() as never);
    });
    widget.onRenderHTML(root);

    const selectedIcon = root.querySelector('.deck-widget-icon');
    if (!(selectedIcon instanceof HTMLDivElement)) {
      throw new Error('Missing time-measure widget icon after selection');
    }
    expect(selectedIcon.getAttribute('style') || '').toContain('#000000');

    cleanup();
  });

  it('remeasures by dragging either completed range boundary', async () => {
    const { onRangeChange, root, widget, cleanup } = renderWidget();
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
      widget.onClick(createPickingInfo(100), createGestureEvent() as never);
      widget.onClick(createPickingInfo(250), createGestureEvent() as never);
      onRangeChange.mockClear();
      widget.onDragStart(createPickingInfo(100), createGestureEvent() as never);
      widget.onDrag(createPickingInfo(125), createGestureEvent({}, { x: 125, y: 0 }) as never);
      expect(onRangeChange).not.toHaveBeenCalled();
      widget.onDragEnd(createPickingInfo(125), createGestureEvent({}, { x: 125, y: 0 }) as never);
    });

    expect(onRangeChange).toHaveBeenLastCalledWith({ startTimeMs: 125, endTimeMs: 250 });

    await act(async () => {
      widget.onDragStart(createPickingInfo(250), createGestureEvent() as never);
      widget.onDrag(createPickingInfo(300), createGestureEvent({}, { x: 300, y: 0 }) as never);
      widget.onDragEnd(createPickingInfo(300), createGestureEvent({}, { x: 300, y: 0 }) as never);
    });

    expect(onRangeChange).toHaveBeenLastCalledWith({ startTimeMs: 125, endTimeMs: 300 });

    cleanup();
  });

  it('projects the current drag position when asynchronous picking reuses pointer-down data', async () => {
    const { onRangeChange, onSelectionChange, root, widget, cleanup } = renderWidget();
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
      widget.onClick(createPickingInfo(100), createGestureEvent() as never);
      widget.onClick(createPickingInfo(250), createGestureEvent() as never);
    });

    const pointerDownPickingInfo = createPickingInfo(100);
    widget.onDragStart(pointerDownPickingInfo, createGestureEvent() as never);
    widget.onDrag(pointerDownPickingInfo, createGestureEvent({}, { x: 125, y: 0 }) as never);

    expect(onSelectionChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ adjustingBoundary: 'start', cursorTimeMs: 125 }),
    );

    widget.onDragEnd(pointerDownPickingInfo, createGestureEvent({}, { x: 160, y: 0 }) as never);

    expect(onRangeChange).toHaveBeenLastCalledWith({ startTimeMs: 160, endTimeMs: 250 });

    cleanup();
  });

  it('uses current gesture positions for Shift-drag selection with reused picking data', () => {
    const { onRangeChange, widget, cleanup } = renderWidget();
    const pointerDownPickingInfo = createPickingInfo(100);

    widget.onDragStart(
      pointerDownPickingInfo,
      createGestureEvent({ shiftKey: true }, { x: 100, y: 0 }) as never,
    );
    widget.onDrag(pointerDownPickingInfo, createGestureEvent({}, { x: 175, y: 0 }) as never);
    widget.onDragEnd(pointerDownPickingInfo, createGestureEvent({}, { x: 225, y: 0 }) as never);

    expect(onRangeChange).toHaveBeenLastCalledWith({ startTimeMs: 100, endTimeMs: 225 });

    cleanup();
  });

  it('falls back from offset position to gesture center and then current picking data', async () => {
    const { onRangeChange, onSelectionChange, root, widget, cleanup } = renderWidget();
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
      widget.onClick(createPickingInfo(100), createGestureEvent() as never);
      widget.onClick(createPickingInfo(250), createGestureEvent() as never);
    });

    widget.onDragStart(createPickingInfo(100), createGestureEvent() as never);

    const centerOnlyEvent = createGestureEvent({}, { x: 125, y: 0 });
    delete (centerOnlyEvent as Partial<typeof centerOnlyEvent>).offsetCenter;
    widget.onDrag(createPickingInfo(100), centerOnlyEvent as never);

    expect(onSelectionChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ adjustingBoundary: 'start', cursorTimeMs: 125 }),
    );

    const pickingOnlyEvent = createGestureEvent();
    delete (pickingOnlyEvent as Partial<typeof pickingOnlyEvent>).offsetCenter;
    delete (pickingOnlyEvent as Partial<typeof pickingOnlyEvent>).center;
    widget.onDragEnd(createPickingInfo(160), pickingOnlyEvent as never);

    expect(onRangeChange).toHaveBeenLastCalledWith({ startTimeMs: 160, endTimeMs: 250 });

    cleanup();
  });

  it('highlights completed boundaries on hover and exposes the resize cursor mode', async () => {
    const { onActivate, onDeactivate, onSelectionChange, root, widget, cleanup } = renderWidget();
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
      widget.onClick(createPickingInfo(100), createGestureEvent() as never);
      widget.onClick(createPickingInfo(250), createGestureEvent() as never);
    });
    onActivate.mockClear();
    onDeactivate.mockClear();
    onSelectionChange.mockClear();

    widget.onHover(createPickingInfo(102), createGestureEvent() as never);

    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ hoveredBoundary: 'start', adjustingBoundary: null }),
    );

    widget.onHover(createPickingInfo(180), createGestureEvent() as never);

    expect(onDeactivate).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ hoveredBoundary: null, adjustingBoundary: null }),
    );

    cleanup();
  });

  it('consumes measurement drag gestures before the pan controller', async () => {
    const { eventManager, root, widget, cleanup } = renderWidget();
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
      widget.onClick(createPickingInfo(100), createGestureEvent() as never);
      widget.onClick(createPickingInfo(250), createGestureEvent() as never);
    });

    const panStartEvent = createGestureEvent();
    panStartEvent.offsetCenter = { x: 100, y: 100 };
    eventManager.handlers.get('panstart')?.(panStartEvent);

    expect(eventManager.handlerOptions.get('panstart')?.priority).toBeGreaterThan(0);
    expect(eventManager.handlerOptions.get('panstart')?.srcElement).toBeInstanceOf(
      HTMLCanvasElement,
    );
    expect(panStartEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(panStartEvent.stopImmediatePropagation).toHaveBeenCalledTimes(1);
    expect(panStartEvent.stopPropagation).toHaveBeenCalledTimes(1);

    const dragEvent = createGestureEvent({}, { x: 125, y: 0 });
    const dragEndEvent = createGestureEvent({}, { x: 125, y: 0 });
    widget.onDrag(createPickingInfo(125), dragEvent as never);
    widget.onDragEnd(createPickingInfo(125), dragEndEvent as never);

    for (const event of [dragEvent, dragEndEvent]) {
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    }

    cleanup();
  });

  it('stops same-root pan controllers when a standalone canvas is the event root', async () => {
    const { canvas, eventManager, onRangeChange, root, widget, cleanup } = renderWidget({
      eventRoot: 'canvas',
    });
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
      widget.onClick(createPickingInfo(100), createGestureEvent() as never);
      widget.onClick(createPickingInfo(250), createGestureEvent() as never);
    });

    expect(eventManager.handlerOptions.get('panstart')?.srcElement).toBe('root');

    const controllerPanStart = vi.fn();
    eventManager.on('panstart', controllerPanStart);
    const panStartEvent = createGestureEvent({}, { x: 100, y: 100 });
    eventManager.dispatch('panstart', panStartEvent, canvas);

    expect(panStartEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(panStartEvent.stopImmediatePropagation).toHaveBeenCalledTimes(1);
    expect(controllerPanStart).not.toHaveBeenCalled();

    const pointerDownPickingInfo = createPickingInfo(100);
    widget.onDrag(pointerDownPickingInfo, createGestureEvent({}, { x: 140, y: 100 }) as never);
    widget.onDragEnd(pointerDownPickingInfo, createGestureEvent({}, { x: 140, y: 100 }) as never);

    expect(onRangeChange).toHaveBeenLastCalledWith({ startTimeMs: 140, endTimeMs: 250 });

    cleanup();
  });

  it.each([
    { description: 'right mouse button', pointerState: { button: 2 }, rightButton: false },
    {
      description: 'right-button pointer-move mask',
      pointerState: { buttons: 2 },
      rightButton: false,
    },
    { description: 'normalized right-button gesture', pointerState: {}, rightButton: true },
  ])(
    'preserves host pan gestures started with the $description',
    async ({ pointerState, rightButton }) => {
      const { canvas, eventManager, onSelectionChange, root, widget, cleanup } = renderWidget();
      const button = root.querySelector('button');
      if (!(button instanceof HTMLButtonElement)) {
        throw new Error('Missing time-measure widget button');
      }

      await act(async () => {
        button.click();
        widget.onClick(createPickingInfo(100), createGestureEvent() as never);
        widget.onClick(createPickingInfo(250), createGestureEvent() as never);
      });
      onSelectionChange.mockClear();

      const controllerPanStart = vi.fn();
      eventManager.on('panstart', controllerPanStart);
      const panStartEvent = Object.assign(createGestureEvent(pointerState, { x: 100, y: 100 }), {
        rightButton,
      });
      eventManager.dispatch('panstart', panStartEvent, canvas);

      expect(controllerPanStart).toHaveBeenCalledTimes(1);
      expect(panStartEvent.preventDefault).not.toHaveBeenCalled();
      expect(panStartEvent.stopImmediatePropagation).not.toHaveBeenCalled();
      expect(onSelectionChange).not.toHaveBeenCalled();

      cleanup();
    },
  );

  it('restores the completed range when boundary adjustment is cancelled', async () => {
    const { eventManager, onRangeChange, root, widget, cleanup } = renderWidget();
    const button = root.querySelector('button');
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error('Missing time-measure widget button');
    }

    await act(async () => {
      button.click();
      widget.onClick(createPickingInfo(100), createGestureEvent() as never);
      widget.onClick(createPickingInfo(250), createGestureEvent() as never);
      onRangeChange.mockClear();
      widget.onDragStart(createPickingInfo(250), createGestureEvent() as never);
      widget.onDrag(createPickingInfo(300), createGestureEvent({}, { x: 300, y: 0 }) as never);
      eventManager.handlers.get('keydown')?.({
        srcEvent: new KeyboardEvent('keydown', { key: 'Escape' }),
      });
    });

    expect(onRangeChange).not.toHaveBeenCalled();

    cleanup();
  });
});

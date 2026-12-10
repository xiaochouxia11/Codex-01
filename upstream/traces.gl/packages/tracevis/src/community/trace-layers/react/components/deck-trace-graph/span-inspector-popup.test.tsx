import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX } from './cards/trace-span-card/trace-span-card-types';
import { SpanInspectorPopup } from './span-inspector-popup';
import { SPAN_INSPECTOR_DEFAULT_WIDTH_PX } from './span-inspector-popup-utils';

import type { Root } from 'react-dom/client';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

/** Options used to mount the floating or anchored inspector test harness. */
type SpanInspectorPopupHarnessProps = {
  /** Whether the test child supplies its own scroll container. */
  contentOwnsScrolling?: boolean;
  /** Explicit full workspace, independent of the inspector wrapper width. */
  sidebarLayoutElement?: HTMLElement | null;
  /** Optional containing trace-pane width used to exercise sidebar width clamping. */
  layoutWidthPx?: number;
  /** Optional close callback exposed by the inspector header. */
  onClose?: () => void;
  /** Optional presentation callback exposed by the inspector header. */
  onPresentationChange?: (presentation: 'overlay' | 'sidebar') => void;
  /** Optional inspector presentation used to exercise sidebar-specific resizing. */
  presentation?: 'overlay' | 'sidebar';
};

/**
 * Host the popup with local resize state so tests can exercise the full interaction lifecycle.
 */
function SpanInspectorPopupHarness({
  contentOwnsScrolling,
  sidebarLayoutElement,
  layoutWidthPx,
  onClose,
  onPresentationChange,
  presentation,
}: SpanInspectorPopupHarnessProps) {
  const [widthPx, setWidthPx] = useState(SPAN_INSPECTOR_DEFAULT_WIDTH_PX);
  const [tabBodyHeightPx, setTabBodyHeightPx] = useState(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX);

  const popup = (
    <SpanInspectorPopup
      contentOwnsScrolling={contentOwnsScrolling}
      sidebarLayoutElement={sidebarLayoutElement}
      presentation={presentation}
      widthPx={widthPx}
      onWidthChange={setWidthPx}
      tabBodyHeightPx={tabBodyHeightPx}
      onTabBodyHeightChange={setTabBodyHeightPx}
      onClose={onClose}
      onPresentationChange={onPresentationChange}
    >
      <div className="px-2 py-1">
        <div data-testid="span-inspector-width">{widthPx}</div>
        <div data-testid="span-inspector-tab-body-height">{tabBodyHeightPx}</div>
      </div>
    </SpanInspectorPopup>
  );

  return presentation === 'sidebar' ? (
    <div
      ref={(layout) => {
        if (layout && layoutWidthPx != null) {
          Object.defineProperty(layout, 'getBoundingClientRect', {
            configurable: true,
            value: () => ({ width: layoutWidthPx }),
          });
        }
      }}
    >
      <aside>{popup}</aside>
    </div>
  ) : (
    popup
  );
}

/**
 * Render the popup harness into a detached happy-dom root.
 */
function renderSpanInspectorPopup(options: SpanInspectorPopupHarnessProps = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(<SpanInspectorPopupHarness {...options} />);
  });
}

/**
 * Return the rendered popup shell.
 */
function getSpanInspectorPopup(): HTMLDivElement {
  const popup = document.querySelector('[data-testid="span-inspector-popup"]');
  if (!(popup instanceof HTMLDivElement)) {
    throw new Error('Expected Span Inspector popup');
  }
  return popup;
}

/**
 * Return the rendered resize handle.
 */
function getSpanInspectorResizeHandle(): HTMLButtonElement {
  const handle = document.querySelector(
    '[data-testid="span-inspector-resize-handle"], [data-testid="span-inspector-sidebar-resize-handle"]',
  );
  if (!(handle instanceof HTMLButtonElement)) {
    throw new Error('Expected Span Inspector resize handle');
  }
  return handle;
}

/**
 * Return the rendered close button.
 */
function getSpanInspectorCloseButton(): HTMLButtonElement {
  const button = document.querySelector('[data-testid="span-inspector-close"]');
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('Expected Span Inspector close button');
  }
  return button;
}

/** Return the rendered presentation toggle. */
function getSpanInspectorPresentationToggle(): HTMLButtonElement {
  const button = document.querySelector('[data-testid="span-inspector-presentation-toggle"]');
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('Expected Span Inspector presentation toggle');
  }
  return button;
}

/**
 * Read the current tab-body height exposed by the harness.
 */
function getRenderedTabBodyHeightPx(): number {
  const value = document.querySelector(
    '[data-testid="span-inspector-tab-body-height"]',
  )?.textContent;
  if (!value) {
    throw new Error('Expected rendered tab-body height');
  }
  return Number(value);
}

/**
 * Read the current popup width exposed by the harness.
 */
function getRenderedWidthPx(): number {
  const value = document.querySelector('[data-testid="span-inspector-width"]')?.textContent;
  if (!value) {
    throw new Error('Expected rendered popup width');
  }
  return Number(value);
}

/**
 * Stub the popup bounds so resize clamping is deterministic during tests.
 */
function setSpanInspectorPopupRect(fixedHeightPx: number, bottomPx: number, rightPx = 980) {
  const popup = getSpanInspectorPopup();
  Object.defineProperty(popup, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      width: getRenderedWidthPx(),
      height: getRenderedTabBodyHeightPx() + fixedHeightPx,
      bottom: bottomPx,
      right: rightPx,
    }),
  });
}

/**
 * Drive one pointer-based resize interaction on the popup handle.
 */
async function dragResizeHandle(
  startClientX: number,
  startClientY: number,
  nextClientX: number,
  nextClientY: number,
) {
  const PointerEventCtor = window.PointerEvent ?? window.MouseEvent;
  const handle = getSpanInspectorResizeHandle();

  flushSync(() => {
    handle.dispatchEvent(
      new PointerEventCtor('pointerdown', {
        bubbles: true,
        clientX: startClientX,
        clientY: startClientY,
      }),
    );
  });
  await Promise.resolve();

  flushSync(() => {
    window.dispatchEvent(
      new PointerEventCtor('pointermove', {
        bubbles: true,
        clientX: nextClientX,
        clientY: nextClientY,
      }),
    );
    window.dispatchEvent(
      new PointerEventCtor('pointerup', {
        bubbles: true,
        clientX: nextClientX,
        clientY: nextClientY,
      }),
    );
  });
  await Promise.resolve();
}

/**
 * Start a resize interaction without ending it.
 */
async function startResizeHandleDrag(startClientX: number, startClientY: number) {
  const PointerEventCtor = window.PointerEvent ?? window.MouseEvent;
  const handle = getSpanInspectorResizeHandle();

  flushSync(() => {
    handle.dispatchEvent(
      new PointerEventCtor('pointerdown', {
        bubbles: true,
        clientX: startClientX,
        clientY: startClientY,
      }),
    );
  });
  await Promise.resolve();
}

/**
 * Dispatch one global resize pointer move.
 */
async function moveResizePointer(nextClientX: number, nextClientY: number) {
  const PointerEventCtor = window.PointerEvent ?? window.MouseEvent;

  flushSync(() => {
    window.dispatchEvent(
      new PointerEventCtor('pointermove', {
        bubbles: true,
        clientX: nextClientX,
        clientY: nextClientY,
      }),
    );
  });
  await Promise.resolve();
}

afterEach(() => {
  flushSync(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
});

describe('SpanInspectorPopup', () => {
  it('renders the visible title and keeps the default tab-body height before resizing', () => {
    renderSpanInspectorPopup();

    const popup = getSpanInspectorPopup();
    const header = document.querySelector('[data-testid="span-inspector-header"]');
    expect(popup.textContent).toContain('Span Inspector');
    expect(popup.className).toContain('bg-background');
    expect(popup.className).toContain('shadow-xl');
    expect(header?.className).toContain('bg-background');
    expect(header?.className).toContain('min-h-9');
    expect(header?.className).toContain('py-1');
    expect(header?.className).not.toContain('pl-3');
    expect(header?.className).not.toContain('bg-card');
    expect(header?.className).not.toContain('min-h-8');
    expect(header?.className).not.toContain('py-1.5');
    expect(getRenderedWidthPx()).toBe(SPAN_INSPECTOR_DEFAULT_WIDTH_PX);
    expect(getRenderedTabBodyHeightPx()).toBe(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX);
  });

  it('styles the resize grip with theme-aware foreground and accent colors', () => {
    renderSpanInspectorPopup();

    const handle = getSpanInspectorResizeHandle();
    expect(handle.className).toContain('text-muted-foreground');
    expect(handle.className).toContain('hover:text-foreground');
    expect(handle.className).toContain('hover:bg-accent');
    expect(handle.className).not.toContain('text-white');
  });

  it('uses a full-height draggable divider instead of a header grip in sidebar mode', () => {
    renderSpanInspectorPopup({ presentation: 'sidebar' });

    const popup = getSpanInspectorPopup();
    const divider = getSpanInspectorResizeHandle();

    expect(popup.className).toContain('h-full');
    expect(popup.className).toContain('bg-background');
    expect(divider.dataset.testid).toBe('span-inspector-sidebar-resize-handle');
    expect(divider.className).toContain('tracevis-panel-resize-handle');
    expect(divider.hasAttribute('data-resize-docked')).toBe(true);
    expect(document.querySelector('[data-testid="span-inspector-resize-handle"]')).toBeNull();
    expect(divider.parentElement).toBe(popup);
  });

  it('resizes sidebar width without changing its tab-body height', async () => {
    renderSpanInspectorPopup({ presentation: 'sidebar' });
    setSpanInspectorPopupRect(64, 900);

    await dragResizeHandle(260, 220, 200, 150);

    expect(getRenderedWidthPx()).toBe(580);
    expect(getRenderedTabBodyHeightPx()).toBe(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX);
  });

  it('resizes the sidebar from the keyboard without changing its tab-body height', () => {
    renderSpanInspectorPopup({ presentation: 'sidebar' });
    const divider = getSpanInspectorResizeHandle();

    expect(divider.getAttribute('aria-keyshortcuts')).toBe(
      'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight',
    );

    flushSync(() => {
      divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    });
    expect(getRenderedWidthPx()).toBe(SPAN_INSPECTOR_DEFAULT_WIDTH_PX + 16);

    flushSync(() => {
      divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' }));
    });
    expect(getRenderedTabBodyHeightPx()).toBe(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX);
  });

  it('uses the explicit workspace instead of recursively shrinking against an inspector wrapper', () => {
    const workspace = document.createElement('div');
    vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue({ width: 1600 } as DOMRect);
    renderSpanInspectorPopup({
      presentation: 'sidebar',
      layoutWidthPx: SPAN_INSPECTOR_DEFAULT_WIDTH_PX,
      sidebarLayoutElement: workspace,
    });
    expect(getSpanInspectorPopup().style.width).toBe(`${SPAN_INSPECTOR_DEFAULT_WIDTH_PX}px`);
    for (let i = 0; i < 3; i += 1) {
      flushSync(() => window.dispatchEvent(new Event('resize')));
    }
    expect(getSpanInspectorPopup().style.width).toBe(`${SPAN_INSPECTOR_DEFAULT_WIDTH_PX}px`);
  });

  it.each([false, true])(
    'supports docked scrolling with child ownership %s',
    (contentOwnsScrolling) => {
      renderSpanInspectorPopup({ presentation: 'sidebar', contentOwnsScrolling });
      const content = container?.querySelector('[data-testid="span-inspector-content"]');
      expect(content?.classList.contains('isolate')).toBe(true);
      expect(content?.className).toContain(
        contentOwnsScrolling ? 'overflow-hidden' : 'overflow-y-auto',
      );
    },
  );

  it.each([undefined, null])(
    'clamps sidebar width with a %s layout ref while preserving canvas space',
    async (sidebarLayoutElement) => {
      renderSpanInspectorPopup({
        presentation: 'sidebar',
        layoutWidthPx: 420,
        sidebarLayoutElement,
      });
      flushSync(() => window.dispatchEvent(new Event('resize')));

      expect(getRenderedWidthPx()).toBe(210);

      await dragResizeHandle(260, 220, 0, 150);

      expect(getRenderedWidthPx()).toBe(210);
    },
  );

  it('calls the optional close handler from the header close button', () => {
    const onClose = vi.fn();
    renderSpanInspectorPopup({ onClose });

    flushSync(() => {
      getSpanInspectorCloseButton().click();
    });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('renders the move-to-bottom action immediately before close in sidebar mode', () => {
    const onPresentationChange = vi.fn();
    renderSpanInspectorPopup({
      onClose: vi.fn(),
      onPresentationChange,
      presentation: 'sidebar',
    });

    const toggle = getSpanInspectorPresentationToggle();
    expect(toggle.getAttribute('aria-label')).toBe('Move inspector to bottom');
    expect(toggle.querySelector('.lucide-panel-bottom')).not.toBeNull();
    expect(toggle.nextElementSibling).toBe(getSpanInspectorCloseButton());

    flushSync(() => toggle.click());

    expect(onPresentationChange).toHaveBeenCalledWith('overlay');
  });

  it('renders the move-to-right action in overlay mode', () => {
    const onPresentationChange = vi.fn();
    renderSpanInspectorPopup({ onPresentationChange, presentation: 'overlay' });

    const toggle = getSpanInspectorPresentationToggle();
    expect(toggle.getAttribute('aria-label')).toBe('Move inspector to right');
    expect(toggle.querySelector('.lucide-panel-right')).not.toBeNull();

    flushSync(() => toggle.click());

    expect(onPresentationChange).toHaveBeenCalledWith('sidebar');
  });

  it('omits the presentation toggle when no callback is supplied', () => {
    renderSpanInspectorPopup({ presentation: 'sidebar' });

    expect(document.querySelector('[data-testid="span-inspector-presentation-toggle"]')).toBeNull();
  });

  it('grows the popup width and tab-body height when the resize handle is dragged up-left', async () => {
    renderSpanInspectorPopup();
    setSpanInspectorPopupRect(64, 900);

    await dragResizeHandle(260, 220, 200, 150);

    expect(getRenderedWidthPx()).toBe(580);
    expect(getRenderedTabBodyHeightPx()).toBe(186);
  });

  it('resizes both overlay dimensions with arrow keys and supports a larger shift step', () => {
    renderSpanInspectorPopup();
    setSpanInspectorPopupRect(64, 900);
    const handle = getSpanInspectorResizeHandle();

    expect(handle.getAttribute('aria-keyshortcuts')).toBe(
      'ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown',
    );

    flushSync(() => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
      handle.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp', shiftKey: true }),
      );
    });

    expect(getRenderedWidthPx()).toBe(SPAN_INSPECTOR_DEFAULT_WIDTH_PX + 16);
    expect(getRenderedTabBodyHeightPx()).toBe(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX + 48);
  });

  it('clamps the popup width and tab-body height to the supported viewport bounds', async () => {
    renderSpanInspectorPopup();
    setSpanInspectorPopupRect(64, 300, 700);

    await dragResizeHandle(260, 240, 0, 0);
    expect(getRenderedWidthPx()).toBe(688);
    expect(getRenderedTabBodyHeightPx()).toBe(224);

    await dragResizeHandle(260, 240, 800, 520);
    expect(getRenderedWidthPx()).toBe(320);
    expect(getRenderedTabBodyHeightPx()).toBe(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX);
  });

  it('stops resizing on Escape even if no pointerup reaches the popup', async () => {
    renderSpanInspectorPopup();
    setSpanInspectorPopupRect(64, 900);

    await startResizeHandleDrag(260, 220);

    flushSync(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    await moveResizePointer(200, 150);

    expect(getRenderedWidthPx()).toBe(SPAN_INSPECTOR_DEFAULT_WIDTH_PX);
    expect(getRenderedTabBodyHeightPx()).toBe(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX);
  });

  it('stops resizing from capture-phase pointerup before propagation can be stopped', async () => {
    renderSpanInspectorPopup();
    setSpanInspectorPopupRect(64, 900);
    const PointerEventCtor = window.PointerEvent ?? window.MouseEvent;
    const handle = getSpanInspectorResizeHandle();
    const stopPointerUp = (event: PointerEvent | MouseEvent) => {
      event.stopImmediatePropagation();
    };

    await startResizeHandleDrag(260, 220);
    handle.addEventListener('pointerup', stopPointerUp);
    flushSync(() => {
      handle.dispatchEvent(
        new PointerEventCtor('pointerup', {
          bubbles: true,
          clientX: 260,
          clientY: 220,
        }),
      );
    });
    handle.removeEventListener('pointerup', stopPointerUp);
    await moveResizePointer(200, 150);

    expect(getRenderedWidthPx()).toBe(SPAN_INSPECTOR_DEFAULT_WIDTH_PX);
    expect(getRenderedTabBodyHeightPx()).toBe(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX);
  });
});

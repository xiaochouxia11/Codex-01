import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PanelBottomIcon, PanelRightIcon } from 'lucide-react';

import { TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX } from './cards/trace-span-card/trace-span-card-types';
import {
  clampSpanInspectorTabBodyHeightPx,
  clampSpanInspectorWidthPx,
  getSpanInspectorMaxTabBodyHeightPx,
  getSpanInspectorMaxWidthPx,
  SPAN_INSPECTOR_DEFAULT_WIDTH_PX,
  SPAN_INSPECTOR_MIN_WIDTH_PX,
} from './span-inspector-popup-utils';
import { Button } from '../ui';
import { PanelResizeHandle } from '../panel-resize-handle';

import type { SpanInspectorPresentation } from './span-inspector-popup-utils';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';

const SPAN_INSPECTOR_KEYBOARD_RESIZE_STEP_PX = 16;
const SPAN_INSPECTOR_KEYBOARD_RESIZE_LARGE_STEP_PX = 48;

/**
 * Props for the pinned Span Inspector shell.
 */
export type SpanInspectorPopupProps = {
  /** Whether the inspector floats over the trace or fills an anchored right sidebar. */
  presentation?: SpanInspectorPresentation;
  /** Full layout containing both the canvas and sidebar; excludes inspector-sized wrappers. */
  sidebarLayoutElement?: HTMLElement | null;
  /** Changes whether the inspector floats over the trace or fills the right sidebar. */
  onPresentationChange?: (presentation: SpanInspectorPresentation) => void;
  /** Current popup width in pixels. */
  widthPx: number;
  /** Callback used to persist the current session-scoped popup width. */
  onWidthChange: (nextWidthPx: number) => void;
  /** Current resizable tab-body height in pixels. */
  tabBodyHeightPx: number;
  /** Callback used to persist the current session-scoped tab-body height. */
  onTabBodyHeightChange: (nextTabBodyHeightPx: number) => void;
  /** Visible title shown in the popup header. Defaults to the generic span-oriented label. */
  title?: string;
  /** Optional callback invoked when the user asks to hide the popup. */
  onClose?: () => void;
  /** Accessible label for the optional close button. */
  closeLabel?: string;
  /** Inspector content rendered below the title bar. */
  children: ReactNode;
  /** Persistent links, history, and navigation below the independently scrolling content. */
  footer?: ReactNode;
  /** Opt in when children manage their own scrolling; otherwise docked content scrolls here. */
  contentOwnsScrolling?: boolean;
};

/**
 * Render the named pinned popup shell for span/block inspection.
 */
export function SpanInspectorPopup(props: SpanInspectorPopupProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    startClientX: number;
    startClientY: number;
    startWidthPx: number;
    startTabBodyHeightPx: number;
    pointerId: number | null;
  } | null>(null);
  const resizeHandleRef = useRef<HTMLButtonElement | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const isSidebar = props.presentation === 'sidebar';
  const title = props.title ?? 'Span Inspector';
  const closeLabel = props.closeLabel ?? `Close ${title}`;
  const presentationToggleLabel = isSidebar
    ? 'Move inspector to bottom'
    : 'Move inspector to right';

  const getSidebarLayout = useCallback(
    () => props.sidebarLayoutElement ?? containerRef.current?.parentElement?.parentElement,
    [props.sidebarLayoutElement],
  );

  const clampWidthPx = useCallback(
    (nextWidthPx: number) => {
      const sidebarLayoutWidthPx = isSidebar
        ? getSidebarLayout()?.getBoundingClientRect().width
        : undefined;
      const maxWidthPx =
        sidebarLayoutWidthPx != null &&
        Number.isFinite(sidebarLayoutWidthPx) &&
        sidebarLayoutWidthPx > 0
          ? Math.max(
              0,
              sidebarLayoutWidthPx -
                Math.min(SPAN_INSPECTOR_MIN_WIDTH_PX, sidebarLayoutWidthPx / 2),
            )
          : getSpanInspectorMaxWidthPx(window.innerWidth, containerRef.current);
      return clampSpanInspectorWidthPx(
        nextWidthPx,
        Math.min(SPAN_INSPECTOR_MIN_WIDTH_PX, maxWidthPx),
        maxWidthPx,
      );
    },
    [getSidebarLayout, isSidebar],
  );

  const clampTabBodyHeightPx = useCallback(
    (nextTabBodyHeightPx: number) => {
      const maxTabBodyHeightPx = getSpanInspectorMaxTabBodyHeightPx(
        window.innerHeight,
        containerRef.current,
        props.tabBodyHeightPx,
      );
      return clampSpanInspectorTabBodyHeightPx(
        nextTabBodyHeightPx,
        TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX,
        maxTabBodyHeightPx,
      );
    },
    [props.tabBodyHeightPx],
  );

  // Clamp after host/presentation changes, measuring the full layout rather than our own width.
  useLayoutEffect(() => {
    const clampedWidthPx = clampWidthPx(props.widthPx);
    if (clampedWidthPx !== props.widthPx) {
      props.onWidthChange(clampedWidthPx);
    }

    if (!isSidebar) {
      const clampedTabBodyHeightPx = clampTabBodyHeightPx(props.tabBodyHeightPx);
      if (clampedTabBodyHeightPx !== props.tabBodyHeightPx) {
        props.onTabBodyHeightChange(clampedTabBodyHeightPx);
      }
    }
  }, [
    clampTabBodyHeightPx,
    clampWidthPx,
    isSidebar,
    props.onTabBodyHeightChange,
    props.onWidthChange,
    props.tabBodyHeightPx,
    props.widthPx,
  ]);

  // Re-clamp when the viewport or containing layout resizes; disconnect listeners on host changes.
  useEffect(() => {
    const handleWindowResize = () => {
      const clampedWidthPx = clampWidthPx(props.widthPx);
      if (clampedWidthPx !== props.widthPx) {
        props.onWidthChange(clampedWidthPx);
      }

      if (!isSidebar) {
        const clampedTabBodyHeightPx = clampTabBodyHeightPx(props.tabBodyHeightPx);
        if (clampedTabBodyHeightPx !== props.tabBodyHeightPx) {
          props.onTabBodyHeightChange(clampedTabBodyHeightPx);
        }
      }
    };

    window.addEventListener('resize', handleWindowResize);
    const sidebarLayout = isSidebar ? getSidebarLayout() : null;
    const resizeObserver =
      sidebarLayout && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(handleWindowResize)
        : null;
    if (sidebarLayout) {
      resizeObserver?.observe(sidebarLayout);
    }
    return () => {
      window.removeEventListener('resize', handleWindowResize);
      resizeObserver?.disconnect();
    };
  }, [
    clampTabBodyHeightPx,
    clampWidthPx,
    getSidebarLayout,
    isSidebar,
    props.onTabBodyHeightChange,
    props.onWidthChange,
    props.tabBodyHeightPx,
    props.widthPx,
  ]);

  // Track pointer movement only during a drag and restore selection/listeners when it ends.
  useEffect(() => {
    if (!isResizing) {
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      const dragState = dragStateRef.current;
      if (!dragState) {
        return;
      }
      const deltaX = dragState.startClientX - event.clientX;
      props.onWidthChange(clampWidthPx(dragState.startWidthPx + deltaX));
      if (!isSidebar) {
        const deltaY = dragState.startClientY - event.clientY;
        props.onTabBodyHeightChange(clampTabBodyHeightPx(dragState.startTabBodyHeightPx + deltaY));
      }
    };

    const stopResizing = () => {
      const dragState = dragStateRef.current;
      if (dragState?.pointerId != null) {
        const resizeHandle = resizeHandleRef.current;
        if (resizeHandle?.hasPointerCapture?.(dragState.pointerId)) {
          resizeHandle.releasePointerCapture(dragState.pointerId);
        }
      }
      dragStateRef.current = null;
      setIsResizing(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        stopResizing();
      }
    };

    const previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove, { capture: true });
    window.addEventListener('pointerup', stopResizing, { capture: true });
    window.addEventListener('pointercancel', stopResizing, { capture: true });
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('blur', stopResizing);

    return () => {
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener('pointermove', handlePointerMove, { capture: true });
      window.removeEventListener('pointerup', stopResizing, { capture: true });
      window.removeEventListener('pointercancel', stopResizing, { capture: true });
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('blur', stopResizing);
    };
  }, [
    clampTabBodyHeightPx,
    clampWidthPx,
    isSidebar,
    isResizing,
    props.onTabBodyHeightChange,
    props.onWidthChange,
  ]);

  /**
   * Start a resize interaction from the overlay grip or anchored sidebar divider.
   */
  function handleResizeHandlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    dragStateRef.current = {
      startClientX: event.clientX,
      startClientY: event.clientY,
      startWidthPx: props.widthPx,
      startTabBodyHeightPx: props.tabBodyHeightPx,
      pointerId: event.pointerId ?? null,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setIsResizing(true);
    event.preventDefault();
    event.stopPropagation();
  }

  /** Resize the inspector from its focused handle without requiring pointer input. */
  function handleResizeHandleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const stepPx = event.shiftKey
      ? SPAN_INSPECTOR_KEYBOARD_RESIZE_LARGE_STEP_PX
      : SPAN_INSPECTOR_KEYBOARD_RESIZE_STEP_PX;

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const widthDeltaPx = event.key === 'ArrowLeft' ? stepPx : -stepPx;
      props.onWidthChange(clampWidthPx(props.widthPx + widthDeltaPx));
    } else if (!isSidebar && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const heightDeltaPx = event.key === 'ArrowUp' ? stepPx : -stepPx;
      props.onTabBodyHeightChange(clampTabBodyHeightPx(props.tabBodyHeightPx + heightDeltaPx));
    } else {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div
      ref={containerRef}
      data-tracevis-component="span-inspector-popup"
      data-testid="span-inspector-popup"
      data-presentation={isSidebar ? 'sidebar' : 'overlay'}
      className={
        isSidebar
          ? 'relative flex h-full min-h-0 min-w-0 flex-col overflow-visible border-l border-border bg-background text-foreground pointer-events-auto'
          : 'relative isolate overflow-hidden rounded-md border border-border bg-background text-foreground shadow-xl pointer-events-auto'
      }
      style={{ width: `${props.widthPx || SPAN_INSPECTOR_DEFAULT_WIDTH_PX}px` }}
    >
      {isSidebar ? (
        <PanelResizeHandle
          ref={resizeHandleRef}
          docked
          active={isResizing}
          type="button"
          data-testid="span-inspector-sidebar-resize-handle"
          aria-label={`Resize ${title}`}
          aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight"
          onPointerDown={handleResizeHandlePointerDown}
          onKeyDown={handleResizeHandleKeyDown}
          onLostPointerCapture={() => {
            dragStateRef.current = null;
            setIsResizing(false);
          }}
        />
      ) : null}
      <div
        data-tracevis-component="span-inspector-header"
        data-testid="span-inspector-header"
        className={`relative flex min-h-9 shrink-0 items-center border-b border-border bg-background px-3 py-1 ${
          props.onPresentationChange && props.onClose ? 'pr-16' : 'pr-9'
        } ${isSidebar ? 'pl-9' : 'pl-10'}`}
      >
        <div className="text-xs font-semibold text-muted-foreground">{title}</div>
        {!isSidebar ? (
          <button
            ref={resizeHandleRef}
            type="button"
            data-testid="span-inspector-resize-handle"
            aria-label={`Resize ${title}`}
            aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown"
            onPointerDown={handleResizeHandlePointerDown}
            onKeyDown={handleResizeHandleKeyDown}
            onLostPointerCapture={() => {
              dragStateRef.current = null;
              setIsResizing(false);
            }}
            className={`absolute left-0.5 top-0.5 flex h-5 w-5 appearance-none items-start justify-start rounded-br-sm border-0 bg-transparent p-0 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
              isResizing
                ? 'cursor-nwse-resize bg-accent text-foreground'
                : 'cursor-nwse-resize hover:bg-accent'
            }`}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 12 12"
              className="ml-0.5 mt-0.5 h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="1.35"
            >
              <path d="M11 1L4 8" className="opacity-80" />
              <path d="M8 1L4 5" className="opacity-65" />
              <path d="M5 1L4 2" className="opacity-50" />
            </svg>
          </button>
        ) : null}
        {props.onPresentationChange ? (
          <Button
            type="button"
            aria-label={presentationToggleLabel}
            data-testid="span-inspector-presentation-toggle"
            title={presentationToggleLabel}
            onClick={(event) => {
              event.stopPropagation();
              props.onPresentationChange?.(isSidebar ? 'overlay' : 'sidebar');
            }}
            onPointerDown={(event) => event.stopPropagation()}
            variant="ghost"
            size="icon-sm"
            className={`absolute top-1.5 ${props.onClose ? 'right-7' : 'right-1.5'}`}
          >
            {isSidebar ? (
              <PanelBottomIcon aria-hidden="true" className="h-3.5 w-3.5" />
            ) : (
              <PanelRightIcon aria-hidden="true" className="h-3.5 w-3.5" />
            )}
          </Button>
        ) : null}
        {props.onClose && (
          <Button
            type="button"
            aria-label={closeLabel}
            data-testid="span-inspector-close"
            onClick={(event) => {
              event.stopPropagation();
              props.onClose?.();
            }}
            onPointerDown={(event) => event.stopPropagation()}
            className="absolute right-1.5 top-1.5"
            size="icon-sm"
            variant="ghost"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 12 12"
              className="h-3 w-3"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="1.6"
            >
              <path d="M3 3l6 6" />
              <path d="M9 3L3 9" />
            </svg>
          </Button>
        )}
      </div>
      {isSidebar ? (
        <div
          data-testid="span-inspector-content"
          // Contain sticky table header stacking so it cannot cover the sibling resize handle.
          className={`isolate flex min-h-0 min-w-0 flex-1 flex-col ${props.contentOwnsScrolling ? 'overflow-hidden' : 'overflow-x-hidden overflow-y-auto'}`}
        >
          {props.children}
        </div>
      ) : (
        props.children
      )}
      {props.footer ? (
        <div data-testid="span-inspector-footer" className="shrink-0">
          {props.footer}
        </div>
      ) : null}
    </div>
  );
}

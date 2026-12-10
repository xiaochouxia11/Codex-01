/** @jsxImportSource preact */
import { Widget } from '@deck.gl/core';
import { LightTheme } from '@deck.gl/widgets';
import { render } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { WidgetTooltip } from '../../../../panels';

import type { TracePreparedGraphScene, TraceProcessRowAction } from '../../../trace';
import type { Viewport, WidgetProps } from '@deck.gl/core';
import type { JSX } from 'preact';

/** Stable deck.gl widget id for process-row actions. */
export const TRACE_PROCESS_ROW_ACTION_WIDGET_ID = 'tracevis-process-row-actions';
const EMPTY_TRACE_PROCESS_ROW_ACTIONS: readonly TraceProcessRowAction[] = [];

/** Metadata required to summarize and restore one trace process row. */
export type TraceProcessVisibilityRow = {
  /** Stable process identity used by graph visibility state. */
  readonly processId: string;
  /** Human-readable process label displayed in the hidden-process tray. */
  readonly name: string;
};

/** App-owned process visibility state rendered by the process-row action widget. */
export type TraceProcessVisibilityControls = {
  /** Canonical processes in their current visual order. */
  readonly processes: readonly TraceProcessVisibilityRow[];
  /** Stable process identities currently hidden from the trace. */
  readonly hiddenProcessIds: readonly string[];
  /** Restores one hidden process to the trace. */
  readonly onShowProcess: (processId: string) => void;
};

/** Props for the viewport-aware process-row action widget. */
export type TraceProcessRowActionWidgetProps = WidgetProps & {
  /** Prepared foreground scenes carrying stable process rows and label anchors. */
  readonly scenes: readonly TracePreparedGraphScene[];
  /** Optional graph-name suffix aligned with each prepared foreground scene. */
  readonly graphNames?: readonly (string | undefined)[] | undefined;
  /** CSS font stack shared with the trace legend. */
  readonly fontFamily?: string | undefined;
  /** Whether process-info node labels occupy the fixed legend anchor. */
  readonly hasNodeNameLabels?: boolean | undefined;
  /** Toggles expansion for one visible process row. */
  readonly onToggleProcess: (row: TraceProcessRowAction) => void;
  /** Hides one visible process row from the caller-owned graph snapshot. */
  readonly onHideProcess?: ((row: TraceProcessRowAction) => void) | undefined;
  /** Moves one visible process row relative to another row in the same graph. */
  readonly onMoveProcess?:
    ((sourceRow: TraceProcessRowAction, targetRow: TraceProcessRowAction) => void) | undefined;
  /** Pans the controlled main viewport vertically by a pixel delta during row dragging. */
  readonly onPanBy?: ((deltaY: number) => void) | undefined;
  /** Optional process visibility summary and hidden-process restore controls. */
  readonly processVisibility?: TraceProcessVisibilityControls | undefined;
};

/**
 * Applies an optional caller-owned minimum to the estimated initial legend width.
 *
 * @param estimatedLegendWidth - Width estimated from the rendered legend labels.
 * @param minimumLegendWidth - Optional minimum reserved by the owning application.
 */
export function reserveTraceProcessRowActionLegendWidth(
  estimatedLegendWidth: number,
  minimumLegendWidth?: number,
): number {
  return minimumLegendWidth == null
    ? estimatedLegendWidth
    : Math.max(estimatedLegendWidth, minimumLegendWidth);
}

/** Viewport-aware HTML actions aligned with visible process rows. */
export class TraceProcessRowActionWidget extends Widget<TraceProcessRowActionWidgetProps, null> {
  static override defaultProps = {
    ...Widget.defaultProps,
    id: TRACE_PROCESS_ROW_ACTION_WIDGET_ID,
    _container: 'root',
    scenes: [],
    graphNames: [],
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    hasNodeNameLabels: false,
    onToggleProcess: throwMissingToggleProcessCallback,
    onHideProcess: undefined,
    onMoveProcess: undefined,
    onPanBy: undefined,
    processVisibility: undefined,
  } satisfies TraceProcessRowActionWidgetProps;

  override className = 'deck-widget-trace-process-row-actions';
  override placement = 'fill' as const;
  override viewId = 'legend';

  /** Latest process actions aligned to the rendered DOM elements. */
  #rows: readonly TraceProcessRowAction[] = [];
  /** Mounted action elements keyed by graph-scoped process identity. */
  #rowElements = new Map<string, HTMLDivElement>();
  /** Mounted process visibility header aligned to the legend divider. */
  #headerElement: HTMLDivElement | null = null;
  /** Latest legend viewport used to project process label anchors. */
  #viewport: Viewport | null = null;
  /** Graph-scoped identity of the row participating in the active native drag. */
  #draggedRowId: string | null = null;
  /** Latest browser-client Y coordinate reported during the active native drag. */
  #dragClientY: number | null = null;
  /** Pending animation frame that advances edge-triggered vertical panning. */
  #autoScrollFrameId: number | null = null;
  /** Timestamp of the preceding auto-scroll frame for frame-rate-independent movement. */
  #autoScrollPreviousTime: number | null = null;
  /** Records drag movement across the widget, including below the final row. */
  #handleRootDragOver = (event: DragEvent): void => {
    if (!this.#draggedRowId) {
      return;
    }
    event.preventDefault();
    this.#dragClientY = event.clientY;
    if (this.#getAutoScrollVelocity() === 0) {
      this.#stopAutoScroll();
      return;
    }
    this.#startAutoScroll();
  };
  /** Stops auto-scroll after a drop anywhere on the widget surface. */
  #handleRootDrop = (): void => {
    this.#finishDragging();
  };
  /** Advances edge-triggered panning at most once per animation frame. */
  #runAutoScrollFrame = (timestamp: number): void => {
    this.#autoScrollFrameId = null;
    const ownerWindow = this.rootElement?.ownerDocument.defaultView;
    const onPanBy = getOptionalPanByCallback(this.props);
    const velocity = this.#getAutoScrollVelocity();
    if (!ownerWindow || !onPanBy || velocity === 0) {
      this.#autoScrollPreviousTime = null;
      return;
    }
    if (this.#autoScrollPreviousTime != null) {
      const elapsedMs = Math.min(
        TRACE_PROCESS_ROW_AUTO_SCROLL_MAX_FRAME_DURATION_MS,
        Math.max(0, timestamp - this.#autoScrollPreviousTime),
      );
      if (elapsedMs > 0) {
        onPanBy((velocity * elapsedMs) / 1000);
      }
    }
    this.#autoScrollPreviousTime = timestamp;
    this.#autoScrollFrameId = ownerWindow.requestAnimationFrame(this.#runAutoScrollFrame);
  };

  /** Creates one process-row action widget. */
  constructor(props: TraceProcessRowActionWidgetProps) {
    super({
      ...TraceProcessRowActionWidget.defaultProps,
      ...props,
    });
  }

  /** Renders stable HTML controls whose Y positions follow the trace camera. */
  override onRenderHTML(rootElement: HTMLElement): void {
    this.#rows = this.props.scenes[0]?.processRowActions ?? EMPTY_TRACE_PROCESS_ROW_ACTIONS;
    this.#draggedRowId = null;
    delete rootElement.dataset.traceProcessRowDragging;
    this.#rowElements.clear();
    rootElement.style.position = 'absolute';
    rootElement.style.inset = '0';
    rootElement.style.width = '100%';
    rootElement.style.height = '100%';
    rootElement.style.margin = '0';
    rootElement.style.pointerEvents = 'none';
    rootElement.ondragover = this.#handleRootDragOver;
    rootElement.ondrop = this.#handleRootDrop;

    render(
      <>
        <style>{TRACE_PROCESS_ROW_ACTION_CSS}</style>
        {this.props.processVisibility?.processes.length ? (
          <TraceProcessVisibilityHeader
            controls={this.props.processVisibility}
            fontFamily={this.props.fontFamily}
            elementRef={(element) => {
              this.#headerElement = element;
            }}
          />
        ) : null}
        {this.#rows.map((row) => (
          <TraceProcessRowActions
            key={row.id}
            row={row}
            showGraphName={Boolean(this.props.graphNames?.[row.graphIndex])}
            onToggleProcess={this.props.onToggleProcess}
            onHideProcess={getOptionalHideProcessCallback(this.props)}
            onMoveProcess={getOptionalMoveProcessCallback(this.props)}
            fontFamily={this.props.fontFamily}
            getDraggedRow={() =>
              this.#rows.find((candidate) => candidate.id === this.#draggedRowId)
            }
            onDragStateChange={(rowId) => {
              if (rowId) {
                this.#draggedRowId = rowId;
                this.#dragClientY = null;
                rootElement.dataset.traceProcessRowDragging = 'true';
                rootElement.style.pointerEvents = 'auto';
                return;
              }
              this.#finishDragging();
            }}
            elementRef={(element) => {
              if (element) {
                this.#rowElements.set(row.id, element);
              } else {
                this.#rowElements.delete(row.id);
              }
            }}
          />
        ))}
      </>,
      rootElement,
    );
    this.#updateRowPositions();
  }

  /** Reprojects row anchors during pan, zoom, scroll, and controlled transitions. */
  override onViewportChange(viewport: Viewport): void {
    this.#viewport = viewport;
    this.#updateRowPositions();
  }

  /** Unmounts the Preact subtree before deck.gl removes the widget root. */
  override onRemove(): void {
    this.#finishDragging();
    if (this.rootElement) {
      this.rootElement.ondragover = null;
      this.rootElement.ondrop = null;
      render(null, this.rootElement);
    }
    this.#rowElements.clear();
    this.#headerElement = null;
    this.#viewport = null;
  }

  /** Updates only compositor-friendly transforms for mounted process actions. */
  #updateRowPositions(): void {
    if (!this.#viewport) {
      return;
    }
    this.#updateLabelFontSize();
    const mainViewport = this.deck?.getViewports().find((viewport) => viewport.id === 'main');
    const projectedLegendAnchorX = this.#viewport.project([0, 0, 0])[0];
    const legendRightX = mainViewport?.x ?? this.#viewport.width ?? projectedLegendAnchorX;
    const rowWidth = `${Math.round(legendRightX)}px`;
    // The grouping band spans the canvas, but only the label column intercepts input.
    const bandWidth = `${Math.round(mainViewport ? mainViewport.x + mainViewport.width : (this.#viewport.width ?? legendRightX))}px`;
    if (this.rootElement?.style.getPropertyValue('--trace-process-band-width') !== bandWidth) {
      this.rootElement?.style.setProperty('--trace-process-band-width', bandWidth);
    }
    if (this.#headerElement) {
      if (this.#headerElement.style.width !== rowWidth) {
        this.#headerElement.style.width = rowWidth;
      }
    }
    for (const row of this.#rows) {
      const element = this.#rowElements.get(row.id);
      if (!element) {
        continue;
      }
      const projectedLabel = this.#viewport.project([0, row.y, 0]);
      const viewportY = projectedLabel[1];
      const projectedTopY = this.#viewport.project([0, row.topY, 0])[1];
      const projectedBottomY = this.#viewport.project([0, row.bottomY, 0])[1];
      const viewportTopY = Math.min(projectedTopY, projectedBottomY);
      const viewportBottomY = Math.max(projectedTopY, projectedBottomY);
      const canvasY = Math.round(this.#viewport.y + viewportTopY);
      const canvasBottomY = Math.round(this.#viewport.y + viewportBottomY);
      const rowHeight = Math.max(1, canvasBottomY - canvasY);
      const actionWidth =
        TRACE_PROCESS_ROW_ACTION_WIDTH * getTraceProcessRowActionCount(this.props);
      const labelOffsetY = Math.round(viewportY - viewportTopY);
      const transform = `translate3d(0, ${canvasY}px, 0)`;
      const visibility =
        viewportBottomY >= -TRACE_PROCESS_ROW_ACTION_HEIGHT &&
        viewportTopY <= this.#viewport.height + TRACE_PROCESS_ROW_ACTION_HEIGHT
          ? 'visible'
          : 'hidden';
      // Clip row decorations at the timeline boundaries without clipping portal menus.
      const clipPath = `inset(${this.#viewport.y - canvasY}px -100vw ${canvasBottomY - this.#viewport.y - this.#viewport.height}px 0)`;
      if (element.style.clipPath !== clipPath) {
        element.style.clipPath = clipPath;
      }
      const height = `${rowHeight}px`;
      // Expanded headers start at the row border. CSS keeps their center aligned with
      // half the zoom-scaled band height; collapsed labels still follow the summary.
      const labelY = row.isCollapsed
        ? `${labelOffsetY}px`
        : 'max(10px, calc(var(--trace-process-label-font-size, 12px) * 0.6))';
      const actionsWidth = `${actionWidth}px`;
      const labelDragLeft = '32px';
      const labelLeadingInset = `${TRACE_PROCESS_LABEL_LEFT_INSET}px`;
      if (element.style.transform !== transform) {
        element.style.transform = transform;
      }
      if (element.style.visibility !== visibility) {
        element.style.visibility = visibility;
      }
      if (element.style.width !== rowWidth) {
        element.style.width = rowWidth;
      }
      if (element.style.height !== height) {
        element.style.height = height;
      }
      if (element.style.getPropertyValue('--trace-process-label-y') !== labelY) {
        element.style.setProperty('--trace-process-label-y', labelY);
      }
      if (element.style.getPropertyValue('--trace-process-actions-width') !== actionsWidth) {
        element.style.setProperty('--trace-process-actions-width', actionsWidth);
      }
      if (element.style.getPropertyValue('--trace-process-label-drag-left') !== labelDragLeft) {
        element.style.setProperty('--trace-process-label-drag-left', labelDragLeft);
      }
      if (
        element.style.getPropertyValue('--trace-process-label-leading-inset') !== labelLeadingInset
      ) {
        element.style.setProperty('--trace-process-label-leading-inset', labelLeadingInset);
      }
    }
  }

  /** Updates every process label from one inherited style without rerendering its row. */
  #updateLabelFontSize(): void {
    if (!this.#viewport || !this.rootElement) {
      return;
    }
    const independentZoomY = 'zoomY' in this.#viewport ? this.#viewport.zoomY : undefined;
    const zoomY =
      typeof independentZoomY === 'number' && Number.isFinite(independentZoomY)
        ? independentZoomY
        : this.#viewport.zoom;
    if (typeof zoomY !== 'number' || !Number.isFinite(zoomY)) {
      return;
    }
    // Match the deck label common-unit conversion while ignoring independent horizontal zoom.
    const fontSize = `${
      TRACE_PROCESS_ROW_LABEL_FONT_SIZE * 2 ** (zoomY - TRACE_PROCESS_ROW_LABEL_REFERENCE_ZOOM_Y)
    }px`;
    if (this.rootElement.style.getPropertyValue('--trace-process-label-font-size') !== fontSize) {
      this.rootElement.style.setProperty('--trace-process-label-font-size', fontSize);
    }
  }

  /** Starts the single animation loop used while a dragged row remains in an edge zone. */
  #startAutoScroll(): void {
    if (this.#autoScrollFrameId != null) {
      return;
    }
    const ownerWindow = this.rootElement?.ownerDocument.defaultView;
    if (!ownerWindow || !getOptionalPanByCallback(this.props)) {
      return;
    }
    this.#autoScrollPreviousTime = null;
    this.#autoScrollFrameId = ownerWindow.requestAnimationFrame(this.#runAutoScrollFrame);
  }

  /** Cancels the active edge-scroll animation and clears its frame timing. */
  #stopAutoScroll(): void {
    const ownerWindow = this.rootElement?.ownerDocument.defaultView;
    if (ownerWindow && this.#autoScrollFrameId != null) {
      ownerWindow.cancelAnimationFrame(this.#autoScrollFrameId);
    }
    this.#autoScrollFrameId = null;
    this.#autoScrollPreviousTime = null;
  }

  /** Clears all transient drag state and insertion indicators. */
  #finishDragging(): void {
    this.#draggedRowId = null;
    this.#dragClientY = null;
    this.#stopAutoScroll();
    if (!this.rootElement) {
      return;
    }
    delete this.rootElement.dataset.traceProcessRowDragging;
    this.rootElement.style.pointerEvents = 'none';
    this.rootElement
      .querySelectorAll('.trace-process-row[data-drop-position]')
      .forEach((element) => delete (element as HTMLElement).dataset.dropPosition);
  }

  /** Returns signed vertical auto-scroll speed in viewport pixels per second. */
  #getAutoScrollVelocity(): number {
    if (!this.#draggedRowId || this.#dragClientY == null || !this.#viewport || !this.rootElement) {
      return 0;
    }
    const rootTop = this.rootElement.getBoundingClientRect().top;
    const viewportTop = rootTop + this.#viewport.y;
    const viewportBottom = viewportTop + this.#viewport.height;
    const edgeSize = Math.min(TRACE_PROCESS_ROW_AUTO_SCROLL_EDGE_SIZE, this.#viewport.height / 2);
    if (edgeSize <= 0) {
      return 0;
    }
    const topStrength = Math.min(
      1,
      Math.max(0, (viewportTop + edgeSize - this.#dragClientY) / edgeSize),
    );
    const bottomStrength = Math.min(
      1,
      Math.max(0, (this.#dragClientY - (viewportBottom - edgeSize)) / edgeSize),
    );
    if (topStrength > bottomStrength) {
      return -TRACE_PROCESS_ROW_AUTO_SCROLL_MAX_SPEED * topStrength * topStrength;
    }
    return TRACE_PROCESS_ROW_AUTO_SCROLL_MAX_SPEED * bottomStrength * bottomStrength;
  }
}

/** Fails clearly when a JavaScript caller omits the required process-toggle callback. */
function throwMissingToggleProcessCallback(): never {
  throw new Error('TraceProcessRowActionWidget requires an onToggleProcess callback');
}

/** Restores callback optionality after deck.gl normalizes widget props through `Required`. */
function getOptionalHideProcessCallback(
  props: TraceProcessRowActionWidgetProps,
): TraceProcessRowActionWidgetProps['onHideProcess'] {
  return props.onHideProcess;
}

/** Restores move-callback optionality after deck.gl normalizes widget props through `Required`. */
function getOptionalMoveProcessCallback(
  props: TraceProcessRowActionWidgetProps,
): TraceProcessRowActionWidgetProps['onMoveProcess'] {
  return props.onMoveProcess;
}

/** Restores pan-callback optionality after deck.gl normalizes widget props through `Required`. */
function getOptionalPanByCallback(
  props: TraceProcessRowActionWidgetProps,
): TraceProcessRowActionWidgetProps['onPanBy'] {
  return props.onPanBy;
}

/** Counts the controls rendered in each row action group. */
function getTraceProcessRowActionCount(props: TraceProcessRowActionWidgetProps): number {
  return 1 + (getOptionalHideProcessCallback(props) ? 1 : 0);
}

/** Returns the insertion edge matching the current source and target visual order. */
function getTraceProcessRowDropPosition(
  sourceRow: TraceProcessRowAction,
  targetRow: TraceProcessRowAction,
): 'before' | 'after' {
  return sourceRow.y < targetRow.y ? 'after' : 'before';
}

/** Renders the process count and an overlay tray for restoring hidden process rows. */
function TraceProcessVisibilityHeader(props: {
  /** App-owned process visibility state and restore callback. */
  readonly controls: TraceProcessVisibilityControls;
  /** CSS font stack shared with the trace legend. */
  readonly fontFamily: string;
  /** Receives the mounted header element for legend-divider alignment. */
  readonly elementRef: (element: HTMLDivElement | null) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<JSX.CSSProperties>({
    left: 0,
    top: 0,
    visibility: 'hidden',
  });
  const menuAnchorRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const hiddenProcessIds = new Set(props.controls.hiddenProcessIds);
  const hiddenProcesses = props.controls.processes.filter((process) =>
    hiddenProcessIds.has(process.processId),
  );
  const visibleProcessCount = props.controls.processes.length - hiddenProcesses.length;

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!menuAnchorRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('click', closeOnOutsideClick, true);
    return () => document.removeEventListener('click', closeOnOutsideClick, true);
  }, [isOpen]);

  useLayoutEffect(() => {
    const anchor = menuAnchorRef.current;
    const ownerWindow = anchor?.ownerDocument.defaultView;
    if (!isOpen || !anchor || !ownerWindow) {
      return;
    }
    const updateMenuPosition = () => {
      const rect = anchor.getBoundingClientRect();
      const menuHeight = menuRef.current?.getBoundingClientRect().height ?? 0;
      const centeredLeft = rect.left + (rect.width - TRACE_PROCESS_VISIBILITY_MENU_WIDTH) / 2;
      const maximumLeft = Math.max(
        TRACE_PROCESS_VISIBILITY_MENU_VIEWPORT_MARGIN,
        ownerWindow.innerWidth -
          TRACE_PROCESS_VISIBILITY_MENU_WIDTH -
          TRACE_PROCESS_VISIBILITY_MENU_VIEWPORT_MARGIN,
      );
      const left = Math.min(
        maximumLeft,
        Math.max(TRACE_PROCESS_VISIBILITY_MENU_VIEWPORT_MARGIN, centeredLeft),
      );
      const maximumTop = Math.max(
        TRACE_PROCESS_VISIBILITY_MENU_VIEWPORT_MARGIN,
        ownerWindow.innerHeight - menuHeight - TRACE_PROCESS_VISIBILITY_MENU_VIEWPORT_MARGIN,
      );
      const top = Math.min(
        maximumTop,
        Math.max(
          TRACE_PROCESS_VISIBILITY_MENU_VIEWPORT_MARGIN,
          rect.bottom + TRACE_PROCESS_VISIBILITY_MENU_ANCHOR_GAP,
        ),
      );
      setMenuStyle((current) =>
        current.left === left && current.top === top && current.visibility === undefined
          ? current
          : { left, top },
      );
    };
    updateMenuPosition();
    ownerWindow.addEventListener('resize', updateMenuPosition);
    ownerWindow.addEventListener('scroll', updateMenuPosition, true);
    return () => {
      ownerWindow.removeEventListener('resize', updateMenuPosition);
      ownerWindow.removeEventListener('scroll', updateMenuPosition, true);
    };
  }, [isOpen]);

  const visibilityMenu = (
    <div
      ref={menuRef}
      className="trace-process-visibility-menu"
      style={{ ...menuStyle, fontFamily: props.fontFamily }}
    >
      {hiddenProcesses.length === 0 ? (
        <div className="trace-process-visibility-empty" data-testid="hidden-processes-empty-state">
          No hidden rows
        </div>
      ) : (
        <>
          <div className="trace-process-visibility-menu-title">Unhide processes</div>
          <ul aria-label="Hidden trace rows">
            {hiddenProcesses.map((process) => (
              <li key={process.processId}>
                <button
                  type="button"
                  aria-label={`Show ${process.name}`}
                  onClick={() => {
                    props.controls.onShowProcess(process.processId);
                    setIsOpen(false);
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
                    <path d={SHOW_PROCESS_ICON_PATH} fill="currentColor" />
                  </svg>
                  <span>{process.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );

  return (
    <>
      <div
        ref={props.elementRef}
        className="trace-process-visibility-header"
        data-testid="trace-process-visibility-header"
        style={{ fontFamily: props.fontFamily }}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <span aria-live="polite">
          Process <span className="trace-process-visibility-count">{visibleProcessCount}</span> /{' '}
          {props.controls.processes.length} shown
        </span>
        <div ref={menuAnchorRef} className="trace-process-visibility-menu-anchor">
          <WidgetTooltip label="Unhide process" placement="bottom-end">
            <button
              type="button"
              className="trace-process-visibility-button"
              aria-label={`Show hidden rows (${hiddenProcesses.length})`}
              aria-expanded={isOpen}
              aria-haspopup="menu"
              onClick={() => setIsOpen((open) => !open)}
            >
              <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
                <path d={SHOW_PROCESS_ICON_PATH} fill="currentColor" />
              </svg>
              {hiddenProcesses.length > 0 ? (
                <span className="trace-process-visibility-indicator" aria-hidden="true" />
              ) : null}
            </button>
          </WidgetTooltip>
        </div>
      </div>
      {isOpen && typeof document !== 'undefined'
        ? createPortal(
            visibilityMenu,
            menuAnchorRef.current?.ownerDocument.fullscreenElement ??
              menuAnchorRef.current?.ownerDocument.body ??
              document.body,
          )
        : null}
    </>
  );
}

/** Renders the currently supported actions for one process row. */
function TraceProcessRowActions(props: {
  /** Prepared process row displayed by this action group. */
  readonly row: TraceProcessRowAction;
  /** Whether the prepared graph-name suffix should be visible in the row label. */
  readonly showGraphName: boolean;
  /** Toggles expansion for the displayed process. */
  readonly onToggleProcess: TraceProcessRowActionWidgetProps['onToggleProcess'];
  /** Hides the displayed process from the caller-owned graph snapshot. */
  readonly onHideProcess: TraceProcessRowActionWidgetProps['onHideProcess'];
  /** Moves the displayed process relative to another visible row. */
  readonly onMoveProcess: TraceProcessRowActionWidgetProps['onMoveProcess'];
  /** CSS font stack shared with the trace legend. */
  readonly fontFamily: string;
  /** Returns the source row participating in the active native drag. */
  readonly getDraggedRow: () => TraceProcessRowAction | undefined;
  /** Publishes active-drag state to the widget root. */
  readonly onDragStateChange: (rowId: string | null) => void;
  /** Receives the mounted row element for viewport projection. */
  readonly elementRef: (element: HTMLDivElement | null) => void;
}) {
  const action = props.row.isCollapsed ? 'Expand' : 'Collapse';
  return (
    <div
      ref={props.elementRef}
      className="trace-process-row"
      data-trace-process-row={props.row.id}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDragOver={(event) => {
        const sourceRow = props.getDraggedRow();
        if (
          !sourceRow ||
          sourceRow.id === props.row.id ||
          sourceRow.graphIndex !== props.row.graphIndex
        ) {
          return;
        }
        event.preventDefault();
        event.currentTarget.dataset.dropPosition = getTraceProcessRowDropPosition(
          sourceRow,
          props.row,
        );
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = 'move';
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          delete event.currentTarget.dataset.dropPosition;
        }
      }}
      onDrop={(event) => {
        delete event.currentTarget.dataset.dropPosition;
        const sourceRow = props.getDraggedRow();
        if (
          sourceRow &&
          sourceRow.id !== props.row.id &&
          sourceRow.graphIndex === props.row.graphIndex
        ) {
          event.preventDefault();
          props.onMoveProcess?.(sourceRow, props.row);
        }
        props.onDragStateChange(null);
      }}
    >
      {!props.row.isCollapsed && <div className="trace-process-row-band" aria-hidden="true" />}
      <div className="trace-process-row-disclosure">
        <WidgetTooltip label={action} placement="top">
          <button
            type="button"
            className="trace-process-row-button trace-process-row-toggle"
            aria-expanded={!props.row.isCollapsed}
            aria-label={`${action} ${props.row.processName}`}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            onDblClick={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              props.onToggleProcess(props.row);
            }}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path
                d={props.row.isCollapsed ? SECTION_EXPAND_ICON_PATH : SECTION_COLLAPSE_ICON_PATH}
              />
            </svg>
          </button>
        </WidgetTooltip>
      </div>
      <span
        className={`trace-process-row-drag-anchor ${
          props.onMoveProcess ? 'trace-process-row-drag-enabled' : ''
        }`}
      >
        <TraceProcessRowDragHandle {...props} />
      </span>
      <div className="trace-process-row-actions">
        {props.onHideProcess ? (
          <WidgetTooltip label="Hide" placement="top">
            <button
              type="button"
              className="trace-process-row-button"
              aria-label={`Hide ${props.row.processName}`}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onDblClick={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                props.onHideProcess?.(props.row);
              }}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
                <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
                <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
                <path d="m2 2 20 20" />
              </svg>
            </button>
          </WidgetTooltip>
        ) : null}
      </div>
    </div>
  );
}

/** Renders the process label and optional native drag handle. */
function TraceProcessRowDragHandle(props: {
  /** Prepared process row displayed by this action group. */
  readonly row: TraceProcessRowAction;
  /** Whether the prepared graph-name suffix should be visible in the row label. */
  readonly showGraphName: boolean;
  /** CSS font stack shared with the trace legend. */
  readonly fontFamily: string;
  /** Moves one visible process row relative to another visible row. */
  readonly onMoveProcess: TraceProcessRowActionWidgetProps['onMoveProcess'];
  /** Publishes active-drag state to the widget root. */
  readonly onDragStateChange: (rowId: string | null) => void;
}) {
  return (
    <span
      className="trace-process-row-drag-handle"
      draggable={Boolean(props.onMoveProcess)}
      style={{ fontFamily: props.fontFamily }}
      onDragStart={(event) => {
        if (!props.onMoveProcess) {
          return;
        }
        event.stopPropagation();
        props.onDragStateChange(props.row.id);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', props.row.id);
        }
      }}
      onDragEnd={(event) => {
        event.stopPropagation();
        props.onDragStateChange(null);
      }}
    >
      {props.onMoveProcess ? (
        <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
          <path d={DRAG_HANDLE_ICON_PATH} fill="currentColor" />
        </svg>
      ) : null}
      <span className="trace-process-row-label text-xs">
        {props.showGraphName ? props.row.processLabel : props.row.processName}
      </span>
    </span>
  );
}

const SECTION_COLLAPSE_ICON_PATH = 'm6 9 6 6 6-6';
const SECTION_EXPAND_ICON_PATH = 'm9 18 6-6-6-6';
const SHOW_PROCESS_ICON_PATH =
  'M7.5 11C4.80285 11 2.52952 9.62184 1.09622 7.50001C2.52952 5.37816 4.80285 4 7.5 4C10.1971 4 12.4705 5.37816 13.9038 7.50001C12.4705 9.62183 10.1971 11 7.5 11ZM7.5 3C4.30786 3 1.65639 4.70638 0.0760002 7.23501C-0.0253338 7.39715 -0.0253334 7.60288 0.0760014 7.76501C1.65639 10.2936 4.30786 12 7.5 12C10.6921 12 13.3436 10.2936 14.924 7.76501C15.0253 7.60288 15.0253 7.39715 14.924 7.23501C13.3436 4.70638 10.6921 3 7.5 3ZM7.5 9.5C8.60457 9.5 9.5 8.60457 9.5 7.5C9.5 6.39543 8.60457 5.5 7.5 5.5C6.39543 5.5 5.5 6.39543 5.5 7.5C5.5 8.60457 6.39543 9.5 7.5 9.5Z';
const DRAG_HANDLE_ICON_PATH =
  'M5.5 4.625C6.12132 4.625 6.625 4.12132 6.625 3.5C6.625 2.87868 6.12132 2.375 5.5 2.375C4.87868 2.375 4.375 2.87868 4.375 3.5C4.375 4.12132 4.87868 4.625 5.5 4.625ZM9.5 4.625C10.1213 4.625 10.625 4.12132 10.625 3.5C10.625 2.87868 10.1213 2.375 9.5 2.375C8.87868 2.375 8.375 2.87868 8.375 3.5C8.375 4.12132 8.87868 4.625 9.5 4.625ZM10.625 7.5C10.625 8.12132 10.1213 8.625 9.5 8.625C8.87868 8.625 8.375 8.12132 8.375 7.5C8.375 6.87868 8.87868 6.375 9.5 6.375C10.1213 6.375 10.625 6.87868 10.625 7.5ZM5.5 8.625C6.12132 8.625 6.625 8.12132 6.625 7.5C6.625 6.87868 6.12132 6.375 5.5 6.375C4.87868 6.375 4.375 6.87868 4.375 7.5C4.375 8.12132 4.87868 8.625 5.5 8.625ZM10.625 11.5C10.625 12.1213 10.1213 12.625 9.5 12.625C8.87868 12.625 8.375 12.1213 8.375 11.5C8.375 10.8787 8.87868 10.375 9.5 10.375C10.1213 10.375 10.625 10.8787 10.625 11.5ZM5.5 12.625C6.12132 12.625 6.625 12.1213 6.625 11.5C6.625 10.8787 6.12132 10.375 5.5 10.375C4.87868 10.375 4.375 10.8787 4.375 11.5C4.375 12.1213 4.87868 12.625 5.5 12.625Z';

/** Height used to vertically center and cull process-row action controls. */
const TRACE_PROCESS_ROW_ACTION_HEIGHT = 24;

/** Width and right inset used to align actions with the legend/main divider. */
const TRACE_PROCESS_ROW_ACTION_WIDTH = 24;
const TRACE_PROCESS_ROW_ACTION_RIGHT_INSET = 8;
// Only the grip needs a narrow gutter: the full process label remains a drag target.
const TRACE_PROCESS_LABEL_LEFT_INSET = 8;
/** Existing legend-label font size at the default trace viewport's vertical zoom. */
const TRACE_PROCESS_ROW_LABEL_FONT_SIZE = 11;
/** Vertical zoom shared with the initial main viewport and common-unit span labels. */
const TRACE_PROCESS_ROW_LABEL_REFERENCE_ZOOM_Y = 5.25;
/** Vertical inset that separates row actions from the divider above. */
/** Height near each viewport edge that activates row-drag auto-scroll. */
const TRACE_PROCESS_ROW_AUTO_SCROLL_EDGE_SIZE = 48;
/** Maximum row-drag auto-scroll speed in viewport pixels per second. */
const TRACE_PROCESS_ROW_AUTO_SCROLL_MAX_SPEED = 240;
/** Maximum elapsed time applied by one auto-scroll frame after a scheduling pause. */
const TRACE_PROCESS_ROW_AUTO_SCROLL_MAX_FRAME_DURATION_MS = 32;
/** Fixed width used to center the visibility menu beneath its eye-button anchor. */
const TRACE_PROCESS_VISIBILITY_MENU_WIDTH = 224;
/** Minimum space retained between the visibility menu and the browser viewport. */
const TRACE_PROCESS_VISIBILITY_MENU_VIEWPORT_MARGIN = 8;
/** Vertical space between the visibility trigger and its menu. */
const TRACE_PROCESS_VISIBILITY_MENU_ANCHOR_GAP = 4;

/**
 * Keeps the widget CSS responsive to the active deck theme while retaining the old light values
 * for hosts that do not install deck widget variables on the container.
 */
function getDeckThemeVariable(variableName: keyof typeof LightTheme): `var(${string}, ${string})` {
  return `var(${variableName}, ${LightTheme[variableName]})`;
}

const TRACE_PROCESS_ROW_ACTION_COLORS = {
  borderRadius: getDeckThemeVariable('--button-corner-radius'),
  brandColor: 'var(--ui-brand, hsl(var(--ring, 221.2 83.2% 53.3%)))',
  color: getDeckThemeVariable('--button-icon-idle'),
  hoverColor: getDeckThemeVariable('--button-icon-hover'),
  hoverBackgroundColor: getDeckThemeVariable('--menu-item-hover'),
  insertionColor: 'hsl(var(--ring, 221.2 83.2% 53.3%))',
  menuBackgroundColor: getDeckThemeVariable('--menu-background'),
  menuColor: getDeckThemeVariable('--menu-text'),
  menuShadow: getDeckThemeVariable('--menu-shadow'),
} as const;

const TRACE_PROCESS_ROW_ACTION_CSS = `
/* Corner controls stay above the full-width row bands in the fill placement. */
.deck-widget-container:has(.deck-widget-trace-process-row-actions) > div > :is(.top-left, .top-right, .bottom-left, .bottom-right) {
  z-index: 3 !important;
}

.trace-process-visibility-header {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  height: 36px;
  padding: 0 8px;
  background: transparent;
  color: color-mix(in srgb, ${TRACE_PROCESS_ROW_ACTION_COLORS.menuColor} 80%, transparent);
  font-size: ${TRACE_PROCESS_ROW_LABEL_FONT_SIZE}px;
  font-weight: 500;
  pointer-events: auto;
}

.trace-process-visibility-count {
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.menuColor};
  font-weight: 600;
}

.trace-process-visibility-menu-anchor {
  position: relative;
  display: inline-flex;
}

.trace-process-visibility-button {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: ${TRACE_PROCESS_ROW_ACTION_COLORS.borderRadius};
  background: transparent;
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.color};
  cursor: pointer;
}

.trace-process-visibility-indicator {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: ${TRACE_PROCESS_ROW_ACTION_COLORS.brandColor};
  pointer-events: none;
}

.trace-process-visibility-button:hover,
.trace-process-visibility-button:focus-visible {
  background: ${TRACE_PROCESS_ROW_ACTION_COLORS.hoverBackgroundColor};
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.hoverColor};
  outline: none;
}

.trace-process-visibility-menu {
  position: fixed;
  z-index: 2147483647;
  width: ${TRACE_PROCESS_VISIBILITY_MENU_WIDTH}px;
  padding: 2px;
  border: 0;
  border-radius: ${TRACE_PROCESS_ROW_ACTION_COLORS.borderRadius};
  background: ${TRACE_PROCESS_ROW_ACTION_COLORS.menuBackgroundColor};
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.menuColor};
  box-shadow: ${TRACE_PROCESS_ROW_ACTION_COLORS.menuShadow};
}

.trace-process-visibility-menu-title,
.trace-process-visibility-empty {
  padding: 4px 6px;
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.color};
  font-size: 12px;
}

.trace-process-visibility-menu ul {
  max-height: 256px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.trace-process-visibility-menu li button {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 28px;
  padding: 0 6px;
  overflow: hidden;
  border: 0;
  border-radius: calc(${TRACE_PROCESS_ROW_ACTION_COLORS.borderRadius} - 2px);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.trace-process-visibility-menu li button:hover,
.trace-process-visibility-menu li button:focus-visible {
  background: ${TRACE_PROCESS_ROW_ACTION_COLORS.hoverBackgroundColor};
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.hoverColor};
  outline: none;
}

.trace-process-visibility-menu li span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trace-process-row {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.color};
  pointer-events: none;
  will-change: transform;
}

.trace-process-row-band {
  position: absolute;
  top: var(--trace-process-label-y);
  left: 0;
  width: var(--trace-process-band-width, 100%);
  height: max(20px, calc(var(--trace-process-label-font-size, 12px) * 1.2));
  translate: 0 -50%;
  background: color-mix(in srgb, ${TRACE_PROCESS_ROW_ACTION_COLORS.menuColor} 4%, transparent);
  pointer-events: none;
}

.trace-process-row-disclosure {
  position: absolute;
  left: ${TRACE_PROCESS_LABEL_LEFT_INSET}px;
  top: var(--trace-process-label-y);
  translate: 0 -50%;
  pointer-events: auto;
  z-index: 2;
}

.trace-process-row-actions {
  position: absolute;
  top: var(--trace-process-label-y);
  right: ${TRACE_PROCESS_ROW_ACTION_RIGHT_INSET}px;
  display: inline-flex;
  align-items: center;
  height: ${TRACE_PROCESS_ROW_ACTION_HEIGHT}px;
  z-index: 2;
  transform-origin: center;
  translate: 0 -50%;
  background: transparent;
  opacity: 0;
  pointer-events: none;
}

/* Keep the action available while moving from the label onto its button. */
.trace-process-row:has(.trace-process-row-drag-anchor:hover) .trace-process-row-actions,
.trace-process-row-actions:hover,
.trace-process-row:focus-within .trace-process-row-actions {
  opacity: 1;
  pointer-events: auto;
}

[data-trace-process-row-dragging="true"] .trace-process-row {
  pointer-events: auto;
}

.trace-process-row[data-drop-position="before"]::before,
.trace-process-row[data-drop-position="after"]::after {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 4;
  height: 2px;
  background: ${TRACE_PROCESS_ROW_ACTION_COLORS.insertionColor};
  content: "";
  pointer-events: none;
}

.trace-process-row[data-drop-position="before"]::before {
  top: 0;
}

.trace-process-row[data-drop-position="after"]::after {
  bottom: 0;
}

.trace-process-row-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: ${TRACE_PROCESS_ROW_ACTION_WIDTH}px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--button-corner-radius, 6px);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.trace-process-row-button:hover,
.trace-process-row-button:focus-visible {
  background: var(
    --trace-process-row-action-hover-background,
    color-mix(
      in srgb,
      var(--menu-item-hover, rgba(148, 163, 184, 0.4)) 40%,
      transparent
    )
  );
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.hoverColor};
  outline: none;
}

.trace-process-row-drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 2px;
  width: 100%;
  height: max(
    ${TRACE_PROCESS_ROW_ACTION_HEIGHT}px,
    calc(var(--trace-process-label-font-size, ${TRACE_PROCESS_ROW_LABEL_FONT_SIZE}px) * 1.2)
  );
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: default;
}

.trace-process-row-drag-handle > svg {
  position: absolute;
  left: -32px;
  width: 8px;
  height: 12px;
  flex-shrink: 0;
  opacity: 0;
}

.trace-process-row:hover .trace-process-row-drag-handle > svg,
.trace-process-row:focus-within .trace-process-row-drag-handle > svg {
  position: absolute;
  left: -32px;
  opacity: 1;
}

.trace-process-row-drag-anchor {
  position: absolute;
  top: var(--trace-process-label-y);
  left: var(--trace-process-label-drag-left);
  /* The leading disclosure is counted separately; reserve only the visible hide button. */
  right: calc(${TRACE_PROCESS_ROW_ACTION_RIGHT_INSET}px + var(--trace-process-actions-width) - ${TRACE_PROCESS_ROW_ACTION_WIDTH}px);
  z-index: 2;
  height: max(
    ${TRACE_PROCESS_ROW_ACTION_HEIGHT}px,
    calc(var(--trace-process-label-font-size, ${TRACE_PROCESS_ROW_LABEL_FONT_SIZE}px) * 1.2)
  );
  translate: 0 -50%;
  pointer-events: auto;
}

.trace-process-row-drag-enabled {
  pointer-events: auto;
}

.trace-process-row-drag-enabled .trace-process-row-drag-handle {
  padding-left: 0;
  cursor: grab;
}

.trace-process-row-drag-anchor > .deck-widget-tooltip-anchor {
  width: 100%;
}

.trace-process-row-drag-enabled .trace-process-row-drag-handle:active {
  cursor: grabbing;
}

.trace-process-row-drag-enabled .trace-process-row-drag-handle:hover {
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.hoverColor};
}

.trace-process-row-drag-handle:hover .trace-process-row-label {
  background: ${TRACE_PROCESS_ROW_ACTION_COLORS.hoverBackgroundColor};
}

.trace-process-row-label {
  min-width: 0;
  overflow: hidden;
  color: ${TRACE_PROCESS_ROW_ACTION_COLORS.menuColor};
  font-size: var(--trace-process-label-font-size, ${TRACE_PROCESS_ROW_LABEL_FONT_SIZE}px);
  font-weight: 600;
  padding: 0 4px;
  border-radius: 4px;
  line-height: max(20px, calc(var(--trace-process-label-font-size, ${TRACE_PROCESS_ROW_LABEL_FONT_SIZE}px) * 1.2));
  text-overflow: ellipsis;
  white-space: nowrap;
}
`;

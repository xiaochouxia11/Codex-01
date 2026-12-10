/** @jsxImportSource preact */
import { Widget } from '@deck.gl/core';
import { LightTheme } from '@deck.gl/widgets';
import { render } from 'preact';

import type { TraceLaneFoldToolbarRow, TracePreparedGraphScene } from '../../../trace';
import type { TraceLaneFoldToolbarAdjustment } from './deck-trace-graph-lane-folding';
import type { Viewport, WidgetProps } from '@deck.gl/core';

/** Stable deck.gl widget id for the row lane-fold toolbar overlay. */
export const TRACE_LANE_FOLD_TOOLBAR_WIDGET_ID = 'tracevis-lane-fold-toolbar';

/** Props for the viewport-aware row lane-fold toolbar widget. */
export type TraceLaneFoldToolbarWidgetProps = WidgetProps & {
  /** Prepared foreground scenes carrying stable row anchors and lane counts. */
  readonly scenes: readonly TracePreparedGraphScene[];
  /** Applies one supported lane-fold adjustment to the selected prepared row. */
  readonly onAdjustment: (
    row: TraceLaneFoldToolbarRow,
    adjustment: TraceLaneFoldToolbarAdjustment,
  ) => void;
};

/** Viewport-aware deck.gl widget that renders lane controls at the bottom center of every row. */
export class TraceLaneFoldToolbarWidget extends Widget<TraceLaneFoldToolbarWidgetProps, null> {
  static override defaultProps: Required<TraceLaneFoldToolbarWidgetProps> = {
    ...Widget.defaultProps,
    id: TRACE_LANE_FOLD_TOOLBAR_WIDGET_ID,
    scenes: [],
    onAdjustment: undefined!,
  };

  override className = 'deck-widget-trace-lane-fold-toolbar';
  override placement = 'fill' as const;
  override viewId = 'main';

  /** Latest toolbar rows aligned to the rendered DOM elements. */
  #rows: readonly TraceLaneFoldToolbarRow[] = [];
  /** Mounted toolbar elements keyed by stable row identity. */
  #rowElements = new Map<string, HTMLDivElement>();
  /** Latest main viewport used to project trace-row Y anchors. */
  #viewport: Viewport | null = null;

  /** Creates one row lane-fold toolbar widget. */
  constructor(props: TraceLaneFoldToolbarWidgetProps) {
    super({
      ...TraceLaneFoldToolbarWidget.defaultProps,
      ...props,
    });
  }

  /** Renders stable HTML controls without coupling their X position to the trace camera. */
  override onRenderHTML(rootElement: HTMLElement): void {
    this.#rows =
      this.props.scenes.length === 1
        ? this.props.scenes[0]!.laneFoldToolbarRows
        : this.props.scenes
            .flatMap((scene) => scene.laneFoldToolbarRows)
            .sort((left, right) => left.y - right.y);
    this.#rowElements.clear();
    rootElement.style.position = 'absolute';
    rootElement.style.inset = '0';
    rootElement.style.width = '100%';
    rootElement.style.height = '100%';
    rootElement.style.margin = '0';
    rootElement.style.pointerEvents = 'none';

    render(
      <>
        <style>{TRACE_LANE_FOLD_TOOLBAR_CSS}</style>
        {this.#rows.map((row) => (
          <TraceLaneFoldToolbar
            key={row.id}
            row={row}
            onAdjustment={this.props.onAdjustment}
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

  /** Reprojects row anchors during pan, zoom, scroll, and controlled viewport transitions. */
  override onViewportChange(viewport: Viewport): void {
    this.#viewport = viewport;
    this.#updateRowPositions();
  }

  /** Unmounts the Preact subtree before deck.gl removes the widget root. */
  override onRemove(): void {
    if (this.rootElement) {
      render(null, this.rootElement);
    }
    this.#rowElements.clear();
    this.#viewport = null;
  }

  /** Updates only compositor-friendly transforms for the currently prepared row controls. */
  #updateRowPositions(): void {
    if (!this.#viewport) {
      return;
    }
    let lastVisibleY: number | null = null;
    for (const row of this.#rows) {
      const element = this.#rowElements.get(row.id);
      if (!element) {
        continue;
      }
      const projectedY = this.#viewport.project([0, row.y, 0])[1];
      const roundedY = Math.round(projectedY);
      const transform = `translate3d(-50%, ${
        roundedY - TRACE_LANE_FOLD_TOOLBAR_ANCHOR_OFFSET
      }px, 0)`;
      const isWithinViewport =
        roundedY >= -TRACE_LANE_FOLD_TOOLBAR_HEIGHT &&
        roundedY <= this.#viewport.height + TRACE_LANE_FOLD_TOOLBAR_HEIGHT;
      const hasVerticalSpace =
        lastVisibleY == null || Math.abs(roundedY - lastVisibleY) >= TRACE_LANE_FOLD_TOOLBAR_HEIGHT;
      const visibility = isWithinViewport && hasVerticalSpace ? 'visible' : 'hidden';
      if (visibility === 'visible') {
        lastVisibleY = roundedY;
      }
      if (element.style.transform !== transform) {
        element.style.transform = transform;
      }
      if (element.style.visibility !== visibility) {
        element.style.visibility = visibility;
      }
    }
  }
}

/**
 * Renders one 20px-tall row toolbar with dynamic increments and the three supported actions.
 */
function TraceLaneFoldToolbar(props: {
  /** Prepared graph-owned lane row displayed by this toolbar. */
  readonly row: TraceLaneFoldToolbarRow;
  /** Applies one supported adjustment to the displayed row. */
  readonly onAdjustment: TraceLaneFoldToolbarWidgetProps['onAdjustment'];
  /** Receives the mounted row element for viewport projection. */
  readonly elementRef: (element: HTMLDivElement | null) => void;
}) {
  const { row } = props;
  const showCount = Math.min(10, Math.max(0, row.totalLaneCount - row.visibleLaneCount));
  const hideCount = Math.min(10, Math.max(0, row.visibleLaneCount - 1));

  return (
    <div
      ref={props.elementRef}
      className="trace-lane-fold-toolbar"
      data-trace-lane-fold-row={row.id}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="trace-lane-fold-count">
        <span className="trace-lane-fold-visible">{row.visibleLaneCount}</span>
        <span> of {row.totalLaneCount} lanes shown</span>
      </div>
      <div className="trace-lane-fold-actions">
        <TraceLaneFoldButton
          label={hideCount > 0 ? `Hide ${hideCount}` : 'No more lanes to hide'}
          ariaLabel={hideCount > 0 ? `Hide ${hideCount} lanes` : 'No more lanes can be hidden'}
          disabled={hideCount === 0}
          path={HIDE_MORE_ICON_PATH}
          onClick={() => props.onAdjustment(row, 'hide-more')}
        />
        <TraceLaneFoldButton
          label={showCount > 0 ? `Show ${showCount} more` : 'All lanes shown'}
          ariaLabel={showCount > 0 ? `Show ${showCount} more lanes` : 'All lanes are already shown'}
          disabled={showCount === 0}
          path={SHOW_MORE_ICON_PATH}
          onClick={() => props.onAdjustment(row, 'show-more')}
        />
        <span className="trace-lane-fold-divider" aria-hidden="true" />
        <TraceLaneFoldButton
          label="Expand all"
          ariaLabel="Expand all lanes"
          disabled={showCount === 0}
          path={EXPAND_ALL_ICON_PATH}
          onClick={() => props.onAdjustment(row, 'expand-all')}
        />
      </div>
    </div>
  );
}

/** Renders one supplied 15px SVG icon inside a deck-theme-aware tooltip button. */
function TraceLaneFoldButton(props: {
  /** Visible tooltip text. */
  readonly label: string;
  /** Accessible action label. */
  readonly ariaLabel: string;
  /** Whether the action is unavailable for the current lane counts. */
  readonly disabled: boolean;
  /** Supplied Lucide-compatible SVG path data. */
  readonly path: string;
  /** Invoked when an enabled button is selected. */
  readonly onClick: () => void;
}) {
  return (
    <span className="trace-lane-fold-tooltip-anchor">
      <button
        type="button"
        className="trace-lane-fold-button"
        aria-label={props.ariaLabel}
        disabled={props.disabled}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onDblClick={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          props.onClick();
        }}
      >
        <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
          <path d={props.path} fill="currentColor" />
        </svg>
      </button>
      <span className="trace-lane-fold-tooltip" role="tooltip">
        {props.label}
      </span>
    </span>
  );
}

const SHOW_MORE_ICON_PATH =
  'M8 2.75C8 2.47386 7.77614 2.25 7.5 2.25C7.22386 2.25 7 2.47386 7 2.75V7H2.75C2.47386 7 2.25 7.22386 2.25 7.5C2.25 7.77614 2.47386 8 2.75 8H7V12.25C7 12.5261 7.22386 12.75 7.5 12.75C7.77614 12.75 8 12.5261 8 12.25V8H12.25C12.5261 8 12.75 7.77614 12.75 7.5C12.75 7.22386 12.5261 7 12.25 7H8V2.75Z';
const HIDE_MORE_ICON_PATH =
  'M2.25 7.5C2.25 7.22386 2.47386 7 2.75 7H12.25C12.5261 7 12.75 7.22386 12.75 7.5C12.75 7.77614 12.5261 8 12.25 8H2.75C2.47386 8 2.25 7.77614 2.25 7.5Z';
const EXPAND_ALL_ICON_PATH =
  'M3.85355 2.14645C3.65829 1.95118 3.34171 1.95118 3.14645 2.14645C2.95118 2.34171 2.95118 2.65829 3.14645 2.85355L7.14645 6.85355C7.34171 7.04882 7.65829 7.04882 7.85355 6.85355L11.8536 2.85355C12.0488 2.65829 12.0488 2.34171 11.8536 2.14645C11.6583 1.95118 11.3417 1.95118 11.1464 2.14645L7.5 5.79289L3.85355 2.14645ZM3.85355 8.14645C3.65829 7.95118 3.34171 7.95118 3.14645 8.14645C2.95118 8.34171 2.95118 8.65829 3.14645 8.85355L7.14645 12.8536C7.34171 13.0488 7.65829 13.0488 7.85355 12.8536L11.8536 8.85355C12.0488 8.65829 12.0488 8.34171 11.8536 8.14645C11.6583 7.95118 11.3417 7.95118 11.1464 8.14645L7.5 11.7929L3.85355 8.14645Z';

/** Rendered toolbar height and minimum vertical separation between visible row controls. */
const TRACE_LANE_FOLD_TOOLBAR_HEIGHT = 20;

/** Places the row-space anchor six pixels below the toolbar's top edge. */
const TRACE_LANE_FOLD_TOOLBAR_ANCHOR_OFFSET = 6;

/** Resolve colors through inherited deck variables so theme changes need no widget rebuild. */
function getDeckThemeVariable(variableName: keyof typeof LightTheme): string {
  return `var(${variableName}, ${LightTheme[variableName]})`;
}

const TRACE_LANE_FOLD_TOOLBAR_COLORS = {
  background: getDeckThemeVariable('--button-background'),
  divider: getDeckThemeVariable('--button-stroke'),
  hover: getDeckThemeVariable('--menu-item-hover'),
  icon: getDeckThemeVariable('--button-icon-idle'),
  iconHover: getDeckThemeVariable('--button-icon-hover'),
  shadow: getDeckThemeVariable('--button-shadow'),
  text: getDeckThemeVariable('--button-text'),
} as const;

const TRACE_LANE_FOLD_TOOLBAR_CSS = `
.trace-lane-fold-toolbar {
  position: absolute;
  top: 0;
  left: 50%;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: ${TRACE_LANE_FOLD_TOOLBAR_HEIGHT}px;
  padding: 0 5px 0 7px;
  border: 1px solid ${TRACE_LANE_FOLD_TOOLBAR_COLORS.divider};
  border-radius: var(--button-corner-radius, 6px);
  background: ${TRACE_LANE_FOLD_TOOLBAR_COLORS.background};
  color: ${TRACE_LANE_FOLD_TOOLBAR_COLORS.text};
  box-shadow: ${TRACE_LANE_FOLD_TOOLBAR_COLORS.shadow};
  font: 500 12px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  pointer-events: auto;
  white-space: nowrap;
  will-change: transform;
}

.trace-lane-fold-count,
.trace-lane-fold-actions {
  display: inline-flex;
  align-items: center;
}

.trace-lane-fold-count {
  gap: 3px;
  color: ${TRACE_LANE_FOLD_TOOLBAR_COLORS.text};
  font-size: 11px;
  font-weight: 400;
}

.trace-lane-fold-visible {
  font-weight: 500;
}

.trace-lane-fold-actions {
  gap: 2px;
}

.trace-lane-fold-tooltip-anchor {
  position: relative;
  display: inline-flex;
}

.trace-lane-fold-tooltip {
  position: absolute;
  z-index: 2147483647;
  bottom: calc(100% + 6px);
  left: 50%;
  padding: 5px 7px;
  border: var(--menu-border, 1px solid rgba(148, 163, 184, 0.28));
  border-radius: 6px;
  background: var(--menu-background, rgba(15, 23, 42, 0.94));
  color: var(--menu-text, white);
  box-shadow: var(--menu-shadow, 0 6px 16px rgba(15, 23, 42, 0.18));
  font: 500 11px/1.3 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  opacity: 0;
  pointer-events: none;
  transform: translate(-50%, 2px);
  transition: opacity 80ms ease, transform 80ms ease;
  white-space: nowrap;
}

.trace-lane-fold-tooltip-anchor:hover .trace-lane-fold-tooltip,
.trace-lane-fold-tooltip-anchor:focus-within .trace-lane-fold-tooltip {
  opacity: 1;
  transform: translate(-50%, 0);
}

.trace-lane-fold-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: calc(var(--button-corner-radius, 6px) - 2px);
  background: transparent;
  color: ${TRACE_LANE_FOLD_TOOLBAR_COLORS.icon};
  cursor: pointer;
}

.trace-lane-fold-button:hover:not(:disabled),
.trace-lane-fold-button:focus-visible {
  background: ${TRACE_LANE_FOLD_TOOLBAR_COLORS.hover};
  color: ${TRACE_LANE_FOLD_TOOLBAR_COLORS.iconHover};
}

.trace-lane-fold-button:focus-visible {
  outline: 2px solid hsl(var(--ring, 221.2 83.2% 53.3%));
  outline-offset: 0;
}

.trace-lane-fold-button:disabled {
  cursor: default;
  opacity: 0.38;
}

.trace-lane-fold-divider {
  width: 1px;
  height: 12px;
  margin: 0 2px;
  background: ${TRACE_LANE_FOLD_TOOLBAR_COLORS.divider};
}
`;

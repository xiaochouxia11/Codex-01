/** @jsxImportSource preact */
import { Widget } from '@deck.gl/core';
import { render } from 'preact';

import { commandManager } from '../lib/commands/command-manager';
import { KeyboardShortcutsManager } from '../lib/keyboard-shortcuts/keyboard-shortcuts-manager';
import { asPanelContainer, PanelContentRenderer } from './panel-containers';

import type { KeyboardShortcut } from '../lib/keyboard-shortcuts/keyboard-shortcuts';
import type { Panel, PanelContentContainer } from './panel-containers';
import type { WidgetPlacement, WidgetProps } from '@deck.gl/core';
import type { JSX } from 'preact';

/**
 * Creates an encoded SVG mask data URI for widget icons.
 */
function makeSvgMaskIcon(innerMarkup: string, viewBox = '0 0 24 24'): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${innerMarkup}</svg>`,
  )}`;
}

/**
 * Returns the default panel icon used by sidebar triggers.
 */
function getDefaultSidebarPanelIcon(): string {
  return makeSvgMaskIcon(
    '<path fill="black" d="M5 5.5A1.5 1.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.5v-13Zm3 0v13h9v-13H8Zm-1 0h-.5v13H7v-13Z" />',
  );
}

/**
 * Trigger and panel configuration for an edge-attached sidebar panel.
 */
export type PanelSidebarProps = WidgetProps & {
  /** The content container to show when the sidebar is open. */
  container?: PanelContentContainer;
  /** Optional shorthand panel. When supplied, shown directly in the sidebar body. */
  panel?: Panel;
  /** Button placement anchor used for the trigger. */
  placement?: WidgetPlacement;
  /** Optional panel title shown in the header. */
  title?: string;
  /** Whether to render the sidebar title bar chrome. */
  showTitleBar?: boolean;
  /** Whether to render the close button in the title bar. */
  showCloseButton?: boolean;
  /** Optional trigger button label visible in the UI. */
  triggerLabel?: string;
  /** Optional trigger icon. */
  triggerIcon?: string;
  /** Hides the trigger when trigger behavior is implemented externally. */
  hideTrigger?: boolean;
  /** Whether to render the compact side-handle trigger style. */
  button?: boolean;
  /** Uncontrolled default open state. */
  defaultOpen?: boolean;
  /** Controlled open state. If supplied, callers own open/closed state. */
  open?: boolean;
  /** Called when user intent changes open/closed state. */
  onOpenChange?: (open: boolean) => void;
  /** Optional keyboard shortcuts that open this sidebar. */
  openShortcuts?: KeyboardShortcut[];
  /** Optional keyboard shortcuts to register while this widget is mounted. */
  shortcuts?: KeyboardShortcut[];
  /** Command id used by the trigger and registered open shortcuts. */
  commandId?: string;
  /** Which side of the viewport the sidebar docks to. */
  side?: 'left' | 'right';
  /** Width of the sidebar panel in pixels. */
  widthPx?: number;
  /** Outer viewport margin applied to the docked panel. */
  viewportMarginPx?: number;
  /** Whether the trigger should slide beside the panel while the sidebar is open. */
  dockTriggerWhenOpen?: boolean;
  /** Whether to render a document backdrop while open. */
  showBackdrop?: boolean;
};

/**
 * Renders the edge-attached sidebar shell and optional handle control.
 */
function PanelSidebarView({
  container,
  title,
  side,
  triggerLabel,
  triggerIcon,
  shortcutKeyHTML,
  open,
  button,
  hideTrigger,
  showTitleBar,
  showCloseButton,
  panelWidthPx,
  viewportMarginPx,
  dockTriggerWhenOpen,
  showBackdrop,
  onOpenChange,
}: {
  /** Container rendered inside the sidebar body. */
  container: PanelContentContainer;
  /** Title rendered in the sidebar header. */
  title: string;
  /** Which side of the viewport the panel docks to. */
  side: 'left' | 'right';
  /** Label used in trigger button titles. */
  triggerLabel: string;
  /** Primary icon rendered in the trigger button. */
  triggerIcon?: string;
  /** Optional keyboard shortcut label appended to the trigger tooltip. */
  shortcutKeyHTML?: string;
  /** Whether the sidebar is open. */
  open: boolean;
  /** Whether to render the compact side-handle trigger style. */
  button: boolean;
  /** Whether the trigger button should be hidden. */
  hideTrigger: boolean;
  /** Whether to render the sidebar title bar chrome. */
  showTitleBar: boolean;
  /** Whether to render the close button in the title bar. */
  showCloseButton: boolean;
  /** Width of the docked sidebar panel in pixels. */
  panelWidthPx: number;
  /** Outer viewport margin applied to the docked panel. */
  viewportMarginPx: number;
  /** Whether the trigger should slide beside the panel while the sidebar is open. */
  dockTriggerWhenOpen: boolean;
  /** Whether to render a backdrop while open. */
  showBackdrop: boolean;
  /** Callback used to update sidebar open state. */
  onOpenChange: (next: boolean) => void;
}) {
  const shouldRenderShell = open || !hideTrigger;
  const panelWidthWithHandlePx = hideTrigger
    ? panelWidthPx
    : panelWidthPx + SIDEBAR_HANDLE_WIDTH_PX + SIDEBAR_HANDLE_GAP_PX;
  const handleTitle = getWidgetTooltipTitle(
    open ? `Close ${triggerLabel}` : triggerLabel,
    shortcutKeyHTML,
  );
  const handleChevron = getSidebarHandleChevron(side, open);

  return (
    <div>
      {open && showBackdrop ? (
        <button
          aria-label={`Close ${title}`}
          type="button"
          style={SIDEBAR_BACKDROP_STYLE}
          onPointerDown={() => onOpenChange(false)}
          onPointerUp={() => onOpenChange(false)}
          onClick={() => onOpenChange(false)}
        />
      ) : null}
      {!shouldRenderShell ? null : (
        <aside style={SIDEBAR_PANEL_WRAPPER_STYLE(viewportMarginPx)} aria-label={title}>
          <div
            data-sidebar-shell=""
            style={SIDEBAR_SHELL_STYLE(side, panelWidthPx, panelWidthWithHandlePx, open)}
            onPointerDown={stopPropagation}
            onPointerMove={stopPropagation}
            onPointerUp={stopPropagation}
            onMouseDown={stopPropagation}
            onMouseMove={stopPropagation}
            onMouseUp={stopPropagation}
            onTouchStart={stopPropagation}
            onTouchMove={stopPropagation}
            onTouchEnd={stopPropagation}
            onClick={stopPropagation}
            onDblClick={stopPropagation}
            onContextMenu={stopPropagation}
            onWheel={stopPropagation}
          >
            {!hideTrigger ? (
              <div data-sidebar-handle="" style={SIDEBAR_HANDLE_WRAPPER_STYLE}>
                {button ? (
                  <button
                    type="button"
                    data-sidebar-handle-button=""
                    aria-label={handleTitle}
                    title={handleTitle}
                    style={SIDEBAR_HANDLE_BUTTON_STYLE(
                      open,
                      side,
                      panelWidthPx,
                      viewportMarginPx,
                      dockTriggerWhenOpen,
                    )}
                    onClick={() => onOpenChange(!open)}
                  >
                    {triggerIcon ? (
                      <span aria-hidden="true" style={getSidebarHandleIconStyle(triggerIcon)}>
                        {!isMaskIcon(triggerIcon) ? triggerIcon : null}
                      </span>
                    ) : null}
                    <span aria-hidden="true" style={getSidebarHandleChevronStyle()}>
                      {handleChevron}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label={handleTitle}
                    title={handleTitle}
                    style={SIDEBAR_TRIGGER_STYLE}
                    onPointerUp={() => onOpenChange(!open)}
                  >
                    {triggerLabel}
                  </button>
                )}
              </div>
            ) : null}
            <div
              style={SIDEBAR_PANEL_STYLE(side, panelWidthPx, open)}
              role="dialog"
              aria-label={title}
              aria-hidden={open ? 'false' : 'true'}
            >
              {showTitleBar ? (
                <header style={SIDEBAR_HEADER_STYLE}>
                  <span style={SIDEBAR_HEADER_TITLE_STYLE}>{title}</span>
                  {showCloseButton ? (
                    <button
                      type="button"
                      aria-label="Close"
                      style={SIDEBAR_CLOSE_BUTTON_STYLE}
                      onPointerDown={stopPropagation}
                      onClick={() => onOpenChange(false)}
                    >
                      ×
                    </button>
                  ) : null}
                </header>
              ) : null}
              <div style={SIDEBAR_CONTENT_STYLE}>
                <PanelContentRenderer container={container} />
              </div>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}

function getWidgetTooltipTitle(label: string, shortcutKeyHTML?: string): string {
  return shortcutKeyHTML ? `${label} (${shortcutKeyHTML})` : label;
}

/**
 * Returns the visible chevron for the sidebar side and state.
 */
function getSidebarHandleChevron(side: 'left' | 'right', open: boolean): string {
  if (side === 'left') {
    return open ? '‹' : '›';
  }
  return open ? '›' : '‹';
}

/**
 * Returns true when a trigger icon should be rendered as a CSS mask URL.
 */
function isMaskIcon(icon: string): boolean {
  return icon.startsWith('data:') || icon.startsWith('http:') || icon.startsWith('https:');
}

/**
 * Normalizes the configured sidebar width.
 */
function normalizeSidebarWidthPx(widthPx: number): number {
  const clamped = Math.max(220, Math.floor(widthPx));
  return Number.isFinite(clamped) ? clamped : 360;
}

/**
 * Reparents a deck widget root to the full overlay root so the sidebar spans the full edge.
 */
function reparentToOverlayRoot(rootElement: HTMLElement): HTMLElement | null {
  const placementElement = rootElement.parentElement;
  const overlayElement = placementElement?.parentElement;

  if (!isElementNode(placementElement) || !isElementNode(overlayElement)) {
    return null;
  }

  if (rootElement.parentElement !== overlayElement) {
    overlayElement.appendChild(rootElement);
  }

  return overlayElement;
}

/**
 * Returns true for HTMLElement-like nodes.
 */
function isElementNode(value: Element | null | undefined): value is HTMLElement {
  return Boolean(value && value.nodeType === 1);
}

/**
 * Applies full-edge overlay positioning to the deck widget root.
 */
function applySidebarRootStyle(
  rootElement: HTMLElement,
  side: 'left' | 'right',
  open: boolean,
): void {
  rootElement.style.position = 'absolute';
  rootElement.style.top = 'var(--widget-margin, 12px)';
  rootElement.style.bottom = 'var(--widget-margin, 12px)';
  rootElement.style.left = side === 'left' ? '-1px' : 'var(--widget-margin, 12px)';
  rootElement.style.right = side === 'right' ? '-1px' : 'var(--widget-margin, 12px)';
  rootElement.style.width = 'auto';
  rootElement.style.height = 'auto';
  rootElement.style.margin = '0';
  rootElement.style.overflow = 'hidden';
  rootElement.style.pointerEvents = 'none';
  rootElement.style.zIndex = open ? SIDEBAR_OPEN_CONTAINER_Z_INDEX : SIDEBAR_OVERLAY_Z_INDEX;
}

/**
 * Returns the deck canvas element when one is available.
 */
function getDeckCanvasElement(deck: unknown): HTMLElement | null {
  const canvas = (deck as { canvas?: HTMLElement | null } | undefined)?.canvas;
  return canvas instanceof HTMLElement ? canvas : null;
}

/**
 * Moves keyboard focus back to the deck canvas.
 */
function focusDeckCanvas(deck: unknown): void {
  const canvas = getDeckCanvasElement(deck);
  if (!canvas) {
    return;
  }
  if (canvas.tabIndex < 0) {
    canvas.tabIndex = 0;
  }
  queueMicrotask(() => {
    if (!canvas.isConnected) {
      return;
    }
    canvas.focus({ preventScroll: true });
  });
}

/**
 * Normalizes panel-container/panel inputs into a concrete panel container.
 */
function asContainer(container?: PanelContentContainer, panel?: Panel): PanelContentContainer {
  if (container !== undefined) {
    return container;
  }
  if (panel !== undefined) {
    return asPanelContainer(panel);
  }
  return {
    kind: 'panel',
    props: {
      panel: {
        id: 'empty-sidebar-panel',
        title: 'Empty',
        content: <div />,
      },
    },
  };
}

/**
 * Stops bubbling from inner sidebar controls so parent listeners do not receive the interaction.
 */
function stopPropagation(event: Event): void {
  event.stopPropagation();
}

/**
 * Edge-attached panel container with an optional side handle for open/close control.
 */
export class PanelSidebar extends Widget<PanelSidebarProps> {
  static override defaultProps = {
    ...Widget.defaultProps,
    id: 'sidebar-widget',
    placement: 'top-left',
    title: 'Sidebar',
    showTitleBar: true,
    showCloseButton: false,
    triggerLabel: 'Open sidebar',
    triggerIcon: getDefaultSidebarPanelIcon(),
    panel: undefined,
    hideTrigger: false,
    button: true,
    defaultOpen: true,
    onOpenChange: undefined,
    open: undefined,
    openShortcuts: [],
    shortcuts: [],
    commandId: undefined,
    side: 'left',
    widthPx: 320,
    viewportMarginPx: 12,
    dockTriggerWhenOpen: false,
    showBackdrop: false,
    container: {
      kind: 'panel',
      props: {
        panel: {
          id: 'empty-sidebar-panel',
          title: 'Empty',
          content: <div />,
        },
      },
    } satisfies PanelContentContainer,
  } satisfies WidgetProps & PanelSidebarProps;

  className = SIDEBAR_WIDGET_CLASS;
  placement: WidgetPlacement = PanelSidebar.defaultProps.placement;
  triggerLabel: string = PanelSidebar.defaultProps.triggerLabel;
  triggerIcon: string | undefined = PanelSidebar.defaultProps.triggerIcon;
  hideTrigger: boolean = PanelSidebar.defaultProps.hideTrigger;
  button: boolean = PanelSidebar.defaultProps.button;
  title = PanelSidebar.defaultProps.title;
  showTitleBar: boolean = PanelSidebar.defaultProps.showTitleBar;
  showCloseButton: boolean = PanelSidebar.defaultProps.showCloseButton;
  isOpen = false;
  side: 'left' | 'right' = PanelSidebar.defaultProps.side;
  widthPx: number = PanelSidebar.defaultProps.widthPx;
  viewportMarginPx: number = PanelSidebar.defaultProps.viewportMarginPx;
  dockTriggerWhenOpen: boolean = PanelSidebar.defaultProps.dockTriggerWhenOpen;
  showBackdrop: boolean = PanelSidebar.defaultProps.showBackdrop;
  #hasOpenStateInitialized = false;
  #container: PanelContentContainer = PanelSidebar.defaultProps.container;
  #isControlled = false;
  #openChange: ((open: boolean) => void) | undefined = undefined;
  #rootElement: HTMLElement | null = null;
  #isDocumentKeyListenerAttached = false;
  #keyboardShortcutsManager: KeyboardShortcutsManager | null = null;
  #openShortcuts: KeyboardShortcut[] = PanelSidebar.defaultProps.openShortcuts;
  #shortcuts: KeyboardShortcut[] = PanelSidebar.defaultProps.shortcuts;
  /** Command id registered for toggling the sidebar open state. */
  commandId = '';

  /**
   * Creates a sidebar panel.
   */
  constructor(props: Partial<PanelSidebarProps> = {}) {
    super({
      ...PanelSidebar.defaultProps,
      ...props,
      container: asContainer(props.container, props.panel),
      triggerIcon: props.triggerIcon ?? getDefaultSidebarPanelIcon(),
    } as PanelSidebarProps);
    this.setProps(this.props);
  }

  override setProps(props: Partial<PanelSidebarProps>): void {
    this.#setDisplayProps(props);
    this.#setContainerProps(props);
    this.#setOpenProps(props);
    if (props.openShortcuts !== undefined) {
      this.#openShortcuts = props.openShortcuts;
      this.#restartKeyboardShortcutsManager();
    }
    if (props.shortcuts !== undefined) {
      this.#shortcuts = props.shortcuts;
      this.#restartKeyboardShortcutsManager();
    }
    this.#render();
    super.setProps(props);
  }

  override onAdd(): void {
    this.#restartKeyboardShortcutsManager();
    this.#render();
  }

  override onRemove(): void {
    this.#detachDocumentKeyListener();
    if (this.#keyboardShortcutsManager) {
      this.#keyboardShortcutsManager.stop();
      this.#keyboardShortcutsManager = null;
    }
    if (this.#rootElement) {
      render(null, this.#rootElement);
    }
  }

  override onRenderHTML(rootElement: HTMLElement): void {
    this.#rootElement = rootElement;
    const className = ['deck-widget', this.className, this.props.className]
      .filter(Boolean)
      .join(' ');
    rootElement.className = className;
    reparentToOverlayRoot(rootElement);
    applySidebarRootStyle(rootElement, this.side, this.isOpen);
    this.#render();
  }

  #handleOpenChange = (nextOpen: boolean): void => {
    if (!this.#isControlled) {
      this.isOpen = nextOpen;
    }
    this.#openChange?.(nextOpen);
    this.#render();
    if (!nextOpen) {
      focusDeckCanvas(this.deck);
    }
  };

  /**
   * Opens the sidebar from a registered keyboard shortcut.
   */
  #handleKeyboardOpen = (): void => {
    this.#handleOpenChange(true);
  };

  #setDisplayProps(props: Partial<PanelSidebarProps>): void {
    if (props.placement !== undefined) {
      this.placement = props.placement;
    }
    if (props.triggerLabel !== undefined) {
      this.triggerLabel = props.triggerLabel;
    }
    if (props.triggerIcon !== undefined) {
      this.triggerIcon = props.triggerIcon;
    }
    if (props.hideTrigger !== undefined) {
      this.hideTrigger = props.hideTrigger;
    }
    if (props.button !== undefined) {
      this.button = props.button;
    }
    if (props.title !== undefined) {
      this.title = props.title;
    }
    if (props.showTitleBar !== undefined) {
      this.showTitleBar = props.showTitleBar;
    }
    if (props.showCloseButton !== undefined) {
      this.showCloseButton = props.showCloseButton;
    }
    if (props.side !== undefined) {
      this.side = props.side;
    }
    if (props.widthPx !== undefined) {
      this.widthPx = normalizeSidebarWidthPx(props.widthPx);
    }
    if (props.viewportMarginPx !== undefined) {
      this.viewportMarginPx = Math.max(0, Math.floor(props.viewportMarginPx));
    }
    if (props.showBackdrop !== undefined) {
      this.showBackdrop = props.showBackdrop;
    }
    if (props.dockTriggerWhenOpen !== undefined) {
      this.dockTriggerWhenOpen = props.dockTriggerWhenOpen;
    }
    this.commandId = props.commandId ?? (this.commandId || `${this.props.id ?? this.id}.toggle`);
    commandManager.registerCommand({
      id: this.commandId,
      do: () => this.#handleOpenChange(!this.isOpen),
    });
  }

  #setContainerProps(props: Partial<PanelSidebarProps>): void {
    if (props.container !== undefined) {
      this.#container = props.container;
    } else if (props.panel !== undefined) {
      this.#container = asContainer(undefined, props.panel);
    }
    if (props.onOpenChange !== undefined) {
      this.#openChange = props.onOpenChange;
    }
  }

  #setOpenProps(props: Partial<PanelSidebarProps>): void {
    this.#isControlled = props.open !== undefined;
    if (props.open !== undefined) {
      this.isOpen = props.open;
      this.#hasOpenStateInitialized = true;
      return;
    }
    if (!this.#hasOpenStateInitialized && props.defaultOpen !== undefined) {
      this.isOpen = props.defaultOpen;
      this.#hasOpenStateInitialized = true;
    }
  }

  #restartKeyboardShortcutsManager(): void {
    if (this.#keyboardShortcutsManager) {
      this.#keyboardShortcutsManager.stop();
      this.#keyboardShortcutsManager = null;
    }
    // @ts-expect-error Accessing protected member 'eventManager'.
    const eventManager = this.deck?.eventManager;
    if (!eventManager || (this.#openShortcuts.length === 0 && this.#shortcuts.length === 0)) {
      return;
    }
    this.#keyboardShortcutsManager = new KeyboardShortcutsManager(eventManager, [
      ...this.#openShortcuts.map((shortcut) => ({
        ...shortcut,
        commandId: shortcut.commandId ?? this.commandId,
        onKeyPress: this.#handleKeyboardOpen,
      })),
      ...this.#shortcuts,
    ]);
    this.#keyboardShortcutsManager.start();
  }

  #handleDocumentKeyDown = (event: KeyboardEvent): void => {
    if (!this.isOpen || event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    this.#handleOpenChange(false);
  };

  #syncDocumentKeyListener(): void {
    if (this.isOpen) {
      if (!this.#isDocumentKeyListenerAttached) {
        document.addEventListener('keydown', this.#handleDocumentKeyDown);
        this.#isDocumentKeyListenerAttached = true;
      }
      return;
    }
    this.#detachDocumentKeyListener();
  }

  #detachDocumentKeyListener(): void {
    if (!this.#isDocumentKeyListenerAttached) {
      return;
    }
    document.removeEventListener('keydown', this.#handleDocumentKeyDown);
    this.#isDocumentKeyListenerAttached = false;
  }

  #render = (): void => {
    if (!this.#rootElement) {
      return;
    }
    this.#syncDocumentKeyListener();
    applySidebarRootStyle(this.#rootElement, this.side, this.isOpen);
    render(
      <PanelSidebarView
        container={this.#container}
        title={this.title}
        side={this.side}
        triggerLabel={this.triggerLabel}
        triggerIcon={this.triggerIcon}
        shortcutKeyHTML={
          this.#keyboardShortcutsManager?.getKeyHTML(this.commandId) ??
          KeyboardShortcutsManager.getKeyHTML(this.commandId)
        }
        open={this.isOpen}
        button={this.button}
        hideTrigger={this.hideTrigger}
        showTitleBar={this.showTitleBar}
        showCloseButton={this.showCloseButton}
        panelWidthPx={this.widthPx}
        viewportMarginPx={this.viewportMarginPx}
        dockTriggerWhenOpen={this.dockTriggerWhenOpen}
        showBackdrop={this.showBackdrop}
        onOpenChange={this.#handleOpenChange}
      />,
      this.#rootElement,
    );
  };
}

const SIDEBAR_WIDGET_CLASS = 'deck-widget-sidebar';
const SIDEBAR_OPEN_CONTAINER_Z_INDEX = '2100';
const SIDEBAR_OVERLAY_Z_INDEX = '35';
const SIDEBAR_TRANSITION_DURATION_MS = 320;
const SIDEBAR_HANDLE_WIDTH_PX = 36;
const SIDEBAR_HANDLE_GAP_PX = 8;

/**
 * Returns the trigger wrapper style, including the animated docked offset while open.
 */
const SIDEBAR_TRIGGER_STYLE: JSX.CSSProperties = {
  border: '1px solid var(--menu-border, rgba(148, 163, 184, 0.35))',
  borderRadius: '6px',
  background: 'var(--menu-background, #fff)',
  color: 'var(--button-text, rgb(24, 24, 26))',
  fontSize: '12px',
  lineHeight: '1.1',
  padding: '8px 10px',
  cursor: 'pointer',
};

const SIDEBAR_BACKDROP_STYLE: JSX.CSSProperties = {
  position: 'fixed',
  inset: '0',
  backgroundColor: 'rgba(17, 24, 39, 0.18)',
  border: 'none',
  padding: '0',
  margin: '0',
  zIndex: 2101,
  pointerEvents: 'auto',
};

const SIDEBAR_PANEL_WRAPPER_STYLE = (viewportMarginPx: number): JSX.CSSProperties => ({
  position: 'absolute',
  inset: `${viewportMarginPx}px`,
  pointerEvents: 'none',
  zIndex: 2102,
});

const SIDEBAR_SHELL_STYLE = (
  side: 'left' | 'right',
  panelWidthPx: number,
  panelWidthWithHandlePx: number,
  open: boolean,
): JSX.CSSProperties => ({
  position: 'absolute',
  top: '0',
  bottom: '0',
  [side]: '0',
  width: `${panelWidthWithHandlePx}px`,
  display: 'flex',
  flexDirection: side === 'left' ? 'row-reverse' : 'row',
  alignItems: 'flex-start',
  pointerEvents: 'auto',
  transform: open
    ? 'translateX(0px)'
    : `translateX(${side === 'left' ? -panelWidthPx : panelWidthPx}px)`,
  transition: `transform ${SIDEBAR_TRANSITION_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`,
  willChange: 'transform',
  gap: `${SIDEBAR_HANDLE_GAP_PX}px`,
});

const SIDEBAR_HANDLE_WRAPPER_STYLE: JSX.CSSProperties = {
  width: `${SIDEBAR_HANDLE_WIDTH_PX}px`,
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'center',
  pointerEvents: 'auto',
};

const SIDEBAR_HANDLE_BUTTON_STYLE = (
  open: boolean,
  side: 'left' | 'right',
  panelWidthPx: number,
  viewportMarginPx: number,
  dockTriggerWhenOpen: boolean,
): JSX.CSSProperties => ({
  width: `${SIDEBAR_HANDLE_WIDTH_PX}px`,
  minWidth: `${SIDEBAR_HANDLE_WIDTH_PX}px`,
  height: '40px',
  border: 'var(--button-inner-stroke, 1px solid rgba(148, 163, 184, 0.35))',
  borderRadius: '2px',
  background: 'var(--button-background, #fff)',
  backdropFilter: 'var(--button-backdrop-filter, unset)',
  color: 'var(--button-text, rgb(24, 24, 26))',
  boxShadow: 'var(--button-shadow, 0px 0px 8px 0px rgba(0, 0, 0, 0.25))',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '2px',
  cursor: 'pointer',
  pointerEvents: 'auto',
  padding: '0',
  transform: dockTriggerWhenOpen
    ? getSidebarTriggerTransform(open, side, panelWidthPx, viewportMarginPx)
    : 'translateX(0)',
  transition: `transform ${SIDEBAR_TRANSITION_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1), background-color ${SIDEBAR_TRANSITION_DURATION_MS}ms ease, border-color ${SIDEBAR_TRANSITION_DURATION_MS}ms ease`,
});

/**
 * Returns the trigger translation used to dock the control beside the sidebar.
 */
function getSidebarTriggerTransform(
  open: boolean,
  side: 'left' | 'right',
  panelWidthPx: number,
  viewportMarginPx: number,
): string {
  if (!open) {
    return 'translateX(0)';
  }
  const openOffset = `calc(min(calc(100vw - ${viewportMarginPx * 2}px), ${panelWidthPx}px) + ${SIDEBAR_HANDLE_GAP_PX}px)`;
  return side === 'left' ? `translateX(${openOffset})` : `translateX(calc(-1 * ${openOffset}))`;
}

/**
 * Returns the primary handle icon style.
 */
function getSidebarHandleIconStyle(icon: string): JSX.CSSProperties {
  const baseStyle: JSX.CSSProperties = {
    display: 'block',
    width: '14px',
    height: '14px',
    flex: '0 0 auto',
    fontSize: '12px',
    fontWeight: 700,
    lineHeight: '1',
    color: 'var(--button-icon-idle, #616166)',
    transition: `color ${SIDEBAR_TRANSITION_DURATION_MS}ms ease, background-color ${SIDEBAR_TRANSITION_DURATION_MS}ms ease`,
  };
  if (!isMaskIcon(icon)) {
    return baseStyle;
  }
  return {
    ...baseStyle,
    backgroundColor: 'var(--button-icon-idle, #616166)',
    color: 'transparent',
    maskImage: `url('${icon}')`,
    WebkitMaskImage: `url('${icon}')`,
    maskRepeat: 'no-repeat',
    WebkitMaskRepeat: 'no-repeat',
    maskPosition: 'center',
    WebkitMaskPosition: 'center',
    maskSize: 'contain',
    WebkitMaskSize: 'contain',
  };
}

/**
 * Returns the handle chevron style.
 */
function getSidebarHandleChevronStyle(): JSX.CSSProperties {
  return {
    display: 'block',
    fontSize: '22px',
    fontWeight: 700,
    lineHeight: '1',
    transform: 'translateY(-1px)',
    color: 'var(--button-icon-idle, #616166)',
    transition: `color ${SIDEBAR_TRANSITION_DURATION_MS}ms ease, transform ${SIDEBAR_TRANSITION_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`,
  };
}

const SIDEBAR_PANEL_STYLE = (
  side: 'left' | 'right',
  panelWidthPx: number,
  open: boolean,
): JSX.CSSProperties => ({
  pointerEvents: 'auto',
  width: `${panelWidthPx}px`,
  maxWidth: `min(84vw, ${panelWidthPx}px)`,
  minWidth: `${Math.min(panelWidthPx, 260)}px`,
  height: '100%',
  borderLeft:
    side === 'right' ? '1px solid var(--menu-border, rgba(148, 163, 184, 0.35))' : undefined,
  borderRight:
    side === 'left' ? '1px solid var(--menu-border, rgba(148, 163, 184, 0.35))' : undefined,
  background: 'var(--menu-background, #fff)',
  color: 'var(--menu-text, rgb(24, 24, 26))',
  boxShadow: 'var(--menu-shadow, -8px 0 25px rgba(0, 0, 0, 0.22))',
  display: 'flex',
  flexDirection: 'column',
  opacity: open ? 1 : 0.98,
});

const SIDEBAR_HEADER_STYLE: JSX.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
  padding: '10px 12px',
  borderBottom: 'var(--menu-divider, var(--menu-border, 1px solid rgba(148, 163, 184, 0.25)))',
  backgroundColor:
    'var(--menu-weak-background, var(--button-background, var(--menu-background, #fff)))',
  color: 'var(--menu-text, rgb(24, 24, 26))',
  fontSize: '13px',
  fontWeight: 700,
};

const SIDEBAR_HEADER_TITLE_STYLE: JSX.CSSProperties = {
  margin: 0,
  fontSize: '13px',
  fontWeight: 700,
};

const SIDEBAR_CLOSE_BUTTON_STYLE: JSX.CSSProperties = {
  width: '24px',
  height: '24px',
  borderRadius: '999px',
  border: 'var(--menu-inner-border, 1px solid rgba(148, 163, 184, 0.35))',
  backgroundColor: 'transparent',
  color: 'var(--button-text, rgb(24, 24, 26))',
  cursor: 'pointer',
};

const SIDEBAR_CONTENT_STYLE: JSX.CSSProperties = {
  flex: 1,
  overflow: 'auto',
  padding: '16px',
};

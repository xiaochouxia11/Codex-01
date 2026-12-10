/** @jsxImportSource preact */
// Ported from deck.gl-community/modules/widgets/src/widget-panels/modal-widget.tsx.

import { Widget } from '@deck.gl/core';
import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import {
  asPanelContainer,
  commandManager,
  IconButton,
  KeyboardShortcutsManager,
  makeTextIcon,
  PanelContentRenderer,
  WidgetTooltip,
} from '../../panels';

import type {
  KeyboardShortcut,
  Panel,
  PanelContentContainer,
  WidgetTooltipPlacement,
} from '../../panels';
import type { WidgetPlacement, WidgetProps } from '@deck.gl/core';
import type { JSX } from 'preact';

/** Pointer snapshot used while a modal dialog drag is active. */
type ModalDragState = {
  /** Pointer x-coordinate where the drag started. */
  startX: number;
  /** Pointer y-coordinate where the drag started. */
  startY: number;
  /** Dialog x-offset when the drag started. */
  originX: number;
  /** Dialog y-offset when the drag started. */
  originY: number;
};

/** Initial screen placement modes for an open modal dialog wrapper. */
export type ModalDialogPlacement = 'center' | 'left';

/** Trigger and panel configuration for a modal-style widget. */
export type ModalWidgetProps = WidgetProps & {
  /** The content container to show when the modal is open. */
  container?: PanelContentContainer;
  /** Optional shorthand panel. When supplied, shown directly in the modal body. */
  panel?: Panel;
  /** Button and panel placement anchor. */
  placement?: WidgetPlacement;
  /** Optional modal title shown in the header. */
  title?: string;
  /** Whether to render the modal title bar chrome. */
  showTitleBar?: boolean;
  /** Controls whether the open panel blocks pointer interaction outside itself. */
  presentation?: 'modal' | 'floating';
  /** Whether the dialog can be dragged by its title bar or configured drag handle. */
  draggable?: boolean;
  /** Optional selector for the element that starts a dialog drag. */
  dragHandleSelector?: string;
  /** Optional trigger button label visible in the UI. */
  triggerLabel?: string;
  /** Optional trigger icon. Defaults to a menu-like glyph. */
  triggerIcon?: string;
  /** Optional inline style applied to the trigger wrapper. */
  triggerStyle?: JSX.CSSProperties;
  /** Optional inline style applied to the trigger button. */
  triggerButtonStyle?: JSX.CSSProperties;
  /** Optional inline style applied to the trigger icon. */
  triggerIconStyle?: JSX.CSSProperties;
  /** Optional inline style merged into the dialog panel. */
  dialogStyle?: JSX.CSSProperties;
  /** Initial screen placement for the dialog wrapper. */
  dialogPlacement?: ModalDialogPlacement;
  /** Optional inline style merged into the dialog body. */
  contentStyle?: JSX.CSSProperties;
  /** Hides the trigger when trigger behavior is implemented externally. */
  hideTrigger?: boolean;
  /** Hides modal chrome close controls when content renders its own close action. */
  hideCloseButton?: boolean;
  /** Uncontrolled default open state. */
  defaultOpen?: boolean;
  /** Controlled open state. If supplied, callers own open/closed state. */
  open?: boolean;
  /** Called when user intent changes open/closed state. */
  onOpenChange?: (open: boolean) => void;
  /** Optional keyboard shortcuts that open this modal. */
  openShortcuts?: KeyboardShortcut[];
  /** Optional keyboard shortcuts to register while this modal widget is mounted. */
  shortcuts?: KeyboardShortcut[];
  /** Command id used by the trigger and registered open shortcuts. */
  commandId?: string;
  /** Tooltip placement relative to the trigger button. */
  tooltipPlacement?: WidgetTooltipPlacement;
};

const MODAL_WIDGET_CLASS = 'deck-widget-modal';
const MODAL_TRIGGER_ICON = makeTextIcon('?', 18, 24);
const MODAL_OPEN_CONTAINER_Z_INDEX = '2100';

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
        id: 'empty-modal-panel',
        title: 'Empty',
        content: <div />,
      },
    },
  };
}

/**
 * Stops bubbling from inner modal controls so parent listeners do not receive the interaction.
 */
function stopPropagation(event: Event): void {
  event.stopPropagation();
}

/**
 * Returns whether a pointer target should start a modal drag.
 */
function isModalDragHandleTarget(target: Element, dragHandleSelector?: string): boolean {
  if (target.closest('button,a,input,select,textarea,[role="button"],[role="option"]')) {
    return false;
  }
  if (dragHandleSelector) {
    return Boolean(target.closest(dragHandleSelector));
  }
  return Boolean(target.closest('[data-modal-widget-header="true"]'));
}

/** Renders the trigger control for a modal widget. */
function ModalWidgetTriggerView({
  hideTrigger,
  triggerLabel,
  triggerIcon,
  triggerStyle,
  triggerButtonStyle,
  triggerIconStyle,
  shortcutKeyHTML,
  tooltipPlacement,
  open,
  onTrigger,
}: {
  /** Whether the trigger button should be hidden. */
  hideTrigger: boolean;
  /** Icon rendered in the trigger button. */
  triggerIcon: string;
  /** Optional inline style applied to the trigger wrapper. */
  triggerStyle?: JSX.CSSProperties;
  /** Optional inline style applied to the trigger button. */
  triggerButtonStyle?: JSX.CSSProperties;
  /** Optional inline style applied to the trigger icon. */
  triggerIconStyle?: JSX.CSSProperties;
  /** Label used in trigger button titles. */
  triggerLabel: string;
  /** Optional keyboard shortcut label appended to the trigger tooltip. */
  shortcutKeyHTML?: string;
  /** Tooltip placement relative to the trigger button. */
  tooltipPlacement?: WidgetTooltipPlacement;
  /** Whether the modal is open. */
  open: boolean;
  /** Callback used when the trigger is pressed. */
  onTrigger: () => void;
}) {
  const title = open ? `Close ${triggerLabel}` : `Open ${triggerLabel}`;
  return (
    <div
      onPointerDown={stopPropagation}
      onPointerUp={stopPropagation}
      onClick={stopPropagation}
      onDblClick={stopPropagation}
    >
      {!hideTrigger && (
        <WidgetTooltip label={title} shortcutKeyHTML={shortcutKeyHTML} placement={tooltipPlacement}>
          <IconButton
            icon={triggerIcon}
            className={open ? 'deck-widget-button-active' : ''}
            style={triggerStyle}
            buttonStyle={triggerButtonStyle}
            iconStyle={triggerIconStyle}
            ariaLabel={title}
            onClick={onTrigger}
          />
        </WidgetTooltip>
      )}
    </div>
  );
}

/** Renders the document-level overlay for an open modal widget. */
function ModalWidgetOverlayView({
  container,
  title,
  open,
  showTitleBar,
  presentation,
  draggable,
  dragHandleSelector,
  dialogStyle,
  dialogPlacement,
  contentStyle,
  hideCloseButton,
  onOpenChange,
}: {
  /** Container rendered inside the modal body. */
  container: PanelContentContainer;
  /** Title rendered in the modal header. */
  title: string;
  /** Whether the modal is open. */
  open: boolean;
  /** Whether to render the modal title bar chrome. */
  showTitleBar: boolean;
  /** Controls whether the overlay includes a pointer-blocking backdrop. */
  presentation: 'modal' | 'floating';
  /** Whether the dialog can be dragged by its title bar or configured drag handle. */
  draggable: boolean;
  /** Optional selector for the element that starts a dialog drag. */
  dragHandleSelector?: string;
  /** Optional inline style merged into the dialog panel. */
  dialogStyle?: JSX.CSSProperties;
  /** Initial screen placement for the dialog wrapper. */
  dialogPlacement: ModalDialogPlacement;
  /** Optional inline style merged into the dialog body. */
  contentStyle?: JSX.CSSProperties;
  /** Whether to hide the modal chrome close controls. */
  hideCloseButton: boolean;
  /** Callback used to update modal open state. */
  onOpenChange: (next: boolean) => void;
}) {
  const dragState = useRef<ModalDragState | null>(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });

  const handlePointerMove = useCallback((event: PointerEvent) => {
    const state = dragState.current;
    if (!state) {
      return;
    }
    setDragOffset({
      x: state.originX + event.clientX - state.startX,
      y: state.originY + event.clientY - state.startY,
    });
  }, []);
  const handlePointerUp = useCallback(() => {
    dragState.current = null;
    document.removeEventListener('pointermove', handlePointerMove);
    document.removeEventListener('pointerup', handlePointerUp);
  }, [handlePointerMove]);

  useEffect(() => {
    if (open) {
      return;
    }
    handlePointerUp();
    setDragOffset((current) => (current.x === 0 && current.y === 0 ? current : { x: 0, y: 0 }));
  }, [handlePointerUp, open]);

  useEffect(
    () => () => {
      handlePointerUp();
    },
    [handlePointerUp],
  );

  if (!open) {
    return null;
  }

  const panelStyle =
    presentation === 'floating'
      ? { ...MODAL_FLOATING_DIALOG_PANEL_STYLE, ...dialogStyle }
      : { ...MODAL_DIALOG_PANEL_STYLE, ...dialogStyle };
  const wrapperStyle = getModalDialogWrapperStyle(dialogPlacement, dragOffset);
  const bodyStyle =
    presentation === 'floating'
      ? { ...MODAL_FLOATING_CONTENT_STYLE, ...contentStyle }
      : { ...MODAL_CONTENT_STYLE, ...contentStyle };
  const handleDialogPointerDown = (event: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (!draggable || event.button !== 0 || !(event.target instanceof Element)) {
      return;
    }
    if (!isModalDragHandleTarget(event.target, dragHandleSelector)) {
      return;
    }
    event.preventDefault();
    dragState.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: dragOffset.x,
      originY: dragOffset.y,
    };
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
  };
  const handleDialogClick = (event: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) {
      return;
    }
    if (event.target.closest('[data-modal-widget-close="true"]')) {
      onOpenChange(false);
    }
  };

  return (
    <>
      {presentation === 'modal' ? (
        <button
          aria-label={`Close ${title}`}
          type="button"
          style={OVERLAY_BACKDROP_STYLE}
          onPointerDown={() => onOpenChange(false)}
          onPointerUp={() => onOpenChange(false)}
          onClick={() => onOpenChange(false)}
        />
      ) : null}
      <div style={wrapperStyle}>
        <div
          style={panelStyle}
          role="dialog"
          aria-label={title}
          onPointerDown={handleDialogPointerDown}
          onClick={handleDialogClick}
        >
          {showTitleBar ? (
            <div data-modal-widget-header="true" style={MODAL_HEADER_STYLE}>
              <span style={MODAL_HEADER_TITLE_STYLE}>{title}</span>
              {hideCloseButton ? null : (
                <button
                  type="button"
                  aria-label="Close"
                  style={MODAL_CLOSE_BUTTON_STYLE}
                  onPointerDown={stopPropagation}
                  onPointerUp={() => onOpenChange(false)}
                >
                  ×
                </button>
              )}
            </div>
          ) : hideCloseButton ? null : (
            <button
              type="button"
              aria-label="Close"
              style={MODAL_FLOATING_CLOSE_BUTTON_STYLE}
              onPointerDown={stopPropagation}
              onPointerUp={() => onOpenChange(false)}
            >
              ×
            </button>
          )}
          <div style={bodyStyle}>
            <PanelContentRenderer container={container} />
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * A reusable deck widget that renders a trigger and modal panel assembled from panel containers.
 */
export class ModalWidget extends Widget<ModalWidgetProps> {
  static override defaultProps = {
    ...Widget.defaultProps,
    id: 'modal-widget',
    placement: 'top-right',
    title: 'Panel',
    showTitleBar: true,
    triggerLabel: 'Open panel',
    triggerIcon: MODAL_TRIGGER_ICON,
    triggerStyle: undefined,
    triggerButtonStyle: undefined,
    triggerIconStyle: undefined,
    dialogStyle: undefined,
    dialogPlacement: 'center',
    contentStyle: undefined,
    panel: undefined,
    hideTrigger: false,
    hideCloseButton: false,
    presentation: 'modal',
    draggable: false,
    dragHandleSelector: undefined,
    defaultOpen: false,
    onOpenChange: undefined,
    open: undefined,
    openShortcuts: [],
    shortcuts: [],
    commandId: undefined,
    tooltipPlacement: 'right',
    container: {
      kind: 'panel',
      props: {
        panel: {
          id: 'empty-modal-panel',
          title: 'Empty',
          content: <div />,
        },
      },
    } satisfies PanelContentContainer,
  } satisfies WidgetProps & ModalWidgetProps;

  className = MODAL_WIDGET_CLASS;
  placement: WidgetPlacement = ModalWidget.defaultProps.placement;
  triggerLabel: string = ModalWidget.defaultProps.triggerLabel;
  triggerIcon: string = ModalWidget.defaultProps.triggerIcon;
  triggerStyle: JSX.CSSProperties | undefined = ModalWidget.defaultProps.triggerStyle;
  triggerButtonStyle: JSX.CSSProperties | undefined = ModalWidget.defaultProps.triggerButtonStyle;
  triggerIconStyle: JSX.CSSProperties | undefined = ModalWidget.defaultProps.triggerIconStyle;
  dialogStyle: JSX.CSSProperties | undefined = ModalWidget.defaultProps.dialogStyle;
  dialogPlacement: ModalDialogPlacement = ModalWidget.defaultProps.dialogPlacement;
  contentStyle: JSX.CSSProperties | undefined = ModalWidget.defaultProps.contentStyle;
  hideTrigger: boolean = ModalWidget.defaultProps.hideTrigger;
  hideCloseButton: boolean = ModalWidget.defaultProps.hideCloseButton;
  presentation: 'modal' | 'floating' = ModalWidget.defaultProps.presentation;
  draggable: boolean = ModalWidget.defaultProps.draggable;
  dragHandleSelector: string | undefined = ModalWidget.defaultProps.dragHandleSelector;
  title = ModalWidget.defaultProps.title;
  showTitleBar: boolean = ModalWidget.defaultProps.showTitleBar;
  isOpen = false;
  #hasOpenStateInitialized = false;
  #container: PanelContentContainer = ModalWidget.defaultProps.container;
  #isControlled = false;
  #openChange: ((open: boolean) => void) | undefined = undefined;
  #rootElement: HTMLElement | null = null;
  #modalRootElement: HTMLElement | null = null;
  #placementContainer: HTMLElement | null = null;
  #placementContainerZIndex = '';
  #isAdded = false;
  #unregisterCommand: (() => void) | null = null;
  #isDocumentKeyListenerAttached = false;
  #keyboardShortcutsManager: KeyboardShortcutsManager | null = null;
  #openShortcuts: KeyboardShortcut[] = ModalWidget.defaultProps.openShortcuts;
  #shortcuts: KeyboardShortcut[] = ModalWidget.defaultProps.shortcuts;
  /** Command id registered for toggling the modal open state. */
  commandId = '';
  tooltipPlacement: WidgetTooltipPlacement = ModalWidget.defaultProps.tooltipPlacement;

  /**
   * Creates a modal widget.
   */
  constructor(props: Partial<ModalWidgetProps> = {}) {
    super({
      ...ModalWidget.defaultProps,
      ...props,
      container: asContainer(props.container, props.panel),
      triggerIcon: props.triggerIcon ?? MODAL_TRIGGER_ICON,
    } as ModalWidgetProps);
    this.setProps(this.props);
  }

  override setProps(props: Partial<ModalWidgetProps>): void {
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
    this.#syncCommandRegistration();
    this.#render();
    super.setProps(props);
  }

  override onAdd(): void {
    this.#isAdded = true;
    this.#syncCommandRegistration();
    this.#restartKeyboardShortcutsManager();
    this.#render();
  }

  override onRemove(): void {
    this.#isAdded = false;
    this.#unregisterCommand?.();
    this.#unregisterCommand = null;
    this.#detachDocumentKeyListener();
    this.#syncPlacementContainerZIndex();
    if (this.#keyboardShortcutsManager) {
      this.#keyboardShortcutsManager.stop();
      this.#keyboardShortcutsManager = null;
    }
    if (this.#rootElement) {
      render(null, this.#rootElement);
    }
    this.#destroyModalRootElement();
  }

  override onRenderHTML(rootElement: HTMLElement): void {
    this.#rootElement = rootElement;
    this.#placementContainer ??= rootElement.parentElement;
    if (this.#placementContainer && !this.#placementContainerZIndex) {
      this.#placementContainerZIndex = this.#placementContainer.style.zIndex;
    }
    const className = ['deck-widget', this.className, this.props.className]
      .filter(Boolean)
      .join(' ');
    rootElement.className = className;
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

  #handleTrigger = (): void => {
    this.#handleOpenChange(!this.isOpen);
  };

  /**
   * Opens the modal from a registered keyboard shortcut.
   */
  #handleKeyboardOpen = (): void => {
    this.#handleOpenChange(true);
  };

  #setDisplayProps(props: Partial<ModalWidgetProps>): void {
    if (props.placement !== undefined) {
      this.placement = props.placement;
    }
    if (props.triggerLabel !== undefined) {
      this.triggerLabel = props.triggerLabel;
    }
    if (props.triggerIcon !== undefined) {
      this.triggerIcon = props.triggerIcon;
    }
    if (props.triggerStyle !== undefined) {
      this.triggerStyle = props.triggerStyle;
    }
    if (props.triggerButtonStyle !== undefined) {
      this.triggerButtonStyle = props.triggerButtonStyle;
    }
    if (props.triggerIconStyle !== undefined) {
      this.triggerIconStyle = props.triggerIconStyle;
    }
    if (props.dialogStyle !== undefined) {
      this.dialogStyle = props.dialogStyle;
    }
    if (props.dialogPlacement !== undefined) {
      this.dialogPlacement = props.dialogPlacement;
    }
    if (props.contentStyle !== undefined) {
      this.contentStyle = props.contentStyle;
    }
    if (props.tooltipPlacement !== undefined) {
      this.tooltipPlacement = props.tooltipPlacement;
    }
    if (props.hideTrigger !== undefined) {
      this.hideTrigger = props.hideTrigger;
    }
    if (props.hideCloseButton !== undefined) {
      this.hideCloseButton = props.hideCloseButton;
    }
    if (props.presentation !== undefined) {
      this.presentation = props.presentation;
    }
    if (props.draggable !== undefined) {
      this.draggable = props.draggable;
    }
    if (props.dragHandleSelector !== undefined) {
      this.dragHandleSelector = props.dragHandleSelector;
    }
    if (props.title !== undefined) {
      this.title = props.title;
    }
    if (props.showTitleBar !== undefined) {
      this.showTitleBar = props.showTitleBar;
    }
    this.commandId = props.commandId ?? (this.commandId || `${this.props.id ?? this.id}.toggle`);
  }

  #syncCommandRegistration(): void {
    if (!this.#isAdded) {
      return;
    }
    this.#unregisterCommand?.();
    this.#unregisterCommand = commandManager.registerCommand({
      id: this.commandId,
      label: `Toggle ${this.triggerLabel}`,
      description: `Opens or closes the ${this.title} modal.`,
      do: () => this.#handleOpenChange(!this.isOpen),
    });
  }

  #setContainerProps(props: Partial<ModalWidgetProps>): void {
    if (props.container !== undefined) {
      this.#container = props.container;
    } else if (props.panel !== undefined) {
      this.#container = asContainer(undefined, props.panel);
    }
    if (props.onOpenChange !== undefined) {
      this.#openChange = props.onOpenChange;
    }
  }

  #setOpenProps(props: Partial<ModalWidgetProps>): void {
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

  #syncPlacementContainerZIndex(): void {
    if (!this.#placementContainer) {
      return;
    }
    this.#placementContainer.style.zIndex = this.isOpen
      ? MODAL_OPEN_CONTAINER_Z_INDEX
      : this.#placementContainerZIndex;
  }

  #ensureModalRootElement(): HTMLElement | null {
    if (typeof document === 'undefined') {
      return null;
    }
    if (this.#modalRootElement) {
      return this.#modalRootElement;
    }
    const modalRootElement = document.createElement('div');
    modalRootElement.className = `${MODAL_WIDGET_CLASS}-portal`;
    document.body.appendChild(modalRootElement);
    this.#modalRootElement = modalRootElement;
    return modalRootElement;
  }

  #destroyModalRootElement(): void {
    if (!this.#modalRootElement) {
      return;
    }
    render(null, this.#modalRootElement);
    this.#modalRootElement.remove();
    this.#modalRootElement = null;
  }

  #render = (): void => {
    if (!this.#rootElement) {
      return;
    }
    this.#syncDocumentKeyListener();
    this.#syncPlacementContainerZIndex();
    render(
      <ModalWidgetTriggerView
        hideTrigger={this.hideTrigger}
        triggerLabel={this.triggerLabel}
        triggerIcon={this.triggerIcon}
        triggerStyle={this.triggerStyle}
        triggerButtonStyle={this.triggerButtonStyle}
        triggerIconStyle={this.triggerIconStyle}
        shortcutKeyHTML={
          this.#keyboardShortcutsManager?.getKeyHTML(this.commandId) ??
          KeyboardShortcutsManager.getKeyHTML(this.commandId)
        }
        tooltipPlacement={this.tooltipPlacement}
        open={this.isOpen}
        onTrigger={this.#handleTrigger}
      />,
      this.#rootElement,
    );
    const modalRootElement = this.#ensureModalRootElement();
    if (!modalRootElement) {
      return;
    }
    render(
      <ModalWidgetOverlayView
        container={this.#container}
        title={this.title}
        open={this.isOpen}
        showTitleBar={this.showTitleBar}
        presentation={this.presentation}
        draggable={this.draggable}
        dragHandleSelector={this.dragHandleSelector}
        dialogStyle={this.dialogStyle}
        dialogPlacement={this.dialogPlacement}
        contentStyle={this.contentStyle}
        hideCloseButton={this.hideCloseButton}
        onOpenChange={this.#handleOpenChange}
      />,
      modalRootElement,
    );
  };
}

const OVERLAY_BACKDROP_STYLE: JSX.CSSProperties = {
  position: 'fixed',
  inset: '0',
  backgroundColor: 'rgba(17, 24, 39, 0.28)',
  border: 'none',
  padding: '0',
  margin: '0',
  zIndex: 2101,
};

const MODAL_DIALOG_WRAPPER_STYLE: JSX.CSSProperties = {
  position: 'fixed',
  inset: '0',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  pointerEvents: 'none',
  zIndex: 2102,
};

/**
 * Builds the dialog wrapper style for a configured screen placement and drag offset.
 */
function getModalDialogWrapperStyle(
  dialogPlacement: ModalDialogPlacement,
  dragOffset: { x: number; y: number },
): JSX.CSSProperties {
  const placementStyle =
    dialogPlacement === 'left'
      ? {
          justifyContent: 'flex-start',
          padding: '24px',
        }
      : {};
  const transformStyle =
    dragOffset.x === 0 && dragOffset.y === 0
      ? {}
      : { transform: `translate(${dragOffset.x}px, ${dragOffset.y}px)` };
  return {
    ...MODAL_DIALOG_WRAPPER_STYLE,
    ...placementStyle,
    ...transformStyle,
  };
}

const MODAL_DIALOG_PANEL_STYLE: JSX.CSSProperties = {
  pointerEvents: 'auto',
  width: 'min(90vw, 760px)',
  maxWidth: 'min(88vw, 620px)',
  maxHeight: 'min(84vh, 84dvh)',
  borderRadius: 'var(--menu-corner-radius, 14px)',
  border: 'var(--menu-border, 1px solid rgba(148, 163, 184, 0.35))',
  background: 'var(--menu-background, #fff)',
  color: 'var(--menu-text, rgb(24, 24, 26))',
  boxShadow: 'var(--menu-shadow, 0px 12px 30px rgba(0,0,0,0.25))',
  overflow: 'hidden',
  display: 'flex',
  flexDirection: 'column',
  position: 'relative',
};

const MODAL_FLOATING_DIALOG_PANEL_STYLE: JSX.CSSProperties = {
  pointerEvents: 'auto',
  width: 'fit-content',
  maxWidth: 'calc(100vw - 48px)',
  maxHeight: 'min(88vh, 88dvh)',
  border: 'none',
  background: 'transparent',
  color: 'var(--menu-text, rgb(24, 24, 26))',
  boxShadow: 'none',
  overflow: 'visible',
  display: 'flex',
  flexDirection: 'column',
  position: 'relative',
};

const MODAL_HEADER_STYLE: JSX.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
  padding: '10px 12px',
  borderBottom: 'var(--menu-divider, var(--menu-border, 1px solid rgba(148, 163, 184, 0.25)))',
  backgroundColor:
    'var(--menu-weak-background, var(--button-background, var(--menu-background, #fff)))',
  color: 'var(--menu-text, rgb(24, 24, 26))',
};

const MODAL_HEADER_TITLE_STYLE: JSX.CSSProperties = {
  margin: 0,
  fontSize: '13px',
  fontWeight: 700,
};

const MODAL_CLOSE_BUTTON_STYLE: JSX.CSSProperties = {
  width: '24px',
  height: '24px',
  borderRadius: '999px',
  border: 'var(--menu-inner-border, 1px solid rgba(148, 163, 184, 0.35))',
  backgroundColor: 'transparent',
  color: 'var(--button-text, rgb(24, 24, 26))',
  cursor: 'pointer',
};

const MODAL_FLOATING_CLOSE_BUTTON_STYLE: JSX.CSSProperties = {
  ...MODAL_CLOSE_BUTTON_STYLE,
  position: 'absolute',
  top: '14px',
  right: '14px',
  zIndex: 2,
  width: '28px',
  height: '28px',
  border: 'none',
  backgroundColor: 'transparent',
  color: 'var(--button-text, rgb(148, 163, 184))',
  boxShadow: 'none',
  fontSize: '23px',
  lineHeight: '24px',
};

const MODAL_CONTENT_STYLE: JSX.CSSProperties = {
  flex: 1,
  overflow: 'auto',
  padding: '16px',
};

const MODAL_FLOATING_CONTENT_STYLE: JSX.CSSProperties = {
  flex: 1,
  overflow: 'visible',
  padding: '0',
};

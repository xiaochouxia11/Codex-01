import { createStudioSettingsPanel, getStudioSettingsTriggerIcon } from '../../panels';
import { ModalWidget } from './modal-widget';

import type { KeyboardShortcut, StudioSettingsPanelProps } from '../../panels';
import type { ModalDialogPlacement, ModalWidgetProps } from './modal-widget';
import type { WidgetPlacement } from '@deck.gl/core';
import type { JSX } from 'preact';

/** Props accepted by the floating Studio settings deck widget factory. */
export type StudioSettingsWidgetProps = StudioSettingsPanelProps & {
  /** Optional deck widget id. */
  id?: string;
  /** Optional deck widget placement. */
  placement?: WidgetPlacement;
  /** Optional modal title. */
  title?: string;
  /** Initial screen placement for the opened settings dialog. */
  dialogPlacement?: ModalDialogPlacement;
  /** Optional trigger label. */
  triggerLabel?: string;
  /** Optional keyboard shortcuts used to open the widget. */
  openShortcuts?: KeyboardShortcut[];
  /** Whether to hide the widget trigger while preserving command-driven opening. */
  hideTrigger?: boolean;
  /** Optional command id registered for opening the widget. */
  commandId?: string;
};

/** Creates a floating deck widget that hosts the Studio settings panel. */
export function createStudioSettingsWidget(props: StudioSettingsWidgetProps): ModalWidget {
  return new ModalWidget(buildStudioSettingsWidgetProps(props));
}

/** Updates an existing Studio settings widget without replacing the deck widget instance. */
export function updateStudioSettingsWidget(
  widget: ModalWidget,
  props: StudioSettingsWidgetProps,
): void {
  widget.setProps(buildStudioSettingsWidgetProps(props));
}

/** Builds ModalWidget props for the floating Studio settings widget. */
function buildStudioSettingsWidgetProps(props: StudioSettingsWidgetProps): ModalWidgetProps {
  const title = props.title ?? 'Settings';
  return {
    id: props.id ?? 'tracevis-studio-settings',
    placement: props.placement ?? 'top-left',
    title,
    dialogPlacement: props.dialogPlacement ?? 'left',
    triggerLabel: props.triggerLabel ?? title,
    triggerIcon: STUDIO_SETTINGS_TRIGGER_ICON,
    dialogStyle: STUDIO_SETTINGS_DIALOG_STYLE,
    contentStyle: STUDIO_SETTINGS_CONTENT_STYLE,
    showTitleBar: false,
    hideCloseButton: true,
    hideTrigger: props.hideTrigger,
    presentation: 'floating',
    draggable: true,
    dragHandleSelector: STUDIO_SETTINGS_DRAG_HANDLE_SELECTOR,
    openShortcuts: props.openShortcuts,
    commandId: props.commandId,
    panel: createStudioSettingsPanel(props),
  };
}

const STUDIO_SETTINGS_DRAG_HANDLE_SELECTOR = '[data-studio-settings-drag-handle="true"]';
const STUDIO_SETTINGS_TRIGGER_ICON = getStudioSettingsTriggerIcon();
const STUDIO_SETTINGS_DIALOG_STYLE: JSX.CSSProperties = {
  maxWidth: 'calc(100vw - 48px)',
};
const STUDIO_SETTINGS_CONTENT_STYLE: JSX.CSSProperties = {
  padding: 0,
  overflow: 'visible',
};

// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

export {
  CommandResetViewWidget,
  type CommandResetViewWidgetProps,
} from './widgets/command-reset-view-widget';
export {
  CommandToggleWidget,
  type CommandToggleWidgetProps,
} from './widgets/command-toggle-widget';
export {
  ColorLegendWidget,
  type ColorLegendCategoricalEntry,
  type ColorLegendCategoricalSection,
  type ColorLegendColor,
  type ColorLegendContinuousSection,
  type ColorLegendContinuousStop,
  type ColorLegendPaletteColor,
  type ColorLegendPaletteSection,
  type ColorLegendPayload,
  type ColorLegendSection,
  type ColorLegendWidgetProps,
} from './widgets/color-legend-widget';
export { HeapMemoryWidget, type HeapMemoryWidgetProps } from './widgets/heap-memory-widget';
export {
  ModalWidget,
  type ModalDialogPlacement,
  type ModalWidgetProps,
} from './widgets/modal-widget';
export {
  OmniBoxWidget,
  OMNI_BOX_QUERY_ACTION_ATTRIBUTE,
  OMNI_BOX_QUERY_ACTION_EVENT,
  type OmniBoxQueryActionDetail,
  type OmniBoxOption,
  type OmniBoxOptionProvider,
  type OmniBoxRenderOptionArgs,
  type OmniBoxResultsState,
  type OmniBoxResultsSummaryArgs,
  type OmniBoxWidgetProps,
} from './widgets/omni-box-widget';
export { SidebarPanelWidget, type SidebarPanelWidgetProps } from './widgets/sidebar-widget';
export {
  createStudioSettingsWidget,
  updateStudioSettingsWidget,
  type StudioSettingsWidgetProps,
} from './widgets/studio-settings-widget';
export {
  TRACEVIS_TIME_MEASURE_COMMAND_ID,
  TimeMeasureWidget,
  type TimeMeasureRange,
  type TimeMeasureSelectionState,
  type TimeMeasureWidgetProps,
} from './widgets/time-measure-widget';
export { ToastWidget, type ToastWidgetProps } from './widgets/toast-widget';

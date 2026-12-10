// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

export {
  CommandManager,
  commandManager,
  type CommandArgsSchema,
  type CommandAutomationSupport,
  type CommandDefinition,
  type CommandDescriptor,
  type CommandState,
  type ExecuteCommandAsyncOptions,
  type InstallCommandAutomationOptions,
  type ListCommandsOptions,
} from './lib/commands/command-manager';
export {
  DEFAULT_SHORTCUTS,
  findShortcutMatchingKeyEvent,
  formatKey,
  formatShortcutKeyHTML,
  isShortcutMatchingKeyEvent,
  type KeyboardShortcut,
  type KeyboardShortcutDisplayPair,
  type KeyboardShortcutDisplaySection,
  type ShortcutDisplayIcon,
  type ShortcutDisplayInput,
  type ShortcutDisplayInputKind,
  type ShortcutDisplayModifier,
} from './lib/keyboard-shortcuts/keyboard-shortcuts';
export {
  KeyboardShortcutsManager,
  KeyboardShortcutsManagerDocument,
} from './lib/keyboard-shortcuts/keyboard-shortcuts-manager';
export {
  buildInitialCollapsedState,
  clamp,
  filterSettingsSchemaByPersistence,
  getDefaultValue,
  getInitialCollapsedState,
  getSectionKey,
  getSettingPersistenceTarget,
  getValueAtPath,
  mergeCollapsedState,
  normalizeOption,
  partitionSettingsSchemaByPersistence,
  resolveSettingValue,
  setValueAtPath,
  type PartitionedSettingsSchema,
  type SettingDescriptor,
  type SettingOption,
  type SettingPersistenceTarget,
  type SettingScalarValue,
  type SettingsSchema,
  type SettingsSectionDescriptor,
  type SettingsState,
  type SettingValue,
} from './lib/settings/settings';
export {
  SettingsManager,
  settingsManager,
  type SettingsChangeDescriptor,
  type SettingsManagerLocalStorageConfig,
  type SettingsManagerOnChange,
} from './lib/settings/settings-manager';
export {
  ToastManager,
  toastManager,
  type ToastEntry,
  type ToastKind,
  type ToastRequest,
} from './lib/toasts/toast-manager';
export {
  getRecognizedUrlParameterKeys,
  parseUrlParametersIntoState,
  serializeUrlParameters,
  serializeUrlSearchParams,
  type URLParameter,
} from './lib/url-parameters/url-parameters';
export {
  CommandDocumentationPanel,
  type CommandDocumentationPanelProps,
} from './panels/command-documentation-panel';
export {
  DocumentationLinksPanel,
  type DocumentationLink,
  type DocumentationLinkItem,
  type DocumentationLinkSpacer,
  type DocumentationLinksPanelProps,
} from './panels/documentation-links-panel';
export {
  SqlSchemaDocumentationPanel,
  type SqlSchemaColumnDocumentation,
  type SqlSchemaDocumentationPanelProps,
  type SqlSchemaTableDocumentation,
} from './panels/sql-schema-documentation-panel';
export {
  KeyboardShortcutsPanel,
  KeyboardShortcutsPanelContent,
  type KeyboardShortcutsPanelProps,
} from './panels/keyboard-shortcuts-panel';
export { PanelSidebar, type PanelSidebarProps } from './panels/panel-sidebar';
export { SettingsPanel, type SettingsPanelProps } from './panels/settings-panel';
export { getStudioSettingsTriggerIcon } from './panels/studio-settings-icons';
export {
  createStudioSettingsPanel,
  StudioSettingsIcon,
  StudioSettingsPanel,
  type StudioDependencyShape,
  type StudioSettingsIconName,
  type StudioSettingsIconProps,
  type StudioSettingsPanelProps,
  type StudioSettingsRowLayout,
  type StudioSettingsTabId,
} from './panels/studio-settings-panel';
export {
  URLParametersPanel,
  URLParametersPanelContent,
  type URLParametersPanelProps,
} from './panels/url-parameters-panel';
export { IconButton, makeTextIcon } from './panels/preact/icon-button';
export {
  PanelMultiSelect,
  PanelSelect,
  type PanelMultiSelectOption,
  type PanelMultiSelectProps,
  type PanelSelectOption,
  type PanelSelectProps,
  type PanelSelectValue,
} from './panels/preact/panel-select';
export {
  WidgetTooltip,
  type WidgetTooltipPlacement,
  type WidgetTooltipProps,
} from './panels/preact/widget-tooltip';
export {
  AccordeonPanel,
  AccordeonPanelContainer,
  asPanelContainer,
  ColumnPanel,
  ColumnPanelContainer,
  CustomPanel,
  MarkdownPanel,
  TabbedPanel,
  TabbedPanelContainer,
  PanelContentRenderer,
  type AccordeonPanelProps,
  type AccordeonPanelContainerProps,
  type ColumnPanelProps,
  type ColumnPanelContainerProps,
  type CustomPanelProps,
  type MarkdownPanelProps,
  type TabbedPanelProps,
  type TabbedPanelContainerProps,
  type Panel,
  type PanelColumnContentContainer,
  type PanelContentContainer,
  type PanelContentContainerBase,
  type PanelRecord,
  type PanelTabbedContentContainer,
  type PanelTheme,
  type PanelThemeMode,
  type SinglePanelContentContainer,
  type SinglePanelContentContainerProps,
} from './panels/panel-containers';

// utils
export { log } from './utils/log';

// Components
export { PanelResizeHandle, type PanelResizeHandleProps } from './components/panel-resize-handle';
export {
  TraceInspectorDiagnostics,
  type TraceInspectorDiagnosticsProps,
} from './components/trace-inspector-diagnostics';
export { BreadcrumbNavigator } from './components/breadcrumb-navigator';
export { TraceSqlPanel, type TraceSqlPanelProps } from './components/trace-sql-panel';
export {
  TraceCriticalPathPanel,
  type TraceCriticalPathPanelProps,
} from './components/trace-critical-path-panel';
export {
  TraceComparisonInspectorPanel,
  type TraceComparisonInspectorPanelProps,
} from './components/trace-comparison-inspector-panel';
export {
  TraceDependencySummaryPanel,
  type TraceDependencySummaryPanelProps,
} from './components/trace-dependency-summary-panel';
export {
  TraceDependencyControls,
  type TraceDependencyControlSettings,
  type TraceDependencyControlsProps,
} from './components/trace-dependency-controls';
export {
  TraceDependencyTraversalPanel,
  type TraceDependencyTraversalPanelProps,
} from './components/trace-dependency-traversal-panel';
export {
  TraceLayoutControls,
  type TraceLayoutControlSettings,
  type TraceLayoutControlsProps,
} from './components/trace-layout-controls';
export {
  TraceInvestigationToolbar,
  type TraceInvestigationTimeRange,
  type TraceInvestigationToolbarCommand,
  type TraceInvestigationToolbarProps,
} from './components/trace-investigation-toolbar';
export { TraceWhySlowPanel, type TraceWhySlowPanelProps } from './components/trace-why-slow-panel';
export {
  TRACE_SEARCH_FILTER_OMNIBOX_QUERY_ACTION,
  TraceSearchFilterControls,
  useTraceSearchFilterOmniBoxAction,
  type TraceSearchFilterControlsProps,
  type UseTraceSearchFilterOmniBoxActionParams,
} from './components/trace-search-filter-controls';
export { TraceSpanBadge } from './components/trace-span-badge';
export {
  TraceSpanFocusIndicator,
  type TraceSpanFocusIndicatorProps,
} from './components/trace-span-focus-indicator';
export {
  TraceSpanInspectorNavigation,
  type TraceSpanInspectorNavigationProps,
  type TraceSpanInspectorNavigationScope,
} from './components/trace-span-inspector-navigation';
export {
  TraceSpanTreePanel,
  type TraceSpanTreePanelProps,
} from './components/trace-span-tree-panel';
export {
  TraceToolbarPopover,
  type TraceToolbarPopoverProps,
} from './components/trace-toolbar-popover';
export { Accordion, AccordionSection } from './components/accordion-section';
export {
  Button,
  Input,
  NativeSelect,
  Select,
  SelectContent,
  SelectItem,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectTrigger,
  SelectValue,
  Slider,
  Tabs,
  TabsList,
  TabsTrigger,
  buttonVariants,
  cn,
  type ButtonProps,
  type InputProps,
  type NativeSelectProps,
  type SelectContentProps,
  type SelectItemProps,
  type SelectTriggerProps,
  type SliderProps,
  type TabsListProps,
  type TabsTriggerProps,
} from './components/ui';
export {
  buildTraceTrackDropHandlers,
  TraceTrackDragHandle,
  type TraceTrackDragHandleProps,
  type TraceTrackDropHandlerOptions,
} from './components/track-manager/trace-track-drag';
export {
  TraceTrackManager,
  type TraceTrackManagerProps,
} from './components/track-manager/trace-track-manager';
export {
  TraceTrackArrangementPresetSelect,
  type TraceTrackArrangementPresetSelectProps,
} from './components/track-manager/trace-track-arrangement-preset-select';
export {
  CompactQueryStatus,
  createOrUpdateQueryStatus,
  createQueryStatus,
  resetQueryStatus,
  updateQueryStatus,
  type CompactQueryStatusProps,
  type CompactQueryStatusState,
  type QueryStatus,
} from './components/query-status';
export {
  WithTooltip,
  type WithTooltipProps,
  type WithTooltipVariant,
} from './components/with-tooltip';
export {
  HeapMemoryInfoBar,
  type HeapMemoryInfoBarProps,
  type TraceMemoryReport,
} from './components/heap-memory-info-bar';

export { useElapsedTime } from './components/use-elapsed-time';
export { getTraceSpanBadgeStyleForRef } from './utils/trace-span-badge-style';
export { colorToRgbaCss } from './utils/trace-span-badge-style';
export type { TraceSpanBadgeStyle } from './utils/trace-span-badge-style';
export {
  EmbeddedTraceViewer,
  type EmbeddedTraceViewerProps,
} from './embedded/embedded-trace-viewer';
export {
  TraceSmallMultiplesViewer,
  type TraceSmallMultiplesViewerItem,
  type TraceSmallMultiplesViewerProps,
} from './embedded/trace-small-multiples-viewer';
export {
  useEmbeddedTraceController,
  type UseEmbeddedTraceControllerOptions,
  type UseEmbeddedTraceControllerResult,
} from './embedded/use-embedded-trace-controller';
export {
  createTraceViewerExtension,
  createTraceViewerExtensionRegistry,
  createTraceViewerExtensionTheme,
  resolveTraceViewerExtensionInspectorTabs,
  type CreateTraceViewerExtensionRegistryParams,
  type CreateTraceViewerExtensionThemeParams,
  type TraceViewerExtensionDefinition,
  type TraceViewerExtensionInspectorContext,
  type TraceViewerExtensionInspectorTabDefinition,
  type TraceViewerExtensionInspectorTabRegistration,
  type TraceViewerExtensionLayerBuildContext,
  type TraceViewerExtensionLayerDefinition,
  type TraceViewerExtensionLayerPlacement,
  type TraceViewerExtensionLayerRegistration,
  type TraceViewerExtensionRegistration,
  type TraceViewerExtensionRegistry,
  type TraceViewerExtensionTheme,
  type TraceViewerExtensionThemeColors,
  type TraceViewerExtensionThemeMode,
} from './extensions/trace-viewer-extensions';

// DeckTraceGraph
export {
  DeckTraceGraph,
  TRACEVIS_HELP_COMMAND_ID,
  type DeckTraceGraphControlWidgetPlacement,
  type DeckTraceGraphExternalOmniBoxResult,
  type DeckTraceGraphExternalOmniBoxSearchProvider,
  type DeckTraceGraphFilterSummaryProvider,
  type DeckTraceGraphHandle,
  type DeckTraceGraphHelpLink,
  type DeckTraceGraphHoveredSpan,
  type DeckTraceGraphMemoryReport,
  type DeckTraceGraphOverviewContextMenuAction,
  type DeckTraceGraphOverviewMarker,
  type DeckTraceGraphPickedObject,
  type DeckTraceGraphPickedObjectResolver,
  type DeckTraceGraphProps,
  type DeckTraceGraphReactConfig,
  type DeckTraceGraphTimeAnchorMarker,
  type DeckTraceGraphTimeRange,
  type DeckTraceGraphTraceEventCardRenderer,
  type DeckTraceGraphVisualizationTheme,
  type TraceSelectedSpan,
} from './components/deck-trace-graph/deck-trace-graph';
export { TraceLayoutBusyOverlay } from './components/deck-trace-graph/trace-layout-busy-overlay';
export type {
  TraceProcessVisibilityControls,
  TraceProcessVisibilityRow,
} from './components/deck-trace-graph/trace-process-row-action-widget';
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
} from '../../panels';
export {
  createStudioSettingsWidget,
  updateStudioSettingsWidget,
  type StudioSettingsWidgetProps,
} from '../../widgets';
export {
  TraceSpanCard,
  TraceSpanExternalSpanIdValue,
  type TraceSpanCardProps,
  type TraceSpanExternalSpanIdValueProps,
} from './components/deck-trace-graph/cards/trace-span-card';
export {
  TraceSpanInspectorActions,
  type TraceSpanInspectorActionsProps,
} from './components/trace-span-inspector-actions';
export type { TraceSpanDoubleClickAction } from './components/deck-trace-graph/cards/trace-span-name-badge';
export {
  PrettyTable,
  type PrettyTableProps,
} from './components/deck-trace-graph/components/pretty-table';
export {
  filterTraceSpanTableRows,
  TraceSpanTableFilter,
  type TraceSpanTableFilterProps,
  type TraceSpanTableFilterValue,
} from './components/deck-trace-graph/cards/trace-span-card/trace-span-table-filter';
export { SpanInspectorPopup } from './components/deck-trace-graph/span-inspector-popup';
export {
  SpanInspectorHiddenSpanNotice,
  type SpanInspectorHiddenSpanNoticeProps,
} from './components/deck-trace-graph/span-inspector-hidden-span-notice';
export {
  persistSpanInspectorPresentation,
  readSpanInspectorPresentation,
  SPAN_INSPECTOR_DEFAULT_WIDTH_PX,
  SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY,
  type SpanInspectorPresentation,
} from './components/deck-trace-graph/span-inspector-popup-utils';
export { useSpanInspectorPresentation } from './components/deck-trace-graph/use-span-inspector-presentation';
export {
  TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX,
  type TraceSpanCardCustomTab,
  type TraceSpanCardTabId,
  type TraceSpanCardTabOptions,
  type TraceSpanCommunicationDetails,
} from './components/deck-trace-graph/cards/trace-span-card/trace-span-card-types';
export {
  TraceThreadCard,
  type TraceThreadCardProps,
} from './components/deck-trace-graph/cards/trace-thread-card';
export {
  TraceInstantCard,
  type TraceInstantCardProps,
} from './components/deck-trace-graph/cards/trace-instant-card';
export {
  TraceCounterCard,
  type TraceCounterCardProps,
} from './components/deck-trace-graph/cards/trace-counter-card';
export {
  TraceSameProcessDependencyCard,
  type TraceSameProcessDependencyCardProps,
} from './components/deck-trace-graph/cards/trace-same-process-dependency-card';
export {
  TraceCrossProcessDependencyCard,
  type TraceCrossProcessDependencyCardProps,
} from './components/deck-trace-graph/cards/trace-cross-process-dependency-card';
export {
  TraceProcessCard,
  type TraceProcessCardProps,
} from './components/deck-trace-graph/cards/trace-process-card';

// KEYBOARD SHORTCUTS
export { TRACEVIS_SHORTCUTS } from './constants/tracevis-shortcuts';

export {
  LIGHT_TRACE_VISUALIZATION_THEME,
  DARK_TRACE_VISUALIZATION_THEME,
} from './components/deck-trace-graph/trace-visualization-theme';

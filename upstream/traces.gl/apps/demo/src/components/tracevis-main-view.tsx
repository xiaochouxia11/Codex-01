import { useDatasetPreset } from './use-dataset-preset';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { OrthographicView } from '@deck.gl/core';
import { DeckGL } from '@deck.gl/react';
import { DarkTheme, LightTheme, ThemeWidget } from '@deck.gl/widgets';
import { createPortal } from 'react-dom';
import { imperativeDeckController } from 'traces.gl/trace-layers/layers';
import {
  BreadcrumbNavigator,
  createTraceViewerExtensionRegistry,
  createTraceViewerExtensionTheme,
  DeckTraceGraph,
  LIGHT_TRACE_VISUALIZATION_THEME,
  DARK_TRACE_VISUALIZATION_THEME,
  getTraceSpanBadgeStyleForRef,
  HeapMemoryInfoBar,
  SpanInspectorHiddenSpanNotice,
  SpanInspectorPopup,
  TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX,
  TraceSpanBadge,
  TraceSpanCard,
  TraceComparisonInspectorPanel,
  TraceSpanFocusIndicator,
  TraceCriticalPathPanel,
  TraceDependencySummaryPanel,
  TraceDependencyTraversalPanel,
  TraceSpanInspectorActions,
  TraceSpanInspectorNavigation,
  TraceSpanTreePanel,
  TraceSqlPanel,
  TraceTrackArrangementPresetSelect,
  TraceSmallMultiplesViewer,
  TraceTrackManager,
  TraceWhySlowPanel,
  TraceInspectorDiagnostics,
  TRACEVIS_SHORTCUTS,
  resolveTraceViewerExtensionInspectorTabs,
  useEmbeddedTraceController,
  useSpanInspectorPresentation,
} from 'traces.gl/trace-layers/react';
import {
  applyTraceDatasetProcessOrder,
  combineTraceDependencyRenderStats,
  createEmbeddedTraceEngine,
  createTraceSearchFilterState,
  MAX_TRACE_INVESTIGATION_BUNDLE_BYTES,
  createTraceSavedTrackArrangement,
  DEFAULT_TRACE_STYLE,
  getSameNameNavigation,
  getThreadNavigation,
  getTraceSelectedSpanFromRef,
  moveTraceProcessOrder,
  reconcileTraceProcessOrder,
  reconcileTraceSavedTrackArrangement,
  rebindTraceViewSnapshotDataset,
  replaceTraceViewSnapshotHiddenProcessIds,
  showOnlyTraceSearchFilter,
  serializeTraceSavedTrackArrangement,
  parseTraceInvestigationBundle,
  serializeTraceInvestigationBundle,
  TraceComparisonController,
  TraceCriticalPathController,
  TraceDependencySummaryController,
  TraceDependencyTraversalController,
  TraceEngine,
  TraceGraph,
  MAX_TRACE_SMALL_MULTIPLES,
  syncEmbeddedTraceEngine,
  TraceSpanTreeController,
  TraceSqlController,
} from 'traces.gl/trace-layers/trace';
import { ColorLegendWidget, createStudioSettingsWidget } from 'traces.gl/widgets';
import {
  createEmbeddedTraceAutomationFacade,
  registerTraceComparisonAutomationCommands,
  registerTracevisInvestigationAutomationCommands,
} from 'traces.gl/automation';
import { buildTracevisCodexLaunchUrl, installTracevisWebMcp } from 'traces.gl/webmcp';

import { TRACEVIS_EXAMPLE_TRACES } from '../examples/tracevis-examples';
import {
  ACTIVITY_TRACE_COLORS,
  ACTIVITY_TRACE_LABELS,
  getActivityTraceTypeForRef,
} from '../examples/tracevis-activity-color-scheme';
import {
  createTraceMidpointGuideArrangements,
  createTraceMidpointGuideExtension,
  prepareTraceMidpointGuide,
} from '../extensions/trace-midpoint-guide-extension';
import {
  getVisSettingsSchema,
  getVisSettingsUpdatesFromPanelState,
  toVisSettingsState,
} from '../lib/vis-settings-panel-definitions';
import {
  buildTracevisDemoBookmarkUrlSearch,
  buildTracevisDemoUiUrlSearch,
  buildTracevisDemoUrlSearch,
  parseTracevisDemoUrlState,
  resolveTracevisDemoUrlSpanRef,
} from '../lib/demo-url-state';
import { createDuckDbTraceSqlExecutor } from '../lib/duckdb-trace-sql-executor';
import {
  createTracevisDemoInvestigationBundle,
  resolveTracevisDemoInvestigationBundle,
} from '../lib/demo-investigation-bundle';
import { formatLoadingElapsedTime } from '../lib/loading-elapsed-time';
import { roomStore, useRoomStore } from '../tracevis-store';
import { mountTraceCatalogPanel } from '../widgets/trace-catalog-widget';
import {
  createTracevisColorLegendPayload,
  TRACEVIS_COLOR_LEGEND_WIDGET_ID,
} from '../widgets/tracevis-color-legend';
import { DismissibleBadge, ErrorMessage, WithTooltip } from './infovis-primitives';
import {
  TRACEVIS_HEADER_OMNI_BOX_THEME,
  TracevisHeaderActions,
  TracevisHeaderSearch,
  TracevisTopActionBar,
} from './tracevis-top-action-bar';
import { TracevisWorkspaceLayout } from './tracevis-workspace-layout';

import type {
  TraceBreadcrumbEntry,
  TraceLoadProgress,
  TracevisTraceRuntimeSelection,
} from '../tracevis-store';
import type { TracevisTopActionBarProps } from './tracevis-top-action-bar';
import type { Widget } from '@deck.gl/core';
import type { DeckWidgetTheme } from '@deck.gl/widgets';
import type {
  DeckTraceGraphFilterSummaryProvider,
  DeckTraceGraphHandle,
  DeckTraceGraphMemoryReport,
  TraceSpanCardCustomTab,
  TraceSpanInspectorNavigationScope,
  TraceViewerExtensionRegistry,
  TraceSmallMultiplesViewerItem,
} from 'traces.gl/trace-layers/react';
import type {
  EmbeddedTraceController,
  EmbeddedTraceHost,
  SpanRef,
  ThreadNavigation,
  TraceCardSpan,
  TraceColorScheme,
  TraceAnalysisAction,
  TraceComparisonAggregateAnalysis,
  TraceComparisonControllerSnapshot,
  TraceComparisonMatchingAdapter,
  TraceComparisonVisualOverlay,
  TraceEngineUpdate,
  TraceInvestigationBookmarkV1,
  TraceInvestigationBundleV1,
  TraceObject,
  TracePath,
  TraceProcessInfo,
  TraceSpanId,
  TraceThreadNameOption,
  TraceVisSettings,
  TraceSearchFilterState,
  TraceSavedTrackArrangementV1,
  TraceTrackArrangement,
} from 'traces.gl/trace-layers/trace';
import type { TracevisCodexLaunchIntent } from 'traces.gl/webmcp';

const EMPTY_SHELL_VIEW = new OrthographicView({ id: 'empty-main' });
const INSPECTOR_TAB_OPTIONS = {
  showOutgoingDependencies: true,
  dependencyLabel: 'Incoming',
  childrenLabel: 'Constituents',
};
const EMPTY_TRACE_PATH_LIST: TracePath[] = [];
const EMPTY_THREAD_NAME_OPTIONS: readonly TraceThreadNameOption[] = [];
const EMPTY_PROCESS_INFO_MAP: Record<string, TraceProcessInfo> = {};
const EMPTY_TRACE_SELECTION_MAP: Record<string, boolean> = {};
const DEMO_COMPARISON_SCAN_LIMIT = 250_000;
const DEMO_COMPARISON_GROUP_LIMIT = 64;
const DEMO_COMPARISON_NAME_LIMIT = 256;
const TRACE_MIDPOINT_GUIDE_ARRANGEMENTS = createTraceMidpointGuideArrangements();
const DEMO_COMPARISON_MATCHING_ADAPTER: TraceComparisonMatchingAdapter = {
  id: 'exact-span-name',
  label: 'Exact span name',
  getSpanMatchKey: (_role, traceGraph, spanRef) =>
    getBoundedDemoComparisonSpanName(traceGraph, spanRef),
  getAggregateGroup: (_role, traceGraph, spanRef) =>
    getBoundedDemoComparisonSpanName(traceGraph, spanRef),
};

type LoadedComparisonTraceRole = {
  /** Stable catalog or upload identity for the loaded graph. */
  readonly id: string;
  /** Human-readable label captured with the loaded graph. */
  readonly label: string;
};

type LoadedSmallMultipleTrace = LoadedComparisonTraceRole & {
  /** Immutable graph rendered by this small-multiple card. */
  readonly traceGraph: TraceGraph;
};

type PendingTracevisDemoBundleImport = {
  /** Strict parsed bundle waiting for its allowlisted example traces to mount. */
  readonly bundle: TraceInvestigationBundleV1;
  /** Ordered example ids resolved without interpreting arbitrary source data. */
  readonly traceIds: readonly string[];
  /** Monotonic import generation used to reject stale deferred restoration work. */
  readonly generation: number;
};

type PendingTracevisDemoBundleViewRestore = {
  /** Bookmark whose viewport and focus must apply after graph state commits. */
  readonly bookmark: TraceInvestigationBookmarkV1;
  /** Resolved primary-graph refs ordered with the imported selection. */
  readonly selectedSpanRefs: readonly SpanRef[];
  /** Import generation that owns this deferred restore. */
  readonly generation: number;
};

/** Returns one exact bounded span name for the reference comparison adapter. */
function getBoundedDemoComparisonSpanName(traceGraph: TraceGraph, spanRef: SpanRef): string | null {
  const name = traceGraph.getSpanName(spanRef)?.trim();
  return name && name.length <= DEMO_COMPARISON_NAME_LIMIT ? name : null;
}

type LoadedComparisonTraceRoles = {
  /** Role metadata corresponding exactly to the current primary graph. */
  readonly primary: LoadedComparisonTraceRole | null;
  /** Role metadata corresponding exactly to the current comparison graph. */
  readonly comparison: LoadedComparisonTraceRole | null;
};

const EMPTY_LOADED_COMPARISON_TRACE_ROLES: LoadedComparisonTraceRoles = {
  primary: null,
  comparison: null,
};
const DEMO_SMALL_MULTIPLES_HOST: EmbeddedTraceHost = { displayMode: 'inline' };
const EMPTY_SHELL_VIEW_STATE: {
  target: [number, number, number];
  zoom: number;
} = {
  target: [0.5, 0.5, 0],
  zoom: 0,
};
/**
 * Renders the widget-capable deck shell used before any trace data is loaded.
 */
function TracevisEmptyStateDeck({
  deckWidgetTheme,
  widgets,
}: {
  deckWidgetTheme: DeckWidgetTheme;
  widgets: Widget[];
}) {
  return (
    <div
      className="absolute w-full h-full bg-white overflow-hidden"
      style={deckWidgetTheme as React.CSSProperties}
    >
      <DeckGL
        style={{ position: 'relative', width: '100%', height: '100%' }}
        views={EMPTY_SHELL_VIEW}
        viewState={EMPTY_SHELL_VIEW_STATE}
        controller={false}
        layers={[]}
        widgets={widgets}
        getCursor={() => 'default'}
      />
    </div>
  );
}

/** Displays non-blocking progress while a large trace is loaded and prepared. */
function TraceLoadingStatus({
  displayName,
  progress,
  startTimestampMs,
  onCancel,
}: {
  /** User-facing name of the trace currently loading. */
  displayName: string;
  /** Latest measurable loading progress, when available. */
  progress?: TraceLoadProgress;
  /** Stable wall-clock timestamp when this visible trace load began. */
  startTimestampMs?: number;
  /** Cancels and deselects the active trace load. */
  onCancel: () => void;
}) {
  const percent = getLoadPercent(progress);
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-5 z-50 flex justify-center px-4"
      role="status"
      aria-live="polite"
      data-testid="trace-loading-status"
    >
      <div className="tracevis-floating-surface pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-lg border px-4 py-3 shadow-xl backdrop-blur-sm">
        <span
          className="tracevis-loading-spinner tracevis-loading-spinner--large"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <div className="truncate text-sm font-semibold">Loading {displayName}</div>
            <TraceLoadingElapsedTime startTimestampMs={startTimestampMs} />
          </div>
          <div className="tracevis-floating-muted text-xs">
            {progress?.message ?? 'Preparing trace viewer…'}
            {percent === null ? null : ` ${percent}%`}
          </div>
          {percent === null ? null : (
            <div className="tracevis-progress-track mt-2 h-1 overflow-hidden rounded-full">
              <div
                className="tracevis-progress-fill h-full rounded-full transition-[width] duration-150"
                style={{ width: `${percent}%` }}
              />
            </div>
          )}
        </div>
        <button
          type="button"
          className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Shows whole elapsed seconds only while one visible trace load remains mounted. */
function TraceLoadingElapsedTime({
  startTimestampMs,
}: {
  /** Stable wall-clock timestamp when the visible trace load began. */
  startTimestampMs?: number;
}) {
  const [nowTimestampMs, setNowTimestampMs] = useState(() => Date.now());

  useEffect(() => {
    if (startTimestampMs == null || !Number.isFinite(startTimestampMs)) {
      return;
    }
    setNowTimestampMs(Date.now());
    const intervalId = window.setInterval(() => setNowTimestampMs(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, [startTimestampMs]);

  const elapsedLabel = formatLoadingElapsedTime(startTimestampMs, nowTimestampMs);
  return elapsedLabel ? (
    <span
      className="tracevis-floating-muted shrink-0 font-mono text-xs tabular-nums"
      aria-hidden="true"
      data-testid="trace-loading-elapsed-time"
    >
      {elapsedLabel}
    </span>
  ) : null;
}

/** Converts bounded byte progress into a display percentage. */
function getLoadPercent(progress: TraceLoadProgress | undefined): number | null {
  if (!progress?.totalBytes || progress.loadedBytes === undefined) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round((progress.loadedBytes / progress.totalBytes) * 100)));
}

/** Reconstructs bounded reusable filter state from an optional portable bookmark. */
function createSearchFilterStateFromBookmark(
  bookmark: TraceInvestigationBookmarkV1 | null | undefined,
): TraceSearchFilterState {
  let state = createTraceSearchFilterState(
    bookmark?.searchFilters.map((filter) => ({ ...filter, id: '' })) ?? [],
  );
  const isolatedFilter =
    bookmark?.isolatedSearchFilterIndex == null
      ? null
      : state.filters[bookmark.isolatedSearchFilterIndex];
  if (isolatedFilter) {
    state = showOnlyTraceSearchFilter(state, isolatedFilter.id);
  }
  return state;
}

/** Renders compact graph counts without rescanning any trace rows. */
function TraceGraphStatsSummary({
  traceGraph,
  secondaryTraceGraph,
  comparisonSnapshot,
  comparisonAnalysis,
  filterSummaryProvider,
  memoryReportProvider,
  onAlignComparisonStarts,
  onAlignComparisonEnds,
  onAlignComparisonBounds,
  onFitComparison,
  onToggleComparisonSelectionLink,
  onMatchComparisonSelection,
  onAnalyzeComparison,
}: {
  /** Primary graph whose precomputed stats are displayed. */
  traceGraph: TraceGraph;
  /** Optional comparison graph displayed as a second compact row. */
  secondaryTraceGraph?: TraceGraph | null;
  /** Public comparison state corresponding to the displayed graph pair. */
  comparisonSnapshot?: TraceComparisonControllerSnapshot | null;
  /** Most recent explicitly requested bounded aggregate analysis. */
  comparisonAnalysis?: TraceComparisonAggregateAnalysis | null;
  /** On-demand visible-versus-total counts supplied by the mounted viewer. */
  filterSummaryProvider?: DeckTraceGraphFilterSummaryProvider | null;
  /** On-demand retained-memory diagnostics supplied by the mounted viewer. */
  memoryReportProvider?: (() => DeckTraceGraphMemoryReport) | null;
  /** Aligns graph starts. */
  onAlignComparisonStarts?: () => void;
  /** Aligns graph ends. */
  onAlignComparisonEnds?: () => void;
  /** Scales and aligns both graph bounds. */
  onAlignComparisonBounds?: () => void;
  /** Fits the viewport to the comparison trace. */
  onFitComparison?: () => void;
  /** Enables or disables exact stable-id selection linking. */
  onToggleComparisonSelectionLink?: () => void;
  /** Matches the current source selection through the demo adapter. */
  onMatchComparisonSelection?: () => void;
  /** Builds bounded aggregate deltas through the demo adapter. */
  onAnalyzeComparison?: () => void;
}) {
  return (
    <div
      className="tracevis-floating-surface flex min-h-9 shrink-0 items-center gap-3 overflow-x-auto border-t px-3 py-1.5"
      data-testid="trace-graph-stats"
    >
      <div className="flex max-w-full shrink-0 flex-col gap-1">
        <TraceGraphStatsRow traceGraph={traceGraph} showName={Boolean(secondaryTraceGraph)} />
        {secondaryTraceGraph ? (
          <TraceGraphStatsRow traceGraph={secondaryTraceGraph} showName />
        ) : null}
      </div>
      {comparisonSnapshot?.comparison ? (
        <TraceComparisonStatus
          snapshot={comparisonSnapshot}
          analysis={comparisonAnalysis}
          onAlignStarts={onAlignComparisonStarts}
          onAlignEnds={onAlignComparisonEnds}
          onAlignBounds={onAlignComparisonBounds}
          onFitComparison={onFitComparison}
          onToggleSelectionLink={onToggleComparisonSelectionLink}
          onMatchSelection={onMatchComparisonSelection}
          onAnalyze={onAnalyzeComparison}
        />
      ) : null}
      {filterSummaryProvider?.hasFilteredItems ? (
        <TraceFilterStatusChip provider={filterSummaryProvider} />
      ) : null}
      <HeapMemoryInfoBar buildTraceMemoryReport={memoryReportProvider ?? undefined} />
    </div>
  );
}

/** Renders compact controls backed by the public comparison controller. */
function TraceComparisonStatus({
  snapshot,
  analysis,
  onAlignStarts,
  onAlignEnds,
  onAlignBounds,
  onFitComparison,
  onToggleSelectionLink,
  onMatchSelection,
  onAnalyze,
}: {
  /** Latest immutable comparison snapshot. */
  readonly snapshot: TraceComparisonControllerSnapshot;
  /** Most recent explicitly requested bounded aggregate analysis. */
  readonly analysis?: TraceComparisonAggregateAnalysis | null;
  /** Aligns trace starts. */
  readonly onAlignStarts?: () => void;
  /** Aligns trace ends. */
  readonly onAlignEnds?: () => void;
  /** Aligns and scales trace bounds. */
  readonly onAlignBounds?: () => void;
  /** Fits the shared viewport to the comparison role. */
  readonly onFitComparison?: () => void;
  /** Toggles exact stable-id selection linking. */
  readonly onToggleSelectionLink?: () => void;
  /** Matches the current source selection by exact span name. */
  readonly onMatchSelection?: () => void;
  /** Builds bounded aggregate deltas grouped by exact span name. */
  readonly onAnalyze?: () => void;
}) {
  const selectionLabel = getComparisonSelectionLabel(snapshot.selection.linkStatus);
  const hasSourceSelection = snapshot.selection.sourceRole != null;
  return (
    <div
      className="flex shrink-0 flex-nowrap items-center gap-1 border-l border-border pl-3 text-xs"
      data-testid="trace-comparison-status"
    >
      <span
        className="tracevis-stat-chip whitespace-nowrap rounded-full px-2 py-0.5 tabular-nums"
        title={`${snapshot.primary.label} compared with ${snapshot.comparison?.label ?? 'comparison trace'}`}
      >
        {snapshot.alignment.mode} · {formatComparisonScale(snapshot.alignment.traceScale)}×
      </span>
      <button
        type="button"
        className="rounded border border-border bg-muted px-2 py-0.5 text-foreground hover:bg-accent"
        onClick={onAlignStarts}
      >
        Starts
      </button>
      <button
        type="button"
        className="rounded border border-border bg-muted px-2 py-0.5 text-foreground hover:bg-accent"
        onClick={onAlignEnds}
      >
        Ends
      </button>
      <button
        type="button"
        className="rounded border border-border bg-muted px-2 py-0.5 text-foreground hover:bg-accent"
        onClick={onAlignBounds}
      >
        Match bounds
      </button>
      <button
        type="button"
        className="rounded border border-border bg-muted px-2 py-0.5 text-foreground hover:bg-accent"
        onClick={onFitComparison}
      >
        View peer
      </button>
      <button
        type="button"
        aria-label="Link same span IDs"
        aria-pressed={snapshot.selection.linkSelectionBySpanId}
        className="rounded border border-border bg-muted px-2 py-0.5 text-foreground hover:bg-accent"
        title={selectionLabel}
        onClick={onToggleSelectionLink}
      >
        {selectionLabel}
      </button>
      {hasSourceSelection ? (
        <button
          type="button"
          className="rounded border border-border bg-muted px-2 py-0.5 text-foreground hover:bg-accent"
          onClick={onMatchSelection}
        >
          Match name
        </button>
      ) : null}
      <button
        type="button"
        className="rounded border border-border bg-muted px-2 py-0.5 text-foreground hover:bg-accent"
        onClick={onAnalyze}
      >
        Analyze names
      </button>
      {analysis ? <TraceComparisonAggregateSummary analysis={analysis} /> : null}
    </div>
  );
}

/** Renders one compact bounded aggregate-delta summary without scanning either trace. */
function TraceComparisonAggregateSummary({
  analysis,
}: {
  /** Immutable analysis previously prepared by the comparison controller. */
  readonly analysis: TraceComparisonAggregateAnalysis;
}) {
  if (analysis.status === 'unavailable' || analysis.status === 'invalid-adapter') {
    return (
      <span className="tracevis-stat-chip whitespace-nowrap rounded-full px-2 py-0.5">
        Analysis {analysis.status}
      </span>
    );
  }
  const completeness = analysis.groupsComplete ? 'complete' : 'bounded partial result';
  return (
    <span
      className="tracevis-stat-chip whitespace-nowrap rounded-full px-2 py-0.5 tabular-nums"
      data-testid="trace-comparison-analysis"
      title={`${analysis.groups.length.toLocaleString()} retained name groups; ${completeness}`}
    >
      Δ {formatSignedCount(analysis.delta.spanCount)} spans ·{' '}
      {formatSignedDurationMs(analysis.delta.durationMs)}
    </span>
  );
}

/** Formats a compact finite comparison scale. */
function formatComparisonScale(traceScale: number): string {
  return Number.isInteger(traceScale) ? traceScale.toString() : traceScale.toFixed(3);
}

/** Formats one signed integer count with an explicit positive sign. */
function formatSignedCount(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toLocaleString()}`;
}

/** Formats one signed millisecond delta with bounded decimal precision. */
function formatSignedDurationMs(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toLocaleString(undefined, { maximumFractionDigits: 3 })} ms`;
}

/** Returns concise user-facing evidence for comparison selection linking. */
function getComparisonSelectionLabel(
  status: TraceComparisonControllerSnapshot['selection']['linkStatus'],
): string {
  switch (status) {
    case 'exact-id':
      return 'Exact span ID';
    case 'explicit':
      return 'Matched span';
    case 'adapter-key':
      return 'Matched key';
    case 'adapter-unresolved':
      return 'No peer match';
    case 'missing-match-key':
      return 'No match key';
    case 'ambiguous-match-key':
      return 'Ambiguous match';
    case 'match-truncated':
      return 'Match scan limited';
    case 'invalid-adapter':
      return 'Match unavailable';
    case 'unresolved':
      return 'No peer match';
    case 'missing-stable-id':
      return 'No stable ID';
    case 'disabled':
      return 'Linking off';
    case 'empty':
      return 'Link selections';
  }
}

/** Renders lazy visible-versus-total diagnostics without rescanning during ordinary renders. */
function TraceFilterStatusChip({
  provider,
}: {
  /** Viewer-owned provider that builds the full count summary only on interaction. */
  readonly provider: DeckTraceGraphFilterSummaryProvider;
}) {
  const [summaryLabel, setSummaryLabel] = useState('Some trace items are filtered');
  const buildSummary = useCallback(() => {
    const summary = provider.buildTraceFilterSummary();
    setSummaryLabel(
      `${summary.visibleSpanCount.toLocaleString()} of ${summary.totalSpanCount.toLocaleString()} spans visible`,
    );
  }, [provider]);

  return (
    <button
      type="button"
      className="tracevis-stat-chip whitespace-nowrap rounded-full px-2 py-0.5 text-xs tabular-nums"
      data-testid="trace-filter-status"
      title={summaryLabel}
      onFocus={buildSummary}
      onMouseEnter={buildSummary}
    >
      Filtered
    </button>
  );
}

/** Renders one graph's precomputed process, thread, span, and dependency counts. */
function TraceGraphStatsRow({
  traceGraph,
  showName,
}: {
  /** Graph carrying immutable precomputed statistics. */
  traceGraph: TraceGraph;
  /** Whether to prefix the row with its graph name. */
  showName: boolean;
}) {
  const { processCount, threadCount, spanCount, dependencyCount } = traceGraph.stats;
  return (
    <div className="flex min-w-0 items-center justify-center gap-1.5 text-xs">
      {showName ? (
        <span className="max-w-40 truncate font-semibold" title={traceGraph.name}>
          {traceGraph.name}
        </span>
      ) : null}
      <TraceGraphStatChip count={processCount} singular="process" plural="processes" />
      <TraceGraphStatChip count={threadCount} singular="thread" />
      <TraceGraphStatChip count={spanCount} singular="span" />
      <TraceGraphStatChip count={dependencyCount} singular="dependency" plural="dependencies" />
    </div>
  );
}

/** Renders one localized trace statistic with pluralization. */
function TraceGraphStatChip({
  count,
  singular,
  plural = `${singular}s`,
}: {
  /** Numeric value displayed in the chip. */
  count: number;
  /** Label used for a count of one. */
  singular: string;
  /** Label used for every count other than one. */
  plural?: string;
}) {
  return (
    <span className="tracevis-stat-chip whitespace-nowrap rounded-full px-2 py-0.5 tabular-nums">
      {count.toLocaleString()} {count === 1 ? singular : plural}
    </span>
  );
}

/** Resolves breadcrumb badge colors from the same color resolver used by trace rendering. */
const getTraceBreadcrumbStyle = (
  traceGraph: TraceGraph,
  spanRef: SpanRef,
  settings: TraceVisSettings,
  colorScheme: TraceColorScheme,
) => {
  const { backgroundColor, color } = getTraceSpanBadgeStyleForRef(
    traceGraph,
    spanRef,
    settings,
    colorScheme,
  );
  return {
    blockColor: backgroundColor ?? null,
    blockTextColor: color ?? null,
  };
};

/** Compares ordered scalar arrays used by demo selection and expansion state. */
const areScalarArraysEqual = (
  left: readonly (string | number)[],
  right: readonly (string | number)[],
) => left.length === right.length && left.every((value, index) => value === right[index]);

/** Returns whether a keyboard event belongs to a text-entry or form control. */
function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/**
 * Resolves the persisted widget-theme setting to the concrete deck.gl theme mode.
 */
const getResolvedWidgetThemeMode = (widgetTheme: string | undefined): 'light' | 'dark' => {
  if (widgetTheme === 'dark') {
    return 'dark';
  }
  if (widgetTheme === 'auto' && typeof window !== 'undefined') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
};

/** Main standalone traces.gl demo view. */
export const MainView: React.FC = () => {
  const errorMap = useRoomStore((s) => s.tracevis.errorMap);
  const setError = useRoomStore((s) => s.tracevis.setError);
  const visSettings = useRoomStore((s) => s.tracevis.visSettings);
  const resolvedWidgetThemeMode = getResolvedWidgetThemeMode(visSettings.widgetTheme);
  const colorScheme = useRoomStore((state) => state.tracevis.getSelectedTraceColorScheme());
  // Cards and history share the canvas scheme; keep the style identity stable between changes.
  const traceStyle = useMemo(() => ({ ...DEFAULT_TRACE_STYLE, colorScheme }), [colorScheme]);
  const traceColorSchemes = useRoomStore((state) => state.tracevis.traceColorSchemes);
  const setVisSettings = useRoomStore((s) => s.tracevis.setVisSettings);

  const selectedTimeRange = useRoomStore((state) => state.tracevis.timeRange);
  const setSelectedTimeRange = useRoomStore((state) => state.tracevis.setSelectedTimeRange);

  const uploadedTraces = useRoomStore((s) => s.tracevis.uploadedTraces);
  const uploadedTraceMetadatas = useRoomStore((s) => s.tracevis.uploadedTraceMetadatas);
  const selectedTraceRuntimeSlots = useRoomStore((s) => s.tracevis.selectedTraceRuntimeSlots ?? []);
  const setSelectedTraceRuntimeSelection = useRoomStore(
    (s) => s.tracevis.setSelectedTraceRuntimeSelection,
  );
  const updatePrimaryTraceRuntimeGraph = useRoomStore(
    (s) => s.tracevis.updatePrimaryTraceRuntimeGraph,
  );
  const exampleTraceSelectionMap = useRoomStore(
    (s) => s.tracevis.exampleTraceSelectionMap ?? EMPTY_TRACE_SELECTION_MAP,
  );
  const setExampleTraceSelectionMap = useRoomStore((s) => s.tracevis.setExampleTraceSelectionMap);
  const uploadedTraceSelectionMap = useRoomStore(
    (s) => s.tracevis.uploadedTraceSelectionMap ?? EMPTY_TRACE_SELECTION_MAP,
  );
  const setUploadedTraceSelectionMap = useRoomStore((s) => s.tracevis.setUploadedTraceSelectionMap);
  const loadingTraceIdMap = useRoomStore((s) => s.tracevis.loadingTraceIdMap ?? {});
  const traceLoadStartedAtMsMap = useRoomStore((s) => s.tracevis.traceLoadStartedAtMsMap ?? {});
  const traceLoadProgressMap = useRoomStore((s) => s.tracevis.traceLoadProgressMap ?? {});
  const [initialUrlState] = useState(() =>
    parseTracevisDemoUrlState(typeof window === 'undefined' ? '' : window.location.search),
  );
  const [preferredTraceOrder, setPreferredTraceOrder] = useState<readonly string[]>(
    initialUrlState.traceIds,
  );
  const selectedDemoTraces = useMemo(() => {
    const selectedExampleTraces = TRACEVIS_EXAMPLE_TRACES.filter(
      (example) => exampleTraceSelectionMap[example.traceId],
    ).map((example) => ({
      traceId: example.traceId,
      source: 'example' as const,
      displayName: example.name,
    }));
    const uploadedMetadataById = new Map(
      uploadedTraceMetadatas.map((metadata) => [metadata.traceId, metadata]),
    );
    const selectedUploadedTraceIds = [
      ...uploadedTraceMetadatas
        .map((metadata) => metadata.traceId)
        .filter((traceId) => uploadedTraceSelectionMap[traceId]),
      ...Object.keys(uploadedTraceSelectionMap).filter(
        (traceId) => uploadedTraceSelectionMap[traceId] && !uploadedMetadataById.has(traceId),
      ),
    ].filter((traceId) => uploadedTraces[traceId]);
    const selectedUploadedTraces = selectedUploadedTraceIds.map((traceId) => ({
      traceId,
      source: 'uploaded' as const,
      displayName: uploadedMetadataById.get(traceId)?.name ?? traceId,
    }));

    return [...selectedExampleTraces, ...selectedUploadedTraces].sort((left, right) => {
      const leftIndex = preferredTraceOrder.indexOf(left.traceId);
      const rightIndex = preferredTraceOrder.indexOf(right.traceId);
      if (leftIndex === -1) {
        return rightIndex === -1 ? 0 : 1;
      }
      return rightIndex === -1 ? -1 : leftIndex - rightIndex;
    });
  }, [
    exampleTraceSelectionMap,
    preferredTraceOrder,
    uploadedTraceMetadatas,
    uploadedTraceSelectionMap,
    uploadedTraces,
  ]);

  const traceSelectionOverflowCount = Math.max(
    0,
    selectedDemoTraces.length - MAX_TRACE_SMALL_MULTIPLES,
  );
  const [initialSearchFilterState] = useState<TraceSearchFilterState>(() =>
    createSearchFilterStateFromBookmark(initialUrlState.bookmark),
  );
  const searchFilterState = useRoomStore((state) => state.tracevis.traceSearchFilterState);
  const setTraceSearchFilterState = useRoomStore(
    (state) => state.tracevis.setTraceSearchFilterState,
  );
  const hasInitializedSearchFilterStateRef = useRef(false);
  useLayoutEffect(() => {
    if (hasInitializedSearchFilterStateRef.current) {
      return;
    }
    hasInitializedSearchFilterStateRef.current = true;
    setTraceSearchFilterState(initialSearchFilterState);
  }, [initialSearchFilterState, setTraceSearchFilterState]);

  const selectedTraceRuntimeSelection = useMemo<readonly TracevisTraceRuntimeSelection[]>(
    () => selectedDemoTraces.slice(0, MAX_TRACE_SMALL_MULTIPLES),
    [selectedDemoTraces],
  );
  useLayoutEffect(() => {
    setSelectedTraceRuntimeSelection(selectedTraceRuntimeSelection);
  }, [selectedTraceRuntimeSelection, setSelectedTraceRuntimeSelection]);

  // Both requested and still-published sources own URL privacy during asynchronous replacement.
  const hasLocalTraceSource =
    selectedDemoTraces.some((trace) => trace.source === 'uploaded') ||
    selectedTraceRuntimeSlots.some((runtime) => runtime?.source === 'uploaded');
  // Retain only the ownership bit, not another copy of potentially sensitive filter strings.
  const [hasLocalFilterOwnership, setHasLocalFilterOwnership] = useState(false);
  const hasLocalOnlySearchFilters =
    searchFilterState.filters.length > 0 && (hasLocalTraceSource || hasLocalFilterOwnership);
  useLayoutEffect(() => {
    if (searchFilterState.filters.length === 0) {
      setHasLocalFilterOwnership(false);
    } else if (hasLocalTraceSource) {
      setHasLocalFilterOwnership(true);
    }
  }, [hasLocalTraceSource, searchFilterState.filters.length]);
  const keepTraceStateLocal = hasLocalTraceSource || hasLocalOnlySearchFilters;
  const hasMatchingExampleRuntimes =
    selectedTraceRuntimeSelection.length > 0 &&
    selectedTraceRuntimeSlots.length === selectedTraceRuntimeSelection.length &&
    selectedTraceRuntimeSlots.every(
      (runtime, index) =>
        runtime?.source === 'example' &&
        runtime.traceId === selectedTraceRuntimeSelection[index]?.traceId,
    );
  const canShareTraceUrl = !keepTraceStateLocal && hasMatchingExampleRuntimes;
  const linkPrivacyMessage = hasLocalTraceSource
    ? 'Local uploads cannot be reopened from a link. Remove uploads to share an example workspace.'
    : hasLocalOnlySearchFilters
      ? 'Clear filters carried over from local uploads to enable example links. These filters remain available locally.'
      : null;

  const loadedTraces = useMemo(
    () =>
      selectedTraceRuntimeSlots.flatMap((runtime) =>
        runtime
          ? [
              {
                id: runtime.traceId,
                label: runtime.displayName,
                traceGraph: runtime.traceGraph,
                runtimeSource: runtime.runtimeSource,
              },
            ]
          : [],
      ),
    [selectedTraceRuntimeSlots],
  );
  const primaryLoadedTrace = loadedTraces[0] ?? null;
  const comparisonLoadedTrace = loadedTraces[1] ?? null;
  const primarySelectedTraceGraph = primaryLoadedTrace?.traceGraph ?? null;
  const secondarySelectedTraceGraph = comparisonLoadedTrace?.traceGraph ?? null;
  const primaryTraceRuntimeSource = primaryLoadedTrace?.runtimeSource ?? null;
  const loadedComparisonTraceRoles = useMemo<LoadedComparisonTraceRoles>(
    () =>
      primaryLoadedTrace || comparisonLoadedTrace
        ? {
            primary: primaryLoadedTrace
              ? { id: primaryLoadedTrace.id, label: primaryLoadedTrace.label }
              : null,
            comparison: comparisonLoadedTrace
              ? { id: comparisonLoadedTrace.id, label: comparisonLoadedTrace.label }
              : null,
          }
        : EMPTY_LOADED_COMPARISON_TRACE_ROLES,
    [comparisonLoadedTrace, primaryLoadedTrace],
  );
  const loadedSmallMultipleTraces = useMemo<readonly LoadedSmallMultipleTrace[]>(
    () => loadedTraces.map(({ id, label, traceGraph }) => ({ id, label, traceGraph })),
    [loadedTraces],
  );
  const [trackManagerContainer, setTrackManagerContainer] = useState<HTMLDivElement | null>(null);
  const [extensionManagerContainer, setExtensionManagerContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const [traceCatalogContainer, setTraceCatalogContainer] = useState<HTMLDivElement | null>(null);
  const [sidebarActionsContainer, setSidebarActionsContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const [sqlPanelOpen, setSqlPanelOpen] = useState(false);
  const [sqlEnabled, setSqlEnabled] = useState(false);
  const [traceSqlController] = useState(
    () => new TraceSqlController({ executor: createDuckDbTraceSqlExecutor() }),
  );
  const handleSqlPanelOpenChange = useCallback((open: boolean) => {
    setSqlPanelOpen(open);
    if (!open) {
      setSqlEnabled(false);
    }
  }, []);
  const traceSqlDisposeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingTraceId = Object.keys(loadingTraceIdMap).find(
    (traceId) => loadingTraceIdMap[traceId],
  );
  const bundleImportGenerationRef = useRef(0);
  const [pendingBundleImport, setPendingBundleImport] =
    useState<PendingTracevisDemoBundleImport | null>(null);
  const [pendingBundleViewRestore, setPendingBundleViewRestore] =
    useState<PendingTracevisDemoBundleViewRestore | null>(null);
  const loadingTraceSelection = loadingTraceId
    ? selectedDemoTraces.find((trace) => trace.traceId === loadingTraceId)
    : null;
  const cancelLoadingTrace = useCallback(() => {
    if (!loadingTraceSelection) {
      return;
    }
    if (loadingTraceSelection.source === 'example') {
      setExampleTraceSelectionMap({
        ...exampleTraceSelectionMap,
        [loadingTraceSelection.traceId]: false,
      });
      return;
    }
    setUploadedTraceSelectionMap({
      ...uploadedTraceSelectionMap,
      [loadingTraceSelection.traceId]: false,
    });
  }, [
    exampleTraceSelectionMap,
    loadingTraceSelection,
    setExampleTraceSelectionMap,
    setUploadedTraceSelectionMap,
    uploadedTraceSelectionMap,
  ]);

  const getTraceObjectJSON = useCallback(
    (object?: TraceObject | null) => object as Record<string, unknown>,
    [],
  );

  const selectedSpanRefs = useRoomStore((state) => state.tracevis.selectedSpanRefs ?? []);
  const setSelectedSpanRefs = useRoomStore((state) => state.tracevis.setSelectedSpanRefs);
  const defaultSelectionState = useRoomStore((state) => state.tracevis.defaultSelectionState);
  const expandedProcessIds = useRoomStore((state) => state.tracevis.expandedProcessIds ?? []);
  const setExpandedProcessIds = useRoomStore((state) => state.tracevis.setExpandedProcessIds);
  const pushBreadcrumb = useRoomStore((state) => state.tracevis.pushBreadcrumb);
  const highlightedSpanRefs = useRoomStore((state) => state.tracevis.highlightedSpanRefs ?? []);
  const extendedSelectionMode = useRoomStore((state) => state.tracevis.extendedSelectionMode);
  const whySlowAnalysisSession = useRoomStore((state) => state.tracevis.whySlowAnalysisSession);
  const whySlowAnalysisError = useRoomStore((state) => state.tracevis.whySlowAnalysisError);
  const startWhySlowAnalysis = useRoomStore((state) => state.tracevis.startWhySlowAnalysis);
  const observeWhySlowAnalysisContext = useRoomStore(
    (state) => state.tracevis.observeWhySlowAnalysisContext,
  );
  const traceGraph = primarySelectedTraceGraph;
  const secondaryTraceGraph = secondarySelectedTraceGraph;
  const smallMultiplesMode = loadedSmallMultipleTraces.length >= 3;
  const primaryTraceIdentity = loadedComparisonTraceRoles.primary?.id ?? null;
  // Build full-span SQL tables only after explicit opt-in while the drawer is visible; closing it
  // releases the DuckDB worker and graph so hidden analysis cannot slow or retain later loads.
  useEffect(() => {
    if (!sqlPanelOpen || !sqlEnabled) {
      if (traceSqlController.getSnapshot().status !== 'empty') {
        void traceSqlController.replaceTraceGraph(null);
      }
      return;
    }
    void traceSqlController.replaceTraceGraph(traceGraph);
  }, [sqlEnabled, sqlPanelOpen, traceGraph, traceSqlController]);
  useEffect(() => {
    if (traceSqlDisposeTimeoutRef.current !== null) {
      clearTimeout(traceSqlDisposeTimeoutRef.current);
      traceSqlDisposeTimeoutRef.current = null;
    }
    return () => {
      traceSqlDisposeTimeoutRef.current = setTimeout(() => {
        traceSqlDisposeTimeoutRef.current = null;
        void traceSqlController.dispose();
      }, 0);
    };
  }, [traceSqlController]);
  const [hasHydratedUrlTraceSelection, setHasHydratedUrlTraceSelection] = useState(false);
  const [hasHydratedUrlWorkspaceSettings, setHasHydratedUrlWorkspaceSettings] = useState(false);
  const [hasRestoredUrlTrackArrangement, setHasRestoredUrlTrackArrangement] = useState(
    initialUrlState.trackOrder.length === 0 && initialUrlState.hiddenTrackIds.length === 0,
  );
  const [hasRestoredUrlSpanSelection, setHasRestoredUrlSpanSelection] = useState(
    initialUrlState.bookmark
      ? initialUrlState.bookmark.selectedSpans.length === 0
      : initialUrlState.spanId === null,
  );

  // Restore URL selection once; bookmarks own their presentation and must not be reset by defaults.
  useLayoutEffect(() => {
    if (hasHydratedUrlTraceSelection) {
      return;
    }
    const availableTraceIds = new Set(TRACEVIS_EXAMPLE_TRACES.map((example) => example.traceId));
    const traceIds = initialUrlState.traceIds.filter((traceId) => availableTraceIds.has(traceId));
    if (traceIds.length > 0) {
      const selection = Object.fromEntries(traceIds.map((traceId) => [traceId, true]));
      if (initialUrlState.bookmark) {
        setExampleTraceSelectionMap(selection, false);
      } else {
        setExampleTraceSelectionMap(selection);
      }
    }
    setHasHydratedUrlTraceSelection(true);
  }, [
    hasHydratedUrlTraceSelection,
    initialUrlState.traceIds,
    initialUrlState.bookmark,
    setExampleTraceSelectionMap,
  ]);

  useLayoutEffect(() => {
    if (hasHydratedUrlWorkspaceSettings) {
      return;
    }
    const settingsUpdates = {
      ...(initialUrlState.theme === null ? {} : { widgetTheme: initialUrlState.theme }),
      ...(initialUrlState.minDurationMs === null
        ? {}
        : { minBlockTimeMs: initialUrlState.minDurationMs }),
    };
    if (Object.keys(settingsUpdates).length > 0) {
      setVisSettings(settingsUpdates);
    }
    setHasHydratedUrlWorkspaceSettings(true);
  }, [
    hasHydratedUrlWorkspaceSettings,
    initialUrlState.minDurationMs,
    initialUrlState.theme,
    setVisSettings,
  ]);

  useEffect(() => {
    if (hasRestoredUrlTrackArrangement || !hasHydratedUrlTraceSelection) {
      return;
    }
    if (!traceGraph) {
      if (selectedDemoTraces.length === 0) {
        setHasRestoredUrlTrackArrangement(true);
      }
      return;
    }
    const runtimeSource = primaryTraceRuntimeSource;
    if (!runtimeSource) {
      return;
    }
    const reorderedDataset = applyTraceDatasetProcessOrder(
      traceGraph.traceDataset,
      initialUrlState.trackOrder,
    );
    const reorderedSnapshot = rebindTraceViewSnapshotDataset(
      traceGraph.traceViewSnapshot,
      reorderedDataset,
    );
    const restoredSnapshot = replaceTraceViewSnapshotHiddenProcessIds(
      reorderedSnapshot,
      initialUrlState.hiddenTrackIds,
    );
    updatePrimaryTraceRuntimeGraph(
      () => new TraceGraph({ ...runtimeSource, traceDataset: reorderedDataset }, restoredSnapshot),
    );
    setHasRestoredUrlTrackArrangement(true);
  }, [
    hasHydratedUrlTraceSelection,
    hasRestoredUrlTrackArrangement,
    initialUrlState.hiddenTrackIds,
    initialUrlState.trackOrder,
    selectedDemoTraces.length,
    primaryTraceRuntimeSource,
    traceGraph,
    updatePrimaryTraceRuntimeGraph,
  ]);

  useEffect(() => {
    if (!hasHydratedUrlTraceSelection || hasRestoredUrlSpanSelection || !traceGraph) {
      return;
    }
    const bookmark = initialUrlState.bookmark;
    const bookmarkedSpans = bookmark
      ? bookmark.focusedSpanIndex === null
        ? bookmark.selectedSpans
        : [
            bookmark.selectedSpans[bookmark.focusedSpanIndex]!,
            ...bookmark.selectedSpans.filter((_span, index) => index !== bookmark.focusedSpanIndex),
          ]
      : null;
    const restoredSpanRefs = bookmarkedSpans
      ? bookmarkedSpans.flatMap(({ spanId, processRank }) => {
          const spanRef = resolveTracevisDemoUrlSpanRef(
            traceGraph,
            spanId as TraceSpanId,
            processRank,
          );
          return spanRef === null ? [] : [spanRef];
        })
      : initialUrlState.spanId
        ? [
            resolveTracevisDemoUrlSpanRef(
              traceGraph,
              initialUrlState.spanId as TraceSpanId,
              initialUrlState.processRank,
            ),
          ].filter((spanRef): spanRef is SpanRef => spanRef !== null)
        : [];
    if (restoredSpanRefs.length > 0) {
      setSelectedSpanRefs(restoredSpanRefs);
    }
    setHasRestoredUrlSpanSelection(true);
  }, [
    hasHydratedUrlTraceSelection,
    hasRestoredUrlSpanSelection,
    initialUrlState.bookmark,
    initialUrlState.processRank,
    initialUrlState.spanId,
    setSelectedSpanRefs,
    traceGraph,
  ]);
  const highlightedSpanRefSet = useMemo(
    () => (highlightedSpanRefs.length > 0 ? new Set(highlightedSpanRefs) : undefined),
    [highlightedSpanRefs],
  );

  const selectedSpanRef = selectedSpanRefs[0] ?? null;
  const selectedSpan = useMemo<TraceCardSpan | null>(() => {
    if (!traceGraph || selectedSpanRef == null) {
      return null;
    }
    return getTraceSelectedSpanFromRef(traceGraph, selectedSpanRef);
  }, [selectedSpanRef, traceGraph]);
  const selectedBlockRank =
    traceGraph && selectedSpanRef != null ? traceGraph.getRankNumBySpanRef(selectedSpanRef) : null;

  const [spanInspectorTabBodyHeightPx, setSpanInspectorTabBodyHeightPx] = useState(
    TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX,
  );
  const [omniBoxAnchorElement, setOmniBoxAnchorElement] = useState<HTMLDivElement | null>(null);
  const [spanInspectorWidthPx, setSpanInspectorWidthPx] = useState(390);
  const [inspectorLayoutElement, setInspectorLayoutElement] = useState<HTMLDivElement | null>(null);
  const [spanInspectorPresentation, setSpanInspectorPresentation] =
    useSpanInspectorPresentation('overlay');
  const [hasRestoredUrlInspectorPresentation, setHasRestoredUrlInspectorPresentation] = useState(
    initialUrlState.inspectorPresentation === null,
  );
  useEffect(() => {
    if (hasRestoredUrlInspectorPresentation || initialUrlState.inspectorPresentation === null) {
      return;
    }
    setSpanInspectorPresentation(initialUrlState.inspectorPresentation);
    setHasRestoredUrlInspectorPresentation(true);
  }, [
    hasRestoredUrlInspectorPresentation,
    initialUrlState.inspectorPresentation,
    setSpanInspectorPresentation,
  ]);
  const [closedInspectorSpanRef, setClosedInspectorSpanRef] = useState<SpanRef | null>(null);
  const [spanTreeOpen, setSpanTreeOpen] = useState(false);
  const [spanTreeController, setSpanTreeController] = useState<TraceSpanTreeController | null>(
    null,
  );
  const spanTreeControllerRef = useRef<TraceSpanTreeController | null>(null);
  const spanTreeIdentityRef = useRef<string | null>(null);
  const isSpanInspectorClosed = closedInspectorSpanRef === selectedSpanRef;
  useEffect(() => {
    if (selectedSpanRef == null || closedInspectorSpanRef == null) {
      return;
    }
    if (closedInspectorSpanRef !== selectedSpanRef) {
      setClosedInspectorSpanRef(null);
    }
  }, [closedInspectorSpanRef, selectedSpanRef]);
  useEffect(() => {
    if (!traceGraph) {
      spanTreeControllerRef.current = null;
      spanTreeIdentityRef.current = null;
      setSpanTreeController(null);
      return;
    }
    if (spanTreeControllerRef.current && spanTreeIdentityRef.current === primaryTraceIdentity) {
      spanTreeControllerRef.current.syncTraceGraph(traceGraph);
      return;
    }
    const controller = new TraceSpanTreeController({
      traceGraph,
      rootSpanRef: selectedSpanRef,
      maxRows: 10_000,
    });
    spanTreeControllerRef.current = controller;
    spanTreeIdentityRef.current = primaryTraceIdentity;
    setSpanTreeController(controller);
  }, [primaryTraceIdentity, traceGraph]);
  useEffect(() => {
    if (
      spanTreeOpen &&
      spanTreeController &&
      selectedSpanRef != null &&
      spanTreeController.getSnapshot().state.rootSpanRef == null
    ) {
      spanTreeController.dispatch({ type: 'set-root', spanRef: selectedSpanRef });
    }
  }, [selectedSpanRef, spanTreeController, spanTreeOpen]);

  // TODO - separate the vis settings more clearly
  const settings = useMemo(() => {
    const mode = visSettings.sameProcessDependencyMode;
    const showWarningsOnly = mode === 'warnings';
    const showSubmitOnly = mode === 'submit';
    const useExtendedSelectionFadeOpacity = extendedSelectionMode === 'fade';
    const settings: TraceVisSettings = {
      traceColorSchemeId: visSettings.traceColorSchemeId ?? 'processes',
      showDependencies: mode !== 'none',
      sameProcessDependencyMode: showWarningsOnly ? 'warnings' : showSubmitOnly ? 'submit' : 'all',
      showCrossProcessDependencies: visSettings.crossProcessDependencyMode === 'all',
      trackAggregationMode: visSettings.trackAggregationMode,
      showInstants: visSettings.showInstants,
      showCounters: visSettings.showCounters,
      transitions: visSettings.transitions,
      followCriticalPathAnimationMode: visSettings.followCriticalPathAnimationMode ?? 'none',
      criticalPathAnimationIntervalMs: visSettings.criticalPathAnimationIntervalMs ?? 75,
      criticalPathTrailSpanLength: visSettings.criticalPathTrailLength ?? 1,
      showPathsOnly: visSettings.showPathsOnly,
      showOverview: visSettings.showOverview,
      dependencyDisplayMode: visSettings.dependencyDisplayMode,
      dependencyKeywords: visSettings.dependencyKeywords,
      minDependencyWaitTimeMs: visSettings.minDependencyWaitTimeMs,
      dependencyAggregationMode: visSettings.dependencyAggregationMode,
      maxDependencyEdgesPerLayer: visSettings.maxDependencyEdgesPerLayer,
      dependencyOpacity: visSettings.dependencyOpacity,
      highlightFadeFactor: visSettings.highlightFadeFactor,
      extendedSelectionFadeOpacity: visSettings.extendedSelectionFadeOpacity,
      useExtendedSelectionFadeOpacity,
      minSpanTimeMs: visSettings.minBlockTimeMs,
      threadDisplayMode: visSettings.threadDisplayMode,
      selectedThreadNames: visSettings.selectedThreadNames,
      sortThreads: visSettings.sortThreads,
      lineRoutingMode: visSettings.lineRoutingMode,
      dependencyAnchorMode: visSettings.dependencyAnchorMode,
      renderRpcDependenciesVertically: visSettings.renderRpcDependenciesVertically,
      processLayoutMode: visSettings.processLayoutMode,
      showEmptyProcesses: visSettings.showEmptyProcesses,
      layoutDensity: visSettings.layoutDensity ?? 'comfortable',
      maxVisibleLanesPerThread: visSettings.maxVisibleLanesPerThread,
      maxVisibleLanesUnlimited: visSettings.maxVisibleLanesUnlimited,
      traceOffsetMs: visSettings.traceOffsetMs ?? 0,
      traceScale: visSettings.traceScale ?? 1,
      interactionMode: visSettings.interactionMode,
      enableFastTextLayer: visSettings.enableFastTextLayer,
      enableHatchedProcessOverviews: visSettings.enableHatchedProcessOverviews,
    };
    return settings;
  }, [extendedSelectionMode, visSettings]);
  const traceSelectionPolicy = useMemo(
    () => ({ type: 'immediate-visible-dependencies' as const }),
    [],
  );
  const resolvedExpandedProcessIds = useMemo(
    () => [
      ...new Set([...(defaultSelectionState.expandedProcessIds ?? []), ...expandedProcessIds]),
    ],
    [defaultSelectionState.expandedProcessIds, expandedProcessIds],
  );
  const [highlightedCriticalPath, setHighlightedCriticalPath] = useState<TracePath | null>(null);
  const highlightedTracePaths = useMemo(
    () => (highlightedCriticalPath ? [highlightedCriticalPath] : EMPTY_TRACE_PATH_LIST),
    [highlightedCriticalPath],
  );
  const [comparisonVisualOverlay, setComparisonVisualOverlay] =
    useState<TraceComparisonVisualOverlay | null>(null);
  const traceEngineInputs = useMemo(
    () =>
      traceGraph
        ? {
            traceGraph,
            secondaryTraceGraph: smallMultiplesMode ? null : secondaryTraceGraph,
            comparisonOverlay: comparisonVisualOverlay,
            traceStyle,
            paths: highlightedTracePaths,
            settings,
            colorScheme,
            highlightedSpanRefs: highlightedSpanRefSet,
            selectedSpanRefs,
            selectionPolicy: traceSelectionPolicy,
            extendedSelectionMode,
            defaultExpandProcess: true,
            defaultExpandedProcessIds: resolvedExpandedProcessIds,
            defaultSelectedSpanRefs: defaultSelectionState.selectedSpanRefs ?? [],
            showCollapsedActivitySummary: true,
          }
        : null,
    [
      colorScheme,
      comparisonVisualOverlay,
      defaultSelectionState.selectedSpanRefs,
      extendedSelectionMode,
      highlightedSpanRefSet,
      highlightedTracePaths,
      resolvedExpandedProcessIds,
      selectedSpanRefs,
      secondaryTraceGraph,
      settings,
      smallMultiplesMode,
      traceGraph,
      traceSelectionPolicy,
      traceStyle,
    ],
  );
  const traceEngineRef = useRef<TraceEngine | null>(null);
  const deckTraceGraphRef = useRef<DeckTraceGraphHandle>(null);
  const comparisonControllerRef = useRef<TraceComparisonController | null>(null);
  const [comparisonController, setComparisonController] =
    useState<TraceComparisonController | null>(null);
  if (!traceEngineInputs) {
    traceEngineRef.current = null;
  } else if (!traceEngineRef.current) {
    traceEngineRef.current = new TraceEngine(traceEngineInputs);
  }
  const traceEngine = traceEngineRef.current;

  const [extensionTrackArrangement, setExtensionTrackArrangement] = useState<TraceTrackArrangement>(
    () => TRACE_MIDPOINT_GUIDE_ARRANGEMENTS[0]!.arrangement,
  );
  const [activeExtensionArrangementId, setActiveExtensionArrangementId] = useState<string | null>(
    TRACE_MIDPOINT_GUIDE_ARRANGEMENTS[0]!.id,
  );
  const traceMidpointGuideData = useMemo(() => {
    if (!traceGraph) {
      return null;
    }
    const { minTimeMs, maxTimeMs } = traceGraph.getTimeBounds();
    return prepareTraceMidpointGuide(minTimeMs, maxTimeMs);
  }, [traceGraph]);
  const traceMidpointGuideExtension = useMemo(
    () =>
      traceMidpointGuideData ? createTraceMidpointGuideExtension(traceMidpointGuideData) : null,
    [traceMidpointGuideData],
  );
  const traceViewerExtensionTheme = useMemo(
    () =>
      createTraceViewerExtensionTheme({
        mode: resolvedWidgetThemeMode,
        fontFamily: traceStyle.fontFamily,
      }),
    [resolvedWidgetThemeMode, traceStyle.fontFamily],
  );
  const traceViewerExtensionRegistry = useMemo<TraceViewerExtensionRegistry | null>(
    () =>
      traceMidpointGuideExtension
        ? createTraceViewerExtensionRegistry({
            extensions: [traceMidpointGuideExtension],
            theme: traceViewerExtensionTheme,
            arrangement: extensionTrackArrangement,
          })
        : null,
    [extensionTrackArrangement, traceMidpointGuideExtension, traceViewerExtensionTheme],
  );
  const reorderExtensionTracks = useCallback((trackOrder: string[]) => {
    setActiveExtensionArrangementId(null);
    setExtensionTrackArrangement((arrangement) => ({ ...arrangement, trackOrder }));
  }, []);
  const toggleExtensionTrackVisibility = useCallback((trackId: string) => {
    setActiveExtensionArrangementId(null);
    setExtensionTrackArrangement((arrangement) => ({
      ...arrangement,
      hiddenTrackIds: arrangement.hiddenTrackIds.includes(trackId)
        ? arrangement.hiddenTrackIds.filter((hiddenTrackId) => hiddenTrackId !== trackId)
        : [...arrangement.hiddenTrackIds, trackId],
    }));
  }, []);
  const toggleExtensionTrackCollapse = useCallback((trackId: string) => {
    setActiveExtensionArrangementId(null);
    setExtensionTrackArrangement((arrangement) => ({
      ...arrangement,
      collapsedTrackIds: arrangement.collapsedTrackIds.includes(trackId)
        ? arrangement.collapsedTrackIds.filter((collapsedTrackId) => collapsedTrackId !== trackId)
        : [...arrangement.collapsedTrackIds, trackId],
    }));
  }, []);
  const setAllExtensionTracksVisible = useCallback(
    (isVisible: boolean) => {
      setActiveExtensionArrangementId(null);
      setExtensionTrackArrangement((arrangement) => ({
        ...arrangement,
        hiddenTrackIds: isVisible
          ? []
          : (traceViewerExtensionRegistry?.trackState.arrangement.trackOrder ?? []),
      }));
    },
    [traceViewerExtensionRegistry],
  );
  const applyExtensionTrackArrangement = useCallback(
    (savedArrangement: TraceSavedTrackArrangementV1) => {
      const tracks = traceViewerExtensionRegistry?.trackState.tracks ?? [];
      setExtensionTrackArrangement(reconcileTraceSavedTrackArrangement(tracks, savedArrangement));
      setActiveExtensionArrangementId(savedArrangement.id);
    },
    [traceViewerExtensionRegistry],
  );
  const copyExtensionTrackArrangement = useCallback(async () => {
    const arrangement = traceViewerExtensionRegistry?.trackState.arrangement;
    if (!arrangement) {
      return;
    }
    const serialized = serializeTraceSavedTrackArrangement(
      createTraceSavedTrackArrangement({
        id: 'custom-guide-arrangement',
        label: 'Custom guide arrangement',
        arrangement,
      }),
    );
    if (!serialized) {
      return;
    }
    try {
      await navigator.clipboard.writeText(serialized);
    } catch (error) {
      console.error('Failed to copy traces.gl track arrangement', error);
    }
  }, [traceViewerExtensionRegistry]);
  const smallMultiplesViewerItems = useMemo<readonly TraceSmallMultiplesViewerItem[]>(() => {
    if (!smallMultiplesMode || !traceEngine) {
      return [];
    }
    const primarySnapshot = traceEngine.getSnapshot();
    return loadedSmallMultipleTraces.map((trace, index) => ({
      id: trace.id,
      label: trace.label,
      sourceKind: 'tracevis-demo',
      engine:
        index === 0
          ? traceEngine
          : createEmbeddedTraceEngine({
              traceGraph: trace.traceGraph,
              traceStyle: primarySnapshot.traceStyle,
              settings: primarySnapshot.settings,
              colorScheme: primarySnapshot.colorScheme,
            }),
    }));
  }, [loadedSmallMultipleTraces, smallMultiplesMode, traceEngine]);
  useEffect(() => {
    const primaryRole = loadedComparisonTraceRoles.primary;
    if (!traceGraph || !primaryRole) {
      comparisonControllerRef.current?.dispose();
      comparisonControllerRef.current = null;
      setComparisonController(null);
      return;
    }
    const comparisonRole = loadedComparisonTraceRoles.comparison;
    const traces = {
      primary: { id: primaryRole.id, label: primaryRole.label, traceGraph },
      comparison:
        secondaryTraceGraph && comparisonRole
          ? {
              id: comparisonRole.id,
              label: comparisonRole.label,
              traceGraph: secondaryTraceGraph,
            }
          : null,
    };
    const traceOffsetMs = visSettings.traceOffsetMs ?? 0;
    const traceScale = visSettings.traceScale ?? 1;
    let controller = comparisonControllerRef.current;
    if (!controller) {
      controller = new TraceComparisonController({
        ...traces,
        traceOffsetMs,
        traceScale,
        getViewportPort: () => deckTraceGraphRef.current,
      });
      comparisonControllerRef.current = controller;
      setComparisonController(controller);
      return;
    }

    const previousSnapshot = controller.getSnapshot();
    const identitiesChanged =
      previousSnapshot.primary.id !== primaryRole.id ||
      previousSnapshot.comparison?.id !== comparisonRole?.id;
    const synchronizedSnapshot = controller.syncTraces(traces);
    if (identitiesChanged) {
      if (
        traceOffsetMs !== synchronizedSnapshot.alignment.traceOffsetMs ||
        traceScale !== synchronizedSnapshot.alignment.traceScale
      ) {
        setVisSettings({
          traceOffsetMs: synchronizedSnapshot.alignment.traceOffsetMs,
          traceScale: synchronizedSnapshot.alignment.traceScale,
        });
      }
      return;
    }
    if (
      traceOffsetMs !== synchronizedSnapshot.alignment.traceOffsetMs ||
      traceScale !== synchronizedSnapshot.alignment.traceScale
    ) {
      controller.setTransform(traceOffsetMs, traceScale);
    }
  }, [
    loadedComparisonTraceRoles,
    secondaryTraceGraph,
    setVisSettings,
    traceGraph,
    visSettings.traceOffsetMs,
    visSettings.traceScale,
  ]);
  useEffect(
    () => () => {
      comparisonControllerRef.current?.dispose();
      comparisonControllerRef.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!comparisonController) {
      return;
    }
    if (selectedSpanRef == null) {
      comparisonController.clearSelection();
      return;
    }
    comparisonController.selectSpan('primary', selectedSpanRef);
  }, [comparisonController, selectedSpanRef]);
  const subscribeComparisonSnapshot = useCallback(
    (listener: () => void) =>
      comparisonController?.subscribe(() => listener()) ?? (() => undefined),
    [comparisonController],
  );
  const getComparisonSnapshot = useCallback(
    () => comparisonController?.getSnapshot() ?? null,
    [comparisonController],
  );
  const comparisonSnapshot = useSyncExternalStore(
    subscribeComparisonSnapshot,
    getComparisonSnapshot,
    getComparisonSnapshot,
  );
  const [comparisonAnalysis, setComparisonAnalysis] =
    useState<TraceComparisonAggregateAnalysis | null>(null);
  useEffect(() => {
    setComparisonAnalysis(null);
    setComparisonVisualOverlay(null);
  }, [comparisonController, secondaryTraceGraph, traceGraph]);
  useEffect(() => {
    setComparisonVisualOverlay(null);
  }, [selectedSpanRef]);
  const commitComparisonAlignment = useCallback(
    (snapshot: TraceComparisonControllerSnapshot) => {
      setVisSettings({
        traceOffsetMs: snapshot.alignment.traceOffsetMs,
        traceScale: snapshot.alignment.traceScale,
      });
    },
    [setVisSettings],
  );
  const alignComparisonStarts = useCallback(() => {
    if (comparisonController) {
      commitComparisonAlignment(comparisonController.alignStarts());
    }
  }, [commitComparisonAlignment, comparisonController]);
  const alignComparisonEnds = useCallback(() => {
    if (comparisonController) {
      commitComparisonAlignment(comparisonController.alignEnds());
    }
  }, [commitComparisonAlignment, comparisonController]);
  const alignComparisonBounds = useCallback(() => {
    if (comparisonController) {
      commitComparisonAlignment(comparisonController.alignBounds());
    }
  }, [commitComparisonAlignment, comparisonController]);
  const fitComparisonTrace = useCallback(() => {
    const comparison = comparisonController?.getSnapshot().comparison;
    if (!comparison || !comparisonController) {
      return;
    }
    comparisonController.fitTimeWindow('comparison', {
      startTimeMs: comparison.minTimeMs,
      endTimeMs: comparison.maxTimeMs,
    });
  }, [comparisonController]);
  const toggleComparisonSelectionLink = useCallback(() => {
    if (!comparisonController) {
      return;
    }
    const { linkSelectionBySpanId } = comparisonController.getSnapshot().selection;
    comparisonController.setLinkSelectionBySpanId(!linkSelectionBySpanId);
  }, [comparisonController]);
  const matchComparisonSelection = useCallback(() => {
    if (!comparisonController) {
      return;
    }
    const { selection } = comparisonController.getSnapshot();
    const source =
      selection.sourceRole === 'primary'
        ? selection.primary
        : selection.sourceRole === 'comparison'
          ? selection.comparison
          : null;
    if (!source || selection.sourceRole == null) {
      return;
    }
    const result = comparisonController.selectSpanWithMatchingAdapter(
      selection.sourceRole,
      source.spanRef,
      DEMO_COMPARISON_MATCHING_ADAPTER,
      { maxInspectedSpans: DEMO_COMPARISON_SCAN_LIMIT },
    );
    setComparisonVisualOverlay(result.visualOverlay);
  }, [comparisonController]);
  const analyzeComparison = useCallback(() => {
    if (!comparisonController) {
      return;
    }
    setComparisonAnalysis(
      comparisonController.buildAggregateAnalysis(DEMO_COMPARISON_MATCHING_ADAPTER, {
        maxInspectedSpansPerTrace: DEMO_COMPARISON_SCAN_LIMIT,
        maxGroups: DEMO_COMPARISON_GROUP_LIMIT,
      }),
    );
  }, [comparisonController]);
  const comparisonInspectorTabs = useMemo<readonly TraceSpanCardCustomTab[]>(() => {
    const pair = comparisonVisualOverlay?.pairs[0];
    if (!pair || pair.primary?.spanRef !== selectedSpanRef) {
      return [];
    }
    return [
      {
        id: 'comparison',
        label: 'Compare',
        insertBeforeTabId: 'timings',
        minimumBodyHeightPx: 160,
        content: (
          <TraceComparisonInspectorPanel
            comparison={pair}
            primaryLabel={comparisonSnapshot?.primary.label ?? 'Primary'}
            comparisonLabel={comparisonSnapshot?.comparison?.label ?? 'Comparison'}
          />
        ),
      },
    ];
  }, [comparisonSnapshot, comparisonVisualOverlay, selectedSpanRef]);
  const extensionInspectorTabs = useMemo<readonly TraceSpanCardCustomTab[]>(
    () =>
      traceViewerExtensionRegistry && selectedSpanRef != null
        ? resolveTraceViewerExtensionInspectorTabs(traceViewerExtensionRegistry, selectedSpanRef)
        : [],
    [selectedSpanRef, traceViewerExtensionRegistry],
  );
  const inspectorTabs = useMemo<readonly TraceSpanCardCustomTab[]>(
    () => [
      ...comparisonInspectorTabs,
      ...extensionInspectorTabs.map((tab) => ({ ...tab, insertBeforeTabId: undefined })),
    ],
    [comparisonInspectorTabs, extensionInspectorTabs],
  );
  const [dependencyTraversalController, setDependencyTraversalController] =
    useState<TraceDependencyTraversalController | null>(null);
  useEffect(() => {
    if (!traceEngine) {
      setDependencyTraversalController(null);
      return;
    }
    const controller = new TraceDependencyTraversalController({
      engine: traceEngine,
      maxDepth: 4,
      maxSpans: 64,
      maxDependencies: 128,
    });
    setDependencyTraversalController(controller);
    return () => controller.dispose();
  }, [traceEngine]);
  const [criticalPathController, setCriticalPathController] =
    useState<TraceCriticalPathController | null>(null);
  useEffect(() => {
    setHighlightedCriticalPath(null);
    if (!dependencyTraversalController) {
      setCriticalPathController(null);
      return;
    }
    const controller = new TraceCriticalPathController({
      traversalController: dependencyTraversalController,
    });
    setCriticalPathController(controller);
    return () => controller.dispose();
  }, [dependencyTraversalController]);
  const [dependencySummaryController, setDependencySummaryController] =
    useState<TraceDependencySummaryController | null>(null);
  useEffect(() => {
    if (!dependencyTraversalController) {
      setDependencySummaryController(null);
      return;
    }
    const controller = new TraceDependencySummaryController({
      traversalController: dependencyTraversalController,
    });
    setDependencySummaryController(controller);
    return () => controller.dispose();
  }, [dependencyTraversalController]);
  useEffect(() => {
    if (!criticalPathController) {
      return;
    }
    return criticalPathController.subscribe(() => {
      setHighlightedCriticalPath((currentPath) =>
        currentPath ? criticalPathController.getSnapshot().analysis.path : null,
      );
    });
  }, [criticalPathController]);
  const [focusedSpanRef, setFocusedSpanRef] = useState<SpanRef | null>(null);
  const [hasRestoredUrlFocus, setHasRestoredUrlFocus] = useState(!initialUrlState.focused);
  useLayoutEffect(() => {
    if (!traceEngine || !traceEngineInputs) {
      setFocusedSpanRef(null);
      return;
    }
    traceEngine.sync(traceEngineInputs);
    setFocusedSpanRef(traceEngine.getFocusedSpanRef());
  }, [traceEngine, traceEngineInputs]);
  useLayoutEffect(() => {
    if (!smallMultiplesMode || !traceEngine) {
      return;
    }
    const primarySnapshot = traceEngine.getSnapshot();
    for (const item of smallMultiplesViewerItems.slice(1)) {
      syncEmbeddedTraceEngine(item.engine, {
        traceGraph: item.engine.getSnapshot().primaryTraceGraph,
        traceStyle: primarySnapshot.traceStyle,
        settings: primarySnapshot.settings,
        colorScheme: primarySnapshot.colorScheme,
      });
    }
  }, [smallMultiplesMode, smallMultiplesViewerItems, traceEngine, traceEngineInputs]);
  const focusedSpan = useMemo(
    () =>
      traceGraph && focusedSpanRef != null
        ? getTraceSelectedSpanFromRef(traceGraph, focusedSpanRef)
        : null,
    [focusedSpanRef, traceGraph],
  );
  useEffect(() => {
    if (hasRestoredUrlFocus || !hasRestoredUrlSpanSelection || !traceEngine) {
      return;
    }
    if (selectedSpanRef !== null && traceEngine.getFocusedSpanRef() !== selectedSpanRef) {
      traceEngine.dispatch({ type: 'toggleFocusedSelection' });
      setFocusedSpanRef(traceEngine.getFocusedSpanRef());
    }
    setHasRestoredUrlFocus(true);
  }, [hasRestoredUrlFocus, hasRestoredUrlSpanSelection, selectedSpanRef, traceEngine]);
  const isSelectedSpanFocused =
    selectedSpanRef != null && focusedSpanRef != null && selectedSpanRef === focusedSpanRef;
  const focusedSpanBadgeStyle = useMemo(
    () =>
      traceGraph && focusedSpanRef != null
        ? getTraceSpanBadgeStyleForRef(traceGraph, focusedSpanRef, settings, colorScheme)
        : undefined,
    [colorScheme, focusedSpanRef, settings, traceGraph],
  );
  const toggleSelectedSpanFocus = useCallback(
    (_spanRef?: SpanRef) => {
      traceEngine?.dispatch({ type: 'toggleFocusedSelection' });
    },
    [traceEngine],
  );
  const toggleFocusStatus = useCallback(() => {
    traceEngine?.dispatch({
      type: focusedSpanRef == null ? 'toggleFocusedSelection' : 'clearFocusedSelection',
    });
  }, [focusedSpanRef, traceEngine]);
  const resetTraceView = useCallback(() => {
    deckTraceGraphRef.current?.resetView();
  }, []);
  const handleSearchFilterStateChange = useCallback(
    (state: TraceSearchFilterState) => {
      setHasLocalFilterOwnership(
        (ownedLocally) => state.filters.length > 0 && (ownedLocally || hasLocalTraceSource),
      );
      setTraceSearchFilterState(state);
    },
    [hasLocalTraceSource, setTraceSearchFilterState],
  );
  useEffect(() => {
    if (!traceEngine) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        isEditableKeyboardTarget(event.target) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      if (event.key.toLowerCase() === 'f' && (selectedSpanRef != null || focusedSpanRef != null)) {
        event.preventDefault();
        traceEngine.dispatch({
          type: focusedSpanRef == null ? 'toggleFocusedSelection' : 'clearFocusedSelection',
        });
      } else if (event.key === 'Escape' && focusedSpanRef != null) {
        event.preventDefault();
        traceEngine.dispatch({ type: 'clearFocusedSelection' });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [focusedSpanRef, selectedSpanRef, traceEngine]);
  const getEmbeddedViewportPort = useCallback(() => deckTraceGraphRef.current, []);
  const { controller: webMcpController, viewportWidget: webMcpViewportWidget } =
    useEmbeddedTraceController({
      engine: smallMultiplesMode ? null : traceEngine,
      sourceKind: 'tracevis-demo',
      getViewportPort: getEmbeddedViewportPort,
    });
  const [smallMultiplesPrimaryController, setSmallMultiplesPrimaryController] =
    useState<EmbeddedTraceController | null>(null);
  const activeWebMcpController = smallMultiplesMode
    ? smallMultiplesPrimaryController
    : webMcpController;
  const webMcpControllerRef = useRef<EmbeddedTraceController | null>(null);
  const openCodexTask = useCallback((intent: TracevisCodexLaunchIntent) => {
    const controller = webMcpControllerRef.current;
    if (!controller || typeof window === 'undefined') {
      return;
    }
    const launchUrl = buildTracevisCodexLaunchUrl({
      context: controller.getContext(),
      intent,
    });
    if (launchUrl) {
      window.open(launchUrl, '_self');
    }
  }, []);
  const openTraceInCodex = useCallback(() => openCodexTask('investigate-trace'), [openCodexTask]);
  const investigateSelectedSpanWithCodex = useCallback(
    () => openCodexTask('explain-selected-span'),
    [openCodexTask],
  );
  const webMcpAutomationFacade = useMemo(
    () =>
      createEmbeddedTraceAutomationFacade({
        getController: () => webMcpControllerRef.current,
        registerCommands: (manager) => {
          registerTracevisInvestigationAutomationCommands({
            manager,
            getController: () => webMcpControllerRef.current,
            startAnalysis: (options) =>
              roomStore
                .getState()
                .tracevis.startWhySlowAnalysis(webMcpControllerRef.current, options),
            getAnalysisStatus: (sessionId) =>
              roomStore.getState().tracevis.getWhySlowAnalysisStatus(sessionId),
          });
          registerTraceComparisonAutomationCommands({
            manager,
            getController: () => webMcpControllerRef.current,
            getComparisonSource: () => {
              const controller = comparisonControllerRef.current;
              return controller
                ? { controller, matchingAdapter: DEMO_COMPARISON_MATCHING_ADAPTER }
                : null;
            },
          });
        },
      }),
    [],
  );
  const visibleTimeWindowRef = useRef(initialUrlState.bookmark?.visibleTimeWindow ?? null);
  const visibleTimeWindowControllerRef = useRef<EmbeddedTraceController | null>(null);
  useLayoutEffect(() => {
    webMcpControllerRef.current = activeWebMcpController;
    return () => {
      if (webMcpControllerRef.current === activeWebMcpController) {
        webMcpControllerRef.current = null;
      }
    };
  }, [activeWebMcpController]);
  useEffect(() => {
    if (!activeWebMcpController) {
      return;
    }
    const isReplacementController =
      visibleTimeWindowControllerRef.current !== null &&
      visibleTimeWindowControllerRef.current !== activeWebMcpController;
    visibleTimeWindowControllerRef.current = activeWebMcpController;
    const currentContext = activeWebMcpController.getContext();
    observeWhySlowAnalysisContext(currentContext);
    if (visibleTimeWindowRef.current === null || isReplacementController) {
      visibleTimeWindowRef.current = currentContext.visibleTimeWindow;
    }
    if (visibleTimeWindowRef.current) {
      comparisonController?.observePrimaryVisibleTimeWindow(visibleTimeWindowRef.current);
    }
    return activeWebMcpController.subscribe((context) => {
      observeWhySlowAnalysisContext(context);
      visibleTimeWindowRef.current = context.visibleTimeWindow;
      comparisonController?.observePrimaryVisibleTimeWindow(context.visibleTimeWindow);
    });
  }, [activeWebMcpController, comparisonController, observeWhySlowAnalysisContext]);
  useEffect(
    () => installTracevisWebMcp({ facade: webMcpAutomationFacade }),
    [webMcpAutomationFacade],
  );
  const handleStartWhySlowAnalysis = useCallback(() => {
    startWhySlowAnalysis(activeWebMcpController);
  }, [activeWebMcpController, startWhySlowAnalysis]);
  const handleWhySlowAction = useCallback(
    (action: TraceAnalysisAction) => {
      void webMcpAutomationFacade.commands.execute(action.commandId, action.args);
    },
    [webMcpAutomationFacade],
  );
  const [hasRestoredUrlViewport, setHasRestoredUrlViewport] = useState(
    initialUrlState.bookmark?.visibleTimeWindow == null,
  );
  useEffect(() => {
    if (hasRestoredUrlViewport || !activeWebMcpController) {
      return;
    }
    const visibleTimeWindow = initialUrlState.bookmark?.visibleTimeWindow;
    if (!visibleTimeWindow) {
      return;
    }
    const result = activeWebMcpController.fitTimeWindow(
      visibleTimeWindow.startTimeMs,
      visibleTimeWindow.endTimeMs,
    );
    if (result.ok) {
      setHasRestoredUrlViewport(true);
    }
  }, [activeWebMcpController, hasRestoredUrlViewport, initialUrlState.bookmark]);
  const buildCurrentBookmark = useCallback((): TraceInvestigationBookmarkV1 => {
    const currentTrackOrder = traceGraph
      ? reconcileTraceProcessOrder(traceGraph.traceDataset.processes)
      : [];
    const canonicalTrackOrder = primaryTraceRuntimeSource
      ? reconcileTraceProcessOrder(primaryTraceRuntimeSource.traceDataset.processes)
      : [];
    const focusedSpanIndex =
      focusedSpanRef === null ? null : selectedSpanRefs.indexOf(focusedSpanRef);
    return {
      version: 1,
      selectedSpans: traceGraph
        ? selectedSpanRefs.flatMap((spanRef) => {
            const spanId = traceGraph.getSpanId(spanRef);
            return spanId === null
              ? []
              : [{ spanId, processRank: traceGraph.getRankNumBySpanRef(spanRef) }];
          })
        : [],
      focusedSpanIndex: focusedSpanIndex === 0 ? 0 : null,
      visibleTimeWindow: visibleTimeWindowRef.current,
      trackOrder: areScalarArraysEqual(currentTrackOrder, canonicalTrackOrder)
        ? []
        : currentTrackOrder,
      hiddenTrackIds: traceGraph?.traceViewSnapshot.hiddenProcessIds ?? [],
      searchFilters: searchFilterState.filters.map(({ query, searchScope, mode, enabled }) => ({
        query,
        searchScope,
        mode,
        enabled,
      })),
      isolatedSearchFilterIndex:
        searchFilterState.isolatedFilterId === null
          ? null
          : searchFilterState.filters.findIndex(
              (filter) => filter.id === searchFilterState.isolatedFilterId,
            ),
      settings: {
        inspectorPresentation: spanInspectorPresentation,
        theme: visSettings.widgetTheme,
        minDurationMs: visSettings.minBlockTimeMs,
      },
    };
  }, [
    focusedSpanRef,
    primaryTraceRuntimeSource,
    searchFilterState,
    selectedSpanRefs,
    spanInspectorPresentation,
    traceGraph,
    visSettings.minBlockTimeMs,
    visSettings.widgetTheme,
  ]);
  useDatasetPreset({
    traceId: primaryLoadedTrace?.id ?? null,
    engine: traceEngine,
    inputs: traceEngineInputs,
    viewer: deckTraceGraphRef,
    ready:
      hasRestoredUrlTrackArrangement &&
      hasHydratedUrlWorkspaceSettings &&
      hasRestoredUrlSpanSelection &&
      hasRestoredUrlFocus &&
      hasRestoredUrlViewport,
  });
  const buildCurrentBookmarkSearch = useCallback((): string | null => {
    if (typeof window === 'undefined') {
      return null;
    }
    if (keepTraceStateLocal || selectedDemoTraces.length === 0) {
      return buildTracevisDemoUiUrlSearch(window.location.search, {
        inspectorPresentation: spanInspectorPresentation,
        theme: visSettings.widgetTheme,
        minDurationMs: visSettings.minBlockTimeMs,
      });
    }
    const traceIds = selectedDemoTraces
      .filter((trace) => trace.source === 'example')
      .map((trace) => trace.traceId);
    if (!canShareTraceUrl) {
      // Keep the requested examples reloadable without carrying over the previous graph's bookmark.
      return buildTracevisDemoUrlSearch(window.location.search, {
        traceIds,
        spanId: null,
        processRank: null,
        focused: false,
        trackOrder: [],
        hiddenTrackIds: [],
        bookmark: null,
        inspectorPresentation: spanInspectorPresentation,
        theme: visSettings.widgetTheme,
        minDurationMs: visSettings.minBlockTimeMs,
      });
    }
    return buildTracevisDemoBookmarkUrlSearch(
      window.location.search,
      traceIds,
      buildCurrentBookmark(),
    );
  }, [
    buildCurrentBookmark,
    canShareTraceUrl,
    keepTraceStateLocal,
    selectedDemoTraces,
    spanInspectorPresentation,
    visSettings.minBlockTimeMs,
    visSettings.widgetTheme,
  ]);
  useEffect(() => {
    if (!pendingBundleImport || !traceGraph || !traceEngine || !primaryTraceRuntimeSource) {
      return;
    }
    const pendingComparisonSnapshot = comparisonController?.getSnapshot() ?? null;
    if (
      !areScalarArraysEqual(
        loadedSmallMultipleTraces.map(({ id }) => id),
        pendingBundleImport.traceIds,
      ) ||
      loadedComparisonTraceRoles.primary?.id !== pendingBundleImport.traceIds[0] ||
      (pendingBundleImport.traceIds[1] &&
        loadedComparisonTraceRoles.comparison?.id !== pendingBundleImport.traceIds[1]) ||
      (pendingBundleImport.bundle.comparison &&
        (pendingComparisonSnapshot?.primary.id !== pendingBundleImport.traceIds[0] ||
          pendingComparisonSnapshot.comparison?.id !== pendingBundleImport.traceIds[1]))
    ) {
      return;
    }

    const { bookmark, comparison } = pendingBundleImport.bundle;
    const restoredSearchState = createSearchFilterStateFromBookmark(bookmark);
    setTraceSearchFilterState(restoredSearchState);
    let restoredPrimary = traceGraph;
    updatePrimaryTraceRuntimeGraph((currentTraceGraph) => {
      const reorderedDataset = applyTraceDatasetProcessOrder(
        currentTraceGraph.traceDataset,
        bookmark.trackOrder,
      );
      const reorderedSnapshot = rebindTraceViewSnapshotDataset(
        currentTraceGraph.traceViewSnapshot,
        reorderedDataset,
      );
      restoredPrimary = new TraceGraph(
        { ...primaryTraceRuntimeSource, traceDataset: reorderedDataset },
        replaceTraceViewSnapshotHiddenProcessIds(reorderedSnapshot, bookmark.hiddenTrackIds),
      );
      return restoredPrimary;
    });

    const bookmarkedSpans =
      bookmark.focusedSpanIndex === null
        ? bookmark.selectedSpans
        : [
            bookmark.selectedSpans[bookmark.focusedSpanIndex]!,
            ...bookmark.selectedSpans.filter((_span, index) => index !== bookmark.focusedSpanIndex),
          ];
    const restoredSpanRefs = bookmarkedSpans.flatMap(({ spanId, processRank }) => {
      const spanRef = resolveTracevisDemoUrlSpanRef(
        restoredPrimary,
        spanId as TraceSpanId,
        processRank,
      );
      return spanRef === null ? [] : [spanRef];
    });
    setSelectedSpanRefs(restoredSpanRefs);
    setVisSettings({
      ...(bookmark.settings.theme === null ? {} : { widgetTheme: bookmark.settings.theme }),
      ...(bookmark.settings.minDurationMs === null
        ? {}
        : { minBlockTimeMs: bookmark.settings.minDurationMs }),
    });
    if (bookmark.settings.inspectorPresentation !== null) {
      setSpanInspectorPresentation(bookmark.settings.inspectorPresentation);
    }

    if (comparison && comparisonController) {
      comparisonController.setLinkSelectionBySpanId(comparison.linkSelectionBySpanId);
      const alignmentSnapshot =
        comparison.alignmentMode === 'starts'
          ? comparisonController.alignStarts()
          : comparison.alignmentMode === 'ends'
            ? comparisonController.alignEnds()
            : comparison.alignmentMode === 'bounds'
              ? comparisonController.alignBounds()
              : comparison.alignmentMode === 'anchors'
                ? comparisonController.alignAnchors(
                    comparison.anchors.map((anchor) => ({
                      primaryTimeMs: anchor.primaryTimeMs,
                      comparisonTimeMs: anchor.comparisonTimeMs,
                      ...(anchor.label === null ? {} : { label: anchor.label }),
                    })),
                    comparison.traceScale,
                  )
                : comparisonController.setTransform(
                    comparison.traceOffsetMs,
                    comparison.traceScale,
                  );
      setVisSettings({
        traceOffsetMs: alignmentSnapshot.alignment.traceOffsetMs,
        traceScale: alignmentSnapshot.alignment.traceScale,
      });
    }

    setPendingBundleViewRestore({
      bookmark,
      selectedSpanRefs: restoredSpanRefs,
      generation: pendingBundleImport.generation,
    });
    setPendingBundleImport(null);
    setError('Investigation bundle', null);
  }, [
    comparisonController,
    loadedComparisonTraceRoles,
    loadedSmallMultipleTraces,
    pendingBundleImport,
    primaryTraceRuntimeSource,
    setError,
    setSelectedSpanRefs,
    setSpanInspectorPresentation,
    setTraceSearchFilterState,
    setVisSettings,
    traceEngine,
    traceGraph,
    updatePrimaryTraceRuntimeGraph,
  ]);
  useEffect(() => {
    if (
      !pendingBundleViewRestore ||
      !traceEngine ||
      (pendingBundleViewRestore.bookmark.visibleTimeWindow && !activeWebMcpController)
    ) {
      return;
    }
    let animationFrame = 0;
    const restoreTimeout = setTimeout(() => {
      animationFrame = requestAnimationFrame(() => {
        if (bundleImportGenerationRef.current !== pendingBundleViewRestore.generation) {
          return;
        }
        const { bookmark, selectedSpanRefs: restoredSpanRefs } = pendingBundleViewRestore;
        if (bookmark.visibleTimeWindow) {
          activeWebMcpController!.fitTimeWindow(
            bookmark.visibleTimeWindow.startTimeMs,
            bookmark.visibleTimeWindow.endTimeMs,
          );
        }
        traceEngine.dispatch({ type: 'clearFocusedSelection' });
        if (bookmark.focusedSpanIndex !== null && restoredSpanRefs.length > 0) {
          traceEngine.dispatch({ type: 'toggleFocusedSelection' });
        }
        setPendingBundleViewRestore(null);
      });
    }, 100);
    return () => {
      clearTimeout(restoreTimeout);
      cancelAnimationFrame(animationFrame);
    };
  }, [activeWebMcpController, pendingBundleViewRestore, traceEngine]);
  const copyInvestigationLink = useCallback(async () => {
    if (!canShareTraceUrl) {
      return;
    }
    const nextSearch = buildCurrentBookmarkSearch();
    if (nextSearch === null || typeof window === 'undefined') {
      return;
    }
    const url = new URL(window.location.href);
    url.search = nextSearch;
    try {
      await navigator.clipboard.writeText(url.toString());
    } catch (error) {
      console.error('Failed to copy traces.gl investigation link', error);
    }
  }, [buildCurrentBookmarkSearch, canShareTraceUrl]);
  const exportInvestigationBundle = useCallback(() => {
    const bundle = createTracevisDemoInvestigationBundle({
      traces: selectedDemoTraces,
      bookmark: buildCurrentBookmark(),
      comparison: comparisonSnapshot,
    });
    const serializedBundle = bundle ? serializeTraceInvestigationBundle(bundle) : null;
    if (!serializedBundle) {
      setError('Investigation bundle', new Error('The current workspace cannot be exported.'));
      return;
    }
    downloadTextFile(serializedBundle, 'tracevis-investigation.tracevis.json', 'application/json');
    setError('Investigation bundle', null);
  }, [buildCurrentBookmark, comparisonSnapshot, selectedDemoTraces, setError]);
  const importInvestigationBundle = useCallback(
    async (file: File) => {
      const generation = ++bundleImportGenerationRef.current;
      try {
        if (file.size > MAX_TRACE_INVESTIGATION_BUNDLE_BYTES) {
          throw new Error('Investigation bundles must be 64 KiB or smaller.');
        }
        const serializedBundle = await file.text();
        if (bundleImportGenerationRef.current !== generation) {
          return;
        }
        const bundle = parseTraceInvestigationBundle(serializedBundle);
        if (!bundle) {
          throw new Error('This is not a valid version-one traces.gl investigation bundle.');
        }
        const availableExampleTraceIds = new Set(
          TRACEVIS_EXAMPLE_TRACES.map((example) => example.traceId),
        );
        const resolution = resolveTracevisDemoInvestigationBundle(bundle, availableExampleTraceIds);
        if (!resolution.ok) {
          throw new Error(resolution.error);
        }
        setPreferredTraceOrder(resolution.traceIds);
        setUploadedTraceSelectionMap({});
        setExampleTraceSelectionMap(
          Object.fromEntries(resolution.traceIds.map((traceId) => [traceId, true])),
        );
        setPendingBundleImport({ bundle, traceIds: resolution.traceIds, generation });
        setError('Investigation bundle', null);
      } catch (error) {
        if (bundleImportGenerationRef.current !== generation) {
          return;
        }
        setError('Investigation bundle', error);
      }
    },
    [setError, setExampleTraceSelectionMap, setUploadedTraceSelectionMap],
  );
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      (!keepTraceStateLocal &&
        (!hasHydratedUrlTraceSelection ||
          !hasHydratedUrlWorkspaceSettings ||
          !hasRestoredUrlTrackArrangement ||
          !hasRestoredUrlSpanSelection ||
          !hasRestoredUrlInspectorPresentation ||
          !hasRestoredUrlFocus ||
          !hasRestoredUrlViewport))
    ) {
      return;
    }
    const nextSearch = buildCurrentBookmarkSearch();
    if (nextSearch === null) {
      return;
    }
    if (nextSearch === window.location.search) {
      return;
    }
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${nextSearch}${window.location.hash}`,
    );
    if (window.parent !== window) {
      window.parent.postMessage(
        { type: 'tracevis-demo-url-state', search: nextSearch },
        window.location.origin,
      );
    }
  }, [
    buildCurrentBookmarkSearch,
    hasHydratedUrlTraceSelection,
    hasHydratedUrlWorkspaceSettings,
    hasRestoredUrlFocus,
    hasRestoredUrlInspectorPresentation,
    hasRestoredUrlSpanSelection,
    hasRestoredUrlTrackArrangement,
    hasRestoredUrlViewport,
    keepTraceStateLocal,
  ]);
  const handleTraceEngineUpdate = useCallback(
    (update: TraceEngineUpdate) => {
      setFocusedSpanRef(traceEngine?.getFocusedSpanRef() ?? null);
      if (update.reason === 'sync') {
        return;
      }
      if (
        update.expandedProcessIdsChanged &&
        !areScalarArraysEqual(expandedProcessIds, update.serializedExpandedProcessIds)
      ) {
        setExpandedProcessIds([...update.serializedExpandedProcessIds]);
      }
      if (!update.selectionChanged) {
        return;
      }
      if (!areScalarArraysEqual(update.selectedSpanRefs, selectedSpanRefs)) {
        setSelectedSpanRefs([...update.selectedSpanRefs]);
      }
      const primarySpanRef = update.selectedSpanRefs[0] ?? null;
      const primarySpan = update.selectedSpans[0]?.span ?? null;
      if (traceGraph && primarySpan && primarySpanRef != null) {
        const breadcrumbEntry: TraceBreadcrumbEntry = {
          spanRef: primarySpanRef,
          spanName: primarySpan.name,
          spanKeywords: primarySpan.keywords,
          ...getTraceBreadcrumbStyle(traceGraph, primarySpanRef, settings, colorScheme),
        };
        pushBreadcrumb(breadcrumbEntry);
      }
    },
    [
      colorScheme,
      expandedProcessIds,
      pushBreadcrumb,
      selectedSpanRefs,
      setExpandedProcessIds,
      setSelectedSpanRefs,
      settings,
      traceGraph,
      traceEngine,
    ],
  );
  useEffect(() => {
    if (!traceEngine) {
      return;
    }
    return traceEngine.subscribe(handleTraceEngineUpdate);
  }, [handleTraceEngineUpdate, traceEngine]);

  /** Applies presentation-only process order while retaining the original Arrow store and refs. */
  const handleTrackOrderChange = useCallback(
    (trackIds: string[]) => {
      updatePrimaryTraceRuntimeGraph((currentTraceGraph) => {
        const runtimeSource = primaryTraceRuntimeSource;
        if (!runtimeSource) {
          return currentTraceGraph;
        }

        const reorderedDataset = applyTraceDatasetProcessOrder(
          currentTraceGraph.traceDataset,
          trackIds,
        );
        if (reorderedDataset === currentTraceGraph.traceDataset) {
          return currentTraceGraph;
        }

        return new TraceGraph(
          { ...runtimeSource, traceDataset: reorderedDataset },
          rebindTraceViewSnapshotDataset(currentTraceGraph.traceViewSnapshot, reorderedDataset),
        );
      });
    },
    [primaryTraceRuntimeSource, updatePrimaryTraceRuntimeGraph],
  );

  /** Applies a canvas drag reorder using the same hierarchy-aware process ordering path. */
  const handleMoveProcess = useCallback(
    (sourceProcessId: string, targetProcessId: string) => {
      updatePrimaryTraceRuntimeGraph((currentTraceGraph) => {
        const runtimeSource = primaryTraceRuntimeSource;
        if (!runtimeSource) {
          return currentTraceGraph;
        }
        const reorderedProcessIds = moveTraceProcessOrder(
          currentTraceGraph.traceDataset.processes,
          [],
          sourceProcessId,
          targetProcessId,
        );
        const reorderedDataset = applyTraceDatasetProcessOrder(
          currentTraceGraph.traceDataset,
          reorderedProcessIds,
        );
        if (reorderedDataset === currentTraceGraph.traceDataset) {
          return currentTraceGraph;
        }
        return new TraceGraph(
          { ...runtimeSource, traceDataset: reorderedDataset },
          rebindTraceViewSnapshotDataset(currentTraceGraph.traceViewSnapshot, reorderedDataset),
        );
      });
    },
    [primaryTraceRuntimeSource, updatePrimaryTraceRuntimeGraph],
  );

  /** Toggles one process in the graph-owned visibility snapshot without unloading its span rows. */
  const handleToggleTrackVisibility = useCallback(
    (trackId: string) => {
      updatePrimaryTraceRuntimeGraph((currentTraceGraph) => {
        const hiddenProcessIds = currentTraceGraph.traceViewSnapshot.hiddenProcessIds;
        const nextHiddenProcessIds = hiddenProcessIds.includes(trackId)
          ? hiddenProcessIds.filter((hiddenProcessId) => hiddenProcessId !== trackId)
          : [...hiddenProcessIds, trackId];

        return currentTraceGraph.withTraceViewSnapshot(
          replaceTraceViewSnapshotHiddenProcessIds(
            currentTraceGraph.traceViewSnapshot,
            nextHiddenProcessIds,
          ),
        );
      });
    },
    [updatePrimaryTraceRuntimeGraph],
  );

  // The legend and track manager share the graph-owned visibility snapshot. Explicit
  // show/hide actions are idempotent, including clicks from an already-open menu.
  const handleSetProcessVisible = useCallback(
    (processId: string, visible: boolean) => {
      updatePrimaryTraceRuntimeGraph((graph) => {
        const hidden = graph.traceViewSnapshot.hiddenProcessIds;
        if (
          hidden.includes(processId) === !visible ||
          !graph.processes.some((process) => process.processId === processId)
        ) {
          return graph;
        }
        return graph.withTraceViewSnapshot(
          replaceTraceViewSnapshotHiddenProcessIds(
            graph.traceViewSnapshot,
            visible ? hidden.filter((id) => id !== processId) : [...hidden, processId],
          ),
        );
      });
    },
    [updatePrimaryTraceRuntimeGraph],
  );
  const handleHideProcess = useCallback(
    (processId: string) => handleSetProcessVisible(processId, false),
    [handleSetProcessVisible],
  );
  const handleShowProcess = useCallback(
    (processId: string) => handleSetProcessVisible(processId, true),
    [handleSetProcessVisible],
  );
  const processVisibility = useMemo(
    () =>
      traceGraph
        ? {
            processes: traceGraph.processes,
            hiddenProcessIds: traceGraph.traceViewSnapshot.hiddenProcessIds,
            onShowProcess: handleShowProcess,
          }
        : undefined,
    [traceGraph, handleShowProcess],
  );

  /** Changes every process's visibility while leaving canonical process and Arrow owners intact. */
  const handleSetAllTracksVisible = useCallback(
    (isVisible: boolean) => {
      updatePrimaryTraceRuntimeGraph((currentTraceGraph) => {
        const hiddenProcessIds = isVisible
          ? []
          : currentTraceGraph.processes.map((process) => process.processId);

        return currentTraceGraph.withTraceViewSnapshot(
          replaceTraceViewSnapshotHiddenProcessIds(
            currentTraceGraph.traceViewSnapshot,
            hiddenProcessIds,
          ),
        );
      });
    },
    [updatePrimaryTraceRuntimeGraph],
  );

  const { breadcrumb, activeIndex, goToBreadcrumb } = useBreadcrumbState();
  const zoomToSpanRef = useCallback(
    (spanRef: SpanRef) => imperativeDeckController.zoomToSpanRef(spanRef),
    [],
  );
  const streamNavigation: ThreadNavigation | null = useMemo(() => {
    if (!traceGraph || selectedSpanRefs[0] == null) {
      return null;
    }
    return getThreadNavigation(selectedSpanRefs[0], traceGraph);
  }, [traceGraph, selectedSpanRefs]);
  const sameNameNavigation = useMemo(() => {
    if (!traceGraph || selectedSpanRefs[0] == null) {
      return null;
    }
    return getSameNameNavigation(selectedSpanRefs[0], traceGraph);
  }, [traceGraph, selectedSpanRefs]);
  const [selectedInspectorNavigationScopeId, setSelectedInspectorNavigationScopeId] = useState<
    TraceSpanInspectorNavigationScope['id'] | null
  >(null);
  const inspectorNavigationScopes = useMemo<TraceSpanInspectorNavigationScope[]>(() => {
    const scopes: TraceSpanInspectorNavigationScope[] = [];
    if (streamNavigation?.positionLabel) {
      scopes.push({
        id: 'stream',
        label: 'Stream',
        description: `Spans in ${streamNavigation.streamName ?? 'the selected stream'}`,
        positionLabel: streamNavigation.positionLabel,
        previousSpanRef: streamNavigation.previousSpanRef,
        nextSpanRef: streamNavigation.nextSpanRef,
      });
    }
    if (sameNameNavigation?.positionLabel) {
      scopes.push({
        id: 'same-name',
        label: 'Same name',
        description: 'Spans with the same exact name',
        positionLabel: sameNameNavigation.positionLabel,
        previousSpanRef: sameNameNavigation.previousSpanRef,
        nextSpanRef: sameNameNavigation.nextSpanRef,
      });
    }
    return scopes;
  }, [sameNameNavigation, streamNavigation]);
  const selectedSpanFilterNavigation = useMemo(() => {
    if (!traceGraph || selectedSpanRef == null || !selectedSpan?.isFiltered) {
      return null;
    }
    return traceGraph.getTraceSpanFilterNavigation(selectedSpanRef);
  }, [selectedSpan?.isFiltered, selectedSpanRef, traceGraph]);
  const navigateToSpanRef = useCallback(
    (targetSpanRef: SpanRef | null) => {
      if (!traceGraph || targetSpanRef == null) {
        return;
      }

      const targetSpan = getTraceSelectedSpanFromRef(traceGraph, targetSpanRef);
      if (!targetSpan) {
        return;
      }

      pushBreadcrumb({
        spanRef: targetSpanRef,
        spanName: targetSpan.name,
        spanKeywords: targetSpan.keywords,
        ...getTraceBreadcrumbStyle(traceGraph, targetSpanRef, settings, colorScheme),
      });
      setSelectedSpanRefs([targetSpanRef]);
      deckTraceGraphRef.current?.zoomToSpanRef(targetSpanRef);
    },
    [colorScheme, pushBreadcrumb, setSelectedSpanRefs, settings, traceGraph],
  );
  /** Selects a tree row only when it remains visible in the current graph projection. */
  const selectSpanTreeSpanRef = useCallback(
    (targetSpanRef: SpanRef) => {
      if (traceGraph?.isSpanVisible(targetSpanRef)) {
        setSelectedSpanRefs([targetSpanRef]);
      }
    },
    [setSelectedSpanRefs, traceGraph],
  );
  /** Frames one tree row using the existing imperative timeline controller. */
  const zoomToSpanTreeSpanRef = useCallback((targetSpanRef: SpanRef) => {
    deckTraceGraphRef.current?.zoomToSpanRef(targetSpanRef);
  }, []);
  /** Toggles the pane and initializes an empty tree from the current timeline selection. */
  const handleSpanTreeOpenChange = useCallback(
    (open: boolean) => {
      setSpanTreeOpen(open);
      if (
        open &&
        spanTreeController &&
        selectedSpanRef != null &&
        spanTreeController.getSnapshot().state.rootSpanRef == null
      ) {
        spanTreeController.dispatch({ type: 'set-root', spanRef: selectedSpanRef });
      }
    },
    [selectedSpanRef, spanTreeController],
  );
  /** Opens the tree pane with the exact inspector span as its root. */
  const openInspectorSpanTree = useCallback(
    (spanRef: SpanRef) => {
      if (!spanTreeController) {
        return;
      }
      spanTreeController.dispatch({ type: 'set-root', spanRef });
      setSpanTreeOpen(true);
    },
    [spanTreeController],
  );

  const handleSettingsWidgetChange = useCallback(
    (nextPanelSettings: Record<string, unknown>) => {
      const updates = getVisSettingsUpdatesFromPanelState(visSettings, nextPanelSettings, {
        traceColorSchemeId: traceColorSchemes.map((scheme) => scheme.id),
      });
      if (Object.keys(updates).length === 0) {
        return;
      }
      setVisSettings(updates);
    },
    [setVisSettings, traceColorSchemes, visSettings],
  );

  const settingsConfig = useMemo(
    () => ({
      label: 'Visualization settings',
      placement: 'top-right' as const,
      visualizationSchema: getVisSettingsSchema(traceColorSchemes),
      showStudioSettingsWidget: false,
      settings: toVisSettingsState(visSettings),
      onSettingsChange: handleSettingsWidgetChange,
    }),
    [handleSettingsWidgetChange, traceColorSchemes, visSettings],
  );
  const studioSettingsWidget = useMemo(() => {
    return createStudioSettingsWidget({
      id: 'tracevis-studio-settings',
      title: 'Visualization settings',
      triggerLabel: 'Visualization settings',
      placement: 'top-right',
      schema: getVisSettingsSchema(traceColorSchemes),
      settings: toVisSettingsState(visSettings),
      onSettingsChange: handleSettingsWidgetChange,
      hideTrigger: true,
    });
  }, [handleSettingsWidgetChange, traceColorSchemes, visSettings]);
  const deckWidgetTheme = useMemo(
    () => (resolvedWidgetThemeMode === 'dark' ? DarkTheme : LightTheme),
    [resolvedWidgetThemeMode],
  );
  const handleThemeModeChange = useCallback(
    (themeMode: 'light' | 'dark') => setVisSettings({ widgetTheme: themeMode }),
    [setVisSettings],
  );
  const themeWidget = useMemo(() => {
    return new ThemeWidget({
      id: 'tracevis-theme',
      placement: 'top-right',
      themeMode: resolvedWidgetThemeMode,
      lightModeTheme: LightTheme,
      darkModeTheme: DarkTheme,
      lightModeLabel: 'Light theme',
      darkModeLabel: 'Dark theme',
      onThemeModeChange: handleThemeModeChange,
    });
  }, [handleThemeModeChange, resolvedWidgetThemeMode]);
  const openSqlAnalysis = useCallback(() => setSqlPanelOpen(true), []);
  const openDemoApplication = useCallback((applicationId: 'embedded-viewer' | 'live-stream') => {
    if (window.parent !== window) {
      const parentOrigin = document.referrer
        ? new URL(document.referrer).origin
        : window.location.origin;
      window.parent.postMessage(
        { type: 'tracevis-demo-select-application', applicationId },
        parentOrigin,
      );
      return;
    }

    const nextUrl = new URL(window.location.href);
    nextUrl.search = `?app=${encodeURIComponent(applicationId)}`;
    window.location.assign(nextUrl.toString());
  }, []);
  // Mount the Preact catalog once into the persistent application sidebar and unmount it cleanly.
  useEffect(() => {
    if (!traceCatalogContainer) {
      return;
    }
    return mountTraceCatalogPanel(traceCatalogContainer, {
      store: roomStore,
      onTrackManagerContainerChange: setTrackManagerContainer,
      onSidebarActionsContainerChange: setSidebarActionsContainer,
      onExtensionManagerContainerChange: setExtensionManagerContainer,
      onExampleWorkspaceSelect: setPreferredTraceOrder,
      onOpenSqlAnalysis: openSqlAnalysis,
      onDemoApplicationSelect: openDemoApplication,
    });
  }, [openDemoApplication, openSqlAnalysis, setPreferredTraceOrder, traceCatalogContainer]);
  const emptyDeckWidgets = useMemo(
    () => [themeWidget, studioSettingsWidget],
    [studioSettingsWidget, themeWidget],
  );
  const colorLegendPayload = useMemo(
    () =>
      traceGraph
        ? createTracevisColorLegendPayload({
            colorScheme,
            processes: traceGraph.traceDataset.processes,
          })
        : null,
    [colorScheme, traceGraph],
  );
  const colorLegendWidget = useMemo(
    () =>
      colorLegendPayload
        ? new ColorLegendWidget({
            id: TRACEVIS_COLOR_LEGEND_WIDGET_ID,
            payload: colorLegendPayload,
            viewId: 'main',
          })
        : null,
    [colorLegendPayload],
  );
  const traceDeckWidgets = useMemo(
    () => [
      themeWidget,
      studioSettingsWidget,
      ...(colorLegendWidget ? [colorLegendWidget] : []),
      ...(webMcpViewportWidget ? [webMcpViewportWidget] : []),
    ],
    [colorLegendWidget, studioSettingsWidget, themeWidget, webMcpViewportWidget],
  );
  const smallMultiplesPrimaryWidgets = useMemo(
    () => [
      themeWidget,
      studioSettingsWidget,
      ...(colorLegendWidget ? [colorLegendWidget] : []),
      ...(webMcpViewportWidget ? [webMcpViewportWidget] : []),
    ],
    [colorLegendWidget, studioSettingsWidget, themeWidget, webMcpViewportWidget],
  );
  const handleProcessInfoClick = useCallback(
    (_processId: string, processInfo?: TraceProcessInfo) => {
      console.log('PROCESS INFO CLICK', processInfo);
    },
    [],
  );
  const [traceMemoryReportProvider, setTraceMemoryReportProvider] = useState<
    (() => DeckTraceGraphMemoryReport) | null
  >(null);
  const [traceFilterSummaryProvider, setTraceFilterSummaryProvider] =
    useState<DeckTraceGraphFilterSummaryProvider | null>(null);
  const handleTraceMemoryReportProviderChange = useCallback(
    (provider: (() => DeckTraceGraphMemoryReport) | null) => {
      setTraceMemoryReportProvider(() => provider);
    },
    [],
  );
  const handleTraceFilterSummaryProviderChange = useCallback(
    (provider: DeckTraceGraphFilterSummaryProvider | null) => {
      setTraceFilterSummaryProvider(provider);
    },
    [],
  );
  const deckTraceGraphReactConfig = useMemo(
    () => ({
      processInfoMap: EMPTY_PROCESS_INFO_MAP,
      extensionRegistry: traceViewerExtensionRegistry ?? undefined,
      getJSONForTraceObject: getTraceObjectJSON,
      onTimeRangeSelectionChange: setSelectedTimeRange,
      onProcessInfoClick: handleProcessInfoClick,
      onMoveProcess: handleMoveProcess,
      onHideProcess: handleHideProcess,
      processVisibility,
      onTraceFilterSummaryProviderChange: handleTraceFilterSummaryProviderChange,
      onTraceMemoryReportProviderChange: handleTraceMemoryReportProviderChange,
      keyboardShortcuts: TRACEVIS_SHORTCUTS,
      hideHelpWidgetTrigger: true,
      omniBoxAnchorElement,
      omniBoxWidgetTheme: TRACEVIS_HEADER_OMNI_BOX_THEME,
      settingsConfig,
      deckWidgetTheme,
      visualizationTheme:
        resolvedWidgetThemeMode === 'dark'
          ? DARK_TRACE_VISUALIZATION_THEME
          : LIGHT_TRACE_VISUALIZATION_THEME,
      controlWidgetPlacement: 'top-right' as const,
      showDefaultWidgets: true,
      widgets: traceDeckWidgets,
      traceSpanCardOptions: {
        showCrossProcessDependencies: false,
        showHoverDependencyTable: false,
        renderSpanHeaderBadge: ({
          spanRef,
          traceGraph,
        }: {
          spanRef: SpanRef;
          traceGraph: Readonly<TraceGraph>;
        }) => {
          const activity = getActivityTraceTypeForRef(traceGraph, spanRef);
          if (!activity) {
            return null;
          }
          const [red, green, blue] = ACTIVITY_TRACE_COLORS[activity];
          const color = `rgb(${red} ${green} ${blue})`;
          return (
            <span
              className="my-0 inline-flex h-5 box-border shrink-0 items-center rounded border px-1.5 py-0 text-xs font-medium leading-5"
              data-testid="trace-span-activity-badge"
              style={{
                border: `1px solid ${color}`,
                color,
                backgroundColor: `rgb(${red} ${green} ${blue} / 30%)`,
              }}
            >
              {ACTIVITY_TRACE_LABELS[activity]}
            </span>
          );
        },
      },
    }),
    [
      deckWidgetTheme,
      getTraceObjectJSON,
      handleProcessInfoClick,
      handleMoveProcess,
      handleHideProcess,
      processVisibility,
      handleTraceFilterSummaryProviderChange,
      handleTraceMemoryReportProviderChange,
      omniBoxAnchorElement,
      resolvedWidgetThemeMode,
      setSelectedTimeRange,
      settingsConfig,
      traceViewerExtensionRegistry,
      traceDeckWidgets,
    ],
  );
  const smallMultiplesReactConfig = useMemo(
    () => ({
      deckWidgetTheme,
      hideHelpWidgetTrigger: true,
    }),
    [deckWidgetTheme],
  );
  const smallMultiplesPrimaryReactConfig = useMemo(
    () => ({
      ...smallMultiplesReactConfig,
      widgets: smallMultiplesPrimaryWidgets,
    }),
    [smallMultiplesPrimaryWidgets, smallMultiplesReactConfig],
  );

  return (
    <div className="flex h-full w-full min-h-0 flex-col overflow-hidden">
      <div className="flex flex-col items-center justify-center w-full px-4">
        <div className="text-sm">
          {Object.entries(errorMap).map(([name, error]) => (
            <WithTooltip className="bg-red-100" tooltip={<ErrorMessage error={error} />} key={name}>
              <DismissibleBadge className="text-red-500" variant="destructive">
                ❌ {name}
              </DismissibleBadge>
            </WithTooltip>
          ))}
          {traceSelectionOverflowCount > 0 && (
            <DismissibleBadge className="mt-2 bg-yellow-100 text-yellow-800" variant="default">
              Showing the first {MAX_TRACE_SMALL_MULTIPLES} selected traces. Deselect{' '}
              {traceSelectionOverflowCount} extra{' '}
              {traceSelectionOverflowCount === 1 ? 'selection' : 'selections'} to change the grid.
            </DismissibleBadge>
          )}
        </div>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {traceGraph && traceEngine && trackManagerContainer && !smallMultiplesMode
          ? createPortal(
              <TracevisTrackManagerSection
                section="tracks"
                deckWidgetTheme={deckWidgetTheme}
                engine={traceEngine}
                onTrackOrderChange={handleTrackOrderChange}
                onToggleTrackVisibility={handleToggleTrackVisibility}
                onSetAllTracksVisible={handleSetAllTracksVisible}
                extensionRegistry={traceViewerExtensionRegistry}
                extensionArrangements={TRACE_MIDPOINT_GUIDE_ARRANGEMENTS}
                activeExtensionArrangementId={activeExtensionArrangementId}
                onApplyExtensionArrangement={applyExtensionTrackArrangement}
                onCopyExtensionArrangement={copyExtensionTrackArrangement}
                onExtensionTrackOrderChange={reorderExtensionTracks}
                onToggleExtensionTrackVisibility={toggleExtensionTrackVisibility}
                onToggleExtensionTrackCollapse={toggleExtensionTrackCollapse}
                onSetAllExtensionTracksVisible={setAllExtensionTracksVisible}
                themeMode={resolvedWidgetThemeMode}
              />,
              trackManagerContainer,
            )
          : null}
        {traceGraph && traceEngine && extensionManagerContainer && !smallMultiplesMode
          ? createPortal(
              <TracevisTrackManagerSection
                section="extensions"
                deckWidgetTheme={deckWidgetTheme}
                engine={traceEngine}
                onTrackOrderChange={handleTrackOrderChange}
                onToggleTrackVisibility={handleToggleTrackVisibility}
                onSetAllTracksVisible={handleSetAllTracksVisible}
                extensionRegistry={traceViewerExtensionRegistry}
                extensionArrangements={TRACE_MIDPOINT_GUIDE_ARRANGEMENTS}
                activeExtensionArrangementId={activeExtensionArrangementId}
                onApplyExtensionArrangement={applyExtensionTrackArrangement}
                onCopyExtensionArrangement={copyExtensionTrackArrangement}
                onExtensionTrackOrderChange={reorderExtensionTracks}
                onToggleExtensionTrackVisibility={toggleExtensionTrackVisibility}
                onToggleExtensionTrackCollapse={toggleExtensionTrackCollapse}
                onSetAllExtensionTracksVisible={setAllExtensionTracksVisible}
                themeMode={resolvedWidgetThemeMode}
              />,
              extensionManagerContainer,
            )
          : null}
        <TracevisWorkspaceLayout
          onInspectorContainerChange={setInspectorLayoutElement}
          sidebarActionsContainer={sidebarActionsContainer}
          onSqlPanelOpenChange={handleSqlPanelOpenChange}
          sidebar={<div ref={setTraceCatalogContainer} data-testid="trace-catalog-content" />}
          headerActions={
            <>
              {linkPrivacyMessage ? (
                <WithTooltip tooltip={linkPrivacyMessage}>
                  <span
                    aria-label={linkPrivacyMessage}
                    className="px-2 text-xs text-muted-foreground"
                    tabIndex={0}
                  >
                    Link sharing off
                  </span>
                </WithTooltip>
              ) : null}
              <TracevisHeaderActions
                traceAvailable={Boolean(traceGraph)}
                themeMode={resolvedWidgetThemeMode}
                onCopyInvestigationLink={
                  smallMultiplesMode || !canShareTraceUrl ? undefined : copyInvestigationLink
                }
                onOpenInCodex={smallMultiplesMode ? undefined : openTraceInCodex}
                onExportInvestigationBundle={exportInvestigationBundle}
                onImportInvestigationBundle={importInvestigationBundle}
                onThemeModeChange={handleThemeModeChange}
              />
            </>
          }
          headerSearch={
            smallMultiplesMode ? null : (
              <TracevisHeaderSearch
                omniBoxAnchorRef={setOmniBoxAnchorElement}
                searchFilterState={searchFilterState}
                traceAvailable={Boolean(traceGraph)}
                onSearchFilterStateChange={handleSearchFilterStateChange}
              />
            )
          }
          sqlPanel={
            <div
              className={resolvedWidgetThemeMode === 'dark' ? 'dark' : ''}
              data-testid="trace-sql-panel-theme-scope"
              data-theme={resolvedWidgetThemeMode}
              style={deckWidgetTheme as React.CSSProperties}
            >
              {sqlEnabled ? (
                <TraceSqlPanel
                  controller={traceSqlController}
                  defaultOpen
                  onSelectSpanRef={selectSpanTreeSpanRef}
                />
              ) : (
                <div
                  className="flex min-h-40 flex-col items-center justify-center gap-3 px-4 text-center"
                  data-testid="trace-sql-enable-prompt"
                >
                  <p className="text-sm text-muted-foreground">
                    Enable DuckDB to run local SQL analysis on the selected trace.
                  </p>
                  <button
                    className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                    onClick={() => setSqlEnabled(true)}
                    type="button"
                  >
                    Enable DuckDB
                  </button>
                </div>
              )}
            </div>
          }
          sqlPanelOpen={sqlPanelOpen}
          statusBar={
            traceGraph && !smallMultiplesMode ? (
              <TraceGraphStatsSummary
                traceGraph={traceGraph}
                secondaryTraceGraph={secondaryTraceGraph}
                comparisonSnapshot={comparisonSnapshot}
                comparisonAnalysis={comparisonAnalysis}
                filterSummaryProvider={traceFilterSummaryProvider}
                memoryReportProvider={traceMemoryReportProvider}
                onAlignComparisonStarts={alignComparisonStarts}
                onAlignComparisonEnds={alignComparisonEnds}
                onAlignComparisonBounds={alignComparisonBounds}
                onFitComparison={fitComparisonTrace}
                onToggleComparisonSelectionLink={toggleComparisonSelectionLink}
                onMatchComparisonSelection={matchComparisonSelection}
                onAnalyzeComparison={analyzeComparison}
              />
            ) : null
          }
          themeMode={resolvedWidgetThemeMode}
          themeStyle={deckWidgetTheme as React.CSSProperties}
          toolbar={
            smallMultiplesMode ? null : (
              <TracevisTopActionBarSection
                colorSchemes={traceColorSchemes}
                engine={traceEngine}
                searchFilterState={searchFilterState}
                traceAvailable={Boolean(traceGraph)}
                themeMode={resolvedWidgetThemeMode}
                timeRange={selectedTimeRange}
                visSettings={visSettings}
                onResetView={resetTraceView}
                onSearchFilterStateChange={handleSearchFilterStateChange}
                onSettingsChange={setVisSettings}
                spanTreeOpen={spanTreeOpen}
                onSpanTreeOpenChange={handleSpanTreeOpenChange}
              />
            )
          }
        >
          <div className="tracevis-demo-canvas relative min-h-0 min-w-0 flex-1">
            {!smallMultiplesMode ? (
              <TraceSpanFocusIndicator
                selected={selectedSpan != null}
                focused={focusedSpanRef != null}
                focusedSpanContent={
                  focusedSpan ? (
                    <TraceSpanBadge
                      traceLabels={traceStyle.labels}
                      label={focusedSpan.name}
                      maxLabelLength={80}
                      baseTooltipText={focusedSpan.name}
                      copyText={focusedSpan.name}
                      className="max-w-[min(60vw,32rem)] overflow-hidden rounded-xl px-2 py-0 text-xs"
                      style={focusedSpanBadgeStyle}
                    />
                  ) : undefined
                }
                onToggleFocus={toggleFocusStatus}
              />
            ) : null}
            {smallMultiplesMode ? (
              <TraceSmallMultiplesViewer
                className="h-full"
                items={smallMultiplesViewerItems}
                host={DEMO_SMALL_MULTIPLES_HOST}
                reactConfig={smallMultiplesReactConfig}
                primaryReactConfig={smallMultiplesPrimaryReactConfig}
                themeMode={resolvedWidgetThemeMode}
                alignmentMode="starts"
                synchronizeViewports
                onPrimaryControllerChange={setSmallMultiplesPrimaryController}
              />
            ) : !traceGraph ? (
              <div className="relative flex items-center justify-center w-full h-full">
                <TracevisEmptyStateDeck
                  deckWidgetTheme={deckWidgetTheme}
                  widgets={emptyDeckWidgets}
                />
              </div>
            ) : (
              <DeckTraceGraph
                ref={deckTraceGraphRef}
                className="w-full h-full overflow-visible"
                engine={traceEngine!}
                reactConfig={deckTraceGraphReactConfig}
              />
            )}
            {loadingTraceId ? (
              <TraceLoadingStatus
                displayName={loadingTraceSelection?.displayName ?? loadingTraceId}
                progress={traceLoadProgressMap[loadingTraceId]}
                startTimestampMs={traceLoadStartedAtMsMap[loadingTraceId]}
                onCancel={cancelLoadingTrace}
              />
            ) : null}
          </div>
        </TracevisWorkspaceLayout>

        {traceGraph && spanTreeController && spanTreeOpen && !smallMultiplesMode ? (
          <TraceSpanTreePanel
            id="tracevis-span-tree-panel"
            className="w-[min(34vw,28rem)] min-w-80 shrink-0"
            controller={spanTreeController}
            selectedSpanRef={selectedSpanRef}
            onClose={() => setSpanTreeOpen(false)}
            onSelectSpanRef={selectSpanTreeSpanRef}
            onZoomToSpanRef={zoomToSpanTreeSpanRef}
          />
        ) : null}

        {traceGraph &&
          selectedSpan &&
          selectedSpanRef != null &&
          !isSpanInspectorClosed &&
          !smallMultiplesMode && (
            <SpanInspectorPositioner
              sidebarContainer={inspectorLayoutElement}
              sidebar={spanInspectorPresentation === 'sidebar'}
              themeMode={resolvedWidgetThemeMode}
            >
              <SpanInspectorPopup
                key={selectedSpan.spanId}
                presentation={spanInspectorPresentation}
                sidebarLayoutElement={inspectorLayoutElement?.parentElement ?? undefined}
                onPresentationChange={setSpanInspectorPresentation}
                widthPx={spanInspectorWidthPx}
                onWidthChange={setSpanInspectorWidthPx}
                tabBodyHeightPx={spanInspectorTabBodyHeightPx}
                onTabBodyHeightChange={setSpanInspectorTabBodyHeightPx}
                title="Span Inspector"
                contentOwnsScrolling
                footer={
                  <div className="inspector-persistent-footer">
                    <BreadcrumbNavigator
                      traceGraph={traceGraph}
                      traceSettings={settings}
                      traceStyle={traceStyle}
                      currentRank={selectedBlockRank ?? undefined}
                      breadcrumb={breadcrumb}
                      activeIndex={activeIndex}
                      goToBreadcrumb={goToBreadcrumb!}
                      zoomToSpanRef={zoomToSpanRef}
                    />
                    <TraceSpanInspectorNavigation
                      scopes={inspectorNavigationScopes}
                      selectedScopeId={selectedInspectorNavigationScopeId}
                      onSelectedScopeIdChange={setSelectedInspectorNavigationScopeId}
                      onNavigateToSpanRef={navigateToSpanRef}
                    />
                  </div>
                }
                closeLabel="Close Span Inspector"
                onClose={() => setClosedInspectorSpanRef(selectedSpanRef)}
              >
                <div
                  className={
                    spanInspectorPresentation === 'sidebar'
                      ? 'inspector-card-body flex min-h-0 flex-1 flex-col overflow-hidden'
                      : 'inspector-card-body'
                  }
                >
                  {selectedSpanFilterNavigation ? (
                    <SpanInspectorHiddenSpanNotice
                      filterMask={selectedSpanFilterNavigation.filterMask}
                      visibleDescendantSpanRef={
                        selectedSpanFilterNavigation.visibleDescendantSpanRef
                      }
                      visibleAncestorSpanRef={selectedSpanFilterNavigation.visibleAncestorSpanRef}
                      onNavigateToSpanRef={(spanRef) => navigateToSpanRef(spanRef)}
                    />
                  ) : null}
                  <TraceSpanCard
                    spanRef={selectedSpanRef}
                    traceGraph={traceGraph}
                    traceLayout={traceEngine?.getSnapshot().traceViewState.activeLayouts[0] ?? null}
                    tabBodyHeightPx={spanInspectorTabBodyHeightPx}
                    traceStyle={traceStyle}
                    traceLabels={traceStyle.labels}
                    traceSettings={settings}
                    interactive
                    fillAvailableHeight={spanInspectorPresentation === 'sidebar'}
                    retainVisitedTabs
                    tabOptions={INSPECTOR_TAB_OPTIONS}
                    customTabs={[
                      ...inspectorTabs,
                      {
                        id: 'inspector-investigation',
                        label: 'Investigation',
                        insertBeforeTabId: 'span-data',
                        content: (
                          <div className="inspector-investigation min-h-0 flex-1 overflow-auto p-3">
                            <TraceWhySlowPanel
                              session={whySlowAnalysisSession}
                              canStart={selectedSpanRef != null && activeWebMcpController != null}
                              error={whySlowAnalysisError}
                              onStart={handleStartWhySlowAnalysis}
                              onAction={handleWhySlowAction}
                            />
                            <TraceInspectorDiagnostics
                              traceGraph={traceGraph}
                              spanRef={selectedSpanRef}
                            />
                            {dependencySummaryController ? (
                              <TraceDependencySummaryPanel
                                controller={dependencySummaryController}
                                defaultOpen
                                onSelectSpanRef={selectSpanTreeSpanRef}
                                onZoomToSpanRef={zoomToSpanTreeSpanRef}
                              />
                            ) : null}
                          </div>
                        ),
                      },
                      {
                        id: 'inspector-traversal',
                        label: 'Traversal',
                        insertBeforeTabId: 'span-data',
                        content: (
                          <div
                            className="inspector-investigation min-h-0 flex-1 overflow-auto p-3"
                            data-testid="inspector-traversal-panel"
                          >
                            <p className="mb-3 text-xs text-muted-foreground">
                              Explore upstream and downstream dependencies and critical paths.
                            </p>
                            {dependencyTraversalController ? (
                              <TraceDependencyTraversalPanel
                                defaultOpen
                                controller={dependencyTraversalController}
                                onSelectSpanRef={selectSpanTreeSpanRef}
                                onZoomToSpanRef={zoomToSpanTreeSpanRef}
                              />
                            ) : null}
                            {criticalPathController ? (
                              <TraceCriticalPathPanel
                                defaultOpen
                                controller={criticalPathController}
                                highlighted={highlightedCriticalPath != null}
                                onHighlightPath={setHighlightedCriticalPath}
                                onClearHighlight={() => setHighlightedCriticalPath(null)}
                                onSelectSpanRef={selectSpanTreeSpanRef}
                                onZoomToSpanRef={zoomToSpanTreeSpanRef}
                              />
                            ) : null}
                          </div>
                        ),
                      },
                    ]}
                    inspectorActions={
                      <TraceSpanInspectorActions
                        traceGraph={traceGraph}
                        spanRef={selectedSpanRef}
                        isFiltered={selectedSpan.isFiltered}
                        focused={isSelectedSpanFocused}
                        onNavigateToSpanRef={navigateToSpanRef}
                        onFocusSpanRef={toggleSelectedSpanFocus}
                        onOpenSpanTree={openInspectorSpanTree}
                        onInvestigateWithCodex={investigateSelectedSpanWithCodex}
                      />
                    }
                    paths={highlightedTracePaths}
                    rankQueryStatusMap={{}}
                    onRankClick={(rankNum) => console.log(String(rankNum), true)}
                    onSpanClick={(...args) => {
                      console.log('block click', selectedSpanRef, ...args);
                    }}
                    onSpanDoubleClick={(clickedSpanRef: SpanRef) => {
                      console.log('block dbl click', selectedSpanRef);
                      const clickedSpan = getTraceSelectedSpanFromRef(traceGraph, clickedSpanRef);
                      pushBreadcrumb({
                        spanRef: clickedSpanRef,
                        spanName: clickedSpan?.name ?? selectedSpan.name,
                        spanKeywords: clickedSpan?.keywords,
                        ...getTraceBreadcrumbStyle(
                          traceGraph,
                          clickedSpanRef,
                          settings,
                          colorScheme,
                        ),
                      });
                      setSelectedSpanRefs([clickedSpanRef]);
                      deckTraceGraphRef.current?.zoomToSpanRef(clickedSpanRef);
                    }}
                  />
                </div>
              </SpanInspectorPopup>
            </SpanInspectorPositioner>
          )}
      </div>
    </div>
  );
};

/** Host toolbar props whose thread options come from an engine-owned prepared snapshot. */
type TracevisTopActionBarSectionProps = Omit<
  TracevisTopActionBarProps,
  'threadNameOptions' | 'dependencyRenderStats'
> & {
  /** Mounted engine that prepares immutable primary-trace thread filter options. */
  readonly engine: TraceEngine | null;
};

/** Subscribes the demo toolbar to engine-prepared thread filter options. */
function TracevisTopActionBarSection({
  engine,
  ...actionBarProps
}: TracevisTopActionBarSectionProps) {
  const subscribeToEngine = useCallback(
    (listener: () => void) => (engine ? engine.subscribe(() => listener()) : () => undefined),
    [engine],
  );
  const getEngineSnapshot = useCallback(() => engine?.getSnapshot() ?? null, [engine]);
  const engineSnapshot = useSyncExternalStore(
    subscribeToEngine,
    getEngineSnapshot,
    getEngineSnapshot,
  );
  const threadNameOptions =
    engineSnapshot?.traceViewState.threadNameOptions ?? EMPTY_THREAD_NAME_OPTIONS;
  const dependencyRenderStats = useMemo(
    () =>
      combineTraceDependencyRenderStats(
        engineSnapshot?.traceViewState.renderSnapshot.foregroundScenes.map(
          (scene) => scene.dependencyRenderStats,
        ) ?? [],
      ),
    [engineSnapshot],
  );

  return (
    <TracevisTopActionBar
      {...actionBarProps}
      dependencyRenderStats={dependencyRenderStats}
      threadNameOptions={threadNameOptions}
    />
  );
}

/** Host-owned controls passed to the demo's engine-subscribed sidebar track section. */
type TracevisTrackManagerSectionProps = {
  /** Sidebar section rendered by this portal-mounted manager surface. */
  readonly section: 'tracks' | 'extensions';
  /** Active deck widget tokens inherited by the portal-mounted table. */
  readonly deckWidgetTheme: DeckWidgetTheme;
  /** Mounted trace engine that owns all immutable prepared track rows. */
  readonly engine: TraceEngine;
  /** Applies a controlled stable-ID presentation order to the primary trace. */
  readonly onTrackOrderChange: (trackIds: string[]) => void;
  /** Toggles one canonical process identity in the primary visibility snapshot. */
  readonly onToggleTrackVisibility: (trackId: string) => void;
  /** Changes visibility for every canonical process in the primary trace. */
  readonly onSetAllTracksVisible: (isVisible: boolean) => void;
  /** Optional immutable custom-track state prepared by the public extension registry. */
  readonly extensionRegistry: TraceViewerExtensionRegistry | null;
  /** Application-defined portable arrangements for the custom guide hierarchy. */
  readonly extensionArrangements: readonly TraceSavedTrackArrangementV1[];
  /** Stable identity of the active custom-track arrangement, or null for manual state. */
  readonly activeExtensionArrangementId: string | null;
  /** Applies one complete portable custom-track arrangement. */
  readonly onApplyExtensionArrangement: (arrangement: TraceSavedTrackArrangementV1) => void;
  /** Copies the current portable custom-track arrangement as strict JSON. */
  readonly onCopyExtensionArrangement: () => void;
  /** Applies a hierarchy-aware custom-track presentation order. */
  readonly onExtensionTrackOrderChange: (trackIds: string[]) => void;
  /** Toggles one namespaced custom-track identity in the host-owned arrangement. */
  readonly onToggleExtensionTrackVisibility: (trackId: string) => void;
  /** Toggles one custom group identity in the host-owned collapsed arrangement. */
  readonly onToggleExtensionTrackCollapse: (trackId: string) => void;
  /** Changes visibility for every registered custom track. */
  readonly onSetAllExtensionTracksVisible: (isVisible: boolean) => void;
  /** Resolved light or dark theme applied to the table token scope. */
  readonly themeMode: 'light' | 'dark';
};

/** Renders engine-prepared primary process rows inside the existing trace-catalog sidebar. */
function TracevisTrackManagerSection({
  section,
  deckWidgetTheme,
  engine,
  onTrackOrderChange,
  onToggleTrackVisibility,
  onSetAllTracksVisible,
  extensionRegistry,
  extensionArrangements,
  activeExtensionArrangementId,
  onApplyExtensionArrangement,
  onCopyExtensionArrangement,
  onExtensionTrackOrderChange,
  onToggleExtensionTrackVisibility,
  onToggleExtensionTrackCollapse,
  onSetAllExtensionTracksVisible,
  themeMode,
}: TracevisTrackManagerSectionProps) {
  const subscribeToEngine = useCallback(
    (listener: () => void) => engine.subscribe(() => listener()),
    [engine],
  );
  const getEngineSnapshot = useCallback(() => engine.getSnapshot(), [engine]);
  const engineSnapshot = useSyncExternalStore(
    subscribeToEngine,
    getEngineSnapshot,
    getEngineSnapshot,
  );
  const preparedTrackState = engineSnapshot.traceViewState.preparedTrackStates[0];

  if (section === 'extensions') {
    if (!extensionRegistry || extensionRegistry.trackState.rows.length === 0) {
      return (
        <div className="text-xs text-muted-foreground" data-testid="trace-extension-empty-state">
          No extensions are active for this trace.
        </div>
      );
    }
    return (
      <div
        className={themeMode === 'dark' ? 'dark' : ''}
        data-testid="trace-extension-manager-section"
        data-theme={themeMode}
        style={deckWidgetTheme as React.CSSProperties}
      >
        <div className="mb-3 space-y-2">
          <TraceTrackArrangementPresetSelect
            arrangements={extensionArrangements}
            activeArrangementId={activeExtensionArrangementId}
            label="Guide arrangement"
            onApplyArrangement={onApplyExtensionArrangement}
          />
          <button
            type="button"
            className="tracevis-track-manager__control w-full rounded-md border border-border px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2"
            onClick={onCopyExtensionArrangement}
          >
            Copy arrangement JSON
          </button>
        </div>
        <TraceTrackManager
          title="Extensions"
          searchPlaceholder="Search extensions"
          trackState={extensionRegistry.trackState}
          onTrackOrderChange={onExtensionTrackOrderChange}
          onToggleTrackVisibility={onToggleExtensionTrackVisibility}
          onToggleTrackCollapse={onToggleExtensionTrackCollapse}
          onSetAllTracksVisible={onSetAllExtensionTracksVisible}
        />
      </div>
    );
  }

  if (!preparedTrackState) {
    return null;
  }

  return (
    <div
      className={themeMode === 'dark' ? 'dark' : ''}
      data-testid="trace-track-manager-section"
      data-theme={themeMode}
      style={deckWidgetTheme as React.CSSProperties}
    >
      <TraceTrackManager
        title="Processes"
        searchPlaceholder="Search processes"
        trackState={preparedTrackState}
        onTrackOrderChange={onTrackOrderChange}
        onToggleTrackVisibility={onToggleTrackVisibility}
        onSetAllTracksVisible={onSetAllTracksVisible}
      />
    </div>
  );
}

/** Presentation options for the demo's selected-span inspector. */
type SpanInspectorPositionerProps = {
  /** Canvas-row host that bounds the docked inspector above the status bar. */
  sidebarContainer: HTMLDivElement | null;
  /** Whether the inspector should reserve a dedicated right-side trace column. */
  sidebar: boolean;
  /** Resolved viewer theme applied to the portaled inspector subtree. */
  themeMode: 'light' | 'dark';
  /** Inspector shell rendered in either presentation mode. */
  children: React.ReactNode;
};

/** Presents the demo span inspector as an opt-in sidebar or the default floating overlay. */
function SpanInspectorPositioner(props: SpanInspectorPositionerProps) {
  if (props.sidebar) {
    if (!props.sidebarContainer) return null;
    return createPortal(
      <EventBoundary
        className={`${props.themeMode === 'dark' ? 'dark' : ''} h-full min-w-0 shrink-0 overflow-hidden border-l border-border bg-muted pointer-events-auto`}
      >
        <aside className="h-full" data-testid="span-inspector-sidebar">
          {props.children}
        </aside>
      </EventBoundary>,
      props.sidebarContainer,
    );
  }

  return createPortal(
    <EventBoundary className={props.themeMode === 'dark' ? 'dark' : ''}>
      <div className="fixed bottom-3 right-3 z-50 flex w-full justify-end">
        <div className="flex max-w-full gap-2 overflow-x-auto p-2 pointer-events-none">
          {props.children}
        </div>
      </div>
    </EventBoundary>,
    document.fullscreenElement || document.getElementById('root') || document.body,
  );
}

function useBreadcrumbState(): {
  breadcrumb: TraceBreadcrumbEntry[];
  activeIndex: number;
  goToBreadcrumb?: (index: number) => void;
} {
  const breadcrumb =
    useRoomStore((state) => state.tracevis.breadcrumb as TraceBreadcrumbEntry[] | undefined) || [];
  const goToBreadcrumb = useRoomStore(
    (state) => state.tracevis.goToBreadcrumb as ((index: number) => void) | undefined,
  );
  const breadcrumbIndex =
    useRoomStore((state) => state.tracevis.breadcrumbIndex as number | undefined) ?? -1;
  const activeIndex =
    breadcrumbIndex >= 0 && breadcrumbIndex < breadcrumb.length
      ? breadcrumbIndex
      : breadcrumb.length - 1;

  return { breadcrumb, goToBreadcrumb, activeIndex };
}

/** Props for the span inspector event isolation boundary. */
type EventBoundaryProps = {
  /** Optional class name appended to the boundary container. */
  className?: string;
  /** Popup content protected from deck.gl controller events. */
  children: React.ReactNode;
};

/** Prevents pointer events from bubbling from popups into the deck.gl controller. */
function EventBoundary(props: EventBoundaryProps) {
  const stopMjolnir = (e: React.SyntheticEvent) => {
    // Let the element itself handle the event…
    // but stop it from going any further.
    e.stopPropagation();
    // …and kill native propagation so mjolnir never sees it
    e.nativeEvent?.stopImmediatePropagation?.();
  };

  return (
    <div
      className={`relative z-10 pointer-events-none ${props.className || ''}`}
      // Bubble phase: children get their onClick, onPointerDown, etc.
      onPointerDown={stopMjolnir}
      onPointerUp={stopMjolnir}
      onClick={stopMjolnir}
      onDoubleClick={stopMjolnir}
      onMouseDown={stopMjolnir}
      onMouseUp={stopMjolnir}
      onWheel={stopMjolnir}
      onContextMenu={stopMjolnir}
    >
      {props.children}
    </div>
  );
}

/** Downloads bounded user-generated text through a short-lived object URL. */
function downloadTextFile(contents: string, filename: string, mimeType: string): void {
  const objectUrl = URL.createObjectURL(new Blob([contents], { type: mimeType }));
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

// function InsulatedCard({ children }: { children: React.ReactNode }) {
//   const stopAll = (e: React.MouseEvent) => {
//     e.preventDefault();
//     e.stopPropagation();
//     e.nativeEvent.stopImmediatePropagation?.();
//   };

//   return (
//     <div
//       className="relative z-10 pointer-events-auto"
//       onClickCapture={stopAll}
//       onMouseDownCapture={stopAll}
//       onPointerDownCapture={stopAll}
//     >
//       {children}
//     </div>
//   );
// }

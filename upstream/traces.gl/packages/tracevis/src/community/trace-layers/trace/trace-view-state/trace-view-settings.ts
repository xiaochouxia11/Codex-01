import type {
  TraceInteractionMode,
  TraceProcessActivityAggregation,
} from '../trace-graph/trace-settings';

/** Default maximum expanded span-label glyphs shared by one foreground trace scene. */
export const DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET = 2_500_000;
/** Numeric scene-budget sentinel that keeps every renderable span label. */
export const UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET = Number.MAX_SAFE_INTEGER;

/**
 * Normalizes legacy routed dependency settings to the supported direct-line mode.
 */
export function normalizeLineRoutingMode(
  value: string | null | undefined,
): 'straight' | 'curve' | undefined {
  if (value === 'route') {
    return 'straight';
  }
  if (value === 'straight' || value === 'curve') {
    return value;
  }
  return undefined;
}

/** Starting expansion preset used when a trace graph initializes process rows. */
type StartingProcessesMode = 'all-expanded' | 'group-collapsed' | 'all-collapsed';

/** Legacy dependency setting keys accepted only while reading old persisted settings. */
type LegacyDependencyModeVisSettings = {
  /** @deprecated Read `sameProcessDependencyMode` instead. */
  localDependencyMode?: VisSettings['sameProcessDependencyMode'];
  /** @deprecated Read `crossProcessDependencyMode` instead. */
  crossDependencyMode?: VisSettings['crossProcessDependencyMode'];
};

/** Framework-neutral viewer settings, optionally extended with host-owned process presets. */
export type VisSettings<TStartingProcessesMode extends string = StartingProcessesMode> = {
  /** Scheme ID used to select a color scheme for the trace graph. */
  traceColorSchemeId: string;
  /** Timing or summary aggregation key selected for the active trace. */
  traceRunSummaryAggregationKey: string;

  /** Mode for displaying same-process dependencies. */
  sameProcessDependencyMode: 'all' | 'none' | 'warnings' | 'submit';
  /** Whether to show submits in the visualization */
  showSubmits: boolean;
  /** Whether to render instant events */
  showInstants: boolean;
  /** Whether to render counter samples */
  showCounters: boolean;
  /** Whether to render graph-global events above the process rows. */
  showGlobalEvents: boolean;
  /** Whether to enable deck.gl layer transitions */
  transitions: boolean;
  /** Whether to animate critical paths and whether to recenter while animating */
  followCriticalPathAnimationMode?: 'none' | 'animate' | 'follow';
  /** Milliseconds between steps of the critical path animation */
  criticalPathAnimationIntervalMs?: number;
  /** Number of spans to keep visible in the critical path animation trail. */
  criticalPathTrailLength?: number;
  /** Mode for displaying cross-process dependencies. */
  crossProcessDependencyMode: 'all' | 'none';
  /** Whether to show only paths in the visualization */
  showPathsOnly: boolean;
  /** Whether to overlay the interactive overview mini-map */
  showOverview: boolean;
  /** Opacity level for dependencies */
  dependencyOpacity: number;
  /** Whether keyword matches are included, excluded, or ignored for rendered dependencies. */
  dependencyDisplayMode: 'all' | 'include' | 'exclude';
  /** Literal case-insensitive dependency keywords applied by the display mode. */
  dependencyKeywords: string[];
  /** Minimum rendered dependency wait, in milliseconds. */
  minDependencyWaitTimeMs: number;
  /** Whether sampled dependencies with identical endpoints and semantics are combined. */
  dependencyAggregationMode: 'none' | 'exact';
  /** Maximum matched dependency candidates sampled for any one deck layer. */
  maxDependencyEdgesPerLayer: number;
  /** Opacity multiplier applied to spans that are not highlighted. */
  highlightFadeFactor: number;
  /** Opacity multiplier applied when extended selection fade is active. */
  extendedSelectionFadeOpacity: number;
  /** Line routing mode for visualization ('straight' or 'curve'). */
  lineRoutingMode: 'straight' | 'curve';
  /** Horizontal endpoint strategy used to attach dependency arrows to spans. */
  dependencyAnchorMode: 'start-to-start' | 'adaptive';
  /** Whether marked RPC dependency arrows align vertically with the child span start. */
  renderRpcDependenciesVertically: boolean;
  /** Rank layout arrangement for multiple trace graphs */
  processLayoutMode: 'step1' | 'sequential' | 'interleaved';
  /** Whether process rows with no remaining visible spans should stay visible. */
  showEmptyProcesses: boolean;
  /** Controls whether rows are per thread or per process. */
  trackAggregationMode: 'separate-threads' | 'combine-threads';
  /** Aggregation algorithm used to summarize collapsed process activity rows. */
  processOverviewAggregation: TraceProcessActivityAggregation;
  /** Starting expansion preset for process rows. */
  startingProcessesMode: TStartingProcessesMode;
  /** Vertical density preset for the timeline layout. */
  layoutDensity:
    'comfortable' | 'compact' | 'compact-spacious-processes' | 'ultra-compact' | 'flamegraph';
  /** Maximum lanes rendered before deeper lanes are folded into overflow summaries. */
  maxVisibleLanesPerThread?: number;
  /** Whether to render all lanes without applying the visible-lane limiter. */
  maxVisibleLanesUnlimited: boolean;

  /** Horizontal translation applied to secondary traces in milliseconds. */
  traceOffsetMs: number;
  /** Horizontal scaling applied to secondary traces. */
  traceScale: number;

  /** IATA time zone name to format timestamps with */
  timezone: string;

  // FILTER SETTINGS
  /** Minimum block time in milliseconds for filtering */
  minBlockTimeMs: number;
  /** Minimum rendered span width in screen pixels. */
  minSpanWidthPixels: number;
  /** Stream display mode ('active', 'all', 'selected', or 'minimal') */
  threadDisplayMode: 'active' | 'all' | 'selected' | 'minimal';
  /** Names of selected streams. If empty or not supplied, all streams are selected. */
  selectedThreadNames?: string[];
  /** Whether to sort streams by numeric-aware thread names. */
  sortThreads: boolean;

  // APPLICATION SETTINGS
  /** Theme for deck widget chrome ('light', 'dark', or 'auto'). */
  widgetTheme: 'light' | 'dark' | 'auto';
  /** Popup mode for visualization ('popup' or 'tab') */
  popupMode: 'popup' | 'tab';
  /** Trackpad swipe behavior used for timeline interaction. */
  interactionMode: TraceInteractionMode;
  /** Whether selecting a span should hide the overview minimap while the selection is active. */
  selectHidesMinimap: boolean;
  /** Whether to collect app-owned luma timestamp queries for Deck GPU timing stats. */
  enableDeckGpuTimeStats: boolean;
  /** Whether to render span labels through the experimental packed FastTextLayer. */
  enableFastTextLayer: boolean;
  /** Scene-wide span-label glyph budget, or the unlimited-budget sentinel. */
  spanLabelGlyphBudget: number;
  /** Whether to render collapsed process overviews with experimental diagonal hatching. */
  enableHatchedProcessOverviews: boolean;
};

/** Canonical framework-neutral defaults shared by trace viewers and embedding hosts. */
export const DEFAULT_VIS_SETTINGS: VisSettings = {
  traceColorSchemeId: 'processes',
  traceRunSummaryAggregationKey: 'latest',
  sameProcessDependencyMode: 'warnings',
  crossProcessDependencyMode: 'none',
  showPathsOnly: false,
  showOverview: true,
  dependencyOpacity: 0.05,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  minDependencyWaitTimeMs: 0,
  dependencyAggregationMode: 'none',
  maxDependencyEdgesPerLayer: 20_000,
  highlightFadeFactor: 0.2,
  extendedSelectionFadeOpacity: 0.6,
  showSubmits: true,
  showInstants: true,
  showCounters: true,
  showGlobalEvents: true,
  transitions: false,
  followCriticalPathAnimationMode: 'none',
  criticalPathAnimationIntervalMs: 75,
  criticalPathTrailLength: 1,
  lineRoutingMode: 'straight',
  dependencyAnchorMode: 'start-to-start',
  renderRpcDependenciesVertically: false,
  processLayoutMode: 'interleaved',
  showEmptyProcesses: false,
  trackAggregationMode: 'separate-threads',
  processOverviewAggregation: 'density',
  startingProcessesMode: 'all-expanded',
  layoutDensity: 'compact',
  maxVisibleLanesPerThread: 0,
  maxVisibleLanesUnlimited: true,
  traceOffsetMs: 0,
  traceScale: 1,
  timezone: 'UTC',
  minBlockTimeMs: 0,
  minSpanWidthPixels: 2,
  threadDisplayMode: 'active',
  selectedThreadNames: [],
  sortThreads: false,
  widgetTheme: 'dark',
  popupMode: 'tab',
  interactionMode: 'drag-to-zoom',
  selectHidesMinimap: false,
  enableDeckGpuTimeStats: false,
  enableFastTextLayer: false,
  spanLabelGlyphBudget: DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET,
  enableHatchedProcessOverviews: false,
};

/**
 * Reads legacy dependency mode keys while returning only canonical dependency setting names.
 *
 * Canonical keys win when both forms are present, so old persisted settings can be read without
 * reintroducing the retired names into runtime state.
 */
export function normalizeLegacyDependencyModeVisSettings<
  TStartingProcessesMode extends string = StartingProcessesMode,
>(
  settings: Readonly<
    Partial<VisSettings<TStartingProcessesMode>> & LegacyDependencyModeVisSettings
  >,
): Partial<VisSettings<TStartingProcessesMode>> {
  const { localDependencyMode, crossDependencyMode, ...canonicalSettings } = settings;
  return {
    ...canonicalSettings,
    ...(canonicalSettings.sameProcessDependencyMode === undefined &&
    localDependencyMode !== undefined
      ? { sameProcessDependencyMode: localDependencyMode }
      : {}),
    ...(canonicalSettings.crossProcessDependencyMode === undefined &&
    crossDependencyMode !== undefined
      ? { crossProcessDependencyMode: crossDependencyMode }
      : {}),
  };
}

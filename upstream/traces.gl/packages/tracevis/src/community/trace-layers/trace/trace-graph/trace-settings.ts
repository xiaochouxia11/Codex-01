import type { TrackAggregationMode } from './trace-types';

/** Default wait threshold for SUBMIT same-process dependencies to be treated as warning-level waits. */
export const DEFAULT_SUBMIT_MIN_WAIT_TIME_MS = 10;

/** Trackpad swipe behavior used for timeline interaction. */
export type TraceInteractionMode = 'drag-to-zoom' | 'drag-to-pan';

/**
 * Vertical ordering strategy used for generated lanes.
 *
 * `legacy` preserves the pre-policy affinity-aware Kahn assignment for callers that need a
 * gradual rollout. The other policies reorder overlap-safe source lanes inside local time islands.
 */
export type LaneOrderingPolicy = 'legacy' | 'compact' | 'duration-bands' | 'affinity-bands';

/** Whether explicit parent hints constrain generated child lanes. */
export type LaneParentDirection = 'non-upward' | 'allow-upward';

/** Process activity aggregation used for collapsed process overview summaries. */
export type TraceProcessActivityAggregation = 'density' | 'icicle';

/** Horizontal endpoint strategy used to attach dependency arrows to spans. */
export type DependencyAnchorMode = 'start-to-start' | 'adaptive';

export type TraceVisSettings = {
  /** Whether to render dependency geometry. */
  showDependencies: boolean;
  /** Mode for filtering same-process dependencies when shown. */
  sameProcessDependencyMode: 'all' | 'warnings' | 'submit';
  /** Whether to render cross-process dependency geometry. */
  showCrossProcessDependencies: boolean;
  showInstants: boolean;
  showCounters: boolean;
  /** Whether to render graph-global events on a dedicated top row. */
  showGlobalEvents?: boolean;
  /** Whether to enable deck.gl layer transitions. */
  transitions: boolean;
  /** Whether to fade to highlighted critical paths and how to animate them. */
  followCriticalPathAnimationMode?: 'none' | 'animate' | 'follow';
  showPathsOnly: boolean;
  /** Whether to render the interactive overview mini-map. */
  showOverview: boolean;
  /** Whether dependency keyword filtering includes, excludes, or ignores matching dependencies. */
  dependencyDisplayMode: 'all' | 'exclude' | 'include';
  /** Dependency keywords used by {@link dependencyDisplayMode}. */
  dependencyKeywords: string[];
  /** Minimum dependency wait retained by prepared dependency rendering, in milliseconds. */
  minDependencyWaitTimeMs?: number;
  /** Whether prepared rendering combines sampled dependencies with identical endpoints and semantics. */
  dependencyAggregationMode?: 'none' | 'exact';
  /** Maximum matched dependency candidates retained before aggregation for any one deck layer. */
  maxDependencyEdgesPerLayer?: number;
  /** Opacity multiplier applied to rendered dependency geometry. */
  dependencyOpacity: number;
  /** Alpha multiplier applied to non-highlighted spans when highlighted span refs are set. */
  highlightFadeFactor?: number;
  /** Alpha multiplier applied to non-highlighted spans when extended selection fade is active. */
  extendedSelectionFadeOpacity?: number;
  /** Whether to use the extended selection fade opacity for non-highlighted spans. */
  useExtendedSelectionFadeOpacity?: boolean;
  /** Milliseconds between steps of the critical path animation. */
  criticalPathAnimationIntervalMs?: number;
  /** Number of spans to keep in the animation trail when animating critical paths. */
  criticalPathTrailSpanLength?: number;
  minSpanTimeMs: number;
  /** Minimum rendered span width in screen pixels. Defaults to 2. */
  minSpanWidthPixels?: number;
  /** Whether unfinished spans visually continue past the loaded trace end. */
  extendUnfinishedSpans?: boolean;
  threadDisplayMode: 'all' | 'active' | 'selected' | 'minimal';
  selectedThreadNames?: string[];
  /** Whether to sort streams by numeric-aware thread names. */
  sortThreads: boolean;
  lineRoutingMode: 'straight' | 'curve';
  /** Horizontal endpoint strategy used to attach dependency arrows to spans. */
  dependencyAnchorMode?: DependencyAnchorMode;
  /** Whether marked RPC dependency arrows align vertically with the child span start. */
  renderRpcDependenciesVertically?: boolean;
  /** Vertical spacing preset for the timeline layout. */
  layoutDensity:
    'comfortable' | 'compact' | 'compact-spacious-processes' | 'ultra-compact' | 'flamegraph';
  /** Optional generated-lane ordering policy forwarded to lane assignment. */
  laneOrderingPolicy?: LaneOrderingPolicy;
  /** Optional visible-parent direction policy forwarded to lane assignment. */
  parentDirection?: LaneParentDirection;
  /** Maximum lanes rendered before deeper lanes are folded into overflow summaries. */
  maxVisibleLanesPerThread?: number;
  /** Whether to render all lanes without applying maxVisibleLanesPerThread. Defaults to true. */
  maxVisibleLanesUnlimited?: boolean;
  /** Whether to prepare and render lane-fold controls. Defaults to true. */
  enableLaneFolding?: boolean;
  /** Optional app-provided context appended to lane-overflow notices. */
  overflowLabelSuffix?: string;
  processLayoutMode: 'step1' | 'sequential' | 'interleaved';
  /** Whether to retain process rows that have no displayable spans after filtering. */
  showEmptyProcesses?: boolean;
  /** Horizontal translation applied to trace geometry in milliseconds. */
  traceOffsetMs: number;
  /** Horizontal scale multiplier applied to trace geometry. */
  traceScale: number;
  /** Comma/newline/semicolon-separated literal prefixes or explicit `/regex/flags` filters. */
  spanFilter?: string;
  /** IATA time zone name */
  timezone?: string;
  /** Select from multiple trace color schemes */
  traceColorSchemeId: string;
  /** Optional timing key used by aggregated traces to choose an active timing projection. */
  traceRunSummaryAggregationKey?: string;
  /** Controls whether layout rows are per thread or combined by process. */
  trackAggregationMode: TrackAggregationMode;
  /** Aggregation algorithm used to summarize collapsed process activity rows. */
  processOverviewAggregation?: TraceProcessActivityAggregation;
  /** Trackpad swipe behavior used for timeline interaction. */
  interactionMode?: TraceInteractionMode;
  /** Whether selecting a span should hide the overview minimap while the selection is active. */
  selectHidesMinimap?: boolean;
  /** Whether to collect app-owned luma timestamp queries for Deck GPU timing stats. */
  enableDeckGpuTimeStats?: boolean;
  /** Whether to render span labels through the experimental packed FastTextLayer. */
  enableFastTextLayer?: boolean;
  /** Scene-wide span-label glyph budget, or the unlimited-budget sentinel. */
  spanLabelGlyphBudget?: number;
  /** Whether to render collapsed process overviews with experimental diagonal hatching. */
  enableHatchedProcessOverviews?: boolean;
};

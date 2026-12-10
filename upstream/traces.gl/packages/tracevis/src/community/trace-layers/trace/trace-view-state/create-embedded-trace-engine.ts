import { DEFAULT_TRACE_STYLE } from '../trace-style/trace-style';
import { TraceEngine } from './trace-engine';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { TraceColorScheme } from '../trace-style/trace-color-scheme';
import type { TraceStyle } from '../trace-style/trace-style';
import type { TraceEngineInputs, TraceEngineUpdate } from './trace-engine';

/** Options for constructing the standard engine used by embedded traces.gl hosts. */
export type CreateEmbeddedTraceEngineOptions = {
  /** Normalized graph displayed by the embedded viewer. */
  readonly traceGraph: TraceGraph;
  /** Process identifiers restored as expanded from compact host state. */
  readonly expandedProcessIds?: readonly string[];
  /** Process identifiers restored as collapsed from compact host state. */
  readonly collapsedProcessIds?: readonly string[];
  /** Optional renderer style shared with a composing host. */
  readonly traceStyle?: TraceStyle;
  /** Optional visualization settings shared with a composing host. */
  readonly settings?: TraceVisSettings;
  /** Optional active color scheme shared with a composing host. */
  readonly colorScheme?: TraceColorScheme;
};

/** Creates a mounted engine with the generic embedded-viewer defaults. */
export function createEmbeddedTraceEngine(options: CreateEmbeddedTraceEngineOptions): TraceEngine {
  return new TraceEngine(buildEmbeddedTraceEngineInputs(options));
}

/** Synchronizes one embedded engine while preserving its mounted identity and interaction state. */
export function syncEmbeddedTraceEngine(
  engine: TraceEngine,
  options: CreateEmbeddedTraceEngineOptions,
): TraceEngineUpdate | null {
  return engine.sync({
    ...buildEmbeddedTraceEngineInputs(options),
    selectedSpanRefs: engine.getSnapshot().selectedSpanRefs,
  });
}

const EMBEDDED_TRACE_SETTINGS: TraceVisSettings = {
  showDependencies: true,
  sameProcessDependencyMode: 'all',
  showCrossProcessDependencies: true,
  showInstants: false,
  showCounters: false,
  showGlobalEvents: false,
  transitions: false,
  showPathsOnly: false,
  showOverview: true,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  dependencyOpacity: 0.1,
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
  selectedThreadNames: [],
  sortThreads: false,
  lineRoutingMode: 'straight',
  layoutDensity: 'comfortable',
  processLayoutMode: 'interleaved',
  trackAggregationMode: 'separate-threads',
  traceOffsetMs: 0,
  traceScale: 1,
  traceColorSchemeId: 'processes',
  traceRunSummaryAggregationKey: 'latest',
  showEmptyProcesses: false,
};
const EMBEDDED_TRACE_PATHS: TraceEngineInputs['paths'] = [];
const EMBEDDED_TRACE_SELECTION_POLICY = {
  type: 'dependency-chain',
  keywords: ['PARENT'],
} as const;

/** Builds complete inputs shared by embedded engine construction and synchronization. */
function buildEmbeddedTraceEngineInputs({
  traceGraph,
  expandedProcessIds,
  collapsedProcessIds,
  traceStyle = DEFAULT_TRACE_STYLE,
  settings = EMBEDDED_TRACE_SETTINGS,
  colorScheme,
}: CreateEmbeddedTraceEngineOptions): TraceEngineInputs {
  return {
    traceGraph,
    traceStyle,
    paths: EMBEDDED_TRACE_PATHS,
    settings,
    colorScheme,
    defaultExpandProcess: expandedProcessIds == null,
    defaultExpandedProcessIds: expandedProcessIds,
    defaultCollapsedProcessIds: collapsedProcessIds,
    selectionPolicy: EMBEDDED_TRACE_SELECTION_POLICY,
    extendedSelectionMode: 'both',
    showCollapsedActivitySummary: true,
  };
}

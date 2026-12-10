import { log } from '../log';
import { getFocusedTraceSpanDependencySelection } from '../trace-graph/trace-graph-focused-selection';
import { getTraceSpanDependencySelection } from '../trace-graph/trace-graph-selection-utils';
import {
  buildTraceLayoutThreadPruneRequest,
  cloneTraceLayoutCollapseStateForGraphs,
  getTraceLayoutGraphs,
} from '../trace-layout/trace-collapse-resolution';
import {
  createTraceCollapseRuntimeState,
  reduceTraceCollapseRuntimeState,
} from '../trace-layout/trace-collapse-runtime';
import { rebindTraceLayoutExpansionState } from '../trace-layout/trace-geometry-layout';
import {
  adjustTraceSpanLaneFold,
  buildTraceSpanLaneLayoutOverrides,
  rebindTraceSpanLaneFoldState,
  revealTraceSpanLaneFold,
  setTraceSpanLaneFold,
} from '../trace-layout/trace-span-lane-folding';
import { DEFAULT_TRACE_COLOR_SCHEME } from '../trace-style/trace-colors';
import { applyTraceDatasetProcessOrder } from '../trace-process-order';
import {
  replaceTraceViewSnapshotHiddenProcessIds,
  toggleTraceViewSnapshotTopologySpanGroup,
} from '../trace-view-snapshot';
import { decorateTracePreparedComparisonOverlayScenes } from './trace-comparison-overlay-preparation';
import {
  buildTracePreparedSelectedDependencySources,
  createTraceComparisonModelMatrix,
} from './trace-prepared-scene';
import {
  buildTraceSelectedDependencyDirectionMaps,
  getImmediateDependencyRefsForSpan,
  getTraceSelectedSpanFromRef,
  TracePreparedSelectedSameProcessDependencyRefSet,
} from './trace-view-selection';
import {
  areTraceViewLayoutSettingsEqual,
  buildTraceViewRenderInputs,
  buildTraceViewState,
  estimateTraceViewStateRetainedSize,
  updateTraceViewStateOverview,
} from './trace-view-state';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { TraceSelectedDependencyDirection } from '../trace-graph/trace-graph-types';
import type {
  CrossProcessDependencyRef,
  ProcessRef,
  SameProcessDependencyRef,
  ThreadRef,
} from '../trace-graph/trace-id-encoder';
import type {
  TraceProcessActivityAggregation,
  TraceVisSettings,
} from '../trace-graph/trace-settings';
import type { SpanRef, TracePath } from '../trace-graph/trace-types';
import type { TraceCollapseRuntimeState } from '../trace-layout/trace-collapse-runtime';
import type { TraceLayoutExpansionState } from '../trace-layout/trace-geometry-layout';
import type { TraceLayout, TraceLayoutCollapseState } from '../trace-layout/trace-layout';
import type {
  TraceLaneFoldAdjustmentMode,
  TraceSpanLaneFoldMode,
  TraceSpanLaneFoldState,
} from '../trace-layout/trace-span-lane-folding';
import type { TraceColorScheme } from '../trace-style/trace-color-scheme';
import type { TraceStyle } from '../trace-style/trace-style';
import type { TracePreparedTrackState } from '../trace-track-model';
import type { TraceThreadNameOption } from '../utils/thread-name-options';
import type { TraceComparisonVisualOverlay } from './trace-comparison-visual';
import type { TracePreparedGraphScene } from './trace-prepared-scene';
import type {
  TraceSelectedCrossProcessDependencySources,
  TraceSelectedSameProcessDependencySourcesByProcessId,
  TraceSelectedSpan,
} from './trace-view-selection';
import type {
  TraceRenderSnapshot,
  TraceViewState,
  TraceViewStateBuildPhaseTimings,
} from './trace-view-state';

const DEFAULT_TRACE_GLOBAL_EVENT_Y_POSITION = 0;

/** Selection expansion policy retained by the mounted trace engine. */
type TraceEngineSelectionPolicy =
  | {
      /** Leaves extended spans and dependency overlays empty unless an action supplies them. */
      readonly type: 'raw';
    }
  | {
      /** Selects visible dependencies immediately touching the primary selected span. */
      readonly type: 'immediate-visible-dependencies';
    }
  | {
      /** Selects a graph-native dependency chain around the primary selected span. */
      readonly type: 'dependency-chain';
      /** Optional dependency keywords used while traversing the selected chain. */
      readonly keywords?: readonly string[];
    };

/** Caller-owned dependency refs and directions retained separately from computed policy edges. */
type TraceEngineExplicitDependencySelection = {
  /** Same-process dependency refs explicitly supplied by the selection interaction. */
  readonly sameProcessDependencyRefs: readonly SameProcessDependencyRef[];
  /** Cross-process dependency refs explicitly supplied by the selection interaction. */
  readonly crossProcessDependencyRefs: readonly CrossProcessDependencyRef[];
  /** Caller-owned same-process dependency direction overrides, when provided. */
  readonly sameProcessDependencyDirectionByRef?: ReadonlyMap<
    SameProcessDependencyRef,
    TraceSelectedDependencyDirection
  >;
  /** Caller-owned cross-process dependency direction overrides, when provided. */
  readonly crossProcessDependencyDirectionByRef?: ReadonlyMap<
    CrossProcessDependencyRef,
    TraceSelectedDependencyDirection
  >;
};

/** Canonical selected-span and dependency overlay state retained by TraceEngine. */
type TraceEngineSelectionState = {
  /** Canonical selected span refs owned by the mounted engine. */
  readonly selectedSpanRefs: readonly SpanRef[];
  /** Span ref whose dependency context currently owns the compact focused layout. */
  readonly focusedSpanRef: SpanRef | null;
  /** Extra selected span refs visible through the active selection policy. */
  readonly extendedSelectionSpanRefs: readonly SpanRef[];
  /** Visible same-process dependency refs rendered as selected overlays. */
  readonly selectedSameProcessDependencyRefs: readonly SameProcessDependencyRef[];
  /** Visible cross-process dependency refs rendered as selected overlays. */
  readonly selectedCrossProcessDependencyRefs: readonly CrossProcessDependencyRef[];
  /** Selected visible same-process dependency directions keyed by dependency ref. */
  readonly selectedSameProcessDependencyDirectionByRef: ReadonlyMap<
    SameProcessDependencyRef,
    TraceSelectedDependencyDirection
  >;
  /** Selected visible cross-process dependency directions keyed by dependency ref. */
  readonly selectedCrossProcessDependencyDirectionByRef: ReadonlyMap<
    CrossProcessDependencyRef,
    TraceSelectedDependencyDirection
  >;
  /** Explicit caller-owned dependency selections retained separately from computed policy edges. */
  readonly explicitDependencySelection?: TraceEngineExplicitDependencySelection;
  /** Whether the mounted engine is rendering a temporary focused layout. */
  readonly isExtendedSelection: boolean;
};

/** Immutable renderer snapshot published by the mounted trace engine. */
type TraceEngineSnapshot = {
  /** Monotonic engine revision consumed by renderer subscriptions. */
  readonly revision: number;
  /** Primary filtered graph supplied by the host. */
  readonly traceGraph: TraceGraph;
  /** Optional secondary filtered graph supplied by the host. */
  readonly secondaryTraceGraph?: TraceGraph;
  /** Graphs currently projected into layouts. */
  readonly traceGraphs: readonly TraceGraph[];
  /** Primary graph currently projected into layouts. */
  readonly primaryTraceGraph: TraceGraph;
  /** Trace labels and style defaults consumed by renderers. */
  readonly traceStyle: TraceStyle;
  /** Active visualization settings consumed by renderers. */
  readonly settings: TraceVisSettings;
  /** Active trace color scheme consumed by renderers. */
  readonly colorScheme: TraceColorScheme;
  /** Active trace paths consumed by prepared-scene builders. */
  readonly paths: TracePath[];
  /** Canonical selected span refs owned by the engine. */
  readonly selectedSpanRefs: readonly SpanRef[];
  /** Span ref whose dependency context currently owns the compact focused layout. */
  readonly focusedSpanRef: SpanRef | null;
  /** Display-oriented selected span payloads resolved from selected refs. */
  readonly selectedSpans: readonly TraceSelectedSpan[];
  /** Extra selected span refs visible through the active selection policy. */
  readonly extendedSelectionSpanRefs: readonly SpanRef[];
  /** Extended selection rendering mode requested by the host. */
  readonly extendedSelectionMode: 'none' | 'fade' | 'highlight' | 'both';
  /** Span refs kept opaque by app-owned path or search highlighting. */
  readonly highlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Selected same-process dependency refs rendered as selected overlays. */
  readonly selectedSameProcessDependencyRefs?: ReadonlySet<SameProcessDependencyRef>;
  /** Selected cross-process dependency refs rendered as selected overlays. */
  readonly selectedCrossProcessDependencyRefs?: ReadonlySet<CrossProcessDependencyRef>;
  /** Immutable selected same-process render sources prepared by the engine. */
  readonly selectedSameProcessDependencySourcesByProcessId: TraceSelectedSameProcessDependencySourcesByProcessId;
  /** Immutable selected cross-process render sources prepared by the engine. */
  readonly selectedCrossProcessDependencySources: TraceSelectedCrossProcessDependencySources;
  /** Selected same-process dependency directions keyed by visible dependency ref. */
  readonly selectedSameProcessDependencyDirectionByRef: ReadonlyMap<
    SameProcessDependencyRef,
    TraceSelectedDependencyDirection
  >;
  /** Selected cross-process dependency directions keyed by visible dependency ref. */
  readonly selectedCrossProcessDependencyDirectionByRef: ReadonlyMap<
    CrossProcessDependencyRef,
    TraceSelectedDependencyDirection
  >;
  /** Ref-native collapse state consumed by layout builders. */
  readonly collapseState: TraceLayoutCollapseState;
  /** Serialized expanded process ids ready for URL or store persistence. */
  readonly serializedExpandedProcessIds: readonly string[];
  /** Serialized collapsed process ids ready for URL or store persistence. */
  readonly serializedCollapsedProcessIds: readonly string[];
  /** Optional timing key used while laying out spans. */
  readonly layoutTimingKey?: string | null;
  /** Vertical inset applied to the first rendered process row. */
  readonly layoutTopPadding: number;
  /** Whether collapsed-process activity summaries should be projected. */
  readonly showCollapsedActivitySummary: boolean;
  /** Collapsed process activity aggregation requested by the host. */
  readonly collapsedActivityAggregation?: TraceProcessActivityAggregation;
  /** Whether minimap scene inputs should be shown by the renderer. */
  readonly isOverviewEnabled: boolean;
  /** Whether minimap layout inputs should be prepared for the renderer. */
  readonly shouldPrepareOverviewData: boolean;
  /** Minimap scenes retained only while their current graph and layout owners remain valid. */
  readonly preparedOverviewScenes?: readonly TracePreparedGraphScene[];
  /** Current prepared trace-view state owned by the engine. */
  readonly traceViewState: TraceViewState;
};

/** Subscriber invoked after TraceEngine publishes one update. */
type TraceEngineListener = (update: TraceEngineUpdate) => void;

/** Optional work requested while reading TraceEngine diagnostics. */
type TraceEngineDiagnosticsOptions = {
  /** Whether to run on-demand retained-size estimators over current layout and deck inputs. */
  readonly includeRetainedSizeEstimates?: boolean;
};

/** Completion path recorded by TraceEngine interaction probes. */
type TraceEngineInteractionProbeOutcome =
  | 'inputs-equal'
  | 'host-echo'
  | 'overlay-only'
  | 'comparison-overlay-only'
  | 'overview-only'
  | 'comparison-transform-only'
  | 'process-reoffset'
  | 'focused-relayout'
  | 'base-relayout';

/** Internal fields needed to emit one TraceEngine interaction probe. */
type TraceEngineInteractionProbeParams = {
  /** Engine entrypoint being measured. */
  readonly operation: 'sync' | 'dispatch';
  /** Action type supplied to dispatch, omitted for host syncs. */
  readonly actionType?: TraceEngineAction['type'];
  /** Completion path taken by the engine operation. */
  readonly outcome: TraceEngineInteractionProbeOutcome;
  /** Monotonic timestamp captured before the engine operation began. */
  readonly startTimeMs: number;
  /** Immutable renderer snapshot mounted before the engine operation. */
  readonly previousSnapshot: TraceEngineSnapshot;
  /** Immutable renderer snapshot mounted after the engine operation. */
  readonly nextSnapshot: TraceEngineSnapshot;
  /** Semantic update returned by the engine operation, or null for accepted no-ops. */
  readonly update: TraceEngineUpdate | null;
  /** Time spent deriving selected refs and dependency overlays, or null when not applicable. */
  readonly selectionDurationMs: number | null;
  /** Time spent reducing ref-native collapse state, or null when not applicable. */
  readonly collapseRuntimeDurationMs: number | null;
  /** Time spent publishing or rebuilding the immutable snapshot, or null when not applicable. */
  readonly snapshotBuildDurationMs: number | null;
  /** Whether this operation ran the full TraceViewState build path. */
  readonly didBuild: boolean;
  /** Whether a rebuild reused caller-owned base layouts from the prior snapshot. */
  readonly usedOwnedBaseLayouts?: boolean;
  /** Whether a rebuild reprojected caller-owned expanded layout roots. */
  readonly usedOwnedBaseLayoutExpansionState?: boolean;
  /** Whether a rebuild preserved collapse-invariant overview and path render owners. */
  readonly usedCollapseInvariantRenderSnapshot?: boolean;
};

/** Exact prior-snapshot owners optionally reused by one immutable engine rebuild. */
type TraceEngineRebuildSnapshotOptions = {
  /** Exact base layouts reused when collapse state and layout inputs are unchanged. */
  readonly baseLayouts?: readonly TraceLayout[];
  /** Exact expanded roots reprojected when only process collapse state changes. */
  readonly baseLayoutExpansionState?: TraceLayoutExpansionState;
  /** Exact overview and path owners preserved across process-only collapse changes. */
  readonly collapseInvariantRenderSnapshot?: Pick<
    TraceRenderSnapshot,
    'overviewScenes' | 'pathData'
  >;
  /** Previous foreground rows whose unchanged process text owners should survive a local update. */
  readonly previousForegroundScenes?: readonly TracePreparedGraphScene[];
  /** Processes whose span visibility changed, aligned with current foreground graphs. */
  readonly changedProcessRefsByGraph?: readonly ReadonlySet<ProcessRef>[];
};

/** Durable host inputs synchronized into one mounted trace engine. */
export type TraceEngineInputs = {
  /** Primary filtered graph displayed by the engine. */
  readonly traceGraph: TraceGraph;
  /** Optional secondary filtered graph displayed in compare mode. */
  readonly secondaryTraceGraph?: TraceGraph | null;
  /** Optional bounded exact-pair comparison overlay prepared against the displayed graph roles. */
  readonly comparisonOverlay?: TraceComparisonVisualOverlay | null;
  /** Trace labels and visual defaults consumed by renderers. */
  readonly traceStyle: TraceStyle;
  /** Active trace paths rendered above the displayed graphs. */
  readonly paths: TracePath[];
  /** Active visualization settings synchronized from the host. */
  readonly settings: TraceVisSettings;
  /** Optional trace color scheme override synchronized from the host. */
  readonly colorScheme?: TraceColorScheme;
  /** Optional span refs kept opaque by app-owned search or path state. */
  readonly highlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Canonical selected span refs synchronized from durable host state. */
  readonly selectedSpanRefs?: readonly SpanRef[];
  /** Selection policy applied whenever the primary selected span changes. */
  readonly selectionPolicy?: TraceEngineSelectionPolicy;
  /** Whether synchronized selected refs should enter temporary focused layout mode. */
  readonly focusSelectedSpanRefs?: boolean;
  /** How selected and extended span refs affect highlight fading. */
  readonly extendedSelectionMode?: 'none' | 'fade' | 'highlight' | 'both';
  /** Whether process rows should expand when no explicit override exists. */
  readonly defaultExpandProcess: boolean;
  /** Serialized process ids expanded at the durable host boundary. */
  readonly defaultExpandedProcessIds?: readonly string[];
  /** Serialized process ids collapsed at the durable host boundary. */
  readonly defaultCollapsedProcessIds?: readonly string[];
  /** Startup selected refs used when mounted selection is empty. */
  readonly defaultSelectedSpanRefs?: readonly SpanRef[];
  /** Whether focused extended-selection refs should expand their owning processes. */
  readonly expandExtendedSelectionProcesses?: boolean;
  /** Whether collapsed-process activity summaries should be projected. */
  readonly showCollapsedActivitySummary?: boolean;
  /** Collapsed process activity aggregation requested by the host. */
  readonly collapsedActivityAggregation?: TraceProcessActivityAggregation;
  /** Optional timing key used while laying out spans. */
  readonly layoutTimingKey?: string | null;
  /** Vertical inset applied to the first rendered process row. */
  readonly layoutTopPadding?: number;
  /** Fixed trace-space Y position for graph-global event markers. */
  readonly globalEventYPosition?: number;
};

/** One user or host interaction applied to a mounted trace engine. */
export type TraceEngineAction =
  | {
      /** Selects one span and applies the configured selection policy. */
      readonly type: 'selectSpan';
      /** Canonical span ref selected by the interaction. */
      readonly spanRef: SpanRef;
      /** Whether the interaction should enter temporary focused layout mode. */
      readonly isExtendedSelection?: boolean;
      /** Optional selected visible same-process dependency refs supplied by the interaction. */
      readonly selectedSameProcessDependencyRefs?: readonly SameProcessDependencyRef[];
      /** Optional selected visible cross-process dependency refs supplied by the interaction. */
      readonly selectedCrossProcessDependencyRefs?: readonly CrossProcessDependencyRef[];
      /** Optional selected visible same-process dependency directions supplied by the interaction. */
      readonly selectedSameProcessDependencyDirectionByRef?: ReadonlyMap<
        SameProcessDependencyRef,
        TraceSelectedDependencyDirection
      >;
      /** Optional selected visible cross-process dependency directions supplied by the interaction. */
      readonly selectedCrossProcessDependencyDirectionByRef?: ReadonlyMap<
        CrossProcessDependencyRef,
        TraceSelectedDependencyDirection
      >;
    }
  | {
      /** Replaces mounted selection from canonical span and dependency refs. */
      readonly type: 'setSelection';
      /** Canonical selected span refs to store in the engine. */
      readonly selectedSpanRefs: readonly SpanRef[];
      /** Optional selected visible same-process dependency refs supplied by the caller. */
      readonly selectedSameProcessDependencyRefs?: readonly SameProcessDependencyRef[];
      /** Optional selected visible cross-process dependency refs supplied by the caller. */
      readonly selectedCrossProcessDependencyRefs?: readonly CrossProcessDependencyRef[];
      /** Optional selected visible same-process dependency directions supplied by the caller. */
      readonly selectedSameProcessDependencyDirectionByRef?: ReadonlyMap<
        SameProcessDependencyRef,
        TraceSelectedDependencyDirection
      >;
      /** Optional selected visible cross-process dependency directions supplied by the caller. */
      readonly selectedCrossProcessDependencyDirectionByRef?: ReadonlyMap<
        CrossProcessDependencyRef,
        TraceSelectedDependencyDirection
      >;
      /** Whether the replacement selection should enter temporary focused layout mode. */
      readonly isExtendedSelection?: boolean;
    }
  | {
      /** Clears mounted span, dependency, and focused selection state. */
      readonly type: 'clearSelection';
    }
  | {
      /** Toggles compact focus for the current primary selected span. */
      readonly type: 'toggleFocusedSelection';
    }
  | {
      /** Clears compact focus while preserving the current selection. */
      readonly type: 'clearFocusedSelection';
    }
  | {
      /** Expands or collapses every displayed process row. */
      readonly type: 'setAllProcessesExpanded';
      /** Whether every displayed process row should be expanded. */
      readonly expand: boolean;
    }
  | {
      /** Toggles one displayed process row. */
      readonly type: 'toggleProcess';
      /** Graph index that owns the process ref. */
      readonly graphIndex: number;
      /** Graph-local process ref toggled by the interaction. */
      readonly processRef: ProcessRef;
    }
  | {
      /** Toggles one displayed thread lane row. */
      readonly type: 'toggleThread';
      /** Graph index that owns the thread ref. */
      readonly graphIndex: number;
      /** Graph-local thread ref toggled by the interaction. */
      readonly threadRef: ThreadRef;
    }
  | {
      /** Reveals one process or folds process/thread lanes below a selected span. */
      readonly type: 'setSpanLaneFold';
      /** Graph index that owns the selected span. */
      readonly graphIndex: number;
      /** Canonical selected span that determines the process, thread, and lane depth. */
      readonly spanRef: SpanRef;
      /** Process-unfolding or span-relative process/thread folding operation. */
      readonly mode: TraceSpanLaneFoldMode;
    }
  | {
      /** Fully or incrementally adjusts the lanes owned by one process or thread. */
      readonly type: 'adjustLaneFold';
      /** Graph index that owns the targeted process and optional thread. */
      readonly graphIndex: number;
      /** Canonical process that owns the hidden or visible span lanes. */
      readonly processRef: ProcessRef;
      /** Canonical thread targeted by a separate-thread-only action. */
      readonly threadRef?: ThreadRef;
      /** Process-wide or thread-specific full or incremental lane adjustment. */
      readonly mode: TraceLaneFoldAdjustmentMode;
      /** Number of lanes revealed or hidden by an incremental adjustment. */
      readonly laneCount?: number;
    }
  | {
      /** Toggles one topology-contracted group without rebuilding host visibility filters. */
      readonly type: 'toggleTopologySpanGroup';
      /** Graph index owning the representative and its hidden topology members. */
      readonly graphIndex: number;
      /** Visible canonical span representing the topology-contracted group. */
      readonly representativeSpanRef: SpanRef;
    }
  | {
      /** Expands only the process, thread, and lane depth needed to display a target span. */
      readonly type: 'revealSpan';
      /** Graph index that owns the navigated span. */
      readonly graphIndex: number;
      /** Exact navigated span that must become visible. */
      readonly spanRef: SpanRef;
    }
  | {
      /** Removes explicit lane folds and restores the active global overview lane limit. */
      readonly type: 'resetSpanLaneFolds';
    }
  | {
      /** Rebuilds collapse overrides from current durable expansion inputs. */
      readonly type: 'resetProcessExpansion';
    };

/** Semantic mounted-engine update emitted after a synchronized input or interaction change. */
export type TraceEngineUpdate = {
  /** Monotonic engine revision after the applied change. */
  readonly revision: number;
  /** Why the engine emitted this semantic update. */
  readonly reason: 'sync' | TraceEngineAction['type'];
  /** Whether canonical mounted span selection changed. */
  readonly selectionChanged: boolean;
  /** Whether serialized expanded process ids changed. */
  readonly expandedProcessIdsChanged: boolean;
  /** Canonical selected span refs after the applied change. */
  readonly selectedSpanRefs: readonly SpanRef[];
  /** Display-oriented selected span payloads after the applied change. */
  readonly selectedSpans: readonly TraceSelectedSpan[];
  /** Selected visible same-process dependency refs after the applied change. */
  readonly selectedSameProcessDependencyRefs: readonly SameProcessDependencyRef[];
  /** Selected visible cross-process dependency refs after the applied change. */
  readonly selectedCrossProcessDependencyRefs: readonly CrossProcessDependencyRef[];
  /** Whether temporary focused layout mode is active after the applied change. */
  readonly isExtendedSelection: boolean;
  /** Serialized expanded process ids after the applied change. */
  readonly serializedExpandedProcessIds: readonly string[];
};

/** Cheap retained-state and build diagnostics for one mounted trace engine. */
export type TraceEngineDiagnostics = {
  /** Monotonic engine revision consumed by renderer subscriptions. */
  readonly revision: number;
  /** Reason that produced the current mounted engine snapshot. */
  readonly lastUpdateReason: TraceEngineUpdate['reason'];
  /** Number of semantic update listeners currently registered with the engine. */
  readonly listenerCount: number;
  /** Number of displayed graphs currently projected into layouts. */
  readonly displayedGraphCount: number;
  /** Number of displayed processes across current projected graphs. */
  readonly displayedProcessCount: number;
  /** Number of displayed threads across current projected graphs. */
  readonly displayedThreadCount: number;
  /** Number of displayed spans across current projected graphs. */
  readonly displayedSpanCount: number;
  /** Number of displayed same-process dependencies across current projected graphs. */
  readonly displayedSameProcessDependencyCount: number;
  /** Number of displayed cross-process dependencies across current projected graphs. */
  readonly displayedCrossProcessDependencyCount: number;
  /** Number of canonical selected span refs owned by the engine. */
  readonly selectedSpanCount: number;
  /** Number of span refs currently driving temporary focused layouts. */
  readonly focusedSpanCount: number;
  /** Number of visible same-process dependency refs rendered as selected overlays. */
  readonly selectedSameProcessDependencyCount: number;
  /** Number of visible cross-process dependency refs rendered as selected overlays. */
  readonly selectedCrossProcessDependencyCount: number;
  /** Number of layouts currently consumed by renderers. */
  readonly activeLayoutCount: number;
  /** Number of current base layouts owned by the engine snapshot. */
  readonly baseLayoutCount: number;
  /** Number of temporary focused layouts retained by the engine. */
  readonly focusedLayoutCount: number;
  /** Number of prepared foreground graph scenes retained by the engine. */
  readonly preparedForegroundSceneCount: number;
  /** Number of prepared overview graph scenes retained by the engine. */
  readonly preparedOverviewSceneCount: number;
  /** Number of prepared foreground process rows retained by the engine. */
  readonly preparedForegroundRowCount: number;
  /** Number of prepared foreground span refs retained by the engine. */
  readonly preparedForegroundSpanCount: number;
  /** Number of prepared overview process rows retained by the engine. */
  readonly preparedOverviewRowCount: number;
  /** Number of prepared overview span refs retained by the engine. */
  readonly preparedOverviewSpanCount: number;
  /** Last TraceViewState build phase timings attributed by the engine. */
  readonly buildPhaseTimings: TraceViewStateBuildPhaseTimings;
  /** On-demand estimated retained byte size of current TraceEngine-owned render data. */
  readonly traceEngineRetainedSizeBytes: number | null;
  /** On-demand estimated retained byte size of current TraceLayout outputs. */
  readonly traceLayoutSizeBytes: number | null;
  /** On-demand estimated retained byte size of current prepared deck input outputs. */
  readonly traceDeckInputsSizeBytes: number | null;
  /** Time spent computing optional retained-size estimates for this diagnostics read. */
  readonly retainedSizeEstimateDurationMs: number | null;
};

/** Owns mounted trace interaction, collapse, layout, and prepared-scene state below React. */
export class TraceEngine {
  /** Durable normalized host inputs owned by this engine. */
  private inputs: TraceEngineInputs;
  /** Canonical selected-span and dependency overlay state. */
  private selection: TraceEngineSelectionState;
  /** Ref-native collapse runtime retained across engine updates. */
  private collapseRuntime = createTraceCollapseRuntimeState({
    traceGraphs: [],
    defaultExpandProcess: true,
  });
  /** Graph-owned explicit lane visibility requested by span-relative fold interactions. */
  private spanLaneFoldState: TraceSpanLaneFoldState = new Map();
  /** Latest immutable renderer snapshot published by the engine. */
  private snapshot!: TraceEngineSnapshot;
  /** Monotonic renderer snapshot revision. */
  private revision = 0;
  /** Active renderer subscribers awaiting engine updates. */
  private listeners = new Set<TraceEngineListener>();
  /** Reason recorded on the last published engine update. */
  private lastUpdateReason: TraceEngineUpdate['reason'] = 'sync';

  /** Creates one mounted trace engine from durable host inputs. */
  constructor(inputs: TraceEngineInputs) {
    this.inputs = normalizeTraceEngineInputs(inputs);
    this.selection = buildTraceEngineSelectionState({
      inputs: this.inputs,
      selectedSpanRefs: this.inputs.selectedSpanRefs ?? [],
      focusedSpanRef:
        this.inputs.focusSelectedSpanRefs === true
          ? (this.inputs.selectedSpanRefs?.[0] ?? null)
          : null,
    });
    this.collapseRuntime = createTraceCollapseRuntimeState(this.buildCollapseRuntimeInputs());
    this.rebuildSnapshot('sync', null, false);
    const initialSelectedSpanRef = this.selection.selectedSpanRefs[0];
    if (initialSelectedSpanRef != null && this.revealSpanIfHidden(initialSelectedSpanRef, 0)) {
      this.rebuildSnapshot('sync', null, false);
    }
  }

  /** Synchronizes durable host inputs without returning mounted interaction ownership to React. */
  sync(inputs: TraceEngineInputs): TraceEngineUpdate | null {
    const interactionProbeStartTime = performance.now();
    const previousSnapshot = this.snapshot;
    let selectionDurationMs: number | null = null;
    let collapseRuntimeDurationMs: number | null = null;
    let snapshotBuildDurationMs: number | null = null;
    const normalizedInputs = normalizeTraceEngineInputs(inputs);
    const nextInputs =
      normalizedInputs.traceGraph !== this.inputs.traceGraph &&
      normalizedInputs.traceGraph.traceDataset === this.inputs.traceGraph.traceDataset &&
      normalizedInputs.traceGraph.traceViewSnapshot.topologySpanGroupMembersByRepresentative !=
        null &&
      normalizedInputs.traceGraph.traceViewSnapshot.topologySpanGroupMembersByRepresentative ===
        this.inputs.traceGraph.traceViewSnapshot.topologySpanGroupMembersByRepresentative
        ? { ...normalizedInputs, traceGraph: this.inputs.traceGraph }
        : normalizedInputs;
    if (areTraceEngineInputsEqual(this.inputs, nextInputs)) {
      emitTraceEngineInteractionProbe({
        operation: 'sync',
        outcome: 'inputs-equal',
        startTimeMs: interactionProbeStartTime,
        previousSnapshot,
        nextSnapshot: this.snapshot,
        update: null,
        selectionDurationMs,
        collapseRuntimeDurationMs,
        snapshotBuildDurationMs,
        didBuild: false,
      });
      return null;
    }

    const previousInputs = this.inputs;
    const previousCollapseRuntime = this.collapseRuntime;
    const previousSpanLaneFoldState = this.spanLaneFoldState;
    if (
      canAcceptTraceEngineInteractionEcho({
        previousInputs,
        nextInputs,
        selection: this.selection,
        serializedExpandedProcessIds: previousSnapshot.serializedExpandedProcessIds,
      })
    ) {
      this.inputs = nextInputs;
      emitTraceEngineInteractionProbe({
        operation: 'sync',
        outcome: 'host-echo',
        startTimeMs: interactionProbeStartTime,
        previousSnapshot,
        nextSnapshot: this.snapshot,
        update: null,
        selectionDurationMs,
        collapseRuntimeDurationMs,
        snapshotBuildDurationMs,
        didBuild: false,
      });
      return null;
    }
    this.inputs = nextInputs;
    this.spanLaneFoldState = rebindTraceSpanLaneFoldState({
      foldState: this.spanLaneFoldState,
      previousTraceGraphs: previousSnapshot.traceGraphs,
      traceGraphs: this.getTraceGraphsForInputs(),
    });
    const selectedSpanRefs = nextInputs.selectedSpanRefs ?? [];
    const shouldReplaceSelection =
      !areScalarArraysEqual(selectedSpanRefs, this.selection.selectedSpanRefs) ||
      previousInputs.traceGraph !== nextInputs.traceGraph ||
      !areTraceEngineSelectionPoliciesEqual(
        previousInputs.selectionPolicy,
        nextInputs.selectionPolicy,
      );
    if (shouldReplaceSelection) {
      const selectionStartTime = performance.now();
      this.selection = buildTraceEngineSelectionState({
        inputs: nextInputs,
        selectedSpanRefs,
        focusedSpanRef:
          previousInputs.traceGraph === nextInputs.traceGraph
            ? (this.selection.focusedSpanRef ??
              (nextInputs.focusSelectedSpanRefs === true ? (selectedSpanRefs[0] ?? null) : null))
            : nextInputs.focusSelectedSpanRefs === true
              ? (selectedSpanRefs[0] ?? null)
              : null,
      });
      selectionDurationMs = performance.now() - selectionStartTime;
    }
    const collapseRuntimeStartTime = performance.now();
    this.collapseRuntime = reduceTraceCollapseRuntimeState(this.collapseRuntime, {
      type: 'syncInputs',
      inputs: this.buildCollapseRuntimeInputs(),
    });
    if (
      shouldReplaceSelection &&
      selectedSpanRefs[0] != null &&
      previousInputs.traceGraph === nextInputs.traceGraph
    ) {
      this.revealSpanIfHidden(selectedSpanRefs[0], 0);
    }
    const selectedSpanRef = this.selection.selectedSpanRefs[0];
    const shouldRevealSelectedSpanAfterRelayout =
      selectedSpanRef != null &&
      nextInputs.traceGraph.isSpanVisible(selectedSpanRef) &&
      (previousInputs.traceGraph !== nextInputs.traceGraph ||
        previousInputs.settings.trackAggregationMode !== nextInputs.settings.trackAggregationMode ||
        previousInputs.settings.laneOrderingPolicy !== nextInputs.settings.laneOrderingPolicy ||
        previousInputs.settings.parentDirection !== nextInputs.settings.parentDirection);
    const spanLaneFoldsChanged = previousSpanLaneFoldState !== this.spanLaneFoldState;
    collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    if (
      !spanLaneFoldsChanged &&
      canPublishOverviewOnlySnapshot({
        previousInputs,
        nextInputs,
        previousCollapseRuntime,
        nextCollapseRuntime: this.collapseRuntime,
      })
    ) {
      const snapshotBuildStartTime = performance.now();
      const update = this.publishOverviewSnapshot('sync', previousSnapshot);
      snapshotBuildDurationMs = performance.now() - snapshotBuildStartTime;
      emitTraceEngineInteractionProbe({
        operation: 'sync',
        outcome: 'overview-only',
        startTimeMs: interactionProbeStartTime,
        previousSnapshot,
        nextSnapshot: this.snapshot,
        update,
        selectionDurationMs,
        collapseRuntimeDurationMs,
        snapshotBuildDurationMs,
        didBuild: false,
      });
      return update;
    }
    if (
      !spanLaneFoldsChanged &&
      canPublishComparisonOverlayOnlySnapshot({
        previousInputs,
        nextInputs,
        previousCollapseRuntime,
        nextCollapseRuntime: this.collapseRuntime,
      })
    ) {
      const snapshotBuildStartTime = performance.now();
      const update = this.publishComparisonOverlaySnapshot('sync', previousSnapshot);
      snapshotBuildDurationMs = performance.now() - snapshotBuildStartTime;
      emitTraceEngineInteractionProbe({
        operation: 'sync',
        outcome: 'comparison-overlay-only',
        startTimeMs: interactionProbeStartTime,
        previousSnapshot,
        nextSnapshot: this.snapshot,
        update,
        selectionDurationMs,
        collapseRuntimeDurationMs,
        snapshotBuildDurationMs,
        didBuild: false,
      });
      return update;
    }
    if (
      !spanLaneFoldsChanged &&
      areTraceEngineInputsEqualExceptSelectedSpanRefs(previousInputs, nextInputs) &&
      canPublishOverlayOnlySelectionSnapshot({
        previousSnapshot,
        previousCollapseRuntime,
        nextCollapseRuntime: this.collapseRuntime,
        selection: this.selection,
      })
    ) {
      const snapshotBuildStartTime = performance.now();
      const update = this.publishSelectionSnapshot('sync', previousSnapshot);
      snapshotBuildDurationMs = performance.now() - snapshotBuildStartTime;
      emitTraceEngineInteractionProbe({
        operation: 'sync',
        outcome: 'overlay-only',
        startTimeMs: interactionProbeStartTime,
        previousSnapshot,
        nextSnapshot: this.snapshot,
        update,
        selectionDurationMs,
        collapseRuntimeDurationMs,
        snapshotBuildDurationMs,
        didBuild: false,
      });
      return update;
    }
    if (
      !spanLaneFoldsChanged &&
      canPublishComparisonTransformOnlySnapshot({
        previousInputs,
        nextInputs,
        previousCollapseRuntime,
        nextCollapseRuntime: this.collapseRuntime,
      })
    ) {
      const snapshotBuildStartTime = performance.now();
      const update = this.publishComparisonTransformSnapshot('sync', previousSnapshot);
      snapshotBuildDurationMs = performance.now() - snapshotBuildStartTime;
      emitTraceEngineInteractionProbe({
        operation: 'sync',
        outcome: 'comparison-transform-only',
        startTimeMs: interactionProbeStartTime,
        previousSnapshot,
        nextSnapshot: this.snapshot,
        update,
        selectionDurationMs,
        collapseRuntimeDurationMs,
        snapshotBuildDurationMs,
        didBuild: false,
      });
      return update;
    }
    const reboundProcessExpansionState =
      !spanLaneFoldsChanged &&
      previousSnapshot.traceViewState.baseLayoutExpansionState &&
      areTraceViewLayoutSettingsEqual(previousInputs.settings, nextInputs.settings) &&
      previousInputs.settings.showOverview === nextInputs.settings.showOverview &&
      previousInputs.layoutTimingKey === nextInputs.layoutTimingKey &&
      previousInputs.layoutTopPadding === nextInputs.layoutTopPadding &&
      (previousInputs.traceGraph !== nextInputs.traceGraph ||
        previousInputs.secondaryTraceGraph !== nextInputs.secondaryTraceGraph)
        ? rebindTraceLayoutExpansionState({
            expansionState: previousSnapshot.traceViewState.baseLayoutExpansionState,
            traceGraphs: this.getTraceGraphsForInputs(),
            settings: nextInputs.settings,
            timingKey: nextInputs.layoutTimingKey,
          })
        : null;
    const ownedBaseLayouts =
      !spanLaneFoldsChanged &&
      !reboundProcessExpansionState &&
      canUseOwnedTraceEngineBaseLayouts({
        previousInputs,
        nextInputs,
        previousCollapseRuntime,
        nextCollapseRuntime: this.collapseRuntime,
        previousSnapshot,
      })
        ? previousSnapshot.traceViewState.baseLayouts
        : undefined;
    const rebuildOptions = reboundProcessExpansionState
      ? { baseLayoutExpansionState: reboundProcessExpansionState }
      : ownedBaseLayouts == null
        ? undefined
        : {
            baseLayouts: ownedBaseLayouts,
            baseLayoutExpansionState: previousSnapshot.traceViewState.baseLayoutExpansionState,
          };
    const snapshotBuildStartTime = performance.now();
    let update = this.rebuildSnapshot(
      'sync',
      previousSnapshot,
      !shouldRevealSelectedSpanAfterRelayout,
      rebuildOptions,
    );
    if (shouldRevealSelectedSpanAfterRelayout && selectedSpanRef != null) {
      if (this.revealSpanIfHidden(selectedSpanRef, 0)) {
        update = this.rebuildSnapshot('sync', previousSnapshot, true);
      } else if (update) {
        const publishedUpdate = update;
        this.listeners.forEach((listener) => listener(publishedUpdate));
      }
    }
    snapshotBuildDurationMs = performance.now() - snapshotBuildStartTime;
    emitTraceEngineInteractionProbe({
      operation: 'sync',
      outcome: reboundProcessExpansionState
        ? 'process-reoffset'
        : getTraceEngineRelayoutProbeOutcome(previousSnapshot, this.snapshot),
      startTimeMs: interactionProbeStartTime,
      previousSnapshot,
      nextSnapshot: this.snapshot,
      update,
      selectionDurationMs,
      collapseRuntimeDurationMs,
      snapshotBuildDurationMs,
      didBuild: true,
      usedOwnedBaseLayouts: ownedBaseLayouts !== undefined,
      usedOwnedBaseLayoutExpansionState: rebuildOptions?.baseLayoutExpansionState !== undefined,
    });
    return update;
  }

  /** Applies one mounted trace interaction and returns its semantic engine update. */
  dispatch(action: TraceEngineAction): TraceEngineUpdate {
    const interactionProbeStartTime = performance.now();
    const previousSnapshot = this.snapshot;
    const previousCollapseRuntime = this.collapseRuntime;
    const previousSpanLaneFoldState = this.spanLaneFoldState;
    let selectionDurationMs: number | null = null;
    let collapseRuntimeDurationMs: number | null = null;
    let snapshotBuildDurationMs: number | null = null;
    const isSelectionAction =
      action.type === 'selectSpan' ||
      action.type === 'setSelection' ||
      action.type === 'clearSelection' ||
      action.type === 'toggleFocusedSelection' ||
      action.type === 'clearFocusedSelection';
    const isProcessCollapseAction =
      action.type === 'toggleProcess' ||
      action.type === 'setAllProcessesExpanded' ||
      action.type === 'revealSpan';
    if (action.type === 'selectSpan') {
      const selectionStartTime = performance.now();
      const retainedExplicitDependencySelection =
        action.isExtendedSelection !== true &&
        this.selection.focusedSpanRef != null &&
        action.selectedSameProcessDependencyRefs === undefined &&
        action.selectedCrossProcessDependencyRefs === undefined &&
        action.selectedSameProcessDependencyDirectionByRef === undefined &&
        action.selectedCrossProcessDependencyDirectionByRef === undefined
          ? this.selection.explicitDependencySelection
          : undefined;
      this.selection = buildTraceEngineSelectionState({
        inputs: this.inputs,
        selectedSpanRefs: [action.spanRef],
        selectedSameProcessDependencyRefs:
          action.selectedSameProcessDependencyRefs ??
          retainedExplicitDependencySelection?.sameProcessDependencyRefs,
        selectedCrossProcessDependencyRefs:
          action.selectedCrossProcessDependencyRefs ??
          retainedExplicitDependencySelection?.crossProcessDependencyRefs,
        selectedSameProcessDependencyDirectionByRef:
          action.selectedSameProcessDependencyDirectionByRef ??
          retainedExplicitDependencySelection?.sameProcessDependencyDirectionByRef,
        selectedCrossProcessDependencyDirectionByRef:
          action.selectedCrossProcessDependencyDirectionByRef ??
          retainedExplicitDependencySelection?.crossProcessDependencyDirectionByRef,
        focusedSpanRef:
          action.isExtendedSelection === true ? action.spanRef : this.selection.focusedSpanRef,
      });
      selectionDurationMs = performance.now() - selectionStartTime;
      const collapseRuntimeStartTime = performance.now();
      this.syncCollapseRuntimeInputs();
      this.revealSpanIfHidden(action.spanRef, 0);
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'setSelection') {
      const selectionStartTime = performance.now();
      const retainedExplicitDependencySelection =
        action.isExtendedSelection !== true &&
        this.selection.focusedSpanRef != null &&
        action.selectedSameProcessDependencyRefs === undefined &&
        action.selectedCrossProcessDependencyRefs === undefined &&
        action.selectedSameProcessDependencyDirectionByRef === undefined &&
        action.selectedCrossProcessDependencyDirectionByRef === undefined
          ? this.selection.explicitDependencySelection
          : undefined;
      this.selection = buildTraceEngineSelectionState({
        inputs: this.inputs,
        selectedSpanRefs: action.selectedSpanRefs,
        selectedSameProcessDependencyRefs:
          action.selectedSameProcessDependencyRefs ??
          retainedExplicitDependencySelection?.sameProcessDependencyRefs,
        selectedCrossProcessDependencyRefs:
          action.selectedCrossProcessDependencyRefs ??
          retainedExplicitDependencySelection?.crossProcessDependencyRefs,
        selectedSameProcessDependencyDirectionByRef:
          action.selectedSameProcessDependencyDirectionByRef ??
          retainedExplicitDependencySelection?.sameProcessDependencyDirectionByRef,
        selectedCrossProcessDependencyDirectionByRef:
          action.selectedCrossProcessDependencyDirectionByRef ??
          retainedExplicitDependencySelection?.crossProcessDependencyDirectionByRef,
        focusedSpanRef:
          action.isExtendedSelection === true
            ? (action.selectedSpanRefs[0] ?? null)
            : this.selection.focusedSpanRef,
      });
      selectionDurationMs = performance.now() - selectionStartTime;
      const collapseRuntimeStartTime = performance.now();
      this.syncCollapseRuntimeInputs();
      if (action.selectedSpanRefs[0] != null) {
        this.revealSpanIfHidden(action.selectedSpanRefs[0], 0);
      }
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'clearSelection') {
      const selectionStartTime = performance.now();
      this.selection = createEmptyTraceEngineSelectionState();
      selectionDurationMs = performance.now() - selectionStartTime;
      const collapseRuntimeStartTime = performance.now();
      this.syncCollapseRuntimeInputs();
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'toggleFocusedSelection') {
      const selectionStartTime = performance.now();
      const selectedSpanRef = this.selection.selectedSpanRefs[0] ?? null;
      const focusedSpanRef =
        selectedSpanRef != null && this.selection.focusedSpanRef !== selectedSpanRef
          ? selectedSpanRef
          : null;
      const explicitDependencySelection = this.selection.explicitDependencySelection;
      this.selection = buildTraceEngineSelectionState({
        inputs: this.inputs,
        selectedSpanRefs: this.selection.selectedSpanRefs,
        selectedSameProcessDependencyRefs: explicitDependencySelection?.sameProcessDependencyRefs,
        selectedCrossProcessDependencyRefs: explicitDependencySelection?.crossProcessDependencyRefs,
        selectedSameProcessDependencyDirectionByRef:
          explicitDependencySelection?.sameProcessDependencyDirectionByRef,
        selectedCrossProcessDependencyDirectionByRef:
          explicitDependencySelection?.crossProcessDependencyDirectionByRef,
        focusedSpanRef,
      });
      selectionDurationMs = performance.now() - selectionStartTime;
      const collapseRuntimeStartTime = performance.now();
      this.syncCollapseRuntimeInputs();
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'clearFocusedSelection') {
      const selectionStartTime = performance.now();
      const explicitDependencySelection = this.selection.explicitDependencySelection;
      this.selection = buildTraceEngineSelectionState({
        inputs: this.inputs,
        selectedSpanRefs: this.selection.selectedSpanRefs,
        selectedSameProcessDependencyRefs: explicitDependencySelection?.sameProcessDependencyRefs,
        selectedCrossProcessDependencyRefs: explicitDependencySelection?.crossProcessDependencyRefs,
        selectedSameProcessDependencyDirectionByRef:
          explicitDependencySelection?.sameProcessDependencyDirectionByRef,
        selectedCrossProcessDependencyDirectionByRef:
          explicitDependencySelection?.crossProcessDependencyDirectionByRef,
        focusedSpanRef: null,
      });
      selectionDurationMs = performance.now() - selectionStartTime;
      const collapseRuntimeStartTime = performance.now();
      this.syncCollapseRuntimeInputs();
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'setAllProcessesExpanded') {
      const collapseRuntimeStartTime = performance.now();
      this.collapseRuntime = reduceTraceCollapseRuntimeState(this.collapseRuntime, {
        type: 'setAllProcessesExpanded',
        traceGraphs: this.getTraceGraphsForInputs(),
        expand: action.expand,
      });
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'toggleProcess') {
      const collapseRuntimeStartTime = performance.now();
      this.collapseRuntime = reduceTraceCollapseRuntimeState(this.collapseRuntime, {
        type: 'toggleProcess',
        traceGraphs: this.getTraceGraphsForInputs(),
        graphIndex: action.graphIndex,
        processRef: action.processRef,
      });
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'toggleThread') {
      const collapseRuntimeStartTime = performance.now();
      this.collapseRuntime = reduceTraceCollapseRuntimeState(this.collapseRuntime, {
        type: 'toggleThread',
        graphIndex: action.graphIndex,
        threadRef: action.threadRef,
      });
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'setSpanLaneFold') {
      const collapseRuntimeStartTime = performance.now();
      this.spanLaneFoldState = setTraceSpanLaneFold({
        foldState: this.spanLaneFoldState,
        traceGraphs: previousSnapshot.traceGraphs,
        traceLayouts: previousSnapshot.traceViewState.baseLayouts,
        graphIndex: action.graphIndex,
        spanRef: action.spanRef,
        mode: action.mode,
      });
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'adjustLaneFold') {
      const collapseRuntimeStartTime = performance.now();
      this.spanLaneFoldState = adjustTraceSpanLaneFold({
        foldState: this.spanLaneFoldState,
        traceGraphs: previousSnapshot.traceGraphs,
        traceLayouts: previousSnapshot.traceViewState.baseLayouts,
        graphIndex: action.graphIndex,
        processRef: action.processRef,
        threadRef: action.threadRef,
        mode: action.mode,
        laneCount: action.laneCount,
      });
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'toggleTopologySpanGroup') {
      const sourceGraph = previousSnapshot.traceGraphs[action.graphIndex];
      const nextSnapshot = sourceGraph
        ? toggleTraceViewSnapshotTopologySpanGroup(
            sourceGraph.traceViewSnapshot,
            action.representativeSpanRef,
          )
        : null;
      const processRef = sourceGraph?.getProcessRefBySpanRef(action.representativeSpanRef);
      if (sourceGraph && nextSnapshot && processRef != null) {
        const nextGraph = sourceGraph.withTraceViewSnapshot(nextSnapshot);
        this.inputs =
          action.graphIndex === 0
            ? { ...this.inputs, traceGraph: nextGraph }
            : { ...this.inputs, secondaryTraceGraph: nextGraph };
        this.spanLaneFoldState = rebindTraceSpanLaneFoldState({
          foldState: this.spanLaneFoldState,
          previousTraceGraphs: previousSnapshot.traceGraphs,
          traceGraphs: this.getTraceGraphsForInputs(),
        });
        const changedProcessRefsByGraph = previousSnapshot.traceGraphs.map((_, graphIndex) =>
          graphIndex === action.graphIndex ? new Set([processRef]) : new Set<ProcessRef>(),
        );
        const snapshotBuildStartTime = performance.now();
        const update = this.rebuildSnapshot(action.type, previousSnapshot, true, {
          previousForegroundScenes: previousSnapshot.traceViewState.renderSnapshot.foregroundScenes,
          changedProcessRefsByGraph,
        })!;
        snapshotBuildDurationMs = performance.now() - snapshotBuildStartTime;
        emitTraceEngineInteractionProbe({
          operation: 'dispatch',
          actionType: action.type,
          outcome: getTraceEngineRelayoutProbeOutcome(previousSnapshot, this.snapshot),
          startTimeMs: interactionProbeStartTime,
          previousSnapshot,
          nextSnapshot: this.snapshot,
          update,
          selectionDurationMs,
          collapseRuntimeDurationMs,
          snapshotBuildDurationMs,
          didBuild: true,
        });
        return update;
      }
    } else if (action.type === 'revealSpan') {
      const collapseRuntimeStartTime = performance.now();
      this.revealSpanIfHidden(action.spanRef, action.graphIndex);
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else if (action.type === 'resetSpanLaneFolds') {
      const collapseRuntimeStartTime = performance.now();
      this.spanLaneFoldState = new Map();
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    } else {
      const collapseRuntimeStartTime = performance.now();
      this.collapseRuntime = createTraceCollapseRuntimeState(this.buildCollapseRuntimeInputs());
      collapseRuntimeDurationMs = performance.now() - collapseRuntimeStartTime;
    }

    if (
      isSelectionAction &&
      previousSpanLaneFoldState === this.spanLaneFoldState &&
      canPublishOverlayOnlySelectionSnapshot({
        previousSnapshot,
        previousCollapseRuntime,
        nextCollapseRuntime: this.collapseRuntime,
        selection: this.selection,
      })
    ) {
      const snapshotBuildStartTime = performance.now();
      const update = this.publishSelectionSnapshot(action.type, previousSnapshot);
      snapshotBuildDurationMs = performance.now() - snapshotBuildStartTime;
      emitTraceEngineInteractionProbe({
        operation: 'dispatch',
        actionType: action.type,
        outcome: 'overlay-only',
        startTimeMs: interactionProbeStartTime,
        previousSnapshot,
        nextSnapshot: this.snapshot,
        update,
        selectionDurationMs,
        collapseRuntimeDurationMs,
        snapshotBuildDurationMs,
        didBuild: false,
      });
      return update;
    }

    const ownedBaseLayouts =
      previousSpanLaneFoldState === this.spanLaneFoldState &&
      previousCollapseRuntime.collapseState === this.collapseRuntime.collapseState
        ? previousSnapshot.traceViewState.baseLayouts
        : undefined;
    const canReuseProcessCollapseRoots =
      isProcessCollapseAction && previousSpanLaneFoldState === this.spanLaneFoldState;
    const rebuildOptions = {
      baseLayouts: ownedBaseLayouts,
      baseLayoutExpansionState: canReuseProcessCollapseRoots
        ? previousSnapshot.traceViewState.baseLayoutExpansionState
        : ownedBaseLayouts
          ? previousSnapshot.traceViewState.baseLayoutExpansionState
          : undefined,
      collapseInvariantRenderSnapshot: canReuseProcessCollapseRoots
        ? previousSnapshot.traceViewState.renderSnapshot
        : undefined,
    } satisfies TraceEngineRebuildSnapshotOptions;
    const snapshotBuildStartTime = performance.now();
    const update = this.rebuildSnapshot(action.type, previousSnapshot, true, rebuildOptions)!;
    snapshotBuildDurationMs = performance.now() - snapshotBuildStartTime;
    emitTraceEngineInteractionProbe({
      operation: 'dispatch',
      actionType: action.type,
      outcome: getTraceEngineRelayoutProbeOutcome(previousSnapshot, this.snapshot),
      startTimeMs: interactionProbeStartTime,
      previousSnapshot,
      nextSnapshot: this.snapshot,
      update,
      selectionDurationMs,
      collapseRuntimeDurationMs,
      snapshotBuildDurationMs,
      didBuild: true,
      usedOwnedBaseLayouts: ownedBaseLayouts !== undefined,
      usedOwnedBaseLayoutExpansionState: rebuildOptions.baseLayoutExpansionState !== undefined,
      usedCollapseInvariantRenderSnapshot:
        rebuildOptions.collapseInvariantRenderSnapshot !== undefined,
    });
    return update;
  }

  /** Subscribes to semantic mounted-engine updates. */
  subscribe(listener: TraceEngineListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Applies a stable visual process order while retaining canonical Arrow and ref owners. */
  setProcessOrder(processIds: readonly string[]): TraceEngineUpdate | null {
    const traceGraph = this.inputs.traceGraph;
    const orderedDataset = applyTraceDatasetProcessOrder(traceGraph.traceDataset, processIds);
    if (orderedDataset === traceGraph.traceDataset) {
      return null;
    }
    return this.sync({
      ...this.inputs,
      traceGraph: traceGraph.withTraceDataset(orderedDataset),
    });
  }

  /** Shows or hides one primary-trace process without unloading its canonical span rows. */
  setProcessVisible(processId: string, isVisible: boolean): TraceEngineUpdate | null {
    const traceGraph = this.inputs.traceGraph;
    if (!traceGraph.processes.some((process) => process.processId === processId)) {
      return null;
    }
    const hiddenProcessIds = isVisible
      ? traceGraph.traceViewSnapshot.hiddenProcessIds.filter(
          (hiddenProcessId) => hiddenProcessId !== processId,
        )
      : [...traceGraph.traceViewSnapshot.hiddenProcessIds, processId];
    const traceViewSnapshot = replaceTraceViewSnapshotHiddenProcessIds(
      traceGraph.traceViewSnapshot,
      hiddenProcessIds,
    );
    if (traceViewSnapshot === traceGraph.traceViewSnapshot) {
      return null;
    }
    return this.sync({
      ...this.inputs,
      traceGraph: traceGraph.withTraceViewSnapshot(traceViewSnapshot),
    });
  }

  /** Shows or hides every primary-trace process without changing canonical process ownership. */
  setAllProcessesVisible(isVisible: boolean): TraceEngineUpdate | null {
    const traceGraph = this.inputs.traceGraph;
    const hiddenProcessIds = isVisible
      ? []
      : traceGraph.processes.map((process) => process.processId);
    const traceViewSnapshot = replaceTraceViewSnapshotHiddenProcessIds(
      traceGraph.traceViewSnapshot,
      hiddenProcessIds,
    );
    if (traceViewSnapshot === traceGraph.traceViewSnapshot) {
      return null;
    }
    return this.sync({
      ...this.inputs,
      traceGraph: traceGraph.withTraceViewSnapshot(traceViewSnapshot),
    });
  }

  /** Returns the current immutable renderer snapshot. */
  getSnapshot(): TraceEngineSnapshot {
    return this.snapshot;
  }

  /** Returns currently active trace layouts consumed by renderers. */
  getActiveLayouts(): readonly TraceLayout[] {
    return this.snapshot.traceViewState.activeLayouts;
  }

  /** Returns immutable, metadata-only track states aligned to the active trace graphs. */
  getPreparedTrackStates(): readonly TracePreparedTrackState[] {
    return this.snapshot.traceViewState.preparedTrackStates;
  }

  /** Returns sorted primary-trace thread names prepared for host filtering controls. */
  getThreadNameOptions(): readonly TraceThreadNameOption[] {
    return this.snapshot.traceViewState.threadNameOptions;
  }

  /** Returns canonical mounted selected span refs. */
  getSelectedSpanRefs(): readonly SpanRef[] {
    return this.snapshot.selectedSpanRefs;
  }

  /** Returns display-oriented mounted selected span payloads. */
  getSelectedSpans(): readonly TraceSelectedSpan[] {
    return this.snapshot.selectedSpans;
  }

  /** Returns span refs currently driving temporary focused layouts. */
  getFocusedSelectionSpanRefs(): readonly SpanRef[] {
    return this.snapshot.traceViewState.focusedSelectionSpanRefs;
  }

  /** Returns the span ref whose dependency context currently owns compact focus. */
  getFocusedSpanRef(): SpanRef | null {
    return this.snapshot.focusedSpanRef;
  }

  /** Returns serialized expanded process ids ready for durable host persistence. */
  getSerializedExpandedProcessIds(): readonly string[] {
    return this.snapshot.serializedExpandedProcessIds;
  }

  /** Returns serialized collapsed process ids ready for durable host persistence. */
  getSerializedCollapsedProcessIds(): readonly string[] {
    return this.snapshot.serializedCollapsedProcessIds;
  }

  /** Returns cheap diagnostics, with retained-size estimation only when explicitly requested. */
  getDiagnostics(options: TraceEngineDiagnosticsOptions = {}): TraceEngineDiagnostics {
    const { traceGraphs, traceViewState } = this.snapshot;
    const retainedSizeEstimate = buildTraceEngineRetainedSizeEstimate({
      traceViewState,
      includeRetainedSizeEstimates: options.includeRetainedSizeEstimates === true,
    });
    const graphStats = traceGraphs.reduce(
      (totals, traceGraph) => ({
        displayedProcessCount: totals.displayedProcessCount + traceGraph.stats.processCount,
        displayedThreadCount: totals.displayedThreadCount + traceGraph.stats.threadCount,
        displayedSpanCount: totals.displayedSpanCount + traceGraph.stats.spanCount,
        displayedSameProcessDependencyCount:
          totals.displayedSameProcessDependencyCount + traceGraph.stats.sameProcessDependencyCount,
        displayedCrossProcessDependencyCount:
          totals.displayedCrossProcessDependencyCount +
          traceGraph.stats.crossProcessDependencyCount,
      }),
      {
        displayedProcessCount: 0,
        displayedThreadCount: 0,
        displayedSpanCount: 0,
        displayedSameProcessDependencyCount: 0,
        displayedCrossProcessDependencyCount: 0,
      },
    );
    return {
      revision: this.revision,
      lastUpdateReason: this.lastUpdateReason,
      listenerCount: this.listeners.size,
      displayedGraphCount: traceGraphs.length,
      ...graphStats,
      selectedSpanCount: this.selection.selectedSpanRefs.length,
      focusedSpanCount: traceViewState.focusedSelectionSpanRefs.length,
      selectedSameProcessDependencyCount: this.selection.selectedSameProcessDependencyRefs.length,
      selectedCrossProcessDependencyCount: this.selection.selectedCrossProcessDependencyRefs.length,
      activeLayoutCount: traceViewState.activeLayouts.length,
      baseLayoutCount: traceViewState.baseLayouts.length,
      focusedLayoutCount:
        traceViewState.activeLayouts === traceViewState.baseLayouts
          ? 0
          : traceViewState.activeLayouts.length,
      preparedForegroundSceneCount: traceViewState.renderSnapshot.foregroundScenes.length,
      preparedOverviewSceneCount: traceViewState.renderSnapshot.overviewScenes.length,
      preparedForegroundRowCount: countPreparedSceneRows(
        traceViewState.renderSnapshot.foregroundScenes,
      ),
      preparedForegroundSpanCount: countPreparedSceneSpans(
        traceViewState.renderSnapshot.foregroundScenes,
      ),
      preparedOverviewRowCount: countPreparedSceneRows(
        traceViewState.renderSnapshot.overviewScenes,
      ),
      preparedOverviewSpanCount: countPreparedSceneSpans(
        traceViewState.renderSnapshot.overviewScenes,
      ),
      buildPhaseTimings: traceViewState.buildPhaseTimings,
      traceEngineRetainedSizeBytes: retainedSizeEstimate?.sizes.traceViewStateSizeBytes ?? null,
      traceLayoutSizeBytes: retainedSizeEstimate?.sizes.traceLayoutSizeBytes ?? null,
      traceDeckInputsSizeBytes: retainedSizeEstimate?.sizes.traceDeckInputsSizeBytes ?? null,
      retainedSizeEstimateDurationMs: retainedSizeEstimate?.durationMs ?? null,
    };
  }

  private syncCollapseRuntimeInputs(): void {
    this.collapseRuntime = reduceTraceCollapseRuntimeState(this.collapseRuntime, {
      type: 'syncInputs',
      inputs: this.buildCollapseRuntimeInputs(),
    });
  }

  /** Publishes minimap visibility without rebuilding foreground trace geometry. */
  private publishOverviewSnapshot(
    reason: TraceEngineUpdate['reason'],
    previousSnapshot: TraceEngineSnapshot,
  ): TraceEngineUpdate {
    const isOverviewEnabled = isTraceEngineOverviewEnabled(this.inputs.settings, this.selection);
    const { traceViewState, preparedOverviewScenes } = updateTraceViewStateOverview({
      traceViewState: previousSnapshot.traceViewState,
      sourceTraceGraphs: previousSnapshot.traceGraphs,
      settings: this.inputs.settings,
      colorScheme: this.inputs.colorScheme ?? DEFAULT_TRACE_COLOR_SCHEME,
      collapsedActivityAggregation: this.inputs.collapsedActivityAggregation,
      isOverviewEnabled,
      shouldPrepareOverviewData: this.inputs.settings.showOverview,
      preparedOverviewScenes: previousSnapshot.preparedOverviewScenes,
      layoutTimingKey: this.inputs.layoutTimingKey,
      getTraceModelMatrixForGraph: (graphIndex) =>
        graphIndex === 1
          ? createTraceComparisonModelMatrix(
              this.inputs.settings.traceOffsetMs,
              this.inputs.settings.traceScale,
            )
          : undefined,
    });
    this.revision += 1;
    this.lastUpdateReason = reason;
    this.snapshot = {
      ...previousSnapshot,
      revision: this.revision,
      settings: this.inputs.settings,
      isOverviewEnabled,
      shouldPrepareOverviewData: this.inputs.settings.showOverview,
      preparedOverviewScenes,
      traceViewState,
    };
    const update = buildTraceEngineUpdate(reason, previousSnapshot, this.snapshot);
    this.listeners.forEach((listener) => listener(update));
    return update;
  }

  /** Publishes bounded comparison-overlay changes without rebuilding layouts or base row data. */
  private publishComparisonOverlaySnapshot(
    reason: TraceEngineUpdate['reason'],
    previousSnapshot: TraceEngineSnapshot,
  ): TraceEngineUpdate {
    this.revision += 1;
    this.lastUpdateReason = reason;
    this.snapshot = {
      ...previousSnapshot,
      revision: this.revision,
      traceViewState: decorateTraceViewStateComparisonOverlay(
        previousSnapshot.traceViewState,
        this.inputs.comparisonOverlay,
      ),
    };
    const update = buildTraceEngineUpdate(reason, previousSnapshot, this.snapshot);
    this.listeners.forEach((listener) => listener(update));
    return update;
  }

  /**
   * Publishes overlay-only selection changes without rebuilding layouts or render data.
   */
  private publishSelectionSnapshot(
    reason: TraceEngineUpdate['reason'],
    previousSnapshot: TraceEngineSnapshot,
  ): TraceEngineUpdate {
    this.revision += 1;
    this.lastUpdateReason = reason;
    const renderedDependencySources = buildTracePreparedSelectedDependencySources(
      previousSnapshot.primaryTraceGraph,
      this.selection,
      previousSnapshot.traceViewState.activeLayouts[0],
      this.inputs.settings,
    );
    this.snapshot = {
      ...previousSnapshot,
      revision: this.revision,
      selectedSpanRefs: this.selection.selectedSpanRefs,
      focusedSpanRef: this.selection.focusedSpanRef,
      selectedSpans: buildTraceSelectedSpans(
        previousSnapshot.primaryTraceGraph,
        this.selection.selectedSpanRefs,
      ),
      extendedSelectionSpanRefs: this.selection.extendedSelectionSpanRefs,
      selectedSameProcessDependencyRefs:
        this.selection.selectedSameProcessDependencyRefs.length > 0
          ? new TracePreparedSelectedSameProcessDependencyRefSet({
              dependencyRefs: this.selection.selectedSameProcessDependencyRefs,
              traceGraph: previousSnapshot.primaryTraceGraph,
              directionByRef: this.selection.selectedSameProcessDependencyDirectionByRef,
              sourcesByProcessId:
                renderedDependencySources.selectedSameProcessDependencySourcesByProcessId,
            })
          : undefined,
      selectedCrossProcessDependencyRefs:
        this.selection.selectedCrossProcessDependencyRefs.length > 0
          ? new Set(this.selection.selectedCrossProcessDependencyRefs)
          : undefined,
      selectedSameProcessDependencyDirectionByRef:
        this.selection.selectedSameProcessDependencyDirectionByRef,
      selectedCrossProcessDependencyDirectionByRef:
        this.selection.selectedCrossProcessDependencyDirectionByRef,
      ...renderedDependencySources,
      isOverviewEnabled: isTraceEngineOverviewEnabled(this.inputs.settings, this.selection),
    };
    const update = buildTraceEngineUpdate(reason, previousSnapshot, this.snapshot);
    this.listeners.forEach((listener) => listener(update));
    return update;
  }

  /**
   * Publishes comparison-transform-only settings changes without rebuilding prepared geometry.
   */
  private publishComparisonTransformSnapshot(
    reason: TraceEngineUpdate['reason'],
    previousSnapshot: TraceEngineSnapshot,
  ): TraceEngineUpdate {
    this.revision += 1;
    this.lastUpdateReason = reason;
    this.snapshot = {
      ...previousSnapshot,
      revision: this.revision,
      settings: this.inputs.settings,
      preparedOverviewScenes: previousSnapshot.preparedOverviewScenes
        ? updateTracePreparedSceneComparisonTransforms(
            previousSnapshot.preparedOverviewScenes,
            this.inputs.settings,
          )
        : undefined,
      traceViewState: updateTraceViewStateComparisonTransforms(
        previousSnapshot.traceViewState,
        this.inputs.settings,
      ),
    };
    const update = buildTraceEngineUpdate(reason, previousSnapshot, this.snapshot);
    this.listeners.forEach((listener) => listener(update));
    return update;
  }

  /** Opens the minimum process, thread, and lane depth required by one exact span ref. */
  private revealSpanIfHidden(spanRef: SpanRef, graphIndex: number): boolean {
    const graph = this.snapshot.traceGraphs[graphIndex];
    if (!graph || !graph.isSpanVisible(spanRef)) {
      return false;
    }
    const previousCollapseState = this.collapseRuntime.collapseState;
    const previousFoldState = this.spanLaneFoldState;
    const processRef = graph.getProcessRefBySpanRef(spanRef);
    const threadRef = graph.getThreadRefBySpanRef(spanRef);
    const graphState = this.collapseRuntime.collapseState.graphs[graphIndex];
    if (processRef != null && graphState?.collapsedProcessRefs.has(processRef)) {
      this.collapseRuntime = reduceTraceCollapseRuntimeState(this.collapseRuntime, {
        type: 'toggleProcess',
        traceGraphs: this.snapshot.traceGraphs,
        graphIndex,
        processRef,
      });
    }
    if (
      threadRef != null &&
      this.collapseRuntime.collapseState.graphs[graphIndex]?.collapsedThreadRefs.has(threadRef)
    ) {
      this.collapseRuntime = reduceTraceCollapseRuntimeState(this.collapseRuntime, {
        type: 'toggleThread',
        graphIndex,
        threadRef,
      });
    }
    this.spanLaneFoldState = revealTraceSpanLaneFold({
      foldState: this.spanLaneFoldState,
      traceGraphs: this.snapshot.traceGraphs,
      traceLayouts: this.snapshot.traceViewState.baseLayouts,
      graphIndex,
      spanRef,
    });
    return (
      previousCollapseState !== this.collapseRuntime.collapseState ||
      previousFoldState !== this.spanLaneFoldState
    );
  }

  private buildCollapseRuntimeInputs() {
    return {
      traceGraphs: this.getTraceGraphsForInputs(),
      primaryTraceGraph: this.inputs.traceGraph,
      defaultExpandProcess: this.inputs.defaultExpandProcess,
      defaultExpandedProcessIds: this.inputs.defaultExpandedProcessIds,
      defaultCollapsedProcessIds: this.inputs.defaultCollapsedProcessIds,
      selectedSpanRefs:
        this.selection.focusedSpanRef == null
          ? this.selection.selectedSpanRefs
          : [this.selection.focusedSpanRef, ...this.selection.selectedSpanRefs],
      defaultSelectedSpanRefs: this.inputs.defaultSelectedSpanRefs,
      extendedSelectionSpanRefs:
        this.inputs.expandExtendedSelectionProcesses === false
          ? []
          : this.selection.extendedSelectionSpanRefs,
    };
  }

  private getTraceGraphsForInputs(): readonly TraceGraph[] {
    return getTraceLayoutGraphs({
      traceGraph: this.inputs.traceGraph,
      secondaryTraceGraph: this.inputs.secondaryTraceGraph ?? undefined,
      processLayoutMode: this.inputs.settings.processLayoutMode,
    });
  }

  private rebuildSnapshot(
    reason: TraceEngineUpdate['reason'],
    previousSnapshot: TraceEngineSnapshot | null,
    emit: boolean,
    options: TraceEngineRebuildSnapshotOptions = {},
  ): TraceEngineUpdate | null {
    const traceGraphs = this.getTraceGraphsForInputs();
    const collapseState = cloneTraceLayoutCollapseStateForGraphs(
      this.collapseRuntime.collapseState,
      traceGraphs,
    );
    const { minTimeMs } = this.inputs.traceGraph.getTimeBounds();
    const shouldPrepareOverviewData = Boolean(this.inputs.settings.showOverview);
    const isOverviewEnabled = isTraceEngineOverviewEnabled(this.inputs.settings, this.selection);
    const focusLayoutSelectedSpanRefs =
      this.selection.focusedSpanRef == null
        ? this.selection.selectedSpanRefs
        : [this.selection.focusedSpanRef];
    const traceViewRenderInputs = buildTraceViewRenderInputs({
      traceGraph: this.inputs.traceGraph,
      selectedSpanRefs: focusLayoutSelectedSpanRefs,
      extendedSelectionSpanRefs: this.selection.extendedSelectionSpanRefs,
      selectedSameProcessDependencyRefs:
        this.selection.selectedSameProcessDependencyRefs.length > 0
          ? new Set(this.selection.selectedSameProcessDependencyRefs)
          : undefined,
      selectedCrossProcessDependencyRefs:
        this.selection.selectedCrossProcessDependencyRefs.length > 0
          ? new Set(this.selection.selectedCrossProcessDependencyRefs)
          : undefined,
      isExtendedSelection: this.selection.focusedSpanRef != null,
    });
    const baseTraceViewState = buildTraceViewState({
      baseLayouts: options.baseLayouts,
      baseLayoutExpansionState: options.baseLayoutExpansionState,
      collapseInvariantRenderSnapshot: options.collapseInvariantRenderSnapshot,
      previousForegroundScenes: options.previousForegroundScenes,
      changedProcessRefsByGraph: options.changedProcessRefsByGraph,
      traceGraphs,
      sourceTraceGraphs: traceGraphs,
      primaryTraceGraph: traceGraphs[0] ?? this.inputs.traceGraph,
      paths: this.inputs.paths,
      settings: this.inputs.settings,
      colorScheme: this.inputs.colorScheme ?? DEFAULT_TRACE_COLOR_SCHEME,
      collapseState,
      threadLaneLayoutOverrides: buildTraceSpanLaneLayoutOverrides({
        traceGraphs,
        foldState: this.spanLaneFoldState,
      }),
      layoutTopPadding: this.inputs.layoutTopPadding,
      layoutTimingKey: this.inputs.layoutTimingKey,
      minTimeMs,
      buildMinimapLayouts: shouldPrepareOverviewData,
      focusedSelectionSpanRefs: traceViewRenderInputs.focusedSelectionSpanRefs,
      showCollapsedActivitySummary: this.inputs.showCollapsedActivitySummary ?? false,
      collapsedActivityAggregation: this.inputs.collapsedActivityAggregation,
      isOverviewEnabled,
      globalEventYPosition: this.inputs.globalEventYPosition,
      getTraceModelMatrixForGraph: (graphIndex) =>
        graphIndex === 1
          ? createTraceComparisonModelMatrix(
              this.inputs.settings.traceOffsetMs,
              this.inputs.settings.traceScale,
            )
          : undefined,
    });
    const traceViewState = decorateTraceViewStateComparisonOverlay(
      baseTraceViewState,
      this.inputs.comparisonOverlay,
    );
    const prunedTraceViewState = this.pruneThreadCollapseState(
      traceGraphs,
      traceViewState,
      collapseState,
    );
    this.revision += 1;
    this.lastUpdateReason = reason;
    const primaryTraceGraph = traceGraphs[0] ?? this.inputs.traceGraph;
    const renderedDependencySources = buildTracePreparedSelectedDependencySources(
      primaryTraceGraph,
      this.selection,
      prunedTraceViewState.activeLayouts[0],
      this.inputs.settings,
    );
    this.snapshot = {
      revision: this.revision,
      traceGraph: this.inputs.traceGraph,
      secondaryTraceGraph: this.inputs.secondaryTraceGraph ?? undefined,
      traceGraphs,
      primaryTraceGraph,
      traceStyle: this.inputs.traceStyle,
      settings: this.inputs.settings,
      colorScheme: this.inputs.colorScheme ?? DEFAULT_TRACE_COLOR_SCHEME,
      paths: this.inputs.paths,
      selectedSpanRefs: this.selection.selectedSpanRefs,
      focusedSpanRef: this.selection.focusedSpanRef,
      selectedSpans: buildTraceSelectedSpans(primaryTraceGraph, this.selection.selectedSpanRefs),
      extendedSelectionSpanRefs: this.selection.extendedSelectionSpanRefs,
      extendedSelectionMode: this.inputs.extendedSelectionMode ?? 'none',
      highlightedSpanRefs: this.inputs.highlightedSpanRefs,
      selectedSameProcessDependencyRefs:
        this.selection.selectedSameProcessDependencyRefs.length > 0
          ? new TracePreparedSelectedSameProcessDependencyRefSet({
              dependencyRefs: this.selection.selectedSameProcessDependencyRefs,
              traceGraph: primaryTraceGraph,
              directionByRef: this.selection.selectedSameProcessDependencyDirectionByRef,
              sourcesByProcessId:
                renderedDependencySources.selectedSameProcessDependencySourcesByProcessId,
            })
          : undefined,
      selectedCrossProcessDependencyRefs:
        this.selection.selectedCrossProcessDependencyRefs.length > 0
          ? new Set(this.selection.selectedCrossProcessDependencyRefs)
          : undefined,
      selectedSameProcessDependencyDirectionByRef:
        this.selection.selectedSameProcessDependencyDirectionByRef,
      selectedCrossProcessDependencyDirectionByRef:
        this.selection.selectedCrossProcessDependencyDirectionByRef,
      ...renderedDependencySources,
      collapseState: this.collapseRuntime.collapseState,
      serializedExpandedProcessIds: this.collapseRuntime.serializedExpandedProcessIds,
      serializedCollapsedProcessIds: this.collapseRuntime.serializedCollapsedProcessIds,
      layoutTimingKey: this.inputs.layoutTimingKey,
      layoutTopPadding: this.inputs.layoutTopPadding ?? 0,
      showCollapsedActivitySummary: this.inputs.showCollapsedActivitySummary ?? false,
      collapsedActivityAggregation: this.inputs.collapsedActivityAggregation,
      isOverviewEnabled,
      shouldPrepareOverviewData,
      preparedOverviewScenes:
        prunedTraceViewState.renderSnapshot.overviewScenes.length > 0
          ? prunedTraceViewState.renderSnapshot.overviewScenes
          : undefined,
      traceViewState: prunedTraceViewState,
    };
    const update = buildTraceEngineUpdate(reason, previousSnapshot, this.snapshot);
    if (emit) {
      this.listeners.forEach((listener) => listener(update));
    }
    return update;
  }

  private pruneThreadCollapseState(
    traceGraphs: readonly TraceGraph[],
    traceViewState: TraceViewState,
    collapseState: TraceLayoutCollapseState,
  ): TraceViewState {
    if (!hasTraceEngineThreadCollapseOverrides(collapseState)) {
      return traceViewState;
    }
    const pruneRequest = buildTraceLayoutThreadPruneRequest({
      traceLayouts: traceViewState.baseLayouts,
    });
    const nextCollapseRuntime = reduceTraceCollapseRuntimeState(this.collapseRuntime, {
      type: 'pruneThreads',
      validThreadRefsByGraph: pruneRequest.validThreadRefsByGraph,
    });
    if (nextCollapseRuntime === this.collapseRuntime) {
      return traceViewState;
    }
    this.collapseRuntime = nextCollapseRuntime;
    const prunedCollapseState = cloneTraceLayoutCollapseStateForGraphs(
      this.collapseRuntime.collapseState,
      traceGraphs,
    );
    const { minTimeMs } = this.inputs.traceGraph.getTimeBounds();
    const traceViewRenderInputs = buildTraceViewRenderInputs({
      traceGraph: this.inputs.traceGraph,
      selectedSpanRefs:
        this.selection.focusedSpanRef == null
          ? this.selection.selectedSpanRefs
          : [this.selection.focusedSpanRef],
      extendedSelectionSpanRefs: this.selection.extendedSelectionSpanRefs,
      selectedSameProcessDependencyRefs:
        this.selection.selectedSameProcessDependencyRefs.length > 0
          ? new Set(this.selection.selectedSameProcessDependencyRefs)
          : undefined,
      selectedCrossProcessDependencyRefs:
        this.selection.selectedCrossProcessDependencyRefs.length > 0
          ? new Set(this.selection.selectedCrossProcessDependencyRefs)
          : undefined,
      isExtendedSelection: this.selection.focusedSpanRef != null,
    });
    return buildTraceViewState({
      traceGraphs,
      sourceTraceGraphs: traceGraphs,
      primaryTraceGraph: traceGraphs[0] ?? this.inputs.traceGraph,
      paths: this.inputs.paths,
      settings: this.inputs.settings,
      colorScheme: this.inputs.colorScheme ?? DEFAULT_TRACE_COLOR_SCHEME,
      collapseState: prunedCollapseState,
      layoutTopPadding: this.inputs.layoutTopPadding,
      layoutTimingKey: this.inputs.layoutTimingKey,
      minTimeMs,
      buildMinimapLayouts: Boolean(this.inputs.settings.showOverview),
      focusedSelectionSpanRefs: traceViewRenderInputs.focusedSelectionSpanRefs,
      showCollapsedActivitySummary: this.inputs.showCollapsedActivitySummary ?? false,
      collapsedActivityAggregation: this.inputs.collapsedActivityAggregation,
      isOverviewEnabled: isTraceEngineOverviewEnabled(this.inputs.settings, this.selection),
      globalEventYPosition: this.inputs.globalEventYPosition,
      getTraceModelMatrixForGraph: (graphIndex) =>
        graphIndex === 1
          ? createTraceComparisonModelMatrix(
              this.inputs.settings.traceOffsetMs,
              this.inputs.settings.traceScale,
            )
          : undefined,
    });
  }
}

/** Returns whether current collapse state contains thread overrides worth pruning. */
function hasTraceEngineThreadCollapseOverrides(collapseState: TraceLayoutCollapseState): boolean {
  return collapseState.graphs.some(
    (graphState) =>
      graphState.collapsedThreadRefs.size > 0 || graphState.expandedThreadRefs.size > 0,
  );
}

/** On-demand retained-size estimate returned by TraceEngine diagnostics. */
type TraceEngineRetainedSizeEstimate = {
  /** On-demand retained-size estimate for current engine render outputs. */
  readonly sizes: ReturnType<typeof estimateTraceViewStateRetainedSize>;
  /** Time spent producing the on-demand retained-size estimate. */
  readonly durationMs: number;
};

/** Runs TraceEngine retained-size estimation only for explicit diagnostic requests. */
function buildTraceEngineRetainedSizeEstimate(params: {
  /** Current prepared TraceViewState owned by the engine. */
  traceViewState: TraceViewState;
  /** Whether this diagnostic read explicitly requested retained-size estimates. */
  includeRetainedSizeEstimates: boolean;
}): TraceEngineRetainedSizeEstimate | null {
  if (!params.includeRetainedSizeEstimates) {
    return null;
  }
  const estimateStartTime = performance.now();
  const sizes = estimateTraceViewStateRetainedSize(params.traceViewState);
  return {
    sizes,
    durationMs: performance.now() - estimateStartTime,
  };
}

/** Counts prepared process rows retained across one graph-scene collection. */
function countPreparedSceneRows(scenes: readonly TracePreparedGraphScene[]): number {
  return scenes.reduce((rowCount, scene) => rowCount + scene.rows.length, 0);
}

/** Counts prepared span refs retained across one graph-scene collection. */
function countPreparedSceneSpans(scenes: readonly TracePreparedGraphScene[]): number {
  return scenes.reduce(
    (spanCount, scene) =>
      spanCount +
      scene.rows.reduce(
        (rowSpanCount, row) => rowSpanCount + (row.binaryBlockData?.data.length ?? 0),
        0,
      ),
    0,
  );
}

/** Normalizes optional TraceEngine inputs into stable mounted-engine defaults. */
function normalizeTraceEngineInputs(inputs: TraceEngineInputs): TraceEngineInputs {
  return {
    ...inputs,
    secondaryTraceGraph: inputs.secondaryTraceGraph ?? undefined,
    selectedSpanRefs: inputs.selectedSpanRefs ?? [],
    selectionPolicy: inputs.selectionPolicy ?? { type: 'raw' },
    extendedSelectionMode: inputs.extendedSelectionMode ?? 'none',
    defaultExpandedProcessIds: inputs.defaultExpandedProcessIds ?? [],
    defaultCollapsedProcessIds: inputs.defaultCollapsedProcessIds ?? [],
    defaultSelectedSpanRefs: inputs.defaultSelectedSpanRefs ?? [],
    expandExtendedSelectionProcesses: inputs.expandExtendedSelectionProcesses ?? true,
    showCollapsedActivitySummary: inputs.showCollapsedActivitySummary ?? false,
    layoutTopPadding: inputs.layoutTopPadding ?? 0,
    globalEventYPosition: inputs.globalEventYPosition ?? DEFAULT_TRACE_GLOBAL_EVENT_Y_POSITION,
  };
}

/** Builds the exact selected-span and dependency state retained by TraceEngine. */
function buildTraceEngineSelectionState(params: {
  /** Current normalized engine inputs owning selected-graph context. */
  inputs: TraceEngineInputs;
  /** Explicit selected span refs before dependency-chain expansion. */
  selectedSpanRefs: readonly SpanRef[];
  /** Span ref whose dependency context should own compact focus, or null for full layout. */
  focusedSpanRef: SpanRef | null;
  /** Optional visible same-process dependency refs selected by the caller. */
  selectedSameProcessDependencyRefs?: readonly SameProcessDependencyRef[];
  /** Optional visible cross-process dependency refs selected by the caller. */
  selectedCrossProcessDependencyRefs?: readonly CrossProcessDependencyRef[];
  /** Optional same-process dependency directions selected by the caller. */
  selectedSameProcessDependencyDirectionByRef?: ReadonlyMap<
    SameProcessDependencyRef,
    TraceSelectedDependencyDirection
  >;
  /** Optional cross-process dependency directions selected by the caller. */
  selectedCrossProcessDependencyDirectionByRef?: ReadonlyMap<
    CrossProcessDependencyRef,
    TraceSelectedDependencyDirection
  >;
}): TraceEngineSelectionState {
  const selectedSpanRefs = [...new Set(params.selectedSpanRefs)];
  if (selectedSpanRefs.length === 0) {
    return createEmptyTraceEngineSelectionState();
  }
  const focusedSpanRef = params.focusedSpanRef;
  const primarySpanRef = focusedSpanRef ?? selectedSpanRefs[0];
  const selectedSameProcessDependencyRefs = [...(params.selectedSameProcessDependencyRefs ?? [])];
  const selectedCrossProcessDependencyRefs = [...(params.selectedCrossProcessDependencyRefs ?? [])];
  const explicitDependencySelection: TraceEngineExplicitDependencySelection | undefined =
    selectedSameProcessDependencyRefs.length > 0 ||
    selectedCrossProcessDependencyRefs.length > 0 ||
    (params.selectedSameProcessDependencyDirectionByRef?.size ?? 0) > 0 ||
    (params.selectedCrossProcessDependencyDirectionByRef?.size ?? 0) > 0
      ? {
          sameProcessDependencyRefs: selectedSameProcessDependencyRefs,
          crossProcessDependencyRefs: selectedCrossProcessDependencyRefs,
          sameProcessDependencyDirectionByRef: params.selectedSameProcessDependencyDirectionByRef,
          crossProcessDependencyDirectionByRef: params.selectedCrossProcessDependencyDirectionByRef,
        }
      : undefined;
  const selectionPolicy = params.inputs.selectionPolicy ?? { type: 'raw' };
  if (selectionPolicy.type === 'immediate-visible-dependencies' && focusedSpanRef == null) {
    const immediateDependencyRefs = getImmediateDependencyRefsForSpan(
      params.inputs.traceGraph,
      primarySpanRef,
    );
    const selectedSameProcessDependencyRefsWithImmediate = dedupeRefs([
      ...immediateDependencyRefs.sameProcessDependencyRefs,
      ...selectedSameProcessDependencyRefs,
    ]);
    const selectedCrossProcessDependencyRefsWithImmediate = dedupeRefs([
      ...immediateDependencyRefs.crossProcessDependencyRefs,
      ...selectedCrossProcessDependencyRefs,
    ]);
    const dependencyDirections = mergeTraceSelectedDependencyDirectionMaps(
      buildTraceSelectedDependencyDirectionMaps({
        incomingSameProcessDependencyRefs:
          immediateDependencyRefs.incomingSameProcessDependencyRefs,
        incomingCrossProcessDependencyRefs:
          immediateDependencyRefs.incomingCrossProcessDependencyRefs,
        outgoingSameProcessDependencyRefs:
          immediateDependencyRefs.outgoingSameProcessDependencyRefs,
        outgoingCrossProcessDependencyRefs:
          immediateDependencyRefs.outgoingCrossProcessDependencyRefs,
      }),
      params.selectedSameProcessDependencyDirectionByRef,
      params.selectedCrossProcessDependencyDirectionByRef,
    );
    return {
      selectedSpanRefs,
      focusedSpanRef,
      extendedSelectionSpanRefs: [],
      selectedSameProcessDependencyRefs: selectedSameProcessDependencyRefsWithImmediate,
      selectedCrossProcessDependencyRefs: selectedCrossProcessDependencyRefsWithImmediate,
      selectedSameProcessDependencyDirectionByRef:
        dependencyDirections.sameProcessDependencyDirectionByRef,
      selectedCrossProcessDependencyDirectionByRef:
        dependencyDirections.crossProcessDependencyDirectionByRef,
      explicitDependencySelection,
      isExtendedSelection: focusedSpanRef != null,
    };
  }
  if (
    selectionPolicy.type === 'dependency-chain' ||
    selectionPolicy.type === 'immediate-visible-dependencies'
  ) {
    // Focus always needs the complete visible dependency closure, even when ordinary clicks use
    // immediate-only overlays. An empty keyword filter includes every visible dependency kind.
    const dependencySelectionKeywords =
      selectionPolicy.type === 'dependency-chain' ? selectionPolicy.keywords : undefined;
    const shouldTraverseDependencyChain =
      focusedSpanRef != null ||
      (dependencySelectionKeywords?.length === 1 &&
        dependencySelectionKeywords[0]?.toUpperCase() === 'PARENT');
    if (!shouldTraverseDependencyChain) {
      const immediateDependencyRefs = getImmediateDependencyRefsForSpan(
        params.inputs.traceGraph,
        primarySpanRef,
        new Set(dependencySelectionKeywords ?? []),
      );
      const selectedSameProcessDependencyRefsWithImmediate = dedupeRefs([
        ...immediateDependencyRefs.sameProcessDependencyRefs,
        ...selectedSameProcessDependencyRefs,
      ]);
      const selectedCrossProcessDependencyRefsWithImmediate = dedupeRefs([
        ...immediateDependencyRefs.crossProcessDependencyRefs,
        ...selectedCrossProcessDependencyRefs,
      ]);
      const immediateDependencyDirections = buildTraceSelectedDependencyDirectionMaps({
        incomingSameProcessDependencyRefs:
          immediateDependencyRefs.incomingSameProcessDependencyRefs,
        incomingCrossProcessDependencyRefs:
          immediateDependencyRefs.incomingCrossProcessDependencyRefs,
        outgoingSameProcessDependencyRefs:
          immediateDependencyRefs.outgoingSameProcessDependencyRefs,
        outgoingCrossProcessDependencyRefs:
          immediateDependencyRefs.outgoingCrossProcessDependencyRefs,
      });
      const dependencyDirectionsWithImmediate = mergeTraceSelectedDependencyDirectionMaps(
        buildTraceSelectedDependencyDirectionMaps({
          incomingSameProcessDependencyRefs: selectedSameProcessDependencyRefs,
          incomingCrossProcessDependencyRefs: selectedCrossProcessDependencyRefs,
        }),
        immediateDependencyDirections.sameProcessDependencyDirectionByRef,
        immediateDependencyDirections.crossProcessDependencyDirectionByRef,
      );
      const dependencyDirections = mergeTraceSelectedDependencyDirectionMaps(
        dependencyDirectionsWithImmediate,
        params.selectedSameProcessDependencyDirectionByRef,
        params.selectedCrossProcessDependencyDirectionByRef,
      );
      return {
        selectedSpanRefs,
        focusedSpanRef,
        extendedSelectionSpanRefs: [],
        selectedSameProcessDependencyRefs: selectedSameProcessDependencyRefsWithImmediate,
        selectedCrossProcessDependencyRefs: selectedCrossProcessDependencyRefsWithImmediate,
        selectedSameProcessDependencyDirectionByRef:
          dependencyDirections.sameProcessDependencyDirectionByRef,
        selectedCrossProcessDependencyDirectionByRef:
          dependencyDirections.crossProcessDependencyDirectionByRef,
        explicitDependencySelection,
        isExtendedSelection: false,
      };
    }
    const includeHiddenParentBridges =
      focusedSpanRef != null &&
      selectionPolicy.type === 'dependency-chain' &&
      dependencySelectionKeywords?.length === 1 &&
      dependencySelectionKeywords[0]?.toUpperCase() === 'PARENT' &&
      params.inputs.traceGraph.hasActiveSpanFilter();
    const dependencySelection =
      params.inputs.traceGraph.outgoingDependencyAdjacency.length > 0 &&
      (selectionPolicy.type === 'immediate-visible-dependencies' || includeHiddenParentBridges)
        ? getFocusedTraceSpanDependencySelection({
            traceGraph: params.inputs.traceGraph,
            spanRef: primarySpanRef,
            includeHiddenParentBridges,
          })
        : getTraceSpanDependencySelection({
            traceGraph: params.inputs.traceGraph,
            spanRef: primarySpanRef,
            keywords: new Set(dependencySelectionKeywords ?? []),
          });
    const sameProcessDependencyRefsMatchChain =
      selectedSameProcessDependencyRefs.length > 0 &&
      areScalarArraysEqual(
        selectedSameProcessDependencyRefs,
        dependencySelection.visibleSameProcessDependencyRefs,
      );
    const crossProcessDependencyRefsMatchChain =
      selectedCrossProcessDependencyRefs.length > 0 &&
      areScalarArraysEqual(
        selectedCrossProcessDependencyRefs,
        dependencySelection.visibleCrossProcessDependencyRefs,
      );
    const selectedSameProcessDependencyRefsWithChain =
      selectedSameProcessDependencyRefs.length === 0 || sameProcessDependencyRefsMatchChain
        ? dependencySelection.visibleSameProcessDependencyRefs
        : dependencySelection.visibleSameProcessDependencyRefs.length === 0
          ? selectedSameProcessDependencyRefs
          : dedupeRefs([
              ...dependencySelection.visibleSameProcessDependencyRefs,
              ...selectedSameProcessDependencyRefs,
            ]);
    const selectedCrossProcessDependencyRefsWithChain =
      selectedCrossProcessDependencyRefs.length === 0 || crossProcessDependencyRefsMatchChain
        ? dependencySelection.visibleCrossProcessDependencyRefs
        : dependencySelection.visibleCrossProcessDependencyRefs.length === 0
          ? selectedCrossProcessDependencyRefs
          : dedupeRefs([
              ...dependencySelection.visibleCrossProcessDependencyRefs,
              ...selectedCrossProcessDependencyRefs,
            ]);
    const computedDependencyDirections = buildTraceSelectedDependencyDirectionMaps({
      incomingSameProcessDependencyRefs: dependencySelection.parentSameProcessDependencyRefs,
      incomingCrossProcessDependencyRefs: dependencySelection.parentCrossProcessDependencyRefs,
      outgoingSameProcessDependencyRefs: dependencySelection.childSameProcessDependencyRefs,
      outgoingCrossProcessDependencyRefs: dependencySelection.childCrossProcessDependencyRefs,
    });
    // The direction builder owns freshly allocated Maps until immutable selection is published.
    const computedSameProcessDependencyDirections =
      computedDependencyDirections.sameProcessDependencyDirectionByRef as Map<
        SameProcessDependencyRef,
        TraceSelectedDependencyDirection
      >;
    const computedCrossProcessDependencyDirections =
      computedDependencyDirections.crossProcessDependencyDirectionByRef as Map<
        CrossProcessDependencyRef,
        TraceSelectedDependencyDirection
      >;
    if (selectedSameProcessDependencyRefs.length > 0 && !sameProcessDependencyRefsMatchChain) {
      for (const dependencyRef of selectedSameProcessDependencyRefs) {
        if (!computedSameProcessDependencyDirections.has(dependencyRef)) {
          computedSameProcessDependencyDirections.set(dependencyRef, 'incoming');
        }
      }
    }
    if (selectedCrossProcessDependencyRefs.length > 0 && !crossProcessDependencyRefsMatchChain) {
      for (const dependencyRef of selectedCrossProcessDependencyRefs) {
        if (!computedCrossProcessDependencyDirections.has(dependencyRef)) {
          computedCrossProcessDependencyDirections.set(dependencyRef, 'incoming');
        }
      }
    }
    const dependencyDirections = mergeTraceSelectedDependencyDirectionMaps(
      computedDependencyDirections,
      params.selectedSameProcessDependencyDirectionByRef,
      params.selectedCrossProcessDependencyDirectionByRef,
    );
    const extendedSelectionSpanRefs =
      focusedSpanRef == null
        ? []
        : dependencySelection.spanRefs.filter((spanRef) => spanRef !== primarySpanRef);
    return {
      selectedSpanRefs,
      focusedSpanRef,
      extendedSelectionSpanRefs,
      selectedSameProcessDependencyRefs: selectedSameProcessDependencyRefsWithChain,
      selectedCrossProcessDependencyRefs: selectedCrossProcessDependencyRefsWithChain,
      selectedSameProcessDependencyDirectionByRef:
        dependencyDirections.sameProcessDependencyDirectionByRef,
      selectedCrossProcessDependencyDirectionByRef:
        dependencyDirections.crossProcessDependencyDirectionByRef,
      explicitDependencySelection,
      isExtendedSelection: focusedSpanRef != null,
    };
  }
  const dependencyDirections = mergeTraceSelectedDependencyDirectionMaps(
    buildTraceSelectedDependencyDirectionMaps({
      incomingSameProcessDependencyRefs: selectedSameProcessDependencyRefs,
      incomingCrossProcessDependencyRefs: selectedCrossProcessDependencyRefs,
    }),
    params.selectedSameProcessDependencyDirectionByRef,
    params.selectedCrossProcessDependencyDirectionByRef,
  );
  return {
    selectedSpanRefs,
    focusedSpanRef,
    extendedSelectionSpanRefs: [],
    selectedSameProcessDependencyRefs,
    selectedCrossProcessDependencyRefs,
    selectedSameProcessDependencyDirectionByRef:
      dependencyDirections.sameProcessDependencyDirectionByRef,
    selectedCrossProcessDependencyDirectionByRef:
      dependencyDirections.crossProcessDependencyDirectionByRef,
    explicitDependencySelection,
    isExtendedSelection: focusedSpanRef != null,
  };
}

/** Builds the empty TraceEngine selection state used after clear/reset actions. */
function createEmptyTraceEngineSelectionState(): TraceEngineSelectionState {
  return {
    selectedSpanRefs: [],
    focusedSpanRef: null,
    extendedSelectionSpanRefs: [],
    selectedSameProcessDependencyRefs: [],
    selectedCrossProcessDependencyRefs: [],
    selectedSameProcessDependencyDirectionByRef: new Map(),
    selectedCrossProcessDependencyDirectionByRef: new Map(),
    isExtendedSelection: false,
  };
}

/** Returns one insertion-ordered dependency-ref list without duplicates. */
function dedupeRefs<TRef>(refs: readonly TRef[]): TRef[] {
  return [...new Set(refs)];
}

/** Overlays caller-supplied selected dependency directions on computed policy directions. */
function mergeTraceSelectedDependencyDirectionMaps(
  baseDirections: ReturnType<typeof buildTraceSelectedDependencyDirectionMaps>,
  selectedSameProcessDependencyDirectionByRef:
    ReadonlyMap<SameProcessDependencyRef, TraceSelectedDependencyDirection> | undefined,
  selectedCrossProcessDependencyDirectionByRef:
    ReadonlyMap<CrossProcessDependencyRef, TraceSelectedDependencyDirection> | undefined,
): ReturnType<typeof buildTraceSelectedDependencyDirectionMaps> {
  const hasSameProcessDirectionOverrides = hasTraceSelectedDependencyDirectionOverrides(
    baseDirections.sameProcessDependencyDirectionByRef,
    selectedSameProcessDependencyDirectionByRef,
  );
  const hasCrossProcessDirectionOverrides = hasTraceSelectedDependencyDirectionOverrides(
    baseDirections.crossProcessDependencyDirectionByRef,
    selectedCrossProcessDependencyDirectionByRef,
  );
  if (!hasSameProcessDirectionOverrides && !hasCrossProcessDirectionOverrides) {
    return baseDirections;
  }
  return {
    sameProcessDependencyDirectionByRef: hasSameProcessDirectionOverrides
      ? new Map([
          ...baseDirections.sameProcessDependencyDirectionByRef,
          ...selectedSameProcessDependencyDirectionByRef!,
        ])
      : baseDirections.sameProcessDependencyDirectionByRef,
    crossProcessDependencyDirectionByRef: hasCrossProcessDirectionOverrides
      ? new Map([
          ...baseDirections.crossProcessDependencyDirectionByRef,
          ...selectedCrossProcessDependencyDirectionByRef!,
        ])
      : baseDirections.crossProcessDependencyDirectionByRef,
  };
}

/** Returns whether caller-selected dependency directions differ from computed policy directions. */
function hasTraceSelectedDependencyDirectionOverrides<TRef>(
  computedDirections: ReadonlyMap<TRef, TraceSelectedDependencyDirection>,
  selectedDirections: ReadonlyMap<TRef, TraceSelectedDependencyDirection> | undefined,
): boolean {
  if (!selectedDirections?.size) {
    return false;
  }
  for (const [dependencyRef, direction] of selectedDirections) {
    if (computedDirections.get(dependencyRef) !== direction) {
      return true;
    }
  }
  return false;
}

/** Returns whether the current mounted selection should leave the overview visible. */
function isTraceEngineOverviewEnabled(
  settings: TraceVisSettings,
  selection: TraceEngineSelectionState,
): boolean {
  return (
    settings.showOverview &&
    !selection.isExtendedSelection &&
    !(settings.selectHidesMinimap === true && selection.selectedSpanRefs.length > 0)
  );
}

/** Materializes selected span card rows for the supplied exact span refs. */
function buildTraceSelectedSpans(
  traceGraph: Readonly<TraceGraph>,
  selectedSpanRefs: readonly SpanRef[],
): readonly TraceSelectedSpan[] {
  return selectedSpanRefs.flatMap((spanRef) => {
    const span = getTraceSelectedSpanFromRef(traceGraph, spanRef);
    return span ? [{ spanRef, span }] : [];
  });
}

/** Builds one immutable TraceEngine update payload from snapshot transitions. */
function buildTraceEngineUpdate(
  reason: TraceEngineUpdate['reason'],
  previousSnapshot: TraceEngineSnapshot | null,
  nextSnapshot: TraceEngineSnapshot,
): TraceEngineUpdate {
  const isSelectionAction =
    reason === 'selectSpan' ||
    reason === 'setSelection' ||
    reason === 'clearSelection' ||
    reason === 'toggleFocusedSelection' ||
    reason === 'clearFocusedSelection';
  return {
    revision: nextSnapshot.revision,
    reason,
    selectionChanged:
      isSelectionAction ||
      previousSnapshot == null ||
      !areScalarArraysEqual(previousSnapshot.selectedSpanRefs, nextSnapshot.selectedSpanRefs) ||
      !areScalarArraysEqual(
        [...(previousSnapshot.selectedSameProcessDependencyRefs ?? [])],
        [...(nextSnapshot.selectedSameProcessDependencyRefs ?? [])],
      ) ||
      !areScalarArraysEqual(
        [...(previousSnapshot.selectedCrossProcessDependencyRefs ?? [])],
        [...(nextSnapshot.selectedCrossProcessDependencyRefs ?? [])],
      ) ||
      !areScalarArraysEqual(
        previousSnapshot.traceViewState.focusedSelectionSpanRefs,
        nextSnapshot.traceViewState.focusedSelectionSpanRefs,
      ),
    expandedProcessIdsChanged:
      previousSnapshot == null ||
      !areScalarArraysEqual(
        previousSnapshot.serializedExpandedProcessIds,
        nextSnapshot.serializedExpandedProcessIds,
      ),
    selectedSpanRefs: nextSnapshot.selectedSpanRefs,
    selectedSpans: nextSnapshot.selectedSpans,
    selectedSameProcessDependencyRefs: [...(nextSnapshot.selectedSameProcessDependencyRefs ?? [])],
    selectedCrossProcessDependencyRefs: [
      ...(nextSnapshot.selectedCrossProcessDependencyRefs ?? []),
    ],
    isExtendedSelection: nextSnapshot.traceViewState.focusedSelectionSpanRefs.length > 0,
    serializedExpandedProcessIds: nextSnapshot.serializedExpandedProcessIds,
  };
}

/** Returns whether two normalized TraceEngine input bundles are semantically equal. */
function areTraceEngineInputsEqual(left: TraceEngineInputs, right: TraceEngineInputs): boolean {
  return (
    areTraceEngineInputsEqualExceptSelectedSpanRefs(left, right) &&
    areScalarArraysEqual(left.selectedSpanRefs ?? [], right.selectedSpanRefs ?? [])
  );
}

/** Returns whether normalized engine inputs differ only by controlled selected span refs. */
function areTraceEngineInputsEqualExceptSelectedSpanRefs(
  left: TraceEngineInputs,
  right: TraceEngineInputs,
): boolean {
  return (
    areTraceEngineInputsEqualExceptSelectedSpanRefsAndExpandedProcessIds(left, right) &&
    areScalarArraysEqual(
      left.defaultExpandedProcessIds ?? [],
      right.defaultExpandedProcessIds ?? [],
    )
  );
}

/**
 * Returns whether normalized engine inputs differ only by controlled interaction echoes.
 *
 * Selected refs and expanded process ids are compared separately against mounted engine state.
 */
function areTraceEngineInputsEqualExceptSelectedSpanRefsAndExpandedProcessIds(
  left: TraceEngineInputs,
  right: TraceEngineInputs,
): boolean {
  return (
    areTraceEngineInputsEqualExceptSelectionEchoesAndExpandedProcessIds(left, right) &&
    areScalarArraysEqual(left.defaultSelectedSpanRefs ?? [], right.defaultSelectedSpanRefs ?? [])
  );
}

/**
 * Returns whether normalized engine inputs differ only by durable interaction echoes.
 *
 * Default selected refs are compared against the mounted selection separately by the host-echo
 * guard so normal URL persistence does not rebuild layouts while unrelated URL navigation still
 * invalidates the snapshot.
 */
function areTraceEngineInputsEqualExceptSelectionEchoesAndExpandedProcessIds(
  left: TraceEngineInputs,
  right: TraceEngineInputs,
): boolean {
  return (
    areTraceEngineInputsEqualExceptSelectionEchoesExpandedProcessIdsAndComparisonOverlay(
      left,
      right,
    ) && left.comparisonOverlay === right.comparisonOverlay
  );
}

/**
 * Returns whether durable engine inputs match while ignoring caller-owned comparison overlays.
 */
function areTraceEngineInputsEqualExceptSelectionEchoesExpandedProcessIdsAndComparisonOverlay(
  left: TraceEngineInputs,
  right: TraceEngineInputs,
): boolean {
  return (
    left.traceGraph === right.traceGraph &&
    left.secondaryTraceGraph === right.secondaryTraceGraph &&
    left.traceStyle === right.traceStyle &&
    left.paths === right.paths &&
    left.settings === right.settings &&
    left.colorScheme === right.colorScheme &&
    left.highlightedSpanRefs === right.highlightedSpanRefs &&
    areTraceEngineSelectionPoliciesEqual(left.selectionPolicy, right.selectionPolicy) &&
    left.focusSelectedSpanRefs === right.focusSelectedSpanRefs &&
    left.extendedSelectionMode === right.extendedSelectionMode &&
    left.defaultExpandProcess === right.defaultExpandProcess &&
    areScalarArraysEqual(
      left.defaultCollapsedProcessIds ?? [],
      right.defaultCollapsedProcessIds ?? [],
    ) &&
    left.expandExtendedSelectionProcesses === right.expandExtendedSelectionProcesses &&
    left.showCollapsedActivitySummary === right.showCollapsedActivitySummary &&
    left.collapsedActivityAggregation === right.collapsedActivityAggregation &&
    left.layoutTimingKey === right.layoutTimingKey &&
    left.layoutTopPadding === right.layoutTopPadding &&
    left.globalEventYPosition === right.globalEventYPosition
  );
}

/** Returns whether every durable engine input except the comparison overlay is equal. */
function areTraceEngineInputsEqualExceptComparisonOverlay(
  left: TraceEngineInputs,
  right: TraceEngineInputs,
): boolean {
  return (
    areTraceEngineInputsEqualExceptSelectionEchoesExpandedProcessIdsAndComparisonOverlay(
      left,
      right,
    ) &&
    areScalarArraysEqual(left.defaultSelectedSpanRefs ?? [], right.defaultSelectedSpanRefs ?? []) &&
    areScalarArraysEqual(
      left.defaultExpandedProcessIds ?? [],
      right.defaultExpandedProcessIds ?? [],
    ) &&
    areScalarArraysEqual(left.selectedSpanRefs ?? [], right.selectedSpanRefs ?? [])
  );
}

/**
 * Classifies a full TraceViewState build from the layout identities it replaced.
 *
 * Focused selection keeps the current base layouts and swaps only active layouts; every other
 * full build is attributed to the base-relayout bucket.
 */
function getTraceEngineRelayoutProbeOutcome(
  previousSnapshot: TraceEngineSnapshot,
  nextSnapshot: TraceEngineSnapshot,
): Extract<TraceEngineInteractionProbeOutcome, 'focused-relayout' | 'base-relayout'> {
  return previousSnapshot.traceViewState.baseLayouts === nextSnapshot.traceViewState.baseLayouts &&
    previousSnapshot.traceViewState.activeLayouts !== nextSnapshot.traceViewState.activeLayouts
    ? 'focused-relayout'
    : 'base-relayout';
}

/**
 * Emits one compact TraceEngine interaction record after the operation has completed.
 */
function emitTraceEngineInteractionProbe(params: TraceEngineInteractionProbeParams): void {
  const { previousSnapshot, nextSnapshot } = params;
  const previousTraceViewState = previousSnapshot.traceViewState;
  const nextTraceViewState = nextSnapshot.traceViewState;
  const previousRenderSnapshot = previousTraceViewState.renderSnapshot;
  const nextRenderSnapshot = nextTraceViewState.renderSnapshot;
  const payload: Record<string, unknown> = {
    operation: params.operation,
    actionType: params.actionType,
    reason: params.update?.reason ?? (params.operation === 'sync' ? 'sync' : params.actionType),
    outcome: params.outcome,
    durationMs: performance.now() - params.startTimeMs,
    selectionDurationMs: params.selectionDurationMs,
    collapseRuntimeDurationMs: params.collapseRuntimeDurationMs,
    snapshotBuildDurationMs: params.snapshotBuildDurationMs,
    didBuild: params.didBuild,
    revisionBefore: previousSnapshot.revision,
    revisionAfter: nextSnapshot.revision,
    revisionChanged: previousSnapshot.revision !== nextSnapshot.revision,
    returnedUpdate: params.update != null,
    selectionChanged: params.update?.selectionChanged ?? false,
    expandedProcessIdsChanged: params.update?.expandedProcessIdsChanged ?? false,
    snapshotIdentityPreserved: previousSnapshot === nextSnapshot,
    traceViewStateIdentityPreserved: previousTraceViewState === nextTraceViewState,
    baseLayoutsIdentityPreserved:
      previousTraceViewState.baseLayouts === nextTraceViewState.baseLayouts,
    activeLayoutsIdentityPreserved:
      previousTraceViewState.activeLayouts === nextTraceViewState.activeLayouts,
    renderSnapshotIdentityPreserved: previousRenderSnapshot === nextRenderSnapshot,
    foregroundScenesIdentityPreserved:
      previousRenderSnapshot.foregroundScenes === nextRenderSnapshot.foregroundScenes,
    overviewScenesIdentityPreserved:
      previousRenderSnapshot.overviewScenes === nextRenderSnapshot.overviewScenes,
    pathDataIdentityPreserved: previousRenderSnapshot.pathData === nextRenderSnapshot.pathData,
    usedOwnedBaseLayouts: params.usedOwnedBaseLayouts ?? false,
    usedOwnedBaseLayoutExpansionState: params.usedOwnedBaseLayoutExpansionState ?? false,
    usedCollapseInvariantRenderSnapshot: params.usedCollapseInvariantRenderSnapshot ?? false,
    selectedSpanCount: nextSnapshot.selectedSpanRefs.length,
    focusedSpanCount: nextTraceViewState.focusedSelectionSpanRefs.length,
  };
  if (params.didBuild) {
    payload.buildPhaseTimings = nextTraceViewState.buildPhaseTimings;
  }
  log.probe(0, 'TraceEngine interaction', payload)();
}

/**
 * Returns whether a host sync only durably echoes interaction state already mounted by the engine.
 *
 * Accepting the matching durable inputs keeps the current collapse runtime and immutable snapshot
 * intact, so the store round-trip does not build a second layout or prepared scene.
 */
function canAcceptTraceEngineInteractionEcho(params: {
  /** Durable inputs that produced the mounted engine state. */
  readonly previousInputs: TraceEngineInputs;
  /** Durable inputs being synchronized from the host. */
  readonly nextInputs: TraceEngineInputs;
  /** Mounted selection state produced by the latest engine interaction. */
  readonly selection: TraceEngineSelectionState;
  /** Mounted expanded process ids produced by the latest engine interaction. */
  readonly serializedExpandedProcessIds: readonly string[];
}): boolean {
  const { previousInputs, nextInputs, selection, serializedExpandedProcessIds } = params;
  if (
    !areTraceEngineInputsEqualExceptSelectionEchoesAndExpandedProcessIds(previousInputs, nextInputs)
  ) {
    return false;
  }
  const selectedSpanRefsChanged = !areScalarArraysEqual(
    previousInputs.selectedSpanRefs ?? [],
    nextInputs.selectedSpanRefs ?? [],
  );
  const expandedProcessIdsChanged = !areScalarArraysEqual(
    previousInputs.defaultExpandedProcessIds ?? [],
    nextInputs.defaultExpandedProcessIds ?? [],
  );
  const defaultSelectedSpanRefsChanged = !areScalarArraysEqual(
    previousInputs.defaultSelectedSpanRefs ?? [],
    nextInputs.defaultSelectedSpanRefs ?? [],
  );
  return (
    (!selectedSpanRefsChanged ||
      areScalarArraysEqual(nextInputs.selectedSpanRefs ?? [], selection.selectedSpanRefs)) &&
    (!expandedProcessIdsChanged ||
      areScalarArraysEqual(
        nextInputs.defaultExpandedProcessIds ?? [],
        serializedExpandedProcessIds,
      )) &&
    (!defaultSelectedSpanRefsChanged ||
      areScalarArraysEqual(nextInputs.defaultSelectedSpanRefs ?? [], selection.selectedSpanRefs))
  );
}

/** Returns whether a host sync changes only the current overview visibility setting. */
function canPublishOverviewOnlySnapshot(params: {
  /** Durable inputs that produced the current snapshot. */
  readonly previousInputs: TraceEngineInputs;
  /** Durable inputs being synchronized into the engine. */
  readonly nextInputs: TraceEngineInputs;
  /** Collapse runtime that produced the current snapshot. */
  readonly previousCollapseRuntime: TraceCollapseRuntimeState;
  /** Collapse runtime after synchronizing the next inputs. */
  readonly nextCollapseRuntime: TraceCollapseRuntimeState;
}): boolean {
  return (
    params.previousInputs.settings.showOverview !== params.nextInputs.settings.showOverview &&
    params.previousCollapseRuntime.collapseState === params.nextCollapseRuntime.collapseState &&
    areScalarArraysEqual(
      params.previousCollapseRuntime.serializedExpandedProcessIds,
      params.nextCollapseRuntime.serializedExpandedProcessIds,
    ) &&
    areTraceEngineInputsEqualExceptSettings(params.previousInputs, params.nextInputs) &&
    areTraceVisSettingsEqualExceptOverview(
      params.previousInputs.settings,
      params.nextInputs.settings,
    )
  );
}

/**
 * Returns whether a sync changes only the bounded semantic comparison-overlay object.
 */
function canPublishComparisonOverlayOnlySnapshot(params: {
  /** Durable inputs that produced the current snapshot. */
  readonly previousInputs: TraceEngineInputs;
  /** Durable inputs being synchronized into the engine. */
  readonly nextInputs: TraceEngineInputs;
  /** Collapse runtime that produced the current snapshot. */
  readonly previousCollapseRuntime: TraceCollapseRuntimeState;
  /** Collapse runtime after synchronizing the next inputs. */
  readonly nextCollapseRuntime: TraceCollapseRuntimeState;
}): boolean {
  return (
    params.previousCollapseRuntime.collapseState === params.nextCollapseRuntime.collapseState &&
    areScalarArraysEqual(
      params.previousCollapseRuntime.serializedExpandedProcessIds,
      params.nextCollapseRuntime.serializedExpandedProcessIds,
    ) &&
    areTraceEngineInputsEqualExceptComparisonOverlay(params.previousInputs, params.nextInputs)
  );
}

/**
 * Returns whether the current snapshot's base layouts still match the next direct layout inputs.
 *
 * The engine owns only its current immutable base layouts. It never serializes graph, row, or
 * collapse state into a reuse key.
 */
function canUseOwnedTraceEngineBaseLayouts(params: {
  /** Durable inputs that produced the current snapshot. */
  readonly previousInputs: TraceEngineInputs;
  /** Durable inputs being synchronized into the engine. */
  readonly nextInputs: TraceEngineInputs;
  /** Collapse runtime that produced the current snapshot. */
  readonly previousCollapseRuntime: TraceCollapseRuntimeState;
  /** Collapse runtime after synchronizing the next inputs. */
  readonly nextCollapseRuntime: TraceCollapseRuntimeState;
  /** Current immutable snapshot that owns the candidate base layouts. */
  readonly previousSnapshot: TraceEngineSnapshot;
}): boolean {
  const { previousInputs, nextInputs, previousSnapshot } = params;
  return (
    params.previousCollapseRuntime.collapseState === params.nextCollapseRuntime.collapseState &&
    previousInputs.traceGraph === nextInputs.traceGraph &&
    previousInputs.secondaryTraceGraph === nextInputs.secondaryTraceGraph &&
    areTraceViewLayoutSettingsEqual(previousInputs.settings, nextInputs.settings) &&
    previousInputs.settings.showOverview === nextInputs.settings.showOverview &&
    previousInputs.layoutTimingKey === nextInputs.layoutTimingKey &&
    previousInputs.layoutTopPadding === nextInputs.layoutTopPadding &&
    previousSnapshot.traceViewState.baseLayouts.length === previousSnapshot.traceGraphs.length &&
    previousSnapshot.traceViewState.baseLayouts.every(
      (layout, graphIndex) => layout.traceGraph === previousSnapshot.traceGraphs[graphIndex],
    )
  );
}

/**
 * Returns whether the current sync changes only comparison offset/scale settings.
 *
 * The direct comparison intentionally avoids serialized reuse keys. Array-valued settings are
 * compared element-by-element so equivalent caller-owned arrays do not trigger geometry work.
 */
function canPublishComparisonTransformOnlySnapshot(params: {
  /** Durable inputs that produced the current snapshot. */
  readonly previousInputs: TraceEngineInputs;
  /** Durable inputs being synchronized into the engine. */
  readonly nextInputs: TraceEngineInputs;
  /** Collapse runtime that produced the current snapshot. */
  readonly previousCollapseRuntime: TraceCollapseRuntimeState;
  /** Collapse runtime after synchronizing the next inputs. */
  readonly nextCollapseRuntime: TraceCollapseRuntimeState;
}): boolean {
  return (
    params.previousCollapseRuntime.collapseState === params.nextCollapseRuntime.collapseState &&
    areScalarArraysEqual(
      params.previousCollapseRuntime.serializedExpandedProcessIds,
      params.nextCollapseRuntime.serializedExpandedProcessIds,
    ) &&
    areTraceEngineInputsEqualExceptSettings(params.previousInputs, params.nextInputs) &&
    areTraceVisSettingsEqualExceptComparisonTransform(
      params.previousInputs.settings,
      params.nextInputs.settings,
    )
  );
}

/** Returns whether normalized engine inputs differ only by their settings object. */
function areTraceEngineInputsEqualExceptSettings(
  left: TraceEngineInputs,
  right: TraceEngineInputs,
): boolean {
  return areTraceEngineInputsEqual({ ...left, settings: right.settings }, right);
}

/** Returns whether visualization settings differ only in minimap visibility. */
function areTraceVisSettingsEqualExceptOverview(
  left: TraceVisSettings,
  right: TraceVisSettings,
): boolean {
  return areTraceVisSettingsEqualExcept(left, right, ['showOverview']);
}

/**
 * Returns whether settings are equal after ignoring secondary-trace offset and scale.
 */
function areTraceVisSettingsEqualExceptComparisonTransform(
  left: TraceVisSettings,
  right: TraceVisSettings,
): boolean {
  return areTraceVisSettingsEqualExcept(left, right, ['traceOffsetMs', 'traceScale']);
}

/** Compares settings directly while ignoring the supplied lightweight update fields. */
function areTraceVisSettingsEqualExcept(
  left: TraceVisSettings,
  right: TraceVisSettings,
  ignoredKeys: readonly (keyof TraceVisSettings)[],
): boolean {
  const keys = new Set<keyof TraceVisSettings>([
    ...(Object.keys(left) as Array<keyof TraceVisSettings>),
    ...(Object.keys(right) as Array<keyof TraceVisSettings>),
  ]);

  for (const key of keys) {
    if (ignoredKeys.includes(key)) {
      continue;
    }
    const leftValue = left[key];
    const rightValue = right[key];
    if (Array.isArray(leftValue) || Array.isArray(rightValue)) {
      if (
        !Array.isArray(leftValue) ||
        !Array.isArray(rightValue) ||
        !areScalarArraysEqual(leftValue, rightValue)
      ) {
        return false;
      }
      continue;
    }
    if (leftValue !== rightValue) {
      return false;
    }
  }

  return true;
}

/**
 * Replaces only secondary scene model matrices while preserving prepared layouts and geometry.
 */
function updateTraceViewStateComparisonTransforms(
  traceViewState: TraceViewState,
  settings: TraceVisSettings,
): TraceViewState {
  const foregroundScenes = updateTracePreparedSceneComparisonTransforms(
    traceViewState.renderSnapshot.foregroundScenes,
    settings,
  );
  const overviewScenes = updateTracePreparedSceneComparisonTransforms(
    traceViewState.renderSnapshot.overviewScenes,
    settings,
  );
  if (
    foregroundScenes === traceViewState.renderSnapshot.foregroundScenes &&
    overviewScenes === traceViewState.renderSnapshot.overviewScenes
  ) {
    return traceViewState;
  }
  return {
    ...traceViewState,
    renderSnapshot: {
      ...traceViewState.renderSnapshot,
      foregroundScenes,
      overviewScenes,
    },
  };
}

/** Decorates only foreground scenes with bounded role-local comparison geometry. */
function decorateTraceViewStateComparisonOverlay(
  traceViewState: TraceViewState,
  overlay: TraceComparisonVisualOverlay | null | undefined,
): TraceViewState {
  const foregroundScenes = decorateTracePreparedComparisonOverlayScenes(
    traceViewState.renderSnapshot.foregroundScenes,
    overlay,
  );
  if (foregroundScenes === traceViewState.renderSnapshot.foregroundScenes) {
    return traceViewState;
  }
  return {
    ...traceViewState,
    renderSnapshot: {
      ...traceViewState.renderSnapshot,
      foregroundScenes,
    },
  };
}

/**
 * Replaces the secondary scene matrix while preserving every scene's prepared render payload.
 */
function updateTracePreparedSceneComparisonTransforms(
  scenes: readonly TracePreparedGraphScene[],
  settings: TraceVisSettings,
): readonly TracePreparedGraphScene[] {
  const secondaryScene = scenes[1];
  if (!secondaryScene) {
    return scenes;
  }
  const nextScenes = [...scenes];
  nextScenes[1] = {
    ...secondaryScene,
    modelMatrix: createTraceComparisonModelMatrix(settings.traceOffsetMs, settings.traceScale),
  };
  return nextScenes;
}

/**
 * Returns whether a selection update can publish only sparse overlay state.
 *
 * Selection may update internal expansion bookkeeping even when every rendered process row keeps
 * the same collapse state. That bookkeeping should not turn an overlay-only click into a layout or
 * scene rebuild.
 */
function canPublishOverlayOnlySelectionSnapshot(params: {
  /** Snapshot rendered before the selection update. */
  readonly previousSnapshot: TraceEngineSnapshot;
  /** Collapse runtime before selection synchronization. */
  readonly previousCollapseRuntime: TraceCollapseRuntimeState;
  /** Collapse runtime after selection synchronization. */
  readonly nextCollapseRuntime: TraceCollapseRuntimeState;
  /** Canonical selection after the update. */
  readonly selection: TraceEngineSelectionState;
}): boolean {
  return (
    params.previousCollapseRuntime.collapseState === params.nextCollapseRuntime.collapseState &&
    areScalarArraysEqual(
      params.previousCollapseRuntime.serializedExpandedProcessIds,
      params.nextCollapseRuntime.serializedExpandedProcessIds,
    ) &&
    params.previousSnapshot.focusedSpanRef === params.selection.focusedSpanRef &&
    areScalarArraysEqual(
      params.previousSnapshot.extendedSelectionSpanRefs,
      params.selection.extendedSelectionSpanRefs,
    ) &&
    (params.selection.focusedSpanRef == null ||
      (areScalarArraysEqual(
        [...(params.previousSnapshot.selectedSameProcessDependencyRefs ?? [])],
        params.selection.selectedSameProcessDependencyRefs,
      ) &&
        areScalarArraysEqual(
          [...(params.previousSnapshot.selectedCrossProcessDependencyRefs ?? [])],
          params.selection.selectedCrossProcessDependencyRefs,
        )))
  );
}

/** Returns whether two TraceEngine selection policies select the same behavior. */
function areTraceEngineSelectionPoliciesEqual(
  left: TraceEngineSelectionPolicy | undefined,
  right: TraceEngineSelectionPolicy | undefined,
): boolean {
  const normalizedLeft = left ?? { type: 'raw' as const };
  const normalizedRight = right ?? { type: 'raw' as const };
  return (
    normalizedLeft.type === normalizedRight.type &&
    (normalizedLeft.type !== 'dependency-chain' ||
      (normalizedRight.type === 'dependency-chain' &&
        areScalarArraysEqual(normalizedLeft.keywords ?? [], normalizedRight.keywords ?? [])))
  );
}

/** Returns whether two scalar arrays contain the same values in the same order. */
function areScalarArraysEqual<T>(left: readonly T[], right: readonly T[]): boolean {
  if (left === right) {
    return true;
  }
  return (
    left.length === right.length && left.every((value, valueIndex) => value === right[valueIndex])
  );
}

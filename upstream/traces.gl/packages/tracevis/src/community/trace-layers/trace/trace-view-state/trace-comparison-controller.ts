import {
  buildTraceComparisonAggregateAnalysis,
  resolveTraceComparisonSpanMatch,
} from './trace-comparison-analysis';
import { buildTraceComparisonVisualOverlay } from './trace-comparison-visual';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { SpanRef, TraceSpanId } from '../trace-graph/trace-types';
import type {
  TraceComparisonAggregateAnalysis,
  TraceComparisonMatchingAdapter,
  TraceComparisonSpanMatch,
  TraceComparisonSpanMatchStatus,
} from './trace-comparison-analysis';
import type {
  TraceComparisonOverlayPalette,
  TraceComparisonVisualOverlay,
} from './trace-comparison-visual';

/** Stable role assigned to one graph in a two-trace comparison. */
export type TraceComparisonRole = 'primary' | 'comparison';

/** One graph mounted into a stable comparison role. */
export type TraceComparisonTraceInput = {
  /** Host-owned stable identity used to distinguish trace replacement from filtered graph updates. */
  readonly id: string;
  /** Human-readable role label; the graph name is used when omitted. */
  readonly label?: string;
  /** Runtime graph mounted in this role. */
  readonly traceGraph: TraceGraph;
};

/** Graph inputs owned by one comparison controller. */
export type TraceComparisonControllerTraces = {
  /** Baseline or reference trace. */
  readonly primary: TraceComparisonTraceInput;
  /** Candidate or peer trace, or null outside comparison mode. */
  readonly comparison?: TraceComparisonTraceInput | null;
};

/** Shared viewport operations used for role-aware comparison navigation. */
export type TraceComparisonViewportPort = {
  /** Centers the shared viewport on one absolute primary-trace timestamp. */
  readonly centerOnTime: (timeMs: number) => void;
  /** Fits the shared viewport to one absolute primary-trace time window. */
  readonly fitTimeWindow: (startTimeMs: number, endTimeMs: number) => void;
  /** Resets the shared viewport to all currently rendered graph bounds. */
  readonly resetView: () => void;
};

/** Construction options for one comparison controller. */
export type TraceComparisonControllerOptions = TraceComparisonControllerTraces & {
  /** Resolves the currently mounted shared viewport, when navigation is available. */
  readonly getViewportPort?: () => TraceComparisonViewportPort | null;
  /** Whether selecting a stable span id should resolve the same unique id in the peer trace. */
  readonly linkSelectionBySpanId?: boolean;
  /** Optional initial horizontal translation applied to the comparison trace. */
  readonly traceOffsetMs?: number;
  /** Optional initial horizontal scale applied to the comparison trace. */
  readonly traceScale?: number;
};

/** Absolute timestamps paired across the primary and comparison trace roles. */
export type TraceComparisonAlignmentAnchor = {
  /** Absolute timestamp in the primary trace. */
  readonly primaryTimeMs: number;
  /** Absolute timestamp in the comparison trace. */
  readonly comparisonTimeMs: number;
  /** Optional human-readable reason for the alignment point. */
  readonly label?: string;
};

/** Alignment source represented by a comparison snapshot. */
export type TraceComparisonAlignmentMode = 'manual' | 'starts' | 'ends' | 'bounds' | 'anchors';

/** Immutable horizontal comparison transform and its supporting anchors. */
export type TraceComparisonAlignmentSnapshot = {
  /** How the current transform was established. */
  readonly mode: TraceComparisonAlignmentMode;
  /** Horizontal translation in primary layout milliseconds. */
  readonly traceOffsetMs: number;
  /** Positive horizontal scale applied to comparison-local time. */
  readonly traceScale: number;
  /** Zero, one, or two absolute timestamp pairs supporting the transform. */
  readonly anchors: readonly TraceComparisonAlignmentAnchor[];
};

/** Small immutable metadata projection for one stable trace role. */
export type TraceComparisonRoleSnapshot = {
  /** Stable comparison role. */
  readonly role: TraceComparisonRole;
  /** Host-owned trace identity. */
  readonly id: string;
  /** Human-readable trace label. */
  readonly label: string;
  /** Absolute minimum trace timestamp. */
  readonly minTimeMs: number;
  /** Absolute maximum trace timestamp. */
  readonly maxTimeMs: number;
  /** Non-negative trace duration. */
  readonly durationMs: number;
  /** Precomputed process count. */
  readonly processCount: number;
  /** Precomputed thread count. */
  readonly threadCount: number;
  /** Precomputed span count. */
  readonly spanCount: number;
  /** Precomputed dependency count. */
  readonly dependencyCount: number;
};

/** Role-qualified selected span retained by the comparison controller. */
export type TraceComparisonSelectedSpan = {
  /** Role that owns the runtime ref. */
  readonly role: TraceComparisonRole;
  /** Graph-local runtime span ref. */
  readonly spanRef: SpanRef;
  /** Stable external span id when available. */
  readonly spanId: TraceSpanId | null;
  /** Human-readable span name when available. */
  readonly name: string | null;
};

/** Result of resolving one role-qualified selection into its peer trace. */
export type TraceComparisonSelectionLinkStatus =
  | 'empty'
  | 'disabled'
  | 'missing-stable-id'
  | 'unresolved'
  | 'exact-id'
  | 'explicit'
  | 'adapter-key'
  | 'adapter-unresolved'
  | 'missing-match-key'
  | 'ambiguous-match-key'
  | 'match-truncated'
  | 'invalid-adapter';

/** Immutable role-qualified selection state. */
export type TraceComparisonSelectionSnapshot = {
  /** Role where the current selection originated. */
  readonly sourceRole: TraceComparisonRole | null;
  /** Selected primary span, if any. */
  readonly primary: TraceComparisonSelectedSpan | null;
  /** Selected comparison span, if any. */
  readonly comparison: TraceComparisonSelectedSpan | null;
  /** Whether exact stable-id linking is enabled. */
  readonly linkSelectionBySpanId: boolean;
  /** How the peer selection was resolved. */
  readonly linkStatus: TraceComparisonSelectionLinkStatus;
};

/** Absolute time window expressed in one trace role's clock. */
export type TraceComparisonTimeWindow = {
  /** Inclusive visible window start. */
  readonly startTimeMs: number;
  /** Exclusive visible window end. */
  readonly endTimeMs: number;
};

/** Immutable public snapshot of one mounted comparison session. */
export type TraceComparisonControllerSnapshot = {
  /** Stable comparison snapshot schema version. */
  readonly version: 1;
  /** Monotonic controller revision. */
  readonly revision: number;
  /** Primary trace metadata. */
  readonly primary: TraceComparisonRoleSnapshot;
  /** Comparison trace metadata, or null when only one trace is mounted. */
  readonly comparison: TraceComparisonRoleSnapshot | null;
  /** Current comparison transform and supporting anchors. */
  readonly alignment: TraceComparisonAlignmentSnapshot;
  /** Current role-qualified selection and link evidence. */
  readonly selection: TraceComparisonSelectionSnapshot;
  /** Shared viewport expressed in the primary trace clock. */
  readonly primaryVisibleTimeWindow: TraceComparisonTimeWindow;
  /** The same viewport expressed in the comparison trace clock. */
  readonly comparisonVisibleTimeWindow: TraceComparisonTimeWindow | null;
};

/** Subscriber invoked after one comparison snapshot publication. */
export type TraceComparisonControllerListener = (
  snapshot: TraceComparisonControllerSnapshot,
) => void;

/** Explicit role-qualified selection supplied by a host or future matching adapter. */
export type TraceComparisonLinkedSelection = {
  /** Role where the selection originated. */
  readonly sourceRole: TraceComparisonRole;
  /** Selected primary graph ref, or null when no primary match exists. */
  readonly primarySpanRef: SpanRef | null;
  /** Selected comparison graph ref, or null when no comparison match exists. */
  readonly comparisonSpanRef: SpanRef | null;
};

/** Optional bounded work controls for one adapter-defined selection lookup. */
export type TraceComparisonMatchSelectionOptions = {
  /** Maximum peer spans inspected before the lookup reports truncation. */
  readonly maxInspectedSpans?: number;
};

/** Result of selecting a source span through an adapter-defined exact match key. */
export type TraceComparisonMatchSelectionResult = {
  /** Published comparison controller snapshot. */
  readonly snapshot: TraceComparisonControllerSnapshot;
  /** Bounded matching evidence used to publish the selection. */
  readonly match: TraceComparisonSpanMatch;
  /** Semantic comparison card for a proven match or complete unmatched scan, otherwise null. */
  readonly visualOverlay: TraceComparisonVisualOverlay | null;
};

/** Optional bounded work and output controls for aggregate comparison analysis. */
export type TraceComparisonAggregateAnalysisOptions = {
  /** Maximum canonical spans inspected independently in each trace. */
  readonly maxInspectedSpansPerTrace?: number;
  /** Maximum adapter-defined aggregate groups retained in structured output. */
  readonly maxGroups?: number;
};

/** Optional theme and classification controls for the current linked-selection comparison card. */
export type TraceComparisonSelectionVisualOptions = {
  /** Optional human-readable card label. */
  readonly label?: string;
  /** Optional theme-owned semantic palette. */
  readonly palette?: TraceComparisonOverlayPalette;
  /** Optional non-negative duration delta treated as unchanged. */
  readonly durationChangeThresholdMs?: number;
  /** Whether a source-only unresolved selection should be represented as added or removed. */
  readonly includeUnmatched?: boolean;
};

type ActiveTraceComparisonControllerTraces = {
  /** Mounted baseline trace required by two-trace operations. */
  readonly primary: TraceComparisonTraceInput;
  /** Mounted candidate trace required by two-trace operations. */
  readonly comparison: TraceComparisonTraceInput;
};

/**
 * Owns stable roles, alignment, role-qualified selection, and synchronized navigation for at most
 * two trace graphs.
 *
 * The controller retains graph facades and small scalar state only. It does not scan trace rows,
 * build match indexes, cache prepared data, or mutate the mounted TraceEngine.
 */
export class TraceComparisonController {
  private traces: TraceComparisonControllerTraces;
  private readonly getViewportPort: () => TraceComparisonViewportPort | null;
  private alignment: TraceComparisonAlignmentSnapshot;
  private selection: TraceComparisonSelectionSnapshot;
  private primaryVisibleTimeWindow: TraceComparisonTimeWindow;
  private snapshot: TraceComparisonControllerSnapshot;
  private revision = 1;
  private disposed = false;
  private readonly listeners = new Set<TraceComparisonControllerListener>();

  /** Creates one comparison controller from primary and optional comparison graphs. */
  constructor(options: TraceComparisonControllerOptions) {
    validateTraceInput(options.primary, 'primary');
    if (options.comparison) {
      validateTraceInput(options.comparison, 'comparison');
    }
    this.traces = { primary: options.primary, comparison: options.comparison ?? null };
    this.getViewportPort = options.getViewportPort ?? (() => null);
    this.alignment = buildManualAlignment(options.traceOffsetMs ?? 0, options.traceScale ?? 1);
    this.selection = buildEmptySelection(options.linkSelectionBySpanId !== false);
    this.primaryVisibleTimeWindow = getFullTraceWindow(options.primary.traceGraph);
    this.snapshot = this.buildSnapshot();
  }

  /** Returns the latest immutable comparison snapshot. */
  getSnapshot(): TraceComparisonControllerSnapshot {
    return this.snapshot;
  }

  /** Returns the currently mounted graph for one stable role. */
  getTraceGraph(role: TraceComparisonRole): TraceGraph | null {
    return getTraceInput(this.traces, role)?.traceGraph ?? null;
  }

  /** Subscribes to comparison snapshot publications. */
  subscribe(listener: TraceComparisonControllerListener): () => void {
    this.assertActive();
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Synchronizes graph replacements while preserving only evidence that is still safe to reuse.
   *
   * Stable-id selections rebind across same-role graph refreshes. Adapter-derived peers clear
   * until the host reruns the adapter, and bounds changes recompute evidence-backed alignment.
   */
  syncTraces(traces: TraceComparisonControllerTraces): TraceComparisonControllerSnapshot {
    this.assertActive();
    validateTraceInput(traces.primary, 'primary');
    if (traces.comparison) {
      validateTraceInput(traces.comparison, 'comparison');
    }
    const nextTraces = { primary: traces.primary, comparison: traces.comparison ?? null };
    const identitiesEqual = haveSameTraceRoleIdentities(this.traces, nextTraces);
    const graphsEqual = haveSameTraceRoleGraphs(this.traces, nextTraces);
    const boundsEqual = haveSameTraceRoleBounds(this.traces, nextTraces);
    if (identitiesEqual && haveSameTraceRoleInputs(this.traces, nextTraces)) {
      return this.snapshot;
    }

    const previousSelection = this.selection;
    this.traces = nextTraces;
    if (identitiesEqual) {
      this.selection = graphsEqual
        ? previousSelection
        : rebindSelection(previousSelection, nextTraces);
      if (!boundsEqual) {
        this.alignment = refreshAlignmentAfterBoundsChange(this.alignment, nextTraces);
      }
    } else {
      this.alignment = buildStartsAlignment(nextTraces);
      this.selection = buildEmptySelection(previousSelection.linkSelectionBySpanId);
      this.primaryVisibleTimeWindow = getFullTraceWindow(nextTraces.primary.traceGraph);
    }
    return this.publish();
  }

  /** Sets a validated manual comparison transform without inventing alignment evidence. */
  setTransform(traceOffsetMs: number, traceScale: number): TraceComparisonControllerSnapshot {
    this.assertActive();
    const nextAlignment = buildManualAlignment(traceOffsetMs, traceScale);
    if (areAlignmentsEqual(this.alignment, nextAlignment)) {
      return this.snapshot;
    }
    this.alignment = nextAlignment;
    return this.publish();
  }

  /** Aligns trace starts with unit scale. */
  alignStarts(): TraceComparisonControllerSnapshot {
    this.assertActive();
    return this.setAlignment(buildStartsAlignment(this.requireComparisonTraces()));
  }

  /** Aligns trace ends with unit scale. */
  alignEnds(): TraceComparisonControllerSnapshot {
    this.assertActive();
    return this.setAlignment(buildEndsAlignment(this.requireComparisonTraces()));
  }

  /** Aligns both trace bounds by deriving scale from their start and end anchors. */
  alignBounds(): TraceComparisonControllerSnapshot {
    this.assertActive();
    return this.setAlignment(buildBoundsAlignment(this.requireComparisonTraces()));
  }

  /** Aligns one or two caller-supplied absolute timestamp pairs. */
  alignAnchors(
    anchors: readonly TraceComparisonAlignmentAnchor[],
    traceScale?: number,
  ): TraceComparisonControllerSnapshot {
    this.assertActive();
    return this.setAlignment(
      buildAlignmentFromAnchors(this.requireComparisonTraces(), anchors, traceScale, 'anchors'),
    );
  }

  /** Enables or disables exact stable-id selection linking. */
  setLinkSelectionBySpanId(enabled: boolean): TraceComparisonControllerSnapshot {
    this.assertActive();
    if (enabled === this.selection.linkSelectionBySpanId) {
      return this.snapshot;
    }
    if (isExplicitOrAdapterSelectionStatus(this.selection.linkStatus)) {
      this.selection = { ...this.selection, linkSelectionBySpanId: enabled };
      return this.publish();
    }
    this.selection = { ...this.selection, linkSelectionBySpanId: enabled };
    const selected =
      this.selection.sourceRole === 'comparison'
        ? this.selection.comparison
        : this.selection.primary;
    this.selection = selected
      ? buildAutomaticSelection(this.traces, selected.role, selected.spanRef, enabled)
      : buildEmptySelection(enabled);
    return this.publish();
  }

  /** Selects one role-qualified span and optionally links the same unique stable id in its peer. */
  selectSpan(role: TraceComparisonRole, spanRef: SpanRef): TraceComparisonControllerSnapshot {
    this.assertActive();
    this.selection = buildAutomaticSelection(
      this.traces,
      role,
      spanRef,
      this.selection.linkSelectionBySpanId,
    );
    return this.publish();
  }

  /**
   * Selects one source span and resolves an exact adapter-defined key in the peer trace.
   *
   * The peer scan is explicitly bounded and retained only for this call. Ambiguous or truncated
   * scans never guess a peer selection.
   */
  selectSpanWithMatchingAdapter(
    role: TraceComparisonRole,
    spanRef: SpanRef,
    adapter: TraceComparisonMatchingAdapter,
    options: TraceComparisonMatchSelectionOptions = {},
  ): TraceComparisonMatchSelectionResult {
    this.assertActive();
    const sourceTrace = getTraceInput(this.traces, role);
    const source = buildSelectedSpan(sourceTrace, role, spanRef);
    if (!sourceTrace || !source) {
      throw new Error(`Span ref ${String(spanRef)} is not available in the ${role} trace.`);
    }
    const targetRole = getPeerRole(role);
    const targetTrace = getTraceInput(this.traces, targetRole);
    const match = resolveTraceComparisonSpanMatch({
      sourceRole: role,
      sourceTrace,
      targetTrace,
      sourceSpanRef: spanRef,
      adapter,
      maxInspectedSpans: options.maxInspectedSpans,
    });
    const target = buildSelectedSpan(targetTrace, targetRole, match.targetSpanRef);
    this.selection = {
      sourceRole: role,
      primary: role === 'primary' ? source : target,
      comparison: role === 'comparison' ? source : target,
      linkSelectionBySpanId: this.selection.linkSelectionBySpanId,
      linkStatus: getAdapterSelectionLinkStatus(match.status),
    };
    const snapshot = this.publish();
    return {
      snapshot,
      match,
      visualOverlay:
        match.status === 'matched' || match.status === 'unresolved'
          ? this.buildSelectionVisualOverlay({ includeUnmatched: true })
          : null,
    };
  }

  /**
   * Builds bounded adapter-defined aggregate deltas without retaining trace-sized analysis state.
   */
  buildAggregateAnalysis(
    adapter: TraceComparisonMatchingAdapter,
    options: TraceComparisonAggregateAnalysisOptions = {},
  ): TraceComparisonAggregateAnalysis {
    this.assertActive();
    return buildTraceComparisonAggregateAnalysis({
      primary: this.traces.primary,
      comparison: this.traces.comparison,
      adapter,
      maxInspectedSpansPerTrace: options.maxInspectedSpansPerTrace,
      maxGroups: options.maxGroups,
    });
  }

  /**
   * Builds a bounded renderer-neutral comparison card from the current exact linked selection.
   *
   * This performs no matching and reads at most the currently selected role-local pair.
   */
  buildSelectionVisualOverlay(
    options: TraceComparisonSelectionVisualOptions = {},
  ): TraceComparisonVisualOverlay {
    this.assertActive();
    const selection = this.selection;
    const hasPair = selection.primary != null && selection.comparison != null;
    const shouldInclude = hasPair || options.includeUnmatched === true;
    return buildTraceComparisonVisualOverlay({
      primary: this.traces.primary,
      comparison: this.traces.comparison,
      pairs:
        shouldInclude && (selection.primary || selection.comparison)
          ? [
              {
                id: 'active-selection',
                label: options.label,
                primarySpanRef: selection.primary?.spanRef ?? null,
                comparisonSpanRef: selection.comparison?.spanRef ?? null,
              },
            ]
          : [],
      label: options.label,
      palette: options.palette,
      durationChangeThresholdMs: options.durationChangeThresholdMs,
      maxPairs: 1,
    });
  }

  /** Stores an explicit role-qualified pair supplied by a host or matching adapter. */
  setLinkedSelection(selection: TraceComparisonLinkedSelection): TraceComparisonControllerSnapshot {
    this.assertActive();
    const primary = buildSelectedSpan(this.traces.primary, 'primary', selection.primarySpanRef);
    const comparison = buildSelectedSpan(
      this.traces.comparison ?? null,
      'comparison',
      selection.comparisonSpanRef,
    );
    if (selection.sourceRole === 'primary' && !primary) {
      throw new Error(
        'The explicit primary source selection is not available in the primary trace.',
      );
    }
    if (selection.sourceRole === 'comparison' && !comparison) {
      throw new Error(
        'The explicit comparison source selection is not available in the comparison trace.',
      );
    }
    this.selection = {
      sourceRole: selection.sourceRole,
      primary,
      comparison,
      linkSelectionBySpanId: this.selection.linkSelectionBySpanId,
      linkStatus: primary && comparison ? 'explicit' : 'unresolved',
    };
    return this.publish();
  }

  /** Clears both role-qualified selections. */
  clearSelection(): TraceComparisonControllerSnapshot {
    this.assertActive();
    if (this.selection.sourceRole === null) {
      return this.snapshot;
    }
    this.selection = buildEmptySelection(this.selection.linkSelectionBySpanId);
    return this.publish();
  }

  /** Converts one absolute timestamp between the primary and comparison trace clocks. */
  convertTime(
    timeMs: number,
    sourceRole: TraceComparisonRole,
    targetRole: TraceComparisonRole,
  ): number {
    this.assertActive();
    assertFiniteNumber(timeMs, 'timeMs');
    if (sourceRole === targetRole) {
      return timeMs;
    }
    const traces = this.requireComparisonTraces();
    return sourceRole === 'comparison'
      ? comparisonTimeToPrimaryTime(timeMs, traces, this.alignment)
      : primaryTimeToComparisonTime(timeMs, traces, this.alignment);
  }

  /** Publishes the shared viewport after expressing it in both trace clocks. */
  observePrimaryVisibleTimeWindow(
    timeWindow: TraceComparisonTimeWindow,
  ): TraceComparisonControllerSnapshot {
    this.assertActive();
    const normalizedTimeWindow = normalizeTimeWindow(timeWindow);
    if (areTimeWindowsEqual(this.primaryVisibleTimeWindow, normalizedTimeWindow)) {
      return this.snapshot;
    }
    this.primaryVisibleTimeWindow = normalizedTimeWindow;
    return this.publish();
  }

  /** Centers the shared viewport on a timestamp expressed in either trace clock. */
  centerOnTime(role: TraceComparisonRole, timeMs: number): boolean {
    this.assertActive();
    const viewport = this.getViewportPort();
    if (!viewport) {
      return false;
    }
    const primaryTimeMs =
      role === 'primary' ? timeMs : this.convertTime(timeMs, 'comparison', 'primary');
    assertFiniteNumber(primaryTimeMs, 'timeMs');
    viewport.centerOnTime(primaryTimeMs);
    return true;
  }

  /** Fits the shared viewport to a window expressed in either trace clock. */
  fitTimeWindow(role: TraceComparisonRole, timeWindow: TraceComparisonTimeWindow): boolean {
    this.assertActive();
    const normalizedTimeWindow = normalizeTimeWindow(timeWindow);
    const viewport = this.getViewportPort();
    if (!viewport) {
      return false;
    }
    if (role === 'primary') {
      viewport.fitTimeWindow(normalizedTimeWindow.startTimeMs, normalizedTimeWindow.endTimeMs);
      return true;
    }
    const startTimeMs = this.convertTime(normalizedTimeWindow.startTimeMs, 'comparison', 'primary');
    const endTimeMs = this.convertTime(normalizedTimeWindow.endTimeMs, 'comparison', 'primary');
    viewport.fitTimeWindow(Math.min(startTimeMs, endTimeMs), Math.max(startTimeMs, endTimeMs));
    return true;
  }

  /** Resets the shared viewport to every rendered comparison bound. */
  resetView(): boolean {
    this.assertActive();
    const viewport = this.getViewportPort();
    if (!viewport) {
      return false;
    }
    viewport.resetView();
    return true;
  }

  /** Releases subscribers; repeated disposal is safe. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.listeners.clear();
  }

  /** Returns both mounted trace roles or rejects operations that require a comparison trace. */
  private requireComparisonTraces(): ActiveTraceComparisonControllerTraces {
    const comparison = this.traces.comparison;
    if (!comparison) {
      throw new Error('A comparison trace is required for this operation.');
    }
    return { primary: this.traces.primary, comparison };
  }

  /** Publishes one validated alignment only when it differs from the active transform. */
  private setAlignment(
    alignment: TraceComparisonAlignmentSnapshot,
  ): TraceComparisonControllerSnapshot {
    if (areAlignmentsEqual(this.alignment, alignment)) {
      return this.snapshot;
    }
    this.alignment = alignment;
    return this.publish();
  }

  /** Rebuilds and publishes the next immutable controller snapshot. */
  private publish(): TraceComparisonControllerSnapshot {
    this.revision += 1;
    this.snapshot = this.buildSnapshot();
    this.listeners.forEach((listener) => listener(this.snapshot));
    return this.snapshot;
  }

  /** Builds one immutable scalar snapshot without retaining derived graph-sized state. */
  private buildSnapshot(): TraceComparisonControllerSnapshot {
    return {
      version: 1,
      revision: this.revision,
      primary: buildRoleSnapshot('primary', this.traces.primary),
      comparison: this.traces.comparison
        ? buildRoleSnapshot('comparison', this.traces.comparison)
        : null,
      alignment: this.alignment,
      selection: this.selection,
      primaryVisibleTimeWindow: this.primaryVisibleTimeWindow,
      comparisonVisibleTimeWindow: this.traces.comparison
        ? convertPrimaryWindowToComparison(
            this.primaryVisibleTimeWindow,
            this.requireComparisonTraces(),
            this.alignment,
          )
        : null,
    };
  }

  /** Rejects use after lifecycle disposal. */
  private assertActive(): void {
    if (this.disposed) {
      throw new Error('TraceComparisonController has been disposed.');
    }
  }
}

/** Builds a validated manual transform without attaching alignment evidence. */
function buildManualAlignment(
  traceOffsetMs: number,
  traceScale: number,
): TraceComparisonAlignmentSnapshot {
  assertFiniteNumber(traceOffsetMs, 'traceOffsetMs');
  assertPositiveScale(traceScale);
  return { mode: 'manual', traceOffsetMs, traceScale, anchors: [] };
}

/** Builds a unit-scale transform aligned to the two trace starts when both roles exist. */
function buildStartsAlignment(
  traces: TraceComparisonControllerTraces,
): TraceComparisonAlignmentSnapshot {
  const comparison = traces.comparison;
  if (!comparison) {
    return buildManualAlignment(0, 1);
  }
  return buildAlignmentFromAnchors(
    { primary: traces.primary, comparison },
    [
      {
        primaryTimeMs: traces.primary.traceGraph.minTimeMs,
        comparisonTimeMs: comparison.traceGraph.minTimeMs,
        label: 'Trace start',
      },
    ],
    1,
    'starts',
  );
}

/** Builds a unit-scale transform aligned to the two trace ends. */
function buildEndsAlignment(
  traces: ActiveTraceComparisonControllerTraces,
): TraceComparisonAlignmentSnapshot {
  return buildAlignmentFromAnchors(
    traces,
    [
      {
        primaryTimeMs: traces.primary.traceGraph.maxTimeMs,
        comparisonTimeMs: traces.comparison.traceGraph.maxTimeMs,
        label: 'Trace end',
      },
    ],
    1,
    'ends',
  );
}

/** Builds a bounds-derived transform, falling back to start alignment for zero-width traces. */
function buildBoundsAlignment(
  traces: ActiveTraceComparisonControllerTraces,
): TraceComparisonAlignmentSnapshot {
  const primary = traces.primary.traceGraph;
  const comparison = traces.comparison.traceGraph;
  if (primary.maxTimeMs <= primary.minTimeMs || comparison.maxTimeMs <= comparison.minTimeMs) {
    return buildStartsAlignment(traces);
  }
  return buildAlignmentFromAnchors(
    traces,
    [
      {
        primaryTimeMs: primary.minTimeMs,
        comparisonTimeMs: comparison.minTimeMs,
        label: 'Trace start',
      },
      {
        primaryTimeMs: primary.maxTimeMs,
        comparisonTimeMs: comparison.maxTimeMs,
        label: 'Trace end',
      },
    ],
    undefined,
    'bounds',
  );
}

/**
 * Recomputes evidence-backed alignment after same-role graph bounds change.
 *
 * Derived and caller-supplied anchors are recomputed against fresh local trace origins. Explicit
 * manual transforms are intentionally local and remain unchanged.
 */
function refreshAlignmentAfterBoundsChange(
  alignment: TraceComparisonAlignmentSnapshot,
  traces: TraceComparisonControllerTraces,
): TraceComparisonAlignmentSnapshot {
  const comparison = traces.comparison;
  if (!comparison) {
    return buildManualAlignment(0, 1);
  }
  const activeTraces = { primary: traces.primary, comparison };
  switch (alignment.mode) {
    case 'manual':
      return alignment;
    case 'starts':
      return buildStartsAlignment(activeTraces);
    case 'ends':
      return buildEndsAlignment(activeTraces);
    case 'bounds':
      return buildBoundsAlignment(activeTraces);
    case 'anchors':
      return buildAlignmentFromAnchors(
        activeTraces,
        alignment.anchors,
        alignment.anchors.length === 1 ? alignment.traceScale : undefined,
        'anchors',
      );
  }
}

/** Builds one transform from one or two validated absolute timestamp anchors. */
function buildAlignmentFromAnchors(
  traces: ActiveTraceComparisonControllerTraces,
  anchors: readonly TraceComparisonAlignmentAnchor[],
  requestedScale: number | undefined,
  mode: Exclude<TraceComparisonAlignmentMode, 'manual'>,
): TraceComparisonAlignmentSnapshot {
  if (anchors.length < 1 || anchors.length > 2) {
    throw new Error('Comparison alignment requires one or two timestamp anchors.');
  }
  anchors.forEach(validateAlignmentAnchor);
  let traceScale = requestedScale ?? 1;
  if (anchors.length === 2) {
    const primaryDelta = anchors[1]!.primaryTimeMs - anchors[0]!.primaryTimeMs;
    const comparisonDelta = anchors[1]!.comparisonTimeMs - anchors[0]!.comparisonTimeMs;
    if (comparisonDelta === 0) {
      throw new Error('Comparison alignment anchors must use distinct comparison timestamps.');
    }
    traceScale = primaryDelta / comparisonDelta;
    if (requestedScale != null && !approximatelyEqual(traceScale, requestedScale)) {
      throw new Error('The requested trace scale conflicts with the supplied alignment anchors.');
    }
  }
  assertPositiveScale(traceScale);
  const firstAnchor = anchors[0]!;
  const primaryLocalTime = firstAnchor.primaryTimeMs - traces.primary.traceGraph.minTimeMs;
  const comparisonLocalTime = firstAnchor.comparisonTimeMs - traces.comparison.traceGraph.minTimeMs;
  const traceOffsetMs = primaryLocalTime - traceScale * comparisonLocalTime;
  assertFiniteNumber(traceOffsetMs, 'traceOffsetMs');
  return {
    mode,
    traceOffsetMs,
    traceScale,
    anchors: anchors.map((anchor) => ({ ...anchor })),
  };
}

/** Builds the canonical no-selection snapshot for one link-selection setting. */
function buildEmptySelection(linkSelectionBySpanId: boolean): TraceComparisonSelectionSnapshot {
  return {
    sourceRole: null,
    primary: null,
    comparison: null,
    linkSelectionBySpanId,
    linkStatus: 'empty',
  };
}

/** Resolves one role-qualified selection and optional exact stable-id peer link. */
function buildAutomaticSelection(
  traces: TraceComparisonControllerTraces,
  sourceRole: TraceComparisonRole,
  spanRef: SpanRef,
  linkSelectionBySpanId: boolean,
): TraceComparisonSelectionSnapshot {
  const sourceTrace = getTraceInput(traces, sourceRole);
  const selected = buildSelectedSpan(sourceTrace, sourceRole, spanRef);
  if (!selected) {
    throw new Error(`The selected ${sourceRole} span is not available in its trace graph.`);
  }
  const base = {
    sourceRole,
    primary: sourceRole === 'primary' ? selected : null,
    comparison: sourceRole === 'comparison' ? selected : null,
    linkSelectionBySpanId,
  };
  if (!linkSelectionBySpanId) {
    return { ...base, linkStatus: 'disabled' };
  }
  if (selected.spanId == null) {
    return { ...base, linkStatus: 'missing-stable-id' };
  }
  const peerRole = sourceRole === 'primary' ? 'comparison' : 'primary';
  const peerTrace = getTraceInput(traces, peerRole);
  const peerSpanRef = peerTrace?.traceGraph.getSpanRefById(selected.spanId) ?? null;
  const peer = buildSelectedSpan(peerTrace, peerRole, peerSpanRef);
  if (!peer) {
    return { ...base, linkStatus: 'unresolved' };
  }
  return {
    ...base,
    primary: sourceRole === 'primary' ? selected : peer,
    comparison: sourceRole === 'comparison' ? selected : peer,
    linkStatus: 'exact-id',
  };
}

/**
 * Rebinds a retained stable-id selection after graph facades change within stable roles.
 *
 * Adapter-derived peers are intentionally cleared because the controller does not retain or rerun
 * adapter semantics across graph refreshes.
 */
function rebindSelection(
  selection: TraceComparisonSelectionSnapshot,
  traces: TraceComparisonControllerTraces,
): TraceComparisonSelectionSnapshot {
  if (selection.sourceRole == null) {
    return selection;
  }
  const sourceSelection =
    selection.sourceRole === 'primary' ? selection.primary : selection.comparison;
  const sourceTrace = getTraceInput(traces, selection.sourceRole);
  const reboundSourceRef =
    sourceSelection?.spanId == null
      ? null
      : (sourceTrace?.traceGraph.getSpanRefById(sourceSelection.spanId) ?? null);
  if (reboundSourceRef == null) {
    return buildEmptySelection(selection.linkSelectionBySpanId);
  }
  if (!isExplicitOrAdapterSelectionStatus(selection.linkStatus)) {
    return buildAutomaticSelection(
      traces,
      selection.sourceRole,
      reboundSourceRef,
      selection.linkSelectionBySpanId,
    );
  }
  if (isAdapterSelectionStatus(selection.linkStatus)) {
    const source = buildSelectedSpan(sourceTrace, selection.sourceRole, reboundSourceRef);
    if (!source) {
      return buildEmptySelection(selection.linkSelectionBySpanId);
    }
    return {
      sourceRole: selection.sourceRole,
      primary: selection.sourceRole === 'primary' ? source : null,
      comparison: selection.sourceRole === 'comparison' ? source : null,
      linkSelectionBySpanId: selection.linkSelectionBySpanId,
      linkStatus: 'adapter-unresolved',
    };
  }
  const primarySpanRef = rebindSelectedSpanRef(selection.primary, traces.primary);
  const comparisonSpanRef = rebindSelectedSpanRef(selection.comparison, traces.comparison ?? null);
  const hasLostSelectedPeer =
    (selection.primary != null && primarySpanRef == null) ||
    (selection.comparison != null && comparisonSpanRef == null);
  return {
    sourceRole: selection.sourceRole,
    primary: buildSelectedSpan(traces.primary, 'primary', primarySpanRef),
    comparison: buildSelectedSpan(traces.comparison ?? null, 'comparison', comparisonSpanRef),
    linkSelectionBySpanId: selection.linkSelectionBySpanId,
    linkStatus: hasLostSelectedPeer
      ? selection.linkStatus === 'explicit'
        ? 'unresolved'
        : 'adapter-unresolved'
      : selection.linkStatus,
  };
}

/** Resolves a retained selected span back into one replacement trace graph. */
function rebindSelectedSpanRef(
  selection: TraceComparisonSelectedSpan | null,
  trace: TraceComparisonTraceInput | null,
): SpanRef | null {
  return selection?.spanId == null || !trace
    ? null
    : trace.traceGraph.getSpanRefById(selection.spanId);
}

/** Builds one bounded role-qualified selected-span projection from a valid graph ref. */
function buildSelectedSpan(
  trace: TraceComparisonTraceInput | null,
  role: TraceComparisonRole,
  spanRef: SpanRef | null,
): TraceComparisonSelectedSpan | null {
  if (!trace || spanRef == null || !trace.traceGraph.getSpanDetailSource(spanRef)) {
    return null;
  }
  return {
    role,
    spanRef,
    spanId: trace.traceGraph.getSpanId(spanRef),
    name: trace.traceGraph.getSpanName(spanRef),
  };
}

/** Projects scalar metadata for one mounted stable trace role. */
function buildRoleSnapshot(
  role: TraceComparisonRole,
  input: TraceComparisonTraceInput,
): TraceComparisonRoleSnapshot {
  const { traceGraph } = input;
  return {
    role,
    id: input.id,
    label: input.label ?? traceGraph.name,
    minTimeMs: traceGraph.minTimeMs,
    maxTimeMs: traceGraph.maxTimeMs,
    durationMs: Math.max(0, traceGraph.maxTimeMs - traceGraph.minTimeMs),
    processCount: traceGraph.stats.processCount,
    threadCount: traceGraph.stats.threadCount,
    spanCount: traceGraph.stats.spanCount,
    dependencyCount: traceGraph.stats.dependencyCount,
  };
}

/** Converts one absolute comparison-clock timestamp into the primary clock. */
function comparisonTimeToPrimaryTime(
  comparisonTimeMs: number,
  traces: ActiveTraceComparisonControllerTraces,
  alignment: TraceComparisonAlignmentSnapshot,
): number {
  const comparisonLocalTime = comparisonTimeMs - traces.comparison.traceGraph.minTimeMs;
  return (
    traces.primary.traceGraph.minTimeMs +
    alignment.traceOffsetMs +
    alignment.traceScale * comparisonLocalTime
  );
}

/** Converts one absolute primary-clock timestamp into the comparison clock. */
function primaryTimeToComparisonTime(
  primaryTimeMs: number,
  traces: ActiveTraceComparisonControllerTraces,
  alignment: TraceComparisonAlignmentSnapshot,
): number {
  const primaryLocalTime = primaryTimeMs - traces.primary.traceGraph.minTimeMs;
  return (
    traces.comparison.traceGraph.minTimeMs +
    (primaryLocalTime - alignment.traceOffsetMs) / alignment.traceScale
  );
}

/** Converts one primary-clock visible window into a normalized comparison-clock window. */
function convertPrimaryWindowToComparison(
  window: TraceComparisonTimeWindow,
  traces: ActiveTraceComparisonControllerTraces,
  alignment: TraceComparisonAlignmentSnapshot,
): TraceComparisonTimeWindow {
  const startTimeMs = primaryTimeToComparisonTime(window.startTimeMs, traces, alignment);
  const endTimeMs = primaryTimeToComparisonTime(window.endTimeMs, traces, alignment);
  return {
    startTimeMs: Math.min(startTimeMs, endTimeMs),
    endTimeMs: Math.max(startTimeMs, endTimeMs),
  };
}

/** Returns one graph's finite full time window, expanding a zero-width trace safely. */
function getFullTraceWindow(traceGraph: TraceGraph): TraceComparisonTimeWindow {
  return normalizeTimeWindow({
    startTimeMs: traceGraph.minTimeMs,
    endTimeMs: traceGraph.maxTimeMs,
  });
}

/** Returns the currently mounted input for one stable role, if available. */
function getTraceInput(
  traces: TraceComparisonControllerTraces,
  role: TraceComparisonRole,
): TraceComparisonTraceInput | null {
  return role === 'primary' ? traces.primary : (traces.comparison ?? null);
}

/** Returns the opposite stable comparison role. */
function getPeerRole(role: TraceComparisonRole): TraceComparisonRole {
  return role === 'primary' ? 'comparison' : 'primary';
}

/** Maps bounded adapter matching evidence into controller selection evidence. */
function getAdapterSelectionLinkStatus(
  status: TraceComparisonSpanMatchStatus,
): TraceComparisonSelectionLinkStatus {
  switch (status) {
    case 'matched':
      return 'adapter-key';
    case 'missing-key':
      return 'missing-match-key';
    case 'ambiguous':
      return 'ambiguous-match-key';
    case 'truncated':
      return 'match-truncated';
    case 'invalid-adapter':
      return 'invalid-adapter';
    case 'unresolved':
    case 'unavailable':
      return 'adapter-unresolved';
  }
}

/** Returns whether a status came from an adapter lookup whose peer must be recomputed. */
function isAdapterSelectionStatus(status: TraceComparisonSelectionLinkStatus): boolean {
  return (
    status === 'adapter-key' ||
    status === 'adapter-unresolved' ||
    status === 'missing-match-key' ||
    status === 'ambiguous-match-key' ||
    status === 'match-truncated' ||
    status === 'invalid-adapter'
  );
}

/** Returns whether a status represents an explicit or adapter-owned selection. */
function isExplicitOrAdapterSelectionStatus(status: TraceComparisonSelectionLinkStatus): boolean {
  return status === 'explicit' || isAdapterSelectionStatus(status);
}

/** Returns whether two controller inputs retain the same host-owned role identities. */
function haveSameTraceRoleIdentities(
  left: TraceComparisonControllerTraces,
  right: TraceComparisonControllerTraces,
): boolean {
  return left.primary.id === right.primary.id && left.comparison?.id === right.comparison?.id;
}

/** Returns whether both stable roles still use the same graph facade identities. */
function haveSameTraceRoleGraphs(
  left: TraceComparisonControllerTraces,
  right: TraceComparisonControllerTraces,
): boolean {
  return (
    left.primary.traceGraph === right.primary.traceGraph &&
    left.comparison?.traceGraph === right.comparison?.traceGraph
  );
}

/** Returns whether both stable roles retain the same absolute graph bounds. */
function haveSameTraceRoleBounds(
  left: TraceComparisonControllerTraces,
  right: TraceComparisonControllerTraces,
): boolean {
  return (
    haveSameTraceGraphBounds(left.primary.traceGraph, right.primary.traceGraph) &&
    haveSameOptionalTraceGraphBounds(left.comparison?.traceGraph, right.comparison?.traceGraph)
  );
}

/** Returns whether two graph facades expose identical absolute time bounds. */
function haveSameTraceGraphBounds(left: TraceGraph, right: TraceGraph): boolean {
  return left.minTimeMs === right.minTimeMs && left.maxTimeMs === right.maxTimeMs;
}

/** Returns whether two optional graph facades expose identical absent-or-present bounds. */
function haveSameOptionalTraceGraphBounds(
  left: TraceGraph | undefined,
  right: TraceGraph | undefined,
): boolean {
  return left == null && right == null
    ? true
    : left != null && right != null && haveSameTraceGraphBounds(left, right);
}

/** Returns whether two controller inputs retain identical graph and label references. */
function haveSameTraceRoleInputs(
  left: TraceComparisonControllerTraces,
  right: TraceComparisonControllerTraces,
): boolean {
  return (
    left.primary.traceGraph === right.primary.traceGraph &&
    left.primary.label === right.primary.label &&
    left.comparison?.traceGraph === right.comparison?.traceGraph &&
    left.comparison?.label === right.comparison?.label
  );
}

/** Returns whether two immutable alignment snapshots are scalar-equal. */
function areAlignmentsEqual(
  left: TraceComparisonAlignmentSnapshot,
  right: TraceComparisonAlignmentSnapshot,
): boolean {
  return (
    left.mode === right.mode &&
    left.traceOffsetMs === right.traceOffsetMs &&
    left.traceScale === right.traceScale &&
    left.anchors.length === right.anchors.length &&
    left.anchors.every((anchor, index) => {
      const candidate = right.anchors[index];
      return (
        candidate != null &&
        anchor.primaryTimeMs === candidate.primaryTimeMs &&
        anchor.comparisonTimeMs === candidate.comparisonTimeMs &&
        anchor.label === candidate.label
      );
    })
  );
}

/** Returns whether two visible time windows have equal endpoints. */
function areTimeWindowsEqual(
  left: TraceComparisonTimeWindow,
  right: TraceComparisonTimeWindow,
): boolean {
  return left.startTimeMs === right.startTimeMs && left.endTimeMs === right.endTimeMs;
}

/** Validates one mounted trace input's stable host-owned identity. */
function validateTraceInput(input: TraceComparisonTraceInput, role: TraceComparisonRole): void {
  if (!input.id.trim()) {
    throw new Error(`The ${role} trace requires a non-empty stable id.`);
  }
}

/** Validates one alignment anchor's finite timestamps. */
function validateAlignmentAnchor(anchor: TraceComparisonAlignmentAnchor): void {
  assertFiniteNumber(anchor.primaryTimeMs, 'primaryTimeMs');
  assertFiniteNumber(anchor.comparisonTimeMs, 'comparisonTimeMs');
}

/** Validates and normalizes one finite time window, expanding a zero-width interval. */
function normalizeTimeWindow(timeWindow: TraceComparisonTimeWindow): TraceComparisonTimeWindow {
  assertFiniteNumber(timeWindow.startTimeMs, 'startTimeMs');
  assertFiniteNumber(timeWindow.endTimeMs, 'endTimeMs');
  if (timeWindow.endTimeMs < timeWindow.startTimeMs) {
    throw new Error('A comparison time window requires endTimeMs greater than startTimeMs.');
  }
  if (timeWindow.endTimeMs > timeWindow.startTimeMs) {
    return { ...timeWindow };
  }
  const expansion = Math.max(1, Math.abs(timeWindow.startTimeMs) * Number.EPSILON);
  const expandedEndTimeMs = timeWindow.endTimeMs + expansion;
  if (Number.isFinite(expandedEndTimeMs) && expandedEndTimeMs > timeWindow.startTimeMs) {
    return { startTimeMs: timeWindow.startTimeMs, endTimeMs: expandedEndTimeMs };
  }
  const expandedStartTimeMs = timeWindow.startTimeMs - expansion;
  if (Number.isFinite(expandedStartTimeMs) && expandedStartTimeMs < timeWindow.endTimeMs) {
    return { startTimeMs: expandedStartTimeMs, endTimeMs: timeWindow.endTimeMs };
  }
  throw new Error('A comparison time window could not be expanded to a finite interval.');
}

/** Rejects non-finite or non-positive comparison scales. */
function assertPositiveScale(traceScale: number): void {
  assertFiniteNumber(traceScale, 'traceScale');
  if (traceScale <= 0) {
    throw new Error('traceScale must be greater than zero.');
  }
}

/** Rejects one non-finite numeric controller input with a bounded field label. */
function assertFiniteNumber(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number.`);
  }
}

/** Returns whether two finite values differ only within scaled machine epsilon. */
function approximatelyEqual(left: number, right: number): boolean {
  return Math.abs(left - right) <= Number.EPSILON * Math.max(1, Math.abs(left), Math.abs(right));
}

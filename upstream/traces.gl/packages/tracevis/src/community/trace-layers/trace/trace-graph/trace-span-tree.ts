import { TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE } from '../trace-visible-parent-dependency-projection';

import type { TraceGraph } from './trace-graph';
import type { ProcessRef, ThreadRef } from './trace-id-encoder';
import type { SpanRef, TraceSpanId, TraceSpanTiming, TraceThreadId } from './trace-types';

/** Default bounded row count for one tree projection, including a truncation sentinel. */
export const DEFAULT_TRACE_SPAN_TREE_MAX_ROWS = 10_000;

/** Disabled default minimum displayed span and untracked duration in milliseconds. */
export const DEFAULT_TRACE_SPAN_TREE_MIN_DURATION_MS = 0;

/** Session-owned navigation and filtering state for one hierarchical span tree. */
export type TraceSpanTreeState = {
  /** Current displayed root, or null before a root is chosen. */
  readonly rootSpanRef: SpanRef | null;
  /** Span refs whose direct children should be projected. */
  readonly expandedSpanRefs: ReadonlySet<SpanRef>;
  /** Prior displayed roots retained for focus/back navigation. */
  readonly focusStack: readonly SpanRef[];
  /** Minimum displayed span and untracked duration in milliseconds. */
  readonly minDurationMs: number;
};

/** One state transition accepted by {@link reduceTraceSpanTreeState}. */
export type TraceSpanTreeAction =
  | {
      /** Replaces the displayed root and clears navigation/expansion state. */
      readonly type: 'set-root';
      /** Exact visible span ref chosen as the next root. */
      readonly spanRef: SpanRef;
    }
  | {
      /** Toggles whether one span's direct children are projected. */
      readonly type: 'toggle-expanded';
      /** Exact span ref whose expansion state should change. */
      readonly spanRef: SpanRef;
    }
  | {
      /** Focuses one visible row as the next displayed root. */
      readonly type: 'focus';
      /** Exact span ref chosen as the focused root. */
      readonly spanRef: SpanRef;
    }
  | {
      /** Restores the previous focused root when one exists. */
      readonly type: 'back';
    }
  | {
      /** Replaces the session-local duration floor. */
      readonly type: 'set-min-duration';
      /** Requested non-negative duration floor in milliseconds. */
      readonly minDurationMs: number;
    }
  | {
      /** Clears root, focus, and expansion state while preserving the duration floor. */
      readonly type: 'clear';
    };

/** Fully trusted loaded time interval in which synthetic untracked rows may be inferred. */
export type TraceSpanTreeCompleteTimeWindow = {
  /** Inclusive loaded-window start timestamp in milliseconds. */
  readonly startTimeMs: number;
  /** Inclusive loaded-window end timestamp in milliseconds. */
  readonly endTimeMs: number;
};

/** Inputs for one bounded ref-native hierarchical tree projection. */
export type TraceSpanTreeProjectionOptions = {
  /** Current filtered runtime graph whose source PARENT edges are projected. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Session-owned root, expansion, focus, and duration-filter state. */
  readonly state: TraceSpanTreeState;
  /** Maximum returned rows including a terminal truncation sentinel. */
  readonly maxRows?: number;
  /** Trusted loaded interval for conservative untracked inference, or null to suppress it. */
  readonly completeTimeWindow?: TraceSpanTreeCompleteTimeWindow | null;
};

/** A visible span row in one hierarchical tree projection. */
export type TraceSpanTreeSpanRow = {
  /** Row discriminator. */
  readonly type: 'span';
  /** Stable projection-local row key. */
  readonly key: string;
  /** Exact graph-global span ref represented by the row. */
  readonly spanRef: SpanRef;
  /** Displayed parent span ref, or null for the selected root. */
  readonly parentSpanRef: SpanRef | null;
  /** Zero-based tree indentation depth. */
  readonly depth: number;
  /** Human-readable span name. */
  readonly name: string;
  /** Stable external span id when the source row carries one. */
  readonly spanId: TraceSpanId | null;
  /** Primary start timestamp in milliseconds when available. */
  readonly startTimeMs: number | null;
  /** Primary end timestamp in milliseconds when available. */
  readonly endTimeMs: number | null;
  /** Primary duration in milliseconds when available. */
  readonly durationMs: number | null;
  /** Primary timing completion status when available. */
  readonly status: TraceSpanTiming['status'] | null;
  /** Exact owning process ref when available. */
  readonly processRef: ProcessRef | null;
  /** Exact owning thread ref when available. */
  readonly threadRef: ThreadRef | null;
  /** Human-readable owning process name when available. */
  readonly processName: string | null;
  /** Stable owning thread id when available. */
  readonly threadId: TraceThreadId | null;
  /** Whether at least one duration-eligible visible direct child exists. */
  readonly hasChildren: boolean;
  /** Whether this row's direct children are currently projected. */
  readonly isExpanded: boolean;
  /** Duration divided by root duration, clamped to [0, 1], or null without timing. */
  readonly durationRatio: number | null;
};

/** A conservative inferred direct-child coverage gap. */
export type TraceSpanTreeUntrackedRow = {
  /** Row discriminator. */
  readonly type: 'untracked';
  /** Stable projection-local row key. */
  readonly key: string;
  /** Visible parent whose direct-child timing leaves this gap. */
  readonly parentSpanRef: SpanRef;
  /** Zero-based tree indentation depth. */
  readonly depth: number;
  /** Gap start timestamp in milliseconds. */
  readonly startTimeMs: number;
  /** Gap end timestamp in milliseconds. */
  readonly endTimeMs: number;
  /** Gap duration in milliseconds. */
  readonly durationMs: number;
  /** Duration divided by root duration, clamped to [0, 1], or null without timing. */
  readonly durationRatio: number | null;
};

/** A non-expandable repeated or cyclic reach of an already emitted span. */
export type TraceSpanTreeReferenceRow = {
  /** Row discriminator. */
  readonly type: 'reference';
  /** Stable projection-local row key. */
  readonly key: string;
  /** Exact repeated span ref reached by this edge. */
  readonly spanRef: SpanRef;
  /** Visible parent whose edge reached the repeated span. */
  readonly parentSpanRef: SpanRef;
  /** Zero-based tree indentation depth. */
  readonly depth: number;
  /** Exact already-emitted span ref targeted by this reference. */
  readonly targetSpanRef: SpanRef;
};

/** Terminal row emitted when more projection rows exist than the bounded budget permits. */
export type TraceSpanTreeTruncatedRow = {
  /** Row discriminator. */
  readonly type: 'truncated';
  /** Stable projection-local row key. */
  readonly key: string;
  /** Zero-based tree indentation depth of the first omitted row. */
  readonly depth: number;
};

/** One flat virtualizable row in a hierarchical tree projection. */
export type TraceSpanTreeRow =
  | TraceSpanTreeSpanRow
  | TraceSpanTreeUntrackedRow
  | TraceSpanTreeReferenceRow
  | TraceSpanTreeTruncatedRow;

/** Bounded immutable row projection for one tree state and graph snapshot. */
export type TraceSpanTreeProjection = {
  /** Selected root retained by this projection, or null when it is not visible. */
  readonly rootSpanRef: SpanRef | null;
  /** Visible ancestor path from the original root to the focused root's direct parent. */
  readonly focusAncestorRows: readonly TraceSpanTreeSpanRow[];
  /** Flat preorder rows ready for a virtualized UI. */
  readonly rows: readonly TraceSpanTreeRow[];
  /** Whether a terminal truncation row replaced additional omitted rows. */
  readonly isTruncated: boolean;
};

/** Creates empty session-local tree state with a normalized duration floor. */
export function createInitialTraceSpanTreeState(
  minDurationMs = DEFAULT_TRACE_SPAN_TREE_MIN_DURATION_MS,
): TraceSpanTreeState {
  return {
    rootSpanRef: null,
    expandedSpanRefs: new Set<SpanRef>(),
    focusStack: [],
    minDurationMs: normalizeInitialMinDurationMs(minDurationMs),
  };
}

/** Applies one pure session-local tree state transition. */
export function reduceTraceSpanTreeState(
  state: TraceSpanTreeState,
  action: TraceSpanTreeAction,
): TraceSpanTreeState {
  switch (action.type) {
    case 'set-root':
      return {
        ...state,
        rootSpanRef: action.spanRef,
        expandedSpanRefs: new Set<SpanRef>(),
        focusStack: [],
      };
    case 'toggle-expanded': {
      if (state.rootSpanRef == null) {
        return state;
      }
      const expandedSpanRefs = new Set(state.expandedSpanRefs);
      if (expandedSpanRefs.has(action.spanRef)) {
        expandedSpanRefs.delete(action.spanRef);
      } else {
        expandedSpanRefs.add(action.spanRef);
      }
      return {
        ...state,
        expandedSpanRefs,
      };
    }
    case 'focus':
      if (state.rootSpanRef == null) {
        return {
          ...state,
          rootSpanRef: action.spanRef,
          focusStack: [],
        };
      }
      if (state.rootSpanRef === action.spanRef) {
        return state;
      }
      return {
        ...state,
        rootSpanRef: action.spanRef,
        focusStack: [...state.focusStack, state.rootSpanRef],
      };
    case 'back': {
      const rootSpanRef = state.focusStack.at(-1) ?? null;
      if (rootSpanRef == null) {
        return state;
      }
      return {
        ...state,
        rootSpanRef,
        focusStack: state.focusStack.slice(0, -1),
      };
    }
    case 'set-min-duration': {
      const minDurationMs = normalizeNextMinDurationMs(action.minDurationMs, state.minDurationMs);
      return minDurationMs === state.minDurationMs ? state : { ...state, minDurationMs };
    }
    case 'clear':
      return {
        ...state,
        rootSpanRef: null,
        expandedSpanRefs: new Set<SpanRef>(),
        focusStack: [],
      };
  }
}

/** Prunes session state against a replacement graph while preserving a valid visible root. */
export function pruneTraceSpanTreeState(
  traceGraph: Readonly<TraceGraph>,
  state: TraceSpanTreeState,
): TraceSpanTreeState {
  if (state.rootSpanRef == null || !traceGraph.isSpanVisible(state.rootSpanRef)) {
    return state.rootSpanRef == null &&
      state.expandedSpanRefs.size === 0 &&
      state.focusStack.length === 0
      ? state
      : {
          ...state,
          rootSpanRef: null,
          expandedSpanRefs: new Set<SpanRef>(),
          focusStack: [],
        };
  }

  const expandedSpanRefs = filterVisibleSpanRefs(traceGraph, state.expandedSpanRefs);
  const focusStack = state.focusStack.filter((spanRef) => traceGraph.isSpanVisible(spanRef));
  if (
    expandedSpanRefs.size === state.expandedSpanRefs.size &&
    focusStack.length === state.focusStack.length
  ) {
    return state;
  }

  return {
    ...state,
    expandedSpanRefs,
    focusStack,
  };
}

/** Builds one bounded flat hierarchical projection without materializing trace rows. */
export function buildTraceSpanTreeProjection(
  options: TraceSpanTreeProjectionOptions,
): TraceSpanTreeProjection {
  const { traceGraph, state } = options;
  const rootSpanRef = state.rootSpanRef;
  if (rootSpanRef == null || !traceGraph.isSpanVisible(rootSpanRef)) {
    return EMPTY_TRACE_SPAN_TREE_PROJECTION;
  }

  const maxRows = normalizeMaxRows(options.maxRows);
  const minDurationMs = normalizeInitialMinDurationMs(state.minDurationMs);
  const completeTimeWindow = normalizeCompleteTimeWindow(options.completeTimeWindow);
  const visibleParentProjection = traceGraph.traceViewSnapshot?.parentDependencyProjection;
  const spanFactsByRef = new Map<SpanRef, TraceSpanTreeSpanFacts>();
  const parentBuckets = new Map<SpanRef, TraceSpanTreeParentBucket>();
  const parentsToCollect = new Set<SpanRef>([rootSpanRef, ...state.expandedSpanRefs]);
  const parentSpanRefsWithDisplayableChildren = new Set<SpanRef>();

  /** Returns one invocation-local scalar fact bundle for a span ref. */
  const getSpanFacts = (spanRef: SpanRef): TraceSpanTreeSpanFacts =>
    getOrBuildTraceSpanTreeSpanFacts({
      traceGraph,
      spanRef,
      spanFactsByRef,
    });

  for (const dependencyRef of traceGraph.iterateParentDependencyRefs({ visibility: 'source' })) {
    const parentSpanRef = visibleParentProjection
      ? traceGraph.getDependencySourceStartSpan(dependencyRef)
      : traceGraph.getDependencyStartSpan(dependencyRef);
    if (parentSpanRef == null) {
      continue;
    }
    const childSpanRef = visibleParentProjection
      ? traceGraph.getDependencySourceEndSpan(dependencyRef)
      : traceGraph.getDependencyEndSpan(dependencyRef);
    const shouldCollectParent = parentsToCollect.has(parentSpanRef);
    const parentIsVisible = traceGraph.isSpanVisible(parentSpanRef);
    const childIsVisible = childSpanRef != null && traceGraph.isSpanVisible(childSpanRef);
    const childFacts =
      childSpanRef == null || !shouldCollectParent ? null : getSpanFacts(childSpanRef);
    const childDurationMs = childFacts
      ? childFacts.durationMs
      : childSpanRef == null
        ? null
        : normalizeFiniteNumber(traceGraph.getSpanDurationMs(childSpanRef));

    if (
      parentIsVisible &&
      childIsVisible &&
      spanPassesDurationFloor(childDurationMs, minDurationMs)
    ) {
      parentSpanRefsWithDisplayableChildren.add(parentSpanRef);
    }

    if (!shouldCollectParent) {
      continue;
    }
    const bucket = getOrCreateTraceSpanTreeParentBucket(parentBuckets, parentSpanRef);
    if (childSpanRef == null || childFacts == null) {
      bucket.rawCoverageComplete = false;
      continue;
    }
    addTraceSpanTreeRawChild(bucket, childSpanRef, childFacts);
    if (
      parentIsVisible &&
      childIsVisible &&
      spanPassesDurationFloor(childFacts.durationMs, minDurationMs)
    ) {
      addTraceSpanTreeDisplayedChild(bucket, childSpanRef, childFacts);
    }
  }

  if (visibleParentProjection) {
    const dependencyData = visibleParentProjection.dependencyData;
    for (
      let dependencyOffset = 0;
      dependencyOffset < dependencyData.length;
      dependencyOffset += TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE
    ) {
      const parentSpanRef = dependencyData[dependencyOffset + 1] as SpanRef;
      const childSpanRef = dependencyData[dependencyOffset + 2] as SpanRef;
      if (!traceGraph.isSpanVisible(parentSpanRef) || !traceGraph.isSpanVisible(childSpanRef)) {
        continue;
      }

      const shouldCollectParent = parentsToCollect.has(parentSpanRef);
      const childFacts = shouldCollectParent ? getSpanFacts(childSpanRef) : null;
      const childDurationMs =
        childFacts?.durationMs ?? normalizeFiniteNumber(traceGraph.getSpanDurationMs(childSpanRef));
      if (!spanPassesDurationFloor(childDurationMs, minDurationMs)) {
        continue;
      }

      parentSpanRefsWithDisplayableChildren.add(parentSpanRef);
      if (!shouldCollectParent || childFacts == null) {
        continue;
      }

      const bucket = getOrCreateTraceSpanTreeParentBucket(parentBuckets, parentSpanRef);
      if (!bucket.rawChildSpanRefs.has(childSpanRef)) {
        bucket.rawCoverageComplete = false;
      }
      addTraceSpanTreeDisplayedChild(bucket, childSpanRef, childFacts);
    }
  }

  const rootFacts = getSpanFacts(rootSpanRef);
  const rootDurationMs = isFiniteNonNegativeNumber(rootFacts.durationMs)
    ? rootFacts.durationMs
    : null;
  const focusAncestorSpanRefs =
    state.focusStack.length > 0
      ? findTraceSpanTreeFocusAncestorPath(traceGraph, rootSpanRef, state.focusStack[0]!, maxRows)
      : [];
  for (const ancestorSpanRef of focusAncestorSpanRefs) {
    parentSpanRefsWithDisplayableChildren.add(ancestorSpanRef);
  }
  const focusAncestorRows = focusAncestorSpanRefs.map((ancestorSpanRef, ancestorIndex) =>
    buildTraceSpanTreeSpanRow({
      spanRef: ancestorSpanRef,
      parentSpanRef: ancestorIndex > 0 ? focusAncestorSpanRefs[ancestorIndex - 1]! : null,
      depth: ancestorIndex,
      facts: getSpanFacts(ancestorSpanRef),
      expandedSpanRefs: state.expandedSpanRefs,
      parentSpanRefsWithDisplayableChildren,
      rootDurationMs,
    }),
  );
  const rows: TraceSpanTreeRow[] = [];
  const emittedSpanRefs = new Set<SpanRef>();
  let isTruncated = false;
  let truncatedDepth = 0;

  /** Pushes one row unless it would exceed the configured projection budget. */
  const tryPushRow = (row: TraceSpanTreeRow): boolean => {
    if (rows.length >= maxRows) {
      isTruncated = true;
      truncatedDepth = row.depth;
      return false;
    }
    rows.push(row);
    return true;
  };

  /** Emits one preorder span row and recursively emits its expanded direct children. */
  const emitSpan = (spanRef: SpanRef, parentSpanRef: SpanRef | null, depth: number): boolean => {
    const facts = getSpanFacts(spanRef);
    if (
      !tryPushRow(
        buildTraceSpanTreeSpanRow({
          spanRef,
          parentSpanRef,
          depth,
          facts,
          expandedSpanRefs: state.expandedSpanRefs,
          parentSpanRefsWithDisplayableChildren,
          rootDurationMs,
        }),
      )
    ) {
      return false;
    }
    emittedSpanRefs.add(spanRef);
    if (!state.expandedSpanRefs.has(spanRef)) {
      return true;
    }

    const bucket = parentBuckets.get(spanRef);
    if (!bucket || bucket.displayedChildren.length === 0) {
      return true;
    }
    const childEntries = buildTraceSpanTreeChildEntries({
      parentSpanRef: spanRef,
      parentFacts: facts,
      bucket,
      depth: depth + 1,
      completeTimeWindow,
      minDurationMs,
      rootDurationMs,
    });
    for (const childEntry of childEntries) {
      if (isTruncated) {
        return false;
      }
      if (childEntry.type === 'untracked') {
        if (!tryPushRow(childEntry)) {
          return false;
        }
        continue;
      }
      if (emittedSpanRefs.has(childEntry.spanRef)) {
        if (
          !tryPushRow({
            type: 'reference',
            key: `reference:${spanRef}:${childEntry.spanRef}`,
            spanRef: childEntry.spanRef,
            parentSpanRef: spanRef,
            depth: depth + 1,
            targetSpanRef: childEntry.spanRef,
          })
        ) {
          return false;
        }
        continue;
      }
      if (!emitSpan(childEntry.spanRef, spanRef, depth + 1)) {
        return false;
      }
    }
    return true;
  };

  emitSpan(rootSpanRef, null, 0);
  if (isTruncated) {
    rows.pop();
    rows.push({
      type: 'truncated',
      key: 'truncated',
      depth: truncatedDepth,
    });
  }

  return {
    rootSpanRef,
    focusAncestorRows,
    rows,
    isTruncated,
  };
}

type TraceSpanTreeSpanFacts = {
  /** Exact span ref represented by these scalar facts. */
  readonly spanRef: SpanRef;
  /** Human-readable span name. */
  readonly name: string;
  /** Stable external span id when present. */
  readonly spanId: TraceSpanId | null;
  /** Primary start timestamp in milliseconds when present. */
  readonly startTimeMs: number | null;
  /** Primary end timestamp in milliseconds when present. */
  readonly endTimeMs: number | null;
  /** Primary duration in milliseconds when present. */
  readonly durationMs: number | null;
  /** Primary timing completion status when present. */
  readonly status: TraceSpanTiming['status'] | null;
  /** Exact owning process ref when present. */
  readonly processRef: ProcessRef | null;
  /** Exact owning thread ref when present. */
  readonly threadRef: ThreadRef | null;
  /** Human-readable owning process name when present. */
  readonly processName: string | null;
  /** Stable owning thread id when present. */
  readonly threadId: TraceThreadId | null;
};

type TraceSpanTreeChild = {
  /** Exact child span ref reached by a source PARENT edge. */
  readonly spanRef: SpanRef;
  /** Scalar timing/context facts for the child row. */
  readonly facts: TraceSpanTreeSpanFacts;
};

type TraceSpanTreeParentBucket = {
  /** Unique raw direct children used for conservative timing coverage. */
  readonly rawChildren: TraceSpanTreeChild[];
  /** Unique visible duration-eligible direct children used for display. */
  readonly displayedChildren: TraceSpanTreeChild[];
  /** Raw child refs already retained for coverage. */
  readonly rawChildSpanRefs: Set<SpanRef>;
  /** Displayed child refs already retained for one parent. */
  readonly displayedChildSpanRefs: Set<SpanRef>;
  /** Whether every source child endpoint and timing remains safe for untracked inference. */
  rawCoverageComplete: boolean;
};

type TraceSpanTreeChildSpanEntry = {
  /** Child-entry discriminator. */
  readonly type: 'span';
  /** Exact child span ref to emit or reference. */
  readonly spanRef: SpanRef;
  /** Scalar timing/context facts used for direct-child ordering. */
  readonly facts: TraceSpanTreeSpanFacts;
};

type TraceSpanTreeChildEntry = TraceSpanTreeChildSpanEntry | TraceSpanTreeUntrackedRow;

type TraceSpanTreeInterval = {
  /** Inclusive interval start timestamp in milliseconds. */
  readonly startTimeMs: number;
  /** Exclusive interval end timestamp in milliseconds. */
  readonly endTimeMs: number;
};

/**
 * Finds one deterministic visible parent path from the original tree root to a focused span.
 *
 * @param traceGraph - Filtered graph whose indexed incoming parent relations are traversed.
 * @param focusedSpanRef - Current focused root whose ancestors should be displayed.
 * @param originalRootSpanRef - Root active before the first focus transition.
 * @param maxAncestorCount - Bound on inspected parent edges, visited nodes, and returned ancestors.
 * @returns Root-to-parent ancestor refs, excluding the focused span itself.
 */
function findTraceSpanTreeFocusAncestorPath(
  traceGraph: Readonly<TraceGraph>,
  focusedSpanRef: SpanRef,
  originalRootSpanRef: SpanRef,
  maxAncestorCount: number,
): SpanRef[] {
  if (focusedSpanRef === originalRootSpanRef || !traceGraph.isSpanVisible(originalRootSpanRef)) {
    return [];
  }

  const queue: SpanRef[] = [focusedSpanRef];
  const visitedSpanRefs = new Set<SpanRef>(queue);
  const childSpanRefByParentSpanRef = new Map<SpanRef, SpanRef>();
  let inspectedDependencyCount = 0;
  for (
    let queueIndex = 0;
    queueIndex < queue.length && visitedSpanRefs.size <= maxAncestorCount;
    queueIndex += 1
  ) {
    const childSpanRef = queue[queueIndex]!;
    for (const dependencyRef of traceGraph.getVisibleIncomingParentDependencyRefs(childSpanRef)) {
      if (inspectedDependencyCount >= maxAncestorCount) {
        return [];
      }
      inspectedDependencyCount += 1;
      const parentSpanRef = traceGraph.getDependencyStartSpan(dependencyRef);
      if (
        parentSpanRef == null ||
        parentSpanRef === childSpanRef ||
        visitedSpanRefs.has(parentSpanRef) ||
        !traceGraph.isSpanVisible(parentSpanRef)
      ) {
        continue;
      }
      childSpanRefByParentSpanRef.set(parentSpanRef, childSpanRef);
      if (parentSpanRef === originalRootSpanRef) {
        const ancestorSpanRefs: SpanRef[] = [];
        let ancestorSpanRef = originalRootSpanRef;
        while (ancestorSpanRef !== focusedSpanRef) {
          ancestorSpanRefs.push(ancestorSpanRef);
          const nextSpanRef = childSpanRefByParentSpanRef.get(ancestorSpanRef);
          if (nextSpanRef == null) {
            return [];
          }
          ancestorSpanRef = nextSpanRef;
        }
        return ancestorSpanRefs;
      }
      if (visitedSpanRefs.size >= maxAncestorCount) {
        return [];
      }
      visitedSpanRefs.add(parentSpanRef);
      queue.push(parentSpanRef);
    }
  }
  return [];
}

const EMPTY_TRACE_SPAN_TREE_PROJECTION: TraceSpanTreeProjection = Object.freeze({
  rootSpanRef: null,
  focusAncestorRows: Object.freeze([]),
  rows: Object.freeze([]),
  isTruncated: false,
});

/** Returns a valid initial duration floor or the package default. */
function normalizeInitialMinDurationMs(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_TRACE_SPAN_TREE_MIN_DURATION_MS;
}

/** Returns a valid next duration floor or the current fallback value. */
function normalizeNextMinDurationMs(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Returns a positive integer projection budget or the package default. */
function normalizeMaxRows(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) {
    return DEFAULT_TRACE_SPAN_TREE_MAX_ROWS;
  }
  return Math.max(1, Math.floor(value));
}

/** Returns a finite ordered trusted window, or null when the input is unsafe. */
function normalizeCompleteTimeWindow(
  window: TraceSpanTreeCompleteTimeWindow | null | undefined,
): TraceSpanTreeCompleteTimeWindow | null {
  if (
    !window ||
    !Number.isFinite(window.startTimeMs) ||
    !Number.isFinite(window.endTimeMs) ||
    window.endTimeMs < window.startTimeMs
  ) {
    return null;
  }
  return window;
}

/** Copies only refs that remain visible in the replacement graph. */
function filterVisibleSpanRefs(
  traceGraph: Readonly<TraceGraph>,
  spanRefs: ReadonlySet<SpanRef>,
): Set<SpanRef> {
  const visibleSpanRefs = new Set<SpanRef>();
  for (const spanRef of spanRefs) {
    if (traceGraph.isSpanVisible(spanRef)) {
      visibleSpanRefs.add(spanRef);
    }
  }
  return visibleSpanRefs;
}

/** Reads or creates one invocation-local scalar fact bundle without materializing a span. */
function getOrBuildTraceSpanTreeSpanFacts(params: {
  /** Graph whose scalar span accessors provide the fact fields. */
  traceGraph: Readonly<TraceGraph>;
  /** Exact span ref whose scalar fields should be read. */
  spanRef: SpanRef;
  /** Invocation-local ref-keyed fact map used to avoid duplicate scalar reads. */
  spanFactsByRef: Map<SpanRef, TraceSpanTreeSpanFacts>;
}): TraceSpanTreeSpanFacts {
  const existingFacts = params.spanFactsByRef.get(params.spanRef);
  if (existingFacts) {
    return existingFacts;
  }
  const { traceGraph, spanRef } = params;
  const facts: TraceSpanTreeSpanFacts = {
    spanRef,
    name: traceGraph.getSpanName(spanRef) ?? 'Unnamed span',
    spanId: traceGraph.getSpanId(spanRef),
    startTimeMs: normalizeFiniteNumber(traceGraph.getSpanStartTimeMs(spanRef)),
    endTimeMs: normalizeFiniteNumber(traceGraph.getSpanEndTimeMs(spanRef)),
    durationMs: normalizeFiniteNumber(traceGraph.getSpanDurationMs(spanRef)),
    status: traceGraph.getSpanStatus(spanRef),
    processRef: traceGraph.getProcessRefBySpanRef(spanRef),
    threadRef: traceGraph.getThreadRefBySpanRef(spanRef),
    processName: traceGraph.getSpanRankName(spanRef),
    threadId: traceGraph.getSpanStreamId(spanRef),
  };
  params.spanFactsByRef.set(spanRef, facts);
  return facts;
}

/** Returns the invocation-local direct-child bucket for one parent, creating it if needed. */
function getOrCreateTraceSpanTreeParentBucket(
  parentBuckets: Map<SpanRef, TraceSpanTreeParentBucket>,
  parentSpanRef: SpanRef,
): TraceSpanTreeParentBucket {
  const existingBucket = parentBuckets.get(parentSpanRef);
  if (existingBucket) {
    return existingBucket;
  }
  const bucket: TraceSpanTreeParentBucket = {
    rawChildren: [],
    displayedChildren: [],
    rawChildSpanRefs: new Set<SpanRef>(),
    displayedChildSpanRefs: new Set<SpanRef>(),
    rawCoverageComplete: true,
  };
  parentBuckets.set(parentSpanRef, bucket);
  return bucket;
}

/** Retains one unique raw direct child for conservative timing coverage. */
function addTraceSpanTreeRawChild(
  bucket: TraceSpanTreeParentBucket,
  spanRef: SpanRef,
  facts: TraceSpanTreeSpanFacts,
): void {
  if (bucket.rawChildSpanRefs.has(spanRef)) {
    return;
  }
  bucket.rawChildSpanRefs.add(spanRef);
  bucket.rawChildren.push({ spanRef, facts });
  if (!hasFinishedInterval(facts)) {
    bucket.rawCoverageComplete = false;
  }
}

/** Retains one unique visible duration-eligible direct child for display. */
function addTraceSpanTreeDisplayedChild(
  bucket: TraceSpanTreeParentBucket,
  spanRef: SpanRef,
  facts: TraceSpanTreeSpanFacts,
): void {
  if (bucket.displayedChildSpanRefs.has(spanRef)) {
    return;
  }
  bucket.displayedChildSpanRefs.add(spanRef);
  bucket.displayedChildren.push({ spanRef, facts });
}

/** Builds one public flat span row from scalar facts and current expansion state. */
function buildTraceSpanTreeSpanRow(params: {
  /** Exact span ref represented by the row. */
  spanRef: SpanRef;
  /** Displayed parent ref, or null for the selected root. */
  parentSpanRef: SpanRef | null;
  /** Zero-based tree indentation depth. */
  depth: number;
  /** Scalar fact bundle for the represented span. */
  facts: TraceSpanTreeSpanFacts;
  /** Session refs whose direct children are expanded. */
  expandedSpanRefs: ReadonlySet<SpanRef>;
  /** Visible parents known to have a duration-eligible child. */
  parentSpanRefsWithDisplayableChildren: ReadonlySet<SpanRef>;
  /** Selected root duration used for heat-ratio normalization. */
  rootDurationMs: number | null;
}): TraceSpanTreeSpanRow {
  const { spanRef, parentSpanRef, depth, facts } = params;
  return {
    type: 'span',
    key: `span:${spanRef}`,
    spanRef,
    parentSpanRef,
    depth,
    name: facts.name,
    spanId: facts.spanId,
    startTimeMs: facts.startTimeMs,
    endTimeMs: facts.endTimeMs,
    durationMs: facts.durationMs,
    status: facts.status,
    processRef: facts.processRef,
    threadRef: facts.threadRef,
    processName: facts.processName,
    threadId: facts.threadId,
    hasChildren: params.parentSpanRefsWithDisplayableChildren.has(spanRef),
    isExpanded: params.expandedSpanRefs.has(spanRef),
    durationRatio: getDurationRatio(facts.durationMs, params.rootDurationMs),
  };
}

/** Builds sorted direct span and conservative untracked entries for one expanded parent. */
function buildTraceSpanTreeChildEntries(params: {
  /** Expanded visible parent whose direct entries are being built. */
  parentSpanRef: SpanRef;
  /** Scalar facts for the expanded visible parent. */
  parentFacts: TraceSpanTreeSpanFacts;
  /** Invocation-local direct-child bucket for the parent. */
  bucket: TraceSpanTreeParentBucket;
  /** Zero-based depth assigned to each direct entry. */
  depth: number;
  /** Trusted loaded interval for untracked inference, or null to suppress it. */
  completeTimeWindow: TraceSpanTreeCompleteTimeWindow | null;
  /** Minimum span and untracked duration retained by this projection. */
  minDurationMs: number;
  /** Selected root duration used for heat-ratio normalization. */
  rootDurationMs: number | null;
}): TraceSpanTreeChildEntry[] {
  const spanEntries: TraceSpanTreeChildSpanEntry[] = params.bucket.displayedChildren
    .slice()
    .sort(compareTraceSpanTreeChildren)
    .map((child) => ({
      type: 'span',
      spanRef: child.spanRef,
      facts: child.facts,
    }));
  const untrackedEntries = buildTraceSpanTreeUntrackedRows(params);
  return [...spanEntries, ...untrackedEntries].sort(compareTraceSpanTreeChildEntries);
}

/** Builds conservative uncovered direct-child intervals for one expanded parent. */
function buildTraceSpanTreeUntrackedRows(params: {
  /** Expanded visible parent whose direct-child coverage is analyzed. */
  parentSpanRef: SpanRef;
  /** Scalar facts for the expanded visible parent. */
  parentFacts: TraceSpanTreeSpanFacts;
  /** Invocation-local raw and displayed direct-child bucket for the parent. */
  bucket: TraceSpanTreeParentBucket;
  /** Zero-based depth assigned to inferred untracked rows. */
  depth: number;
  /** Trusted loaded interval for untracked inference, or null to suppress it. */
  completeTimeWindow: TraceSpanTreeCompleteTimeWindow | null;
  /** Minimum inferred duration retained by this projection. */
  minDurationMs: number;
  /** Selected root duration used for heat-ratio normalization. */
  rootDurationMs: number | null;
}): TraceSpanTreeUntrackedRow[] {
  const {
    parentSpanRef,
    parentFacts,
    bucket,
    depth,
    completeTimeWindow,
    minDurationMs,
    rootDurationMs,
  } = params;
  if (
    completeTimeWindow == null ||
    bucket.displayedChildren.length === 0 ||
    bucket.rawChildren.length === 0 ||
    !bucket.rawCoverageComplete ||
    !hasFinishedInterval(parentFacts)
  ) {
    return [];
  }

  const parentStartTimeMs = parentFacts.startTimeMs;
  const parentEndTimeMs = parentFacts.endTimeMs;
  if (
    parentStartTimeMs == null ||
    parentEndTimeMs == null ||
    parentStartTimeMs < completeTimeWindow.startTimeMs ||
    parentEndTimeMs > completeTimeWindow.endTimeMs
  ) {
    return [];
  }

  const intervals: TraceSpanTreeInterval[] = [];
  for (const child of bucket.rawChildren) {
    if (!hasFinishedInterval(child.facts)) {
      return [];
    }
    const childStartTimeMs = Math.max(child.facts.startTimeMs!, parentStartTimeMs);
    const childEndTimeMs = Math.min(child.facts.endTimeMs!, parentEndTimeMs);
    if (childEndTimeMs < childStartTimeMs) {
      return [];
    }
    if (childEndTimeMs === childStartTimeMs) {
      continue;
    }
    intervals.push({
      startTimeMs: childStartTimeMs,
      endTimeMs: childEndTimeMs,
    });
  }
  intervals.sort(compareTraceSpanTreeIntervals);

  const rows: TraceSpanTreeUntrackedRow[] = [];
  let coveredUntilMs = parentStartTimeMs;
  for (const interval of intervals) {
    appendTraceSpanTreeUntrackedRow({
      rows,
      parentSpanRef,
      depth,
      startTimeMs: coveredUntilMs,
      endTimeMs: interval.startTimeMs,
      minDurationMs,
      rootDurationMs,
    });
    coveredUntilMs = Math.max(coveredUntilMs, interval.endTimeMs);
  }
  appendTraceSpanTreeUntrackedRow({
    rows,
    parentSpanRef,
    depth,
    startTimeMs: coveredUntilMs,
    endTimeMs: parentEndTimeMs,
    minDurationMs,
    rootDurationMs,
  });
  return rows;
}

/** Appends one positive duration-eligible inferred gap row. */
function appendTraceSpanTreeUntrackedRow(params: {
  /** Mutable projection-local output rows for the current parent. */
  rows: TraceSpanTreeUntrackedRow[];
  /** Visible parent whose direct-child coverage leaves the gap. */
  parentSpanRef: SpanRef;
  /** Zero-based depth assigned to the inferred row. */
  depth: number;
  /** Gap start timestamp in milliseconds. */
  startTimeMs: number;
  /** Gap end timestamp in milliseconds. */
  endTimeMs: number;
  /** Minimum inferred duration retained by this projection. */
  minDurationMs: number;
  /** Selected root duration used for heat-ratio normalization. */
  rootDurationMs: number | null;
}): void {
  const durationMs = params.endTimeMs - params.startTimeMs;
  if (durationMs <= 0 || durationMs < params.minDurationMs) {
    return;
  }
  params.rows.push({
    type: 'untracked',
    key: `untracked:${params.parentSpanRef}:${params.startTimeMs}:${params.endTimeMs}`,
    parentSpanRef: params.parentSpanRef,
    depth: params.depth,
    startTimeMs: params.startTimeMs,
    endTimeMs: params.endTimeMs,
    durationMs,
    durationRatio: getDurationRatio(durationMs, params.rootDurationMs),
  });
}

/** Orders direct children by their stable scalar span sort keys. */
function compareTraceSpanTreeChildren(left: TraceSpanTreeChild, right: TraceSpanTreeChild): number {
  return compareTraceSpanTreeFacts(left.facts, right.facts);
}

/** Orders mixed direct span and untracked entries by their timeline positions. */
function compareTraceSpanTreeChildEntries(
  left: TraceSpanTreeChildEntry,
  right: TraceSpanTreeChildEntry,
): number {
  const leftStartTimeMs = left.type === 'span' ? left.facts.startTimeMs : left.startTimeMs;
  const rightStartTimeMs = right.type === 'span' ? right.facts.startTimeMs : right.startTimeMs;
  const startComparison = compareNullableNumber(leftStartTimeMs, rightStartTimeMs);
  if (startComparison !== 0) {
    return startComparison;
  }
  const leftEndTimeMs = left.type === 'span' ? left.facts.endTimeMs : left.endTimeMs;
  const rightEndTimeMs = right.type === 'span' ? right.facts.endTimeMs : right.endTimeMs;
  const endComparison = compareNullableNumber(leftEndTimeMs, rightEndTimeMs);
  if (endComparison !== 0) {
    return endComparison;
  }
  if (left.type !== right.type) {
    return left.type === 'untracked' ? -1 : 1;
  }
  if (left.type === 'span' && right.type === 'span') {
    return compareTraceSpanTreeFacts(left.facts, right.facts);
  }
  if (left.type === 'untracked' && right.type === 'untracked') {
    return left.key.localeCompare(right.key);
  }
  return 0;
}

/** Orders scalar span facts by start, end, external id, and exact ref. */
function compareTraceSpanTreeFacts(
  left: TraceSpanTreeSpanFacts,
  right: TraceSpanTreeSpanFacts,
): number {
  const startComparison = compareNullableNumber(left.startTimeMs, right.startTimeMs);
  if (startComparison !== 0) {
    return startComparison;
  }
  const endComparison = compareNullableNumber(left.endTimeMs, right.endTimeMs);
  if (endComparison !== 0) {
    return endComparison;
  }
  const spanIdComparison = compareNullableString(left.spanId, right.spanId);
  if (spanIdComparison !== 0) {
    return spanIdComparison;
  }
  return left.spanRef - right.spanRef;
}

/** Orders raw timing intervals by start and then end timestamps. */
function compareTraceSpanTreeIntervals(
  left: TraceSpanTreeInterval,
  right: TraceSpanTreeInterval,
): number {
  return left.startTimeMs - right.startTimeMs || left.endTimeMs - right.endTimeMs;
}

/** Orders nullable numbers with finite values before missing values. */
function compareNullableNumber(left: number | null, right: number | null): number {
  if (left == null) {
    return right == null ? 0 : 1;
  }
  if (right == null) {
    return -1;
  }
  return left - right;
}

/** Orders nullable strings with present values before missing values. */
function compareNullableString(left: string | null, right: string | null): number {
  if (left == null) {
    return right == null ? 0 : 1;
  }
  if (right == null) {
    return -1;
  }
  return left.localeCompare(right);
}

/** Returns whether a span duration survives the session-local floor. */
function spanPassesDurationFloor(durationMs: number | null, minDurationMs: number): boolean {
  return minDurationMs === 0 || (durationMs != null && durationMs >= minDurationMs);
}

/** Returns whether one scalar span fact bundle has a safe finished interval. */
function hasFinishedInterval(facts: TraceSpanTreeSpanFacts): boolean {
  return (
    facts.status === 'finished' &&
    facts.startTimeMs != null &&
    facts.endTimeMs != null &&
    facts.endTimeMs >= facts.startTimeMs
  );
}

/** Returns a clamped root-relative duration ratio, or null without safe durations. */
function getDurationRatio(durationMs: number | null, rootDurationMs: number | null): number | null {
  if (
    durationMs == null ||
    rootDurationMs == null ||
    !Number.isFinite(durationMs) ||
    !Number.isFinite(rootDurationMs) ||
    rootDurationMs <= 0
  ) {
    return null;
  }
  return Math.min(Math.max(durationMs / rootDurationMs, 0), 1);
}

/** Keeps finite numeric scalar values and normalizes every other value to null. */
function normalizeFiniteNumber(value: number | null): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

/** Narrows one nullable scalar to a finite non-negative number. */
function isFiniteNonNegativeNumber(value: number | null): value is number {
  return value != null && Number.isFinite(value) && value >= 0;
}

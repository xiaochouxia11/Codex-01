import { getTraceLayoutSpanLaneIndex } from './trace-layout';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { ProcessRef, ThreadRef } from '../trace-graph/trace-id-encoder';
import type { SpanRef } from '../trace-graph/trace-types';
import type { ThreadLaneMetadata, TraceLayout } from './trace-layout';

/** Span-relative operation used to reveal or fold one process or thread. */
export type TraceSpanLaneFoldMode = 'unfold-process' | 'fold-process' | 'fold-thread';

/** Owner-relative operation for fully or incrementally adjusting visible span lanes. */
export type TraceLaneFoldAdjustmentMode =
  | 'unfold-process'
  | 'reveal-process-lanes'
  | 'hide-process-lanes'
  | 'unfold-thread'
  | 'reveal-thread-lanes'
  | 'hide-thread-lanes';

/** Explicit visible lane indices owned by each graph and canonical thread ref. */
export type TraceSpanLaneFoldState = ReadonlyMap<
  TraceGraph,
  ReadonlyMap<ThreadRef, readonly number[]>
>;

/** Updates only the threads owned by the process or thread containing the selected span. */
export function setTraceSpanLaneFold(params: {
  /** Existing graph-owned lane-fold state. */
  readonly foldState: TraceSpanLaneFoldState;
  /** Trace graphs aligned with the current base layouts. */
  readonly traceGraphs: readonly TraceGraph[];
  /** Current base layouts containing canonical span lane assignments. */
  readonly traceLayouts: readonly TraceLayout[];
  /** Graph index that owns the selected span. */
  readonly graphIndex: number;
  /** Canonical selected span that determines the process, thread, and fold depth. */
  readonly spanRef: SpanRef;
  /** Whether to reveal a process or fold a process or thread at the selected lane. */
  readonly mode: TraceSpanLaneFoldMode;
}): TraceSpanLaneFoldState {
  const graph = params.traceGraphs[params.graphIndex];
  const traceLayout = params.traceLayouts[params.graphIndex];
  const processRef = graph?.getProcessRefBySpanRef(params.spanRef);
  const selectedThreadRef = graph?.getThreadRefBySpanRef(params.spanRef);
  const selectedLaneIndex = traceLayout
    ? getTraceLayoutSpanLaneIndex(traceLayout, params.spanRef)
    : undefined;
  if (
    !graph ||
    !traceLayout ||
    processRef == null ||
    selectedThreadRef == null ||
    selectedLaneIndex == null
  ) {
    return params.foldState;
  }

  const threadRefs =
    params.mode === 'fold-thread'
      ? [selectedThreadRef]
      : graph.getThreadRefsByProcessRef(processRef);
  const unfoldedLaneCounts =
    params.mode === 'unfold-process'
      ? buildTraceProcessAssignedLaneCounts({ graph, traceLayout, processRef })
      : undefined;
  const nextGraphFoldState = new Map(params.foldState.get(graph));
  for (const threadRef of threadRefs) {
    const threadLayout = traceLayout.threadLayoutMapByRef.get(threadRef);
    const laneCount = Math.max(
      threadLayout?.lanes?.laneCount ?? 0,
      unfoldedLaneCounts?.get(threadRef) ?? 0,
    );
    if (laneCount < 1) {
      continue;
    }
    const visibleLaneCount =
      params.mode === 'unfold-process' ? laneCount : Math.min(selectedLaneIndex + 1, laneCount);
    nextGraphFoldState.set(
      threadRef,
      Array.from({ length: visibleLaneCount }, (_, laneIndex) => laneIndex),
    );
  }
  if (nextGraphFoldState.size === 0) {
    return params.foldState;
  }

  const nextFoldState = new Map(params.foldState);
  nextFoldState.set(graph, nextGraphFoldState);
  return nextFoldState;
}

/** Adjusts only the canonical process or thread targeted by an overflow interaction. */
export function adjustTraceSpanLaneFold(params: {
  /** Existing graph-owned lane-fold state. */
  readonly foldState: TraceSpanLaneFoldState;
  /** Trace graphs aligned with the current base layouts. */
  readonly traceGraphs: readonly TraceGraph[];
  /** Current base layouts containing canonical lane assignments. */
  readonly traceLayouts: readonly TraceLayout[];
  /** Graph index that owns the targeted process and thread refs. */
  readonly graphIndex: number;
  /** Canonical process that owns the folded span lanes. */
  readonly processRef: ProcessRef;
  /** Canonical thread targeted by a thread-only folding interaction. */
  readonly threadRef?: ThreadRef;
  /** Process-wide or thread-specific full or incremental fold adjustment. */
  readonly mode: TraceLaneFoldAdjustmentMode;
  /** Number of lanes revealed or hidden by an incremental adjustment. */
  readonly laneCount?: number;
}): TraceSpanLaneFoldState {
  const graph = params.traceGraphs[params.graphIndex];
  const traceLayout = params.traceLayouts[params.graphIndex];
  if (!graph || !traceLayout) {
    return params.foldState;
  }

  const processThreadRefs = graph.getThreadRefsByProcessRef(params.processRef);
  const adjustsThread = params.mode.endsWith('-thread') || params.mode.includes('-thread-');
  if (
    adjustsThread &&
    (params.threadRef == null || !processThreadRefs.includes(params.threadRef))
  ) {
    return params.foldState;
  }

  const targetThreadRefs = adjustsThread ? [params.threadRef!] : processThreadRefs;
  const assignedLaneCounts = buildTraceProcessAssignedLaneCounts({
    graph,
    traceLayout,
    processRef: params.processRef,
  });
  const laneDelta = Math.max(1, Math.floor(params.laneCount ?? 10));
  const previousGraphFoldState = params.foldState.get(graph);
  const nextGraphFoldState = new Map(previousGraphFoldState);
  let changed = false;

  for (const threadRef of targetThreadRefs) {
    const threadLayout = traceLayout.threadLayoutMapByRef.get(threadRef);
    const availableLaneCount = Math.max(
      threadLayout?.lanes?.laneCount ?? 0,
      assignedLaneCounts.get(threadRef) ?? 0,
    );
    if (availableLaneCount < 1) {
      continue;
    }

    const previousVisibleLaneIndices = previousGraphFoldState?.get(threadRef);
    const currentVisibleLaneCount =
      previousVisibleLaneIndices?.length ??
      threadLayout?.lanes?.visibleLaneIndices?.length ??
      threadLayout?.lanes?.renderedLaneCount ??
      availableLaneCount;
    const nextVisibleLaneCount = params.mode.startsWith('unfold-')
      ? availableLaneCount
      : params.mode.startsWith('reveal-')
        ? Math.min(availableLaneCount, currentVisibleLaneCount + laneDelta)
        : Math.max(1, currentVisibleLaneCount - laneDelta);
    if (nextVisibleLaneCount === currentVisibleLaneCount) {
      continue;
    }

    nextGraphFoldState.set(
      threadRef,
      Array.from({ length: nextVisibleLaneCount }, (_, laneIndex) => laneIndex),
    );
    changed = true;
  }

  if (!changed) {
    return params.foldState;
  }

  const nextFoldState = new Map(params.foldState);
  nextFoldState.set(graph, nextGraphFoldState);
  return nextFoldState;
}

/** Opens only the selected thread lanes necessary to make one navigated span visible. */
export function revealTraceSpanLaneFold(params: {
  /** Existing graph-owned process and thread lane folds. */
  readonly foldState: TraceSpanLaneFoldState;
  /** Trace graphs aligned with the current base layouts. */
  readonly traceGraphs: readonly TraceGraph[];
  /** Base layouts containing canonical span lane assignments. */
  readonly traceLayouts: readonly TraceLayout[];
  /** Graph index that owns the navigated span. */
  readonly graphIndex: number;
  /** Exact navigated span that must become visible. */
  readonly spanRef: SpanRef;
}): TraceSpanLaneFoldState {
  const graph = params.traceGraphs[params.graphIndex];
  const traceLayout = params.traceLayouts[params.graphIndex];
  const threadRef = graph?.getThreadRefBySpanRef(params.spanRef);
  const laneIndex = traceLayout
    ? getTraceLayoutSpanLaneIndex(traceLayout, params.spanRef)
    : undefined;
  if (!graph || !traceLayout || threadRef == null || laneIndex == null) {
    return params.foldState;
  }

  const threadLayout = traceLayout.threadLayoutMapByRef.get(threadRef);
  const currentVisibleLaneIndices = params.foldState.get(graph)?.get(threadRef);
  const renderedLaneCount = threadLayout?.lanes?.renderedLaneCount ?? 0;
  if (
    currentVisibleLaneIndices
      ? currentVisibleLaneIndices.includes(laneIndex)
      : laneIndex < renderedLaneCount
  ) {
    return params.foldState;
  }

  const nextVisibleLaneCount = Math.max(
    laneIndex + 1,
    ...(currentVisibleLaneIndices?.map((visibleLaneIndex) => visibleLaneIndex + 1) ?? []),
  );
  const nextGraphFoldState = new Map(params.foldState.get(graph));
  nextGraphFoldState.set(
    threadRef,
    Array.from({ length: nextVisibleLaneCount }, (_, visibleLaneIndex) => visibleLaneIndex),
  );
  const nextFoldState = new Map(params.foldState);
  nextFoldState.set(graph, nextGraphFoldState);
  return nextFoldState;
}

/** Converts graph-owned lane folds into the existing low-cardinality layout override format. */
export function buildTraceSpanLaneLayoutOverrides(params: {
  /** Current trace graphs whose canonical thread refs remain valid. */
  readonly traceGraphs: readonly TraceGraph[];
  /** Graph-owned process and thread lane-fold state. */
  readonly foldState: TraceSpanLaneFoldState;
}):
  | ReadonlyMap<TraceGraph, ReadonlyMap<ThreadRef, Pick<ThreadLaneMetadata, 'visibleLaneIndices'>>>
  | undefined {
  const overrides = new Map<
    TraceGraph,
    ReadonlyMap<ThreadRef, Pick<ThreadLaneMetadata, 'visibleLaneIndices'>>
  >();
  for (const graph of params.traceGraphs) {
    const graphOverrides = new Map<ThreadRef, Pick<ThreadLaneMetadata, 'visibleLaneIndices'>>();
    for (const [threadRef, visibleLaneIndices] of params.foldState.get(graph) ?? []) {
      if (!graph.getThreadSourceByRef(threadRef)) {
        continue;
      }
      graphOverrides.set(threadRef, { visibleLaneIndices: [...visibleLaneIndices] });
    }
    if (graphOverrides.size > 0) {
      overrides.set(graph, graphOverrides);
    }
  }
  return overrides.size > 0 ? overrides : undefined;
}

/** Transfers lane-fold owners across compatible graph replacements and drops stale owners. */
export function rebindTraceSpanLaneFoldState(params: {
  /** Existing graph-owned lane-fold state. */
  readonly foldState: TraceSpanLaneFoldState;
  /** Trace graphs mounted when the lane-fold state was created. */
  readonly previousTraceGraphs: readonly TraceGraph[];
  /** Replacement trace graphs now mounted in the viewer. */
  readonly traceGraphs: readonly TraceGraph[];
}): TraceSpanLaneFoldState {
  let replacements:
    | Array<{
        readonly previousGraph: TraceGraph;
        readonly nextGraph?: TraceGraph;
      }>
    | undefined;
  for (const graph of params.foldState.keys()) {
    if (params.traceGraphs.includes(graph)) {
      continue;
    }
    const graphIndex = params.previousTraceGraphs.indexOf(graph);
    const candidateGraph = graphIndex < 0 ? undefined : params.traceGraphs[graphIndex];
    (replacements ??= []).push({
      previousGraph: graph,
      nextGraph: candidateGraph?.traceDataset === graph.traceDataset ? candidateGraph : undefined,
    });
  }
  if (!replacements) {
    return params.foldState;
  }

  const nextFoldState = new Map(params.foldState);
  for (const { previousGraph } of replacements) {
    nextFoldState.delete(previousGraph);
  }
  for (const { previousGraph, nextGraph } of replacements) {
    const graphFoldState = params.foldState.get(previousGraph);
    if (nextGraph && graphFoldState && !nextFoldState.has(nextGraph)) {
      nextFoldState.set(nextGraph, graphFoldState);
    }
  }
  return nextFoldState;
}

/** Reads assigned lane depths only from spans owned by the explicitly unfolded process. */
export function buildTraceProcessAssignedLaneCounts(params: {
  /** Graph that owns canonical process, thread, and span refs. */
  readonly graph: TraceGraph;
  /** Base layout that owns the already-computed span lane columns. */
  readonly traceLayout: TraceLayout;
  /** Exact process ref explicitly requested by the user. */
  readonly processRef: ProcessRef;
}): ReadonlyMap<ThreadRef, number> {
  const laneCounts = new Map<ThreadRef, number>();
  for (const spanRef of params.graph.iterateVisibleSpanRefsByProcess(params.processRef)) {
    const threadRef = params.graph.getThreadRefBySpanRef(spanRef);
    const laneIndex = getTraceLayoutSpanLaneIndex(params.traceLayout, spanRef);
    if (threadRef != null && laneIndex != null) {
      laneCounts.set(threadRef, Math.max(laneCounts.get(threadRef) ?? 0, laneIndex + 1));
    }
  }
  return laneCounts;
}

import {
  getProcessRefIndex,
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
  getThreadRefProcessIndex,
  isThreadRef,
} from '../trace-graph/trace-id-encoder';

import type { TraceRuntimeChunk } from '../trace-graph/trace-chunk-registry';
import type { TraceGraph } from '../trace-graph/trace-graph';
import type { ProcessRef, ThreadRef } from '../trace-graph/trace-id-encoder';
import type { SpanRef } from '../trace-graph/trace-types';
import type { TraceLayout } from '../trace-layout/trace-layout';
import type { TracePreparedProcessRow } from './trace-prepared-scene';

/** Prepared span count for one of an owner's three most common components. */
export type TracePreparedOwnerComponentStats = {
  /** Declared component label, or the span name when no component column exists. */
  readonly name: string;
  /** Number of owner spans attributed to this component. */
  readonly spanCount: number;
};

/** Prepared identity and primary duration of an owner's longest span. */
export type TracePreparedOwnerLongestSpan = {
  /** Canonical runtime reference identifying the longest span. */
  readonly spanRef: SpanRef;
  /** Display name of the longest span. */
  readonly name: string;
  /** Primary duration of the longest span in milliseconds. */
  readonly durationMs: number;
};

/** Immutable process- or thread-scoped statistics prepared for a legend hover card. */
export type TracePreparedOwnerHoverStats = {
  /** Prepared display name of the process owning this process or thread summary. */
  readonly processName?: string;
  /** Total assigned owner lanes, including lanes hidden by process or thread folding. */
  readonly laneCount: number;
  /** Number of filter-visible owner spans, including spans in folded lanes. */
  readonly spanCount: number;
  /** Up to three most common components in descending span-count order. */
  readonly topComponents: readonly TracePreparedOwnerComponentStats[];
  /** Longest owner span, or null when no span has a finite primary duration. */
  readonly longestSpan: TracePreparedOwnerLongestSpan | null;
};

/** Ref-indexed, engine-prepared hover statistics for one foreground trace graph. */
export type TracePreparedGraphOwnerHoverStats = {
  /** Process-scoped legend statistics indexed by canonical graph-local process ref. */
  readonly byProcessRef: ReadonlyMap<ProcessRef, TracePreparedOwnerHoverStats>;
  /** Thread-scoped legend statistics indexed by canonical graph-local thread ref. */
  readonly byThreadRef: ReadonlyMap<ThreadRef, TracePreparedOwnerHoverStats>;
};

/** Inputs used to prepare process and thread hover statistics in one row-local span pass. */
export type BuildTracePreparedOwnerHoverStatsParams = {
  /** Arrow-backed graph used to read individual span ownership and scalar fields. */
  readonly graph: TraceGraph;
  /** Prepared foreground layout that supplies complete assigned owner lane counts. */
  readonly layout: TraceLayout;
  /** Prepared process rows that expose stable, filter-visible span-ref sources. */
  readonly rows: readonly TracePreparedProcessRow[];
  /** Exact previous graph that determined whether component attributes were declared. */
  readonly previousGraph?: TraceGraph;
  /** Immutable summaries owned by the exact previous prepared foreground scene. */
  readonly previousOwnerHoverStats?: TracePreparedGraphOwnerHoverStats;
  /** Authoritative process invalidations already produced by the owning trace engine. */
  readonly changedProcessRefs?: ReadonlySet<ProcessRef>;
};

/** Builds bounded process and thread hover summaries without materializing Arrow span rows. */
export function buildTracePreparedOwnerHoverStats(
  params: BuildTracePreparedOwnerHoverStatsParams,
): TracePreparedGraphOwnerHoverStats {
  const processAccumulators = new Map<ProcessRef, TraceOwnerHoverStatsAccumulator>();
  const threadAccumulators = new Map<ThreadRef, TraceOwnerHoverStatsAccumulator>();
  const componentAttributePath = ['component'] as const;
  const hasComponentAttribute = params.graph.hasSpanAttribute(componentAttributePath);
  const previousOwnerHoverStats =
    params.previousGraph &&
    params.previousOwnerHoverStats &&
    params.changedProcessRefs &&
    params.previousGraph.hasSpanAttribute(componentAttributePath) === hasComponentAttribute
      ? params.previousOwnerHoverStats
      : undefined;

  for (const preparedRow of params.rows) {
    const processRef = preparedRow.row.processRef;
    const processName = preparedRow.row.name.trim() || preparedRow.row.processId;
    const processLayout = params.layout.processLayoutMapByRef.get(processRef);
    const processLaneCount =
      processLayout?.threadLayouts.reduce(
        (laneCount, threadLayout) =>
          laneCount +
          Math.max(threadLayout.lanes?.assignedLaneCount ?? 0, threadLayout.lanes?.laneCount ?? 0),
        0,
      ) ?? 0;
    if (
      previousOwnerHoverStats &&
      canReuseTraceOwnerHoverStats({
        preparedRow,
        layout: params.layout,
        previousOwnerHoverStats,
        changedProcessRefs: params.changedProcessRefs!,
        processName,
        processLaneCount,
      })
    ) {
      continue;
    }
    const processAccumulator = createTraceOwnerHoverStatsAccumulator(processLaneCount, processName);
    processAccumulators.set(processRef, processAccumulator);

    let sharedThreadRef: ThreadRef | undefined;
    for (const threadRef of preparedRow.row.threadRefs) {
      const threadLayout = params.layout.threadLayoutMapByRef.get(threadRef);
      const lanes = threadLayout?.lanes;
      const threadLaneCount = Math.max(lanes?.assignedLaneCount ?? 0, lanes?.laneCount ?? 0);
      if (
        preparedRow.row.threadRefs.length === 1 &&
        processLayout?.threadLayouts.length === 1 &&
        threadLaneCount === processAccumulator.laneCount
      ) {
        sharedThreadRef = threadRef;
        threadAccumulators.set(threadRef, processAccumulator);
      } else {
        threadAccumulators.set(
          threadRef,
          createTraceOwnerHoverStatsAccumulator(threadLaneCount, processName),
        );
      }
    }

    const spanRefs = preparedRow.binaryBlockData?.spans;
    if (!spanRefs) {
      continue;
    }
    const scalarCursor =
      spanRefs.denseRanges && typeof params.graph.getSpanChunkByRef === 'function'
        ? createTraceOwnerHoverSpanScalarCursor(params.graph, processRef)
        : null;
    // Masked dense sources stream their borrowed visibility column in one pass, while indexed
    // `.at()` restarts at the first canonical row and becomes quadratic for filtered traces.
    for (const spanRef of spanRefs) {
      if (spanRef == null) {
        continue;
      }
      const hasTrustedScalars =
        scalarCursor != null && fillTraceOwnerHoverSpanScalars(scalarCursor, spanRef);
      const spanName =
        (hasTrustedScalars ? scalarCursor.spanName : params.graph.getSpanName(spanRef)) ??
        'Unnamed span';
      const componentAttribute = hasComponentAttribute
        ? params.graph.getSpanAttribute(spanRef, componentAttributePath)
        : undefined;
      const componentName =
        typeof componentAttribute === 'string' && componentAttribute.trim()
          ? componentAttribute.trim()
          : spanName;
      const durationMs = hasTrustedScalars
        ? scalarCursor.durationMs
        : params.graph.getSpanDurationMs(spanRef);
      const sourceThreadRef = hasTrustedScalars
        ? scalarCursor.threadRef
        : params.graph.getThreadRefBySpanRef(spanRef);
      const threadRef = sourceThreadRef;
      if (sharedThreadRef !== undefined && threadRef !== sharedThreadRef) {
        threadAccumulators.set(sharedThreadRef, {
          ...processAccumulator,
          componentCounts: new Map(processAccumulator.componentCounts),
        });
        sharedThreadRef = undefined;
      }
      accumulateTraceOwnerHoverSpan(
        processAccumulator,
        spanRef,
        spanName,
        componentName,
        durationMs,
      );
      const threadAccumulator = threadRef == null ? undefined : threadAccumulators.get(threadRef);
      if (threadAccumulator && threadAccumulator !== processAccumulator) {
        accumulateTraceOwnerHoverSpan(
          threadAccumulator,
          spanRef,
          spanName,
          componentName,
          durationMs,
        );
      }
    }
  }

  const byProcessRef = new Map<ProcessRef, TracePreparedOwnerHoverStats>();
  for (const preparedRow of params.rows) {
    const processRef = preparedRow.row.processRef;
    const accumulator = processAccumulators.get(processRef);
    const processStats = accumulator
      ? finishTraceOwnerHoverStats(accumulator)
      : previousOwnerHoverStats?.byProcessRef.get(processRef);
    if (processStats) {
      byProcessRef.set(processRef, processStats);
    }
  }
  const byThreadRef = new Map<ThreadRef, TracePreparedOwnerHoverStats>();
  for (const preparedRow of params.rows) {
    const processRef = preparedRow.row.processRef;
    const processAccumulator = processAccumulators.get(processRef);
    for (const threadRef of preparedRow.row.threadRefs) {
      const threadAccumulator = threadAccumulators.get(threadRef);
      if (!threadAccumulator) {
        const previousThreadStats = previousOwnerHoverStats?.byThreadRef.get(threadRef);
        if (previousThreadStats) {
          byThreadRef.set(threadRef, previousThreadStats);
        }
        continue;
      }
      const processStats =
        threadAccumulator === processAccumulator ? byProcessRef.get(processRef) : undefined;
      byThreadRef.set(threadRef, processStats ?? finishTraceOwnerHoverStats(threadAccumulator));
    }
  }
  return { byProcessRef, byThreadRef };
}

/** Minimal borrowed Arrow scalar column used during one owner-hover preparation pass. */
type TraceOwnerHoverSpanScalarColumn = {
  /** Returns one canonical row without allocating or retaining a row object. */
  readonly get: (rowIndex: number) => unknown;
};

/** Ephemeral process-scoped cursor over borrowed canonical span columns. */
type TraceOwnerHoverSpanScalarCursor = {
  /** Current runtime graph that owns the cursor's finalized physical chunks. */
  readonly graph: TraceGraph;
  /** Exact process owner accepted by this row-local preparation pass. */
  readonly processRef: ProcessRef;
  /** Most recently inspected sparse chunk index, or -1 before the first row. */
  chunkIndex: number;
  /** Canonical span-row count bound once when the active physical chunk changes. */
  rowCount: number;
  /** Accepted process-scoped runtime chunk, or null while the generic fallback is required. */
  chunk: TraceRuntimeChunk | null;
  /** Borrowed display-name vector bound once for the accepted physical chunk. */
  spanNameColumn: TraceOwnerHoverSpanScalarColumn | null;
  /** Borrowed primary-duration vector bound once for the accepted physical chunk. */
  durationMsColumn: TraceOwnerHoverSpanScalarColumn | null;
  /** Existing registry-owned thread-ref vector borrowed without creating another Arrow vector. */
  threadRefColumn: TraceOwnerHoverSpanScalarColumn | null;
  /** Most recently decoded span display name, or null for an unnamed row. */
  spanName: string | null;
  /** Most recently decoded primary duration, or null when the Arrow scalar is null. */
  durationMs: number | null;
  /** Most recently decoded, validated process-local thread owner. */
  threadRef: ThreadRef | null;
};

/** Creates one short-lived scalar cursor without retaining historical graphs or Arrow columns. */
function createTraceOwnerHoverSpanScalarCursor(
  graph: TraceGraph,
  processRef: ProcessRef,
): TraceOwnerHoverSpanScalarCursor {
  return {
    graph,
    processRef,
    chunkIndex: -1,
    rowCount: 0,
    chunk: null,
    spanNameColumn: null,
    durationMsColumn: null,
    threadRefColumn: null,
    spanName: null,
    durationMs: null,
    threadRef: null,
  };
}

/** Reads one canonical row from already-bound vectors, preserving malformed-owner fallbacks. */
function fillTraceOwnerHoverSpanScalars(
  cursor: TraceOwnerHoverSpanScalarCursor,
  spanRef: SpanRef,
): boolean {
  const chunkIndex = getSpanRefChunkIndex(spanRef);
  if (cursor.chunkIndex !== chunkIndex) {
    cursor.chunkIndex = chunkIndex;
    cursor.rowCount = 0;
    cursor.chunk = null;
    cursor.spanNameColumn = null;
    cursor.durationMsColumn = null;
    cursor.threadRefColumn = null;

    const chunk = cursor.graph.getSpanChunkByRef(spanRef);
    if (!chunk || chunk.processRefs.length !== 1 || chunk.processRefs[0] !== cursor.processRef) {
      return false;
    }
    const spanNameColumn = chunk.spanTable.getChild('name');
    const durationMsColumn = chunk.spanTable.getChild('duration_ms');
    const threadRefColumn = chunk.spanColumns.threadRef;
    if (!spanNameColumn || !durationMsColumn || !threadRefColumn) {
      return false;
    }
    cursor.rowCount = chunk.spanTable.numRows;
    cursor.chunk = chunk;
    cursor.spanNameColumn = spanNameColumn;
    cursor.durationMsColumn = durationMsColumn;
    cursor.threadRefColumn = threadRefColumn;
  }

  const chunk = cursor.chunk;
  const spanNameColumn = cursor.spanNameColumn;
  const durationMsColumn = cursor.durationMsColumn;
  const threadRefColumn = cursor.threadRefColumn;
  const rowIndex = getSpanRefRowIndex(spanRef);
  if (
    !chunk ||
    !spanNameColumn ||
    !durationMsColumn ||
    !threadRefColumn ||
    rowIndex >= cursor.rowCount
  ) {
    return false;
  }

  const threadRef = threadRefColumn.get(rowIndex);
  if (
    typeof threadRef !== 'number' ||
    !isThreadRef(threadRef) ||
    getThreadRefProcessIndex(threadRef) !== getProcessRefIndex(cursor.processRef)
  ) {
    return false;
  }
  const spanName = spanNameColumn.get(rowIndex);
  const durationMs = durationMsColumn.get(rowIndex);
  if (
    (spanName != null && typeof spanName !== 'string') ||
    (durationMs != null && typeof durationMs !== 'number')
  ) {
    return false;
  }

  cursor.spanName = spanName ?? null;
  cursor.durationMs = durationMs ?? null;
  cursor.threadRef = threadRef;
  return true;
}

/** Temporary scalar aggregation state discarded as soon as graph-scene preparation finishes. */
type TraceOwnerHoverStatsAccumulator = {
  /** Display name already available on the engine-prepared process row. */
  readonly processName: string;
  /** Total assigned lanes represented by the process or thread. */
  readonly laneCount: number;
  /** Filter-visible span count collected from prepared row-local span refs. */
  spanCount: number;
  /** Temporary component counts reduced to at most three prepared output entries. */
  readonly componentCounts: Map<string, number>;
  /** Longest finite-duration span encountered in stable prepared row order. */
  longestSpan: TracePreparedOwnerLongestSpan | null;
};

/** Validates one unchanged process's exact immutable process and thread hover summaries. */
function canReuseTraceOwnerHoverStats(params: {
  /** Current immutable prepared process row being considered for direct owner reuse. */
  readonly preparedRow: TracePreparedProcessRow;
  /** Current layout used to validate process and thread lane-count presentation. */
  readonly layout: TraceLayout;
  /** Exact previous prepared-scene summaries that remain owned by the engine snapshot. */
  readonly previousOwnerHoverStats: TracePreparedGraphOwnerHoverStats;
  /** Engine-owned invalidations identifying processes whose visible data changed. */
  readonly changedProcessRefs: ReadonlySet<ProcessRef>;
  /** Current process display label used by both process and thread summaries. */
  readonly processName: string;
  /** Current total assigned process lane count. */
  readonly processLaneCount: number;
}): boolean {
  const processRef = params.preparedRow.row.processRef;
  const previousProcessStats = params.previousOwnerHoverStats.byProcessRef.get(processRef);
  if (
    params.changedProcessRefs.has(processRef) ||
    !previousProcessStats ||
    previousProcessStats.processName !== params.processName ||
    previousProcessStats.laneCount !== params.processLaneCount
  ) {
    return false;
  }
  for (const threadRef of params.preparedRow.row.threadRefs) {
    const previousThreadStats = params.previousOwnerHoverStats.byThreadRef.get(threadRef);
    const lanes = params.layout.threadLayoutMapByRef.get(threadRef)?.lanes;
    const threadLaneCount = Math.max(lanes?.assignedLaneCount ?? 0, lanes?.laneCount ?? 0);
    if (
      !previousThreadStats ||
      previousThreadStats.processName !== params.processName ||
      previousThreadStats.laneCount !== threadLaneCount
    ) {
      return false;
    }
  }
  return true;
}

/** Creates bounded, owner-local accumulation state for a prepared legend row. */
function createTraceOwnerHoverStatsAccumulator(
  laneCount: number,
  processName: string,
): TraceOwnerHoverStatsAccumulator {
  return { processName, laneCount, spanCount: 0, componentCounts: new Map(), longestSpan: null };
}

/** Accumulates one Arrow-backed span's scalar fields into its process or thread summary. */
function accumulateTraceOwnerHoverSpan(
  accumulator: TraceOwnerHoverStatsAccumulator,
  spanRef: SpanRef,
  spanName: string,
  componentName: string,
  durationMs: number | null,
): void {
  accumulator.spanCount += 1;
  accumulator.componentCounts.set(
    componentName,
    (accumulator.componentCounts.get(componentName) ?? 0) + 1,
  );
  if (
    durationMs != null &&
    Number.isFinite(durationMs) &&
    (accumulator.longestSpan == null || durationMs > accumulator.longestSpan.durationMs)
  ) {
    accumulator.longestSpan = {
      spanRef,
      name: spanName,
      durationMs,
    };
  }
}

/** Reduces temporary component counts to a stable, bounded immutable hover summary. */
function finishTraceOwnerHoverStats(
  accumulator: TraceOwnerHoverStatsAccumulator,
): TracePreparedOwnerHoverStats {
  const topComponents: TracePreparedOwnerComponentStats[] = [];
  for (const [name, spanCount] of accumulator.componentCounts) {
    const lowestTopComponent = topComponents[2];
    if (
      lowestTopComponent &&
      (spanCount < lowestTopComponent.spanCount ||
        (spanCount === lowestTopComponent.spanCount &&
          name.localeCompare(lowestTopComponent.name) >= 0))
    ) {
      continue;
    }
    topComponents.push({ name, spanCount });
    topComponents.sort(
      (left, right) => right.spanCount - left.spanCount || left.name.localeCompare(right.name),
    );
    if (topComponents.length > 3) {
      topComponents.pop();
    }
  }
  return {
    processName: accumulator.processName,
    laneCount: accumulator.laneCount,
    spanCount: accumulator.spanCount,
    topComponents,
    longestSpan: accumulator.longestSpan,
  };
}

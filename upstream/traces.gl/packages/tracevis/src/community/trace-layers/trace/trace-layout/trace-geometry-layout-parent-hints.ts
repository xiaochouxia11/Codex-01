import { traceDependencyKeywordFlagsHasParent } from '../ingestion/trace-dependency-arrow-fields';
import {
  getProcessRefIndex,
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
  isSpanRef,
} from '../trace-graph/trace-id-encoder';
import { TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE } from '../trace-visible-parent-dependency-projection';
import { INVALID_TRACE_LAYOUT_SPAN_LANE_INDEX } from './trace-layout';

import type { TraceGraph } from '../trace-graph/trace-graph';
import type { ProcessRef } from '../trace-graph/trace-id-encoder';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { SpanRef, TraceProcessId } from '../trace-graph/trace-types';
import type { TraceLayoutSpanLaneColumn } from './trace-layout';

/** Inputs used to prove that sparse explicit parents cannot change dense lane assignments. */
export type TraceLayoutDenseParentHintValidation = {
  /** Canonical graph supplying borrowed dependency columns and immutable parent projections. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Canonical process identifier whose same-process dependencies are validated. */
  readonly processId: string;
  /** Canonical owner process ref whose encoded index identifies projected parent rows. */
  readonly processRef: ProcessRef;
  /** Already-built dense lane columns aligned with canonical span chunk rows. */
  readonly laneColumnsByChunkIndex: ReadonlyMap<number, TraceLayoutSpanLaneColumn>;
  /** Public lane-order policy whose legacy mode applies stricter parent-depth semantics. */
  readonly laneOrderingPolicy: TraceVisSettings['laneOrderingPolicy'];
  /** Public parent-direction policy; upward parent links have no ordering constraint. */
  readonly parentDirection: TraceVisSettings['parentDirection'];
};

/**
 * Prove that explicit parents preserve one already-built dense primary-lane assignment.
 *
 * Same-process parent rows crossing thread boundaries cannot affect per-thread Kahn layout.
 * Visible same-thread parents also preserve budgeted-policy semantics when both endpoints remain
 * in lane zero. Richer lanes, overlapping ancestry, malformed refs, and strict legacy ordering
 * conservatively return false so the existing full semantic assignment remains authoritative.
 *
 * The scan borrows Arrow buffers, final lane columns, and snapshot projection arrays directly; it
 * retains no per-span objects, maps, indexes, caches, or reuse keys.
 */
export function canUseTraceLayoutDensePrimaryParentHints(
  params: Readonly<TraceLayoutDenseParentHintValidation>,
): boolean {
  if (params.parentDirection === 'allow-upward' && params.laneOrderingPolicy !== 'legacy') {
    return true;
  }

  const dependencyTable =
    params.traceGraph.sameProcessDependencyTableMap[params.processId as TraceProcessId];
  if (dependencyTable) {
    const keywordFlagsColumn = dependencyTable.getChild('keywordFlags');
    const startSpanRefColumn = dependencyTable.getChild('startSpanRef');
    const endSpanRefColumn = dependencyTable.getChild('endSpanRef');
    if (!keywordFlagsColumn || !startSpanRefColumn || !endSpanRefColumn) {
      return false;
    }

    const canPreserveCanonicalParents = everyTraceLayoutParentDependencyRow(
      keywordFlagsColumn,
      dependencyTable.numRows,
      (rowIndex) =>
        isTraceLayoutDenseParentLaneSafe(
          params,
          startSpanRefColumn.get(rowIndex),
          endSpanRefColumn.get(rowIndex),
        ),
    );
    if (!canPreserveCanonicalParents) {
      return false;
    }
  }

  const parentProjection = params.traceGraph.traceViewSnapshot.parentDependencyProjection;
  if (!parentProjection) {
    return true;
  }
  const processIndexes = parentProjection.sameProcessDependencyProcessIndexes;
  const sameProcessOrdinals = parentProjection.sameProcessDependencyOrdinals;
  if (processIndexes.length !== sameProcessOrdinals.length) {
    return false;
  }
  const processIndex = getProcessRefIndex(params.processRef);
  for (
    let sameProcessOrdinalIndex = findFirstTraceLayoutProjectedParentProcessIndex(
      processIndexes,
      processIndex,
    );
    sameProcessOrdinalIndex < sameProcessOrdinals.length &&
    processIndexes[sameProcessOrdinalIndex] === processIndex;
    sameProcessOrdinalIndex += 1
  ) {
    const dependencyOrdinal = sameProcessOrdinals[sameProcessOrdinalIndex];
    if (dependencyOrdinal == null) {
      return false;
    }
    const dependencyOffset = dependencyOrdinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
    if (
      !isTraceLayoutDenseParentLaneSafe(
        params,
        parentProjection.dependencyData[dependencyOffset + 1],
        parentProjection.dependencyData[dependencyOffset + 2],
      )
    ) {
      return false;
    }
  }

  return true;
}

/** Locate one canonical process's first projected parent ordinal in owner-sorted numeric data. */
function findFirstTraceLayoutProjectedParentProcessIndex(
  processIndexes: Readonly<Uint32Array>,
  processIndex: number,
): number {
  let low = 0;
  let high = processIndexes.length;
  while (low < high) {
    const midpoint = low + Math.floor((high - low) / 2);
    if ((processIndexes[midpoint] ?? Number.POSITIVE_INFINITY) < processIndex) {
      low = midpoint + 1;
    } else {
      high = midpoint;
    }
  }
  return low;
}

/** Borrowed Arrow Uint8 batch metadata required for a direct sparse parent-flag scan. */
type TraceLayoutParentKeywordFlagsBatch = {
  /** Number of complete keyword flag values represented by the borrowed batch. */
  readonly length: number;
  /** Canonical Arrow vector offset; only zero-offset complete batches are trusted. */
  readonly offset: number;
  /** Number of nullable flag values; direct scans require an entirely non-null batch. */
  readonly nullCount: number;
  /** Borrowed scalar keyword flag values. */
  readonly values: Uint8Array;
};

/** Minimal Arrow scalar reader with optional trusted Uint8 batch storage. */
type TraceLayoutParentKeywordFlagsColumn = {
  /** Returns one checked Arrow scalar when the column cannot expose trusted batches. */
  get(rowIndex: number): unknown;
  /** Optional complete Arrow batch metadata borrowed for allocation-free scans. */
  readonly data?: readonly Partial<TraceLayoutParentKeywordFlagsBatch>[];
};

/** Visit only rows carrying parent keyword bits while borrowing complete Arrow byte batches. */
function everyTraceLayoutParentDependencyRow(
  keywordFlagsColumn: TraceLayoutParentKeywordFlagsColumn,
  rowCount: number,
  validateParentRow: (rowIndex: number) => boolean,
): boolean {
  const batches = keywordFlagsColumn.data;
  if (Array.isArray(batches) && batches.length > 0) {
    let representedRowCount = 0;
    for (const batch of batches) {
      if (
        !batch ||
        !Number.isSafeInteger(batch.length) ||
        (batch.length ?? -1) < 0 ||
        batch.offset !== 0 ||
        batch.nullCount !== 0 ||
        !(batch.values instanceof Uint8Array) ||
        batch.values.length < (batch.length ?? 0)
      ) {
        representedRowCount = -1;
        break;
      }
      representedRowCount += batch.length ?? 0;
      if (representedRowCount > rowCount) {
        representedRowCount = -1;
        break;
      }
    }
    if (representedRowCount === rowCount) {
      let rowOffset = 0;
      for (const batch of batches) {
        const flags = batch.values!;
        const batchLength = batch.length!;
        for (let batchRowIndex = 0; batchRowIndex < batchLength; batchRowIndex += 1) {
          if ((flags[batchRowIndex]! & 1) !== 0 && !validateParentRow(rowOffset + batchRowIndex)) {
            return false;
          }
        }
        rowOffset += batchLength;
      }
      return true;
    }
  }

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    if (
      traceDependencyKeywordFlagsHasParent(keywordFlagsColumn.get(rowIndex)) &&
      !validateParentRow(rowIndex)
    ) {
      return false;
    }
  }
  return true;
}

/** Returns whether one canonical or projected parent can leave dense thread lanes unchanged. */
function isTraceLayoutDenseParentLaneSafe(
  params: Readonly<TraceLayoutDenseParentHintValidation>,
  /** Checked canonical numeric parent-span ref borrowed from Arrow or projection data. */
  parentSpanRefValue: unknown,
  /** Checked canonical numeric child-span ref borrowed from Arrow or projection data. */
  childSpanRefValue: unknown,
): boolean {
  if (
    typeof parentSpanRefValue !== 'number' ||
    typeof childSpanRefValue !== 'number' ||
    !isSpanRef(parentSpanRefValue) ||
    !isSpanRef(childSpanRefValue)
  ) {
    return false;
  }
  const parentSpanRef: SpanRef = parentSpanRefValue;
  const childSpanRef: SpanRef = childSpanRefValue;
  const parentLane = getTraceLayoutDenseParentLane(params.laneColumnsByChunkIndex, parentSpanRef);
  const childLane = getTraceLayoutDenseParentLane(params.laneColumnsByChunkIndex, childSpanRef);
  if (parentLane == null || childLane == null) {
    return false;
  }
  if (
    parentLane === INVALID_TRACE_LAYOUT_SPAN_LANE_INDEX ||
    childLane === INVALID_TRACE_LAYOUT_SPAN_LANE_INDEX
  ) {
    return true;
  }
  const parentThreadRef = params.traceGraph.getThreadRefBySpanRef(parentSpanRef);
  const childThreadRef = params.traceGraph.getThreadRefBySpanRef(childSpanRef);
  if (parentThreadRef == null || childThreadRef == null) {
    return false;
  }
  if (parentThreadRef !== childThreadRef) {
    return true;
  }
  return params.laneOrderingPolicy !== 'legacy' && parentLane === 0 && childLane === 0;
}

/** Read one final dense lane directly from canonical chunk-aligned typed lane columns. */
function getTraceLayoutDenseParentLane(
  laneColumnsByChunkIndex: ReadonlyMap<number, TraceLayoutSpanLaneColumn>,
  spanRef: SpanRef,
): number | null {
  const laneColumn = laneColumnsByChunkIndex.get(getSpanRefChunkIndex(spanRef));
  const rowIndex = getSpanRefRowIndex(spanRef);
  if (!laneColumn || rowIndex < 0 || rowIndex >= laneColumn.values.length) {
    return null;
  }
  return laneColumn.values[rowIndex] ?? null;
}

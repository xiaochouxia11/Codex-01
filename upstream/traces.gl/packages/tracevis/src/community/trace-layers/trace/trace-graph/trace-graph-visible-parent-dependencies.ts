import { TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE } from '../trace-visible-parent-dependency-projection';
import {
  encodeCrossProcessDependencyRef,
  encodeLocalSpanRef,
  encodeSameProcessDependencyRef,
  getCrossProcessDependencyRefIndex,
  getProcessRefIndex,
  getSameProcessDependencyRefProcessIndex,
  getSameProcessDependencyRefRowIndex,
  isCrossProcessDependencyRef,
  isSameProcessDependencyRef,
} from './trace-id-encoder';

import type { TraceViewParentDependencyProjection } from '../trace-visible-parent-dependency-projection';
import type { TraceGraph } from './trace-graph';
import type {
  CrossProcessDependencyRef,
  ProcessRef,
  SameProcessDependencyRef,
  TraceDependencyRef,
} from './trace-id-encoder';
import type { SpanRef } from './trace-types';

/** Resolves the projected parent-dependency ordinal represented by one visible dependency ref. */
export function getTraceGraphProjectedParentDependencyOrdinal(
  traceGraph: Readonly<TraceGraph>,
  dependencyRef: TraceDependencyRef,
): number | null {
  const projection = traceGraph.traceViewSnapshot.parentDependencyProjection;
  if (!projection) {
    return null;
  }

  if (isCrossProcessDependencyRef(dependencyRef)) {
    const rowIndex = getCrossProcessDependencyRefIndex(dependencyRef);
    const canonicalRowCount = traceGraph.crossProcessDependencyTable.numRows;
    if (rowIndex >= canonicalRowCount) {
      const ordinal = rowIndex - canonicalRowCount;
      return projectedDependencyRefMatchesOrdinal(traceGraph, projection, dependencyRef, ordinal)
        ? ordinal
        : null;
    }
  } else if (isSameProcessDependencyRef(dependencyRef)) {
    const processIndex = getSameProcessDependencyRefProcessIndex(dependencyRef);
    const processId = traceGraph.processIdsByIndex[processIndex];
    const canonicalRowCount = processId
      ? (traceGraph.sameProcessDependencyTableMap[processId]?.numRows ?? 0)
      : 0;
    const rowIndex = getSameProcessDependencyRefRowIndex(dependencyRef);
    if (rowIndex >= canonicalRowCount) {
      const ordinal = rowIndex - canonicalRowCount;
      return projectedDependencyRefMatchesOrdinal(traceGraph, projection, dependencyRef, ordinal)
        ? ordinal
        : null;
    }
  } else {
    return null;
  }

  const ordinal = findProjectedParentDependencySourceOrdinal(projection, dependencyRef);
  return ordinal != null &&
    getTraceGraphProjectedParentDependencyRef(traceGraph, ordinal) === dependencyRef
    ? ordinal
    : null;
}

/** Returns the visible runtime dependency ref assigned to one projected parent relation. */
export function getTraceGraphProjectedParentDependencyRef(
  traceGraph: Readonly<TraceGraph>,
  ordinal: number,
): TraceDependencyRef | null {
  const projection = traceGraph.traceViewSnapshot.parentDependencyProjection;
  const offset = ordinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
  if (!projection || ordinal < 0 || offset + 2 >= projection.dependencyData.length) {
    return null;
  }

  const sourceDependencyRef = projection.dependencyData[offset] as TraceDependencyRef;
  const startSpanRef = projection.dependencyData[offset + 1] as SpanRef;
  const endSpanRef = projection.dependencyData[offset + 2] as SpanRef;
  const startProcessRef = traceGraph.getProcessRefBySpanRef(startSpanRef);
  const endProcessRef = traceGraph.getProcessRefBySpanRef(endSpanRef);
  if (startProcessRef == null || endProcessRef == null) {
    return null;
  }

  if (startProcessRef !== endProcessRef) {
    return isCrossProcessDependencyRef(sourceDependencyRef)
      ? sourceDependencyRef
      : encodeCrossProcessDependencyRef(traceGraph.crossProcessDependencyTable.numRows + ordinal);
  }

  if (
    isSameProcessDependencyRef(sourceDependencyRef) &&
    getSameProcessDependencyRefProcessIndex(sourceDependencyRef) ===
      getProcessRefIndex(startProcessRef)
  ) {
    return sourceDependencyRef;
  }

  const processIndex = getProcessRefIndex(startProcessRef);
  const processId = traceGraph.processIdsByIndex[processIndex];
  const canonicalRowCount = processId
    ? (traceGraph.sameProcessDependencyTableMap[processId]?.numRows ?? 0)
    : 0;
  return encodeSameProcessDependencyRef(
    encodeLocalSpanRef(processIndex, canonicalRowCount + ordinal),
  );
}

/** Returns the canonical source dependency underlying one visible projected parent dependency. */
export function getTraceGraphProjectedParentDependencySourceRef(
  traceGraph: Readonly<TraceGraph>,
  dependencyRef: TraceDependencyRef,
): TraceDependencyRef | null {
  const ordinal = getTraceGraphProjectedParentDependencyOrdinal(traceGraph, dependencyRef);
  return ordinal == null
    ? null
    : (traceGraph.traceViewSnapshot.parentDependencyProjection!.dependencyData[
        ordinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE
      ] as TraceDependencyRef);
}

/** Returns the cross-process source row preserving descriptive provenance for one stitched edge. */
export function getTraceGraphProjectedParentDependencyCrossAnchorRef(
  traceGraph: Readonly<TraceGraph>,
  dependencyRef: TraceDependencyRef,
): CrossProcessDependencyRef | null {
  const ordinal = getTraceGraphProjectedParentDependencyOrdinal(traceGraph, dependencyRef);
  if (ordinal == null) {
    return null;
  }
  const anchor =
    traceGraph.traceViewSnapshot.parentDependencyProjection!.dependencyData[
      ordinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE + 3
    ];
  return Number.isSafeInteger(anchor) && isCrossProcessDependencyRef(anchor)
    ? (anchor as CrossProcessDependencyRef)
    : null;
}

/** Reads one already-visible endpoint from a snapshot-owned projected parent dependency. */
export function getTraceGraphProjectedParentDependencySpanRef(
  traceGraph: Readonly<TraceGraph>,
  dependencyRef: TraceDependencyRef,
  endpoint: 'start' | 'end',
): SpanRef | null {
  const ordinal = getTraceGraphProjectedParentDependencyOrdinal(traceGraph, dependencyRef);
  return ordinal == null
    ? null
    : (traceGraph.traceViewSnapshot.parentDependencyProjection!.dependencyData[
        ordinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE + (endpoint === 'start' ? 1 : 2)
      ] as SpanRef);
}

/** Iterates projected incoming or outgoing parent dependencies touching one exact visible span. */
export function* iterateTraceGraphProjectedParentDependenciesForSpan(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  direction: 'incoming' | 'outgoing',
): IterableIterator<TraceDependencyRef> {
  const projection = traceGraph.traceViewSnapshot.parentDependencyProjection;
  if (!projection) {
    return;
  }
  const dependencyOrdinals =
    direction === 'incoming'
      ? projection.incomingDependencyOrdinals
      : projection.outgoingDependencyOrdinals;
  const endpointOffset = direction === 'incoming' ? 2 : 1;
  let index = findFirstProjectedDependencyOrdinalForSpan(
    projection,
    dependencyOrdinals,
    spanRef,
    endpointOffset,
  );
  while (index < dependencyOrdinals.length) {
    const ordinal = dependencyOrdinals[index]!;
    const projectedSpanRef =
      projection.dependencyData[
        ordinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE + endpointOffset
      ];
    if (projectedSpanRef !== spanRef) {
      break;
    }
    const dependencyRef = getTraceGraphProjectedParentDependencyRef(traceGraph, ordinal);
    if (dependencyRef != null) {
      yield dependencyRef;
    }
    index += 1;
  }
}

/** Iterates snapshot-owned projected dependencies whose visible endpoints span two processes. */
export function* iterateTraceGraphProjectedCrossProcessDependencyRefs(
  traceGraph: Readonly<TraceGraph>,
): IterableIterator<CrossProcessDependencyRef> {
  const projection = traceGraph.traceViewSnapshot.parentDependencyProjection;
  if (!projection) {
    return;
  }
  for (const ordinal of projection.crossProcessDependencyOrdinals) {
    const dependencyRef = getTraceGraphProjectedParentDependencyRef(traceGraph, ordinal);
    if (dependencyRef != null && isCrossProcessDependencyRef(dependencyRef)) {
      yield dependencyRef;
    }
  }
}

/** Iterates projected process-local parent dependencies belonging to one visible process. */
export function* iterateTraceGraphProjectedSameProcessDependencyRefs(
  traceGraph: Readonly<TraceGraph>,
  processRef: ProcessRef,
): IterableIterator<SameProcessDependencyRef> {
  const projection = traceGraph.traceViewSnapshot.parentDependencyProjection;
  if (!projection) {
    return;
  }
  const processIndex = getProcessRefIndex(processRef);
  let index = findFirstProjectedDependencyOrdinalForProcess(projection, processIndex);
  while (
    index < projection.sameProcessDependencyOrdinals.length &&
    projection.sameProcessDependencyProcessIndexes[index] === processIndex
  ) {
    const ordinal = projection.sameProcessDependencyOrdinals[index]!;
    const dependencyRef = getTraceGraphProjectedParentDependencyRef(traceGraph, ordinal);
    if (dependencyRef != null && isSameProcessDependencyRef(dependencyRef)) {
      yield dependencyRef;
    }
    index += 1;
  }
}

/** Returns whether one process has snapshot-owned projected same-process parent dependencies. */
export function traceGraphHasProjectedSameProcessDependencies(
  traceGraph: Readonly<TraceGraph>,
  processRef: ProcessRef,
): boolean {
  const projection = traceGraph.traceViewSnapshot.parentDependencyProjection;
  if (!projection) {
    return false;
  }
  const processIndex = getProcessRefIndex(processRef);
  const firstIndex = findFirstProjectedDependencyOrdinalForProcess(projection, processIndex);
  return projection.sameProcessDependencyProcessIndexes[firstIndex] === processIndex;
}

/** Binary-searches canonical projected source refs without retaining a source-ref lookup map. */
function findProjectedParentDependencySourceOrdinal(
  projection: Readonly<TraceViewParentDependencyProjection>,
  dependencyRef: TraceDependencyRef,
): number | null {
  let low = 0;
  let high = projection.dependencyData.length / TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    const middleSourceRef =
      projection.dependencyData[middle * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE]!;
    if (middleSourceRef < dependencyRef) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return projection.dependencyData[low * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE] ===
    dependencyRef
    ? low
    : null;
}

/** Binary-searches one sorted incoming/outgoing projected endpoint index. */
function findFirstProjectedDependencyOrdinalForSpan(
  projection: Readonly<TraceViewParentDependencyProjection>,
  dependencyOrdinals: Readonly<Uint32Array>,
  spanRef: SpanRef,
  endpointOffset: 1 | 2,
): number {
  let low = 0;
  let high = dependencyOrdinals.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    const ordinal = dependencyOrdinals[middle]!;
    const middleSpanRef =
      projection.dependencyData[
        ordinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE + endpointOffset
      ]!;
    if (middleSpanRef < spanRef) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** Binary-searches the process-sorted projected local dependency owner column. */
function findFirstProjectedDependencyOrdinalForProcess(
  projection: Readonly<TraceViewParentDependencyProjection>,
  processIndex: number,
): number {
  let low = 0;
  let high = projection.sameProcessDependencyProcessIndexes.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (projection.sameProcessDependencyProcessIndexes[middle]! < processIndex) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** Checks that a decoded virtual dependency ref exactly matches one projected runtime edge. */
function projectedDependencyRefMatchesOrdinal(
  traceGraph: Readonly<TraceGraph>,
  projection: Readonly<TraceViewParentDependencyProjection>,
  dependencyRef: TraceDependencyRef,
  ordinal: number,
): boolean {
  return (
    ordinal >= 0 &&
    (ordinal + 1) * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE <=
      projection.dependencyData.length &&
    getTraceGraphProjectedParentDependencyRef(traceGraph, ordinal) === dependencyRef
  );
}

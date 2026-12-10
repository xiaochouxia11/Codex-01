import type {
  TraceDeckBinaryBlockData,
  TraceDeckBinaryCrossProcessDependencyLineData,
  TraceDeckBinaryDependencyLineData,
} from './trace-deck-binary-data';
import type { TracePreparedGraphOwnerHoverStats } from './trace-owner-hover-stats';
import type {
  TraceCollapsedActivityAttributeData,
  TraceDeckBinaryCollapsedActivityData,
} from './trace-collapsed-activity-data';
import type {
  DerivedTraceData,
  TracePreparedGraphScene,
  TracePreparedProcessRow,
} from './trace-prepared-scene';
import type {
  TraceCrossProcessDependencyRefSource,
  TraceSameProcessDependencyRefSource,
  TraceSpanRefSource,
} from './trace-ref-source';

/** Mutable state used to de-duplicate prepared render-data heap estimates. */
export type TracePreparedRenderDataSizeContext = {
  /** Typed-array backing buffers that have already contributed their byte length. */
  seenBuffers: WeakSet<ArrayBufferLike>;
  /** Render-data objects that have already contributed their shallow object estimate. */
  seenObjects: WeakSet<object>;
};

/** Typed immutable parent-edge projection whose buffers are owned by one visibility snapshot. */
export type TraceParentDependencyProjectionSizeSource = {
  /** Four packed numeric fields per projected parent dependency. */
  readonly dependencyData: Float64Array;
  /** Projected dependency ordinals sorted by visible destination span. */
  readonly incomingDependencyOrdinals: Uint32Array;
  /** Projected dependency ordinals sorted by visible source span. */
  readonly outgoingDependencyOrdinals: Uint32Array;
  /** Projected cross-process dependency ordinals in deterministic render order. */
  readonly crossProcessDependencyOrdinals: Uint32Array;
  /** Projected same-process dependency ordinals in deterministic render order. */
  readonly sameProcessDependencyOrdinals: Uint32Array;
  /** Owning process index aligned with projected same-process dependency ordinals. */
  readonly sameProcessDependencyProcessIndexes: Uint32Array;
};

/**
 * Count one parent-projection owner's typed buffers exactly once across prepared graph scenes.
 *
 * Foreground and overview layouts normally borrow the same immutable visibility snapshot. Shared
 * buffers must therefore be charged once even when both scene families reference the projection.
 */
export function estimateTraceParentDependencyProjectionSize(
  projection: Readonly<TraceParentDependencyProjectionSizeSource> | null | undefined,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!projection || !markPreparedObjectSeen(projection, context)) {
    return 0;
  }
  return (
    countPreparedArrayBufferBytes(projection.dependencyData.buffer, context) +
    countPreparedArrayBufferBytes(projection.incomingDependencyOrdinals.buffer, context) +
    countPreparedArrayBufferBytes(projection.outgoingDependencyOrdinals.buffer, context) +
    countPreparedArrayBufferBytes(projection.crossProcessDependencyOrdinals.buffer, context) +
    countPreparedArrayBufferBytes(projection.sameProcessDependencyOrdinals.buffer, context) +
    countPreparedArrayBufferBytes(projection.sameProcessDependencyProcessIndexes.buffer, context)
  );
}

/** Estimate retained bytes for prepared foreground or overview graph scenes. */
export function estimatePreparedLayoutInputsSize(
  layoutInputs: readonly TracePreparedGraphScene[],
  context: TracePreparedRenderDataSizeContext,
): number {
  let bytes = estimateArrayOwnBytes(layoutInputs.length, 96);
  for (const layoutInput of layoutInputs) {
    if (!markPreparedObjectSeen(layoutInput, context)) {
      continue;
    }
    bytes += 96;
    bytes += estimateTraceParentDependencyProjectionSize(
      (
        layoutInput.layout as {
          readonly traceGraph?: {
            readonly traceViewSnapshot?: {
              readonly parentDependencyProjection?: TraceParentDependencyProjectionSizeSource | null;
            };
          };
        }
      ).traceGraph?.traceViewSnapshot?.parentDependencyProjection,
      context,
    );
    bytes += estimatePreparedRowsSize(layoutInput.rows, context);
    bytes += estimateReferencedArraySize(layoutInput.processRowActions, 128, context);
    bytes += estimateReferencedArraySize(layoutInput.laneFoldToolbarRows, 96, context);
    bytes += estimateReferenceMapSize(
      layoutInput.topologySpanGroupByRepresentativeSpanRef,
      context,
    );
    bytes += estimatePreparedOwnerHoverStatsSize(layoutInput.ownerHoverStats, context);
    bytes += estimatePreparedCollapsedActivitySize(layoutInput.collapsedActivityData, context);
    bytes += estimateTraceCrossProcessDependencyRefSourceSize(
      layoutInput.crossProcessDependencyRefs,
      context,
    );
    bytes += estimateBinaryAttributeDataSize(
      layoutInput.binaryCrossProcessDependencyLineData?.data,
      context,
    );
    bytes += estimateBinaryAttributeDataSize(layoutInput.comparisonOverlay?.data, context);
    if (layoutInput.comparisonOverlay) {
      bytes += estimateReferencedArraySize(layoutInput.comparisonOverlay.markers, 80, context);
    }
    if (layoutInput.verticalCrossProcessDependencyFlags) {
      bytes += countPreparedArrayBufferBytes(
        layoutInput.verticalCrossProcessDependencyFlags.buffer,
        context,
      );
    }
    for (const rowBits of layoutInput.verticalSameProcessDependencyRowBitsByProcessIndex ?? []) {
      if (rowBits) {
        bytes += countPreparedArrayBufferBytes(rowBits.buffer, context);
      }
    }
    if (layoutInput.binaryCrossProcessDependencyLineData) {
      bytes += estimateTraceCrossProcessDependencyRefSourceSize(
        layoutInput.binaryCrossProcessDependencyLineData.dependencies,
        context,
      );
      const compactedDependencyRefs =
        layoutInput.binaryCrossProcessDependencyLineData.compactedDependencyRefs;
      if (compactedDependencyRefs) {
        bytes += countPreparedArrayBufferBytes(compactedDependencyRefs.buffer, context);
      }
    }
    bytes += estimateArrayOwnBytes(layoutInput.minimapSpanIndicators.length, 80);
  }
  return bytes;
}

/**
 * Estimates the marker projections retained by one render snapshot.
 *
 * Marker sources are counted shallowly: the snapshot owns the projected arrays, maps, position
 * tuples, colors, and sparkline paths, while source payloads remain graph/dataset-owned.
 */
export function estimateDerivedTraceDataSize(
  derivedDataByGraph: readonly DerivedTraceData[],
): number {
  const context: TracePreparedRenderDataSizeContext = {
    seenBuffers: new WeakSet<ArrayBufferLike>(),
    seenObjects: new WeakSet<object>(),
  };
  let bytes = estimateArrayOwnBytes(derivedDataByGraph.length, 8);
  for (const derivedData of derivedDataByGraph) {
    if (!markPreparedObjectSeen(derivedData, context)) {
      continue;
    }
    bytes += 64;
    bytes += estimateMarkerProjectionSize(
      derivedData.globalEvents,
      derivedData.globalEvents.visibleEvents,
      derivedData.globalEvents.positionMap,
      derivedData.globalEvents.colorMap,
      context,
    );
    bytes += estimateMarkerProjectionSize(
      derivedData.instants,
      derivedData.instants.visibleInstants,
      derivedData.instants.positionMap,
      derivedData.instants.colorMap,
      context,
    );
    bytes += estimateMarkerProjectionSize(
      derivedData.counters,
      derivedData.counters.counterPoints,
      derivedData.counters.positionMap,
      derivedData.counters.colorMap,
      context,
    );
    bytes += estimateCounterSparklineDataSize(derivedData.counters.sparklineData, context);
  }
  return bytes;
}

/** Estimates one map whose keys and values reference graph-owned data. */
function estimateReferenceMapSize(
  values: ReadonlyMap<unknown, unknown> | undefined,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!values || !markPreparedObjectSeen(values, context)) {
    return 0;
  }
  return 56 + values.size * 48;
}

/** Estimates one derived array's own storage while de-duplicating shared empty arrays. */
function estimateReferencedArraySize(
  values: readonly unknown[],
  bytesPerEntry: number,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!markPreparedObjectSeen(values, context)) {
    return 0;
  }
  return estimateArrayOwnBytes(values.length, bytesPerEntry);
}

/**
 * Estimates one event/instant/counter projection's arrays and tuple-valued maps.
 */
function estimateMarkerProjectionSize(
  projection: object,
  sources: readonly unknown[],
  positionMap: ReadonlyMap<unknown, readonly number[]>,
  colorMap: ReadonlyMap<unknown, readonly number[]>,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!markPreparedObjectSeen(projection, context)) {
    return 0;
  }
  return (
    64 +
    estimateReferencedArraySize(sources, 8, context) +
    estimateTupleMapSize(positionMap, context) +
    estimateTupleMapSize(colorMap, context)
  );
}

/**
 * Estimates one ref-keyed map whose values are newly allocated numeric tuples.
 */
function estimateTupleMapSize(
  values: ReadonlyMap<unknown, readonly number[]>,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!markPreparedObjectSeen(values, context)) {
    return 0;
  }
  let bytes = 56 + values.size * 48;
  for (const tuple of values.values()) {
    bytes += estimateReferencedArraySize(tuple, 8, context);
  }
  return bytes;
}

/** Estimates bounded process and thread hover summaries while de-duplicating scene-owned objects. */
function estimatePreparedOwnerHoverStatsSize(
  ownerHoverStats: TracePreparedGraphOwnerHoverStats | undefined,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!ownerHoverStats || !markPreparedObjectSeen(ownerHoverStats, context)) {
    return 0;
  }
  let bytes = 64;
  for (const summaries of [ownerHoverStats.byProcessRef, ownerHoverStats.byThreadRef]) {
    if (!markPreparedObjectSeen(summaries, context)) {
      continue;
    }
    bytes += 56 + summaries.size * 48;
    for (const summary of summaries.values()) {
      if (!markPreparedObjectSeen(summary, context)) {
        continue;
      }
      bytes += 72 + estimateReferencedArraySize(summary.topComponents, 48, context);
      for (const component of summary.topComponents) {
        bytes += component.name.length * 2;
      }
      if (summary.longestSpan && markPreparedObjectSeen(summary.longestSpan, context)) {
        bytes += 48 + summary.longestSpan.name.length * 2;
      }
    }
  }
  return bytes;
}

/**
 * Estimates counter sparkline descriptors and their point/color tuple arrays.
 */
function estimateCounterSparklineDataSize(
  sparklines: DerivedTraceData['counters']['sparklineData'],
  context: TracePreparedRenderDataSizeContext,
): number {
  let bytes = estimateReferencedArraySize(sparklines, 8, context);
  for (const sparkline of sparklines) {
    if (!markPreparedObjectSeen(sparkline, context)) {
      continue;
    }
    bytes += 64;
    bytes += estimateReferencedArraySize(sparkline.path, 8, context);
    for (const point of sparkline.path) {
      bytes += estimateReferencedArraySize(point, 8, context);
    }
    bytes += estimateReferencedArraySize(sparkline.color, 8, context);
  }
  return bytes;
}

/** Estimate shallow array storage with a fixed per-entry heuristic. */
export function estimateArrayOwnBytes(length: number, bytesPerEntry: number): number {
  return length > 0 ? 24 + length * bytesPerEntry : 24;
}

/** Counts shared foreground activity buffers once, including both signed-height views. */
function estimatePreparedCollapsedActivitySize(
  activity: TraceDeckBinaryCollapsedActivityData | null | undefined,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!activity || !markPreparedObjectSeen(activity, context)) {
    return 0;
  }
  return (
    64 +
    estimateBinaryAttributeDataSize(activity.data, context) +
    estimateBinaryAttributeDataSize(activity.upData, context) +
    estimateReferencedArraySize(activity.processRows, 8, context) +
    countPreparedArrayBufferBytes(activity.processRowIndices.buffer, context) +
    (activity.bounds ? 80 : 0) +
    (activity.upBounds ? 80 : 0)
  );
}

/** Estimates retained bytes for prepared process rows and their binary attributes. */
function estimatePreparedRowsSize(
  rows: readonly TracePreparedProcessRow[],
  context: TracePreparedRenderDataSizeContext,
): number {
  let bytes = estimateArrayOwnBytes(rows.length, 160);
  for (const row of rows) {
    if (!markPreparedObjectSeen(row, context)) {
      continue;
    }
    bytes += 160;
    bytes += estimateBinaryAttributeDataSize(row.binaryBlockData?.data, context);
    if (row.binaryBlockData) {
      bytes += estimateTraceSpanRefSourceSize(row.binaryBlockData.spans, context);
    }
    bytes += estimateBinaryAttributeDataSize(row.binaryDependencyLineData?.data, context);
    if (row.binaryDependencyLineData) {
      bytes += estimateTraceSameProcessDependencyRefSourceSize(
        row.binaryDependencyLineData.dependencies,
        context,
      );
      const verticalRpcDependencyFlags = row.binaryDependencyLineData.verticalRpcDependencyFlags;
      if (verticalRpcDependencyFlags) {
        bytes += countPreparedArrayBufferBytes(verticalRpcDependencyFlags.buffer, context);
      }
    }
    bytes += estimateArrayOwnBytes(row.collapsedActivityIntervals.length, 56);
    bytes += estimateArrayOwnBytes(row.overflowLabels.length, 80);
  }
  return bytes;
}

/** Estimates one prepared span-ref source without charging range-backed rows per span. */
function estimateTraceSpanRefSourceSize(
  source: TraceSpanRefSource,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!markPreparedObjectSeen(source, context)) {
    return 0;
  }
  const denseRanges = source.denseRanges;
  if (!denseRanges) {
    return estimateArrayOwnBytes(source.length, 8);
  }
  return 64 + estimateReferencedArraySize(denseRanges, 32, context);
}

/** Estimates one prepared dependency-ref source without charging dense rows per dependency. */
function estimateTraceSameProcessDependencyRefSourceSize(
  source: TraceSameProcessDependencyRefSource,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!markPreparedObjectSeen(source, context)) {
    return 0;
  }
  const aggregateCountBytes = source.aggregateCounts
    ? countPreparedArrayBufferBytes(source.aggregateCounts.buffer, context)
    : 0;
  const materializedRefBytes = source.materializedRefs
    ? countPreparedArrayBufferBytes(source.materializedRefs.buffer, context)
    : 0;
  return (
    (source.materializedRefs
      ? 64
      : source.denseProcessIndex == null
        ? estimateArrayOwnBytes(source.length, 8)
        : 64) +
    aggregateCountBytes +
    materializedRefBytes
  );
}

/** Estimates one cross-process dependency ref source without charging streamed rows per edge. */
function estimateTraceCrossProcessDependencyRefSourceSize(
  source: TraceCrossProcessDependencyRefSource,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!markPreparedObjectSeen(source, context)) {
    return 0;
  }
  return (
    (Array.isArray(source) ? estimateArrayOwnBytes(source.length, 8) : 64) +
    (source.aggregateCounts
      ? countPreparedArrayBufferBytes(source.aggregateCounts.buffer, context)
      : 0) +
    (source.materializedRefs
      ? countPreparedArrayBufferBytes(source.materializedRefs.buffer, context)
      : 0)
  );
}

/** Estimates retained bytes for one deck.gl binary attribute data object. */
function estimateBinaryAttributeDataSize(
  data:
    | TraceDeckBinaryBlockData['data']
    | TraceDeckBinaryDependencyLineData['data']
    | TraceDeckBinaryCrossProcessDependencyLineData['data']
    | TraceCollapsedActivityAttributeData
    | undefined,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (!data || !markPreparedObjectSeen(data, context)) {
    return 0;
  }
  let bytes = 48;
  for (const [attributeName, attribute] of Object.entries(data.attributes)) {
    bytes += 48 + attributeName.length * 2;
    bytes += countPreparedArrayBufferBytes(attribute.value.buffer, context);
  }
  return bytes;
}

/** Counts one backing buffer once across the whole render-data estimate. */
function countPreparedArrayBufferBytes(
  buffer: ArrayBufferLike,
  context: TracePreparedRenderDataSizeContext,
): number {
  if (context.seenBuffers.has(buffer)) {
    return 0;
  }
  context.seenBuffers.add(buffer);
  return buffer.byteLength;
}

/** Marks an object as counted and returns whether this is the first visit. */
function markPreparedObjectSeen(
  value: object,
  context: TracePreparedRenderDataSizeContext,
): boolean {
  if (context.seenObjects.has(value)) {
    return false;
  }
  context.seenObjects.add(value);
  return true;
}

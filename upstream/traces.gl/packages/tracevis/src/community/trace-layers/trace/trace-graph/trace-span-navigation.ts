import {
  visitLoadedChunkExactNameSpanRefs,
  visitLoadedChunkExactThreadSpanRefs,
} from './trace-graph-span-search';

import type { TraceGraph } from './trace-graph';
import type {
  SpanRef,
  TraceCrossProcessEndpoint,
  TraceCrossProcessEndpointId,
  TraceSpanId,
} from './trace-types';

/**
 * Derived previous/next navigation state for a selected block within its stream.
 */
export type ThreadNavigation = {
  /** Exact span ref for the previous visible block in the selected stream. */
  previousSpanRef: SpanRef | null;
  /** Exact span ref for the next visible block in the selected stream. */
  nextSpanRef: SpanRef | null;
  /** Compatibility block id for the previous visible block in the selected stream. */
  previousSpanId: TraceSpanId | null;
  /** Compatibility block id for the next visible block in the selected stream. */
  nextSpanId: TraceSpanId | null;
  /** Human-readable selected stream name. */
  streamName: string | null;
  /** One-based selected position label within the visible stream spans. */
  positionLabel: string | null;
  /** Owning rank number for compatibility navigation call sites. */
  rankNum: number | null;
};

/** Derived previous/next navigation state for spans that share the selected span's exact name. */
export type SameNameNavigation = {
  /** Exact span ref for the previous exact-name match in trace search order. */
  previousSpanRef: SpanRef | null;
  /** Exact span ref for the next exact-name match in trace search order. */
  nextSpanRef: SpanRef | null;
  /** Exact selected span name used to build the match set. */
  spanName: string | null;
  /** One-based selected position label in exact-name trace search order. */
  positionLabel: string | null;
};

/**
 * Derived previous/next navigation state for loaded spans in one cross-process endpoint group.
 */
export type CrossProcessEndpointNavigation = {
  /** Exact span ref for the previous loaded endpoint-group match in rank/time order. */
  previousSpanRef: SpanRef | null;
  /** Exact span ref for the next loaded endpoint-group match in rank/time order. */
  nextSpanRef: SpanRef | null;
  /** Loaded active span refs that share the selected span's endpoint-group id. */
  matchingSpanRefs: readonly SpanRef[];
  /** Exact endpoint-group id shared by the loaded matches. */
  endpointId: TraceCrossProcessEndpointId | null;
  /** One-based selected position label within the loaded endpoint-group matches. */
  positionLabel: string | null;
};

/**
 * Compute previous/next navigation for loaded spans that share one cross-process endpoint id.
 *
 * The lookup reuses chunk-owned endpoint groups rather than scanning every graph span or retaining
 * another endpoint index. Filtered active spans remain navigable; inactive window rows are skipped.
 */
export function getCrossProcessEndpointNavigation(
  spanRef: SpanRef,
  traceGraph: Readonly<TraceGraph>,
): CrossProcessEndpointNavigation {
  const emptyNavigation: CrossProcessEndpointNavigation = {
    previousSpanRef: null,
    nextSpanRef: null,
    matchingSpanRefs: [],
    endpointId: null,
    positionLabel: null,
  };
  const span = traceGraph.getSpanDetailSource(spanRef);
  const endpointId = span?.crossProcessEndpointId ?? null;
  if (!endpointId) {
    return emptyNavigation;
  }

  const matchingSpanRefSet = new Set<SpanRef>([spanRef]);
  for (const chunk of traceGraph.traceDataset.chunks) {
    const endpoints: readonly TraceCrossProcessEndpoint[] =
      chunk.crossProcessEndpointsByEndpointId?.[endpointId] ?? [];
    for (const endpoint of endpoints) {
      const candidateSpanRef: SpanRef | null | undefined =
        endpoint.spanRef ?? traceGraph.getSpanRefById(endpoint.spanId);
      if (
        candidateSpanRef == null ||
        traceGraph.getSpanDetailSource(candidateSpanRef)?.crossProcessEndpointId !== endpointId
      ) {
        continue;
      }
      matchingSpanRefSet.add(candidateSpanRef);
    }
  }

  const matchingSpanRefs = [...matchingSpanRefSet].sort((leftSpanRef, rightSpanRef) => {
    const leftRankNum = traceGraph.getRankNumBySpanRef(leftSpanRef) ?? Number.MAX_SAFE_INTEGER;
    const rightRankNum = traceGraph.getRankNumBySpanRef(rightSpanRef) ?? Number.MAX_SAFE_INTEGER;
    return (
      leftRankNum - rightRankNum ||
      (traceGraph.getSpanStartTimeMs(leftSpanRef) ?? Number.MAX_SAFE_INTEGER) -
        (traceGraph.getSpanStartTimeMs(rightSpanRef) ?? Number.MAX_SAFE_INTEGER) ||
      (traceGraph.getSpanEndTimeMs(leftSpanRef) ?? Number.MAX_SAFE_INTEGER) -
        (traceGraph.getSpanEndTimeMs(rightSpanRef) ?? Number.MAX_SAFE_INTEGER) ||
      (traceGraph.getSpanId(leftSpanRef) ?? '').localeCompare(
        traceGraph.getSpanId(rightSpanRef) ?? '',
      )
    );
  });
  const currentIndex = matchingSpanRefs.indexOf(spanRef);
  if (currentIndex === -1) {
    return emptyNavigation;
  }

  return {
    previousSpanRef: currentIndex > 0 ? (matchingSpanRefs[currentIndex - 1] ?? null) : null,
    nextSpanRef:
      currentIndex + 1 < matchingSpanRefs.length
        ? (matchingSpanRefs[currentIndex + 1] ?? null)
        : null,
    matchingSpanRefs,
    endpointId,
    positionLabel: `${currentIndex + 1} / ${matchingSpanRefs.length}`,
  };
}

/**
 * Compute local stream navigation metadata for a block card.
 */
export function getThreadNavigation(
  spanRef: SpanRef,
  traceGraph: Readonly<TraceGraph>,
): ThreadNavigation {
  const emptyNavigation: ThreadNavigation = {
    previousSpanRef: null,
    nextSpanRef: null,
    previousSpanId: null,
    nextSpanId: null,
    streamName: null,
    positionLabel: null,
    rankNum: null,
  };

  const threadId = traceGraph.getSpanStreamId(spanRef);
  if (threadId == null) {
    return emptyNavigation;
  }

  const processRef = traceGraph.getProcessRefBySpanRef(spanRef);
  const rankNum = traceGraph.getRankNumBySpanRef(spanRef);
  if (processRef == null) {
    return emptyNavigation;
  }

  let previousSpanRef: SpanRef | null = null;
  let nextSpanRef: SpanRef | null = null;
  let streamSpanCount = 0;
  let spansBeforeSelected = 0;
  let selectedSpanFound = false;
  let selectedSpanSeen = false;
  visitLoadedChunkExactThreadSpanRefs(traceGraph, String(threadId), (candidateSpanRef) => {
    if (
      traceGraph.getProcessRefBySpanRef(candidateSpanRef) !== processRef ||
      traceGraph.spanIsFiltered(candidateSpanRef)
    ) {
      return;
    }
    streamSpanCount += 1;
    if (candidateSpanRef === spanRef) {
      selectedSpanFound = true;
      selectedSpanSeen = true;
      return;
    }

    const order = compareThreadNavigationSpanOrder(candidateSpanRef, spanRef, traceGraph);
    if (order < 0 || (order === 0 && !selectedSpanSeen)) {
      spansBeforeSelected += 1;
      if (
        previousSpanRef == null ||
        compareThreadNavigationSpanOrder(candidateSpanRef, previousSpanRef, traceGraph) >= 0
      ) {
        previousSpanRef = candidateSpanRef;
      }
      return;
    }
    if (
      nextSpanRef == null ||
      compareThreadNavigationSpanOrder(candidateSpanRef, nextSpanRef, traceGraph) < 0
    ) {
      nextSpanRef = candidateSpanRef;
    }
  });

  if (!selectedSpanFound) {
    return emptyNavigation;
  }

  const threadRef = traceGraph.getSpanOwnerRefs(spanRef)?.threadRef ?? null;
  const streamName =
    (threadRef == null ? null : traceGraph.getThreadSourceByRef(threadRef)?.name) ?? threadId;
  const previousSpanId = previousSpanRef == null ? null : traceGraph.getSpanId(previousSpanRef);
  const nextSpanId = nextSpanRef == null ? null : traceGraph.getSpanId(nextSpanRef);

  return {
    previousSpanRef,
    nextSpanRef,
    previousSpanId,
    nextSpanId,
    streamName,
    positionLabel: `${spansBeforeSelected + 1} / ${streamSpanCount}`,
    rankNum,
  };
}

/** Compares two spans by the stable timing and id order used by thread navigation. */
function compareThreadNavigationSpanOrder(
  leftSpanRef: SpanRef,
  rightSpanRef: SpanRef,
  traceGraph: Readonly<TraceGraph>,
): number {
  return (
    (traceGraph.getSpanStartTimeMs(leftSpanRef) ?? 0) -
      (traceGraph.getSpanStartTimeMs(rightSpanRef) ?? 0) ||
    (traceGraph.getSpanEndTimeMs(leftSpanRef) ?? 0) -
      (traceGraph.getSpanEndTimeMs(rightSpanRef) ?? 0) ||
    (traceGraph.getSpanId(leftSpanRef) ?? '').localeCompare(
      traceGraph.getSpanId(rightSpanRef) ?? '',
    )
  );
}

/**
 * Compute trace-wide previous/next navigation for exact span-name matches, including hidden spans.
 */
export function getSameNameNavigation(
  spanRef: SpanRef,
  traceGraph: Readonly<TraceGraph>,
): SameNameNavigation {
  const emptyNavigation: SameNameNavigation = {
    previousSpanRef: null,
    nextSpanRef: null,
    spanName: null,
    positionLabel: null,
  };

  const spanName = traceGraph.getSpanName(spanRef);
  if (spanName == null) {
    return emptyNavigation;
  }

  let previousSpanRef: SpanRef | null = null;
  let nextSpanRef: SpanRef | null = null;
  let selectedPosition = 0;
  let exactNameMatchCount = 0;
  let foundSelectedSpan = false;
  visitLoadedChunkExactNameSpanRefs(traceGraph, spanName, (candidateSpanRef) => {
    exactNameMatchCount += 1;
    if (!foundSelectedSpan) {
      if (candidateSpanRef === spanRef) {
        foundSelectedSpan = true;
        selectedPosition = exactNameMatchCount;
        return;
      }

      previousSpanRef = candidateSpanRef;
      return;
    }

    nextSpanRef = candidateSpanRef;
    return false;
  });

  if (!foundSelectedSpan) {
    return emptyNavigation;
  }

  return {
    previousSpanRef,
    nextSpanRef,
    spanName,
    positionLabel: String(selectedPosition),
  };
}

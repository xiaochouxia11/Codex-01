import {
  encodeCrossProcessDependencyRef,
  getCrossProcessDependencyRefIndex,
  getSameProcessDependencyRefProcessIndex,
  getSameProcessDependencyRefRowIndex,
  isCrossProcessDependencyRef,
  isSameProcessDependencyRef,
  isSpanRef,
} from './trace-id-encoder';

import type { TraceGraph } from './trace-graph';
import type { TraceSpanDependencySelection } from './trace-graph-types';
import type {
  CrossProcessDependencyRef,
  ProcessRef,
  SameProcessDependencyRef,
  TraceDependencyRef,
} from './trace-id-encoder';
import type { SpanRef } from './trace-types';

/** Walks every visible focused dependency without materializing graph-wide dependency sources. */
export function getFocusedTraceSpanDependencySelection(params: {
  /** Visible runtime graph whose existing sparse adjacency owns outgoing and parent edges. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Visible selected span whose full incoming and outgoing dependency chains are focused. */
  readonly spanRef: SpanRef;
  /** Walks hidden parent-chain bridges while returning only graph-visible spans and edges. */
  readonly includeHiddenParentBridges?: boolean;
}): TraceSpanDependencySelection {
  const { traceGraph, spanRef } = params;
  if (params.includeHiddenParentBridges === true) {
    return getFocusedParentSelectionThroughHiddenBridges({ traceGraph, spanRef });
  }
  const parentSpanRefs: SpanRef[] = [];
  const childSpanRefs: SpanRef[] = [];
  const spanRefs = traceGraph.isSpanVisible(spanRef) ? [spanRef] : [];
  const parentSameProcessDependencyRefs = new Set<SameProcessDependencyRef>();
  const parentCrossProcessDependencyRefs = new Set<CrossProcessDependencyRef>();
  const childSameProcessDependencyRefs = new Set<SameProcessDependencyRef>();
  const childCrossProcessDependencyRefs = new Set<CrossProcessDependencyRef>();
  if (spanRefs.length === 0) {
    return buildFocusedDependencySelection({
      spanRef,
      spanRefs,
      parentSpanRefs,
      childSpanRefs,
      parentSameProcessDependencyRefs,
      parentCrossProcessDependencyRefs,
      childSameProcessDependencyRefs,
      childCrossProcessDependencyRefs,
    });
  }

  const hasActiveSpanFilter = traceGraph.hasActiveSpanFilter();
  const incomingDependencyRefsBySpanRef = new Map<SpanRef, TraceDependencyRef[]>();
  const projectedOutgoingDependencyRefsBySpanRef = hasActiveSpanFilter
    ? new Map<SpanRef, TraceDependencyRef[]>()
    : undefined;
  const indexedProcessRefs = new Set<ProcessRef>();
  let indexedCrossProcessDependencies = false;

  const indexIncomingDependency = (dependencyRef: TraceDependencyRef): void => {
    const endSpanRef = traceGraph.getDependencyEndSpan(dependencyRef);
    if (endSpanRef == null) {
      return;
    }
    const isParentDependency = traceGraph.getDependencyIsParent(dependencyRef);
    if (
      isParentDependency &&
      (!hasActiveSpanFilter ||
        traceGraph.getSpanIncomingParentDependencyRefs(endSpanRef).includes(dependencyRef))
    ) {
      return;
    }
    appendFocusedDependencyRef(incomingDependencyRefsBySpanRef, endSpanRef, dependencyRef);
    if (isParentDependency) {
      const startSpanRef = traceGraph.getDependencyStartSpan(dependencyRef);
      if (startSpanRef != null) {
        appendFocusedDependencyRef(
          projectedOutgoingDependencyRefsBySpanRef!,
          startSpanRef,
          dependencyRef,
        );
      }
    }
  };

  const ensureIncomingDependencies = (currentSpanRef: SpanRef): void => {
    const processRef = traceGraph.getProcessRefBySpanRef(currentSpanRef);
    if (processRef != null && !indexedProcessRefs.has(processRef)) {
      indexedProcessRefs.add(processRef);
      for (const dependencyRef of traceGraph.iterateVisibleSameProcessDependencyRefsByProcess(
        processRef,
      )) {
        indexIncomingDependency(dependencyRef);
      }
    }
    if (!indexedCrossProcessDependencies) {
      indexedCrossProcessDependencies = true;
      if (hasActiveSpanFilter) {
        for (const dependencyRef of traceGraph.iterateVisibleCrossProcessDependencyRefs()) {
          indexIncomingDependency(dependencyRef);
        }
      } else {
        const dependencyTable = traceGraph.crossProcessDependencyTable;
        const endSpanRefColumn = dependencyTable.getChild('endSpanRef');
        const parentKeywordColumn = dependencyTable.getChild('hasParentKeyword');
        const topologyColumn = dependencyTable.getChild('topology');
        for (let rowIndex = 0; rowIndex < dependencyTable.numRows; rowIndex += 1) {
          if (
            parentKeywordColumn?.get(rowIndex) === true ||
            topologyColumn?.get(rowIndex) === 'parent'
          ) {
            continue;
          }
          const rawEndSpanRef = endSpanRefColumn?.get(rowIndex);
          const endSpanRef = rawEndSpanRef == null ? null : Number(rawEndSpanRef);
          if (endSpanRef != null && isSpanRef(endSpanRef)) {
            appendFocusedDependencyRef(
              incomingDependencyRefsBySpanRef,
              endSpanRef,
              encodeCrossProcessDependencyRef(rowIndex),
            );
          }
        }
      }
    }
  };

  const visitedSpanRefs = new Set<SpanRef>(spanRefs);
  const walkDirection = (direction: 'incoming' | 'outgoing'): void => {
    const queue: SpanRef[] = [spanRef];
    for (let queueIndex = 0; queueIndex < queue.length; queueIndex += 1) {
      const currentSpanRef = queue[queueIndex]!;
      if (direction === 'incoming' || hasActiveSpanFilter) {
        ensureIncomingDependencies(currentSpanRef);
      }
      const directDependencyRefs =
        direction === 'incoming'
          ? traceGraph.getSpanIncomingParentDependencyRefs(currentSpanRef)
          : traceGraph.getSpanOutgoingDependencyRefs(currentSpanRef);
      const indexedDependencyRefs =
        direction === 'incoming'
          ? incomingDependencyRefsBySpanRef.get(currentSpanRef)
          : projectedOutgoingDependencyRefsBySpanRef?.get(currentSpanRef);
      const dependencyRefs =
        !indexedDependencyRefs || indexedDependencyRefs.length === 0
          ? directDependencyRefs
          : directDependencyRefs.length === 0
            ? indexedDependencyRefs
            : orderFocusedDependencyRefs([...directDependencyRefs, ...indexedDependencyRefs]);
      for (const dependencyRef of dependencyRefs) {
        if (!traceGraph.isDependencyVisible(dependencyRef)) {
          continue;
        }
        const startSpanRef = traceGraph.getDependencyStartSpan(dependencyRef);
        const endSpanRef = traceGraph.getDependencyEndSpan(dependencyRef);
        if (startSpanRef == null || endSpanRef == null) {
          continue;
        }
        const nextSpanRef = direction === 'incoming' ? startSpanRef : endSpanRef;
        if (
          (direction === 'incoming' ? endSpanRef : startSpanRef) !== currentSpanRef ||
          !traceGraph.isSpanVisible(nextSpanRef)
        ) {
          continue;
        }
        if (isSameProcessDependencyRef(dependencyRef)) {
          (direction === 'incoming'
            ? parentSameProcessDependencyRefs
            : childSameProcessDependencyRefs
          ).add(dependencyRef);
        } else if (isCrossProcessDependencyRef(dependencyRef)) {
          (direction === 'incoming'
            ? parentCrossProcessDependencyRefs
            : childCrossProcessDependencyRefs
          ).add(dependencyRef);
        }
        if (!visitedSpanRefs.has(nextSpanRef)) {
          visitedSpanRefs.add(nextSpanRef);
          spanRefs.push(nextSpanRef);
          (direction === 'incoming' ? parentSpanRefs : childSpanRefs).push(nextSpanRef);
          queue.push(nextSpanRef);
        }
      }
    }
  };

  walkDirection('incoming');
  walkDirection('outgoing');
  return buildFocusedDependencySelection({
    spanRef,
    spanRefs,
    parentSpanRefs,
    childSpanRefs,
    parentSameProcessDependencyRefs,
    parentCrossProcessDependencyRefs,
    childSameProcessDependencyRefs,
    childCrossProcessDependencyRefs,
  });
}

/** Follows canonical parent edges through filtered spans without changing graph visibility. */
function getFocusedParentSelectionThroughHiddenBridges(params: {
  /** Filtered runtime graph whose canonical parent adjacency remains unprojected. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Visible selected span anchoring the parent-only focused neighborhood. */
  readonly spanRef: SpanRef;
}): TraceSpanDependencySelection {
  const { traceGraph, spanRef } = params;
  const spanRefs = traceGraph.isSpanVisible(spanRef) ? [spanRef] : [];
  const parentSpanRefs: SpanRef[] = [];
  const childSpanRefs: SpanRef[] = [];
  const parentSameProcessDependencyRefs = new Set<SameProcessDependencyRef>();
  const parentCrossProcessDependencyRefs = new Set<CrossProcessDependencyRef>();
  const childSameProcessDependencyRefs = new Set<SameProcessDependencyRef>();
  const childCrossProcessDependencyRefs = new Set<CrossProcessDependencyRef>();

  if (spanRefs.length > 0) {
    const publishedSpanRefs = new Set<SpanRef>(spanRefs);
    for (const direction of ['incoming', 'outgoing'] as const) {
      const traversedSpanRefs = new Set<SpanRef>([spanRef]);
      const queue: SpanRef[] = [spanRef];
      for (let queueIndex = 0; queueIndex < queue.length; queueIndex += 1) {
        const currentSpanRef = queue[queueIndex]!;
        const dependencyRefs =
          direction === 'incoming'
            ? traceGraph.getSpanIncomingParentDependencyRefs(currentSpanRef)
            : traceGraph.getSpanOutgoingDependencyRefs(currentSpanRef);
        for (const dependencyRef of dependencyRefs) {
          if (!traceGraph.getDependencyIsParent(dependencyRef)) {
            continue;
          }
          const nextSpanRef = getFocusedSourceDependencySpanRef({
            traceGraph,
            dependencyRef,
            endpoint: direction === 'incoming' ? 'start' : 'end',
          });
          if (nextSpanRef == null) {
            continue;
          }

          if (traceGraph.isDependencyVisible(dependencyRef)) {
            if (isSameProcessDependencyRef(dependencyRef)) {
              (direction === 'incoming'
                ? parentSameProcessDependencyRefs
                : childSameProcessDependencyRefs
              ).add(dependencyRef);
            } else if (isCrossProcessDependencyRef(dependencyRef)) {
              (direction === 'incoming'
                ? parentCrossProcessDependencyRefs
                : childCrossProcessDependencyRefs
              ).add(dependencyRef);
            }
          }

          if (!traversedSpanRefs.has(nextSpanRef)) {
            traversedSpanRefs.add(nextSpanRef);
            queue.push(nextSpanRef);
          }
          if (traceGraph.isSpanVisible(nextSpanRef) && !publishedSpanRefs.has(nextSpanRef)) {
            publishedSpanRefs.add(nextSpanRef);
            spanRefs.push(nextSpanRef);
            (direction === 'incoming' ? parentSpanRefs : childSpanRefs).push(nextSpanRef);
          }
        }
      }
    }

    // Outgoing slices reuse sparse adjacency; incoming slices would rescan all dependency tables.
    const publishedParentSpanRefs = new Set(parentSpanRefs);
    for (const currentSpanRef of spanRefs) {
      const direction = publishedParentSpanRefs.has(currentSpanRef) ? 'incoming' : 'outgoing';
      const visibleDependencyRefs = traceGraph.getVisibleDirectionalDependencyRefSlice(
        currentSpanRef,
        'outgoing',
        Number.POSITIVE_INFINITY,
      ).dependencyRefs;
      for (const dependencyRef of visibleDependencyRefs) {
        if (
          !traceGraph.getDependencyIsParent(dependencyRef) ||
          !traceGraph.isDependencyVisible(dependencyRef) ||
          traceGraph.getDependencyStartSpan(dependencyRef) !== currentSpanRef
        ) {
          continue;
        }
        const endSpanRef = traceGraph.getDependencyEndSpan(dependencyRef);
        if (endSpanRef == null || !publishedSpanRefs.has(endSpanRef)) {
          continue;
        }
        if (isSameProcessDependencyRef(dependencyRef)) {
          (direction === 'incoming'
            ? parentSameProcessDependencyRefs
            : childSameProcessDependencyRefs
          ).add(dependencyRef);
        } else if (isCrossProcessDependencyRef(dependencyRef)) {
          (direction === 'incoming'
            ? parentCrossProcessDependencyRefs
            : childCrossProcessDependencyRefs
          ).add(dependencyRef);
        }
      }
    }
  }

  return buildFocusedDependencySelection({
    spanRef,
    spanRefs,
    parentSpanRefs,
    childSpanRefs,
    parentSameProcessDependencyRefs,
    parentCrossProcessDependencyRefs,
    childSameProcessDependencyRefs,
    childCrossProcessDependencyRefs,
  });
}

/** Reads a genuine canonical dependency endpoint before filtered parent projections rewrite it. */
function getFocusedSourceDependencySpanRef(params: {
  /** Runtime graph retaining the immutable canonical Arrow dependency tables. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Canonical same-process or cross-process dependency ref to inspect. */
  readonly dependencyRef: TraceDependencyRef;
  /** Canonical dependency endpoint requested by the directional traversal. */
  readonly endpoint: 'start' | 'end';
}): SpanRef | null {
  const { traceGraph, dependencyRef, endpoint } = params;
  if (isCrossProcessDependencyRef(dependencyRef)) {
    const value = traceGraph.crossProcessDependencyTable
      .getChild(endpoint === 'start' ? 'startSpanRef' : 'endSpanRef')
      ?.get(getCrossProcessDependencyRefIndex(dependencyRef));
    return typeof value === 'number' && isSpanRef(value) ? value : null;
  }
  if (isSameProcessDependencyRef(dependencyRef)) {
    const processId =
      traceGraph.processIdsByIndex[getSameProcessDependencyRefProcessIndex(dependencyRef)];
    const value = processId
      ? traceGraph.sameProcessDependencyTableMap[processId]
          ?.getChild(endpoint === 'start' ? 'startSpanRef' : 'endSpanRef')
          ?.get(getSameProcessDependencyRefRowIndex(dependencyRef))
      : null;
    return typeof value === 'number' && isSpanRef(value) ? value : null;
  }
  return null;
}

/** Appends one scalar dependency ref to a focus-local endpoint bucket. */
function appendFocusedDependencyRef(
  dependencyRefsBySpanRef: Map<SpanRef, TraceDependencyRef[]>,
  spanRef: SpanRef,
  dependencyRef: TraceDependencyRef,
): void {
  const dependencyRefs = dependencyRefsBySpanRef.get(spanRef);
  if (dependencyRefs) {
    dependencyRefs.push(dependencyRef);
  } else {
    dependencyRefsBySpanRef.set(spanRef, [dependencyRef]);
  }
}

/** Restores canonical local-then-cross Arrow row order for direct and stitched dependency refs. */
function orderFocusedDependencyRefs(
  dependencyRefs: readonly TraceDependencyRef[],
): TraceDependencyRef[] {
  return [...new Set(dependencyRefs)].sort((firstRef, secondRef) => {
    const firstIsSameProcess = isSameProcessDependencyRef(firstRef);
    const secondIsSameProcess = isSameProcessDependencyRef(secondRef);
    if (firstIsSameProcess !== secondIsSameProcess) {
      return firstIsSameProcess ? -1 : 1;
    }
    return firstIsSameProcess && isSameProcessDependencyRef(secondRef)
      ? getSameProcessDependencyRefRowIndex(firstRef) -
          getSameProcessDependencyRefRowIndex(secondRef)
      : getCrossProcessDependencyRefIndex(firstRef as CrossProcessDependencyRef) -
          getCrossProcessDependencyRefIndex(secondRef as CrossProcessDependencyRef);
  });
}

/** Publishes exact incoming/outgoing ref sets without retaining focus-local lookup buckets. */
function buildFocusedDependencySelection(params: {
  /** Selected visible span that anchors this focus result. */
  readonly spanRef: SpanRef;
  /** Ordered selected, ancestor, and descendant span refs. */
  readonly spanRefs: SpanRef[];
  /** Ordered visible spans reached through incoming dependency edges. */
  readonly parentSpanRefs: SpanRef[];
  /** Ordered visible spans reached through outgoing dependency edges. */
  readonly childSpanRefs: SpanRef[];
  /** Exact visible local dependency refs reached by ancestor traversal. */
  readonly parentSameProcessDependencyRefs: ReadonlySet<SameProcessDependencyRef>;
  /** Exact visible cross-rank dependency refs reached by ancestor traversal. */
  readonly parentCrossProcessDependencyRefs: ReadonlySet<CrossProcessDependencyRef>;
  /** Exact visible local dependency refs reached by descendant traversal. */
  readonly childSameProcessDependencyRefs: ReadonlySet<SameProcessDependencyRef>;
  /** Exact visible cross-rank dependency refs reached by descendant traversal. */
  readonly childCrossProcessDependencyRefs: ReadonlySet<CrossProcessDependencyRef>;
}): TraceSpanDependencySelection {
  return {
    originSpanRef: params.spanRef,
    spanRefs: params.spanRefs,
    parentSpanRefs: params.parentSpanRefs,
    childSpanRefs: params.childSpanRefs,
    parentSameProcessDependencyRefs: [...params.parentSameProcessDependencyRefs],
    parentCrossProcessDependencyRefs: [...params.parentCrossProcessDependencyRefs],
    childSameProcessDependencyRefs: [...params.childSameProcessDependencyRefs],
    childCrossProcessDependencyRefs: [...params.childCrossProcessDependencyRefs],
    visibleSameProcessDependencyRefs: [
      ...new Set([
        ...params.parentSameProcessDependencyRefs,
        ...params.childSameProcessDependencyRefs,
      ]),
    ],
    visibleCrossProcessDependencyRefs: [
      ...new Set([
        ...params.parentCrossProcessDependencyRefs,
        ...params.childCrossProcessDependencyRefs,
      ]),
    ],
  };
}

import { getTraceGraphSpanTableRowIndex } from '../trace-graph-accessors';

import type { TraceGraph } from './trace-graph';
import type { SpanRef } from './trace-types';

/**
 * Reads direct parent span refs from stored incoming-parent adjacency.
 */
export function getDirectParentSpanRefs(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
): readonly SpanRef[] {
  const parentSpanRefs = new Set<SpanRef>();
  const dependencyRefs =
    traceGraph.outgoingDependencyAdjacency.length > 0
      ? traceGraph.getSpanIncomingParentDependencyRefs(spanRef)
      : (() => {
          const incomingDependencyRefs = traceGraph.getSpanDirectionalDependencyRefs(
            spanRef,
            'incoming',
          );
          return [
            ...incomingDependencyRefs.sameProcessDependencyRefs,
            ...incomingDependencyRefs.crossProcessDependencyRefs,
          ].filter((dependencyRef) => traceGraph.getDependencyIsParent(dependencyRef));
        })();
  for (const dependencyRef of dependencyRefs) {
    const parentSpanRef = traceGraph.getDependencySourceStartSpan(dependencyRef);
    if (parentSpanRef != null) {
      parentSpanRefs.add(parentSpanRef);
    }
  }
  return [...parentSpanRefs];
}

/**
 * Returns whether a compact span ref points at a real source span row in this graph.
 */
export function isValidSourceSpanRef(traceGraph: Readonly<TraceGraph>, spanRef: SpanRef): boolean {
  return getTraceGraphSpanTableRowIndex(traceGraph, spanRef) != null;
}

import {
  hasTraceSpanDurationFilter,
  hasTraceSpanNameFilter,
  hasTraceSpanSearchFilter,
  hasTraceSpanSourceFilter,
  hasTraceSpanStringColumnFilter,
  hasTraceSpanTopologyFilter,
} from './trace-graph-types';

import type { TraceGraph } from './trace-graph';
import type { TraceGraphSpanFilterReason, TraceSpanFilterMask } from './trace-graph-types';
import type { SpanRef } from './trace-types';

/** Formats one exact span only when a presentation surface explicitly requests its explanation. */
export function getTraceSpanFilterReasonLabelForRef(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  filterReason: Readonly<Pick<TraceGraphSpanFilterReason, 'filterMask' | 'isFiltered'>>,
  reasonLabel?: string,
): string | undefined {
  const formatter = traceGraph.traceViewSnapshot.spanFilterReasonFormatter;
  if (!formatter || !filterReason.isFiltered || filterReason.filterMask === 0) {
    return reasonLabel;
  }
  return (
    formatter({ traceGraph, spanRef, filterMask: filterReason.filterMask, reasonLabel }) ??
    reasonLabel
  );
}

/** Returns user-facing copy for one compact graph-filter mask or caller-owned explanation. */
export function getTraceSpanFilterReasonLabel(
  filterMask: TraceSpanFilterMask | null | undefined,
  reasonLabel?: string,
): string | null {
  if (reasonLabel) {
    return reasonLabel;
  }
  const reasonParts = getTraceSpanFilterReasonParts(filterMask);
  return reasonParts.length > 0 ? `Hidden by: ${reasonParts.join(', ')}` : null;
}

/** Returns ordered filter fragments while preserving an exact caller-owned explanation. */
export function getTraceSpanFilterReasonParts(
  filterMask: TraceSpanFilterMask | null | undefined,
  reasonLabel?: string,
): readonly string[] {
  if (reasonLabel) {
    return reasonLabel.startsWith('Hidden by: ')
      ? reasonLabel.slice('Hidden by: '.length).split(', ')
      : [reasonLabel];
  }
  if (filterMask == null) {
    return [];
  }

  const reasonParts: string[] = [];
  if (hasTraceSpanNameFilter(filterMask)) reasonParts.push('span-name filter');
  if (hasTraceSpanSourceFilter(filterMask)) reasonParts.push('filename filter');
  if (hasTraceSpanSearchFilter(filterMask)) reasonParts.push('span search filter');
  if (hasTraceSpanStringColumnFilter(filterMask)) reasonParts.push('span-column filter');
  if (hasTraceSpanDurationFilter(filterMask)) reasonParts.push('duration filter');
  if (hasTraceSpanTopologyFilter(filterMask)) reasonParts.push('topology filter');
  return reasonParts;
}

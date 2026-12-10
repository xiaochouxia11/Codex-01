import { getTraceSpanFilterReasonParts } from '../../../../utils/trace-span-filter-reason';

import type { TraceLayoutSpanVisibility, TraceSpanFilterMask } from '../../../../../trace';

/** Distinct loading, graph-filtering, layout-folding, and rendered span states. */
export type TraceSpanInspectorVisibility = {
  /** Machine-readable visibility state shared by inspectors and span search results. */
  readonly state: 'not-loaded' | 'filtered' | 'folded' | 'visible';
  /** Human-readable visibility label, including graph-filter reasons when available. */
  readonly label: string;
};

/** Scalar inputs used to distinguish graph-filtered spans from layout-folded spans. */
export type ResolveTraceSpanInspectorVisibilityParams = {
  /** Whether the inspected or searched span is present in the loaded trace graph. */
  readonly isLoaded: boolean;
  /** Whether active graph filters exclude the loaded span. */
  readonly isFiltered: boolean;
  /** Graph-filter provenance used to explain why the span was filtered. */
  readonly filterMask?: TraceSpanFilterMask;
  /** Optional exact caller-owned filter explanation for the inspected span. */
  readonly reasonLabel?: string;
  /** Current rendered-layout visibility, when an active layout is available. */
  readonly layoutVisibility?: TraceLayoutSpanVisibility;
};

/** Resolves span visibility with loading and graph filters taking precedence over folding. */
export function resolveTraceSpanInspectorVisibility(
  params: ResolveTraceSpanInspectorVisibilityParams,
): TraceSpanInspectorVisibility {
  if (!params.isLoaded) {
    return { state: 'not-loaded', label: 'Not Loaded' };
  }

  if (params.isFiltered) {
    const reasonParts = getTraceSpanFilterReasonParts(params.filterMask, params.reasonLabel);
    return {
      state: 'filtered',
      label: reasonParts.length > 0 ? `Filtered (${reasonParts.join(', ')})` : 'Filtered',
    };
  }

  if (params.layoutVisibility && !params.layoutVisibility.visible) {
    return { state: 'folded', label: 'Folded' };
  }

  return { state: 'visible', label: 'Visible' };
}

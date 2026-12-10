import { ChevronsUpIcon, EyeIcon, EyeOffIcon, FilterIcon } from 'lucide-react';

import {
  getTraceLayoutSpanVisibility,
  getTraceSpanFilterReasonLabelForRef,
} from '../../../../../trace';
import { WithTooltip } from '../../../with-tooltip';
import { resolveTraceSpanInspectorVisibility } from './trace-span-visibility';

import type { SpanRef, TraceGraph, TraceLayout } from '../../../../../trace';
import type { TraceSpanInspectorVisibility } from './trace-span-visibility';

export { resolveTraceSpanInspectorVisibility } from './trace-span-visibility';
export type {
  ResolveTraceSpanInspectorVisibilityParams,
  TraceSpanInspectorVisibility,
} from './trace-span-visibility';

/** Props for the compact visibility badge rendered beside an inspected span name. */
export type TraceSpanInspectorVisibilityBadgeProps = {
  /** Exact inspected span whose visibility should be explained. */
  readonly spanRef: SpanRef;
  /** Loaded, filter-aware trace graph that owns the inspected span. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Current immutable rendered layout used to detect folded lanes and rows. */
  readonly traceLayout?: Readonly<TraceLayout> | null;
};

/** Renders a labeled badge whose hover text explains the selected span's visibility. */
export function TraceSpanInspectorVisibilityBadge(props: TraceSpanInspectorVisibilityBadgeProps) {
  const isLoaded = props.traceGraph.getSpanDetailSource(props.spanRef) != null;
  const filterReason = isLoaded ? props.traceGraph.spanFilterReason(props.spanRef) : undefined;
  const reasonLabel = filterReason?.isFiltered
    ? getTraceSpanFilterReasonLabelForRef(props.traceGraph, props.spanRef, filterReason)
    : undefined;
  const layoutVisibility =
    isLoaded && !filterReason?.isFiltered && props.traceLayout
      ? getTraceLayoutSpanVisibility({
          traceLayout: props.traceLayout,
          spanRef: props.spanRef,
        })
      : undefined;
  const visibility = resolveTraceSpanInspectorVisibility({
    isLoaded,
    isFiltered: filterReason?.isFiltered ?? false,
    filterMask: filterReason?.filterMask,
    reasonLabel,
    layoutVisibility,
  });

  const VisibilityIcon = getTraceSpanInspectorVisibilityIcon(visibility.state);
  const statusLabel =
    visibility.state === 'not-loaded'
      ? 'Not loaded'
      : visibility.state === 'filtered'
        ? 'Filtered'
        : visibility.state === 'folded'
          ? 'Folded'
          : 'Visible';
  const visibilityLabel = `Span Visibility: ${visibility.label}`;

  return (
    <WithTooltip tooltip={visibilityLabel}>
      <span
        aria-label={visibilityLabel}
        className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-secondary px-1.5 py-0.5 text-xs font-normal leading-none text-secondary-foreground"
        data-state={visibility.state}
        tabIndex={0}
      >
        <VisibilityIcon aria-hidden="true" className="size-3" />
        <span>{statusLabel}</span>
      </span>
    </WithTooltip>
  );
}

/** Returns the icon whose shape communicates the resolved visibility state. */
function getTraceSpanInspectorVisibilityIcon(state: TraceSpanInspectorVisibility['state']) {
  switch (state) {
    case 'visible':
      return EyeIcon;
    case 'not-loaded':
      return EyeOffIcon;
    case 'filtered':
      return FilterIcon;
    case 'folded':
      return ChevronsUpIcon;
  }
}

import { h } from 'preact';

import { WidgetTooltip } from '../../../../panels';
import { getTraceLayoutSpanVisibility, getTraceSpanFilterReasonLabelForRef } from '../../../trace';
import { getTraceSpanFilterReasonParts } from '../../utils/trace-span-filter-reason';
import { resolveTraceSpanInspectorVisibility } from './cards/trace-span-card/trace-span-visibility';

import type {
  SpanBoundingBox,
  SpanRef,
  TraceGraph,
  TraceGraphSpanFilterReason,
  TraceLayout,
  TraceLayoutSpanVisibility,
} from '../../../trace';
import type { TraceSpanInspectorVisibility } from './cards/trace-span-card/trace-span-visibility';
import type { ComponentChild, JSX } from 'preact';

/** Theme-aware, readable secondary text used by trace Omnibox search-result descriptions. */
export const OMNIBOX_SPAN_SEARCH_RESULT_DESCRIPTION_STYLE = {
  color: 'var(--menu-text, currentColor)',
  fontSize: '11px',
  opacity: 0.85,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} satisfies JSX.CSSProperties;

/** Inputs used to determine the current visibility of one bounded span search result. */
export type OmniBoxSpanVisibilityParams = {
  /** Graph owning the loaded span search result, when a graph is available. */
  readonly traceGraph?: Readonly<TraceGraph> | null;
  /** Immutable active layout used to detect an existing folded lane or row. */
  readonly traceLayout?: Readonly<TraceLayout> | null;
  /** Exact span reference retained by a graph-backed search result. */
  readonly spanRef?: SpanRef;
  /** Filter provenance already computed by the bounded graph search. */
  readonly filterReason?: TraceGraphSpanFilterReason;
  /** Optional precomputed layout visibility for one search result. */
  readonly layoutVisibility?: TraceLayoutSpanVisibility;
  /** Caller-owned reason describing an externally found span not loaded in the graph. */
  readonly reasonLabel?: string;
};

/** Props for a compact Preact span-visibility badge inside an OmniBox result. */
export type OmniBoxSpanVisibilityIndicatorProps = {
  /** Already resolved visibility state and exact human-readable span visibility label. */
  readonly visibility: TraceSpanInspectorVisibility;
};

/** Resolves one search result without materializing spans or changing active filters. */
export function getOmniBoxSpanVisibility(
  params: OmniBoxSpanVisibilityParams,
): TraceSpanInspectorVisibility {
  if (!params.traceGraph || params.spanRef == null) {
    return {
      state: 'not-loaded',
      label: params.reasonLabel ? `Not Loaded (${params.reasonLabel})` : 'Not Loaded',
    };
  }

  const isLoaded = params.traceGraph.getSpanDetailSource(params.spanRef) != null;
  const filterReason =
    params.filterReason ??
    (isLoaded ? params.traceGraph.spanFilterReason(params.spanRef) : undefined);
  const reasonLabel =
    filterReason?.isFiltered && isLoaded
      ? getTraceSpanFilterReasonLabelForRef(
          params.traceGraph,
          params.spanRef,
          filterReason,
          params.reasonLabel,
        )
      : params.reasonLabel;
  if (filterReason?.state === 'outside-window') {
    const reasonParts = [
      'time window',
      ...getTraceSpanFilterReasonParts(filterReason.filterMask, reasonLabel),
    ];
    return {
      state: isLoaded ? 'filtered' : 'not-loaded',
      label: isLoaded
        ? `Filtered (${reasonParts.join(', ')})`
        : `Not Loaded (Hidden by: ${reasonParts.join(', ')})`,
    };
  }
  const layoutVisibility =
    params.layoutVisibility ??
    (isLoaded && !filterReason?.isFiltered && params.traceLayout
      ? getTraceLayoutSpanVisibility({
          traceLayout: params.traceLayout,
          spanRef: params.spanRef,
        })
      : undefined);

  return resolveTraceSpanInspectorVisibility({
    isLoaded,
    isFiltered: filterReason?.isFiltered ?? false,
    filterMask: filterReason?.filterMask,
    reasonLabel,
    layoutVisibility,
  });
}

/** Returns a finite span midpoint for viewport previews that must preserve both zoom axes. */
export function getOmniBoxSpanPreviewTarget(geometry: SpanBoundingBox): [number, number] | null {
  const [minX, minY, maxX, maxY] = geometry;
  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY)
  ) {
    return null;
  }

  return [(minX + maxX) / 2, (minY + maxY) / 2];
}

/** Renders a labeled, hover- and focus-enabled visibility badge for one search result. */
export function renderOmniBoxSpanVisibilityIndicator(
  props: OmniBoxSpanVisibilityIndicatorProps,
): ComponentChild {
  const statusLabel = getOmniBoxSpanVisibilityStatusLabel(props.visibility.state);
  const visibilityLabel = `Span Visibility: ${props.visibility.label}`;

  return h(WidgetTooltip, {
    label: visibilityLabel,
    placement: 'left',
    children: h(
      'span',
      {
        'aria-label': visibilityLabel,
        tabIndex: 0,
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '3px',
          boxSizing: 'border-box',
          minHeight: '16px',
          padding: '1px 5px',
          border: '1px solid color-mix(in srgb, var(--menu-text, currentColor) 28%, transparent)',
          borderRadius: '999px',
          background: 'color-mix(in srgb, var(--menu-text, currentColor) 10%, transparent)',
          color: 'var(--menu-text, currentColor)',
          fontSize: '10px',
          fontWeight: 500,
          lineHeight: 1,
        },
        'data-state': props.visibility.state,
      },
      renderOmniBoxSpanVisibilityIcon(props.visibility.state),
      statusLabel,
    ),
  });
}

/**
 * Inserts one span record into a bounded duration-descending result list.
 *
 * Equal durations preserve source search order, and non-finite durations sort last.
 */
export function insertOmniBoxSpanSearchRecordByDuration<
  TRecord extends { readonly primaryTiming: { readonly durationMs: number } },
>(records: TRecord[], record: TRecord, limit: number): void {
  const durationMs = normalizeSearchDurationMs(record.primaryTiming.durationMs);
  let low = 0;
  let high = records.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const middleDurationMs = normalizeSearchDurationMs(
      records[middle]?.primaryTiming.durationMs ?? Number.NaN,
    );
    if (middleDurationMs >= durationMs) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  if (low >= limit) {
    return;
  }
  records.splice(low, 0, record);
  if (records.length > limit) {
    records.pop();
  }
}

/** Draws the state-specific visibility icon used by the span inspector. */
function renderOmniBoxSpanVisibilityIcon(
  state: TraceSpanInspectorVisibility['state'],
): ComponentChild {
  const paths = (() => {
    switch (state) {
      case 'visible':
        return [
          h('path', { d: 'm2 12 1-2c2-4 5-6 9-6s7 2 9 6l1 2-1 2c-2 4-5 6-9 6s-7-2-9-6z' }),
          h('circle', { cx: 12, cy: 12, r: 3 }),
        ];
      case 'not-loaded':
        return [
          h('path', { d: 'm2 2 20 20' }),
          h('path', { d: 'M10.6 10.6a2 2 0 0 0 2.8 2.8' }),
          h('path', { d: 'M9.9 5a11 11 0 0 1 2.1-.2c4 0 7 2 9 6l1 1-1 2a14 14 0 0 1-2.2 3' }),
          h('path', { d: 'M6.6 6.6A14 14 0 0 0 3 10l-1 2 1 2c2 4 5 6 9 6a11 11 0 0 0 4.4-.9' }),
        ];
      case 'filtered':
        return [
          h('path', {
            d: 'M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z',
          }),
        ];
      case 'folded':
        return [h('path', { d: 'm17 11-5-5-5 5' }), h('path', { d: 'm17 18-5-5-5 5' })];
    }
  })();

  return h(
    'svg',
    {
      'aria-hidden': true,
      'data-visibility-icon': state,
      width: 12,
      height: 12,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    },
    paths,
  );
}

/** Returns the compact badge label while the tooltip retains the complete visibility reason. */
function getOmniBoxSpanVisibilityStatusLabel(state: TraceSpanInspectorVisibility['state']): string {
  switch (state) {
    case 'not-loaded':
      return 'Not loaded';
    case 'filtered':
      return 'Filtered';
    case 'folded':
      return 'Folded';
    case 'visible':
      return 'Visible';
  }
}

/** Normalizes invalid durations to the end of descending search results. */
function normalizeSearchDurationMs(durationMs: number): number {
  return Number.isFinite(durationMs) ? durationMs : Number.NEGATIVE_INFINITY;
}

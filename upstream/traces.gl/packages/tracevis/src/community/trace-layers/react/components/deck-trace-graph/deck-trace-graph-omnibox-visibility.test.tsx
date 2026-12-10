import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getTraceLayoutSpanVisibilityMask,
  TRACE_SPAN_FILTER_MASK_NONE,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
  traceLayoutSpanVisibilityFlags,
} from '../../../trace';
import {
  getOmniBoxSpanVisibility,
  renderOmniBoxSpanVisibilityIndicator,
} from './deck-trace-graph-omnibox';

import type { SpanRef, TraceGraph, TraceGraphSpanFilterReason } from '../../../trace';

const TEST_SPAN_REF = 7 as SpanRef;

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('DeckTraceGraph OmniBox span visibility', () => {
  it('identifies a loaded, rendered span as visible', () => {
    const traceGraph = createVisibilityTraceGraph();

    expect(getOmniBoxSpanVisibility({ traceGraph, spanRef: TEST_SPAN_REF })).toEqual({
      state: 'visible',
      label: 'Visible',
    });
  });

  it('identifies a loaded search result hidden by its overflow lane as folded', () => {
    const traceGraph = createVisibilityTraceGraph();

    expect(
      getOmniBoxSpanVisibility({
        traceGraph,
        spanRef: TEST_SPAN_REF,
        layoutVisibility: {
          visible: false,
          visibilityFlags: getTraceLayoutSpanVisibilityMask([
            traceLayoutSpanVisibilityFlags.laneOverflow,
          ]),
        },
      }),
    ).toEqual({ state: 'folded', label: 'Folded' });
  });

  it('preserves the exact active graph-filter reason', () => {
    const filterReason: TraceGraphSpanFilterReason = {
      isFiltered: true,
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      state: 'filtered',
    };
    const traceGraph = createVisibilityTraceGraph({ filterReason });

    expect(getOmniBoxSpanVisibility({ traceGraph, spanRef: TEST_SPAN_REF })).toEqual({
      state: 'filtered',
      label: 'Filtered (span-name filter)',
    });
  });

  it('keeps active graph filters ahead of folded lane state', () => {
    const filterReason: TraceGraphSpanFilterReason = {
      isFiltered: true,
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      state: 'filtered',
    };
    const traceGraph = createVisibilityTraceGraph({ filterReason });

    expect(
      getOmniBoxSpanVisibility({
        traceGraph,
        spanRef: TEST_SPAN_REF,
        filterReason,
        layoutVisibility: {
          visible: false,
          visibilityFlags: getTraceLayoutSpanVisibilityMask([
            traceLayoutSpanVisibilityFlags.laneOverflow,
          ]),
        },
      }),
    ).toEqual({ state: 'filtered', label: 'Filtered (span-name filter)' });
  });

  it('uses the graph-owned exact column-filter explanation in search-result visibility', () => {
    const filterReason: TraceGraphSpanFilterReason = {
      isFiltered: true,
      filterMask: TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      state: 'filtered',
    };
    const traceGraph = createVisibilityTraceGraph({
      filterReason,
      reasonLabel: 'Hidden by: Overview runtime filter — source matches "projects/runtime"',
    });

    expect(getOmniBoxSpanVisibility({ traceGraph, spanRef: TEST_SPAN_REF, filterReason })).toEqual({
      state: 'filtered',
      label: 'Filtered (Overview runtime filter — source matches "projects/runtime")',
    });
  });

  it('identifies a missing graph-backed search result as not loaded', () => {
    const traceGraph = createVisibilityTraceGraph({ isLoaded: false });

    expect(getOmniBoxSpanVisibility({ traceGraph, spanRef: TEST_SPAN_REF })).toEqual({
      state: 'not-loaded',
      label: 'Not Loaded',
    });
  });

  it('explains why an externally found span has not been loaded', () => {
    expect(getOmniBoxSpanVisibility({ reasonLabel: 'Hidden by: time window' })).toEqual({
      state: 'not-loaded',
      label: 'Not Loaded (Hidden by: time window)',
    });
  });

  it('moves time-window and active-filter explanations into span visibility', () => {
    const filterReason: TraceGraphSpanFilterReason = {
      isFiltered: true,
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      state: 'outside-window',
    };
    const traceGraph = createVisibilityTraceGraph({ isLoaded: false, filterReason });

    expect(getOmniBoxSpanVisibility({ traceGraph, spanRef: TEST_SPAN_REF, filterReason })).toEqual({
      state: 'not-loaded',
      label: 'Not Loaded (Hidden by: time window, span-name filter)',
    });
  });

  it('preserves the time-window reason when a span detail is already loaded', () => {
    const filterReason: TraceGraphSpanFilterReason = {
      isFiltered: true,
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      state: 'outside-window',
    };
    const traceGraph = createVisibilityTraceGraph({ isLoaded: true, filterReason });

    expect(getOmniBoxSpanVisibility({ traceGraph, spanRef: TEST_SPAN_REF, filterReason })).toEqual({
      state: 'filtered',
      label: 'Filtered (time window, span-name filter)',
    });
  });

  it('retains a loaded span time-window reason without any additional active filter', () => {
    const filterReason: TraceGraphSpanFilterReason = {
      isFiltered: true,
      filterMask: TRACE_SPAN_FILTER_MASK_NONE,
      state: 'outside-window',
    };
    const traceGraph = createVisibilityTraceGraph({ isLoaded: true, filterReason });

    expect(getOmniBoxSpanVisibility({ traceGraph, spanRef: TEST_SPAN_REF, filterReason })).toEqual({
      state: 'filtered',
      label: 'Filtered (time window)',
    });
  });

  it('renders the hidden time-window reason inside the visibility icon tooltip', () => {
    const container = renderSpanVisibilityIndicator({
      state: 'not-loaded',
      label: 'Not Loaded (Hidden by: time window, span-name filter)',
    });

    expect(container.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Span Visibility: Not Loaded (Hidden by: time window, span-name filter)',
    );
  });

  it('renders a labeled visible search-result badge with a real widget tooltip', () => {
    const container = renderSpanVisibilityIndicator({ state: 'visible', label: 'Visible' });
    const indicator = container.querySelector('[aria-label="Span Visibility: Visible"]');

    expect(indicator?.querySelectorAll('svg')).toHaveLength(1);
    expect(indicator?.querySelector('[data-visibility-icon="visible"]')).not.toBeNull();
    expect(indicator?.textContent).toBe('Visible');
    expect(indicator?.getAttribute('data-state')).toBe('visible');
    expect(indicator?.getAttribute('style')).toContain('border-radius: 999px');
    expect(indicator?.getAttribute('tabindex')).toBe('0');
    expect(container.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Span Visibility: Visible',
    );
  });

  it('renders a folded search-result badge with a collapse icon', () => {
    const container = renderSpanVisibilityIndicator({ state: 'folded', label: 'Folded' });
    const indicator = container.querySelector('[aria-label="Span Visibility: Folded"]');

    expect(indicator?.textContent).toBe('Folded');
    expect(indicator?.getAttribute('data-state')).toBe('folded');
    expect(indicator?.querySelector('[data-visibility-icon="folded"]')).not.toBeNull();
    expect(container.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Span Visibility: Folded',
    );
  });

  it('renders active graph-filter reasons in the search-result tooltip', () => {
    const container = renderSpanVisibilityIndicator({
      state: 'filtered',
      label: 'Filtered (span-name filter)',
    });

    expect(
      container.querySelector('[aria-label="Span Visibility: Filtered (span-name filter)"]')
        ?.textContent,
    ).toBe('Filtered');
    expect(container.querySelector('[data-visibility-icon="filtered"]')).not.toBeNull();
    expect(container.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Span Visibility: Filtered (span-name filter)',
    );
  });
});

/** Builds a small graph facade without materializing any search-result span rows. */
function createVisibilityTraceGraph(
  params: {
    /** Whether the selected exact span reference has a loaded detail source. */
    readonly isLoaded?: boolean;
    /** Optional graph-filter provenance associated with the exact span reference. */
    readonly filterReason?: TraceGraphSpanFilterReason;
    /** Optional snapshot-owned explanation returned only when visibility is displayed. */
    readonly reasonLabel?: string;
  } = {},
): Readonly<TraceGraph> {
  const filterReason = params.filterReason ?? {
    isFiltered: false,
    filterMask: TRACE_SPAN_FILTER_MASK_NONE,
    state: 'visible',
  };

  return {
    getSpanDetailSource: vi.fn(() => (params.isLoaded === false ? undefined : {})),
    spanFilterReason: vi.fn(() => filterReason),
    traceViewSnapshot: {
      spanFilterReasonFormatter: params.reasonLabel ? vi.fn(() => params.reasonLabel) : undefined,
    },
  } as unknown as Readonly<TraceGraph>;
}

/** Renders a real Preact search-result indicator and its styled hover/focus tooltip. */
function renderSpanVisibilityIndicator(
  visibility: Parameters<typeof renderOmniBoxSpanVisibilityIndicator>[0]['visibility'],
): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  render(renderOmniBoxSpanVisibilityIndicator({ visibility }), container);
  return container;
}

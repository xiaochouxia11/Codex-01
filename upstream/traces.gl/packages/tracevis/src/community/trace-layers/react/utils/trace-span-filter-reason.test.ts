import { describe, expect, it, vi } from 'vitest';

import {
  getTraceSpanFilterReasonLabelForRef,
  TRACE_SPAN_FILTER_MASK_DURATION,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_SEARCH,
  TRACE_SPAN_FILTER_MASK_SOURCE,
  TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
  TRACE_SPAN_FILTER_MASK_TOPOLOGY,
} from '../../trace';
import {
  getTraceSpanFilterReasonLabel,
  getTraceSpanFilterReasonParts,
} from './trace-span-filter-reason';

import type { SpanRef, TraceGraph } from '../../trace';

describe('trace span filter reasons', () => {
  it('returns precise ordered reason parts for combined filters', () => {
    const filterMask = TRACE_SPAN_FILTER_MASK_REGEXP | TRACE_SPAN_FILTER_MASK_SOURCE;

    expect(getTraceSpanFilterReasonParts(filterMask)).toEqual([
      'span-name filter',
      'filename filter',
    ]);
    expect(getTraceSpanFilterReasonLabel(filterMask)).toBe(
      'Hidden by: span-name filter, filename filter',
    );
  });

  it('labels span-name filters independently from filename filters', () => {
    expect(getTraceSpanFilterReasonLabel(TRACE_SPAN_FILTER_MASK_REGEXP)).toBe(
      'Hidden by: span-name filter',
    );
    expect(getTraceSpanFilterReasonLabel(TRACE_SPAN_FILTER_MASK_SOURCE)).toBe(
      'Hidden by: filename filter',
    );
  });

  it('labels span search filters and preserves caller-owned reasons', () => {
    expect(getTraceSpanFilterReasonParts(TRACE_SPAN_FILTER_MASK_SEARCH)).toEqual([
      'span search filter',
    ]);
    const reasonLabel = 'Hidden by: component filter — component "runtime" is excluded';
    expect(getTraceSpanFilterReasonLabel(TRACE_SPAN_FILTER_MASK_SEARCH, reasonLabel)).toBe(
      reasonLabel,
    );
    expect(getTraceSpanFilterReasonParts(TRACE_SPAN_FILTER_MASK_SEARCH, reasonLabel)).toEqual([
      'component filter — component "runtime" is excluded',
    ]);
  });

  it('calls snapshot-owned formatting only for one explicitly presented filtered span', () => {
    const formatter = vi.fn(() => 'Hidden by: caller-owned component filter');
    const traceGraph = {
      traceViewSnapshot: { spanFilterReasonFormatter: formatter },
    } as unknown as TraceGraph;
    const spanRef = 7 as SpanRef;

    expect(
      getTraceSpanFilterReasonLabelForRef(traceGraph, spanRef, {
        filterMask: TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
        isFiltered: false,
      }),
    ).toBeUndefined();
    expect(formatter).not.toHaveBeenCalled();
    expect(
      getTraceSpanFilterReasonLabelForRef(traceGraph, spanRef, {
        filterMask: TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
        isFiltered: true,
      }),
    ).toBe('Hidden by: caller-owned component filter');
    expect(formatter).toHaveBeenCalledExactlyOnceWith({
      traceGraph,
      spanRef,
      filterMask: TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
      reasonLabel: undefined,
    });
  });

  it('labels topology filters independently from text filters', () => {
    expect(getTraceSpanFilterReasonLabel(TRACE_SPAN_FILTER_MASK_TOPOLOGY)).toBe(
      'Hidden by: topology filter',
    );
  });

  it('labels exact span-column filters', () => {
    expect(getTraceSpanFilterReasonLabel(TRACE_SPAN_FILTER_MASK_STRING_COLUMN)).toBe(
      'Hidden by: span-column filter',
    );
  });

  it('labels selected-timing minimum-duration filters', () => {
    expect(getTraceSpanFilterReasonLabel(TRACE_SPAN_FILTER_MASK_DURATION)).toBe(
      'Hidden by: duration filter',
    );
  });
});

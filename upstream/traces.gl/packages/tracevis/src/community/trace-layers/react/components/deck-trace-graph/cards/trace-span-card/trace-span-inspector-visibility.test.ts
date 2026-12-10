import { describe, expect, it } from 'vitest';

import {
  getTraceLayoutSpanVisibilityMask,
  TRACE_SPAN_FILTER_MASK_DURATION,
  TRACE_SPAN_FILTER_MASK_NONE,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_SOURCE,
  TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
  traceLayoutSpanVisibilityFlags,
} from '../../../../../trace';
import { resolveTraceSpanInspectorVisibility } from './trace-span-inspector-visibility';

import type { TraceLayoutSpanVisibility } from '../../../../../trace';

describe('resolveTraceSpanInspectorVisibility', () => {
  it('identifies an unresolved span as not loaded', () => {
    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: false,
        isFiltered: true,
        filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      }),
    ).toEqual({ state: 'not-loaded', label: 'Not Loaded' });
  });

  it('identifies a loaded and rendered span as visible', () => {
    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: true,
        isFiltered: false,
        filterMask: TRACE_SPAN_FILTER_MASK_NONE,
        layoutVisibility: {
          visible: true,
          visibilityFlags: getTraceLayoutSpanVisibilityMask([]),
        },
      }),
    ).toEqual({ state: 'visible', label: 'Visible' });
  });

  it('keeps loaded spans visible while the layout has not been resolved', () => {
    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: true,
        isFiltered: false,
      }),
    ).toEqual({ state: 'visible', label: 'Visible' });
  });

  it.each([
    ['focused lane', traceLayoutSpanVisibilityFlags.laneHidden],
    ['overflow lane', traceLayoutSpanVisibilityFlags.laneOverflow],
    ['collapsed thread', traceLayoutSpanVisibilityFlags.threadCollapsed],
    ['hidden thread', traceLayoutSpanVisibilityFlags.threadHidden],
    ['collapsed process', traceLayoutSpanVisibilityFlags.processCollapsed],
  ])('identifies a span hidden by a %s as folded', (_reason, visibilityFlag) => {
    const layoutVisibility: TraceLayoutSpanVisibility = {
      visible: false,
      visibilityFlags: getTraceLayoutSpanVisibilityMask([visibilityFlag]),
    };

    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: true,
        isFiltered: false,
        filterMask: TRACE_SPAN_FILTER_MASK_NONE,
        layoutVisibility,
      }),
    ).toEqual({ state: 'folded', label: 'Folded' });
  });

  it('explains a graph-filtered span with its actual filter reason', () => {
    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: true,
        isFiltered: true,
        filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      }),
    ).toEqual({ state: 'filtered', label: 'Filtered (span-name filter)' });
  });

  it('preserves all active graph-filter explanations', () => {
    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: true,
        isFiltered: true,
        filterMask:
          TRACE_SPAN_FILTER_MASK_REGEXP |
          TRACE_SPAN_FILTER_MASK_SOURCE |
          TRACE_SPAN_FILTER_MASK_DURATION,
      }),
    ).toEqual({
      state: 'filtered',
      label: 'Filtered (span-name filter, filename filter, duration filter)',
    });
  });

  it('uses the exact caller-owned explanation for a filtered span', () => {
    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: true,
        isFiltered: true,
        filterMask: TRACE_SPAN_FILTER_MASK_STRING_COLUMN,
        reasonLabel: 'Hidden by: component filter — component "runtime" is excluded',
      }),
    ).toEqual({
      state: 'filtered',
      label: 'Filtered (component filter — component "runtime" is excluded)',
    });
  });

  it('identifies a filtered span when no detailed filter reason is available', () => {
    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: true,
        isFiltered: true,
      }),
    ).toEqual({ state: 'filtered', label: 'Filtered' });
  });

  it('gives actual graph filters precedence over folded lane geometry', () => {
    expect(
      resolveTraceSpanInspectorVisibility({
        isLoaded: true,
        isFiltered: true,
        filterMask: TRACE_SPAN_FILTER_MASK_SOURCE,
        layoutVisibility: {
          visible: false,
          visibilityFlags: getTraceLayoutSpanVisibilityMask([
            traceLayoutSpanVisibilityFlags.laneOverflow,
          ]),
        },
      }),
    ).toEqual({ state: 'filtered', label: 'Filtered (filename filter)' });
  });
});

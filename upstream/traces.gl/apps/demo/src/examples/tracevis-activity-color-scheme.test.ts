import { getTraceSpanAttributeValue } from 'traces.gl/trace-layers/trace';
import { describe, expect, it } from 'vitest';

import {
  ACTIVITY_TRACE_COLORS,
  ACTIVITY_TRACE_COLOR_SCHEME,
} from './tracevis-activity-color-scheme';

import type {
  SpanRef,
  TraceSpanColorAccessorSource,
  TraceSpanColorRefParams,
  TraceVisSettings,
} from 'traces.gl/trace-layers/trace';

describe('ACTIVITY_TRACE_COLOR_SCHEME', () => {
  it('colors CPU, compute, memory, and NCCL communication by individual activity', () => {
    const getActivityColor = (name: string, attributes: Record<string, unknown>) =>
      ACTIVITY_TRACE_COLOR_SCHEME.getSpanStyleForRef?.(makeRefParams(name, attributes))
        ?.spanFillColor;

    expect(getActivityColor('aten::linear', { category: 'cpu_op' })).toEqual(
      ACTIVITY_TRACE_COLORS.cpu_op,
    );
    expect(getActivityColor('matrix_multiply', { category: 'kernel' })).toEqual(
      ACTIVITY_TRACE_COLORS.kernel,
    );
    expect(getActivityColor('ncclDevKernel_AllReduce_Sum_f32', { category: 'kernel' })).toEqual(
      ACTIVITY_TRACE_COLORS.communication,
    );
    expect(
      getActivityColor('device_collective_kernel', {
        category: 'kernel',
        'Collective name': 'allreduce',
      }),
    ).toEqual(ACTIVITY_TRACE_COLORS.communication);
    expect(getActivityColor('Memcpy DtoH', { category: 'gpu_memcpy' })).toEqual(
      ACTIVITY_TRACE_COLORS.gpu_memcpy,
    );
    expect(getActivityColor('unknown activity', { category: 'unknown' })).toBeUndefined();
    expect(ACTIVITY_TRACE_COLOR_SCHEME.requiredSpanAttributePaths).toEqual([
      ['category'],
      ['Collective name'],
    ]);
  });
});

/** Builds ref-native color accessors for one synthetic demo span. */
function makeRefParams(name: string, attributes: Record<string, unknown>): TraceSpanColorRefParams {
  const traceGraph: TraceSpanColorAccessorSource = {
    getSpanRankName: () => null,
    getSpanStreamId: () => null,
    getSpanName: () => name,
    getSpanKeywords: () => [],
    getSpanAttribute: (_spanRef, path) => getTraceSpanAttributeValue(attributes, path),
    getSpanPrimaryTimingKey: () => null,
    getSpanStatus: () => null,
    getSpanStartTimeMs: () => null,
    getSpanEndTimeMs: () => null,
  };

  return {
    spanRef: 0 as SpanRef,
    traceGraph,
    settings: {} as TraceVisSettings,
  };
}

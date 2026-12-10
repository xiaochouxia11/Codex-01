import { getReadableSpanBorderColor } from 'traces.gl/trace-layers/trace';

import type {
  SpanRef,
  TraceColor,
  TraceColorScheme,
  TraceSpanColorAccessorSource,
} from 'traces.gl/trace-layers/trace';

/** Activity colors shared by the PyTorch-profiler demo traces and their legend. */
export const ACTIVITY_TRACE_COLORS = {
  cpu_op: [96, 165, 250, 255],
  cuda_runtime: [34, 211, 238, 255],
  cuda_driver: [45, 212, 191, 255],
  kernel: [74, 222, 128, 255],
  communication: [251, 146, 60, 255],
  gpu_memcpy: [192, 132, 252, 255],
  gpu_memset: [244, 114, 182, 255],
  user_annotation: [250, 204, 21, 255],
  gpu_user_annotation: [251, 191, 36, 255],
} as const satisfies Readonly<Record<string, TraceColor>>;

/** Human-readable activity labels used by the demo legend and span-card badge. */
export const ACTIVITY_TRACE_LABELS = {
  cpu_op: 'CPU op',
  cuda_runtime: 'CUDA runtime',
  cuda_driver: 'CUDA driver',
  kernel: 'GPU kernel',
  communication: 'Communication',
  gpu_memcpy: 'GPU memcpy',
  gpu_memset: 'GPU memset',
  user_annotation: 'CPU annotation',
  gpu_user_annotation: 'GPU annotation',
} as const satisfies Readonly<Record<keyof typeof ACTIVITY_TRACE_COLORS, string>>;

/** Resolves the demo activity bucket for one span without materializing span payloads. */
export function getActivityTraceTypeForRef(
  traceGraph: TraceSpanColorAccessorSource,
  spanRef: SpanRef,
): keyof typeof ACTIVITY_TRACE_COLORS | undefined {
  const category = traceGraph.getSpanAttribute(spanRef, ['category']);
  if (typeof category !== 'string') {
    return undefined;
  }

  // NCCL collective kernels share PyTorch's generic kernel category with ordinary GPU compute.
  const spanName = traceGraph.getSpanName(spanRef) ?? '';
  const activity =
    category === 'kernel' &&
    (/nccl/i.test(spanName) || traceGraph.getSpanAttribute(spanRef, ['Collective name']))
      ? 'communication'
      : category;
  return activity in ACTIVITY_TRACE_COLORS
    ? (activity as keyof typeof ACTIVITY_TRACE_COLORS)
    : undefined;
}

/** Demo-specific color scheme for PyTorch CPU, CUDA, NCCL, and annotation activities. */
export const ACTIVITY_TRACE_COLOR_SCHEME: TraceColorScheme = {
  id: 'activity',
  name: 'Activity type',
  description: 'Color spans by CPU, GPU, communication, memory, and annotation activity.',
  requiredSpanAttributePaths: [['category'], ['Collective name']],
  getSpanStyleForRef: ({ traceGraph, spanRef }) => {
    const activity = getActivityTraceTypeForRef(traceGraph, spanRef);
    const spanFillColor = activity ? ACTIVITY_TRACE_COLORS[activity] : undefined;
    if (!spanFillColor) {
      return undefined;
    }

    return {
      spanFillColor,
      spanBorderColor: getReadableSpanBorderColor(spanFillColor),
    };
  },
};

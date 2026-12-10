import {
  COLORS_LIST,
  PERFETTO_TRACE_COLOR_SCHEME,
  PROCESS_TRACE_COLOR_SCHEME,
} from 'traces.gl/trace-layers/trace';

import {
  ACTIVITY_TRACE_COLORS,
  ACTIVITY_TRACE_COLOR_SCHEME,
} from '../examples/tracevis-activity-color-scheme';

import type { TraceColorScheme } from 'traces.gl/trace-layers/trace';
import type { ColorLegendCategoricalEntry, ColorLegendPayload } from 'traces.gl/widgets';

/** Stable deck.gl identifier used to reconcile the standalone traces.gl color legend. */
export const TRACEVIS_COLOR_LEGEND_WIDGET_ID = 'tracevis-main-color-legend';

/** Prepared process metadata accepted by the standalone traces.gl color legend. */
export type TracevisColorLegendProcess = {
  /** Stable process identifier used when a display name is unavailable. */
  readonly processId: string;
  /** Canonical process display name used by the built-in process color scheme. */
  readonly name: string;
};

/** Prepared inputs used to build one standalone traces.gl color legend payload. */
export type TracevisColorLegendProps = {
  /** Active built-in trace color scheme. */
  readonly colorScheme: Pick<TraceColorScheme, 'id'> & Partial<Pick<TraceColorScheme, 'name'>>;
  /** Graph-owned process metadata in canonical display order. */
  readonly processes: readonly TracevisColorLegendProcess[] | undefined;
};

/** Builds one bounded JSON legend payload for a supported standalone traces.gl color scheme. */
export function createTracevisColorLegendPayload({
  colorScheme,
  processes,
}: TracevisColorLegendProps): ColorLegendPayload | null {
  if (colorScheme.id === ACTIVITY_TRACE_COLOR_SCHEME.id) {
    return {
      id: colorScheme.id,
      title: colorScheme.name ?? ACTIVITY_TRACE_COLOR_SCHEME.name,
      sections: [
        {
          id: 'activity-types',
          type: 'categorical',
          entries: ACTIVITY_LEGEND_ENTRIES,
        },
      ],
    };
  }

  if (colorScheme.id === PERFETTO_TRACE_COLOR_SCHEME.id) {
    return {
      id: colorScheme.id,
      title: colorScheme.name ?? PERFETTO_TRACE_COLOR_SCHEME.name,
      sections: [
        {
          id: 'span-name-palette',
          type: 'palette',
          label: 'Span names',
          colors: PERFETTO_LEGEND_COLORS.map((color) => ({ color })),
        },
      ],
    };
  }

  if (colorScheme.id !== PROCESS_TRACE_COLOR_SCHEME.id || !processes?.length) {
    return null;
  }

  return {
    id: colorScheme.id,
    title: colorScheme.name ?? PROCESS_TRACE_COLOR_SCHEME.name,
    sections: [
      {
        id: 'processes',
        type: 'categorical',
        entries: processes.slice(0, MAX_EXPANDED_LEGEND_ENTRIES).map((process) => {
          const label = process.name || process.processId;
          return {
            label,
            color: PROCESS_TRACE_COLOR_SCHEME.getThreadColor?.({ threadId: label }) ?? [
              128, 128, 128, 255,
            ],
          };
        }),
        totalCount: processes.length,
      },
    ],
  };
}

const MAX_EXPANDED_LEGEND_ENTRIES = 100;
// Read the existing palette without allocating span-name colors or traversing loaded spans.
const PERFETTO_LEGEND_COLORS = COLORS_LIST.slice(0, 6);
const ACTIVITY_LEGEND_ENTRIES: readonly ColorLegendCategoricalEntry[] = [
  { label: 'CPU operations', color: ACTIVITY_TRACE_COLORS.cpu_op },
  { label: 'CUDA runtime', color: ACTIVITY_TRACE_COLORS.cuda_runtime },
  { label: 'CUDA driver', color: ACTIVITY_TRACE_COLORS.cuda_driver },
  { label: 'GPU compute', color: ACTIVITY_TRACE_COLORS.kernel },
  { label: 'NCCL communication', color: ACTIVITY_TRACE_COLORS.communication },
  { label: 'GPU memory copy', color: ACTIVITY_TRACE_COLORS.gpu_memcpy },
  { label: 'GPU memory set', color: ACTIVITY_TRACE_COLORS.gpu_memset },
  { label: 'CPU annotations', color: ACTIVITY_TRACE_COLORS.user_annotation },
  { label: 'GPU annotations', color: ACTIVITY_TRACE_COLORS.gpu_user_annotation },
];

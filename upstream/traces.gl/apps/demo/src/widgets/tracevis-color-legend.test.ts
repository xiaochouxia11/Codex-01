import { describe, expect, it } from 'vitest';
import {
  COLORS_LIST,
  PERFETTO_TRACE_COLOR_SCHEME,
  PROCESS_TRACE_COLOR_SCHEME,
} from 'traces.gl/trace-layers/trace';

import { ACTIVITY_TRACE_COLOR_SCHEME } from '../examples/tracevis-activity-color-scheme';
import { createTracevisColorLegendPayload } from './tracevis-color-legend';

describe('createTracevisColorLegendPayload', () => {
  it('builds a bounded JSON-safe process legend from prepared metadata', () => {
    const processes = Array.from({ length: 105 }, (_, index) => ({
      processId: `process-${index}`,
      name: index === 0 ? 'Frontend' : `Process ${index}`,
    }));

    const payload = createTracevisColorLegendPayload({
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      processes,
    });

    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload);
    expect(payload).toMatchObject({
      id: 'processes',
      title: 'Process',
      sections: [
        {
          id: 'processes',
          type: 'categorical',
          totalCount: 105,
        },
      ],
    });
    if (payload?.sections[0]?.type !== 'categorical') {
      throw new Error('Expected a categorical process legend');
    }
    expect(payload.sections[0].entries).toHaveLength(100);
    expect(payload.sections[0].entries[0]).toEqual({
      label: 'Frontend',
      color: PROCESS_TRACE_COLOR_SCHEME.getThreadColor!({ threadId: 'Frontend' }),
    });
  });

  it('uses the fixed Perfetto palette without requiring process metadata', () => {
    const payload = createTracevisColorLegendPayload({
      colorScheme: PERFETTO_TRACE_COLOR_SCHEME,
      processes: undefined,
    });

    expect(payload).toEqual({
      id: 'perfetto',
      title: 'Perfetto',
      sections: [
        {
          id: 'span-name-palette',
          type: 'palette',
          label: 'Span names',
          colors: COLORS_LIST.slice(0, 6).map((color) => ({ color })),
        },
      ],
    });
  });

  it('explains all activity colors without scanning spans or requiring process metadata', () => {
    const payload = createTracevisColorLegendPayload({
      colorScheme: ACTIVITY_TRACE_COLOR_SCHEME,
      processes: undefined,
    });

    expect(payload).toMatchObject({
      id: 'activity',
      title: 'Activity type',
      sections: [
        {
          id: 'activity-types',
          type: 'categorical',
          entries: expect.arrayContaining([
            { label: 'GPU compute', color: [74, 222, 128, 255] },
            { label: 'NCCL communication', color: [251, 146, 60, 255] },
          ]),
        },
      ],
    });
    if (payload?.sections[0]?.type !== 'categorical') {
      throw new Error('Expected a categorical activity legend');
    }
    expect(payload.sections[0].entries).toHaveLength(9);
  });

  it('omits unsupported and empty categorical legends', () => {
    expect(
      createTracevisColorLegendPayload({
        colorScheme: { id: 'custom', name: 'Custom' },
        processes: [{ processId: 'process-1', name: 'Process 1' }],
      }),
    ).toBeNull();
    expect(
      createTracevisColorLegendPayload({
        colorScheme: PROCESS_TRACE_COLOR_SCHEME,
        processes: [],
      }),
    ).toBeNull();
  });
});

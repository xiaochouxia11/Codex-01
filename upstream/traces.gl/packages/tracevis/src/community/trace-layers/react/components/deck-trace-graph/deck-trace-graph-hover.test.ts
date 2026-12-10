import { isValidElement } from 'react';
import { describe, expect, it } from 'vitest';

import { TraceTopologySpanGroupTooltip } from './cards/trace-topology-span-group-tooltip';
import {
  resolveDeckTraceGraphHoverPayload,
  resolveDeckTraceGraphOwnerHoverStats,
} from './deck-trace-graph-hover';
import { TRACE_LANE_FOLD_OVERFLOW_TOOLTIP } from './deck-trace-graph-lane-folding';

import type { TraceTopologySpanGroupPickingObject } from '../../../layers/layers/trace-process-layer';
import type {
  EventRef,
  ProcessRef,
  SpanRef,
  ThreadRef,
  TraceColorScheme,
  TraceEventId,
  TraceGraph,
  TracePreparedOwnerHoverStats,
  TraceVisSettings,
} from '../../../trace';
import type { TraceTopologySpanGroupTooltipProps } from './cards/trace-topology-span-group-tooltip';
import type { ReactElement } from 'react';

describe('resolveDeckTraceGraphHoverPayload', () => {
  it('routes topology badges through the existing custom-content hover popup', () => {
    const traceGraph = {} as TraceGraph;
    const colorScheme = {} as TraceColorScheme;
    const traceSettings = {} as TraceVisSettings;
    const topologySpanGroup = {
      type: 'topology-span-group',
      representativeSpanRef: 1 as SpanRef,
      representedSpanCount: 4,
      previewSpanRefs: [2 as SpanRef, 3 as SpanRef],
      isExpanded: false,
      traceGraph,
      colorScheme,
      traceSettings,
    } satisfies TraceTopologySpanGroupPickingObject;

    const payload = resolveDeckTraceGraphHoverPayload(topologySpanGroup);

    expect(payload.object).toBeNull();
    expect(isValidElement(payload.content)).toBe(true);
    const tooltip = payload.content as ReactElement<TraceTopologySpanGroupTooltipProps>;
    expect(tooltip.type).toBe(TraceTopologySpanGroupTooltip);
    expect(tooltip.props).toEqual({
      group: topologySpanGroup,
      traceGraph,
      colorScheme,
      traceSettings,
    });
  });

  it('ignores primitive selected-span picking payloads', () => {
    expect(resolveDeckTraceGraphHoverPayload(8_589_934_834)).toEqual({
      object: null,
      content: null,
    });
  });

  it.each([
    { type: 'trace-lane-overflow', processRef: 0, text: 'Click to unfold process' },
    {
      object: { type: 'trace-lane-overflow', processRef: 0, text: 'Click to unfold process' },
    },
  ])('shows the folding hint when hovering a folded-lane overflow label', (overflowLabel) => {
    expect(resolveDeckTraceGraphHoverPayload(overflowLabel)).toEqual({
      object: null,
      content: TRACE_LANE_FOLD_OVERFLOW_TOOLTIP,
    });
    expect(TRACE_LANE_FOLD_OVERFLOW_TOOLTIP).toBe('Click to remove folding');
  });

  it('shows a custom tooltip when the selected-span start marker is hovered', () => {
    expect(
      resolveDeckTraceGraphHoverPayload({
        selectedSpanRef: 1 as SpanRef,
        timeMs: 1_000,
        tooltip: 'Selected span start',
      }),
    ).toEqual({
      object: null,
      content: 'Selected span start',
    });
  });

  it('unwraps overview marker datums returned by the minimap scatterplot layer', () => {
    const payload = resolveDeckTraceGraphHoverPayload({
      object: {
        id: 'marker-1',
        timeMs: 1_000,
        tooltip: 'Marker tooltip',
      },
    });

    expect(payload).toEqual({
      object: null,
      content: 'Marker tooltip',
    });
  });

  it('keeps graph-global run events on the trace-object tooltip path', () => {
    const event = {
      type: 'trace-event',
      eventId: 'event-1' as TraceEventId,
      eventRef: 1 as EventRef,
      name: 'Run event',
      atTimeMs: 1000,
    } as const;

    expect(resolveDeckTraceGraphHoverPayload(event)).toEqual({
      object: event,
      content: null,
    });
  });
});

describe('resolveDeckTraceGraphOwnerHoverStats', () => {
  const processRef = 3 as ProcessRef;
  const threadRef = 7 as ThreadRef;
  const processStats = {
    laneCount: 5,
    spanCount: 12,
    topComponents: [{ name: 'api', spanCount: 7 }],
    longestSpan: { spanRef: 9 as SpanRef, name: 'request', durationMs: 42 },
  } satisfies TracePreparedOwnerHoverStats;
  const threadStats = {
    laneCount: 2,
    spanCount: 4,
    topComponents: [{ name: 'worker', spanCount: 3 }],
    longestSpan: { spanRef: 10 as SpanRef, name: 'work', durationMs: 9 },
  } satisfies TracePreparedOwnerHoverStats;
  const scene = {
    ownerHoverStats: {
      byProcessRef: new Map([[processRef, processStats]]),
      byThreadRef: new Map([[threadRef, threadStats]]),
    },
  };

  it('looks up process-label statistics by the picked canonical process ref', () => {
    expect(
      resolveDeckTraceGraphOwnerHoverStats({
        scene,
        pickedObject: { processRef },
        hoveredObject: { type: 'trace-process-info' },
      }),
    ).toBe(processStats);
  });

  it('looks up thread-label statistics by the picked canonical thread ref', () => {
    expect(
      resolveDeckTraceGraphOwnerHoverStats({
        scene,
        pickedObject: { threadRef, stream: { type: 'trace-thread' } },
        hoveredObject: { type: 'trace-thread' },
      }),
    ).toBe(threadStats);
  });

  it('does not attach owner statistics to spans, overflow, or unrelated hover targets', () => {
    expect(
      resolveDeckTraceGraphOwnerHoverStats({
        scene,
        pickedObject: { processRef, threadRef },
        hoveredObject: { type: 'trace-span' },
      }),
    ).toBeUndefined();
  });

  it('preserves tooltip behavior when no prepared foreground owner statistics exist', () => {
    expect(
      resolveDeckTraceGraphOwnerHoverStats({
        scene: undefined,
        pickedObject: { processRef },
        hoveredObject: { type: 'trace-process-info' },
      }),
    ).toBeUndefined();
  });
});

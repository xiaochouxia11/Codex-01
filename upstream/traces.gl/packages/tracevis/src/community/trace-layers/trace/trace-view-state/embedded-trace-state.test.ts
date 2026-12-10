import { describe, expect, it } from 'vitest';

import {
  buildEmbeddedTraceFollowUpMessage,
  buildEmbeddedTraceViewState,
  shouldPersistEmbeddedTraceUpdate,
} from './embedded-trace-state';

import type { TraceEngine, TraceEngineUpdate } from './trace-engine';
import type { TraceSelectedSpan } from './trace-view-selection';

describe('embedded trace state', () => {
  it('formats follow-ups for empty, single, and multiple span selections', () => {
    expect(buildEmbeddedTraceFollowUpMessage([])).toBeNull();
    expect(buildEmbeddedTraceFollowUpMessage([buildSelectedSpan('rpc.call')])).toBe(
      'Explain the selected trace span: "rpc.call".',
    );
    expect(
      buildEmbeddedTraceFollowUpMessage([
        buildSelectedSpan('producer'),
        buildSelectedSpan('consumer'),
      ]),
    ).toBe('Compare the selected trace spans: "producer", "consumer".');
  });

  it('persists only durable selection and process expansion changes', () => {
    expect(shouldPersistEmbeddedTraceUpdate(buildUpdate())).toBe(false);
    expect(shouldPersistEmbeddedTraceUpdate(buildUpdate({ selectionChanged: true }))).toBe(true);
    expect(shouldPersistEmbeddedTraceUpdate(buildUpdate({ expandedProcessIdsChanged: true }))).toBe(
      true,
    );
  });

  it('persists stable span ids and both process override directions', () => {
    const selectedSpan = buildSelectedSpan('rpc.call');
    const engine = {
      getSelectedSpans: () => [selectedSpan],
      getSerializedExpandedProcessIds: () => ['expanded-worker'],
      getSerializedCollapsedProcessIds: () => ['collapsed-worker'],
    } as unknown as TraceEngine;

    expect(buildEmbeddedTraceViewState(engine)).toEqual({
      version: 1,
      selectedSpanIds: [selectedSpan.span.spanId],
      expandedProcessIds: ['expanded-worker'],
      collapsedProcessIds: ['collapsed-worker'],
    });
  });
});

/** Builds one minimal engine update for persistence filtering tests. */
function buildUpdate(overrides: Partial<TraceEngineUpdate> = {}): TraceEngineUpdate {
  return {
    revision: 1,
    reason: 'sync',
    selectionChanged: false,
    expandedProcessIdsChanged: false,
    selectedSpanRefs: [],
    selectedSpans: [],
    selectedSameProcessDependencyRefs: [],
    selectedCrossProcessDependencyRefs: [],
    isExtendedSelection: false,
    serializedExpandedProcessIds: [],
    ...overrides,
  };
}

/** Builds one selected span fixture with stable ids. */
function buildSelectedSpan(name: string): TraceSelectedSpan {
  return {
    spanRef: 1 as TraceSelectedSpan['spanRef'],
    span: {
      spanRef: 1 as TraceSelectedSpan['spanRef'],
      spanId: 'span-1' as TraceSelectedSpan['span']['spanId'],
      threadId: 'thread-1' as TraceSelectedSpan['span']['threadId'],
      processName: 'worker',
      name,
      crossProcessEndpointId: null,
      crossProcessDependencyEndpoints: [],
      primaryTimingKey: 'duration',
      timings: {},
      filterMask: 0,
      isFiltered: false,
    },
  };
}

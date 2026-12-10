import { describe, expect, it, vi } from 'vitest';

import {
  mapTraceSmallMultiplesTimeWindow,
  TraceSmallMultiplesController,
} from './trace-small-multiples-controller';

import type {
  EmbeddedTraceContext,
  EmbeddedTraceController,
  EmbeddedTraceControllerResult,
  EmbeddedTraceVisibleTimeWindow,
} from './embedded-trace-controller';
import type { TraceSmallMultipleInput } from './trace-small-multiples-controller';

const PRIMARY: TraceSmallMultipleInput = {
  id: 'primary',
  label: 'Primary',
  minTimeMs: 0,
  maxTimeMs: 10,
};
const CANDIDATE: TraceSmallMultipleInput = {
  id: 'candidate',
  label: 'Candidate',
  minTimeMs: 100,
  maxTimeMs: 120,
};

describe('TraceSmallMultiplesController', () => {
  it('maps absolute, start-relative, and normalized-bounds windows', () => {
    const timeWindow = { startTimeMs: 2, endTimeMs: 5 };
    expect(
      mapTraceSmallMultiplesTimeWindow({
        source: PRIMARY,
        target: CANDIDATE,
        timeWindow,
        alignmentMode: 'absolute',
      }),
    ).toEqual(timeWindow);
    expect(
      mapTraceSmallMultiplesTimeWindow({
        source: PRIMARY,
        target: CANDIDATE,
        timeWindow,
        alignmentMode: 'starts',
      }),
    ).toEqual({ startTimeMs: 102, endTimeMs: 105 });
    expect(
      mapTraceSmallMultiplesTimeWindow({
        source: PRIMARY,
        target: CANDIDATE,
        timeWindow,
        alignmentMode: 'bounds',
      }),
    ).toEqual({ startTimeMs: 104, endTimeMs: 110 });
  });

  it('synchronizes attached viewers without reflecting applied windows back to the source', () => {
    const controller = new TraceSmallMultiplesController({
      traces: [PRIMARY, CANDIDATE],
      alignmentMode: 'starts',
    });
    const primary = createControllerFixture({ startTimeMs: 0, endTimeMs: 10 });
    const candidate = createControllerFixture({ startTimeMs: 100, endTimeMs: 120 });
    const detachPrimary = controller.attachController(PRIMARY.id, primary.controller);
    const detachCandidate = controller.attachController(CANDIDATE.id, candidate.controller);

    expect(controller.getSnapshot()).toMatchObject({
      activeTraceId: 'primary',
      alignmentMode: 'starts',
      synchronizeViewports: true,
      traces: [
        { id: 'primary', ready: true },
        { id: 'candidate', ready: true },
      ],
    });

    primary.emit({ startTimeMs: 2, endTimeMs: 5 });
    expect(candidate.fitTimeWindow).toHaveBeenLastCalledWith(102, 105);
    candidate.emit({ startTimeMs: 100, endTimeMs: 120 });
    expect(primary.fitTimeWindow).not.toHaveBeenCalled();
    candidate.emit({ startTimeMs: 102, endTimeMs: 105 });
    expect(primary.fitTimeWindow).not.toHaveBeenCalled();
    expect(controller.getSnapshot().activeTraceId).toBe('primary');

    controller.setAlignmentMode('bounds');
    expect(candidate.fitTimeWindow).toHaveBeenLastCalledWith(104, 110);
    primary.emit({ startTimeMs: 5, endTimeMs: 10 });
    expect(candidate.fitTimeWindow).toHaveBeenLastCalledWith(110, 120);

    controller.setViewportSynchronizationEnabled(false);
    candidate.fitTimeWindow.mockClear();
    primary.emit({ startTimeMs: 1, endTimeMs: 3 });
    expect(candidate.fitTimeWindow).not.toHaveBeenCalled();
    controller.setViewportSynchronizationEnabled(true);
    expect(candidate.fitTimeWindow).toHaveBeenLastCalledWith(102, 106);

    controller.fitAllToTraceBounds();
    expect(primary.fitTimeWindow).toHaveBeenLastCalledWith(0, 10);
    expect(candidate.fitTimeWindow).toHaveBeenLastCalledWith(100, 120);

    detachPrimary();
    detachPrimary();
    detachCandidate();
    expect(controller.getSnapshot().traces.every(({ ready }) => !ready)).toBe(true);
    controller.dispose();
    controller.dispose();
  });

  it('keeps delayed and clamped target acknowledgements from becoming new source updates', () => {
    const controller = new TraceSmallMultiplesController({
      traces: [PRIMARY, CANDIDATE],
      alignmentMode: 'starts',
    });
    const primary = createControllerFixture({ startTimeMs: 0, endTimeMs: 10 });
    const candidate = createControllerFixture({ startTimeMs: 100, endTimeMs: 120 });
    controller.attachController(PRIMARY.id, primary.controller);
    controller.attachController(CANDIDATE.id, candidate.controller);

    primary.emit({ startTimeMs: 2, endTimeMs: 5 });
    candidate.emit({ startTimeMs: 100, endTimeMs: 120 });
    candidate.emit({ startTimeMs: 102, endTimeMs: 106 });
    expect(primary.fitTimeWindow).not.toHaveBeenCalled();
    expect(controller.getSnapshot().activeTraceId).toBe('primary');

    controller.setActiveTrace(CANDIDATE.id);
    candidate.emit({ startTimeMs: 104, endTimeMs: 108 });
    expect(primary.fitTimeWindow).toHaveBeenLastCalledWith(4, 8);
    expect(controller.getSnapshot().activeTraceId).toBe('candidate');
  });

  it('synchronizes a newly attached viewer to the current active window', () => {
    const controller = new TraceSmallMultiplesController({
      traces: [PRIMARY, CANDIDATE],
      alignmentMode: 'starts',
    });
    const primary = createControllerFixture({ startTimeMs: 0, endTimeMs: 10 });
    const candidate = createControllerFixture({ startTimeMs: 100, endTimeMs: 120 });
    controller.attachController(PRIMARY.id, primary.controller);

    primary.emit({ startTimeMs: 2, endTimeMs: 5 });
    controller.attachController(CANDIDATE.id, candidate.controller);

    expect(candidate.fitTimeWindow).toHaveBeenLastCalledWith(102, 105);
    candidate.emit({ startTimeMs: 102, endTimeMs: 105 });
    expect(primary.fitTimeWindow).not.toHaveBeenCalled();
  });

  it('reapplies the active window after stable trace bounds change', () => {
    const controller = new TraceSmallMultiplesController({
      traces: [PRIMARY, CANDIDATE],
      alignmentMode: 'bounds',
    });
    const primary = createControllerFixture({ startTimeMs: 0, endTimeMs: 10 });
    const candidate = createControllerFixture({ startTimeMs: 100, endTimeMs: 120 });
    controller.attachController(PRIMARY.id, primary.controller);
    controller.attachController(CANDIDATE.id, candidate.controller);
    primary.emit({ startTimeMs: 2, endTimeMs: 5 });
    candidate.fitTimeWindow.mockClear();

    controller.syncTraceBounds(CANDIDATE.id, 200, 240);

    expect(candidate.fitTimeWindow).toHaveBeenLastCalledWith(208, 220);
  });

  it('preserves stable traces, detaches removed viewers, and validates bounds', () => {
    const controller = new TraceSmallMultiplesController({ traces: [PRIMARY, CANDIDATE] });
    const candidate = createControllerFixture({ startTimeMs: 100, endTimeMs: 120 });
    controller.attachController(CANDIDATE.id, candidate.controller);
    const previous = controller.getSnapshot();
    expect(controller.syncTraces([PRIMARY, CANDIDATE])).toBe(previous);

    const boundsSnapshot = controller.syncTraceBounds(PRIMARY.id, -5, 15);
    expect(boundsSnapshot.traces[0]).toMatchObject({ minTimeMs: -5, maxTimeMs: 15 });
    expect(controller.syncTraceBounds(PRIMARY.id, -5, 15)).toBe(boundsSnapshot);

    controller.syncTraces([{ ...PRIMARY, label: 'Baseline', minTimeMs: -5, maxTimeMs: 15 }]);
    expect(candidate.unsubscribe).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({
      activeTraceId: 'primary',
      traces: [{ id: 'primary', label: 'Baseline' }],
    });
    expect(() => controller.attachController('missing', candidate.controller)).toThrow('Unknown');
    expect(() => controller.setActiveTrace('missing')).toThrow('Unknown');
    expect(() => controller.syncTraceBounds('missing', 0, 1)).toThrow('Unknown');
    expect(() => controller.syncTraceBounds(PRIMARY.id, 2, 1)).toThrow('ordered');
    expect(
      () =>
        new TraceSmallMultiplesController({
          traces: [{ ...PRIMARY, maxTimeMs: -1 }],
        }),
    ).toThrow('ordered');
    expect(
      () =>
        new TraceSmallMultiplesController({
          traces: [PRIMARY, { ...CANDIDATE, id: ' candidate' }],
        }),
    ).toThrow('whitespace');
  });
});

/** Creates the minimal observable embedded controller used by coordinator tests. */
function createControllerFixture(initialWindow: EmbeddedTraceVisibleTimeWindow) {
  let context = createContext(initialWindow);
  const listeners = new Set<(context: EmbeddedTraceContext) => void>();
  const fitTimeWindow = vi.fn(
    (startTimeMs: number, endTimeMs: number) =>
      ({
        ok: true,
        context,
      }) satisfies EmbeddedTraceControllerResult,
  );
  const unsubscribe = vi.fn();
  const controller = {
    getContext: () => context,
    subscribe: (listener: (nextContext: EmbeddedTraceContext) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },
    fitTimeWindow,
  } as unknown as EmbeddedTraceController;
  return {
    controller,
    fitTimeWindow,
    unsubscribe,
    emit: (timeWindow: EmbeddedTraceVisibleTimeWindow) => {
      context = createContext(timeWindow);
      for (const listener of listeners) {
        listener(context);
      }
    },
  };
}

function createContext(visibleTimeWindow: EmbeddedTraceVisibleTimeWindow): EmbeddedTraceContext {
  return {
    version: 1,
    sourceKind: 'test',
    engineRevision: 1,
    selectedSpanCount: 0,
    selectedSpans: [],
    selectedSpansTruncated: false,
    visibleTimeWindow,
    displayedProcessCount: 1,
    totalProcessCount: 1,
  };
}

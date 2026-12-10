import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEmbeddedTraceController } from './use-embedded-trace-controller';

import type { EmbeddedTraceViewportPort, TraceEngine, TraceEngineUpdate } from '../../trace';
import type { UseEmbeddedTraceControllerResult } from './use-embedded-trace-controller';
import type { Viewport } from '@deck.gl/core';
import type { Root } from 'react-dom/client';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  container?.remove();
  container = null;
  root = null;
});

describe('useEmbeddedTraceController', () => {
  it('publishes engine and viewport changes and replaces the mounted controller', () => {
    const firstEngine = createTestEngine(10, 20);
    const replacementEngine = createTestEngine(100, 200);
    const viewportPort = createTestViewportPort();
    const onResult = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <HookHarness engine={null} getViewportPort={() => viewportPort} onResult={onResult} />,
      );
    });
    expect(getLatestResult(onResult)).toEqual({ controller: null, viewportWidget: null });

    act(() => {
      root?.render(
        <HookHarness
          engine={firstEngine.engine}
          getViewportPort={() => viewportPort}
          onResult={onResult}
        />,
      );
    });

    const firstResult = getLatestResult(onResult);
    expect(firstResult.controller?.getContext()).toMatchObject({
      sourceKind: 'hook-test',
      visibleTimeWindow: { startTimeMs: 10, endTimeMs: 20 },
    });
    expect(firstResult.viewportWidget).not.toBeNull();

    const contextListener = vi.fn();
    firstResult.controller?.subscribe(contextListener);
    act(() => firstEngine.publish({ reason: 'dispatch' } as unknown as TraceEngineUpdate));
    expect(contextListener).toHaveBeenCalledOnce();

    act(() => {
      firstResult.viewportWidget?.onViewportChange?.({
        width: 20,
        unproject: ([x]: number[]) => [x! / 2, 0],
      } as unknown as Viewport);
    });
    expect(firstResult.controller?.getContext().visibleTimeWindow).toEqual({
      startTimeMs: 10,
      endTimeMs: 20,
    });

    act(() => {
      root?.render(
        <HookHarness
          engine={replacementEngine.engine}
          getViewportPort={() => viewportPort}
          onResult={onResult}
        />,
      );
    });
    const replacementResult = getLatestResult(onResult);
    expect(replacementResult.controller).not.toBe(firstResult.controller);
    expect(replacementResult.controller?.getContext().visibleTimeWindow).toEqual({
      startTimeMs: 100,
      endTimeMs: 200,
    });
    expect(firstEngine.unsubscribe).toHaveBeenCalledOnce();
  });
});

/** Renders the hook and reports each mounted result to the test. */
function HookHarness({
  engine,
  getViewportPort,
  onResult,
}: {
  /** Current test engine. */
  readonly engine: TraceEngine | null;
  /** Returns the test viewport port. */
  readonly getViewportPort: () => EmbeddedTraceViewportPort | null;
  /** Receives the mounted hook result. */
  readonly onResult: (result: UseEmbeddedTraceControllerResult) => void;
}) {
  const result = useEmbeddedTraceController({
    engine,
    sourceKind: 'hook-test',
    getViewportPort,
  });
  useEffect(() => onResult(result), [onResult, result]);
  return null;
}

/** Returns the most recently published hook result. */
function getLatestResult(onResult: ReturnType<typeof vi.fn>): UseEmbeddedTraceControllerResult {
  const result = onResult.mock.calls.at(-1)?.[0] as UseEmbeddedTraceControllerResult | undefined;
  if (!result) {
    throw new Error('The hook did not publish a test result.');
  }
  return result;
}

/** Creates one minimal trace engine with a controllable subscription. */
function createTestEngine(
  minTimeMs: number,
  maxTimeMs: number,
): {
  /** Engine consumed by the hook. */
  readonly engine: TraceEngine;
  /** Publishes one engine update. */
  readonly publish: (update: TraceEngineUpdate) => void;
  /** Subscription cleanup spy. */
  readonly unsubscribe: ReturnType<typeof vi.fn>;
} {
  let listener: ((update: TraceEngineUpdate) => void) | null = null;
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  const traceGraph = {
    spanRefs: [],
    minTimeMs,
    maxTimeMs,
    stats: { processCount: 1 },
    traceDataset: { processes: [{}] },
    getSpanId: () => null,
  };
  const engine = {
    dispatch: vi.fn(),
    getSelectedSpanRefs: () => [],
    getSnapshot: () => ({
      revision: 1,
      selectedSpans: [],
      traceGraphs: [traceGraph],
      primaryTraceGraph: traceGraph,
    }),
    subscribe: (nextListener: (update: TraceEngineUpdate) => void) => {
      listener = nextListener;
      return unsubscribe;
    },
  } as unknown as TraceEngine;
  return {
    engine,
    publish: (update) => listener?.(update),
    unsubscribe,
  };
}

/** Creates a no-op viewport port for hook lifecycle tests. */
function createTestViewportPort(): EmbeddedTraceViewportPort {
  return {
    zoomToSpanRef: vi.fn(),
    centerOnTime: vi.fn(),
    fitTimeWindow: vi.fn(),
    resetView: vi.fn(),
  };
}

import { useEffect, useMemo } from 'react';

import { createEmbeddedTraceControllerAdapter } from '../../trace';
import { EmbeddedTraceViewportWidget } from './embedded-trace-viewport-widget';

import type { EmbeddedTraceController, EmbeddedTraceViewportPort, TraceEngine } from '../../trace';
import type { Widget } from '@deck.gl/core';

/** Inputs for mounting a controller beside a custom React trace viewer. */
export type UseEmbeddedTraceControllerOptions = {
  /** Current trace engine, or null while no trace is loaded. */
  readonly engine: TraceEngine | null;
  /** Generic source family included in the bounded controller context. */
  readonly sourceKind: string;
  /** Returns the currently mounted viewport presentation port. */
  readonly getViewportPort: () => EmbeddedTraceViewportPort | null;
};

/** Controller resources mounted for a custom React trace viewer. */
export type UseEmbeddedTraceControllerResult = {
  /** Current bounded controller, or null while no trace is loaded. */
  readonly controller: EmbeddedTraceController | null;
  /** Invisible deck.gl widget that publishes visible trace-time changes. */
  readonly viewportWidget: Widget | null;
};

/** Mounts the shared embedded controller lifecycle for a custom React trace viewer. */
export function useEmbeddedTraceController({
  engine,
  sourceKind,
  getViewportPort,
}: UseEmbeddedTraceControllerOptions): UseEmbeddedTraceControllerResult {
  const controllerAdapter = useMemo(
    () =>
      engine
        ? createEmbeddedTraceControllerAdapter({
            engine,
            sourceKind,
            getViewportPort,
          })
        : null,
    [engine, getViewportPort, sourceKind],
  );
  const minTimeMs = engine?.getSnapshot().primaryTraceGraph.minTimeMs;
  const viewportWidget = useMemo(
    () =>
      controllerAdapter && minTimeMs != null
        ? new EmbeddedTraceViewportWidget({
            minTimeMs,
            onVisibleTimeWindowChange: controllerAdapter.setVisibleTimeWindow,
          })
        : null,
    [controllerAdapter, minTimeMs],
  );

  useEffect(() => {
    if (!engine || !controllerAdapter) {
      return;
    }
    return engine.subscribe(() => controllerAdapter.publishContext());
  }, [controllerAdapter, engine]);

  return useMemo(
    () => ({
      controller: controllerAdapter?.controller ?? null,
      viewportWidget,
    }),
    [controllerAdapter, viewportWidget],
  );
}

import { useEffect, useRef } from 'react';
import {
  applyTraceDatasetProcessOrder,
  getProcessRefIndex,
  replaceTraceViewSnapshotHiddenProcessIds,
} from 'traces.gl/trace-layers/trace';
import { getTracevisExampleTrace } from '../examples/tracevis-examples';
import { roomStore, useRoomStore } from '../tracevis-store';
import type { TraceEngine, TraceEngineInputs, TraceGraph } from 'traces.gl/trace-layers/trace';
import type { DeckTraceGraphHandle } from 'traces.gl/trace-layers/react';
import type { RefObject } from 'react';

/** Applies an explicit sample preset after its graph and URL restoration have settled. */
export function useDatasetPreset({
  traceId,
  engine,
  inputs,
  viewer,
  ready,
}: {
  /** Loaded primary sample identity. */
  traceId: string | null;
  /** Mounted engine consuming the loaded sample. */
  engine: TraceEngine | null;
  /** Current inputs, used to synchronize before applying row controls. */
  inputs: TraceEngineInputs | null;
  /** Mounted viewport handle. */
  viewer: RefObject<DeckTraceGraphHandle | null>;
  /** URL restoration must complete before a preset can change presentation. */
  ready: boolean;
}) {
  const request = useRoomStore((state) => state.tracevis.examplePresetRequest);
  const applied = useRef<{
    request: NonNullable<typeof request>;
    graph: TraceGraph | null;
    done: boolean;
  } | null>(null);

  // Presets are one-shot commands, not continuously enforced defaults. First commit metadata-only
  // ordering and settings, then apply collapse/viewport to the synchronized graph. No trace reload
  // or span scan is needed, and later manual row/zoom changes survive ordinary rerenders.
  useEffect(() => {
    if (!request || request.traceId !== traceId) {
      applied.current = null;
      return;
    }
    if (!ready || !engine || !inputs) return;
    const preset = getTracevisExampleTrace(traceId)?.presets?.find(
      (item) => item.id === request.presetId,
    );
    if (!preset) return;
    if (applied.current?.request !== request) {
      const graph = inputs.traceGraph;
      const dataset = applyTraceDatasetProcessOrder(graph.traceDataset, preset.processOrder);
      const ordered = graph.withTraceDataset(dataset);
      const visible = ordered.withTraceViewSnapshot(
        replaceTraceViewSnapshotHiddenProcessIds(ordered.traceViewSnapshot, []),
      );
      applied.current = { request, graph: visible, done: false };
      const actions = roomStore.getState().tracevis;
      actions.setSelectedSpanRefs([]);
      actions.setVisSettings(preset.settings);
      actions.updatePrimaryTraceRuntimeGraph(() => visible);
      return;
    }
    if (applied.current.done || inputs.traceGraph !== applied.current.graph) return;
    applied.current.done = true;
    applied.current.graph = null; // Do not retain an obsolete graph after the command settles.
    engine.sync(inputs);
    engine.dispatch({ type: 'clearSelection' });
    const expanded = new Set(preset.expandedProcessIds);
    // Traverse only process/thread metadata; the engine owns the resulting layout updates.
    for (const processRef of inputs.traceGraph.getProcessRefs()) {
      const process = inputs.traceGraph.processes[getProcessRefIndex(processRef)];
      const collapsed = engine
        .getSnapshot()
        .collapseState.graphs[0]?.collapsedProcessRefs.has(processRef);
      if (process && collapsed === expanded.has(process.processId)) {
        engine.dispatch({ type: 'toggleProcess', graphIndex: 0, processRef });
      }
    }
    for (const threadRef of inputs.traceGraph.getThreadRefs()) {
      if (engine.getSnapshot().collapseState.graphs[0]?.collapsedThreadRefs.has(threadRef)) {
        engine.dispatch({ type: 'toggleThread', graphIndex: 0, threadRef });
      }
    }
    const bounds = inputs.traceGraph.getTimeBounds();
    viewer.current?.resetView();
    viewer.current?.fitTimeWindow(
      bounds.minTimeMs + (preset.elapsedWindowMs?.[0] ?? 0),
      preset.elapsedWindowMs
        ? Math.min(bounds.maxTimeMs, bounds.minTimeMs + preset.elapsedWindowMs[1])
        : bounds.maxTimeMs,
    );
  }, [engine, inputs, ready, request, traceId, viewer]);
}

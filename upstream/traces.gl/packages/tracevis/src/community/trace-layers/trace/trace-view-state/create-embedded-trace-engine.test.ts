import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createProcess,
  createRuntimeTraceGraph,
} from '../trace-graph/trace-graph-test-fixtures';
import type { TraceSpanId } from '../trace-graph/trace-types';
import { createEmbeddedTraceEngine, syncEmbeddedTraceEngine } from './create-embedded-trace-engine';

describe('createEmbeddedTraceEngine', () => {
  it('restores collapsed process overrides without changing the expanded default', () => {
    const engine = createEmbeddedTraceEngine({
      traceGraph: buildEmbeddedTraceGraph(),
      collapsedProcessIds: ['renderer'],
    });

    expect(engine.getSerializedExpandedProcessIds()).toEqual(['browser']);
    expect(engine.getSerializedCollapsedProcessIds()).toEqual(['renderer']);
  });

  it('restores explicit expanded and collapsed process overrides together', () => {
    const engine = createEmbeddedTraceEngine({
      traceGraph: buildEmbeddedTraceGraph(),
      expandedProcessIds: ['browser'],
      collapsedProcessIds: ['renderer'],
    });

    expect(engine.getSerializedExpandedProcessIds()).toEqual(['browser']);
    expect(engine.getSerializedCollapsedProcessIds()).toEqual(['renderer']);
  });

  it('accepts host rendering settings without changing embedded interaction defaults', () => {
    const defaults = createEmbeddedTraceEngine({
      traceGraph: buildEmbeddedTraceGraph(),
    }).getSnapshot();
    const traceStyle = { ...defaults.traceStyle, fontFamily: 'traces.gl test sans' };
    const settings = {
      ...defaults.settings,
      layoutDensity: 'compact' as const,
      showOverview: false,
    };
    const colorScheme = { ...defaults.colorScheme, id: 'host-colors', name: 'Host colors' };
    const engine = createEmbeddedTraceEngine({
      traceGraph: buildEmbeddedTraceGraph(),
      traceStyle,
      settings,
      colorScheme,
    });

    expect(engine.getSnapshot()).toMatchObject({ traceStyle, settings, colorScheme });
    expect(
      syncEmbeddedTraceEngine(engine, {
        traceGraph: engine.getSnapshot().primaryTraceGraph,
        traceStyle,
        settings,
        colorScheme,
      }),
    ).toBeNull();
  });

  it('preserves mounted selection and focus while synchronizing renderer settings', () => {
    const traceGraph = buildEmbeddedTraceGraph();
    const engine = createEmbeddedTraceEngine({ traceGraph });
    const selectedSpanRef = traceGraph.getSpanRefById('browser-span' as TraceSpanId);
    expect(selectedSpanRef).not.toBeNull();
    engine.dispatch({ type: 'selectSpan', spanRef: selectedSpanRef! });
    engine.dispatch({ type: 'toggleFocusedSelection' });
    const previousSnapshot = engine.getSnapshot();

    syncEmbeddedTraceEngine(engine, {
      traceGraph,
      settings: { ...previousSnapshot.settings, showOverview: false },
      traceStyle: previousSnapshot.traceStyle,
      colorScheme: previousSnapshot.colorScheme,
    });

    expect(engine.getSnapshot()).toMatchObject({
      selectedSpanRefs: [selectedSpanRef],
      focusedSpanRef: selectedSpanRef,
      settings: { showOverview: false },
    });
  });
});

/** Builds a compact two-process runtime graph for embedded-host restoration coverage. */
function buildEmbeddedTraceGraph() {
  const processes = ['browser', 'renderer'].map((processId, rankNum) =>
    createProcess({
      processId,
      rankNum,
      threadId: `${processId}-thread`,
      spans: [
        createBlockForProcess({
          spanId: `${processId}-span`,
          processId,
          threadId: `${processId}-thread`,
        }),
      ],
    }),
  );
  return createRuntimeTraceGraph(
    buildJSONTrace(processes, [], { name: 'embedded-host-process-restoration' }),
  );
}

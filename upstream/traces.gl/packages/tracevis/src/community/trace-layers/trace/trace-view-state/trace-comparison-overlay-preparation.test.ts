import { describe, expect, it, vi } from 'vitest';

import { buildDeckLayersForTrace } from '../../layers/layers/deck-layers';
import {
  createBlockForProcess,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
} from '../trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../trace-graph/trace-graph-test-utils';
import { createEmbeddedTraceEngine } from './create-embedded-trace-engine';
import { buildTraceComparisonVisualOverlay } from './trace-comparison-visual';

describe('TraceEngine comparison overlays', () => {
  it('prepares role-local binary geometry and updates only overlay scene owners', () => {
    const primarySpan = createBlockForProcess({
      spanId: 'primary-span',
      processId: 'rank-1',
      threadId: 'thread-1',
      name: 'Render frame',
      startTimeMs: 0,
      endTimeMs: 10,
    });
    const comparisonSpan = createBlockForProcess({
      spanId: 'comparison-span',
      processId: 'rank-1',
      threadId: 'thread-1',
      name: 'Render frame',
      startTimeMs: 100,
      endTimeMs: 120,
    });
    const primaryGraph = createRuntimeTraceGraph(createGraphWithBlocks([primarySpan], []));
    const comparisonGraph = createRuntimeTraceGraph(createGraphWithBlocks([comparisonSpan], []));
    const primarySpanRef = getRequiredSpanRef(primaryGraph, primarySpan);
    const comparisonSpanRef = getRequiredSpanRef(comparisonGraph, comparisonSpan);
    const overlay = buildTraceComparisonVisualOverlay({
      primary: { id: 'baseline', traceGraph: primaryGraph },
      comparison: { id: 'candidate', traceGraph: comparisonGraph },
      pairs: [{ primarySpanRef, comparisonSpanRef }],
    });
    const engine = createEmbeddedTraceEngine({ traceGraph: primaryGraph });
    const initialSnapshot = engine.getSnapshot();
    const inputs = {
      traceGraph: primaryGraph,
      secondaryTraceGraph: comparisonGraph,
      comparisonOverlay: overlay,
      traceStyle: initialSnapshot.traceStyle,
      paths: [],
      settings: initialSnapshot.settings,
      defaultExpandProcess: true,
    };

    engine.sync(inputs);
    const preparedSnapshot = engine.getSnapshot();
    const primaryScene = preparedSnapshot.traceViewState.renderSnapshot.foregroundScenes[0];
    const comparisonScene = preparedSnapshot.traceViewState.renderSnapshot.foregroundScenes[1];
    if (!primaryScene?.comparisonOverlay || !comparisonScene?.comparisonOverlay) {
      throw new Error('Expected prepared role-local comparison overlays');
    }
    expect(primaryScene.comparisonOverlay.markers).toEqual([
      expect.objectContaining({ role: 'primary', spanRef: primarySpanRef }),
    ]);
    expect(comparisonScene.comparisonOverlay.markers).toEqual([
      expect.objectContaining({ role: 'comparison', spanRef: comparisonSpanRef }),
    ]);
    expect(primaryScene.comparisonOverlay.data.length).toBe(1);
    expect(primaryScene.comparisonOverlay.data.attributes.getLineColor?.value).toEqual(
      new Uint8Array([239, 68, 68, 255]),
    );

    const comparisonLayer = buildDeckLayersForTrace({
      scene: comparisonScene,
      settings: preparedSnapshot.settings,
      stepNum: 0,
      handlers: { onSpanClick: vi.fn() },
      layerGroup: 'base',
    }).find((layer) => layer.id.endsWith('comparison-visual-overlays'));
    expect(comparisonLayer?.props.data).toBe(comparisonScene.comparisonOverlay.data);
    expect(comparisonLayer?.props.modelMatrix).toBe(comparisonScene.modelMatrix);
    expect(comparisonLayer?.props.pickable).toBe(false);

    const nextOverlay = buildTraceComparisonVisualOverlay({
      primary: { id: 'baseline', traceGraph: primaryGraph },
      comparison: { id: 'candidate', traceGraph: comparisonGraph },
      pairs: [{ primarySpanRef, comparisonSpanRef }],
      palette: createSolidComparisonPalette([17, 34, 51, 255]),
    });
    const update = engine.sync({ ...inputs, comparisonOverlay: nextOverlay });
    const nextSnapshot = engine.getSnapshot();
    const nextPrimaryScene = nextSnapshot.traceViewState.renderSnapshot.foregroundScenes[0];
    if (!nextPrimaryScene?.comparisonOverlay) {
      throw new Error('Expected updated primary comparison overlay');
    }
    expect(update?.selectionChanged).toBe(false);
    expect(nextSnapshot.traceViewState.baseLayouts).toBe(
      preparedSnapshot.traceViewState.baseLayouts,
    );
    expect(nextPrimaryScene.rows).toBe(primaryScene.rows);
    expect(nextPrimaryScene).not.toBe(primaryScene);
    expect(nextPrimaryScene.comparisonOverlay.data.attributes.getLineColor?.value).toEqual(
      new Uint8Array([17, 34, 51, 255]),
    );

    engine.sync({ ...inputs, comparisonOverlay: null });
    const clearedSnapshot = engine.getSnapshot();
    expect(clearedSnapshot.traceViewState.baseLayouts).toBe(
      preparedSnapshot.traceViewState.baseLayouts,
    );
    expect(
      clearedSnapshot.traceViewState.renderSnapshot.foregroundScenes[0]?.comparisonOverlay,
    ).toBeUndefined();
  });
});

/** Builds one palette that uses the supplied color for every semantic state. */
function createSolidComparisonPalette(color: readonly [number, number, number, number]) {
  const style = { fillColor: color, lineColor: color };
  return {
    added: style,
    removed: style,
    regression: style,
    improvement: style,
    changed: style,
    unchanged: style,
  };
}

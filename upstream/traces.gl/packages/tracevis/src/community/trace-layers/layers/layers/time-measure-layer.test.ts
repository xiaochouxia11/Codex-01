import { describe, expect, it } from 'vitest';

import { TRACE_COLOR } from '../../trace';
import { TimeMeasureLayer } from './time-measure-layer';

import type { Layer } from '@deck.gl/core';
import type { LineLayer, TextLayer } from '@deck.gl/layers';

/** Returns one rendered sublayer by its local id suffix. */
function getSubLayer(layers: Layer[], idSuffix: string): Layer {
  const matchingLayers = layers.filter(
    (candidate) => candidate.id === idSuffix || candidate.id.endsWith(`-${idSuffix}`),
  );
  if (matchingLayers.length !== 1) {
    throw new Error(
      `Expected exactly one time-measure sublayer for ${idSuffix}; found ${matchingLayers.length}`,
    );
  }
  return matchingLayers[0]!;
}

describe('TimeMeasureLayer', () => {
  it('highlights a hovered boundary without adding pickable interaction overlays', () => {
    const activeBoundaryColor = [10, 20, 30, 255] as const;
    const layer = new TimeMeasureLayer({
      id: 'test-time-measure',
      activeBoundaryColor,
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 250 },
      selectionState: {
        phase: 'selected',
        cursorTimeMs: null,
        draftStartTimeMs: null,
        hoveredBoundary: 'start',
        adjustingBoundary: null,
      },
      yMin: 10,
      yMax: 90,
    });

    const layers = layer.renderLayers();
    const activeBoundary = getSubLayer(layers, 'time-measure-active-boundary') as LineLayer;
    const completedBoundary = getSubLayer(layers, 'time-delta') as LineLayer;

    expect(layers.every((candidate) => candidate.props.pickable === false)).toBe(true);
    expect(layers.some((candidate) => candidate.id.includes('resize-handles'))).toBe(false);
    expect(completedBoundary.props.getWidth).toBe(2);
    expect(completedBoundary.props.data).toEqual([
      { sourcePosition: [100, 10], targetPosition: [100, 90] },
      { sourcePosition: [250, 10], targetPosition: [250, 90] },
    ]);
    expect(activeBoundary.props.getWidth).toBe(3);
    expect(activeBoundary.props.getColor).toBe(activeBoundaryColor);
    expect(activeBoundary.props.data).toEqual([
      { sourcePosition: [100, 10], targetPosition: [100, 90] },
    ]);
  });

  it('keeps the legacy public layer constructor and interaction contract valid', () => {
    const layer = new TimeMeasureLayer({
      id: 'test-time-measure',
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 250 },
      selectionState: {
        phase: 'selected',
        cursorTimeMs: null,
        draftStartTimeMs: null,
      },
    });

    const layers = layer.renderLayers();
    const activeBoundary = getSubLayer(layers, 'time-measure-active-boundary') as LineLayer;
    const completedBoundary = getSubLayer(layers, 'time-delta') as LineLayer;

    expect(layer.props.activeBoundaryColor).toEqual(TRACE_COLOR.RESIZE_FOCUS);
    expect(activeBoundary.props.visible).toBe(false);
    expect(completedBoundary.props.visible).toBe(true);
    expect(completedBoundary.props.data).toEqual([
      { sourcePosition: [100, 0], targetPosition: [100, 100] },
      { sourcePosition: [250, 0], targetPosition: [250, 100] },
    ]);
  });

  it('renders duration header geometry and labels using public deck.gl layers', () => {
    const boundaryColor = [10, 20, 30, 255] as const;
    const layer = new TimeMeasureLayer({
      id: 'test-time-measure',
      boundaryColor,
      fontFamily: 'measurement-font',
      fontSize: 15,
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 250 },
    });

    const layers = layer.renderLayers();
    const headerTicks = getSubLayer(layers, 'time-delta-header-side-bars') as LineLayer;
    const headerConnector = getSubLayer(layers, 'time-delta-header-connector') as LineLayer;
    const headerLabel = getSubLayer(layers, 'time-delta-header-label') as TextLayer;

    expect(headerTicks.props.visible).toBe(true);
    expect(headerTicks.props.getWidth).toBe(2);
    expect(headerTicks.props.getColor).toBe(boundaryColor);
    expect(headerTicks.props.data).toEqual([
      { sourcePosition: [100, 0], targetPosition: [100, -7] },
      { sourcePosition: [250, 0], targetPosition: [250, -7] },
    ]);
    expect(headerConnector.props.getWidth).toBe(1);
    expect(headerConnector.props.data).toEqual([
      { sourcePosition: [100, -7], targetPosition: [250, -7] },
    ]);
    expect(headerLabel.props.fontFamily).toBe('measurement-font');
    expect(headerLabel.props.getSize).toBe(15);
    expect(headerLabel.props.getColor).toBe(boundaryColor);
    expect(headerLabel.props.getBackgroundColor).toEqual([245, 235, 225, 255]);
    expect(headerLabel.props.data).toEqual([{ position: [175, -10], text: '150ms' }]);
  });

  it.each([
    [31, 41, 55, 255],
    [226, 232, 240, 255],
  ] as const)('keeps the value black on yellow with boundary color %j', (...boundaryColor) => {
    const layer = new TimeMeasureLayer({
      id: 'themed-measurement',
      boundaryColor,
      labelColor: [0, 0, 0, 255],
      labelBackgroundColor: [250, 204, 21, 255],
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 250 },
    });
    const layers = layer.renderLayers();
    const label = getSubLayer(layers, 'time-delta-header-label') as TextLayer;
    expect(label.props.getColor).toEqual([0, 0, 0, 255]);
    expect(label.props.getBackgroundColor).toEqual([250, 204, 21, 255]);
    expect((getSubLayer(layers, 'time-delta') as LineLayer).props.getColor).toBe(boundaryColor);
  });

  it('moves the highlighted boundary and duration header with the live adjustment cursor', () => {
    const layer = new TimeMeasureLayer({
      id: 'test-time-measure',
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 250 },
      selectionState: {
        phase: 'selecting-end',
        cursorTimeMs: 175,
        draftStartTimeMs: 250,
        hoveredBoundary: 'start',
        adjustingBoundary: 'start',
      },
      yMin: 10,
      yMax: 90,
    });

    const layers = layer.renderLayers();
    const activeBoundary = getSubLayer(layers, 'time-measure-active-boundary') as LineLayer;
    const deltaHeader = getSubLayer(layers, 'time-delta-header-side-bars') as LineLayer;
    const headerLabel = getSubLayer(layers, 'time-delta-header-label') as TextLayer;
    const completedBoundary = getSubLayer(layers, 'time-delta') as LineLayer;

    expect(activeBoundary.props.data).toEqual([
      { sourcePosition: [175, 10], targetPosition: [175, 90] },
    ]);
    expect(deltaHeader.props.data).toEqual([
      { sourcePosition: [175, 0], targetPosition: [175, -7] },
      { sourcePosition: [250, 0], targetPosition: [250, -7] },
    ]);
    expect(headerLabel.props.data).toEqual([{ position: [212.5, -10], text: '75ms' }]);
    expect(completedBoundary.props.visible).toBe(false);
  });

  it('preserves committed geometry and accessors across repeated renders and drag updates', () => {
    const initialLayer = new TimeMeasureLayer({
      id: 'test-time-measure',
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 250 },
      selectionState: {
        phase: 'selected',
        cursorTimeMs: null,
        draftStartTimeMs: null,
      },
    });

    const initialLayers = initialLayer.renderLayers();
    const initialBoundary = getSubLayer(initialLayers, 'time-delta') as LineLayer;
    const initialHeader = getSubLayer(initialLayers, 'time-delta-header-side-bars') as LineLayer;
    const repeatedBoundary = getSubLayer(initialLayer.renderLayers(), 'time-delta') as LineLayer;

    expect(repeatedBoundary.props.data).toBe(initialBoundary.props.data);
    expect(repeatedBoundary.props.getSourcePosition).toBe(initialBoundary.props.getSourcePosition);
    expect(repeatedBoundary.props.getTargetPosition).toBe(initialBoundary.props.getTargetPosition);

    const hoveredLayer = new TimeMeasureLayer({
      id: 'test-time-measure',
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 250 },
      selectionState: {
        phase: 'selected',
        cursorTimeMs: null,
        draftStartTimeMs: null,
        hoveredBoundary: 'start',
      },
    });
    hoveredLayer.state = initialLayer.state;
    hoveredLayer.updateState({
      props: hoveredLayer.props,
      oldProps: initialLayer.props,
    } as never);

    const hoveredLayers = hoveredLayer.renderLayers();
    const hoveredBoundary = getSubLayer(hoveredLayers, 'time-delta') as LineLayer;
    const hoveredHeader = getSubLayer(hoveredLayers, 'time-delta-header-side-bars') as LineLayer;

    expect(hoveredBoundary.props.data).toBe(initialBoundary.props.data);
    expect(hoveredHeader.props.data).toBe(initialHeader.props.data);

    const adjustingLayer = new TimeMeasureLayer({
      id: 'test-time-measure',
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 250 },
      selectionState: {
        phase: 'selecting-end',
        cursorTimeMs: 175,
        draftStartTimeMs: 250,
        adjustingBoundary: 'start',
      },
    });
    adjustingLayer.state = hoveredLayer.state;
    adjustingLayer.updateState({
      props: adjustingLayer.props,
      oldProps: hoveredLayer.props,
    } as never);

    const adjustingBoundary = getSubLayer(adjustingLayer.renderLayers(), 'time-delta') as LineLayer;

    expect(adjustingBoundary.props.data).toBe(initialBoundary.props.data);
    expect(adjustingBoundary.props.visible).toBe(false);
  });

  it('hides duration header and committed boundaries for a zero-length range', () => {
    const layer = new TimeMeasureLayer({
      id: 'test-time-measure',
      timeMeasureRange: { startTimeMs: 100, endTimeMs: 100 },
    });

    const layers = layer.renderLayers();

    expect(getSubLayer(layers, 'time-delta-header-side-bars').props.visible).toBe(false);
    expect(getSubLayer(layers, 'time-delta-header-connector').props.visible).toBe(false);
    expect(getSubLayer(layers, 'time-delta-header-label').props.visible).toBe(false);
    expect(getSubLayer(layers, 'time-delta').props.visible).toBe(false);
  });
});

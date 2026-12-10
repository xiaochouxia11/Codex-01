import { TextLayer } from '@deck.gl/layers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceDeferredTextLayer } from './trace-deferred-text-layer';

import type { UpdateParameters } from '@deck.gl/core';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TraceDeferredTextLayer', () => {
  it.each([
    { description: 'hidden populated labels', data: [{ text: 'not visible' }], visible: false },
    { description: 'visible empty labels', data: [], visible: true },
    { description: 'hidden empty labels', data: [], visible: false },
  ])('does not create an atlas or icon child for $description', ({ data, visible }) => {
    const createCanvas = vi.spyOn(document, 'createElement');
    const layer = initializeTraceDeferredTextLayer({ data, visible });

    updateTraceDeferredTextLayer(layer, {
      oldProps: layer.props,
      changeFlags: { dataChanged: 'init' },
    });

    expect(layer).toBeInstanceOf(TextLayer);
    expect(layer.state.fontAtlasManager.atlas).toBeUndefined();
    expect(layer.renderLayers()).toEqual([]);
    expect(createCanvas).not.toHaveBeenCalledWith('canvas');
  });

  it('initializes the exact stock text state the first time hidden labels become visible', () => {
    mockTraceDeferredFontCanvas();
    const createCanvas = vi.spyOn(document, 'createElement');
    const layer = initializeTraceDeferredTextLayer({ data: [{ text: 'ready' }], visible: false });
    const hiddenProps = layer.props;

    updateTraceDeferredTextLayer(layer, {
      oldProps: hiddenProps,
      changeFlags: { dataChanged: 'init' },
    });

    const visibleProps = new TraceDeferredTextLayer<{ text: string }>({
      id: layer.id,
      data: [{ text: 'ready' }],
      fontFamily: 'trace-deferred-first-visible-test',
      visible: true,
    }).props;
    Object.defineProperty(layer, 'props', { configurable: true, value: visibleProps });

    updateTraceDeferredTextLayer(layer, {
      oldProps: hiddenProps,
      changeFlags: { dataChanged: false },
    });

    expect(createCanvas).toHaveBeenCalledOnce();
    expect(layer.state.fontAtlasManager.atlas).toMatchObject({ width: 1024 });
    expect(layer.state.numInstances).toBe(5);
    expect(layer.state.startIndices).toEqual([0, 5]);
    expect(layer.renderLayers().filter(Boolean)).toHaveLength(1);
  });

  it('retains the activated atlas when labels become empty again', () => {
    mockTraceDeferredFontCanvas();
    const createCanvas = vi.spyOn(document, 'createElement');
    const layer = initializeTraceDeferredTextLayer({
      data: [{ text: 'ready' }],
      fontFamily: 'trace-deferred-retained-atlas-test',
      visible: true,
    });

    updateTraceDeferredTextLayer(layer, {
      oldProps: layer.props,
      changeFlags: { dataChanged: 'init' },
    });
    const activatedAtlas = layer.state.fontAtlasManager.atlas;
    const visibleProps = layer.props;
    const hiddenProps = new TraceDeferredTextLayer<{ text: string }>({
      id: layer.id,
      data: [],
      fontFamily: 'trace-deferred-retained-atlas-test',
      visible: false,
    }).props;
    Object.defineProperty(layer, 'props', { configurable: true, value: hiddenProps });

    updateTraceDeferredTextLayer(layer, {
      oldProps: visibleProps,
      changeFlags: { dataChanged: 'hidden again' },
    });

    expect(createCanvas).toHaveBeenCalledOnce();
    expect(layer.state.fontAtlasManager.atlas).toBe(activatedAtlas);
    expect(layer.state.numInstances).toBe(0);
    expect(layer.renderLayers().filter(Boolean)).toHaveLength(1);
  });
});

/** Initializes one text layer without requiring a browser GPU or a complete deck lifecycle. */
function initializeTraceDeferredTextLayer(params: {
  /** Label rows owned by the synthetic stock text layer. */
  readonly data: { text: string }[];
  /** Optional unique font family that isolates deck's existing bounded atlas cache. */
  readonly fontFamily?: string;
  /** Whether the synthetic layer is visible to deck.gl. */
  readonly visible: boolean;
}): TraceDeferredTextLayer<{ text: string }> {
  const layer = new TraceDeferredTextLayer<{ text: string }>({
    id: 'trace-deferred-text-lifecycle',
    data: params.data,
    ...(params.fontFamily ? { fontFamily: params.fontFamily } : {}),
    visible: params.visible,
  });
  layer.initializeState();
  vi.spyOn(layer, 'setState').mockImplementation((nextState) => {
    Object.assign(layer.state, nextState);
  });
  return layer;
}

/** Advances the small subset of deck change flags consumed by the stock text lifecycle. */
function updateTraceDeferredTextLayer(
  layer: TraceDeferredTextLayer<{ text: string }>,
  params: {
    /** Previous resolved layer properties supplied by deck.gl state transfer. */
    readonly oldProps: TraceDeferredTextLayer<{ text: string }>['props'];
    /** Whether deck marked the text source dirty before this lifecycle transition. */
    readonly changeFlags: { readonly dataChanged: string | false };
  },
): void {
  layer.updateState({
    props: layer.props,
    oldProps: params.oldProps,
    changeFlags: {
      ...params.changeFlags,
      updateTriggersChanged: false,
    },
  } as UpdateParameters<typeof layer>);
}

/** Provides the canvas measurements used by deck.gl's ordinary bitmap font renderer. */
function mockTraceDeferredFontCanvas(): void {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return {
      canvas: this,
      fillText: vi.fn(),
      getImageData: () => ({
        data: new Uint8ClampedArray(this.width * this.height * 4),
        height: this.height,
        width: this.width,
      }),
      measureText: () => ({
        width: 32,
        actualBoundingBoxAscent: 48,
        actualBoundingBoxDescent: 16,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: 32,
        fontBoundingBoxAscent: 48,
        fontBoundingBoxDescent: 16,
      }),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
  });
}

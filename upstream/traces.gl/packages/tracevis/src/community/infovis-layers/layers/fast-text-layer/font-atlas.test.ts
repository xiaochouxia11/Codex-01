import * as upstream from '@deck.gl-community/infovis-layers';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import * as atlas from './font-atlas';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('published FastText font atlas compatibility', () => {
  it('re-exports the same public functions, manager, defaults, and types', () => {
    expect(Object.keys(atlas).sort()).toEqual([
      'DEFAULT_FAST_TEXT_FONT_SETTINGS',
      'FastTextFontAtlasManager',
      'buildFastTextCharacterMapping',
      'createFastTextFontAtlas',
    ]);
    expect(atlas.buildFastTextCharacterMapping).toBe(upstream.buildFastTextCharacterMapping);
    expect(atlas.createFastTextFontAtlas).toBe(upstream.createFastTextFontAtlas);
    expect(atlas.DEFAULT_FAST_TEXT_FONT_SETTINGS).toBe(upstream.DEFAULT_FAST_TEXT_FONT_SETTINGS);
    expect(atlas.FastTextFontAtlasManager).toBe(upstream.FastTextFontAtlasManager);
    expectTypeOf<atlas.FastTextCharacter>().toEqualTypeOf<upstream.FastTextCharacter>();
    expectTypeOf<atlas.FastTextCharacterMapping>().toEqualTypeOf<upstream.FastTextCharacterMapping>();
    expectTypeOf<atlas.FastTextFontAtlas>().toEqualTypeOf<upstream.FastTextFontAtlas>();
    expectTypeOf<atlas.FastTextFontSettings>().toEqualTypeOf<upstream.FastTextFontSettings>();
  });

  it('keeps the existing font defaults and printable ASCII character set', () => {
    const { characterSet, ...settings } = atlas.DEFAULT_FAST_TEXT_FONT_SETTINGS;
    expect(settings).toEqual({
      fontFamily: 'Monaco, monospace',
      fontWeight: 'normal',
      fontSize: 64,
      buffer: 4,
      sdf: true,
      cutoff: 0.25,
      radius: 12,
      smoothing: 0.1,
    });
    expect(Array.from(characterSet)).toEqual(
      Array.from({ length: 96 }, (_, index) => String.fromCharCode(index + 32)),
    );
  });

  it('packs complete Unicode characters with padding, row wrapping, and exact advances', () => {
    const measurements = {
      A: { advance: 7, width: 6, ascent: 8, descent: 2 },
      '😀': { advance: 12, width: 11, ascent: 9, descent: 3 },
      B: { advance: 6, width: 5, ascent: 8, descent: 2 },
    };
    const measureText = vi.fn((character: string) => {
      const measurement = measurements[character as keyof typeof measurements];
      if (!measurement) throw new Error('Unexpected character');
      return measurement;
    });
    const result = atlas.buildFastTextCharacterMapping({
      characterSet: new Set(['A', '😀', 'B']),
      measureText,
      buffer: 2,
      maxCanvasWidth: 24,
    });

    expect(result).toEqual({
      mapping: {
        A: { x: 2, y: 2, width: 6, height: 10, advance: 7, anchorX: 3, anchorY: 8 },
        '😀': { x: 2, y: 16, width: 11, height: 12, advance: 12, anchorX: 5.5, anchorY: 9 },
        B: { x: 17, y: 16, width: 5, height: 10, advance: 6, anchorX: 2.5, anchorY: 8 },
      },
      canvasHeight: 32,
    });
    expect(measureText.mock.calls).toEqual([['A'], ['😀'], ['B']]);
    expect(
      atlas.buildFastTextCharacterMapping({
        characterSet: new Set(),
        measureText,
        buffer: 2,
        maxCanvasWidth: 24,
      }),
    ).toEqual({ mapping: {}, canvasHeight: 1 });
  });

  it('keeps atlas creation lazy and reuses only unchanged rasterization settings', () => {
    const { contexts, getContext } = mockCanvasContexts();
    const manager = new atlas.FastTextFontAtlasManager();
    expect(manager.atlas).toBeUndefined();
    expect(manager.mapping).toBeUndefined();
    expect(getContext).not.toHaveBeenCalled();

    expect(manager.setProps({ characterSet: 'A😀A', fontSize: 12, buffer: 1, sdf: false })).toBe(
      true,
    );
    const initialAtlas = manager.atlas;
    expect(initialAtlas).toBeDefined();
    expect(manager.mapping).toBe(initialAtlas?.mapping);
    expect(Object.keys(manager.mapping!)).toEqual(['A', '😀']);
    expect(contexts[0].fillText.mock.calls.map(([character]) => character)).toEqual(['A', '😀']);
    expect(manager.setProps()).toBe(false);
    expect(manager.setProps({ characterSet: new Set(['😀', 'A']), smoothing: 0.2 })).toBe(false);
    expect(manager.atlas).toBe(initialAtlas);
    expect(manager.props.smoothing).toBe(0.2);
    expect(getContext).toHaveBeenCalledTimes(1);

    expect(manager.setProps({ fontSize: 18 })).toBe(true);
    const resizedAtlas = manager.atlas;
    expect(resizedAtlas).not.toBe(initialAtlas);
    expect(contexts[1].font).toBe('normal 18px Monaco, monospace');
    expect(manager.setProps({ characterSet: ['A', '😀', '中'] })).toBe(true);
    expect(manager.atlas).not.toBe(resizedAtlas);
    expect(Object.keys(manager.mapping!)).toEqual(['A', '😀', '中']);

    const independentManager = new atlas.FastTextFontAtlasManager();
    expect(independentManager.setProps(manager.props)).toBe(true);
    expect(independentManager.atlas).not.toBe(manager.atlas);
    expect(getContext).toHaveBeenCalledTimes(4);
  });

  it('keeps default SDF rasterization and complete Unicode glyphs', () => {
    const { contexts, getContext } = mockCanvasContexts();
    const result = atlas.createFastTextFontAtlas({
      characterSet: 'A😀A',
      fontSize: 12,
      buffer: 2,
      radius: 4,
    });

    expect(result.width).toBe(1024);
    expect(result.height).toBe(16);
    expect(result.baselineOffset).toBe(3);
    expect(Object.keys(result.mapping)).toEqual(['A', '😀']);
    expect(result.mapping['😀']?.advance).toBe(12);
    expect(getContext).toHaveBeenCalledTimes(2);
    expect(getContext).toHaveBeenCalledWith('2d', { willReadFrequently: true });
    expect(result.data).toBe(contexts[0].canvas);
    expect(contexts[0].fillText).not.toHaveBeenCalled();
    expect(contexts[1].fillText.mock.calls.map(([character]) => character)).toEqual(['A', '😀']);
    expect(contexts[0].putImageData).toHaveBeenCalledTimes(2);
    const [image] = contexts[0].putImageData.mock.calls[0];
    const alpha = image.data.filter((_, index) => index % 4 === 3);
    expect(alpha.some((value) => value > 0)).toBe(true);
    expect(alpha.some((value) => value < 255)).toBe(true);
    expect(image.data.filter((_, index) => index % 4 !== 3).every((value) => value === 0)).toBe(
      true,
    );
  });

  it('preserves the explicit error when document is unavailable', () => {
    vi.stubGlobal('document', undefined);
    expect(() => atlas.createFastTextFontAtlas()).toThrow(
      'FastTextLayer font atlas generation requires document.createElement',
    );
  });

  it('preserves the explicit error when a 2D canvas context is unavailable', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(() => atlas.createFastTextFontAtlas()).toThrow(
      'FastTextLayer font atlas generation requires a 2D canvas context',
    );
  });
});

/** Provide the canvas operations used by bitmap and SDF atlas generation. */
function mockCanvasContexts() {
  const contexts: ReturnType<typeof createCanvasContext>[] = [];
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
  getContext.mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
    if (contextId !== '2d') return null;
    const existing = contexts.find((context) => context.canvas === this);
    const context = existing ?? createCanvasContext(this);
    if (!existing) contexts.push(context);
    return context as unknown as CanvasRenderingContext2D;
  });
  return { contexts, getContext };
}

/** Make deterministic metrics and an antialiased glyph mask for one real canvas element. */
function createCanvasContext(canvas: HTMLCanvasElement) {
  return {
    canvas,
    font: '10px sans-serif',
    fillStyle: '#000',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    measureText: vi.fn(function (this: { font: string }, text: string) {
      const fontSize = Number(this.font.match(/(\d+)px/)?.[1] ?? 10);
      const width = Array.from(text).reduce(
        (sum, character) => sum + (character.codePointAt(0)! > 255 ? fontSize : (fontSize * 2) / 3),
        0,
      );
      return {
        width,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: width,
        actualBoundingBoxAscent: fontSize * 0.75,
        actualBoundingBoxDescent: fontSize * 0.25,
        fontBoundingBoxAscent: fontSize * 0.75,
        fontBoundingBoxDescent: fontSize * 0.25,
      };
    }),
    fillText: vi.fn((_text: string, _x: number, _y: number) => {}),
    clearRect: vi.fn((_x: number, _y: number, _width: number, _height: number) => {}),
    createImageData: vi.fn(createImageData),
    putImageData: vi.fn((_image: ImageData, ..._coordinates: number[]) => {}),
    getImageData: vi.fn((_x: number, _y: number, width: number, height: number) => {
      const image = createImageData(width, height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1;
          image.data[4 * (y * width + x) + 3] = edge ? 128 : 255;
        }
      }
      return image;
    }),
  };
}

/** Supply the ImageData fields consumed by atlas code without requiring native rasterization. */
function createImageData(width: number, height: number): ImageData {
  return { data: new Uint8ClampedArray(width * height * 4), width, height, colorSpace: 'srgb' };
}

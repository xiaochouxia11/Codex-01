import * as upstream from '@deck.gl-community/infovis-layers';
import * as arrow from 'apache-arrow';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { getArrowUtf8ColumnSource } from '../../utils/utf8-string-view';
import {
  buildFastTextGlyphData,
  buildFastTextUtf8ColumnSource,
  collectFastTextCharacterSet,
  FAST_TEXT_GLYPH_VERTEX_BYTE_STRIDE,
  updateFastTextDynamicGlyphAttributes,
} from './fast-text-layout';
import { DEFAULT_FAST_TEXT_FONT_SETTINGS } from './font-atlas';

import type {
  CollectFastTextCharacterSetProps,
  FastTextDynamicGlyphUpdateStats,
  UpdateFastTextDynamicGlyphAttributesProps,
} from './fast-text-layout';
import type { FastTextCharacterMapping } from './font-atlas';
import type { Position } from '@deck.gl/core';

type TestDatum = {
  readonly text: string;
  readonly position: Position;
};

const TEST_MAPPING: FastTextCharacterMapping = {
  A: {
    x: 0,
    y: 0,
    width: 10,
    height: 20,
    anchorX: 5,
    anchorY: 15,
    advance: 12,
  },
  B: {
    x: 10,
    y: 0,
    width: 8,
    height: 20,
    anchorX: 4,
    anchorY: 15,
    advance: 9,
  },
};

describe('FastTextLayer glyph expansion', () => {
  it('forwards only dictionary-independent public helpers and their types', () => {
    expect(collectFastTextCharacterSet).toBe(upstream.collectFastTextCharacterSet);
    expect(updateFastTextDynamicGlyphAttributes).toBe(
      upstream.updateFastTextDynamicGlyphAttributes,
    );
    expect(buildFastTextGlyphData).not.toBe(upstream.buildFastTextGlyphData);
    expect(buildFastTextUtf8ColumnSource).not.toBe(upstream.buildFastTextUtf8ColumnSource);
    expectTypeOf<CollectFastTextCharacterSetProps<TestDatum>>().toEqualTypeOf<
      upstream.CollectFastTextCharacterSetProps<TestDatum>
    >();
    expectTypeOf<FastTextDynamicGlyphUpdateStats>().toEqualTypeOf<upstream.FastTextDynamicGlyphUpdateStats>();
    expectTypeOf<UpdateFastTextDynamicGlyphAttributesProps<TestDatum>>().toEqualTypeOf<
      upstream.UpdateFastTextDynamicGlyphAttributesProps<TestDatum>
    >();
  });

  it('uses SDF atlas generation by default', () => {
    expect(DEFAULT_FAST_TEXT_FONT_SETTINGS.sdf).toBe(true);
  });

  it('builds packed glyph attributes for single-line labels', () => {
    const glyphData = buildFastTextGlyphData({
      data: [{ text: 'AB', position: [1, 2, 3] }] satisfies TestDatum[],
      getText: (datum) => datum.text,
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [10, 20, 30, 200],
      textAnchor: 'start',
      alignmentBaseline: 'top',
      getClipRect: [0, -1, 10, 2],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });

    expect(glyphData.length).toBe(2);
    expect(Array.from(glyphData.startIndices)).toEqual([0, 2]);
    expect(Array.from(glyphData.attributes.instancePositions)).toEqual([1, 2, 1, 2]);
    expect(readGlyphOffsets(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 12, 0,
    ]);
    expect(readGlyphFrames(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 10, 20, 10, 0, 8, 20,
    ]);
    expect(readGlyphClipRects(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, -1, 10, 2, 0, -1, 10, 2,
    ]);
    expect(readGlyphColors(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      10, 20, 30, 200, 10, 20, 30, 200,
    ]);
  });

  it('keeps positive fractional clip dimensions visible after int16 packing', () => {
    const glyphData = buildFastTextGlyphData({
      data: [{ text: 'A', position: [1, 2, 3] }] satisfies TestDatum[],
      getText: (datum) => datum.text,
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [10, 20, 30, 200],
      textAnchor: 'start',
      alignmentBaseline: 'top',
      getClipRect: [0, -1, 0.25, 0.25],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });

    expect(readGlyphClipRects(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, -1, 1, 1,
    ]);
  });

  it('applies horizontal and vertical alignment in atlas pixels', () => {
    const glyphData = buildFastTextGlyphData({
      data: [{ text: 'AB', position: [0, 0] }] satisfies TestDatum[],
      getText: (datum) => datum.text,
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [0, 0, 0, 255],
      textAnchor: 'middle',
      alignmentBaseline: 'center',
      getClipRect: [0, 0, -1, -1],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });

    expect(readGlyphOffsets(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      -10, -10, 2, -10,
    ]);
  });

  it('advances missing characters with zero-size glyph records', () => {
    const glyphData = buildFastTextGlyphData({
      data: [{ text: 'A?B', position: [0, 0] }] satisfies TestDatum[],
      getText: (datum) => datum.text,
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [0, 0, 0, 255],
      textAnchor: 'start',
      alignmentBaseline: 'top',
      getClipRect: [0, 0, -1, -1],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });

    expect(glyphData.length).toBe(3);
    expect(readGlyphOffsets(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 12, 15, 44, 0,
    ]);
    expect(readGlyphFrames(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 10, 20, 0, 0, 0, 0, 10, 0, 8, 20,
    ]);
    expect(Array.from(glyphData.characterSet).sort()).toEqual(['?', 'A', 'B']);
  });

  it('builds glyphs from a UTF-8 column without calling getText', () => {
    const column = buildFastTextUtf8ColumnSource(arrow.vectorFromArray(['AB'], new arrow.Utf8()));
    if (!column) {
      throw new Error('Expected test Utf8 column to expose direct buffers');
    }

    const glyphData = buildFastTextGlyphData({
      data: [{ position: [1, 2, 3] }] satisfies Pick<TestDatum, 'position'>[],
      textUtf8Column: column,
      getTextUtf8Row: 0,
      getText: () => {
        throw new Error('getText should not be called for UTF-8 column mode');
      },
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [10, 20, 30, 200],
      textAnchor: 'start',
      alignmentBaseline: 'top',
      getClipRect: [0, -1, 10, 2],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });

    expect(glyphData.length).toBe(2);
    expect(readGlyphOffsets(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 12, 0,
    ]);
    expect(readGlyphFrames(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 10, 20, 10, 0, 8, 20,
    ]);
    expect(Array.from(glyphData.characterSet)).toEqual([]);
  });

  it('builds glyphs from a reused UTF-8 view without calling getText', () => {
    const bytes = new Uint8Array([65, 66]);
    const glyphData = buildFastTextGlyphData({
      data: [{ position: [1, 2, 3] }] satisfies Pick<TestDatum, 'position'>[],
      getTextUtf8: (_datum, out) => {
        out.data = bytes;
        out.start = 0;
        out.end = bytes.length;
        return true;
      },
      getText: () => {
        throw new Error('getText should not be called for UTF-8 view mode');
      },
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [10, 20, 30, 200],
      textAnchor: 'start',
      alignmentBaseline: 'top',
      getClipRect: [0, -1, 10, 2],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });

    expect(glyphData.length).toBe(2);
    expect(readGlyphOffsets(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 12, 0,
    ]);
    expect(Array.from(glyphData.characterSet)).toEqual([]);
  });

  it('keeps dictionary-backed glyph layout local and resolves dictionary indices', () => {
    const column = arrow.vectorFromArray(
      ['B', 'A', 'B'],
      new arrow.Dictionary(new arrow.Utf8(), new arrow.Uint8()),
    );
    column.get = () => {
      throw new Error('Dictionary glyph layout must not decode Arrow rows.');
    };
    const source = getArrowUtf8ColumnSource(column);
    expect(source).not.toBeNull();
    expect(source?.chunks[0].dictionaryIndices).toBeDefined();

    const glyphData = buildFastTextGlyphData({
      data: [{ position: [0, 0] }, { position: [1, 1] }, { position: [2, 2] }] satisfies Pick<
        TestDatum,
        'position'
      >[],
      textUtf8Column: source,
      getText: () => {
        throw new Error('Dictionary glyph layout must use the local byte-view reader.');
      },
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [10, 20, 30, 200],
      textAnchor: 'start',
      alignmentBaseline: 'top',
      getClipRect: [0, -1, 10, 2],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });

    expect(glyphData.length).toBe(3);
    expect(Array.from(glyphData.startIndices)).toEqual([0, 1, 2, 3]);
    expect(readGlyphFrames(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      10, 0, 8, 20, 0, 0, 10, 20, 10, 0, 8, 20,
    ]);
  });

  it('does not treat newline bytes specially in single-line UTF-8 column mode', () => {
    const column = buildFastTextUtf8ColumnSource(arrow.vectorFromArray(['A\nB'], new arrow.Utf8()));
    if (!column) {
      throw new Error('Expected test Utf8 column to expose direct buffers');
    }

    const glyphData = buildFastTextGlyphData({
      data: [{ position: [0, 0] }] satisfies Pick<TestDatum, 'position'>[],
      textUtf8Column: column,
      getTextUtf8Row: 0,
      getText: () => {
        throw new Error('getText should not be called for UTF-8 column mode');
      },
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [0, 0, 0, 255],
      textAnchor: 'start',
      alignmentBaseline: 'top',
      getClipRect: [0, 0, -1, -1],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });

    expect(glyphData.length).toBe(3);
    expect(readGlyphOffsets(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 12, 15, 44, 0,
    ]);
  });

  it('collects characters for auto atlas generation without newline entries', () => {
    const characterSet = collectFastTextCharacterSet({
      data: [{ text: 'A\nB' }],
      getText: (datum) => datum.text,
    });

    expect(Array.from(characterSet).sort()).toEqual(['A', 'B']);
  });

  it('collects complete Unicode characters from callbacks and constant text accessors', () => {
    expect(
      Array.from(
        collectFastTextCharacterSet({
          data: [{ text: 'β😀\nβ' }, { text: 'e\u0301' }],
          getText: (datum) => datum.text,
        }),
      ),
    ).toEqual(['β', '😀', 'e', '\u0301']);
    expect(Array.from(collectFastTextCharacterSet({ data: [0, 1], getText: 'A\n😀' }))).toEqual([
      'A',
      '😀',
    ]);
    expect(collectFastTextCharacterSet({ data: [], getText: '' }).size).toBe(0);
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 7])(
    'updates only requested dynamic attributes for flag combination %i',
    (flags) => {
      const data = [
        { text: 'AB', position: [1, 2] },
        { text: '', position: [2, 3] },
        { text: 'B', position: [3, 4] },
      ] satisfies TestDatum[];
      const glyphData = buildFastTextGlyphData({
        data,
        getText: (datum) => datum.text,
        singleLine: true,
        getPosition: (datum) => datum.position,
        getColor: [10, 20, 30, 200],
        textAnchor: 'start',
        alignmentBaseline: 'top',
        getClipRect: [0, -1, 10, 2],
        mapping: TEST_MAPPING,
        baselineOffset: 5,
        fontSize: 20,
        lineHeight: 1,
      });
      const attributes = glyphData.attributes;
      const startIndices = glyphData.startIndices;
      const previousGlyphData = new Uint8Array(attributes.instanceGlyphData);
      const positions = attributes.instancePositions;
      const getPosition = vi.fn((): Position => [5, 6]);
      const getColor = vi.fn(() => [-10, 100.4, 300] as const);
      const getClipRect = vi.fn(() => [3, -2, 0.25, -1] as const);
      const updatePositions = Boolean(flags & 1);
      const updateColors = Boolean(flags & 2);
      const updateClipRects = Boolean(flags & 4);

      const stats = updateFastTextDynamicGlyphAttributes({
        data,
        glyphData,
        getPosition,
        getColor,
        getClipRect,
        updatePositions,
        updateColors,
        updateClipRects,
      });

      expect(glyphData.attributes).toBe(attributes);
      expect(attributes.instancePositions).toBe(positions);
      expect(glyphData.startIndices).toBe(startIndices);
      expect(stats.rowCount).toBe(3);
      expect(stats.glyphCount).toBe(3);
      expect(stats.attributeByteLength).toBe(glyphData.byteLength);
      expect(getPosition).toHaveBeenCalledTimes(updatePositions ? 2 : 0);
      expect(getColor).toHaveBeenCalledTimes(updateColors ? 2 : 0);
      expect(getClipRect).toHaveBeenCalledTimes(updateClipRects ? 2 : 0);
      expect(Array.from(attributes.instancePositions)).toEqual(
        updatePositions ? [5, 6, 5, 6, 5, 6] : [1, 2, 1, 2, 3, 4],
      );
      expect(readGlyphOffsets(attributes.instanceGlyphData, glyphData.length)).toEqual(
        readGlyphOffsets(previousGlyphData, glyphData.length),
      );
      expect(readGlyphFrames(attributes.instanceGlyphData, glyphData.length)).toEqual(
        readGlyphFrames(previousGlyphData, glyphData.length),
      );
      expect(readGlyphColors(attributes.instanceGlyphData, glyphData.length)).toEqual(
        updateColors
          ? [0, 100, 255, 255, 0, 100, 255, 255, 0, 100, 255, 255]
          : [10, 20, 30, 200, 10, 20, 30, 200, 10, 20, 30, 200],
      );
      expect(readGlyphClipRects(attributes.instanceGlyphData, glyphData.length)).toEqual(
        updateClipRects
          ? [3, -2, 1, -1, 3, -2, 1, -1, 3, -2, 1, -1]
          : [0, -1, 10, 2, 0, -1, 10, 2, 0, -1, 10, 2],
      );
    },
  );

  it('rewrites dynamic positions and clip rects without changing glyph layout or colors', () => {
    const glyphData = buildFastTextGlyphData({
      data: [{ text: 'AB', position: [1, 2, 3] }] satisfies TestDatum[],
      getText: (datum) => datum.text,
      singleLine: true,
      getPosition: (datum) => datum.position,
      getColor: [10, 20, 30, 200],
      textAnchor: 'start',
      alignmentBaseline: 'top',
      getClipRect: [0, -1, 10, 2],
      mapping: TEST_MAPPING,
      baselineOffset: 5,
      fontSize: 20,
      lineHeight: 1,
    });
    const previousGlyphData = new Uint8Array(glyphData.attributes.instanceGlyphData);

    const stats = updateFastTextDynamicGlyphAttributes({
      data: [{ text: 'AB', position: [5, 6, 7] }] satisfies TestDatum[],
      glyphData,
      getPosition: (datum) => datum.position,
      getColor: () => {
        throw new Error('getColor should not be called when colors are unchanged');
      },
      getClipRect: [3, -2, 4, 5],
      updatePositions: true,
      updateColors: false,
      updateClipRects: true,
    });

    expect(stats.rowCount).toBe(1);
    expect(stats.glyphCount).toBe(2);
    expect(Array.from(glyphData.attributes.instancePositions)).toEqual([5, 6, 5, 6]);
    expect(readGlyphOffsets(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 12, 0,
    ]);
    expect(readGlyphFrames(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      0, 0, 10, 20, 10, 0, 8, 20,
    ]);
    expect(readGlyphClipRects(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      3, -2, 4, 5, 3, -2, 4, 5,
    ]);
    expect(readGlyphColors(glyphData.attributes.instanceGlyphData, glyphData.length)).toEqual([
      10, 20, 30, 200, 10, 20, 30, 200,
    ]);
    expect(readGlyphOffsets(previousGlyphData, glyphData.length)).toEqual([0, 0, 12, 0]);
  });
});

function readGlyphOffsets(instanceGlyphData: Uint8Array, glyphCount: number): number[] {
  const int16Values = new Int16Array(instanceGlyphData.buffer);
  const offsets: number[] = [];
  for (let glyphIndex = 0; glyphIndex < glyphCount; glyphIndex++) {
    const recordInt16Index =
      (glyphIndex * FAST_TEXT_GLYPH_VERTEX_BYTE_STRIDE) / Int16Array.BYTES_PER_ELEMENT;
    offsets.push(int16Values[recordInt16Index], int16Values[recordInt16Index + 1]);
  }
  return offsets;
}

function readGlyphFrames(instanceGlyphData: Uint8Array, glyphCount: number): number[] {
  const uint16Values = new Uint16Array(instanceGlyphData.buffer);
  const frames: number[] = [];
  for (let glyphIndex = 0; glyphIndex < glyphCount; glyphIndex++) {
    const recordInt16Index =
      (glyphIndex * FAST_TEXT_GLYPH_VERTEX_BYTE_STRIDE) / Int16Array.BYTES_PER_ELEMENT;
    frames.push(
      uint16Values[recordInt16Index + 2],
      uint16Values[recordInt16Index + 3],
      uint16Values[recordInt16Index + 4],
      uint16Values[recordInt16Index + 5],
    );
  }
  return frames;
}

function readGlyphClipRects(instanceGlyphData: Uint8Array, glyphCount: number): number[] {
  const int16Values = new Int16Array(instanceGlyphData.buffer);
  const clipRects: number[] = [];
  for (let glyphIndex = 0; glyphIndex < glyphCount; glyphIndex++) {
    const recordInt16Index =
      (glyphIndex * FAST_TEXT_GLYPH_VERTEX_BYTE_STRIDE) / Int16Array.BYTES_PER_ELEMENT;
    clipRects.push(
      int16Values[recordInt16Index + 6],
      int16Values[recordInt16Index + 7],
      int16Values[recordInt16Index + 8],
      int16Values[recordInt16Index + 9],
    );
  }
  return clipRects;
}

function readGlyphColors(instanceGlyphData: Uint8Array, glyphCount: number): number[] {
  const colors: number[] = [];
  for (let glyphIndex = 0; glyphIndex < glyphCount; glyphIndex++) {
    const recordByteIndex = glyphIndex * FAST_TEXT_GLYPH_VERTEX_BYTE_STRIDE;
    colors.push(
      instanceGlyphData[recordByteIndex + Int16Array.BYTES_PER_ELEMENT * 10],
      instanceGlyphData[recordByteIndex + Int16Array.BYTES_PER_ELEMENT * 10 + 1],
      instanceGlyphData[recordByteIndex + Int16Array.BYTES_PER_ELEMENT * 10 + 2],
      instanceGlyphData[recordByteIndex + Int16Array.BYTES_PER_ELEMENT * 10 + 3],
    );
  }
  return colors;
}

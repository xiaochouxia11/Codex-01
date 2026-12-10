import * as arrow from 'apache-arrow';

import type { Utf8StringView } from '@deck.gl-community/infovis-layers';

export type { Utf8StringView } from '@deck.gl-community/infovis-layers';

/** Plain or dictionary-encoded Arrow vector retaining exact UTF-8 string values. */
export type ArrowUtf8Vector = arrow.Vector<arrow.Utf8 | arrow.Dictionary<arrow.Utf8>>;

/** Integer index buffers accepted by Arrow dictionary-encoded UTF-8 vectors. */
type ArrowUtf8DictionaryIndices =
  Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array;

/** Normalized direct-buffer source for one Arrow Utf8 vector. */
export type Utf8ColumnSource = {
  /** Number of logical rows in the column. */
  readonly rowCount: number;
  /** Direct-buffer chunks that make up the column. */
  readonly chunks: readonly Utf8ColumnSourceChunk[];
  /** Returns whether one logical row is valid. */
  readonly isValid: (rowIndex: number) => boolean;
};

/** One direct-buffer chunk in a normalized Arrow Utf8 column source. */
export type Utf8ColumnSourceChunk = {
  /** Logical row index where this chunk starts. */
  readonly rowOffset: number;
  /** Number of logical rows in this chunk. */
  readonly rowCount: number;
  /** Row offset inside the chunk's value-offset buffer. */
  readonly valueOffsetIndex: number;
  /** UTF-8 value-offset buffer. */
  readonly valueOffsets: Int32Array | Uint32Array;
  /** Contiguous UTF-8 value bytes. */
  readonly values: Uint8Array;
  /** Optional row-aligned dictionary indices into the shared UTF-8 value offsets. */
  readonly dictionaryIndices?: ArrowUtf8DictionaryIndices;
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Encodes one JavaScript string into a reusable UTF-8 byte view.
 *
 * Keep this tiny runtime helper local: the public infovis root also loads graphics shaders,
 * and does not expose a CPU-only subpath usable by headless trace loaders.
 */
export function makeUtf8StringView(value: string): Utf8StringView {
  const data = textEncoder.encode(value);
  return { data, start: 0, end: data.length };
}

/** Returns whether two UTF-8 byte views contain identical encoded text. */
export function utf8StringViewsEqual(left: Utf8StringView, right: Utf8StringView): boolean {
  const leftLength = left.end - left.start;
  const rightLength = right.end - right.start;
  if (leftLength !== rightLength) {
    return false;
  }
  for (let index = 0; index < leftLength; index += 1) {
    if (left.data[left.start + index] !== right.data[right.start + index]) {
      return false;
    }
  }
  return true;
}

/**
 * Builds a direct-buffer source from an Arrow Utf8 vector without copying UTF-8 bytes.
 */
export function getArrowUtf8ColumnSource(utf8Column: ArrowUtf8Vector): Utf8ColumnSource | null {
  const chunks = getArrowUtf8DataChunks(utf8Column);
  if (!chunks || chunks.length === 0) {
    return null;
  }

  const sourceChunks: Utf8ColumnSourceChunk[] = [];
  let rowOffset = 0;
  for (const chunk of chunks) {
    const dictionaryData = getArrowUtf8DictionaryData(chunk);
    const dictionaryIndices = dictionaryData ? getArrowUtf8DictionaryIndices(chunk) : undefined;
    const valueOffsets = dictionaryData?.valueOffsets ?? chunk.valueOffsets;
    const values = dictionaryData?.values ?? chunk.values;
    if (!valueOffsets || !(values instanceof Uint8Array)) {
      return null;
    }
    if (dictionaryData && (!dictionaryIndices || dictionaryIndices.length < chunk.length)) {
      return null;
    }
    sourceChunks.push({
      rowOffset,
      rowCount: chunk.length,
      valueOffsetIndex: 0,
      valueOffsets,
      values,
      ...(dictionaryIndices ? { dictionaryIndices } : {}),
    });
    rowOffset += chunk.length;
  }

  return {
    rowCount: utf8Column.length,
    chunks: sourceChunks,
    isValid: (rowIndex) => utf8Column.isValid(rowIndex),
  };
}

/**
 * Fills a reusable UTF-8 view for one Arrow Utf8 row without decoding the row to a string.
 */
export function getArrowUtf8RowView(
  utf8Column: ArrowUtf8Vector,
  rowIndex: number,
  out: Utf8StringView,
): boolean {
  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= utf8Column.length) {
    return false;
  }
  if (!utf8Column.isValid(rowIndex)) {
    return false;
  }

  const chunks = getArrowUtf8DataChunks(utf8Column);
  if (!chunks || chunks.length === 0) {
    return false;
  }

  let rowOffset = 0;
  for (const chunk of chunks) {
    const chunkEnd = rowOffset + chunk.length;
    if (rowIndex >= rowOffset && rowIndex < chunkEnd) {
      const dictionaryData = getArrowUtf8DictionaryData(chunk);
      if (chunk.type instanceof arrow.Dictionary && !dictionaryData) {
        return fillArrowUtf8DictionaryRowView(chunk, rowIndex - rowOffset, out);
      }
      const dictionaryIndices = dictionaryData ? getArrowUtf8DictionaryIndices(chunk) : undefined;
      const valueOffsets = dictionaryData?.valueOffsets ?? chunk.valueOffsets;
      const values = dictionaryData?.values ?? chunk.values;
      if (!valueOffsets || !(values instanceof Uint8Array)) {
        return false;
      }
      const chunkRow = rowIndex - rowOffset;
      const valueIndex = dictionaryIndices ? dictionaryIndices[chunkRow] : chunkRow;
      return valueIndex !== undefined && valueIndex >= 0
        ? fillUtf8StringView(valueOffsets, values, valueIndex, out)
        : false;
    }
    rowOffset = chunkEnd;
  }

  return false;
}

/**
 * Fills a reusable UTF-8 view for one normalized Utf8 column row.
 */
export function getUtf8ColumnSourceRowView(
  source: Utf8ColumnSource,
  rowIndex: number,
  out: Utf8StringView,
): boolean {
  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= source.rowCount) {
    return false;
  }
  if (!source.isValid(rowIndex)) {
    return false;
  }

  for (const chunk of source.chunks) {
    const chunkEnd = chunk.rowOffset + chunk.rowCount;
    if (rowIndex < chunk.rowOffset || rowIndex >= chunkEnd) {
      continue;
    }

    const chunkRow = rowIndex - chunk.rowOffset;
    const valueIndex = chunk.dictionaryIndices
      ? chunk.dictionaryIndices[chunkRow]
      : chunk.valueOffsetIndex + chunkRow;
    return valueIndex !== undefined && valueIndex >= 0
      ? fillUtf8StringView(chunk.valueOffsets, chunk.values, valueIndex, out)
      : false;
  }

  return false;
}

/**
 * Finds the first row in an Arrow Utf8 column whose bytes equal the requested string view.
 */
export function arrowFindUtf8(
  utf8Column: ArrowUtf8Vector,
  value: Utf8StringView,
  startRow = 0,
): number {
  const normalizedStartRow = Math.max(0, startRow);
  const fastResult = arrowFindUtf8InDataChunks(utf8Column, value, normalizedStartRow);
  if (fastResult !== null) {
    return fastResult;
  }

  const expected = decodeUtf8StringView(value);
  for (let rowIndex = normalizedStartRow; rowIndex < utf8Column.length; rowIndex += 1) {
    if (utf8Column.get(rowIndex) === expected) {
      return rowIndex;
    }
  }
  return -1;
}

type ArrowUtf8DataChunk = {
  /** Number of rows in this Arrow data chunk. */
  readonly length: number;
  /** Row offset inside the chunk's value-offset buffer. */
  readonly offset?: number;
  /** UTF-8 value-offset buffer. */
  readonly valueOffsets?: Int32Array | Uint32Array;
  /** Contiguous UTF-8 value bytes, or integer dictionary indices. */
  readonly values?: ArrowUtf8DictionaryIndices;
  /** Actual Arrow data type used to reject structurally ambiguous dictionary payloads. */
  readonly type?: arrow.DataType;
  /** Dictionary-owned canonical UTF-8 values, when this chunk is dictionary encoded. */
  readonly dictionary?: arrow.Vector<arrow.Utf8>;
};

/**
 * Scans Arrow's contiguous Utf8 buffers directly when the vector exposes them.
 */
function arrowFindUtf8InDataChunks(
  utf8Column: ArrowUtf8Vector,
  value: Utf8StringView,
  startRow: number,
): number | null {
  const chunks = getArrowUtf8DataChunks(utf8Column);
  if (!chunks || chunks.length === 0) {
    return null;
  }

  let globalRowOffset = 0;
  for (const chunk of chunks) {
    const dictionaryData = getArrowUtf8DictionaryData(chunk);
    const dictionaryIndices = dictionaryData ? getArrowUtf8DictionaryIndices(chunk) : undefined;
    const valueOffsets = dictionaryData?.valueOffsets ?? chunk.valueOffsets;
    const values = dictionaryData?.values ?? chunk.values;
    if (!valueOffsets || !(values instanceof Uint8Array)) {
      return null;
    }
    if (dictionaryData && (!dictionaryIndices || dictionaryIndices.length < chunk.length)) {
      return null;
    }

    const chunkStartRow = Math.max(0, startRow - globalRowOffset);
    for (let chunkRow = chunkStartRow; chunkRow < chunk.length; chunkRow += 1) {
      const globalRow = globalRowOffset + chunkRow;
      if (!utf8Column.isValid(globalRow)) {
        continue;
      }

      const valueIndex = dictionaryIndices ? dictionaryIndices[chunkRow] : chunkRow;
      if (valueIndex === undefined || valueIndex < 0) {
        continue;
      }
      const start = valueOffsets[valueIndex];
      const end = valueOffsets[valueIndex + 1];
      if (start !== undefined && end !== undefined && utf8BytesEqual(values, start, end, value)) {
        return globalRow;
      }
    }
    globalRowOffset += chunk.length;
  }
  return -1;
}

function getArrowUtf8DataChunks(
  utf8Column: ArrowUtf8Vector,
): readonly ArrowUtf8DataChunk[] | undefined {
  return (utf8Column as unknown as { data?: readonly ArrowUtf8DataChunk[] }).data;
}

/** Returns one validated dictionary-owned UTF-8 page without copying or decoding it. */
function getArrowUtf8DictionaryData(chunk: ArrowUtf8DataChunk):
  | (ArrowUtf8DataChunk & {
      /** Validated UTF-8 offsets owned by the dictionary. */
      readonly valueOffsets: Int32Array | Uint32Array;
      /** Validated UTF-8 bytes owned by the dictionary. */
      readonly values: Uint8Array;
    })
  | null {
  if (!(chunk.type instanceof arrow.Dictionary)) {
    return null;
  }
  const dictionary = chunk.dictionary;
  if (!(dictionary?.type instanceof arrow.Utf8) || dictionary.data.length !== 1) {
    return null;
  }
  const dictionaryData = dictionary.data[0];
  const dictionaryOffsets: unknown = dictionaryData?.valueOffsets;
  if (
    !dictionaryData ||
    dictionaryData.offset !== 0 ||
    dictionaryData.nullCount !== 0 ||
    !(dictionaryData.values instanceof Uint8Array) ||
    !(dictionaryOffsets instanceof Int32Array || dictionaryOffsets instanceof Uint32Array) ||
    dictionaryOffsets.length < dictionaryData.length + 1
  ) {
    return null;
  }
  return dictionaryData as ArrowUtf8DataChunk & {
    readonly valueOffsets: Int32Array | Uint32Array;
    readonly values: Uint8Array;
  };
}

/** Returns one supported Arrow dictionary index buffer without materializing string rows. */
function getArrowUtf8DictionaryIndices(
  chunk: ArrowUtf8DataChunk,
): ArrowUtf8DictionaryIndices | undefined {
  const indices = chunk.values;
  return indices instanceof Int8Array ||
    indices instanceof Uint8Array ||
    indices instanceof Int16Array ||
    indices instanceof Uint16Array ||
    indices instanceof Int32Array ||
    indices instanceof Uint32Array
    ? indices
    : undefined;
}

/** Resolves uncommon paged or sliced dictionaries directly without losing visible span labels. */
function fillArrowUtf8DictionaryRowView(
  chunk: ArrowUtf8DataChunk,
  rowIndex: number,
  out: Utf8StringView,
): boolean {
  const dictionary = chunk.dictionary;
  const indices = getArrowUtf8DictionaryIndices(chunk);
  const dictionaryRow = indices?.[rowIndex];
  if (
    !(dictionary?.type instanceof arrow.Utf8) ||
    dictionaryRow === undefined ||
    dictionaryRow < 0 ||
    dictionaryRow >= dictionary.length ||
    !dictionary.isValid(dictionaryRow)
  ) {
    return false;
  }

  const pageOffsets = (
    dictionary as unknown as { readonly _offsets?: readonly number[] | Uint32Array }
  )._offsets;
  if (
    !(Array.isArray(pageOffsets) || pageOffsets instanceof Uint32Array) ||
    pageOffsets.length !== dictionary.data.length + 1 ||
    pageOffsets[0] !== 0 ||
    pageOffsets[pageOffsets.length - 1] !== dictionary.length
  ) {
    return false;
  }

  let firstPage = 0;
  let lastPage = dictionary.data.length;
  while (firstPage < lastPage) {
    const pageIndex = firstPage + Math.floor((lastPage - firstPage) / 2);
    const pageOffset = pageOffsets[pageIndex];
    const pageEnd = pageOffsets[pageIndex + 1];
    if (
      pageOffset === undefined ||
      pageEnd === undefined ||
      !Number.isSafeInteger(pageOffset) ||
      !Number.isSafeInteger(pageEnd) ||
      pageOffset < 0 ||
      pageEnd < pageOffset ||
      pageEnd > dictionary.length
    ) {
      return false;
    }
    if (dictionaryRow < pageOffset) {
      lastPage = pageIndex;
      continue;
    }
    if (dictionaryRow >= pageEnd) {
      firstPage = pageIndex + 1;
      continue;
    }

    const page = dictionary.data[pageIndex];
    const offsets: unknown = page?.valueOffsets;
    if (
      !page ||
      page.length !== pageEnd - pageOffset ||
      !(page.type instanceof arrow.Utf8) ||
      !(page.values instanceof Uint8Array) ||
      !(offsets instanceof Int32Array || offsets instanceof Uint32Array) ||
      offsets.length < page.length + 1
    ) {
      return false;
    }
    const pageRow = dictionaryRow - pageOffset;
    const start = offsets[pageRow];
    const end = offsets[pageRow + 1];
    return start !== undefined &&
      end !== undefined &&
      start >= 0 &&
      end >= start &&
      end <= page.values.byteLength
      ? fillUtf8StringView(offsets, page.values, pageRow, out)
      : false;
  }

  return false;
}

function fillUtf8StringView(
  valueOffsets: Int32Array | Uint32Array,
  values: Uint8Array,
  offsetIndex: number,
  out: Utf8StringView,
): boolean {
  const start = valueOffsets[offsetIndex];
  const end = valueOffsets[offsetIndex + 1];
  if (start === undefined || end === undefined) {
    return false;
  }

  out.data = values;
  out.start = start;
  out.end = end;
  return true;
}

/**
 * Returns whether a UTF-8 byte range equals one target UTF-8 view.
 */
function utf8BytesEqual(
  data: Uint8Array,
  start: number,
  end: number,
  value: Utf8StringView,
): boolean {
  return utf8StringViewsEqual({ data, start, end }, value);
}

function decodeUtf8StringView(value: Utf8StringView): string {
  return textDecoder.decode(value.data.subarray(value.start, value.end));
}

import * as arrow from 'apache-arrow';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'node:util';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { buildArrowUtf8Vector } from '../../trace-layers/trace/ingestion/arrow-trace';
import {
  arrowFindUtf8,
  getArrowUtf8ColumnSource,
  getArrowUtf8RowView,
  getUtf8ColumnSourceRowView,
  makeUtf8StringView,
  utf8StringViewsEqual,
  type Utf8StringView,
} from './utf8-string-view';

import type { Utf8StringView as PublishedUtf8StringView } from '@deck.gl-community/infovis-layers';

/** Synthetic 19-digit signed-64-bit ID above Number.MAX_SAFE_INTEGER; keep every digit. */
const SYNTHETIC_EXTERNAL_SPAN_ID = '1234567890123456789';

describe('utf8-string-view', () => {
  it('keeps the public byte-view type compatible without a runtime dependency', () => {
    expectTypeOf<Utf8StringView>().toEqualTypeOf<PublishedUtf8StringView>();
  });

  it('loads the encoder and dictionary readers without graphics dependencies or a DOM', () => {
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'utf8-string-view.ts'),
      'utf8',
    );
    const { outputText } = ts.transpileModule(source, {
      fileName: 'utf8-string-view.ts',
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    });
    const loadedDependencies: string[] = [];
    const exports = {} as typeof import('./utf8-string-view');
    const context = createContext({
      exports,
      TextEncoder: NodeTextEncoder,
      TextDecoder: NodeTextDecoder,
      // Arrow and these readers must share typed-array constructors across the VM boundary.
      Int8Array,
      Uint8Array,
      Int16Array,
      Uint16Array,
      Int32Array,
      Uint32Array,
      require: (name: string) => {
        loadedDependencies.push(name);
        if (name !== 'apache-arrow') {
          throw new Error(`Unexpected non-CPU dependency in the UTF-8 helper: ${name}`);
        }
        return arrow;
      },
    });

    expect(runInContext('typeof window', context)).toBe('undefined');
    expect(runInContext('typeof document', context)).toBe('undefined');
    runInContext(outputText, context, { timeout: 1_000 });
    expect(loadedDependencies).toEqual(['apache-arrow']);
    expect(Array.from(exports.makeUtf8StringView('β😀').data)).toEqual([
      206, 178, 240, 159, 152, 128,
    ]);

    const column = arrow.vectorFromArray(
      ['B', 'β😀', 'B'],
      new arrow.Dictionary(new arrow.Utf8(), new arrow.Uint8()),
    );
    column.get = () => {
      throw new Error('Headless dictionary readers must not decode Arrow rows.');
    };
    const view = exports.makeUtf8StringView('');
    expect(exports.getArrowUtf8RowView(column, 1, view)).toBe(true);
    expect(new NodeTextDecoder().decode(view.data.subarray(view.start, view.end))).toBe('β😀');
    expect(exports.arrowFindUtf8(column, exports.makeUtf8StringView('β😀'))).toBe(1);
  });

  it.each([
    { name: 'empty', value: '', bytes: [] },
    { name: 'ASCII and NUL', value: 'A\0', bytes: [65, 0] },
    {
      name: 'complete Unicode code points',
      value: 'β😀e\u0301',
      bytes: [206, 178, 240, 159, 152, 128, 101, 204, 129],
    },
    { name: 'a lone surrogate', value: '\ud800', bytes: [239, 191, 189] },
  ])('keeps independent encoded buffers for $name', ({ value, bytes }) => {
    const first = makeUtf8StringView(value);
    const second = makeUtf8StringView(value);

    expect(first.start).toBe(0);
    expect(first.end).toBe(bytes.length);
    expect(Array.from(first.data)).toEqual(bytes);
    expect(second.data).not.toBe(first.data);
    expect(second.data.buffer).not.toBe(first.data.buffer);
    first.data.fill(0);
    expect(Array.from(second.data)).toEqual(bytes);
  });

  it('finds matching Utf8 rows without materializing a lookup map', () => {
    const column = arrow.vectorFromArray(
      ['alpha', null, SYNTHETIC_EXTERNAL_SPAN_ID],
      new arrow.Utf8(),
    );

    expect(arrowFindUtf8(column, makeUtf8StringView('alpha'))).toBe(0);
    expect(arrowFindUtf8(column, makeUtf8StringView(SYNTHETIC_EXTERNAL_SPAN_ID))).toBe(2);
    expect(arrowFindUtf8(column, makeUtf8StringView('alpha'), 1)).toBe(-1);
    expect(arrowFindUtf8(column, makeUtf8StringView('missing'))).toBe(-1);
  });

  it('finds exact UTF-8 strings in Arrow columns', () => {
    const column = buildArrowUtf8Vector([
      'span-a',
      SYNTHETIC_EXTERNAL_SPAN_ID,
      'span-b',
      SYNTHETIC_EXTERNAL_SPAN_ID,
    ]);
    const view = makeUtf8StringView(SYNTHETIC_EXTERNAL_SPAN_ID);

    expect(arrowFindUtf8(column, view)).toBe(1);
    expect(arrowFindUtf8(column, view, 2)).toBe(3);
    expect(arrowFindUtf8(column, view, 4)).toBe(-1);
    // Float64 rounding would erase this one-digit difference between synthetic IDs.
    expect(arrowFindUtf8(column, makeUtf8StringView('1234567890123456788'))).toBe(-1);
  });

  it('compares UTF-8 views without decoding them', () => {
    expect(utf8StringViewsEqual(makeUtf8StringView('βeta'), makeUtf8StringView('βeta'))).toBe(true);
    expect(utf8StringViewsEqual(makeUtf8StringView('beta'), makeUtf8StringView('βeta'))).toBe(
      false,
    );
    expect(utf8StringViewsEqual(makeUtf8StringView('beta'), makeUtf8StringView('bet'))).toBe(false);
  });

  it('falls back safely for nullable Arrow string columns', () => {
    const column = arrow.vectorFromArray(['span-a', null, 'span-c'], new arrow.Utf8());

    expect(arrowFindUtf8(column, makeUtf8StringView('span-c'))).toBe(2);
    expect(arrowFindUtf8(column, makeUtf8StringView('missing'))).toBe(-1);
  });

  it('fills a reusable row view for direct Utf8 values', () => {
    const column = buildArrowUtf8Vector(['alpha', '', 'gamma']);
    const out = makeEmptyUtf8View();

    expect(getArrowUtf8RowView(column, 0, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([97, 108, 112, 104, 97]);
    expect(getArrowUtf8RowView(column, 1, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([]);
    expect(getArrowUtf8RowView(column, 3, out)).toBe(false);
  });

  it('fills a reusable row view for nullable Utf8 values', () => {
    const column = arrow.vectorFromArray(['span-a', null, 'span-c'], new arrow.Utf8());
    const out = makeEmptyUtf8View();

    expect(getArrowUtf8RowView(column, 1, out)).toBe(false);
    expect(getArrowUtf8RowView(column, 2, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([115, 112, 97, 110, 45, 99]);
  });

  it('fills a reusable row view for sliced Utf8 values', () => {
    const column = buildArrowUtf8Vector(['skip', 'first', 'second']).slice(
      1,
      3,
    ) as arrow.Vector<arrow.Utf8>;
    const out = makeEmptyUtf8View();

    expect(getArrowUtf8RowView(column, 0, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([102, 105, 114, 115, 116]);
    expect(getArrowUtf8RowView(column, 1, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([115, 101, 99, 111, 110, 100]);
    expect(arrowFindUtf8(column, makeUtf8StringView('second'))).toBe(1);
  });

  it('fills normalized column source row views for sliced Utf8 values', () => {
    const column = buildArrowUtf8Vector(['skip', 'first', 'second']).slice(
      1,
      3,
    ) as arrow.Vector<arrow.Utf8>;
    const source = getArrowUtf8ColumnSource(column);
    const out = makeEmptyUtf8View();

    expect(source).not.toBeNull();
    expect(getUtf8ColumnSourceRowView(source!, 0, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([102, 105, 114, 115, 116]);
    expect(getUtf8ColumnSourceRowView(source!, 1, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([115, 101, 99, 111, 110, 100]);
  });

  it('fills a reusable row view for chunked Utf8 values', () => {
    const leftTable = new arrow.Table({
      name: arrow.vectorFromArray(['left'], new arrow.Utf8()),
    });
    const rightTable = new arrow.Table({
      name: arrow.vectorFromArray(['right', 'last'], new arrow.Utf8()),
    });
    const column = leftTable.concat(rightTable).getChild('name') as arrow.Vector<arrow.Utf8>;
    const out = makeEmptyUtf8View();

    expect(getArrowUtf8RowView(column, 0, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([108, 101, 102, 116]);
    expect(getArrowUtf8RowView(column, 2, out)).toBe(true);
    expect(readUtf8ViewBytes(out)).toEqual([108, 97, 115, 116]);
  });

  it('reads nullable Unicode dictionary strings directly without decoding rows', () => {
    const column = arrow.vectorFromArray(
      ['alpha', null, 'βeta', 'alpha', '🙂漢'],
      new arrow.Dictionary(new arrow.Utf8(), new arrow.Uint8()),
    );
    column.get = () => {
      throw new Error('Dictionary string rows must not be decoded by direct UTF-8 reads.');
    };
    const out = makeEmptyUtf8View();
    const source = getArrowUtf8ColumnSource(column);

    expect(source).not.toBeNull();
    expect(getArrowUtf8RowView(column, 1, out)).toBe(false);
    expect(getArrowUtf8RowView(column, 2, out)).toBe(true);
    expect(new TextDecoder().decode(out.data.subarray(out.start, out.end))).toBe('βeta');
    expect(getUtf8ColumnSourceRowView(source!, 4, out)).toBe(true);
    expect(new TextDecoder().decode(out.data.subarray(out.start, out.end))).toBe('🙂漢');
    expect(arrowFindUtf8(column, makeUtf8StringView('alpha'))).toBe(0);
    expect(arrowFindUtf8(column, makeUtf8StringView('alpha'), 1)).toBe(3);
    expect(arrowFindUtf8(column, makeUtf8StringView('missing'))).toBe(-1);
  });

  it('retains direct dictionary reads for sliced and differently encoded batches', () => {
    const first = arrow.vectorFromArray(
      ['skip', 'first', null, 'βeta'],
      new arrow.Dictionary(new arrow.Utf8(), new arrow.Uint8()),
    );
    const second = arrow.vectorFromArray(
      ['second', 'first'],
      new arrow.Dictionary(new arrow.Utf8(), new arrow.Uint8()),
    );
    const sliced = first.slice(1, 4);
    const chunked = new arrow.Table({ name: sliced })
      .concat(new arrow.Table({ name: second }))
      .getChild('name')!;
    const source = getArrowUtf8ColumnSource(chunked);
    const out = makeEmptyUtf8View();

    expect(source).not.toBeNull();
    expect(getArrowUtf8RowView(chunked, 0, out)).toBe(true);
    expect(new TextDecoder().decode(out.data.subarray(out.start, out.end))).toBe('first');
    expect(getArrowUtf8RowView(chunked, 1, out)).toBe(false);
    expect(getUtf8ColumnSourceRowView(source!, 3, out)).toBe(true);
    expect(new TextDecoder().decode(out.data.subarray(out.start, out.end))).toBe('second');
    expect(arrowFindUtf8(chunked, makeUtf8StringView('βeta'))).toBe(2);
    expect(arrowFindUtf8(chunked, makeUtf8StringView('first'), 1)).toBe(4);
  });

  it('preserves Unicode labels from paged Arrow IPC dictionaries without decoding rows', () => {
    const firstDictionaryPage = arrow
      .vectorFromArray(['discarded', 'alpha', 'βeta'], new arrow.Utf8())
      .slice(1);
    const secondDictionaryPage = arrow.vectorFromArray(['🙂漢', 'last'], new arrow.Utf8());
    const dictionary = new arrow.Vector([
      ...firstDictionaryPage.data,
      ...secondDictionaryPage.data,
    ]);
    const type = new arrow.Dictionary(new arrow.Utf8(), new arrow.Uint8());
    const original = arrow.makeVector(
      arrow.makeData({
        type,
        length: 6,
        nullCount: 0,
        data: Uint8Array.from([2, 0, 1, 3, 0, 2]),
        dictionary,
      }),
    );
    const roundTripped = arrow
      .tableFromIPC(arrow.tableToIPC(new arrow.Table({ name: original })))
      .getChild('name')!;

    for (const column of [original, roundTripped]) {
      expect(column.data[0]?.dictionary?.data).toHaveLength(2);
      column.get = () => {
        throw new Error('Paged dictionary labels must remain direct UTF-8 views.');
      };
      const out = makeEmptyUtf8View();

      for (const [rowIndex, expected] of [
        [0, '🙂漢'],
        [1, 'alpha'],
        [2, 'βeta'],
        [3, 'last'],
        [5, '🙂漢'],
      ] as const) {
        expect(getArrowUtf8RowView(column, rowIndex, out)).toBe(true);
        expect(new TextDecoder().decode(out.data.subarray(out.start, out.end))).toBe(expected);
      }
    }
  });

  it('rejects nullable and invalid paged dictionary targets without hiding valid labels', () => {
    const firstPage = arrow.vectorFromArray(['first', null], new arrow.Utf8());
    const secondPage = arrow.vectorFromArray(['🙂'], new arrow.Utf8());
    const dictionary = new arrow.Vector([...firstPage.data, ...secondPage.data]);
    const column = arrow.makeVector(
      arrow.makeData({
        type: new arrow.Dictionary(new arrow.Utf8(), new arrow.Int8()),
        length: 5,
        nullCount: 0,
        data: Int8Array.from([0, 1, 2, -1, 9]),
        dictionary,
      }),
    );
    const out = makeEmptyUtf8View();

    expect(getArrowUtf8RowView(column, 0, out)).toBe(true);
    expect(new TextDecoder().decode(out.data.subarray(out.start, out.end))).toBe('first');
    expect(getArrowUtf8RowView(column, 1, out)).toBe(false);
    expect(getArrowUtf8RowView(column, 2, out)).toBe(true);
    expect(new TextDecoder().decode(out.data.subarray(out.start, out.end))).toBe('🙂');
    expect(getArrowUtf8RowView(column, 3, out)).toBe(false);
    expect(getArrowUtf8RowView(column, 4, out)).toBe(false);
  });

  it('locates labels across many dictionary pages without scanning preceding pages', () => {
    const pageCount = 1_024;
    const dictionary = new arrow.Vector(
      Array.from(
        { length: pageCount },
        (_, pageIndex) =>
          arrow.vectorFromArray([`page-${pageIndex}-🙂`], new arrow.Utf8()).data[0]!,
      ),
    );
    let pageReads = 0;
    (dictionary as unknown as { data: readonly arrow.Data<arrow.Utf8>[] }).data = new Proxy(
      dictionary.data,
      {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) {
            pageReads += 1;
          }
          return Reflect.get(target, key, receiver);
        },
      },
    );
    const requestedPages = [1_023, 997, 0, 512, 1_022];
    const column = arrow.makeVector(
      arrow.makeData({
        type: new arrow.Dictionary(new arrow.Utf8(), new arrow.Uint16()),
        length: requestedPages.length,
        nullCount: 0,
        data: Uint16Array.from(requestedPages),
        dictionary,
      }),
    );
    column.get = () => {
      throw new Error('Paged dictionary lookup must not decode complete strings.');
    };
    const out = makeEmptyUtf8View();

    for (const [rowIndex, pageIndex] of requestedPages.entries()) {
      expect(getArrowUtf8RowView(column, rowIndex, out)).toBe(true);
      expect(new TextDecoder().decode(out.data.subarray(out.start, out.end))).toBe(
        `page-${pageIndex}-🙂`,
      );
    }

    expect(pageReads).toBeLessThanOrEqual(requestedPages.length * 2);
  });
});

function makeEmptyUtf8View() {
  return { data: new Uint8Array(), start: 0, end: 0 };
}

function readUtf8ViewBytes(view: ReturnType<typeof makeEmptyUtf8View>): number[] {
  return Array.from(view.data.subarray(view.start, view.end));
}

import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import {
  decodeChromeTraceArrowSource,
  readChromeTraceArrowSourceMetadata,
} from './chrome-trace-arrow-adapter';
import { parseChromeTraceToArrowTable } from './chrome-trace-arrow-parser';
import { CHROME_TRACE_EVENT_ARROW_FIELDS } from './chrome-trace-arrow-schema';

import type { ChromeTraceArrowSourceItem } from './chrome-trace-arrow-adapter';
import type { ChromeTraceFileSchema } from './chrome-trace-schema';

describe('Chrome trace Arrow adapter', () => {
  it.each(['table', 'record batch'] as const)(
    'decodes a %s directly from Arrow columns without materializing rows',
    (sourceKind) => {
      const traceFile = createChromeTraceArrowAdapterFixture();
      const table = parseChromeTraceToArrowTable(traceFile);
      const source: ChromeTraceArrowSourceItem = sourceKind === 'table' ? table : table.batches[0]!;
      const getChild = vi.spyOn(source, 'getChild');
      Object.defineProperty(source, Symbol.iterator, {
        configurable: true,
        value: () => {
          throw new Error('Chrome trace Arrow rows must not be iterated.');
        },
      });
      Object.defineProperty(source, 'get', {
        configurable: true,
        value: () => {
          throw new Error('Chrome trace Arrow rows must not be read as objects.');
        },
      });
      Object.defineProperty(source, 'toArray', {
        configurable: true,
        value: () => {
          throw new Error('Chrome trace Arrow rows must not be materialized.');
        },
      });

      expect(decodeChromeTraceArrowSource(source)).toEqual(traceFile.traceEvents);
      expect(getChild).toHaveBeenCalledTimes(CHROME_TRACE_EVENT_ARROW_FIELDS.length);
    },
  );

  it('decodes every row in a table assembled from multiple record batches', () => {
    const traceFile = createChromeTraceArrowAdapterFixture();
    const firstTable = parseChromeTraceToArrowTable({
      ...traceFile,
      traceEvents: traceFile.traceEvents.slice(0, 2),
    });
    const secondTable = parseChromeTraceToArrowTable({
      ...traceFile,
      traceEvents: traceFile.traceEvents.slice(2),
    });
    const table = new arrow.Table(firstTable.schema, [
      firstTable.batches[0]!,
      secondTable.batches[0]!,
    ]);

    expect(table.batches).toHaveLength(2);
    expect(decodeChromeTraceArrowSource(table)).toEqual(traceFile.traceEvents);
  });

  it.each(['table', 'record batch'] as const)(
    'preserves top-level metadata from a %s',
    (sourceKind) => {
      const traceFile = createChromeTraceArrowAdapterFixture();
      const table = parseChromeTraceToArrowTable(traceFile);
      const source: ChromeTraceArrowSourceItem = sourceKind === 'table' ? table : table.batches[0]!;

      expect(readChromeTraceArrowSourceMetadata(source)).toEqual({
        displayTimeUnit: traceFile.displayTimeUnit,
        metadata: traceFile.metadata,
      });
    },
  );
});

/** Builds Chrome trace events with nullable columns, numeric IDs, scopes, and passthrough fields. */
function createChromeTraceArrowAdapterFixture(): ChromeTraceFileSchema {
  return {
    displayTimeUnit: 'us',
    metadata: { source: 'adapter-test', version: 1 },
    traceEvents: [
      {
        name: 'complete-span',
        ph: 'X',
        ts: 100,
        pid: 7,
        tid: 'main',
        cat: 'blink',
        dur: 25,
        tdur: 20,
        tts: 101,
        id: 42,
        bind_id: 43,
        args: { nested: { ok: true } },
        id2: { global: 'g-1' },
        custom_flag: true,
      },
      {
        name: 'async-start',
        ph: 'b',
        ts: 200,
        pid: '8',
        tid: 9,
        id: 'async-1',
        s: 'p',
      },
      {
        name: 'flow-start',
        ph: 's',
        ts: 300,
        pid: '8',
        tid: 9,
        id: 'flow-1',
        scope: 'g',
      },
      {
        name: 'instant-with-nullable-fields',
        ph: 'i',
        pid: '8',
        tid: 'worker',
      },
    ],
  };
}

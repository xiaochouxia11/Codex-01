import { describe, expect, it } from 'vitest';

import {
  appendChromeTraceFileChunk,
  createChromeTraceFileTokenizer,
} from './chrome-trace-json-stream';

import type { ChromeTraceEventSchema } from './chrome-trace-schema';

describe('Chrome trace JSON stream tokenizer', () => {
  it('resumes a partial event after emitting an earlier complete event', () => {
    const tokenizer = createChromeTraceFileTokenizer(undefined);

    expect(
      appendChromeTraceFileChunk(
        tokenizer,
        '{"traceEvents":[{"name":"first","ph":"X","pid":1,"tid":1},{"name":"second",',
      ),
    ).toEqual([{ name: 'first', ph: 'X', pid: 1, tid: 1 }]);

    expect(appendChromeTraceFileChunk(tokenizer, '"ph":"X","pid":1,"tid":1}]}')).toEqual([
      { name: 'second', ph: 'X', pid: 1, tid: 1 },
    ]);
    expect(tokenizer.finishedTraceEventsArray).toBe(true);
    expect(tokenizer.scanIndex).toBe(0);
  });

  it('preserves nested-object depth across arbitrary chunk boundaries', () => {
    const event: ChromeTraceEventSchema = {
      name: 'nested event',
      ph: 'X',
      pid: 4,
      tid: 7,
      args: { outer: { inner: { value: 'complete' } } },
    };
    const serializedTrace = JSON.stringify({ traceEvents: [event] });
    const nestedValueIndex = serializedTrace.indexOf('"value"');
    const tokenizer = createChromeTraceFileTokenizer(undefined);

    expect(
      appendChromeTraceFileChunk(tokenizer, serializedTrace.slice(0, nestedValueIndex)),
    ).toEqual([]);
    expect(tokenizer.objectDepth).toBeGreaterThan(1);
    expect(appendChromeTraceFileChunk(tokenizer, serializedTrace.slice(nestedValueIndex))).toEqual([
      event,
    ]);
  });

  it('preserves escaped-string state when a chunk ends immediately after a backslash', () => {
    const event: ChromeTraceEventSchema = {
      name: 'quoted "brace { }" and slash \\',
      ph: 'X',
      pid: 2,
      tid: 3,
    };
    const serializedTrace = JSON.stringify({ traceEvents: [event] });
    const escapedQuoteIndex = serializedTrace.indexOf('\\"');
    const tokenizer = createChromeTraceFileTokenizer(undefined);

    expect(
      appendChromeTraceFileChunk(tokenizer, serializedTrace.slice(0, escapedQuoteIndex + 1)),
    ).toEqual([]);
    expect(tokenizer.insideString).toBe(true);
    expect(tokenizer.escapingCharacter).toBe(true);
    expect(
      appendChromeTraceFileChunk(tokenizer, serializedTrace.slice(escapedQuoteIndex + 1)),
    ).toEqual([event]);
  });

  it('emits each event exactly once across single-character chunks', () => {
    const events: ChromeTraceEventSchema[] = [
      { name: 'first { brace }', ph: 'X', pid: 1, tid: 1 },
      {
        name: 'second "quoted" event',
        ph: 'i',
        pid: 1,
        tid: 2,
        args: { nested: { value: 'escaped \\ slash' } },
      },
    ];
    const serializedTrace = JSON.stringify({ traceEvents: events });
    const tokenizer = createChromeTraceFileTokenizer(undefined);
    const parsedEvents: ChromeTraceEventSchema[] = [];

    for (const character of serializedTrace) {
      parsedEvents.push(...appendChromeTraceFileChunk(tokenizer, character));
    }

    expect(parsedEvents).toEqual(events);
    expect(tokenizer.finishedTraceEventsArray).toBe(true);
  });

  it('streams a top-level event array across arbitrary chunk boundaries', () => {
    const events: ChromeTraceEventSchema[] = [
      { name: 'first', ph: 'X', pid: 1, tid: 1 },
      { name: 'second', ph: 'i', pid: 1, tid: 2 },
    ];
    const serializedTrace = `  ${JSON.stringify(events)}`;
    const tokenizer = createChromeTraceFileTokenizer(undefined);
    const parsedEvents: ChromeTraceEventSchema[] = [];

    for (let index = 0; index < serializedTrace.length; index += 7) {
      parsedEvents.push(
        ...appendChromeTraceFileChunk(tokenizer, serializedTrace.slice(index, index + 7)),
      );
    }

    expect(parsedEvents).toEqual(events);
    expect(tokenizer.rootContainer).toBe('array');
    expect(tokenizer.finishedTraceEventsArray).toBe(true);
  });

  it('retains a preceding display unit and ignores trailing top-level metadata', () => {
    const tokenizer = createChromeTraceFileTokenizer(undefined);
    const event: ChromeTraceEventSchema = {
      name: 'complete event',
      ph: 'X',
      pid: 1,
      tid: 1,
    };

    expect(
      appendChromeTraceFileChunk(
        tokenizer,
        '{"displayTimeUnit":"us","traceEvents":[' + JSON.stringify(event) + ']',
      ),
    ).toEqual([event]);
    expect(tokenizer.displayTimeUnit).toBe('us');
    expect(tokenizer.finishedTraceEventsArray).toBe(true);

    expect(
      appendChromeTraceFileChunk(
        tokenizer,
        ',"metadata":{"name":"not-an-event","nested":{"source":"tail"}}}',
      ),
    ).toEqual([]);
    expect(tokenizer.buffer).toBe('');
    expect(tokenizer.scanIndex).toBe(0);
  });

  it('ignores nested display units and nested traceEvents properties', () => {
    const tokenizer = createChromeTraceFileTokenizer(undefined);
    const nestedEvent: ChromeTraceEventSchema = {
      name: 'nested event',
      ph: 'X',
      pid: 1,
      tid: 1,
      args: { displayTimeUnit: 'ms' },
    };
    const rootEvent: ChromeTraceEventSchema = {
      name: 'root event',
      ph: 'X',
      pid: 2,
      tid: 2,
    };

    expect(
      appendChromeTraceFileChunk(
        tokenizer,
        JSON.stringify({
          metadata: { displayTimeUnit: 'ns', traceEvents: [nestedEvent] },
          traceEvents: [rootEvent],
        }),
      ),
    ).toEqual([rootEvent]);
    expect(tokenizer.displayTimeUnit).toBeUndefined();
  });

  it('reads a root display unit that follows the traceEvents array', () => {
    const tokenizer = createChromeTraceFileTokenizer(undefined);
    const event: ChromeTraceEventSchema = {
      name: 'root event',
      ph: 'X',
      pid: 1,
      tid: 1,
    };
    const traceText = JSON.stringify({ traceEvents: [event], displayTimeUnit: 'ms' });
    const suffixIndex = traceText.indexOf(',"displayTimeUnit"');

    expect(appendChromeTraceFileChunk(tokenizer, traceText.slice(0, suffixIndex))).toEqual([event]);
    expect(tokenizer.displayTimeUnit).toBeUndefined();
    expect(appendChromeTraceFileChunk(tokenizer, traceText.slice(suffixIndex))).toEqual([]);
    expect(tokenizer.displayTimeUnit).toBe('ms');
  });

  it('retains bounded nesting state across multi-chunk suffix metadata', () => {
    const tokenizer = createChromeTraceFileTokenizer(undefined);

    expect(
      appendChromeTraceFileChunk(tokenizer, '{"traceEvents":[],"metadata":{"payload":"first chunk'),
    ).toEqual([]);
    expect(tokenizer.buffer).toBe('');
    expect(tokenizer.rootSuffixInsideString).toBe(true);

    expect(appendChromeTraceFileChunk(tokenizer, ' and second chunk')).toEqual([]);
    expect(tokenizer.buffer).toBe('');
    expect(tokenizer.rootSuffixInsideString).toBe(true);

    expect(appendChromeTraceFileChunk(tokenizer, '"},"displayTimeUnit":"ms"}')).toEqual([]);
    expect(tokenizer.displayTimeUnit).toBe('ms');
    expect(tokenizer.buffer).toBe('');
    expect(tokenizer.rootJsonComplete).toBe(true);
    expect(tokenizer.rootJsonInvalid).toBe(false);
  });

  it('rejects non-object and malformed traceEvents array entries', () => {
    expect(() =>
      appendChromeTraceFileChunk(createChromeTraceFileTokenizer(undefined), '[null]'),
    ).toThrow('must be JSON objects');
    expect(() =>
      appendChromeTraceFileChunk(
        createChromeTraceFileTokenizer(undefined),
        '[{"name":"valid","ph":"X","pid":1,"tid":1} garbage]',
      ),
    ).toThrow('must be JSON objects');
    expect(() =>
      appendChromeTraceFileChunk(createChromeTraceFileTokenizer(undefined), '[{},{}]'),
    ).not.toThrow();
    expect(() =>
      appendChromeTraceFileChunk(createChromeTraceFileTokenizer(undefined), '[{}{}]'),
    ).toThrow('separated by commas');
    expect(() =>
      appendChromeTraceFileChunk(createChromeTraceFileTokenizer(undefined), '[{},]'),
    ).toThrow('cannot end after a comma');
  });
});

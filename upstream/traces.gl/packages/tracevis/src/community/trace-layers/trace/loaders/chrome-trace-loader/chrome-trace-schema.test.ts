import { describe, expect, it } from 'vitest';

import { maybeChromeTraceFile, normalizeChromeTraceFile } from './chrome-trace-schema';

const TRACE_EVENT = {
  name: 'render',
  ph: 'X',
  pid: 1,
  tid: 1,
  ts: 0,
  dur: 100,
};

describe('normalizeChromeTraceFile', () => {
  it('preserves object-form Chrome Trace payloads', () => {
    const traceFile = { traceEvents: [TRACE_EVENT], displayTimeUnit: 'us' };

    expect(normalizeChromeTraceFile(traceFile)).toBe(traceFile);
  });

  it('wraps the top-level event-array form emitted by Chrome DevTools fixtures', () => {
    const traceEvents = [TRACE_EVENT];

    expect(normalizeChromeTraceFile(traceEvents)).toEqual({ traceEvents });
  });

  it('rejects null, primitive, and object payloads without an event array', () => {
    expect(normalizeChromeTraceFile(null)).toBeNull();
    expect(normalizeChromeTraceFile('trace')).toBeNull();
    expect(normalizeChromeTraceFile({ traceEvents: 'invalid' })).toBeNull();
    expect(maybeChromeTraceFile(null)).toBe(false);
  });
});

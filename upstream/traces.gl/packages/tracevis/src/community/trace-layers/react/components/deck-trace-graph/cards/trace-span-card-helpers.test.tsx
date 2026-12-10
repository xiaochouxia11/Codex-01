import { describe, expect, it } from 'vitest';

import { formatUserDataValue } from './trace-span-card-helpers';

describe('formatUserDataValue', () => {
  it('formats Arrow-like list and map values as readable JSON', () => {
    const rendered = formatUserDataValue(
      new Map<string, unknown>([
        ['refs', new BigUint64Array([1n, 2n])],
        ['labels', new Set(['source', 'target'])],
        ['nested', createIterableSpanData(['a', 'b'])],
      ]),
    );

    expect(rendered).toBe('{"refs":["1","2"],"labels":["source","target"],"nested":["a","b"]}');
    expect(rendered).not.toContain('\n');
  });

  it('formats source bigint identifiers without quotes or precision loss', () => {
    // Synthetic signed-64-bit identifier beyond Number.MAX_SAFE_INTEGER.
    expect(formatUserDataValue(1_234_567_890_123_456_789n)).toBe('1234567890123456789');
  });
});

/**
 * Create an iterable fixture matching Arrow-style nested list values.
 */
function createIterableSpanData(values: readonly string[]): Iterable<string> {
  return {
    [Symbol.iterator]: () => values[Symbol.iterator](),
  };
}

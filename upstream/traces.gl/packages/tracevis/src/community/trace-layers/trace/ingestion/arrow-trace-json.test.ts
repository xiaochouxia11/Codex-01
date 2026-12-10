import { describe, expect, it, vi } from 'vitest';

import { deserializeArrowTraceJson, serializeArrowTraceJson } from './arrow-trace-json';

describe('Arrow trace JSON payloads', () => {
  it('preserves nested bigints, map values, sets, typed arrays, and DataViews', () => {
    const payload = {
      traceId: 42n,
      nested: { spanIds: [7n, -9n] },
      metadata: new Map<unknown, unknown>([
        ['parent', 11n],
        [4, new Set([12n, 'worker'])],
      ]),
      offsets: new Uint16Array([2, 4, 8]),
      bigintOffsets: new BigInt64Array([13n, -14n]),
      opaque: new DataView(new ArrayBuffer(8)),
    };

    expect(serializeArrowTraceJson(payload)).toBe(
      '{"traceId":"__trace_graph_arrow_bigint__:42","nested":{"spanIds":["__trace_graph_arrow_bigint__:7","__trace_graph_arrow_bigint__:-9"]},"metadata":{"4":["__trace_graph_arrow_bigint__:12","worker"],"parent":"__trace_graph_arrow_bigint__:11"},"offsets":[2,4,8],"bigintOffsets":["__trace_graph_arrow_bigint__:13","__trace_graph_arrow_bigint__:-14"],"opaque":{}}',
    );
    expect(deserializeArrowTraceJson(serializeArrowTraceJson(payload))).toEqual({
      traceId: 42n,
      nested: { spanIds: [7n, -9n] },
      metadata: { '4': [12n, 'worker'], parent: 11n },
      offsets: [2, 4, 8],
      bigintOffsets: [13n, -14n],
      opaque: {},
    });
  });

  it('preserves enumerable own string-key order and evaluates every included getter once', () => {
    const inherited = { inherited: 'ignored' };
    const payload = Object.create(inherited) as Record<string | symbol, unknown>;
    const readFirst = vi.fn(() => 3n);
    const readSecond = vi.fn(() => 'visible');
    Object.defineProperties(payload, {
      10: { enumerable: true, value: 'ten' },
      2: { enumerable: true, value: 'two' },
      first: { enumerable: true, get: readFirst },
      second: { enumerable: true, get: readSecond },
      hidden: { enumerable: false, value: 'ignored' },
    });
    payload[Symbol('ignored')] = 'symbol-value';

    expect(serializeArrowTraceJson(payload)).toBe(
      '{"2":"two","10":"ten","first":"__trace_graph_arrow_bigint__:3","second":"visible"}',
    );
    expect(readFirst).toHaveBeenCalledOnce();
    expect(readSecond).toHaveBeenCalledOnce();
  });

  it('reads all sibling getters before recursively normalizing nested getter values', () => {
    const reads: string[] = [];
    const nested = {
      get value() {
        reads.push('nested');
        return 7n;
      },
    };
    const payload = {
      get first() {
        reads.push('first');
        return nested;
      },
      get second() {
        reads.push('second');
        return 9n;
      },
    };

    expect(serializeArrowTraceJson(payload)).toBe(
      '{"first":{"value":"__trace_graph_arrow_bigint__:7"},"second":"__trace_graph_arrow_bigint__:9"}',
    );
    expect(reads).toEqual(['first', 'second', 'nested']);
  });

  it('overwrites duplicate coerced map keys without changing first-insertion order', () => {
    const payload = new Map<unknown, unknown>([
      ['first', 1],
      [5, 'number'],
      ['last', true],
      ['5', 'overwritten'],
      ['first', 'updated'],
    ]);

    expect(serializeArrowTraceJson(payload)).toBe(
      '{"5":"overwritten","first":"updated","last":true}',
    );
  });

  it('round-trips ordinary and Map prototype-named properties without prototype mutation', () => {
    const objectPayload = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"prototype":"retained"}}',
    ) as Record<string, unknown>;
    const mapPayload = new Map<unknown, unknown>([
      ['__proto__', { fromMap: 15n }],
      ['constructor', 'ordinary'],
    ]);

    const serializedObject = serializeArrowTraceJson(objectPayload);
    expect(serializedObject).toBe(
      '{"__proto__":{"polluted":true},"constructor":{"prototype":"retained"}}',
    );
    const restoredObject = deserializeArrowTraceJson<Record<string, unknown>>(serializedObject)!;
    expect(Object.getPrototypeOf(restoredObject)).toBe(Object.prototype);
    expect(Object.hasOwn(restoredObject, '__proto__')).toBe(true);
    expect(restoredObject.__proto__).toEqual({ polluted: true });

    const serializedMap = serializeArrowTraceJson(mapPayload);
    expect(serializedMap).toBe(
      '{"__proto__":{"fromMap":"__trace_graph_arrow_bigint__:15"},"constructor":"ordinary"}',
    );
    const restoredMap = deserializeArrowTraceJson<Record<string, unknown>>(serializedMap)!;
    expect(Object.getPrototypeOf(restoredMap)).toBe(Object.prototype);
    expect(Object.hasOwn(restoredMap, '__proto__')).toBe(true);
    expect(restoredMap.__proto__).toEqual({ fromMap: 15n });
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('keeps sparse arrays, omitted undefined properties, special numbers, and token semantics', () => {
    const sparse: Array<unknown> = [];
    sparse[1] = undefined;
    sparse[3] = Number.NaN;
    sparse[4] = Number.POSITIVE_INFINITY;
    sparse[5] = 23n;

    expect(
      serializeArrowTraceJson({
        omitted: undefined,
        sparse,
        literalToken: '__trace_graph_arrow_bigint__:-99',
        invalidToken: '__trace_graph_arrow_bigint__:99.5',
      }),
    ).toBe(
      '{"sparse":[null,null,null,null,null,"__trace_graph_arrow_bigint__:23"],"literalToken":"__trace_graph_arrow_bigint__:-99","invalidToken":"__trace_graph_arrow_bigint__:99.5"}',
    );

    expect(
      deserializeArrowTraceJson(
        '{"sparse":[null,"__trace_graph_arrow_bigint__:23"],"literalToken":"__trace_graph_arrow_bigint__:-99","invalidToken":"__trace_graph_arrow_bigint__:99.5"}',
      ),
    ).toEqual({
      sparse: [null, 23n],
      literalToken: -99n,
      invalidToken: '__trace_graph_arrow_bigint__:99.5',
    });
    expect(deserializeArrowTraceJson(undefined)).toBeUndefined();
    expect(deserializeArrowTraceJson(null)).toBeUndefined();
    expect(deserializeArrowTraceJson('')).toBeUndefined();
  });

  it('keeps circular payload rejection rather than retaining cyclic source objects', () => {
    const payload: { self?: unknown } = {};
    payload.self = payload;

    expect(() => serializeArrowTraceJson(payload)).toThrow(RangeError);
  });
});

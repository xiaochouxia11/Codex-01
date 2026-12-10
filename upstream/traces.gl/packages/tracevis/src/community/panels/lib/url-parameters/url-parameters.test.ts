import {
  getRecognizedUrlParameterKeys as communityGetRecognizedUrlParameterKeys,
  parseUrlParametersIntoState as communityParseUrlParametersIntoState,
  serializeUrlParameters as communitySerializeUrlParameters,
} from '@deck.gl-community/panels';
import { describe, expect, it } from 'vitest';

import {
  getRecognizedUrlParameterKeys,
  parseUrlParametersIntoState,
  serializeUrlParameters,
  serializeUrlSearchParams,
} from './url-parameters';

import type { URLParameter, URLParameterValue } from './url-parameters';

describe('URL parameter helpers', () => {
  it('uses the published parser, descriptor serializer, and recognized-key helper', () => {
    expect(getRecognizedUrlParameterKeys).toBe(communityGetRecognizedUrlParameterKeys);
    expect(parseUrlParametersIntoState).toBe(communityParseUrlParametersIntoState);
    expect(serializeUrlParameters).toBe(communitySerializeUrlParameters);
  });

  it('preserves scalar, repeated, empty, and missing values from supported URL inputs', () => {
    const inputs = [
      '?label=read&label=write&flag&note=%CE%BB+%26+%3F',
      new URLSearchParams('label=read&label=write&flag&note=%CE%BB+%26+%3F'),
      { label: ['read', 'write'], flag: '', note: 'λ & ?', missing: null },
    ];
    for (const input of inputs) {
      const state: Record<string, URLParameterValue> = {};
      const parsedKeys: string[] = [];
      const descriptors: URLParameter<typeof state>[] = ['label', 'flag', 'note', 'missing'].map(
        (name) => ({
          name,
          description: name,
          serialize: () => undefined,
          deserialize: (value, target) => {
            target[name] = value;
          },
        }),
      );

      const parsed = parseUrlParametersIntoState(state, descriptors, input, {
        onParsedParameter: (name, _value, usedKey) => parsedKeys.push(`${name}:${usedKey}`),
      });

      expect(parsed).toEqual({ label: ['read', 'write'], flag: '', note: 'λ & ?' });
      expect(state).toEqual(parsed);
      expect(parsedKeys).toEqual(['label:label', 'flag:flag', 'note:note']);
    }
  });

  it('keeps canonical key order, skips undefined outputs, and retains array-valued outputs', () => {
    const descriptors: URLParameter<Record<string, never>>[] = [
      { name: 'flag', description: 'Flag', serialize: () => '', deserialize: () => {} },
      {
        name: 'label',
        description: 'Labels',
        serialize: () => ['read', 'write'],
        deserialize: () => {},
      },
      {
        name: 'missing',
        description: 'Omitted',
        serialize: () => undefined,
        deserialize: () => {},
      },
    ];

    expect(getRecognizedUrlParameterKeys([...descriptors, descriptors[0]])).toEqual([
      'flag',
      'label',
      'missing',
    ]);
    expect(serializeUrlParameters({}, descriptors)).toEqual({ flag: '', label: ['read', 'write'] });
  });
});

describe('serializeUrlSearchParams', () => {
  it('keeps ISO timestamp colons readable', () => {
    const searchParams = new URLSearchParams({ time: '2026-07-05T22:45:16.012Z' });

    expect(serializeUrlSearchParams(searchParams)).toBe('time=2026-07-05T22:45:16.012Z');
  });

  it('preserves escaping, repeated values, and empty keys without mutating search params', () => {
    const searchParams = new URLSearchParams([
      ['time', '2026-07-05T22:45:16.012Z'],
      ['flag', ''],
      ['label', 'λ & ?'],
      ['label', '%3A'],
      ['last', ''],
    ]);
    const original = searchParams.toString();

    expect(serializeUrlSearchParams(searchParams)).toBe(
      'time=2026-07-05T22:45:16.012Z&flag&label=%CE%BB+%26+%3F&label=%253A&last',
    );
    expect(searchParams.toString()).toBe(original);
  });
});

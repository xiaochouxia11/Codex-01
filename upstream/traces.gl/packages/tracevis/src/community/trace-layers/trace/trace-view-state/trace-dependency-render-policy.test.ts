import { describe, expect, it } from 'vitest';

import {
  encodeSameProcessDependencyRef,
  encodeLocalSpanRef,
  encodeSpanRef,
  getSameProcessDependencyRefRowIndex,
} from '../trace-graph/trace-id-encoder';
import {
  buildTraceDependencyRenderPolicy,
  getTraceDependencyAggregateLineWidth,
  normalizeTraceDependencyRenderKeywords,
  prepareTraceDependencyRenderSource,
} from './trace-dependency-render-policy';

import type { SameProcessDependencyRef, TraceDependencyRef } from '../trace-graph/trace-id-encoder';
import type { TraceDependencyRenderGraph } from './trace-dependency-render-policy';

describe('trace dependency render policy', () => {
  it('normalizes and bounds keywords and numeric policy fields', () => {
    const keywords = Array.from({ length: 20 }, (_, index) => ` key-${index} `);
    keywords[1] = 'KEY-0';
    keywords[2] = ` ${'x'.repeat(100)} `;

    const policy = buildTraceDependencyRenderPolicy({
      dependencyDisplayMode: 'include',
      dependencyKeywords: keywords,
      minDependencyWaitTimeMs: -1,
      dependencyAggregationMode: 'exact',
      maxDependencyEdgesPerLayer: 1_000_000,
    });

    expect(policy.dependencyKeywords).toHaveLength(16);
    expect(policy.dependencyKeywords[0]).toBe('KEY-0');
    expect(policy.dependencyKeywords[1]).toBe('X'.repeat(80));
    expect(policy.minDependencyWaitTimeMs).toBe(0);
    expect(policy.maxDependencyEdgesPerLayer).toBe(100_000);
    expect(Object.isFrozen(policy)).toBe(true);
    expect(normalizeTraceDependencyRenderKeywords([' parent ', 'PARENT', '', 'submit'])).toEqual([
      'PARENT',
      'SUBMIT',
    ]);
  });

  it('preserves exact source identity for the unfiltered bounded fast path', () => {
    const refs = buildDependencyRefs(4);
    const prepared = prepareTraceDependencyRenderSource({
      dependencyRefs: refs,
      graph: createRenderGraph(),
      policy: buildTraceDependencyRenderPolicy({
        dependencyDisplayMode: 'all',
        dependencyKeywords: [],
        minDependencyWaitTimeMs: 0,
        dependencyAggregationMode: 'none',
        maxDependencyEdgesPerLayer: 10,
      }),
    });

    expect(prepared.dependencyRefs).toBe(refs);
    expect(prepared.stats).toEqual({
      inputDependencyCount: 4,
      matchedDependencyCount: 4,
      sampledDependencyCount: 4,
      aggregatedDependencyCount: 0,
      renderedDependencyCount: 4,
      omittedDependencyCount: 0,
    });
  });

  it('applies include, exclude, PARENT, and minimum-wait filters', () => {
    const refs = buildDependencyRefs(5);
    const graph = createRenderGraph({
      parents: new Set([1]),
      submits: new Set([2, 3]),
      waits: [2, 4, 6, 8, 10],
    });
    const included = prepareTraceDependencyRenderSource({
      dependencyRefs: refs,
      graph,
      policy: buildTraceDependencyRenderPolicy({
        dependencyDisplayMode: 'include',
        dependencyKeywords: ['parent', 'submit'],
        minDependencyWaitTimeMs: 5,
        dependencyAggregationMode: 'none',
        maxDependencyEdgesPerLayer: 20,
      }),
    });
    const excluded = prepareTraceDependencyRenderSource({
      dependencyRefs: refs,
      graph,
      policy: buildTraceDependencyRenderPolicy({
        dependencyDisplayMode: 'exclude',
        dependencyKeywords: ['submit'],
        minDependencyWaitTimeMs: 5,
        dependencyAggregationMode: 'none',
        maxDependencyEdgesPerLayer: 20,
      }),
    });

    expect(Array.from(included.dependencyRefs)).toEqual([refs[2], refs[3]]);
    expect(Array.from(excluded.dependencyRefs)).toEqual([refs[4]]);
  });

  it('samples matched candidates evenly and deterministically at large scale', () => {
    const dependencyRefs = buildGeneratedDependencySource(100_000);
    const graph = createRenderGraph();
    const policy = buildTraceDependencyRenderPolicy({
      dependencyDisplayMode: 'all',
      dependencyKeywords: [],
      minDependencyWaitTimeMs: 0,
      dependencyAggregationMode: 'none',
      maxDependencyEdgesPerLayer: 64,
    });

    const first = prepareTraceDependencyRenderSource({ dependencyRefs, graph, policy });
    const second = prepareTraceDependencyRenderSource({ dependencyRefs, graph, policy });

    expect(first.dependencyRefs.length).toBe(64);
    expect(first.dependencyRefs.materializedRefs).toBeInstanceOf(Float64Array);
    expect(first.dependencyRefs.materializedRefs).toHaveLength(64);
    expect(Array.from(first.dependencyRefs)).toEqual(Array.from(second.dependencyRefs));
    expect(first.dependencyRefs.at(0)).toBe(dependencyRefs.at(0));
    expect(first.dependencyRefs.at(63)).toBe(dependencyRefs.at(99_999));
    expect(first.stats.omittedDependencyCount).toBe(99_936);
  });

  it('combines exact endpoints without mixing visual semantics', () => {
    const refs = buildDependencyRefs(4);
    const graph = createRenderGraph({
      endpoints: [
        [0, 1],
        [0, 1],
        [0, 1],
        [1, 2],
      ],
      submits: new Set([2]),
      waits: [2, 8, 5, 1],
    });
    const prepared = prepareTraceDependencyRenderSource({
      dependencyRefs: refs,
      graph,
      policy: buildTraceDependencyRenderPolicy({
        dependencyDisplayMode: 'all',
        dependencyKeywords: [],
        minDependencyWaitTimeMs: 0,
        dependencyAggregationMode: 'exact',
        maxDependencyEdgesPerLayer: 20,
      }),
    });

    expect(Array.from(prepared.dependencyRefs)).toEqual([refs[1], refs[2], refs[3]]);
    expect(prepared.dependencyRefs.aggregateCounts).toEqual(Uint32Array.from([2, 1, 1]));
    expect(prepared.stats.aggregatedDependencyCount).toBe(1);
    expect(prepared.stats.renderedDependencyCount).toBe(3);
    expect(getTraceDependencyAggregateLineWidth(8)).toBe(4);
  });

  it('keeps dependencies with missing wait modes out of end-to-start aggregates', () => {
    const refs = buildDependencyRefs(3);
    const graph = createRenderGraph({
      endpoints: [
        [0, 1],
        [0, 1],
        [0, 1],
      ],
      waits: [2, 8, 100],
      waitModes: ['end-to-start', 'end-to-start', null],
    });
    const prepared = prepareTraceDependencyRenderSource({
      dependencyRefs: refs,
      graph,
      policy: buildTraceDependencyRenderPolicy({
        dependencyDisplayMode: 'all',
        dependencyKeywords: [],
        minDependencyWaitTimeMs: 0,
        dependencyAggregationMode: 'exact',
        maxDependencyEdgesPerLayer: 20,
      }),
    });

    expect(Array.from(prepared.dependencyRefs)).toEqual([refs[1], refs[2]]);
    expect(prepared.dependencyRefs.aggregateCounts).toEqual(Uint32Array.from([2, 1]));
    expect(prepared.stats.aggregatedDependencyCount).toBe(1);
    expect(prepared.stats.renderedDependencyCount).toBe(2);
  });
});

function buildDependencyRefs(count: number): SameProcessDependencyRef[] {
  return Array.from({ length: count }, (_, rowIndex) =>
    encodeSameProcessDependencyRef(encodeLocalSpanRef(0, rowIndex)),
  );
}

function buildGeneratedDependencySource(count: number) {
  return Object.freeze({
    length: count,
    at(index: number): SameProcessDependencyRef | undefined {
      return Number.isSafeInteger(index) && index >= 0 && index < count
        ? encodeSameProcessDependencyRef(encodeLocalSpanRef(0, index))
        : undefined;
    },
    *[Symbol.iterator](): Iterator<SameProcessDependencyRef> {
      for (let rowIndex = 0; rowIndex < count; rowIndex += 1) {
        yield encodeSameProcessDependencyRef(encodeLocalSpanRef(0, rowIndex));
      }
    },
  });
}

function createRenderGraph(
  options: {
    endpoints?: readonly (readonly [number, number])[];
    parents?: ReadonlySet<number>;
    submits?: ReadonlySet<number>;
    waits?: readonly number[];
    waitModes?: readonly ReturnType<TraceDependencyRenderGraph['getDependencyWaitMode']>[];
  } = {},
): TraceDependencyRenderGraph {
  const getRowIndex = (ref: TraceDependencyRef) =>
    getSameProcessDependencyRefRowIndex(ref as SameProcessDependencyRef);
  return {
    getDependencyStartSpan: (ref) => {
      const rowIndex = getRowIndex(ref);
      return encodeSpanRef(0, options.endpoints?.[rowIndex]?.[0] ?? rowIndex);
    },
    getDependencyEndSpan: (ref) => {
      const rowIndex = getRowIndex(ref);
      return encodeSpanRef(0, options.endpoints?.[rowIndex]?.[1] ?? rowIndex + 1);
    },
    getDependencyWaitTimeMs: (ref) => options.waits?.[getRowIndex(ref)] ?? 0,
    getDependencyWaitMode: (ref) =>
      options.waitModes ? (options.waitModes[getRowIndex(ref)] ?? null) : 'end-to-start',
    getDependencyIsParent: (ref) => options.parents?.has(getRowIndex(ref)) ?? false,
    getDependencyHasKeyword: (ref, keyword) =>
      keyword.toUpperCase() === 'SUBMIT' && (options.submits?.has(getRowIndex(ref)) ?? false),
    getDependencyBidirectional: () => false,
  };
}

import { describe, expect, it, vi } from 'vitest';

import {
  appendCrossProcessDependenciesFromEndpoints,
  buildCrossProcessDependenciesFromEndpoints,
} from './trace-cross-process-dependency-utils';
import { encodeSpanRef } from './trace-id-encoder';

import type { TraceCrossProcessDependencySpanRefLookup } from './trace-cross-process-dependency-utils';
import type {
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpoint,
  TraceCrossProcessEndpointId,
  TraceSpanId,
} from './trace-types';

describe('appendCrossProcessDependenciesFromEndpoints', () => {
  it('retains existing dependencies without reading them when no endpoint group is added', () => {
    const existingDependency = new Proxy({} as TraceCrossProcessDependency, {
      get() {
        throw new Error('Unexpected previous dependency access for an empty append.');
      },
    });
    const previousDependencies = [existingDependency];

    const appendResult = appendCrossProcessDependenciesFromEndpoints({
      crossProcessDependencies: previousDependencies,
      previousEndpointsByEndpointId: {},
      addedEndpointsByEndpointId: {},
      spanRefByRankAndSpanId: new Map(),
    });

    expect(appendResult.crossProcessDependencies).toBe(previousDependencies);
    expect(appendResult.newCrossProcessDependencies).toEqual([]);
  });

  it('reconstructs dedupe keys only for newly added matching endpoint groups', () => {
    const endpointId = 'matching-endpoint' as TraceCrossProcessEndpointId;
    const leftEndpoint = createCrossProcessDependencyEndpoint({
      endpointId,
      spanId: 'rank-zero-span' as TraceSpanId,
      spanRef: encodeSpanRef(0, 0),
      startRankNum: 0,
      endRankNum: 1,
    });
    const rightEndpoint = createCrossProcessDependencyEndpoint({
      endpointId,
      spanId: 'rank-one-span' as TraceSpanId,
      spanRef: encodeSpanRef(1, 0),
      startRankNum: 1,
      endRankNum: 0,
    });
    const spanRefByRankAndSpanId: TraceCrossProcessDependencySpanRefLookup = new Map([
      [0, new Map([[leftEndpoint.spanId, leftEndpoint.spanRef!]])],
      [1, new Map([[rightEndpoint.spanId, rightEndpoint.spanRef!]])],
    ]);
    const [matchingDependency] = buildCrossProcessDependenciesFromEndpoints(
      { [endpointId]: [leftEndpoint, rightEndpoint] },
      spanRefByRankAndSpanId,
    );
    if (!matchingDependency) {
      throw new Error('Expected an existing matching dependency.');
    }
    const unrelatedDependencyIdRead = vi.fn(() => {
      throw new Error('Unexpected dedupe-key allocation for an unrelated endpoint group.');
    });
    const unrelatedDependency: TraceCrossProcessDependency = {
      ...matchingDependency,
      endpointId: 'unrelated-endpoint' as TraceCrossProcessEndpointId,
      get dependencyId() {
        return unrelatedDependencyIdRead();
      },
    };
    const previousDependencies = [unrelatedDependency, matchingDependency];

    const appendResult = appendCrossProcessDependenciesFromEndpoints({
      crossProcessDependencies: previousDependencies,
      previousEndpointsByEndpointId: { [endpointId]: [leftEndpoint] },
      addedEndpointsByEndpointId: { [endpointId]: [rightEndpoint] },
      spanRefByRankAndSpanId,
    });

    expect(appendResult.crossProcessDependencies).toBe(previousDependencies);
    expect(appendResult.newCrossProcessDependencies).toEqual([]);
    expect(unrelatedDependencyIdRead).not.toHaveBeenCalled();
  });

  it('still appends genuine dependencies from matching newly ready endpoint groups', () => {
    const endpointId = 'new-endpoint' as TraceCrossProcessEndpointId;
    const leftEndpoint = createCrossProcessDependencyEndpoint({
      endpointId,
      spanId: 'existing-span' as TraceSpanId,
      spanRef: encodeSpanRef(0, 0),
      startRankNum: 0,
      endRankNum: 1,
    });
    const rightEndpoint = createCrossProcessDependencyEndpoint({
      endpointId,
      spanId: 'new-span' as TraceSpanId,
      spanRef: encodeSpanRef(1, 0),
      startRankNum: 1,
      endRankNum: 0,
    });

    const appendResult = appendCrossProcessDependenciesFromEndpoints({
      crossProcessDependencies: [],
      previousEndpointsByEndpointId: { [endpointId]: [leftEndpoint] },
      addedEndpointsByEndpointId: { [endpointId]: [rightEndpoint] },
      spanRefByRankAndSpanId: new Map([
        [0, new Map([[leftEndpoint.spanId, leftEndpoint.spanRef!]])],
        [1, new Map([[rightEndpoint.spanId, rightEndpoint.spanRef!]])],
      ]),
    });

    expect(appendResult.newCrossProcessDependencies).toHaveLength(1);
    expect(appendResult.crossProcessDependencies).toEqual(appendResult.newCrossProcessDependencies);
    expect(appendResult.newCrossProcessDependencies[0]).toMatchObject({
      endpointId,
      startSpanRef: leftEndpoint.spanRef,
      endSpanRef: rightEndpoint.spanRef,
    });
  });
});

/** Creates one explicitly targeted cross-process endpoint for append-only dependency fixtures. */
function createCrossProcessDependencyEndpoint(params: {
  /** Stable communication endpoint id shared by the two ranks. */
  readonly endpointId: TraceCrossProcessEndpointId;
  /** Stable source span id owned by this endpoint. */
  readonly spanId: TraceSpanId;
  /** Store-finalized runtime span ref owned by this endpoint. */
  readonly spanRef: SpanRef;
  /** Rank that owns the source span. */
  readonly startRankNum: number;
  /** Exact remote rank targeted by the endpoint. */
  readonly endRankNum: number;
}): TraceCrossProcessEndpoint {
  return {
    type: 'cross-process-dependency-endpoint',
    endpointId: params.endpointId,
    spanId: params.spanId,
    spanRef: params.spanRef,
    startRankNum: params.startRankNum,
    endRankNum: params.endRankNum,
    waitTimeMs: 0,
    waiting: false,
    waitNotFinished: false,
  };
}

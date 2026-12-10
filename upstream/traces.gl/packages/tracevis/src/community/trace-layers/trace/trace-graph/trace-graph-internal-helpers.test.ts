import { describe, expect, it, vi } from 'vitest';

import { getDirectParentSpanRefs } from './trace-graph-internal-helpers';

import type { TraceGraph } from './trace-graph';
import type { SameProcessDependencyRef } from './trace-id-encoder';
import type { SpanRef } from './trace-types';

describe('trace graph internal helpers', () => {
  it('deduplicates high-fan-in parent refs with one source lookup per dependency', () => {
    const parentCount = 50_000;
    const dependencyRefs = Array.from(
      { length: parentCount * 2 },
      (_entry, index) => index as SameProcessDependencyRef,
    );
    const getDependencySourceStartSpan = vi.fn(
      (dependencyRef: SameProcessDependencyRef) => (Number(dependencyRef) % parentCount) as SpanRef,
    );
    const traceGraph = {
      outgoingDependencyAdjacency: [0],
      getSpanIncomingParentDependencyRefs: () => dependencyRefs,
      getDependencySourceStartSpan,
    } as unknown as Readonly<TraceGraph>;

    const parentSpanRefs = getDirectParentSpanRefs(traceGraph, 0 as SpanRef);

    expect(parentSpanRefs).toHaveLength(parentCount);
    expect(parentSpanRefs[0]).toBe(0);
    expect(parentSpanRefs[parentCount - 1]).toBe(parentCount - 1);
    expect(getDependencySourceStartSpan).toHaveBeenCalledTimes(dependencyRefs.length);
  });
});

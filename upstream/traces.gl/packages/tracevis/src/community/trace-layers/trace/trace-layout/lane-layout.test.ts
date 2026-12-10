import { describe, expect, it } from 'vitest';

import { encodeSpanRef } from '../trace-graph/trace-id-encoder';
import { brand } from '../trace-graph/trace-types';
import {
  getSpanExtremalTiming,
  kahnLaneLayout,
  layoutLanesByOverlap,
  sortSpansByTime,
} from './lane-layout';

import type { SpanRef, TraceSpan } from '../trace-graph/trace-types';

/** Test user data with optional parent metadata. */
type TestSpanUserData = {
  /** Optional parent span ref used by lane parent-order fixtures. */
  parentSpanRef?: SpanRef;
  traceId?: string;
};

/** Creates a TraceSpan fixture for lane layout tests. */
const makeSpan = (
  id: number,
  startTimeMs: number,
  durationMs: number,
  parentId?: number,
  extraTimings?: TraceSpan['timings'],
  status: 'not-started' | 'not-finished' | 'finished' = 'finished',
  traceId?: string,
): TraceSpan<TestSpanUserData> & {
  /** Canonical runtime span ref assigned to the fixture. */
  spanRef: SpanRef;
} => {
  const spanId = brand<'block', string>(`span:${id}`);
  const spanRef = encodeSpanRef(0, id);
  const endTimeMs = startTimeMs + durationMs;
  const userData =
    parentId || traceId
      ? {
          ...(parentId ? { parentSpanRef: encodeSpanRef(0, parentId) } : {}),
          ...(traceId ? { traceId } : {}),
        }
      : undefined;
  return {
    type: 'trace-span',
    spanRef,
    spanId,
    threadId: brand<'stream', string>('stream:test'),
    processName: 'rank-1',
    name: `span-${id}`,
    keywords: [],
    primaryTimingKey: 'test',
    timings: {
      test: {
        status,
        startTimeMs,
        endTimeMs,
        durationMs,
        durationMsAsString: `${durationMs}ms`,
      },
      ...(extraTimings ?? {}),
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
    userData,
  };
};

/** Retrieves a parent ref from test fixture user data. */
const getParentSpanRef = (span: TraceSpan<TestSpanUserData>) => span.userData?.parentSpanRef;

/** Retrieves a soft trace-affinity key from test fixture user data. */
const getLaneAffinityKey = (span: TraceSpan<TestSpanUserData>) => span.userData?.traceId;

/** Returns the generated lane count represented by one lane-assignment result. */
const getLaneCount = (lanes: readonly { lane: number }[]): number =>
  lanes.reduce((maxLane, assignment) => Math.max(maxLane, assignment.lane), -1) + 1;

/** Asserts that no pair of finite normalized overlapping spans shares one generated lane. */
const expectNoSameLaneOverlap = (
  lanes: readonly {
    /** Source span assigned to one generated lane. */
    span: TraceSpan<TestSpanUserData>;
    /** Generated lane index assigned to the source span. */
    lane: number;
  }[],
  maxTimeMs?: number,
): void => {
  for (let leftIndex = 0; leftIndex < lanes.length; leftIndex += 1) {
    const leftAssignment = lanes[leftIndex]!;
    const leftTiming = getSpanExtremalTiming(leftAssignment.span, maxTimeMs);
    const leftEndTimeMs = Math.max(leftTiming.endTimeMs, leftTiming.startTimeMs + 1);
    for (let rightIndex = leftIndex + 1; rightIndex < lanes.length; rightIndex += 1) {
      const rightAssignment = lanes[rightIndex]!;
      const rightTiming = getSpanExtremalTiming(rightAssignment.span, maxTimeMs);
      const rightEndTimeMs = Math.max(rightTiming.endTimeMs, rightTiming.startTimeMs + 1);
      const overlaps =
        leftTiming.startTimeMs < rightEndTimeMs && rightTiming.startTimeMs < leftEndTimeMs;
      if (overlaps) {
        expect(leftAssignment.lane).not.toBe(rightAssignment.lane);
      }
    }
  }
};

/** Asserts that every visible fixture parent stays on or above its child lane. */
const expectNoUpwardParentLanes = (
  lanes: readonly {
    /** Source span assigned to one generated lane. */
    span: TraceSpan<TestSpanUserData>;
    /** Generated lane index assigned to the source span. */
    lane: number;
  }[],
): void => {
  const laneBySpanRef = new Map(lanes.map(({ span, lane }) => [span.spanRef, lane]));
  for (const { span, lane } of lanes) {
    const parentLane = span.userData?.parentSpanRef
      ? laneBySpanRef.get(span.userData.parentSpanRef)
      : undefined;
    if (parentLane != null) {
      expect(lane).toBeGreaterThanOrEqual(parentLane);
    }
  }
};

describe('sortSpansByTime', () => {
  it('sorts by start time then longer duration first', () => {
    const spans = [makeSpan(1, 0, 4), makeSpan(2, 0, 10), makeSpan(3, 1, 2)];

    const sortedIds = sortSpansByTime(spans).map((span) => span.spanId);
    expect(sortedIds).toEqual([
      brand<'block', string>('span:2'),
      brand<'block', string>('span:1'),
      brand<'block', string>('span:3'),
    ]);
  });
});

describe('kahnLaneLayout', () => {
  it('places nested spans on deeper lanes than parents when available', () => {
    const spans = [
      makeSpan(1, 0, 10),
      makeSpan(2, 2, 4, 1),
      makeSpan(3, 3, 2, 2),
      makeSpan(4, 6, 3),
    ];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(2);
    expect(lanesById.get(brand<'block', string>('span:4'))).toBe(1);
  });

  it('falls back to overlap packing when nested lane is spaned', () => {
    const spans = [makeSpan(1, 0, 10), makeSpan(2, 1, 10), makeSpan(3, 2, 2, 1)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(2);
  });

  it('does not expand the overlap budget for a parent that sorts after its child', () => {
    const spans = [makeSpan(1, 10, 5), makeSpan(2, 0, 5, 1)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(0);
  });

  it('keeps disjoint malformed parent timing inside the overlap budget', () => {
    const spans = [makeSpan(1, 10, 5), makeSpan(2, 0, 5, 1), makeSpan(3, 5, 5)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(0);
  });

  it('keeps sequential tiny spans in one lane', () => {
    const spans = Array.from({ length: 2_000 }, (_, index) => makeSpan(index, index * 2, 1));

    const lanes = kahnLaneLayout(spans);

    expect(lanes).toHaveLength(spans.length);
    expect(new Set(lanes.map(({ lane }) => lane))).toEqual(new Set([0]));
  });

  it('assigns deeply nested spans without repeatedly scanning all occupied lanes', () => {
    const spans = Array.from({ length: 5_000 }, (_, index) =>
      makeSpan(index, index, 10_000 - index),
    );

    const lanes = kahnLaneLayout(spans);

    expect(lanes).toHaveLength(spans.length);
    expect(lanes.at(0)?.lane).toBe(0);
    expect(lanes.at(-1)?.lane).toBe(spans.length - 1);
  });

  it('handles cyclic parent hints without infinite recursion', () => {
    const spans = [makeSpan(1, 0, 10, 2), makeSpan(2, 1, 8, 1)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
  });

  it('compacts disjoint deep parent chains without exhausting the JavaScript call stack', () => {
    const spanCount = 20_000;
    const spans = Array.from({ length: spanCount }, (_, index) =>
      makeSpan(index, index, 1, index + 1 < spanCount ? index + 1 : undefined),
    );

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });

    expect(lanes).toHaveLength(spanCount);
    expect(lanes[0]?.lane).toBe(0);
    expect(lanes.at(-1)?.lane).toBe(0);
  });

  it('compacts an idle recurring affinity lane instead of leaving an empty row', () => {
    const spans = [
      makeSpan(1, 0, 10),
      makeSpan(2, 1, 4, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 10, 5, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(0);
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
  });

  it('compacts an idle raw-key lane when compact affinity is disabled', () => {
    const spans = [
      makeSpan(1, 0, 10),
      makeSpan(2, 1, 4, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 10, 5, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: false, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(0);
  });

  it('keeps active same-affinity spans on nearby fitting lanes', () => {
    const spans = [
      makeSpan(1, 0, 20),
      makeSpan(2, 1, 10, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 3, 1, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(4, 5, 1, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(2);
    expect(lanesById.get(brand<'block', string>('span:4'))).toBe(2);
  });

  it('compacts a same-affinity child into the uppermost legal fitting lane', () => {
    const spans = [
      makeSpan(1, 0, 20, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(2, 1, 4, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 2, 2, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(4, 5, 1, 1, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getParentSpanRef,
      getLaneAffinityKey,
    });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(2);
    expect(lanesById.get(brand<'block', string>('span:4'))).toBe(1);
  });

  it('keeps a new affinity group out of another active trace lane when an unclaimed legal lane fits', () => {
    const spans = [
      makeSpan(1, 0, 10),
      makeSpan(2, 1, 4, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 1, 1),
      makeSpan(4, 1, 1),
      makeSpan(5, 3, 1, undefined, undefined, 'finished', 'trace-b'),
      makeSpan(6, 4, 2, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).not.toBe(
      lanesById.get(brand<'block', string>('span:4')),
    );
    expect(lanesById.get(brand<'block', string>('span:5'))).not.toBe(
      lanesById.get(brand<'block', string>('span:6')),
    );
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
  });

  it('keeps an active affinity band together before similar-duration foreign work', () => {
    const spans = [
      makeSpan(1, 0, 20),
      makeSpan(2, 1, 10, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 1, 1),
      makeSpan(4, 1, 1),
      makeSpan(5, 1, 1),
      makeSpan(6, 3, 6, undefined, undefined, 'finished', 'trace-b'),
      makeSpan(7, 5, 5, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(8, 5, 5, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));
    const affinityBandLanes = [
      lanesById.get(brand<'block', string>('span:2'))!,
      lanesById.get(brand<'block', string>('span:7'))!,
      lanesById.get(brand<'block', string>('span:8'))!,
    ].sort((left, right) => left - right);

    expect(affinityBandLanes).toEqual([1, 2, 3]);
    expect(lanesById.get(brand<'block', string>('span:6'))).toBeGreaterThan(
      affinityBandLanes.at(-1)!,
    );
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
  });

  it('preserves legacy future home-band reservations for active affinity work', () => {
    const spans = [
      makeSpan(1, 0, 20),
      makeSpan(2, 1, 10, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 1, 1),
      makeSpan(4, 1, 1),
      makeSpan(5, 1, 1),
      makeSpan(6, 3, 6, undefined, undefined, 'finished', 'trace-b'),
      makeSpan(7, 5, 5, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(8, 5, 5, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getLaneAffinityKey,
      laneOrderingPolicy: 'legacy',
    });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:6'))).toBe(4);
    expect(lanesById.get(brand<'block', string>('span:7'))).toBe(2);
    expect(lanesById.get(brand<'block', string>('span:8'))).toBe(3);
  });

  it('reuses a foreign affinity lane rather than creating an extra lane when it is the only legal fit', () => {
    const spans = [
      makeSpan(1, 0, 10),
      makeSpan(2, 1, 1, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 3, 1, undefined, undefined, 'finished', 'trace-b'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(1);
    expect(lanes.reduce((maxLane, { lane }) => Math.max(maxLane, lane), -Infinity)).toBe(1);
  });

  it('does not let affinity override overlap safety', () => {
    const spans = [
      makeSpan(1, 0, 10),
      makeSpan(2, 1, 4, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 4, 4, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(2);
  });

  it('does not let affinity override parent depth', () => {
    const spans = [
      makeSpan(1, 0, 1, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(2, 2, 8),
      makeSpan(3, 3, 1, 2, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getParentSpanRef,
      getLaneAffinityKey,
    });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(1);
  });
});

describe('kahnLaneLayout', () => {
  it('keeps disjoint parent hints inside the overlap budget', () => {
    const spans = [makeSpan(1, 10, 5), makeSpan(2, 0, 5, 1)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(0);
  });

  it('keeps the earliest ready span ahead of later roots when parent precedence unlocks it', () => {
    const spans = [makeSpan(1, 0, 10), makeSpan(2, 1, 2, 1), makeSpan(3, 1.5, 1)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(2);
  });

  it('renumbers a later longer root above a shorter overlapping root', () => {
    const spans = [makeSpan(1, 0, 5), makeSpan(2, 1, 20)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(0);
  });

  it('keeps cyclic residues deterministic by falling back to time order', () => {
    const spans = [makeSpan(1, 0, 10, 2), makeSpan(2, 1, 8, 1)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
  });

  it('finishes dense overlapping affinity batches without rescanning every spaned lane', () => {
    const spanCount = 20_000;
    const spans = Array.from({ length: spanCount }, (_, index) =>
      makeSpan(index, 0, 10, undefined, undefined, 'finished', 'trace-a'),
    );

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });

    expect(lanes).toHaveLength(spanCount);
    expect(lanes[0]?.lane).toBe(0);
    expect(lanes.at(-1)?.lane).toBe(spanCount - 1);
  });

  it('uses a free bounded-affinity fallback without expanding height', () => {
    const spans = [
      ...Array.from({ length: 61 }, (_, index) =>
        makeSpan(
          index,
          0,
          index === 60 ? 1 : 100,
          undefined,
          undefined,
          'finished',
          index === 0 ? 'trace-a' : undefined,
        ),
      ),
      makeSpan(100, 2, 1, undefined, undefined, 'finished', 'trace-b'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const overlapLanes = layoutLanesByOverlap(spans);

    expect(getLaneCount(lanes)).toBe(61);
    expect(getLaneCount(lanes)).toBe(getLaneCount(overlapLanes));
    expect(
      lanes.find(({ span }) => span.spanId === brand<'block', string>('span:100'))?.lane,
    ).toBeLessThan(61);
  });

  it('keeps a later longer span shallow without increasing the overlap budget', () => {
    const spans = [makeSpan(1, 0, 3), makeSpan(2, 1, 9)];

    const lanes = kahnLaneLayout(spans);
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(1);
  });

  it('keeps no-hint duration-band lanes exact across finite islands', () => {
    const maxTimeMs = 40;
    const spans = [
      makeSpan(1, 0, 4),
      makeSpan(2, 1, 19),
      makeSpan(3, 24, 0),
      makeSpan(4, 24, 0),
      makeSpan(5, 30, 0, undefined, undefined, 'not-finished'),
    ];

    const lanes = kahnLaneLayout(spans, { maxTimeMs });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).not.toBe(
      lanesById.get(brand<'block', string>('span:4')),
    );
    expect(lanesById.get(brand<'block', string>('span:5'))).toBe(0);
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans, { maxTimeMs })));
    expectNoSameLaneOverlap(lanes, maxTimeMs);
  });

  it('keeps zero-width affinity points inside the overlap budget', () => {
    const spans = [
      makeSpan(1, 0, 0, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(2, 0, 0, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 1, 0, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).not.toBe(
      lanesById.get(brand<'block', string>('span:2')),
    );
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoSameLaneOverlap(lanes);
  });

  it('keeps open affinity spans occupying their lane through max time', () => {
    const maxTimeMs = 25_000;
    const spans = [
      makeSpan(1, 0, 0, undefined, undefined, 'not-finished', 'trace-a'),
      makeSpan(2, 10_000, 1, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getLaneAffinityKey,
      maxTimeMs,
    });
    const overlapLanes = layoutLanesByOverlap(spans, { maxTimeMs });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).not.toBe(
      lanesById.get(brand<'block', string>('span:2')),
    );
    expect(getLaneCount(lanes)).toBe(getLaneCount(overlapLanes));
    expectNoSameLaneOverlap(lanes, maxTimeMs);
  });

  it('lets an unparented long affinity span beat an older short home lane', () => {
    const spans = [
      makeSpan(1, 0, 10),
      makeSpan(2, 1, 2, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(3, 20, 5),
      makeSpan(4, 21, 20, undefined, undefined, 'finished', 'trace-a'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:4'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(1);
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoSameLaneOverlap(lanes);
  });

  it('keeps recurring duration bands ordered below a longer affinity root', () => {
    const spans = [
      makeSpan(1, 0, 100, undefined, undefined, 'finished', 'long-root'),
      makeSpan(2, 1, 9, undefined, undefined, 'finished', 'role-a'),
      makeSpan(3, 1, 5),
      makeSpan(4, 1, 3, undefined, undefined, 'finished', 'role-b'),
      makeSpan(5, 20, 9, undefined, undefined, 'finished', 'role-a'),
      makeSpan(6, 20, 3, undefined, undefined, 'finished', 'role-b'),
    ];

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));
    const roleALane = lanesById.get(brand<'block', string>('span:2'))!;
    const roleBLane = lanesById.get(brand<'block', string>('span:4'))!;
    const foreignLane = lanesById.get(brand<'block', string>('span:3'))!;

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(roleALane).toBeLessThan(foreignLane);
    expect(foreignLane).toBeLessThan(roleBLane);
    expect(lanesById.get(brand<'block', string>('span:5'))).toBe(roleALane);
    expect(lanesById.get(brand<'block', string>('span:6'))).toBe(roleBLane);
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoSameLaneOverlap(lanes);
  });

  it('remaps disconnected long islands locally without shifting later recurring bursts', () => {
    const spans = [
      makeSpan(1, 0, 4),
      makeSpan(2, 1, 19),
      makeSpan(3, 100, 8, undefined, undefined, 'finished', 'role-a'),
      makeSpan(4, 101, 6, undefined, undefined, 'finished', 'role-b'),
      makeSpan(5, 110, 8, undefined, undefined, 'finished', 'role-a'),
      makeSpan(6, 111, 6, undefined, undefined, 'finished', 'role-b'),
    ];
    const burstSpans = spans.slice(2);

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });
    const burstOnlyLanes = kahnLaneLayout(burstSpans, {
      compactLaneAffinity: true,
      getLaneAffinityKey,
    });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));
    const burstOnlyLanesById = new Map(burstOnlyLanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBeLessThan(
      lanesById.get(brand<'block', string>('span:1'))!,
    );
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(
      lanesById.get(brand<'block', string>('span:5')),
    );
    expect(lanesById.get(brand<'block', string>('span:4'))).toBe(
      lanesById.get(brand<'block', string>('span:6')),
    );
    for (const span of burstSpans) {
      expect(lanesById.get(span.spanId)).toBe(burstOnlyLanesById.get(span.spanId));
    }
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoSameLaneOverlap(lanes);
  });

  it('keeps a longer overlapping child below its parent', () => {
    const spans = [makeSpan(1, 0, 4), makeSpan(2, 1, 19, 1)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBeLessThan(
      lanesById.get(brand<'block', string>('span:2'))!,
    );
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoUpwardParentLanes(lanes);
    expectNoSameLaneOverlap(lanes);
  });

  it('adds one lane when strict parent direction exceeds overlap width', () => {
    const spans = [makeSpan(1, 0, 2), makeSpan(2, 1, 2, 1), makeSpan(3, 2, 2, 2)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });

    expect(getLaneCount(layoutLanesByOverlap(spans))).toBe(2);
    expect(getLaneCount(lanes)).toBe(3);
    expectNoUpwardParentLanes(lanes);
    expectNoSameLaneOverlap(lanes);
  });

  it('reorders a cross-island parent shallow before growing beyond a feasible budget', () => {
    const spans = [
      makeSpan(1, 0, 10),
      makeSpan(2, 0, 9),
      makeSpan(3, 0, 1),
      makeSpan(4, 20, 2, 3),
      makeSpan(5, 21, 2, 4),
    ];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });

    expect(getLaneCount(layoutLanesByOverlap(spans))).toBe(3);
    expect(getLaneCount(lanes)).toBe(3);
    expectNoUpwardParentLanes(lanes);
    expectNoSameLaneOverlap(lanes);
  });

  it('does not invert a disjoint parent after island-local remapping', () => {
    const spans = [makeSpan(1, 0, 3), makeSpan(2, 1, 9), makeSpan(3, 20, 5, 1)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });

    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoUpwardParentLanes(lanes);
    expectNoSameLaneOverlap(lanes);
  });

  it('does not invert a later-starting parent after island-local remapping', () => {
    const spans = [makeSpan(1, 10, 3), makeSpan(2, 0, 1, 1), makeSpan(3, 10, 10)];

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });

    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoUpwardParentLanes(lanes);
    expectNoSameLaneOverlap(lanes);
  });

  it('compacts many disconnected affinity components without growing lanes', () => {
    const spanCount = 20_000;
    const spans = Array.from({ length: spanCount }, (_, index) =>
      makeSpan(index, index * 2, 1, undefined, undefined, 'finished', 'trace-a'),
    );

    const lanes = kahnLaneLayout(spans, { compactLaneAffinity: true, getLaneAffinityKey });

    expect(lanes).toHaveLength(spanCount);
    expect(lanes[0]?.lane).toBe(0);
    expect(lanes.at(-1)?.lane).toBe(0);
  });

  it('keeps deep disjoint parent chains within one overlap lane', () => {
    const spanCount = 20_000;
    const spans = Array.from({ length: spanCount }, (_, index) =>
      makeSpan(index, index, 1, index + 1 < spanCount ? index + 1 : undefined),
    );

    const lanes = kahnLaneLayout(spans, { getParentSpanRef });

    expect(lanes).toHaveLength(spanCount);
    expect(lanes[0]?.lane).toBe(0);
    expect(lanes.at(-1)?.lane).toBe(0);
  });
});

describe('lane ordering policies', () => {
  it.each([
    {
      laneOrderingPolicy: 'compact',
      parentDirection: 'non-upward',
      expectedLaneCount: 3,
    },
    {
      laneOrderingPolicy: 'duration-bands',
      parentDirection: 'non-upward',
      expectedLaneCount: 3,
    },
    {
      laneOrderingPolicy: 'affinity-bands',
      parentDirection: 'non-upward',
      expectedLaneCount: 3,
    },
    {
      laneOrderingPolicy: 'compact',
      parentDirection: 'allow-upward',
      expectedLaneCount: 2,
    },
    {
      laneOrderingPolicy: 'duration-bands',
      parentDirection: 'allow-upward',
      expectedLaneCount: 2,
    },
    {
      laneOrderingPolicy: 'affinity-bands',
      parentDirection: 'allow-upward',
      expectedLaneCount: 2,
    },
  ] as const)(
    'keeps $laneOrderingPolicy + $parentDirection within its intended parent budget',
    ({ laneOrderingPolicy, parentDirection, expectedLaneCount }) => {
      const spans = [makeSpan(1, 0, 2), makeSpan(2, 1, 2, 1), makeSpan(3, 2, 2, 2)];

      const lanes = kahnLaneLayout(spans, {
        getParentSpanRef,
        laneOrderingPolicy,
        parentDirection,
      });

      expect(getLaneCount(lanes)).toBe(expectedLaneCount);
      expectNoSameLaneOverlap(lanes);
      if (parentDirection === 'non-upward') {
        expectNoUpwardParentLanes(lanes);
      } else {
        expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
      }
    },
  );

  it('defaults to duration bands with non-upward parent direction', () => {
    const spans = [makeSpan(1, 0, 4), makeSpan(2, 1, 19, 1)];

    const defaultLanes = kahnLaneLayout(spans, { getParentSpanRef });
    const explicitLanes = kahnLaneLayout(spans, {
      getParentSpanRef,
      laneOrderingPolicy: 'duration-bands',
      parentDirection: 'non-upward',
    });

    expect(defaultLanes.map(({ span, lane }) => [span.spanId, lane])).toEqual(
      explicitLanes.map(({ span, lane }) => [span.spanId, lane]),
    );
    expectNoUpwardParentLanes(defaultLanes);
  });

  it.each(['compact', 'duration-bands', 'affinity-bands'] as const)(
    'preserves non-upward parent chains when source-lane edges cycle under %s',
    (laneOrderingPolicy) => {
      const spans = [
        makeSpan(1, 0, 4, undefined, undefined, 'finished', 'trace-a'),
        makeSpan(2, 0, 8, 1, undefined, 'finished', 'trace-a'),
        makeSpan(3, 6, 6, 2, undefined, 'finished', 'trace-a'),
      ];

      const lanes = kahnLaneLayout(spans, {
        getParentSpanRef,
        getLaneAffinityKey,
        laneOrderingPolicy,
        parentDirection: 'non-upward',
      });
      const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

      expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
      expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
      expect(lanesById.get(brand<'block', string>('span:3'))).toBe(2);
      expect(getLaneCount(lanes)).toBe(3);
      expectNoUpwardParentLanes(lanes);
      expectNoSameLaneOverlap(lanes);
    },
  );

  it('does not add an aesthetic-only lane while repairing a cyclic source-lane order', () => {
    const spans = [
      makeSpan(1, 5, 1, 2),
      makeSpan(2, 2, 4, 3),
      makeSpan(3, 2, 3),
      makeSpan(4, 1, 2, 3),
    ];

    const lanes = kahnLaneLayout(spans, {
      getParentSpanRef,
      laneOrderingPolicy: 'compact',
      parentDirection: 'non-upward',
    });

    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoUpwardParentLanes(lanes);
    expectNoSameLaneOverlap(lanes);
  });

  it.each(['compact', 'duration-bands', 'affinity-bands'] as const)(
    'reuses a compatible target lane after parent remapping under %s',
    (laneOrderingPolicy) => {
      const spans = [
        makeSpan(1, 6, 3),
        makeSpan(2, 6, 7, 1, undefined, 'finished', 'trace-a'),
        makeSpan(3, 11, 7),
        makeSpan(4, 16, 3, 1, undefined, 'finished', 'trace-a'),
      ];

      const lanes = kahnLaneLayout(spans, {
        getParentSpanRef,
        getLaneAffinityKey,
        laneOrderingPolicy,
        parentDirection: 'non-upward',
      });
      const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

      expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
      expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
      expect(lanesById.get(brand<'block', string>('span:3'))).toBe(0);
      expect(lanesById.get(brand<'block', string>('span:4'))).toBe(1);
      expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
      expectNoUpwardParentLanes(lanes);
      expectNoSameLaneOverlap(lanes);
    },
  );

  it('preserves the pre-policy Kahn layout under legacy ordering', () => {
    const spans = [
      makeSpan(1, 10, 5, undefined, undefined, 'finished', 'trace-a'),
      makeSpan(2, 0, 5, 1, undefined, 'finished', 'trace-a'),
      makeSpan(3, 5, 5, undefined, undefined, 'finished', 'trace-b'),
    ];

    const legacyLanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getParentSpanRef,
      getLaneAffinityKey,
      laneOrderingPolicy: 'legacy',
      parentDirection: 'allow-upward',
    });
    const legacyLaneById = new Map(legacyLanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(legacyLaneById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(legacyLaneById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(legacyLaneById.get(brand<'block', string>('span:3'))).toBe(0);
    expectNoSameLaneOverlap(legacyLanes);
  });

  it('keeps compact ordering chronological instead of promoting a later long span', () => {
    const spans = [makeSpan(1, 0, 3), makeSpan(2, 1, 9)];

    const compactLanes = kahnLaneLayout(spans, {
      laneOrderingPolicy: 'compact',
      parentDirection: 'allow-upward',
    });
    const durationLanes = kahnLaneLayout(spans, {
      laneOrderingPolicy: 'duration-bands',
      parentDirection: 'allow-upward',
    });
    const compactLaneById = new Map(compactLanes.map(({ span, lane }) => [span.spanId, lane]));
    const durationLaneById = new Map(durationLanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(compactLaneById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(compactLaneById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(durationLaneById.get(brand<'block', string>('span:2'))).toBe(0);
    expect(durationLaneById.get(brand<'block', string>('span:1'))).toBe(1);
    expectNoSameLaneOverlap(compactLanes);
    expectNoSameLaneOverlap(durationLanes);
  });

  it('keeps a screenshot-shaped long duration band shallow while recurring rows stay aligned', () => {
    const spans = [
      makeSpan(1, 0, 4),
      makeSpan(2, 1, 60),
      makeSpan(3, 5, 3, undefined, undefined, 'finished', 'role-a'),
      makeSpan(4, 5, 2, undefined, undefined, 'finished', 'role-b'),
      makeSpan(5, 5, 1, undefined, undefined, 'finished', 'role-c'),
      makeSpan(6, 15, 3, undefined, undefined, 'finished', 'role-a'),
      makeSpan(7, 15, 2, undefined, undefined, 'finished', 'role-b'),
      makeSpan(8, 15, 1, undefined, undefined, 'finished', 'role-c'),
      makeSpan(9, 25, 3, undefined, undefined, 'finished', 'role-a'),
      makeSpan(10, 25, 2, undefined, undefined, 'finished', 'role-b'),
      makeSpan(11, 25, 1, undefined, undefined, 'finished', 'role-c'),
    ];

    const lanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getLaneAffinityKey,
      laneOrderingPolicy: 'duration-bands',
    });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(
      lanesById.get(brand<'block', string>('span:6')),
    );
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(
      lanesById.get(brand<'block', string>('span:9')),
    );
    expect(lanesById.get(brand<'block', string>('span:4'))).toBe(
      lanesById.get(brand<'block', string>('span:7')),
    );
    expect(lanesById.get(brand<'block', string>('span:4'))).toBe(
      lanesById.get(brand<'block', string>('span:10')),
    );
    expect(lanesById.get(brand<'block', string>('span:5'))).toBe(
      lanesById.get(brand<'block', string>('span:8')),
    );
    expect(lanesById.get(brand<'block', string>('span:5'))).toBe(
      lanesById.get(brand<'block', string>('span:11')),
    );
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoSameLaneOverlap(lanes);
  });

  it('keeps non-transitive 16/9 and 5/3 duration strata contiguous', () => {
    const spans = [
      makeSpan(1, 0, 7),
      makeSpan(2, 1, 16, undefined, undefined, 'finished', 'role-a'),
      makeSpan(3, 2, 9, undefined, undefined, 'finished', 'role-a'),
      makeSpan(4, 3, 5, undefined, undefined, 'finished', 'role-a'),
      makeSpan(5, 4, 3, undefined, undefined, 'finished', 'role-a'),
    ];

    const lanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getLaneAffinityKey,
      laneOrderingPolicy: 'duration-bands',
    });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));
    const sixteenLane = lanesById.get(brand<'block', string>('span:2'))!;
    const nineLane = lanesById.get(brand<'block', string>('span:3'))!;
    const fiveLane = lanesById.get(brand<'block', string>('span:4'))!;
    const threeLane = lanesById.get(brand<'block', string>('span:5'))!;
    const foreignLane = lanesById.get(brand<'block', string>('span:1'))!;

    expect(Math.abs(sixteenLane - nineLane)).toBe(1);
    expect(Math.abs(fiveLane - threeLane)).toBe(1);
    expect(Math.max(sixteenLane, nineLane)).toBeLessThan(Math.min(fiveLane, threeLane));
    expect(
      foreignLane < Math.min(sixteenLane, nineLane) ||
        foreignLane > Math.max(sixteenLane, nineLane),
    ).toBe(true);
    expect(
      foreignLane < Math.min(fiveLane, threeLane) || foreignLane > Math.max(fiveLane, threeLane),
    ).toBe(true);
    expect(getLaneCount(lanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoSameLaneOverlap(lanes);
  });

  it('lets affinity bands outrank a longer foreign lane only under affinity ordering', () => {
    const spans = [
      makeSpan(1, 0, 2),
      makeSpan(2, 1, 16),
      makeSpan(3, 1, 9, undefined, undefined, 'finished', 'role-a'),
      makeSpan(4, 2, 5, undefined, undefined, 'finished', 'role-a'),
    ];

    const durationLanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getLaneAffinityKey,
      laneOrderingPolicy: 'duration-bands',
    });
    const affinityLanes = kahnLaneLayout(spans, {
      compactLaneAffinity: true,
      getLaneAffinityKey,
      laneOrderingPolicy: 'affinity-bands',
    });
    const durationLaneById = new Map(durationLanes.map(({ span, lane }) => [span.spanId, lane]));
    const affinityLaneById = new Map(affinityLanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(durationLaneById.get(brand<'block', string>('span:2'))).toBeLessThan(
      durationLaneById.get(brand<'block', string>('span:3'))!,
    );
    expect(affinityLaneById.get(brand<'block', string>('span:3'))).toBeLessThan(
      affinityLaneById.get(brand<'block', string>('span:2'))!,
    );
    expect(affinityLaneById.get(brand<'block', string>('span:4'))).toBeLessThan(
      affinityLaneById.get(brand<'block', string>('span:2'))!,
    );
    expect(getLaneCount(durationLanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expect(getLaneCount(affinityLanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expectNoSameLaneOverlap(durationLanes);
    expectNoSameLaneOverlap(affinityLanes);
  });

  it('allows upward lanes only when explicitly requested', () => {
    const spans = [makeSpan(1, 0, 2), makeSpan(2, 1, 2, 1), makeSpan(3, 2, 2, 2)];

    const nonUpwardLanes = kahnLaneLayout(spans, {
      getParentSpanRef,
      laneOrderingPolicy: 'duration-bands',
      parentDirection: 'non-upward',
    });
    const allowUpwardLanes = kahnLaneLayout(spans, {
      getParentSpanRef,
      laneOrderingPolicy: 'duration-bands',
      parentDirection: 'allow-upward',
    });
    const allowUpwardLaneById = new Map(
      allowUpwardLanes.map(({ span, lane }) => [span.spanId, lane]),
    );

    expect(getLaneCount(nonUpwardLanes)).toBe(3);
    expectNoUpwardParentLanes(nonUpwardLanes);
    expect(getLaneCount(allowUpwardLanes)).toBe(getLaneCount(layoutLanesByOverlap(spans)));
    expect(allowUpwardLaneById.get(brand<'block', string>('span:3'))).toBeLessThan(
      allowUpwardLaneById.get(brand<'block', string>('span:2'))!,
    );
    expectNoSameLaneOverlap(allowUpwardLanes);
  });
});

describe('layoutLanesByOverlap', () => {
  it('packs overlapping intervals into the minimum number of lanes', () => {
    const spans = [makeSpan(1, 0, 5), makeSpan(2, 3, 4), makeSpan(3, 6, 2)];

    const lanes = layoutLanesByOverlap(spans);
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
    expect(lanesById.get(brand<'block', string>('span:3'))).toBe(0);
  });

  it('considers all timings when determining overlap', () => {
    const spans = [
      makeSpan(1, 10, 1, undefined, {
        wide: {
          status: 'finished',
          startTimeMs: 0,
          endTimeMs: 20,
          durationMs: 20,
          durationMsAsString: '20ms',
        },
      }),
      makeSpan(2, 15, 1),
    ];

    const lanes = layoutLanesByOverlap(spans);
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
  });

  it('keeps non-finished spans occupying lanes while open', () => {
    const spans = [makeSpan(1, 0, 0, undefined, undefined, 'not-finished'), makeSpan(2, 10_000, 0)];

    const lanes = layoutLanesByOverlap(spans);
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
  });

  it('keeps unfinished top-level spans spaning subsequent overlaps', () => {
    const spans = [makeSpan(1, 0, 0, undefined, undefined, 'not-finished'), makeSpan(2, 500, 0)];

    const lanes = layoutLanesByOverlap(spans);
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
  });

  it('extends not-finished spans with equal end time to max time for overlap checks', () => {
    const spans = [makeSpan(1, 0, 0, undefined, undefined, 'not-finished'), makeSpan(2, 0, 0)];

    const lanes = layoutLanesByOverlap(spans, { maxTimeMs: 25_000 });
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
  });

  it('treats zero-length spans as overlapping when inside unfinished spans', () => {
    const spans = [makeSpan(1, 0, 0, undefined, undefined, 'not-finished'), makeSpan(2, 500, 0)];

    const lanes = layoutLanesByOverlap(spans);
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
  });

  it('prevents overlaps from not-started spans', () => {
    const spans = [makeSpan(1, 0, 0, undefined, undefined, 'not-started'), makeSpan(2, 0, 0)];

    const lanes = layoutLanesByOverlap(spans);
    const lanesById = new Map(lanes.map(({ span, lane }) => [span.spanId, lane]));

    expect(lanesById.get(brand<'block', string>('span:1'))).toBe(0);
    expect(lanesById.get(brand<'block', string>('span:2'))).toBe(1);
  });
});

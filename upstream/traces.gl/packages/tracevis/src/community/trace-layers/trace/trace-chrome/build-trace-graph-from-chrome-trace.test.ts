import { describe, expect, it } from 'vitest';

import { brand, getPrimaryTiming } from '../trace-graph/trace-types';
import { parseChromeTrace } from '../loaders/chrome-trace-loader/parse-chrome-trace';
import {
  buildTraceRanksFromChromeTrace,
  findBlockAtTime,
  lowerBound,
  upperBound,
} from './build-trace-graph-from-chrome-trace';

import type { TraceSpan } from '../trace-graph/trace-types';

const makeBlock = (id: string, startTimeMs: number, endTimeMs: number): TraceSpan => {
  return {
    type: 'trace-span',
    spanId: brand<'block', string>(`span:${id}`),
    threadId: brand<'stream', string>(`stream:${id}`),
    processName: 'rank',
    name: `span-${id}`,
    primaryTimingKey: 'test',
    timings: {
      test: {
        status: 'finished',
        startTimeMs,
        endTimeMs,
        durationMs: Math.max(0, endTimeMs - startTimeMs),
        durationMsAsString: `${Math.max(0, endTimeMs - startTimeMs)} ms`,
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
};

const makeLookup = (spans: TraceSpan[]) => {
  const startTimes = spans.map((span) => getPrimaryTiming(span).startTimeMs);
  const endTimes = spans.map((span) => getPrimaryTiming(span).endTimeMs);
  const maxEndTimes = new Array<number>(spans.length);
  let runningMax = Number.NEGATIVE_INFINITY;
  spans.forEach((span, index) => {
    runningMax = Math.max(runningMax, getPrimaryTiming(span).endTimeMs);
    maxEndTimes[index] = runningMax;
  });

  return {
    spans,
    startTimes,
    endTimes,
    maxEndTimes,
  };
};

describe('upperBound', () => {
  it('returns the index after the last value <= target', () => {
    expect(upperBound([1, 3, 3, 5], 3)).toBe(3);
    expect(upperBound([1, 3, 3, 5], 4)).toBe(3);
    expect(upperBound([1, 3, 3, 5], 5)).toBe(4);
  });
});

describe('lowerBound', () => {
  it('returns the first index with value >= target within bounds', () => {
    expect(lowerBound([1, 3, 3, 5], 3, 0, 3)).toBe(1);
    expect(lowerBound([1, 3, 3, 5], 4, 0, 3)).toBe(3);
  });
});

describe('findBlockAtTime', () => {
  it('returns undefined for empty or missing lookups', () => {
    expect(findBlockAtTime(undefined, 5)).toBeUndefined();
    expect(findBlockAtTime(makeLookup([]), 5)).toBeUndefined();
  });

  it('finds a span that covers the given time', () => {
    const spans = [makeBlock('a', 0, 5), makeBlock('b', 6, 10)];
    const lookup = makeLookup(spans);

    expect(findBlockAtTime(lookup, 2)?.spanId).toBe(spans[0].spanId);
    expect(findBlockAtTime(lookup, 5)?.spanId).toBe(spans[0].spanId);
    expect(findBlockAtTime(lookup, 7)?.spanId).toBe(spans[1].spanId);
    expect(findBlockAtTime(lookup, 11)).toBeUndefined();
  });
});

// These events model synchronous PyTorch CPU calls; timestamps use Chrome microseconds.
const cpuEvent = (name: string, ts: number, dur: number, extra = {}) => ({
  name,
  ts,
  dur,
  ph: 'X',
  cat: 'cpu_op',
  pid: 1,
  tid: 1,
  ...extra,
});
const importEvents = (traceEvents: unknown[], inferCpuParents = true) =>
  buildTraceRanksFromChromeTrace(parseChromeTrace({ traceEvents }), { inferCpuParents });
const parentNames = (result: ReturnType<typeof importEvents>) =>
  result.ranks.flatMap((rank) => {
    const names = new Map(rank.spans.map((span) => [span.spanId, span.name]));
    return rank.sameProcessDependencies
      .filter((dep) => dep.keywords.has('PARENT'))
      .map((dep) => [names.get(dep.startSpanId), names.get(dep.endSpanId)]);
  });

describe('inferred CPU parent dependencies', () => {
  it('links only immediate parents, independent of input order and shared boundaries', () => {
    const result = importEvents([
      cpuEvent('kernel launch', 2, 1, { cat: 'cuda_runtime' }),
      cpuEvent('matmul', 0, 5),
      cpuEvent('forward', 0, 10, { cat: 'user_annotation' }),
      cpuEvent('sibling', 5, 5),
      cpuEvent('adjacent', 10, 1),
      cpuEvent('instant', 2, 0),
    ]);
    expect(parentNames(result)).toEqual([
      ['forward', 'matmul'],
      ['matmul', 'kernel launch'],
      ['forward', 'sibling'],
    ]);
    for (const dependency of result.ranks[0]!.sameProcessDependencies) {
      expect(dependency.keywords).toEqual(new Set(['PARENT', 'INFERRED']));
      expect(dependency.userData).toMatchObject({ inferred: true, topology: 'parent' });
      expect(dependency.waitTimeMs).toBe(0);
      expect(dependency.waitMode).toBe('child-start-to-child-start');
      const parent = result.ranks[0]!.spans.find(
        (span) => span.spanRef === dependency.startSpanRef,
      )!;
      expect(parent.sameProcessDependencies).toContain(dependency);
      expect(parent.sameProcessDependencyIds).toContain(dependency.dependencyId);
      const child = result.ranks[0]!.spans.find((span) => span.spanRef === dependency.endSpanRef)!;
      expect(child.sameProcessDependencies).toContain(dependency);
      expect(child.sameProcessDependencyIds).toContain(dependency.dependencyId);
    }
  });

  it('does not infer GPU nesting, unknown categories, or cross-thread/process parents', () => {
    const result = importEvents([
      cpuEvent('cpu', 0, 100),
      cpuEvent('other-thread', 1, 10, { tid: 2 }),
      cpuEvent('other-process', 1, 10, { pid: 2 }),
      ...['kernel', 'gpu_memcpy', 'gpu_memset', 'gpu_user_annotation', 'unknown'].flatMap(
        (cat, i) => [
          cpuEvent('outer', 0, 100, { cat, tid: i + 3 }),
          cpuEvent('inner', 1, 10, { cat, tid: i + 3 }),
        ],
      ),
    ]);
    expect(parentNames(result)).toEqual([]);
    expect(result.crossProcessDependencies).toEqual([]);
  });

  it('rejects crossing components but resumes at the next independent call', () => {
    expect(
      parentNames(
        importEvents([
          cpuEvent('outer', 0, 20),
          cpuEvent('a', 1, 9),
          cpuEvent('child-a', 2, 1),
          cpuEvent('crosses-a', 5, 10),
          cpuEvent('ambiguous-child', 6, 1),
          cpuEvent('next', 20, 10),
          cpuEvent('next-child', 21, 1),
        ]),
      ),
    ).toEqual([['next', 'next-child']]);
  });

  it('does not invent ordering between spans with identical bounds', () => {
    expect(
      parentNames(
        importEvents([
          cpuEvent('root', 0, 100),
          cpuEvent('a', 1, 90),
          cpuEvent('b', 1, 90),
          cpuEvent('child', 2, 80),
          cpuEvent('grandchild', 3, 1),
        ]),
      ),
    ).toEqual([['child', 'grandchild']]);
  });

  it('preserves recorded CPU-to-GPU flows and allows inference to be disabled', () => {
    const events = [
      cpuEvent('forward', 0, 100),
      cpuEvent('launch', 10, 10, { cat: 'cuda_runtime' }),
      cpuEvent('gpu', 30, 10, { cat: 'kernel', pid: 2 }),
      { name: 'ac2g', ph: 's', pid: 1, tid: 1, ts: 15, id: 'flow' },
      { name: 'ac2g', ph: 'f', pid: 2, tid: 1, ts: 30, id: 'flow' },
    ];
    const enabled = importEvents(events);
    const disabled = importEvents(events, false);
    expect(parentNames(enabled)).toEqual([['forward', 'launch']]);
    expect(parentNames(disabled)).toEqual([]);
    expect(enabled.crossProcessDependencies).toEqual(disabled.crossProcessDependencies);
    expect(enabled.crossProcessDependencies).toHaveLength(1);
  });

  it('handles deep nesting iteratively and creates linear-sized immediate-parent output', () => {
    const count = 5000;
    const result = importEvents(
      Array.from({ length: count }, (_, i) => cpuEvent(`call-${i}`, i, 2 * (count - i))),
    );
    expect(result.ranks[0]!.sameProcessDependencies).toHaveLength(count - 1);
  });
});

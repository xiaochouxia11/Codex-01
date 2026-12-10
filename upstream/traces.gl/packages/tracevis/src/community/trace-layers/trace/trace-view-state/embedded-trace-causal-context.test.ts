import { describe, expect, it } from 'vitest';

import {
  createBlockForProcess,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import { getRequiredSpanRef } from '../trace-graph/trace-graph-test-utils';
import { buildTraceDependencyTraversalProjection } from '../trace-graph/trace-dependency-traversal';
import {
  buildEmbeddedTraceCausalProjectionOptions,
  buildEmbeddedTraceCriticalPath,
  buildEmbeddedTraceDependencyPaths,
  buildEmbeddedTraceDependencySummary,
  validateEmbeddedTraceCausalQueryOptions,
} from './embedded-trace-causal-context';

import type { SpanRef } from '../trace-graph/trace-types';

describe('embedded trace causal context', () => {
  it('projects paths, summaries, and a critical-path candidate without runtime refs', () => {
    const upstream = createTimedSpan('upstream', 0, 2);
    const origin = createTimedSpan('origin', 4, 8);
    const downstream = createTimedSpan('downstream', 10, 15);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [upstream, origin, downstream],
        [
          createWeightedDependency('upstream-to-origin', upstream.spanId, origin.spanId, 3, [
            'RPC',
          ]),
          createWeightedDependency('origin-to-downstream', origin.spanId, downstream.spanId, 5, [
            'DATA',
          ]),
        ],
      ),
    );
    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, origin),
    });
    const getSpanSelector = (spanRef: SpanRef) => `candidate:${spanRef}`;

    const paths = buildEmbeddedTraceDependencyPaths(projection, 'both', getSpanSelector);
    const summary = buildEmbeddedTraceDependencySummary(projection, getSpanSelector);
    const criticalPath = buildEmbeddedTraceCriticalPath(projection, getSpanSelector);

    expect(paths).toMatchObject({
      version: 1,
      status: 'ready',
      direction: 'both',
      origin: { spanId: 'origin', depth: 0 },
      upstream: {
        spans: [{ spanId: 'upstream', depth: 1 }],
        dependencies: [{ dependencyId: 'upstream-to-origin', waitTimeMs: 3 }],
      },
      downstream: {
        spans: [{ spanId: 'downstream', depth: 1 }],
        dependencies: [{ dependencyId: 'origin-to-downstream', waitTimeMs: 5 }],
      },
    });
    expect(summary).toMatchObject({
      version: 1,
      status: 'ready',
      neighborhoodEdgeCount: 2,
      totalWaitTimeMs: 8,
      blockedTimeMs: 3,
      longestWait: { direction: 'downstream', waitTimeMs: 5 },
      processGroups: [{ label: 'rank-1', edgeCount: 2 }],
    });
    expect(criticalPath).toMatchObject({
      version: 1,
      status: 'ready',
      semanticsId: 'duration-plus-wait',
      spans: [
        { span: { spanId: 'upstream' }, weightMs: 2 },
        { span: { spanId: 'origin' }, weightMs: 4 },
        { span: { spanId: 'downstream' }, weightMs: 5 },
      ],
      dependencies: [
        { dependency: { dependencyId: 'upstream-to-origin' }, weightMs: 3 },
        { dependency: { dependencyId: 'origin-to-downstream' }, weightMs: 5 },
      ],
      totalWeightMs: 19,
      isComplete: true,
    });
    for (const value of [paths, summary, criticalPath]) {
      expectModelSafeJson(value);
      expect(collectObjectKeys(value)).not.toEqual(
        expect.arrayContaining([
          'spanRef',
          'processRef',
          'dependencyRef',
          'startSpanRef',
          'endSpanRef',
          'viaSpanRef',
          'viaDependencyRef',
          'path',
          'cycleSpanRefs',
        ]),
      );
      expect(JSON.stringify(value)).not.toContain('process:0');
    }
    expect(summary.processGroups[0]).not.toHaveProperty('id');
  });

  it('keeps maximum multibyte causal projections inside the WebMCP response budget', () => {
    const longText = '🚀'.repeat(240);
    const origin = createTimedSpan(`origin-${longText}`, 100, 110);
    const upstream = Array.from({ length: 32 }, (_, index) =>
      createTimedSpan(`upstream-${index}-${longText}`, index * 2, index * 2 + 1),
    );
    const downstream = Array.from({ length: 32 }, (_, index) =>
      createTimedSpan(`downstream-${index}-${longText}`, 120 + index * 2, 121 + index * 2),
    );
    const longKeywords = Array.from({ length: 8 }, (_, index) => `${index}-${longText}`);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [origin, ...upstream, ...downstream],
        [
          ...upstream.map((span, index) =>
            createWeightedDependency(
              `upstream-edge-${index}-${longText}`,
              span.spanId,
              origin.spanId,
              index,
              longKeywords,
            ),
          ),
          ...downstream.map((span, index) =>
            createWeightedDependency(
              `downstream-edge-${index}-${longText}`,
              origin.spanId,
              span.spanId,
              index,
              longKeywords,
            ),
          ),
        ],
      ),
    );
    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, origin),
      maxDepth: 8,
      maxSpans: 24,
      maxDependencies: 32,
    });
    const getSpanSelector = (spanRef: SpanRef) => `candidate:${spanRef}`;

    for (const value of [
      buildEmbeddedTraceDependencyPaths(projection, 'both', getSpanSelector),
      buildEmbeddedTraceDependencySummary(projection, getSpanSelector),
      buildEmbeddedTraceCriticalPath(projection, getSpanSelector),
    ]) {
      expectModelSafeJson(value);
      for (const text of collectStrings(value)) {
        expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(160);
      }
      expect(new TextEncoder().encode(JSON.stringify(value)).byteLength).toBeLessThanOrEqual(
        131_072,
      );
    }
  });

  it('preserves explicit bounds, direction, truncation, and cycle evidence', () => {
    const first = createTimedSpan('first', 0, 1);
    const second = createTimedSpan('second', 2, 3);
    const third = createTimedSpan('third', 4, 5);
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [first, second, third],
        [
          createWeightedDependency('first-to-second', first.spanId, second.spanId, 1),
          createWeightedDependency('second-to-third', second.spanId, third.spanId, 1),
          createWeightedDependency('third-to-first', third.spanId, first.spanId, 1),
        ],
      ),
    );
    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: graph,
      originSpanRef: getRequiredSpanRef(graph, first),
      maxDepth: 8,
      maxSpans: 24,
      maxDependencies: 32,
    });
    const getSpanSelector = (spanRef: SpanRef) => `candidate:${spanRef}`;

    const upstreamOnly = buildEmbeddedTraceDependencyPaths(projection, 'upstream', getSpanSelector);
    const criticalPath = buildEmbeddedTraceCriticalPath(projection, getSpanSelector);

    expect(upstreamOnly.limits).toEqual({ maxDepth: 8, maxSpans: 24, maxDependencies: 32 });
    expect(upstreamOnly.upstream?.repeatedSpanCount).toBe(1);
    expect(upstreamOnly.downstream).toBeNull();
    expect(criticalPath.status).toBe('cycle-detected');
    expect(criticalPath.cycleSpans.map((span) => span.spanId)).toEqual([
      'first',
      'third',
      'second',
    ]);
    expect(criticalPath.spans).toEqual([]);
    expect(criticalPath.dependencies).toEqual([]);
  });

  it('normalizes query defaults and rejects every embedded work-bound violation', () => {
    expect(
      buildEmbeddedTraceCausalProjectionOptions({ dependencyKeywords: [' parent ', 'PARENT'] }),
    ).toEqual({
      maxDepth: 4,
      maxSpans: 16,
      maxDependencies: 32,
      dependencyKeywords: ['PARENT'],
    });
    expect(validateEmbeddedTraceCausalQueryOptions({})).toBeNull();
    for (const options of [
      { spanSelector: 'candidate:1' },
      { direction: 'sideways' },
      { maxDepth: 0 },
      { maxDepth: 9 },
      { maxSpans: 25 },
      { maxDependencies: 33 },
      { dependencyKeywords: Array.from({ length: 9 }, () => 'DATA') },
      { dependencyKeywords: [''] },
      { dependencyKeywords: ['x'.repeat(81)] },
    ] as const) {
      expect(validateEmbeddedTraceCausalQueryOptions(options as never)).toEqual(expect.any(String));
    }
  });
});

/** Creates one same-process test span with controlled timing. */
function createTimedSpan(spanId: string, startTimeMs: number, endTimeMs: number) {
  return createBlockForProcess({
    spanId,
    processId: 'rank-1',
    threadId: 'thread-1',
    startTimeMs,
    endTimeMs,
  });
}

/** Creates one test dependency with a controlled wait and category. */
function createWeightedDependency(
  dependencyId: string,
  startSpanId: Parameters<typeof createSameProcessDependency>[1],
  endSpanId: Parameters<typeof createSameProcessDependency>[2],
  waitTimeMs: number,
  keywords: string[] = [],
) {
  return {
    ...createSameProcessDependency(dependencyId, startSpanId, endSpanId, keywords),
    waitTimeMs,
  };
}

/** Collects every object key in a JSON-compatible projection. */
function collectObjectKeys(value: unknown): string[] {
  if (value == null || typeof value !== 'object') {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectObjectKeys);
  }
  return [
    ...Object.keys(value),
    ...Object.values(value as Record<string, unknown>).flatMap(collectObjectKeys),
  ];
}

/** Collects every string value in a JSON-compatible projection. */
function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (value == null || typeof value !== 'object') {
    return [];
  }
  return Object.values(value).flatMap(collectStrings);
}

/** Asserts the JSON-only value bounds enforced by the public WebMCP adapter. */
function expectModelSafeJson(value: unknown, depth = 0): void {
  expect(depth).toBeLessThanOrEqual(8);
  if (value == null || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    expect(Number.isFinite(value)).toBe(true);
    return;
  }
  if (typeof value === 'string') {
    expect(value.length).toBeLessThanOrEqual(4_096);
    return;
  }
  if (Array.isArray(value)) {
    expect(value.length).toBeLessThanOrEqual(64);
    value.forEach((item) => expectModelSafeJson(item, depth + 1));
    return;
  }
  expect(typeof value).toBe('object');
  const entries = Object.entries(value as Record<string, unknown>);
  expect(entries.length).toBeLessThanOrEqual(64);
  entries.forEach(([, item]) => expectModelSafeJson(item, depth + 1));
}

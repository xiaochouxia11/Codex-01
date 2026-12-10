import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createProcess,
  createRuntimeTraceGraph,
} from './trace-graph-test-fixtures';
import {
  buildTraceSpanPeerComparison,
  MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES,
  MAX_TRACE_SPAN_PEER_COMPARISON_ROWS,
  MAX_TRACE_SPAN_PEER_COMPARISON_SAMPLES,
} from './trace-span-peer-comparison';

import type { TraceViewSnapshotOptions } from '../trace-view-snapshot';
import type { TraceGraph } from './trace-graph';
import type { TraceSpanInvestigationSpanSummary } from './trace-span-investigation-evidence';
import type { SpanRef, TraceSpan, TraceSpanId, TraceSpanTiming } from './trace-types';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('bounded selected-span peer comparison', () => {
  it('compares exact same-name completed peers across ranks without including the selected span', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'attention', durationMs: 50 },
          { id: 'fast', name: 'attention', durationMs: 10 },
          { id: 'equal', name: 'attention', durationMs: 50 },
          { id: 'different', name: 'Attention', durationMs: 1000 },
        ],
      },
      {
        processId: 'rank-b',
        spans: [
          { id: 'middle', name: 'attention', durationMs: 30 },
          { id: 'slow', name: 'attention', durationMs: 90 },
        ],
      },
    ]);

    const result = compareSpan(graph, getRequiredSpanRef(graph, 'selected'));

    expect(result).toMatchObject({
      status: 'ready',
      sampleCount: 4,
      evaluatedRowCount: 6,
      filteredPeerCount: 0,
      invalidPeerCount: 0,
      truncated: false,
      selectedDurationMs: 50,
      medianDurationMs: 40,
      percentile: 62.5,
      slowdownRatio: 1.25,
      fasterPeer: { spanId: 'fast', durationMs: 10 },
      slowerPeer: { spanId: 'slow', durationMs: 90 },
    });
    expect(result.p95DurationMs).toBeCloseTo(84);
    expect(result.fasterPeer?.spanSelector).toMatch(/^candidate:/u);
    expect(result.slowerPeer?.spanSelector).toMatch(/^candidate:/u);
    expect(JSON.stringify(result)).not.toContain('spanRef');
    expect(JSON.stringify(result)).not.toContain('userData');
  });

  it('prioritizes the selected source process before earlier graph ranks', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [{ id: 'earlier-peer', name: 'operation', durationMs: 2 }],
      },
      {
        processId: 'rank-b',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 10 },
          { id: 'local-peer', name: 'operation', durationMs: 5 },
        ],
      },
    ]);
    const getSpanName = vi.spyOn(graph, 'getSpanName');

    const result = compareSpan(graph, getRequiredSpanRef(graph, 'selected'));

    expect(result.sampleCount).toBe(2);
    const comparedRefs = getSpanName.mock.calls.map(([spanRef]) => spanRef);
    expect(comparedRefs.indexOf(getRequiredSpanRef(graph, 'local-peer'))).toBeLessThan(
      comparedRefs.indexOf(getRequiredSpanRef(graph, 'earlier-peer')),
    );
  });

  it('reports unavailable selected timing without scanning process rows', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 5, status: 'not-finished' },
          { id: 'peer', name: 'operation', durationMs: 2 },
        ],
      },
    ]);

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toEqual({
      status: 'invalid_selected',
      sampleCount: 0,
      evaluatedRowCount: 0,
      filteredPeerCount: 0,
      invalidPeerCount: 0,
      truncated: false,
      selectedDurationMs: null,
      medianDurationMs: null,
      p95DurationMs: null,
      percentile: null,
      slowdownRatio: null,
    });
  });

  it('reports no completed same-name peers without inventing distribution values', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 5 },
          { id: 'other', name: 'another operation', durationMs: 10 },
        ],
      },
    ]);

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      status: 'insufficient_peers',
      sampleCount: 0,
      evaluatedRowCount: 2,
      selectedDurationMs: 5,
      medianDurationMs: null,
      p95DurationMs: null,
      percentile: null,
      slowdownRatio: null,
    });
  });

  it('keeps zero peer baselines explicit while reporting finite zero-duration quantiles', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 5 },
          { id: 'zero-a', name: 'operation', durationMs: 0 },
          { id: 'zero-b', name: 'operation', durationMs: 0 },
        ],
      },
    ]);

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      status: 'ready',
      sampleCount: 2,
      medianDurationMs: 0,
      p95DurationMs: 0,
      percentile: 100,
      slowdownRatio: null,
    });
  });

  it('keeps overflowing positive-median slowdown ratios unavailable', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 10 },
          { id: 'peer', name: 'operation', durationMs: 1 },
        ],
      },
    ]);
    const selectedRef = getRequiredSpanRef(graph, 'selected');
    const originalDuration = graph.getSpanDurationMs.bind(graph);
    vi.spyOn(graph, 'getSpanDurationMs').mockImplementation((spanRef) =>
      spanRef === selectedRef ? Number.MAX_VALUE : Number.MIN_VALUE,
    );

    const result = compareSpan(graph, selectedRef);

    expect(result.selectedDurationMs).toBe(Number.MAX_VALUE);
    expect(result.medianDurationMs).toBe(Number.MIN_VALUE);
    expect(result.slowdownRatio).toBeNull();
    expect(originalDuration(selectedRef)).toBe(10);
  });

  it('excludes source-filtered peers and reports their bounded coverage explicitly', () => {
    const graph = createPeerGraph(
      [
        {
          processId: 'rank-a',
          spans: [
            { id: 'selected', name: 'operation', durationMs: 10 },
            { id: 'visible', name: 'operation', durationMs: 5 },
          ],
        },
        {
          processId: 'rank-hidden',
          spans: [{ id: 'hidden', name: 'operation', durationMs: 100 }],
        },
      ],
      { hiddenProcessIds: ['rank-hidden'] },
    );

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      sampleCount: 1,
      filteredPeerCount: 1,
      medianDurationMs: 5,
    });
  });

  it('rejects a hidden selected source span without scanning visible peer processes', () => {
    const graph = createPeerGraph(
      [
        {
          processId: 'rank-hidden',
          spans: [{ id: 'selected', name: 'operation', durationMs: 10 }],
        },
        {
          processId: 'rank-visible',
          spans: [{ id: 'visible', name: 'operation', durationMs: 5 }],
        },
      ],
      { hiddenProcessIds: ['rank-hidden'] },
    );

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      status: 'invalid_selected',
      sampleCount: 0,
      evaluatedRowCount: 0,
      selectedDurationMs: null,
    });
  });

  it('excludes unfinished and malformed same-name durations without reporting them as peers', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 10 },
          { id: 'finished', name: 'operation', durationMs: 4 },
          { id: 'unfinished', name: 'operation', durationMs: 20, status: 'not-finished' },
          { id: 'invalid', name: 'operation', durationMs: 8 },
        ],
      },
    ]);
    const invalidRef = getRequiredSpanRef(graph, 'invalid');
    const originalDuration = graph.getSpanDurationMs.bind(graph);
    vi.spyOn(graph, 'getSpanDurationMs').mockImplementation((spanRef) =>
      spanRef === invalidRef ? Number.NaN : originalDuration(spanRef),
    );

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      status: 'ready',
      sampleCount: 1,
      invalidPeerCount: 2,
      medianDurationMs: 4,
      p95DurationMs: 4,
      percentile: 100,
    });
  });

  it('uses the exact selected representative timing for every completed cohort member', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 100, alternateDurationMs: 12 },
          { id: 'fast', name: 'operation', durationMs: 200, alternateDurationMs: 4 },
          { id: 'slow', name: 'operation', durationMs: 5, alternateDurationMs: 20 },
        ],
      },
    ]);

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'), 'mean')).toMatchObject({
      selectedDurationMs: 12,
      medianDurationMs: 12,
      p95DurationMs: 19.2,
      slowdownRatio: 1,
      fasterPeer: { spanId: 'fast' },
      slowerPeer: { spanId: 'slow' },
    });
  });

  it('excludes peers missing the selected representative timing instead of mixing primary timings', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 100, alternateDurationMs: 12 },
          { id: 'matching-projection', name: 'operation', durationMs: 200, alternateDurationMs: 4 },
          { id: 'missing-projection', name: 'operation', durationMs: 1 },
        ],
      },
    ]);

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'), 'mean')).toMatchObject({
      status: 'ready',
      sampleCount: 1,
      invalidPeerCount: 1,
      medianDurationMs: 4,
      selectedDurationMs: 12,
    });
  });

  it('rejects a selected span missing the requested representative timing', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 100 },
          { id: 'matching-projection', name: 'operation', durationMs: 200, alternateDurationMs: 4 },
        ],
      },
    ]);

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'), 'mean')).toMatchObject({
      status: 'invalid_selected',
      sampleCount: 0,
      evaluatedRowCount: 0,
      selectedDurationMs: null,
    });
  });

  it('resolves repeated external identifiers through their exact process-owned span refs', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 10 },
          { id: 'duplicate', name: 'operation', durationMs: 2 },
        ],
      },
      {
        processId: 'rank-b',
        spans: [{ id: 'duplicate', name: 'operation', durationMs: 30 }],
      },
    ]);

    const result = compareSpan(graph, getRequiredSpanRef(graph, 'selected'));

    expect(result.sampleCount).toBe(2);
    expect(result.fasterPeer?.spanId).toBe('duplicate');
    expect(result.slowerPeer?.spanId).toBe('duplicate');
    expect(result.fasterPeer?.spanSelector).not.toBe(result.slowerPeer?.spanSelector);
  });

  it('caps retained completed peers and discloses omitted loaded rows', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 200 },
          ...Array.from({ length: MAX_TRACE_SPAN_PEER_COMPARISON_SAMPLES + 1 }, (_, index) => ({
            id: `peer-${index}`,
            name: 'operation',
            durationMs: index + 1,
          })),
        ],
      },
    ]);

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      status: 'ready',
      sampleCount: MAX_TRACE_SPAN_PEER_COMPARISON_SAMPLES,
      evaluatedRowCount: MAX_TRACE_SPAN_PEER_COMPARISON_SAMPLES + 1,
      truncated: true,
    });
  });

  it('caps examined source-owned Arrow rows even when names never match', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [
          { id: 'selected', name: 'operation', durationMs: 10 },
          ...Array.from({ length: MAX_TRACE_SPAN_PEER_COMPARISON_ROWS }, (_, index) => ({
            id: `other-${index}`,
            name: 'unrelated',
            durationMs: 1,
          })),
        ],
      },
    ]);

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      status: 'insufficient_peers',
      sampleCount: 0,
      evaluatedRowCount: MAX_TRACE_SPAN_PEER_COMPARISON_ROWS,
      truncated: true,
    });
  });

  it('caps inspected owner processes and reports the unvisited same-name rank', () => {
    const graph = createPeerGraph(
      Array.from({ length: MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES + 1 }, (_, index) => ({
        processId: `rank-${index}`,
        spans: [
          {
            id: index === 0 ? 'selected' : `peer-${index}`,
            name: 'operation',
            durationMs: index + 1,
          },
        ],
      })),
    );

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      status: 'ready',
      sampleCount: MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES - 1,
      evaluatedRowCount: MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES,
      truncated: true,
    });
  });

  it('counts empty and missing process catalog slots toward the selected-first process bound', () => {
    const graph = createPeerGraph(
      Array.from({ length: MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES + 1 }, (_, index) => ({
        processId: `rank-${index}`,
        spans: [
          {
            id: index === 0 ? 'selected' : `peer-${index}`,
            name: 'operation',
            durationMs: index + 1,
          },
        ],
      })),
    );
    const selectedRef = getRequiredSpanRef(graph, 'selected');
    const processTables = graph.processSpanTableMap;
    const processIds = graph.processIdsByIndex.map((processId, index) =>
      index > 0 && index < MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES && index % 2 === 0
        ? ''
        : processId,
    );
    Object.defineProperty(graph, 'processIdsByIndex', { value: processIds });
    Object.defineProperty(graph, 'processSpanTableMap', {
      value: {
        'rank-0': processTables['rank-0' as keyof typeof processTables],
        [`rank-${MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES}`]:
          processTables[
            `rank-${MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES}` as keyof typeof processTables
          ],
      },
    });

    expect(compareSpan(graph, selectedRef)).toMatchObject({
      status: 'insufficient_peers',
      sampleCount: 0,
      evaluatedRowCount: 1,
      truncated: true,
    });
  });

  it('rejects foreign process rows without decoding private trace data', () => {
    const graph = createPeerGraph([
      {
        processId: 'rank-a',
        spans: [{ id: 'selected', name: 'operation', durationMs: 10 }],
      },
      {
        processId: 'rank-b',
        spans: [{ id: 'foreign', name: 'operation', durationMs: 3 }],
      },
    ]);
    const processTables = graph.processSpanTableMap;
    Object.defineProperty(graph, 'processSpanTableMap', {
      value: { ...processTables, 'rank-b': processTables['rank-a' as keyof typeof processTables] },
    });
    const getSpanDetailSource = vi.spyOn(graph, 'getSpanDetailSource');
    const getSpanUserData = vi.spyOn(graph, 'getSpanUserData');

    expect(compareSpan(graph, getRequiredSpanRef(graph, 'selected'))).toMatchObject({
      status: 'insufficient_peers',
      sampleCount: 0,
      evaluatedRowCount: 2,
      truncated: true,
    });
    expect(getSpanDetailSource).not.toHaveBeenCalled();
    expect(getSpanUserData).not.toHaveBeenCalled();
  });
});

/** Source-safe inputs used to construct one selected or comparison span fixture. */
type PeerSpanFixture = {
  /** Stable external span identifier, allowed to repeat across source ranks. */
  readonly id: string;
  /** Exact case-sensitive source operation name. */
  readonly name: string;
  /** Finite primary duration used to construct the Arrow-backed source row. */
  readonly durationMs: number;
  /** Optional timing lifecycle status; defaults to a completed source span. */
  readonly status?: TraceSpanTiming['status'];
  /** Optional duration recorded under the alternate representative timing key. */
  readonly alternateDurationMs?: number;
};

/** Exact source rank and immutable span fixtures used to construct a test graph. */
type PeerProcessFixture = {
  /** Exact process identifier owning every listed source span. */
  readonly processId: string;
  /** Ordered Arrow-ingestion rows owned by the source process. */
  readonly spans: readonly PeerSpanFixture[];
};

/** Builds a real Arrow-backed runtime graph without exposing ingestion rows to production code. */
function createPeerGraph(
  processFixtures: readonly PeerProcessFixture[],
  options: TraceViewSnapshotOptions = {},
): TraceGraph {
  const processes = processFixtures.map((fixture, processIndex) => {
    const threadId = `${fixture.processId}-thread`;
    const spans: TraceSpan[] = fixture.spans.map((spanFixture) => {
      const span = createBlockForProcess({
        spanId: spanFixture.id,
        processId: fixture.processId,
        threadId,
        name: spanFixture.name,
        startTimeMs: 0,
        endTimeMs: spanFixture.durationMs,
      });
      if (spanFixture.status) {
        span.timings.test!.status = spanFixture.status;
      }
      if (spanFixture.alternateDurationMs !== undefined) {
        span.timings.mean = {
          status: 'finished',
          startTimeMs: 0,
          endTimeMs: spanFixture.alternateDurationMs,
          durationMs: spanFixture.alternateDurationMs,
          durationMsAsString: `${spanFixture.alternateDurationMs}ms`,
        };
      }
      return span;
    });
    return createProcess({
      processId: fixture.processId,
      rankNum: processIndex,
      threadId,
      spans,
    });
  });
  return createRuntimeTraceGraph(buildJSONTrace(processes, []), options);
}

/** Builds bounded comparison evidence using the same source-safe summary contract as hosts. */
function compareSpan(graph: TraceGraph, spanRef: SpanRef, timingKey?: string) {
  return buildTraceSpanPeerComparison({
    traceGraph: graph,
    spanRef,
    timingKey,
    buildSpanSummary: (peerRef): TraceSpanInvestigationSpanSummary | null => {
      const spanId = graph.getSpanId(peerRef);
      if (spanId === null) {
        return null;
      }
      return {
        spanId,
        name: graph.getSpanName(peerRef) ?? '',
        processName: graph.getSpanRankName(peerRef) ?? '',
        threadId: String(graph.getSpanStreamId(peerRef) ?? ''),
        durationMs: graph.getSpanDurationMs(peerRef) ?? undefined,
        spanSelector: `candidate:${String(peerRef)}`,
      };
    },
  });
}

/** Resolves one unique test-only identifier without using lookup scans in production logic. */
function getRequiredSpanRef(graph: TraceGraph, spanId: string): SpanRef {
  const spanRef = graph.getSpanRefById(spanId as TraceSpanId);
  if (spanRef === null) {
    throw new Error(`Missing unique test span: ${spanId}`);
  }
  return spanRef;
}

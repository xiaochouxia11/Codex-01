import { getSpanRefProcessId, isSpanRef } from './trace-id-encoder';

import type { TraceGraph } from './trace-graph';
import type { TraceSpanInvestigationSpanSummary } from './trace-span-investigation-evidence';
import type { SpanRef } from './trace-types';

/** Maximum source-owned Arrow rows examined for one explicitly requested peer comparison. */
export const MAX_TRACE_SPAN_PEER_COMPARISON_ROWS = 4096;

/** Maximum completed, visible, same-name peers retained for one bounded comparison. */
export const MAX_TRACE_SPAN_PEER_COMPARISON_SAMPLES = 128;

/** Maximum source-owned process tables examined for one explicitly requested comparison. */
export const MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES = 32;

/** Honest lifecycle state for a bounded, same-name selected-span peer comparison. */
export type TraceSpanPeerComparisonStatus = 'ready' | 'insufficient_peers' | 'invalid_selected';

/** Safe bounded timing comparison between an exact selected span and its visible name peers. */
export type TraceSpanPeerComparison = {
  /** Whether the selected span has comparable peers or why exact timing is unavailable. */
  readonly status: TraceSpanPeerComparisonStatus;
  /** Count of completed, visible same-name peer samples, excluding the selected span itself. */
  readonly sampleCount: number;
  /** Count of source-owned Arrow rows inspected, including the selected and unmatched rows. */
  readonly evaluatedRowCount: number;
  /** Count of same-name peers excluded by the active source-owned graph filters. */
  readonly filteredPeerCount: number;
  /** Count of visible same-name peers excluded for unfinished or invalid selected timing. */
  readonly invalidPeerCount: number;
  /** Whether a hard row, process, or sample bound omitted additional loaded source rows. */
  readonly truncated: boolean;
  /** Finite completed selected-span duration, or null when the selected timing is invalid. */
  readonly selectedDurationMs: number | null;
  /** Linear-interpolated median of retained completed peer durations. */
  readonly medianDurationMs: number | null;
  /** Linear-interpolated 95th percentile of retained completed peer durations. */
  readonly p95DurationMs: number | null;
  /** Tie-aware selected-duration percentile among retained peers, from zero through 100. */
  readonly percentile: number | null;
  /** Selected duration divided by a positive finite peer median, or null when undefined. */
  readonly slowdownRatio: number | null;
  /** Safe summary of the fastest retained peer strictly faster than the selected span. */
  readonly fasterPeer?: TraceSpanInvestigationSpanSummary;
  /** Safe summary of the slowest retained peer strictly slower than the selected span. */
  readonly slowerPeer?: TraceSpanInvestigationSpanSummary;
};

/** Source-owned immutable inputs for one bounded, explicitly requested peer comparison. */
export type BuildTraceSpanPeerComparisonParams = {
  /** Exact mounted graph that owns the selected and candidate Arrow span references. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Exact selected span reference owned by the mounted graph. */
  readonly spanRef: SpanRef;
  /** Active representative timing key shared by the selected and every compared peer. */
  readonly timingKey?: string | null;
  /** Produces an already-sanitized representative summary with an optional exact selector. */
  readonly buildSpanSummary: (spanRef: SpanRef) => TraceSpanInvestigationSpanSummary | null;
};

/**
 * Compares one exact selected span with a hard-bounded sample of loaded same-name peers.
 *
 * Only source-owned Arrow span-reference columns and narrow scalar graph accessors are read.
 * No graph index, user-data sidecar, raw row object, or reusable cache is created; runtime refs
 * remain private to this call and representative outputs contain only sanitized span summaries.
 * The selected process is sampled first; truncated statistics describe retained peers only.
 */
export function buildTraceSpanPeerComparison({
  traceGraph,
  spanRef,
  timingKey,
  buildSpanSummary,
}: BuildTraceSpanPeerComparisonParams): TraceSpanPeerComparison {
  const selectedName = traceGraph.getSpanName(spanRef);
  const selectedProcessId = getSpanRefProcessId(traceGraph.processIdsByIndex, spanRef);
  const selectedDurationMs = getCompletedPeerDurationMs(traceGraph, spanRef, timingKey);
  if (
    !selectedName ||
    !selectedProcessId ||
    selectedDurationMs === null ||
    traceGraph.getSpanId(spanRef) === null ||
    traceGraph.getProcessRefBySpanRef(spanRef) === null ||
    traceGraph.spanIsFiltered(spanRef)
  ) {
    return createEmptyPeerComparison('invalid_selected', null);
  }

  const samples: PeerSpanSample[] = [];
  let evaluatedRowCount = 0;
  let filteredPeerCount = 0;
  let invalidPeerCount = 0;
  let visitedProcessCount = 0;
  let truncated = false;
  let fasterPeer: PeerSpanSample | null = null;
  let slowerPeer: PeerSpanSample | null = null;

  processScan: for (
    let processIndex = -1;
    processIndex < traceGraph.processIdsByIndex.length;
    processIndex += 1
  ) {
    const processId: (typeof traceGraph.processIdsByIndex)[number] | undefined =
      processIndex === -1 ? selectedProcessId : traceGraph.processIdsByIndex[processIndex];
    if (processIndex >= 0 && processId === selectedProcessId) {
      continue;
    }
    if (visitedProcessCount >= MAX_TRACE_SPAN_PEER_COMPARISON_PROCESSES) {
      truncated = true;
      break;
    }
    visitedProcessCount += 1;
    if (!processId) {
      continue;
    }

    const processSpanTable = traceGraph.processSpanTableMap[processId];
    const spanRefColumn = processSpanTable?.getChild('span_ref');
    if (!processSpanTable || !spanRefColumn || processSpanTable.numRows === 0) {
      continue;
    }

    for (let rowIndex = 0; rowIndex < processSpanTable.numRows; rowIndex += 1) {
      if (
        evaluatedRowCount >= MAX_TRACE_SPAN_PEER_COMPARISON_ROWS ||
        samples.length >= MAX_TRACE_SPAN_PEER_COMPARISON_SAMPLES
      ) {
        truncated = true;
        break processScan;
      }

      evaluatedRowCount += 1;
      const candidateRefValue = spanRefColumn.get(rowIndex);
      if (
        typeof candidateRefValue !== 'number' ||
        !isSpanRef(candidateRefValue) ||
        getSpanRefProcessId(traceGraph.processIdsByIndex, candidateRefValue) !== processId ||
        traceGraph.getProcessRefBySpanRef(candidateRefValue) === null
      ) {
        truncated = true;
        continue;
      }
      if (
        candidateRefValue === spanRef ||
        traceGraph.getSpanName(candidateRefValue) !== selectedName
      ) {
        continue;
      }
      if (traceGraph.spanIsFiltered(candidateRefValue)) {
        filteredPeerCount += 1;
        continue;
      }

      const durationMs = getCompletedPeerDurationMs(traceGraph, candidateRefValue, timingKey);
      if (durationMs === null) {
        invalidPeerCount += 1;
        continue;
      }

      const sample = { spanRef: candidateRefValue, durationMs };
      samples.push(sample);
      if (durationMs < selectedDurationMs && isFasterPeerSample(sample, fasterPeer)) {
        fasterPeer = sample;
      }
      if (durationMs > selectedDurationMs && isSlowerPeerSample(sample, slowerPeer)) {
        slowerPeer = sample;
      }
    }
  }

  if (samples.length === 0) {
    return {
      ...createEmptyPeerComparison('insufficient_peers', selectedDurationMs),
      evaluatedRowCount,
      filteredPeerCount,
      invalidPeerCount,
      truncated,
    };
  }

  const durationsMs = samples
    .map((sample) => sample.durationMs)
    .sort((left, right) => left - right);
  const medianDurationMs = getPeerDurationQuantile(durationsMs, 0.5);
  const p95DurationMs = getPeerDurationQuantile(durationsMs, 0.95);
  const fasterSampleCount = durationsMs.filter(
    (durationMs) => durationMs < selectedDurationMs,
  ).length;
  const equalSampleCount = durationsMs.filter(
    (durationMs) => durationMs === selectedDurationMs,
  ).length;
  const percentile = ((fasterSampleCount + equalSampleCount / 2) / samples.length) * 100;
  const unboundedSlowdownRatio =
    medianDurationMs !== null && medianDurationMs > 0
      ? selectedDurationMs / medianDurationMs
      : null;
  const slowdownRatio =
    unboundedSlowdownRatio !== null && Number.isFinite(unboundedSlowdownRatio)
      ? unboundedSlowdownRatio
      : null;
  const fasterSummary = fasterPeer ? buildSpanSummary(fasterPeer.spanRef) : null;
  const slowerSummary = slowerPeer ? buildSpanSummary(slowerPeer.spanRef) : null;

  return {
    status: 'ready',
    sampleCount: samples.length,
    evaluatedRowCount,
    filteredPeerCount,
    invalidPeerCount,
    truncated,
    selectedDurationMs,
    medianDurationMs,
    p95DurationMs,
    percentile,
    slowdownRatio,
    ...(fasterSummary ? { fasterPeer: fasterSummary } : {}),
    ...(slowerSummary ? { slowerPeer: slowerSummary } : {}),
  };
}

/** One call-local exact candidate retained only until bounded statistics are assembled. */
type PeerSpanSample = {
  /** Private mounted graph reference; this field never enters model-visible evidence. */
  readonly spanRef: SpanRef;
  /** Finite, nonnegative, completed duration using the active representative timing. */
  readonly durationMs: number;
};

/** Produces an honest unavailable comparison without inventing timing or peer evidence. */
function createEmptyPeerComparison(
  status: Extract<TraceSpanPeerComparisonStatus, 'insufficient_peers' | 'invalid_selected'>,
  selectedDurationMs: number | null,
): TraceSpanPeerComparison {
  return {
    status,
    sampleCount: 0,
    evaluatedRowCount: 0,
    filteredPeerCount: 0,
    invalidPeerCount: 0,
    truncated: false,
    selectedDurationMs,
    medianDurationMs: null,
    p95DurationMs: null,
    percentile: null,
    slowdownRatio: null,
  };
}

/** Reads one completed nonnegative duration without decoding raw trace sidecars. */
function getCompletedPeerDurationMs(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  timingKey?: string | null,
): number | null {
  const primaryTimingKey = traceGraph.getSpanPrimaryTimingKey(spanRef);
  const representativeTiming =
    timingKey && timingKey !== primaryTimingKey
      ? traceGraph.getSpanGeometrySource(spanRef, timingKey)?.timings[timingKey]
      : undefined;
  if (timingKey && timingKey !== primaryTimingKey && !representativeTiming) {
    return null;
  }
  const status = representativeTiming?.status ?? traceGraph.getSpanStatus(spanRef);
  const durationMs = representativeTiming?.durationMs ?? traceGraph.getSpanDurationMs(spanRef);
  return status === 'finished' &&
    durationMs !== null &&
    Number.isFinite(durationMs) &&
    durationMs >= 0
    ? durationMs
    : null;
}

/** Returns the conventional linearly interpolated quantile of bounded sorted durations. */
function getPeerDurationQuantile(
  durationsMs: readonly number[],
  percentile: number,
): number | null {
  if (durationsMs.length === 0) {
    return null;
  }

  const position = (durationsMs.length - 1) * percentile;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const lowerDurationMs = durationsMs[lowerIndex]!;
  const upperDurationMs = durationsMs[upperIndex]!;
  const result = lowerDurationMs + (upperDurationMs - lowerDurationMs) * (position - lowerIndex);
  return Number.isFinite(result) ? result : null;
}

/** Prefers the fastest strictly faster peer, using exact refs for deterministic equal-duration ties. */
function isFasterPeerSample(candidate: PeerSpanSample, current: PeerSpanSample | null): boolean {
  return (
    current === null ||
    candidate.durationMs < current.durationMs ||
    (candidate.durationMs === current.durationMs && candidate.spanRef < current.spanRef)
  );
}

/** Prefers the slowest strictly slower peer, using exact refs for deterministic equal-duration ties. */
function isSlowerPeerSample(candidate: PeerSpanSample, current: PeerSpanSample | null): boolean {
  return (
    current === null ||
    candidate.durationMs > current.durationMs ||
    (candidate.durationMs === current.durationMs && candidate.spanRef < current.spanRef)
  );
}

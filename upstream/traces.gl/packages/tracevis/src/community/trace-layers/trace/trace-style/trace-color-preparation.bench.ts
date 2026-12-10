import { bench, describe } from 'vitest';

import { buildSyntheticArrowTraceFixture } from '../test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { TraceGraph } from '../trace-graph/trace-graph';
import { encodeSpanRef } from '../trace-graph/trace-id-encoder';
import { interpolateColor } from './color-palette';
import { getReadableSpanBorderColor } from './trace-color-scheme';
import { createTraceGraphColorResolver, TRACE_COLOR } from './trace-colors';

import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { TraceThreadId } from '../trace-graph/trace-types';
import type {
  TraceColor,
  TraceColorScheme,
  TraceSpanColorAccessorSource,
} from './trace-color-scheme';

const COLOR_BENCHMARK_SPAN_COUNT = Number.parseInt(
  process.env.TRACEVIS_COLOR_BENCHMARK_SPANS ?? '273917',
  10,
);
const COLOR_BENCHMARK_OPTIONS = {
  iterations: 1,
  time: 0,
  warmupIterations: 0,
  warmupTime: 0,
  setup: prepareColorBenchmarkGraph,
} as const;
const COLOR_BENCHMARK_FILL: TraceColor = [96, 165, 250, 220];
let colorBenchmarkGraph: TraceGraph | undefined;

describe(`trace span color preparation (${COLOR_BENCHMARK_SPAN_COUNT} spans)`, () => {
  bench(
    'legacy border interpolation with a temporary contrast tuple',
    async () => {
      const startedAt = performance.now();
      let checksum = 0;
      for (let spanIndex = 0; spanIndex < COLOR_BENCHMARK_SPAN_COUNT; spanIndex += 1) {
        const [red, green, blue, alpha] = COLOR_BENCHMARK_FILL;
        const luminance = (red * 299 + green * 587 + blue * 114) / 1000;
        const target: TraceColor = luminance >= 140 ? [0, 0, 0, alpha] : [255, 255, 255, alpha];
        checksum += interpolateColor(COLOR_BENCHMARK_FILL, target, 0.24)[0];
      }
      reportColorBenchmark({
        scenario: 'legacy-border',
        startedAt,
        checksum,
        temporaryContrastTuples: COLOR_BENCHMARK_SPAN_COUNT,
      });
    },
    COLOR_BENCHMARK_OPTIONS,
  );

  bench(
    'direct border preparation without temporary contrast tuples',
    async () => {
      const startedAt = performance.now();
      let checksum = 0;
      for (let spanIndex = 0; spanIndex < COLOR_BENCHMARK_SPAN_COUNT; spanIndex += 1) {
        checksum += getReadableSpanBorderColor(COLOR_BENCHMARK_FILL)[0];
      }
      reportColorBenchmark({
        scenario: 'direct-border',
        startedAt,
        checksum,
        temporaryContrastTuples: 0,
      });
    },
    COLOR_BENCHMARK_OPTIONS,
  );

  bench(
    'legacy unowned keyword fallback for ordinary spans',
    async () => benchmarkKeywordOwnership(false),
    COLOR_BENCHMARK_OPTIONS,
  );

  bench(
    'owner-native nullable keyword styling for ordinary spans',
    async () => benchmarkKeywordOwnership(true),
    COLOR_BENCHMARK_OPTIONS,
  );
});

/** Measures scalar-only color ownership without retaining per-span benchmark state. */
function benchmarkKeywordOwnership(ownedKeywords: boolean): void {
  if (!colorBenchmarkGraph) {
    throw new Error('Expected one canonical Arrow-backed color benchmark graph.');
  }
  const graph = colorBenchmarkGraph;
  let allocatedKeywordArrays = 0;
  let nullableKeywordReads = 0;
  let keywordPresentationCalls = 0;
  const traceGraph: TraceSpanColorAccessorSource = {
    getSpanRankName: (spanRef) => graph.getSpanRankName(spanRef),
    getSpanStreamId: (spanRef) => graph.getSpanStreamId(spanRef) as TraceThreadId | null,
    getSpanName: (spanRef) => graph.getSpanName(spanRef),
    getSpanKeywords: (spanRef) => {
      allocatedKeywordArrays += 1;
      return graph.getSpanKeywords(spanRef);
    },
    getSpanKeywordsIfPresent: (spanRef) => {
      nullableKeywordReads += 1;
      return graph.getSpanKeywordsIfPresent(spanRef);
    },
    getSpanAttribute: (spanRef, path) => graph.getSpanAttribute(spanRef, path),
    getSpanPrimaryTimingKey: (spanRef) => graph.getSpanPrimaryTimingKey(spanRef),
    getSpanStatus: (spanRef) => graph.getSpanStatus(spanRef),
    getSpanStartTimeMs: (spanRef) => graph.getSpanStartTimeMs(spanRef),
    getSpanEndTimeMs: (spanRef) => graph.getSpanEndTimeMs(spanRef),
  };
  const colorScheme: TraceColorScheme = {
    id: ownedKeywords ? 'owned-keywords' : 'legacy-keywords',
    name: 'Benchmark keyword colors',
    getSpanStyleForRef: ({ traceGraph: source, spanRef }) => {
      source.getSpanKeywordsIfPresent?.(spanRef);
      return undefined;
    },
    getKeywordPresentation: () => {
      keywordPresentationCalls += 1;
      return undefined;
    },
    ...(ownedKeywords ? { keywordPresentationHandledBySpanStyle: true } : {}),
  };
  const resolver = createTraceGraphColorResolver({
    traceGraph,
    settings: {} as TraceVisSettings,
    colorScheme,
  });
  const fillColors = new Uint8Array(4);
  const lineColors = new Uint8Array(4);
  const startedAt = performance.now();

  for (let spanIndex = 0; spanIndex < COLOR_BENCHMARK_SPAN_COUNT; spanIndex += 1) {
    resolver.writeSpanBlockColors(encodeSpanRef(0, spanIndex), fillColors, 0, lineColors, 0, 'any');
  }
  if (fillColors[0] !== TRACE_COLOR.SPAN_FINISHED_FILL[0]) {
    throw new Error('The color ownership benchmark changed the canonical span fill.');
  }
  reportColorBenchmark({
    scenario: ownedKeywords ? 'owned-keywords' : 'legacy-keywords',
    startedAt,
    checksum: fillColors[0] + lineColors[0],
    allocatedKeywordArrays,
    nullableKeywordReads,
    keywordPresentationCalls,
  });
}

/** Builds one canonical Arrow-backed trace outside the measured color-preparation callbacks. */
async function prepareColorBenchmarkGraph(): Promise<void> {
  if (colorBenchmarkGraph) {
    return;
  }
  const fixture = buildSyntheticArrowTraceFixture({
    identityKey: 'tracevis-color-ownership-benchmark',
    rowCount: COLOR_BENCHMARK_SPAN_COUNT,
    processCount: 1,
    threadsPerProcess: 1,
  });
  colorBenchmarkGraph = new TraceGraph({
    traceDataset: buildTraceDatasetFromReadyTraceChunks({
      name: 'tracevis-color-ownership-benchmark',
      ...fixture.materializationInputs,
    }),
    traceStore: fixture.traceStore,
  });
}

/** Emits reproducible timing and allocation counts without retaining span-sized structures. */
function reportColorBenchmark(params: {
  /** Stable benchmark case label printed in the bounded result record. */
  readonly scenario: string;
  /** High-resolution timestamp captured immediately before measured work. */
  readonly startedAt: number;
  /** Scalar output guard ensuring the measured color computations remain observable. */
  readonly checksum: number;
  /** Number of intermediate contrast tuples allocated by the legacy border path. */
  readonly temporaryContrastTuples?: number;
  /** Number of fresh keyword arrays requested from the canonical graph accessor. */
  readonly allocatedKeywordArrays?: number;
  /** Number of direct nullable keyword reads performed by the owning color scheme. */
  readonly nullableKeywordReads?: number;
  /** Number of independent fallback presentation hooks invoked for ordinary spans. */
  readonly keywordPresentationCalls?: number;
}): void {
  process.stdout.write(
    `${JSON.stringify({
      type: 'tracevis-span-color-benchmark',
      scenario: params.scenario,
      spanCount: COLOR_BENCHMARK_SPAN_COUNT,
      durationMs: Number((performance.now() - params.startedAt).toFixed(3)),
      checksum: params.checksum,
      temporaryContrastTuples: params.temporaryContrastTuples ?? 0,
      allocatedKeywordArrays: params.allocatedKeywordArrays ?? 0,
      nullableKeywordReads: params.nullableKeywordReads ?? 0,
      keywordPresentationCalls: params.keywordPresentationCalls ?? 0,
    })}\n`,
  );
}

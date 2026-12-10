import { DISTRIBUTED_TRACE_PRESETS, type TracevisDatasetPreset } from './distributed-trace-presets';
import { normalizeChromeTraceFile, safeJsonParse } from 'traces.gl/trace-layers/trace';

import allRanksTraceFixtureUrl from '../../fixtures/traces/all-ranks.tracevis.json.gz?url';
import cpuGpuTrainingCausalityFixtureUrl from '../../fixtures/traces/cpu-gpu-training-causality.tracevis.json.gz?url';
import h100TraceFixtureUrl from '../../fixtures/traces/h100_trace.tracevis.json.gz?url';

import type {
  ChromeTraceFileSchema,
  TraceCrossProcessDependency,
  TraceProcess,
  TraceSearchFilterInput,
  TraceSpan,
  TraceSpanId,
  TraceSpanLayoutMode,
  TraceThread,
  TraceThreadId,
} from 'traces.gl/trace-layers/trace';

/** Looks up one built-in demo example by its stable trace identifier. */
export function getTracevisExampleTrace(traceId: string): TracevisExampleTrace | null {
  return TRACEVIS_EXAMPLE_TRACES.find((example) => example.traceId === traceId) ?? null;
}

/** Resolves an embedded, bundled, or remote example into a validated Chrome Trace payload. */
export async function loadTracevisExampleJson(
  example: TracevisExampleTrace,
  options: TracevisExampleLoadOptions = {},
): Promise<ChromeTraceFileSchema | null> {
  if (example.traceJson) {
    return example.traceJson;
  }
  const traceBytes = await loadTracevisExampleBytes(example, options);
  if (!traceBytes) {
    return null;
  }

  options.onProgress?.({
    phase: 'parsing',
    loadedBytes: traceBytes.byteLength,
    totalBytes: traceBytes.byteLength,
  });
  await yieldToMainThread();
  const parsedTraceJson = safeJsonParse<unknown>(new TextDecoder().decode(traceBytes));
  const traceJson = normalizeChromeTraceFile(parsedTraceJson);
  if (!traceJson) {
    throw new Error('The downloaded file is not a supported Chrome Trace payload.');
  }
  return traceJson;
}

/** Downloads and decompresses one selected fixture without parsing JSON on the main thread. */
export async function loadTracevisExampleBytes(
  example: TracevisExampleTrace,
  options: TracevisExampleLoadOptions = {},
): Promise<ArrayBuffer | null> {
  const source = example.fixtureSource ?? example.remoteSource;
  if (!source) {
    return null;
  }

  options.onProgress?.({
    phase: 'downloading',
    loadedBytes: 0,
    totalBytes: source.uncompressedSizeBytes,
  });

  const sourceUrl = new URL(source.url, window.location.href);
  if (example.fixtureSource) {
    if (sourceUrl.origin !== window.location.origin) {
      throw new Error('Bundled trace fixtures must use the current application origin.');
    }
  } else if (
    sourceUrl.protocol !== 'https:' ||
    sourceUrl.hostname !== 'raw.githubusercontent.com' ||
    !/^\/ChromeDevTools\/devtools-frontend\/[a-f\d]{40}\//.test(sourceUrl.pathname)
  ) {
    throw new Error('Remote examples must use a pinned raw.githubusercontent.com URL.');
  }

  const response = await fetch(sourceUrl, {
    // Local fixture URLs stay stable while their gzip contents change during development.
    cache: example.fixtureSource ? 'no-cache' : 'force-cache',
    credentials: 'omit',
    redirect: 'follow',
    referrerPolicy: 'no-referrer',
    signal: options.signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`Trace download failed with HTTP ${response.status}.`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  const declaredCompressedSize = contentLengthHeader ? Number(contentLengthHeader) : null;
  if (
    declaredCompressedSize !== null &&
    Number.isFinite(declaredCompressedSize) &&
    declaredCompressedSize > MAX_REMOTE_TRACE_COMPRESSED_SIZE_BYTES
  ) {
    throw new Error('The compressed trace exceeds the 32 MiB demo download limit.');
  }
  if (
    declaredCompressedSize !== null &&
    Number.isFinite(declaredCompressedSize) &&
    declaredCompressedSize !== source.compressedSizeBytes
  ) {
    throw new Error('The trace size does not match its pinned catalog metadata.');
  }

  const isDecodedByTransport = response.headers.get('content-encoding')?.toLowerCase() === 'gzip';
  if (!isDecodedByTransport && typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support gzip DecompressionStream.');
  }

  // Browsers transparently decode Content-Encoding responses, while GitHub and production asset
  // hosts can serve the same .gz fixture as raw bytes that still require explicit decompression.
  const decompressedStream = isDecodedByTransport
    ? response.body
    : response.body.pipeThrough(new DecompressionStream('gzip'));
  const traceBytes = await readStreamWithLimit(
    decompressedStream,
    MAX_REMOTE_TRACE_UNCOMPRESSED_SIZE_BYTES,
    (loadedBytes) =>
      options.onProgress?.({
        phase: 'downloading',
        loadedBytes,
        totalBytes: source.uncompressedSizeBytes,
      }),
    options.signal,
  );
  return traceBytes.buffer;
}

/** Progress emitted while a selected example is downloaded and decoded. */
export type TracevisExampleLoadProgress = {
  /** Current loader phase. */
  phase: 'downloading' | 'parsing';
  /** Decompressed JSON bytes accepted so far. */
  loadedBytes: number;
  /** Expected decompressed JSON size when known. */
  totalBytes: number | null;
};

/** Optional callbacks used while resolving a bundled or remote example. */
export type TracevisExampleLoadOptions = {
  /** Receives throttled progress updates for decompression batches and parsing. */
  onProgress?: (progress: TracevisExampleLoadProgress) => void;
  /** Cancels the fetch and active decompression stream. */
  signal?: AbortSignal;
};

/** Compact graph statistics shown in a standalone demo example tile. */
export type TracevisExampleStats = {
  /** Number of logical trace processes in the example payload. */
  processCount: number;
  /** Number of logical trace threads in the example payload. */
  threadCount: number;
  /** Number of spans that render as duration blocks in the example payload. */
  spanCount: number;
  /** Number of local and cross-process dependencies built from the example payload. */
  dependencyCount: number;
};

/** Optional visualization defaults applied when a built-in trace is newly selected. */
export type TracevisExampleDefaultConfiguration = {
  /** Initial span-color scheme selected for this example. */
  readonly traceColorSchemeId?: string;
  /** Initial search filters merged into the viewer's existing custom filters. */
  readonly searchFilters?: readonly TraceSearchFilterInput[];
};

/** One built-in dataset shown in the standalone traces.gl demo catalog. */
export type TracevisExampleTrace = {
  /** Stable trace identifier used by selection state and parsed trace storage. */
  traceId: string;
  /** Human-readable example name shown in the sidebar tile. */
  name: string;
  /** Short format label shown under the example name. */
  formatLabel: string;
  /** Optional visualization settings and custom filters applied on initial selection. */
  defaultConfiguration?: TracevisExampleDefaultConfiguration;
  /** Optional presentation presets; the first is applied on initial selection. */
  presets?: readonly TracevisDatasetPreset[];
  /**
   * Whether the demo keeps rich per-span compatibility user data after ingestion.
   *
   * Large examples may disable this when their visible styling only needs declared Arrow
   * attributes, keeping the example responsive without changing the library default.
   */
  retainSpanUserDataJson?: boolean;
  /** Compact graph statistics shown before the example is parsed by the viewer. */
  stats?: TracevisExampleStats;
  /** Optional remote source downloaded only after the user selects this example. */
  remoteSource?: TracevisRemoteExampleSource;
  /** Optional same-origin compressed fixture fetched only after the user selects this example. */
  fixtureSource?: TracevisFixtureExampleSource;
  /** Whether the example should use generated lanes or authored span geometry. */
  spanLayout?: TraceSpanLayoutMode;
  /** Chrome Trace payload parsed lazily when the example is selected. */
  traceJson?: ChromeTraceFileSchema;
  /** Prebuilt traces.gl processes used by examples that exercise traces.gl-native features. */
  ranks?: Readonly<TraceProcess[]>;
  /** Prebuilt traces.gl dependencies paired with the prebuilt processes. */
  crossProcessDependencies?: Readonly<TraceCrossProcessDependency[]>;
};

/** Viewer capability highlighted by one curated example workspace. */
export type TracevisExampleWorkspaceFeature = 'comparison' | 'small-multiples' | 'local-sql';

/** A one-click, trace-data-free workspace assembled from allowlisted public examples. */
export type TracevisExampleWorkspace = {
  /** Stable identifier used by UI and tests. */
  readonly id: string;
  /** Short action-oriented display name. */
  readonly name: string;
  /** Viewer capability demonstrated by the workspace. */
  readonly feature: TracevisExampleWorkspaceFeature;
  /** Concise explanation of what opens. */
  readonly description: string;
  /** Ordered allowlisted example trace identifiers selected by the workspace. */
  readonly traceIds: readonly string[];
};

/** Immutable public source metadata for one lazily downloaded demo trace. */
export type TracevisRemoteExampleSource = {
  /** Commit-pinned gzip URL used by the demo loader. */
  url: string;
  /** Human-readable upstream fixture page used for attribution. */
  sourceUrl: string;
  /** Short explanation of what makes the trace useful to explore. */
  description: string;
  /** Download size before browser-side gzip decompression. */
  compressedSizeBytes: number;
  /** JSON size after browser-side gzip decompression. */
  uncompressedSizeBytes: number;
};

/** Immutable metadata for one compressed fixture bundled with the demo application. */
export type TracevisFixtureExampleSource = {
  /** Same-origin gzip URL emitted by the Vite asset pipeline. */
  url: string;
  /** Optional human-readable upstream source page used for attribution. */
  sourceUrl?: string;
  /** Short explanation of what makes the trace useful to explore. */
  description: string;
  /** Optional human-readable provenance identifying the trace capture source. */
  origin?: string;
  /** Optional SPDX license identifier for a verified third-party fixture. */
  license?: string;
  /** Download size before browser-side gzip decompression. */
  compressedSizeBytes: number;
  /** JSON size after browser-side gzip decompression. */
  uncompressedSizeBytes: number;
};

const CHROME_DEVTOOLS_TRACE_REVISION = 'cf5c715e767d1f153dec32047921c4c69e537a29';
const CHROME_DEVTOOLS_TRACE_DIRECTORY =
  `https://raw.githubusercontent.com/ChromeDevTools/devtools-frontend/${CHROME_DEVTOOLS_TRACE_REVISION}` +
  '/front_end/panels/timeline/fixtures/traces';
const CHROME_DEVTOOLS_TRACE_SOURCE =
  `https://github.com/ChromeDevTools/devtools-frontend/tree/${CHROME_DEVTOOLS_TRACE_REVISION}` +
  '/front_end/panels/timeline/fixtures/traces';
const HTA_H100_TRACE_REVISION = '3fe0cd2bfe1403077ed69134baca93caee47673e';
const HTA_H100_TRACE_SOURCE =
  `https://github.com/facebookresearch/HolisticTraceAnalysis/blob/${HTA_H100_TRACE_REVISION}` +
  '/tests/data/h100/h100_trace.json.gz';
const MAX_REMOTE_TRACE_COMPRESSED_SIZE_BYTES = 32 * 1024 * 1024;
const MAX_REMOTE_TRACE_UNCOMPRESSED_SIZE_BYTES = 160 * 1024 * 1024;
const PROGRESS_BATCH_SIZE_BYTES = 1024 * 1024;
const YIELD_BATCH_SIZE_BYTES = 4 * 1024 * 1024;

const SIMPLE_SYNTHETIC_CHROME_TRACE_JSON = {
  displayTimeUnit: 'us',
  metadata: {
    source: 'tracevis-demo',
    synthetic: true,
  },
  traceEvents: [
    {
      name: 'process_name',
      ph: 'M',
      pid: 1,
      tid: 10,
      args: { name: 'Synthetic browser' },
    },
    {
      name: 'thread_name',
      ph: 'M',
      pid: 1,
      tid: 10,
      args: { name: 'Network' },
    },
    {
      name: 'thread_name',
      ph: 'M',
      pid: 1,
      tid: 20,
      args: { name: 'Renderer' },
    },
    {
      name: 'Fetch request',
      ph: 'X',
      pid: 1,
      tid: 10,
      ts: 1_000,
      dur: 6_000,
      cat: 'net',
      args: { route: '/demo' },
    },
    {
      name: 'Parse response',
      ph: 'X',
      pid: 1,
      tid: 10,
      ts: 7_600,
      dur: 2_300,
      cat: 'blink',
    },
    {
      name: 'Render frame',
      ph: 'X',
      pid: 1,
      tid: 20,
      ts: 8_000,
      dur: 5_000,
      cat: 'gpu',
    },
    {
      name: 'Commit UI',
      ph: 'X',
      pid: 1,
      tid: 20,
      ts: 13_500,
      dur: 1_500,
      cat: 'v8',
    },
    {
      name: 'response-ready',
      ph: 's',
      pid: 1,
      tid: 10,
      ts: 5_500,
      bind_id: 'response-ready',
    },
    {
      name: 'response-ready',
      ph: 'f',
      pid: 1,
      tid: 20,
      ts: 9_000,
      bind_id: 'response-ready',
    },
  ],
} satisfies ChromeTraceFileSchema;

const MANUAL_LAYOUT_THREAD = {
  type: 'trace-thread',
  name: 'Authored layout',
  threadId: 'manual-layout-thread' as TraceThreadId,
  processId: 'manual-layout-process',
} satisfies TraceThread;

const MANUAL_LAYOUT_SPANS = [
  buildManualLayoutSpan({
    spanId: 'manual-layout-ingest',
    name: 'Ingest',
    startTimeMs: 0,
    endTimeMs: 18,
    layoutTopY: 0,
    layoutHeight: 2.75,
    color: [66, 133, 244, 255],
  }),
  buildManualLayoutSpan({
    spanId: 'manual-layout-transform',
    name: 'Transform',
    startTimeMs: 6,
    endTimeMs: 32,
    layoutTopY: 3.25,
    layoutHeight: 4.5,
    color: [15, 157, 88, 255],
  }),
  buildManualLayoutSpan({
    spanId: 'manual-layout-validate',
    name: 'Validate',
    startTimeMs: 22,
    endTimeMs: 46,
    layoutTopY: 8.4,
    layoutHeight: 1.75,
    color: [244, 180, 0, 255],
  }),
  buildManualLayoutSpan({
    spanId: 'manual-layout-render',
    name: 'Render large band',
    startTimeMs: 38,
    endTimeMs: 72,
    layoutTopY: 10.8,
    layoutHeight: 6,
    color: [171, 71, 188, 255],
  }),
  buildManualLayoutSpan({
    spanId: 'manual-layout-export',
    name: 'Export',
    startTimeMs: 70,
    endTimeMs: 90,
    layoutTopY: 17.6,
    layoutHeight: 3.25,
    color: [219, 68, 55, 255],
  }),
] satisfies TraceSpan[];

const MANUAL_LAYOUT_PROCESSES = [
  {
    type: 'trace-process',
    processId: 'manual-layout-process',
    name: 'Manual layout process',
    rankNum: 0,
    stepNum: 0,
    threads: [MANUAL_LAYOUT_THREAD],
    threadMap: {
      [MANUAL_LAYOUT_THREAD.threadId]: MANUAL_LAYOUT_THREAD,
    },
    spans: MANUAL_LAYOUT_SPANS,
    spanMap: Object.fromEntries(MANUAL_LAYOUT_SPANS.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  },
] satisfies TraceProcess[];

/** Built-in example datasets available from the standalone traces.gl demo sidebar. */
export const TRACEVIS_EXAMPLE_TRACES: ReadonlyArray<TracevisExampleTrace> = [
  {
    traceId: 'simple-synthetic-chrome-trace',
    name: 'Simple Chrome Trace',
    formatLabel: 'Chrome trace',
    stats: {
      processCount: 1,
      threadCount: 2,
      spanCount: 4,
      dependencyCount: 1,
    },
    traceJson: SIMPLE_SYNTHETIC_CHROME_TRACE_JSON,
  },
  {
    traceId: 'manual-layout-trace',
    name: 'Manual Layout Trace',
    formatLabel: 'Custom layout',
    spanLayout: 'manual',
    stats: {
      processCount: 1,
      threadCount: 1,
      spanCount: 5,
      dependencyCount: 0,
    },
    ranks: MANUAL_LAYOUT_PROCESSES,
    crossProcessDependencies: [],
  },
  {
    traceId: 'cpu-gpu-training-causality',
    name: 'CPU ↔ GPU Training Causality',
    formatLabel: 'Synthetic PyTorch training step',
    defaultConfiguration: {
      traceColorSchemeId: 'activity',
    },
    fixtureSource: {
      url: cpuGpuTrainingCausalityFixtureUrl,
      description:
        'A compact synthetic training step with CPU preparation, asynchronous H→D copy, forward and backward GPU kernels, and a final CPU synchronization wait connected by causal flow arrows.',
      origin: 'traces.gl synthetic fixture',
      compressedSizeBytes: 768,
      uncompressedSizeBytes: 3_146,
    },
  },
  {
    traceId: 'hta-h100-gpu-trace',
    name: 'Dense GPU Training: Compute, Communication & Overlap',
    formatLabel: 'PyTorch Profiler · H100 · NCCL',
    retainSpanUserDataJson: false,
    defaultConfiguration: {
      traceColorSchemeId: 'activity',
    },
    fixtureSource: {
      url: h100TraceFixtureUrl,
      sourceUrl: HTA_H100_TRACE_SOURCE,
      description:
        'Explore six training steps with 274K CPU and GPU spans, including 38K GPU kernels. Follow CPU launches into GPU execution, HTA-derived critical-path arrows, and compute–communication overlap across multiple streams. Captures one rank of a two-rank distributed workload—not an all-ranks view.',
      origin: 'Meta Holistic Trace Analysis · PyTorch Profiler · rank 1 of 2',
      license: 'MIT',
      compressedSizeBytes: 5_128_267,
      uncompressedSizeBytes: 94_829_436,
    },
  },
  {
    traceId: 'all-ranks-distributed-trace',
    presets: DISTRIBUTED_TRACE_PRESETS,
    name: '4-GPU Distributed Transformer Training',
    formatLabel: 'PyTorch Profiler · NCCL · 4 ranks',
    defaultConfiguration: {
      traceColorSchemeId: 'activity',
      searchFilters: [{ query: 'ProfilerStep', searchScope: 'name', mode: 'exclude' }],
    },
    fixtureSource: {
      url: allRanksTraceFixtureUrl,
      description:
        'A 21M-parameter transformer trained on synthetic tokens across four GPUs using PyTorch DDP, with CPU operators, CUDA kernels, memory transfers, and NCCL all-reduce synchronization.',
      origin: 'traces.gl synthetic fixture · project-generated PyTorch DDP/NCCL workload',
      compressedSizeBytes: 1_327_293,
      uncompressedSizeBytes: 18_507_433,
    },
  },
  {
    traceId: 'chrome-devtools-threejs-gpu',
    name: 'Three.js GPU Workload',
    formatLabel: 'Chrome DevTools fixture · remote',
    remoteSource: buildChromeDevtoolsRemoteSource({
      filename: 'threejs-gpu.json.gz',
      description: 'A graphics-heavy Three.js capture with browser, renderer, and GPU activity.',
      compressedSizeBytes: 2_253_077,
      uncompressedSizeBytes: 4_214_175,
    }),
  },
  {
    traceId: 'chrome-devtools-many-requests',
    name: 'Many Network Requests',
    formatLabel: 'Chrome DevTools fixture · remote',
    remoteSource: buildChromeDevtoolsRemoteSource({
      filename: 'many-requests.json.gz',
      description: 'A dense network-loading capture for following request and renderer activity.',
      compressedSizeBytes: 804_834,
      uncompressedSizeBytes: 9_121_031,
    }),
  },
  {
    traceId: 'chrome-devtools-forced-reflow',
    name: 'Forced Reflow Stress Trace',
    formatLabel: 'Chrome DevTools fixture · large remote',
    remoteSource: buildChromeDevtoolsRemoteSource({
      filename: 'forced-reflow.json.gz',
      description: 'A large rendering trace centered on expensive synchronous layout work.',
      compressedSizeBytes: 10_414_670,
      uncompressedSizeBytes: 98_963_100,
    }),
  },
  {
    traceId: 'chrome-devtools-yahoo-news',
    name: 'Yahoo News Page Load',
    formatLabel: 'Chrome DevTools fixture · huge remote',
    remoteSource: buildChromeDevtoolsRemoteSource({
      filename: 'yahoo-news.json.gz',
      description: 'A real-world, multi-process page-load trace for large-scale exploration.',
      compressedSizeBytes: 16_950_731,
      uncompressedSizeBytes: 134_763_858,
    }),
  },
];

/** Curated viewer workspaces shown above the individual sample-trace catalog. */
export const TRACEVIS_EXAMPLE_WORKSPACES: readonly TracevisExampleWorkspace[] = [
  {
    id: 'browser-comparison',
    name: 'Compare two traces',
    feature: 'comparison',
    description: 'Inspect a baseline and candidate with alignment, linked selection, and deltas.',
    traceIds: ['chrome-devtools-threejs-gpu', 'chrome-devtools-many-requests'],
  },
  {
    id: 'synchronized-small-multiples',
    name: 'Navigate small multiples',
    feature: 'small-multiples',
    description: 'Explore three independent viewers with synchronized time-window navigation.',
    traceIds: [
      'simple-synthetic-chrome-trace',
      'manual-layout-trace',
      'chrome-devtools-threejs-gpu',
    ],
  },
  {
    id: 'local-sql-analysis',
    name: 'Query trace data with SQL',
    feature: 'local-sql',
    description: 'Run bounded read-only SQL over spans and dependencies entirely in the browser.',
    traceIds: ['manual-layout-trace'],
  },
];

/** Builds immutable metadata for one Chrome DevTools trace fixture. */
function buildChromeDevtoolsRemoteSource(
  source: Omit<TracevisRemoteExampleSource, 'url' | 'sourceUrl'> & {
    /** Filename within the pinned Chrome DevTools fixture directory. */
    filename: string;
  },
): TracevisRemoteExampleSource {
  return {
    url: `${CHROME_DEVTOOLS_TRACE_DIRECTORY}/${source.filename}`,
    sourceUrl: `${CHROME_DEVTOOLS_TRACE_SOURCE}/${source.filename}`,
    description: source.description,
    compressedSizeBytes: source.compressedSizeBytes,
    uncompressedSizeBytes: source.uncompressedSizeBytes,
  };
}

/** Reads a byte stream while bounding decompressed memory accepted by the demo. */
async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onBatch?: (loadedBytes: number) => void,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  let lastReportedByteLength = 0;
  let lastYieldedByteLength = 0;
  const cancelReader = () => {
    void reader.cancel(new DOMException('Trace load cancelled.', 'AbortError'));
  };
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancelReader, { once: true });

  try {
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        break;
      }
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        await reader.cancel();
        throw new Error('The decompressed trace exceeds the 160 MiB demo limit.');
      }
      chunks.push(value);
      if (byteLength - lastReportedByteLength >= PROGRESS_BATCH_SIZE_BYTES) {
        lastReportedByteLength = byteLength;
        onBatch?.(byteLength);
      }
      if (byteLength - lastYieldedByteLength >= YIELD_BATCH_SIZE_BYTES) {
        lastYieldedByteLength = byteLength;
        await yieldToMainThread();
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancelReader);
    reader.releaseLock();
  }

  if (byteLength !== lastReportedByteLength) {
    onBatch?.(byteLength);
  }

  const output = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/** Lets the browser paint progress UI between large decompression batches. */
async function yieldToMainThread(): Promise<void> {
  const scheduler = (
    globalThis as typeof globalThis & {
      scheduler?: { yield?: () => Promise<void> };
    }
  ).scheduler;
  if (scheduler?.yield) {
    await scheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function buildManualLayoutSpan({
  spanId,
  name,
  startTimeMs,
  endTimeMs,
  layoutTopY,
  layoutHeight,
  color,
}: {
  spanId: string;
  name: string;
  startTimeMs: number;
  endTimeMs: number;
  layoutTopY: number;
  layoutHeight: number;
  color: readonly [number, number, number, number];
}): TraceSpan {
  const durationMs = endTimeMs - startTimeMs;
  return {
    type: 'trace-span',
    spanId: spanId as TraceSpanId,
    threadId: MANUAL_LAYOUT_THREAD.threadId,
    processName: 'Manual layout process',
    name,
    keywords: [],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
        status: 'finished',
        startTimeMs,
        endTimeMs,
        durationMs,
        durationMsAsString: `${durationMs}ms`,
      },
    },
    layoutTopY,
    layoutHeight,
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
    userData: {
      color,
    },
  };
}

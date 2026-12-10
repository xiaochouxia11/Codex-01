import { buildTraceChunkDataFromTraceProcesses } from './ingestion/arrow-trace';
import { normalizeChromeTraceFile } from './loaders/chrome-trace-loader/chrome-trace-schema';
import { parseChromeTrace } from './loaders/chrome-trace-loader/parse-chrome-trace';
import { buildTraceRanksFromChromeTrace } from './trace-chrome/build-trace-graph-from-chrome-trace';
import { createStaticTraceGraphRuntimeSource } from './trace-chunk-store';
import { TraceGraph } from './trace-graph/trace-graph';

import type { TraceChunk } from './trace-chunk';
import type { TraceChunkDescriptor, TraceChunkStore } from './trace-chunk-store';
import type { TraceGraphRuntimeSource } from './trace-graph/trace-graph-runtime-source';
import type {
  TraceCrossProcessDependency,
  TraceProcess,
  TraceSpanAttributePath,
  TraceSpanLayoutMode,
} from './trace-graph/trace-types';

/** Framework-neutral source formats accepted by static trace graph materialization. */
export type StaticTraceGraphInput =
  | {
      /** Identifies a UTF-8 encoded Chrome Trace JSON document. */
      readonly kind: 'chrome-trace-bytes';
      /** Exact Chrome Trace JSON bytes, including bounded typed-array views. */
      readonly bytes: ArrayBuffer | ArrayBufferView;
    }
  | {
      /** Identifies an already parsed Chrome Trace JSON document. */
      readonly kind: 'chrome-trace-json';
      /** Untrusted Chrome Trace document validated exactly once during ingestion. */
      readonly traceJson: unknown;
    }
  | {
      /** Identifies already normalized, framework-neutral trace processes. */
      readonly kind: 'trace-processes';
      /** Normalized processes whose parser-local spans own the input rows. */
      readonly processes: readonly TraceProcess[];
      /** Cross-process dependencies shared by the normalized input processes. */
      readonly crossProcessDependencies?: readonly TraceCrossProcessDependency[];
      /** Whether normalized spans use generated or authored vertical geometry. */
      readonly spanLayout?: TraceSpanLayoutMode;
    };

/** Inputs for constructing one authoritative static trace graph runtime snapshot. */
export type MaterializeStaticTraceGraphRuntimeOptions = {
  /** Stable source identity attached to the authoritative static chunk store. */
  readonly identityKey: string;
  /** Optional human-friendly name attached to the materialized trace graph. */
  readonly name?: string;
  /** Bytes, parsed Chrome JSON, or normalized trace processes to ingest. */
  readonly input: StaticTraceGraphInput;
  /** Declared span user-data paths retained in canonical Arrow attribute columns. */
  readonly declaredSpanAttributePaths?: readonly TraceSpanAttributePath[];
};

/** One immutable static graph plus the exact chunk-store-owned runtime that backs it. */
export type StaticTraceGraphRuntime = {
  /** Dataset and store consumed directly by reusable trace graph and viewer APIs. */
  readonly runtimeSource: TraceGraphRuntimeSource<
    TraceChunkStore<TraceChunk, TraceChunkDescriptor>
  >;
  /** Authoritative owner of finalized static chunks and canonical span references. */
  readonly traceChunkStore: TraceChunkStore<TraceChunk, TraceChunkDescriptor>;
  /** Query-ready graph facade materialized from the same runtime dataset and store. */
  readonly traceGraph: TraceGraph;
};

/**
 * Materializes bytes, Chrome JSON, or normalized processes into one canonical static trace graph.
 *
 * Chrome JSON is parsed and validated once, and no application store, framework lifecycle, cache,
 * or proprietary source contract is introduced at this reusable ingestion boundary.
 */
export function materializeStaticTraceGraphRuntime(
  options: MaterializeStaticTraceGraphRuntimeOptions,
): StaticTraceGraphRuntime {
  let processes: readonly TraceProcess[];
  let crossProcessDependencies: readonly TraceCrossProcessDependency[];
  let spanLayout: TraceSpanLayoutMode | undefined;

  if (options.input.kind === 'trace-processes') {
    processes = options.input.processes;
    crossProcessDependencies = options.input.crossProcessDependencies ?? [];
    spanLayout = options.input.spanLayout;
  } else {
    const traceJson =
      options.input.kind === 'chrome-trace-bytes'
        ? (JSON.parse(new TextDecoder().decode(options.input.bytes)) as unknown)
        : options.input.traceJson;
    const parsedChromeTrace = parseChromeTrace(normalizeChromeTraceFile(traceJson) ?? traceJson);
    const traceRanks = buildTraceRanksFromChromeTrace(parsedChromeTrace);
    processes = traceRanks.ranks;
    crossProcessDependencies = traceRanks.crossProcessDependencies;
  }

  const runtimeSource = createStaticTraceGraphRuntimeSource({
    identityKey: options.identityKey,
    name: options.name,
    chunks: buildTraceChunkDataFromTraceProcesses(processes, {
      declaredSpanAttributePaths: options.declaredSpanAttributePaths,
    }),
    crossProcessDependencies,
    spanLayout,
  });
  const traceChunkStore = runtimeSource.traceStore;
  if (!traceChunkStore) {
    throw new Error('A static trace runtime must expose its authoritative chunk store.');
  }

  return {
    runtimeSource,
    traceChunkStore,
    traceGraph: new TraceGraph(runtimeSource),
  };
}

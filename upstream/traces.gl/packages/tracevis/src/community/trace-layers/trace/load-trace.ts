import { buildTraceChunkDataFromTraceProcesses } from './ingestion/arrow-trace';
import { normalizeChromeTraceFile, parseChromeTrace } from './loaders/chrome-trace-loader';
import { buildTraceRanksFromChromeTrace } from './trace-chrome/build-trace-graph-from-chrome-trace';
import { TraceGraph } from './trace-graph/trace-graph';
import { loadStaticTraceGraphRuntimeSource } from './trace-static-source-adapter';

import type { ChromeTraceEventSchema, ChromeTraceFileSchema } from './loaders/chrome-trace-loader';

/** Chrome trace input accepted by the public one-call trace loader. */
export type TraceSource =
  | Blob
  | ArrayBuffer
  | ArrayBufferView
  | string
  | ChromeTraceFileSchema
  | readonly ChromeTraceEventSchema[];

/** Optional presentation and cancellation controls for one trace load. */
export type LoadTraceOptions = {
  /** Human-readable graph name; defaults to the selected filename or `Trace`. */
  readonly name?: string;
  /** Cancels source reading and prevents a cancelled load from publishing a graph. */
  readonly signal?: AbortSignal;
};

/**
 * Load a Chrome trace file, JSON payload, UTF-8 bytes, or event array into a ready trace graph.
 *
 * Source acquisition stays with the caller: strings contain JSON text and are never treated as
 * URLs or filesystem paths. Raw source values are not retained by the returned graph.
 *
 * @example
 * const traceGraph = await loadTrace(file, { signal });
 */
export async function loadTrace(
  source: TraceSource,
  options: LoadTraceOptions = {},
): Promise<TraceGraph> {
  const name = options.name ?? getTraceSourceName(source);
  const runtimeSource = await loadStaticTraceGraphRuntimeSource({
    source,
    signal: options.signal ?? new AbortController().signal,
    adapter: {
      async load(traceSource) {
        const payload = await readTraceSource(traceSource);
        const normalizedTrace = normalizeChromeTraceFile(payload);
        if (!normalizedTrace) {
          throw new Error('The source does not contain a valid Chrome trace.');
        }

        const chromeTrace = parseChromeTrace(normalizedTrace);
        const { ranks, crossProcessDependencies } = buildTraceRanksFromChromeTrace(chromeTrace);
        return {
          identityKey: `trace:${name}`,
          name,
          chunks: buildTraceChunkDataFromTraceProcesses(ranks),
          crossProcessDependencies,
        };
      },
    },
  });

  try {
    return new TraceGraph(runtimeSource);
  } catch (error) {
    runtimeSource.traceStore.dispose();
    throw error;
  }
}

/** Derive a safe presentation name from a browser-selected file when available. */
function getTraceSourceName(source: TraceSource): string {
  if (typeof Blob !== 'undefined' && source instanceof Blob && 'name' in source) {
    const name = source.name;
    if (typeof name === 'string' && name.trim()) {
      return name;
    }
  }
  return 'Trace';
}

/** Decode caller-provided Chrome trace input without fetching or retaining the source. */
async function readTraceSource(source: TraceSource): Promise<unknown> {
  if (typeof source === 'string') {
    return JSON.parse(source) as unknown;
  }
  if (typeof Blob !== 'undefined' && source instanceof Blob) {
    return JSON.parse(await source.text()) as unknown;
  }
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    return JSON.parse(new TextDecoder().decode(source)) as unknown;
  }
  return source;
}

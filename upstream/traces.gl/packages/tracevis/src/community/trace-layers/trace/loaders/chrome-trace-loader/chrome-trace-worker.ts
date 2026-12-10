import {
  collectDehydratedArrowTableTransferables,
  dehydrateArrowTable,
  hydrateArrowTable,
} from '../../../loaders/arrow-table-transport';
import {
  buildArrowTraceCrossProcessDependencyTable,
  buildTraceChunkDataFromTraceProcesses,
} from '../../ingestion/arrow-trace';
import {
  collectDehydratedTraceChunkTransferables,
  dehydrateTraceChunkData,
  hydrateTraceChunkData,
} from '../../trace-chunk-transport';
import { buildTraceRanksFromChromeTrace } from '../../trace-chrome/build-trace-graph-from-chrome-trace';
import { materializeTraceCrossProcessDependenciesFromArrowTable } from '../../trace-graph/trace-cross-process-dependency-table';
import {
  appendChromeTraceFileChunk,
  createChromeTraceFileTokenizer,
} from './chrome-trace-json-stream';
import { parseChromeTrace } from './parse-chrome-trace';

import type { DehydratedArrowTable } from '../../../loaders/arrow-table-transport';
import type { ArrowTraceCrossProcessDependencyTable } from '../../ingestion/arrow-trace';
import type { TraceChunkData } from '../../trace-chunk-data';
import type { DehydratedTraceChunkData } from '../../trace-chunk-transport';
import type {
  TraceCrossProcessDependency,
  TraceProcess,
  TraceSpanAttributePath,
} from '../../trace-graph/trace-types';
import type { ChromeTraceFileSchema } from './chrome-trace-schema';

/** Default upper bound for one Chrome trace payload sent to a worker. */
export const DEFAULT_CHROME_TRACE_WORKER_MAX_INPUT_BYTES = 160 * 1024 * 1024;

const CHROME_TRACE_WORKER_PARSE_BATCH_BYTES = 1024 * 1024;
const MAX_CHROME_TRACE_WORKER_DECLARED_ATTRIBUTE_PATHS = 64;
const MAX_CHROME_TRACE_WORKER_DECLARED_ATTRIBUTE_DEPTH = 8;
const MAX_CHROME_TRACE_WORKER_DECLARED_ATTRIBUTE_SEGMENT_LENGTH = 256;

/** Loading phases published by the Chrome trace worker boundary. */
export type ChromeTraceWorkerProgressPhase = 'parsing' | 'normalizing' | 'building';

/** Bounded progress published between expensive worker phases. */
export type ChromeTraceWorkerProgress = {
  /** Current worker phase. */
  readonly phase: ChromeTraceWorkerProgressPhase;
  /** Human-readable phase description. */
  readonly message: string;
  /** Number of completed preparation phases. */
  readonly completedSteps: number;
  /** Stable number of worker preparation phases. */
  readonly totalSteps: 3;
  /** Number of source bytes decoded and tokenized so far. */
  readonly processedBytes: number;
  /** Total source bytes owned by the worker request. */
  readonly totalBytes: number;
  /** Number of complete trace events parsed so far. */
  readonly parsedEvents: number;
};

/** Legacy graph inputs prepared synchronously inside the Chrome trace worker. */
export type ChromeTraceWorkerResult = {
  /** Normalized trace processes ready for shared graph construction. */
  readonly ranks: Readonly<TraceProcess[]>;
  /** Normalized cross-process dependencies ready for shared graph construction. */
  readonly crossProcessDependencies: Readonly<TraceCrossProcessDependency[]>;
};

/** Hydrated parser-local chunks returned to the application after worker transport. */
export type ChromeTraceWorkerLoadResult = {
  /** Canonical parser-local Arrow chunks built off the main thread. */
  readonly chunks: readonly TraceChunkData[];
  /**
   * Compatibility dependency objects, materialized on demand for columnar worker responses.
   *
   * Prefer {@link ChromeTraceWorkerLoadResult.crossProcessDependencyTable} when passing a
   * modern worker result into a static runtime to avoid recreating row objects.
   */
  readonly crossProcessDependencies: Readonly<TraceCrossProcessDependency[]>;
  /** Canonical worker-built cross-process Arrow table, when supported by the worker host. */
  readonly crossProcessDependencyTable?: Readonly<ArrowTraceCrossProcessDependencyTable>;
};

/** Minimal browser worker contract used by the reusable loader client. */
export type ChromeTraceWorkerLike = {
  /** Sends one request and optional ownership-transfer list to the worker. */
  postMessage(message: unknown, transfer?: Transferable[]): void;
  /** Adds a message or runtime-error listener. */
  addEventListener(type: 'message' | 'error', listener: EventListener): void;
  /** Removes a previously installed message or runtime-error listener. */
  removeEventListener(type: 'message' | 'error', listener: EventListener): void;
  /** Immediately stops worker execution. */
  terminate(): void;
};

/** Minimal worker-global contract accepted by `installChromeTraceWorkerHost`. */
export type ChromeTraceWorkerHostScope = {
  /** Publishes progress, result, or safe error messages to the owning page. */
  postMessage(message: unknown, transfer?: Transferable[]): void;
  /** Installs the request listener. */
  addEventListener(type: 'message', listener: EventListener): void;
  /** Removes the request listener. */
  removeEventListener(type: 'message', listener: EventListener): void;
};

/** Options for constructing a browser Chrome trace worker request. */
export type ChromeTraceWorkerLoadOptions = {
  /** Creates one isolated module worker for this load. */
  readonly createWorker: () => ChromeTraceWorkerLike;
  /** Cancels parsing by terminating the isolated worker. */
  readonly signal?: AbortSignal;
  /** Receives bounded phase progress on the main thread. */
  readonly onProgress?: (progress: ChromeTraceWorkerProgress) => void;
  /** Transfers ownership of the input buffer instead of cloning it. */
  readonly transferInput?: boolean;
  /** Maximum accepted input bytes. */
  readonly maxInputBytes?: number;
  /** Declared primitive span attributes projected directly into worker-owned Arrow columns. */
  readonly declaredSpanAttributePaths?: readonly TraceSpanAttributePath[];
  /**
   * Whether to retain serialized compatibility user data in worker-owned span sidecars.
   *
   * Defaults to true. Disable only when callers project every required display attribute into
   * declared span columns and do not need rich per-span user data after loading.
   */
  readonly retainSpanUserDataJson?: boolean;
};

/** Error raised when a Chrome trace worker load is explicitly cancelled. */
export class ChromeTraceWorkerLoadCancelledError extends Error {
  /** Creates a stable cancellation error for callers and tests. */
  constructor(message = 'Chrome trace worker load was cancelled.') {
    super(message);
    this.name = 'ChromeTraceWorkerLoadCancelledError';
  }
}

/** Returns whether an unknown failure represents explicit worker-load cancellation. */
export function isChromeTraceWorkerLoadCancelledError(
  error: unknown,
): error is ChromeTraceWorkerLoadCancelledError {
  return error instanceof ChromeTraceWorkerLoadCancelledError;
}

/**
 * Parses and prepares one Chrome trace in an isolated caller-provided browser worker.
 *
 * A fresh worker is terminated after success, failure, or cancellation so no trace graph remains
 * retained behind the public loader boundary.
 */
export function loadChromeTraceInWorker(
  source: ArrayBuffer,
  options: ChromeTraceWorkerLoadOptions,
): Promise<ChromeTraceWorkerLoadResult> {
  const maxInputBytes = normalizeMaxInputBytes(options.maxInputBytes);
  if (source.byteLength > maxInputBytes) {
    return Promise.reject(
      new Error(
        `Chrome trace worker input exceeds the ${formatByteLimit(maxInputBytes)} byte limit.`,
      ),
    );
  }
  if (options.signal?.aborted) {
    return Promise.reject(new ChromeTraceWorkerLoadCancelledError());
  }
  if (
    options.declaredSpanAttributePaths !== undefined &&
    !isChromeTraceWorkerDeclaredSpanAttributePaths(options.declaredSpanAttributePaths)
  ) {
    return Promise.reject(
      new Error('Chrome trace worker declared span attribute paths are invalid.'),
    );
  }
  if (
    options.retainSpanUserDataJson !== undefined &&
    typeof options.retainSpanUserDataJson !== 'boolean'
  ) {
    return Promise.reject(new Error('Chrome trace worker sidecar retention is invalid.'));
  }

  return new Promise((resolve, reject) => {
    let worker: ChromeTraceWorkerLike;
    try {
      worker = options.createWorker();
    } catch (error) {
      reject(toSafeWorkerError(error));
      return;
    }

    let settled = false;
    const finish = (outcome: { result: ChromeTraceWorkerLoadResult } | { error: Error }) => {
      if (settled) {
        return;
      }
      settled = true;
      options.signal?.removeEventListener('abort', handleAbort);
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleWorkerError);
      worker.terminate();
      if ('result' in outcome) {
        resolve(outcome.result);
      } else {
        reject(outcome.error);
      }
    };
    const handleAbort = () => finish({ error: new ChromeTraceWorkerLoadCancelledError() });
    const handleMessage: EventListener = (event) => {
      const message = (event as MessageEvent<unknown>).data;
      if (!isChromeTraceWorkerResponse(message)) {
        finish({ error: new Error('Chrome trace worker returned an invalid response.') });
        return;
      }
      if (message.type === 'tracevis.chrome-trace.progress') {
        try {
          options.onProgress?.(message.progress);
        } catch (error) {
          finish({ error: toSafeWorkerError(error) });
        }
        return;
      }
      if (message.type === 'tracevis.chrome-trace.result') {
        try {
          finish({
            result: hydrateChromeTraceWorkerResponseResult(
              message.result,
              options.declaredSpanAttributePaths,
              options.retainSpanUserDataJson,
            ),
          });
        } catch (error) {
          finish({ error: toSafeWorkerError(error) });
        }
        return;
      }
      finish({ error: new Error(message.error.message) });
    };
    const handleWorkerError: EventListener = (event) => {
      const message = (event as ErrorEvent).message;
      finish({ error: new Error(limitErrorMessage(message || 'Chrome trace worker failed.')) });
    };

    options.signal?.addEventListener('abort', handleAbort, { once: true });
    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleWorkerError);
    if (options.signal?.aborted) {
      handleAbort();
      return;
    }
    try {
      worker.postMessage(
        {
          type: 'tracevis.chrome-trace.load',
          source,
          maxInputBytes,
          ...(options.declaredSpanAttributePaths !== undefined
            ? { declaredSpanAttributePaths: options.declaredSpanAttributePaths }
            : {}),
          ...(options.retainSpanUserDataJson !== undefined
            ? { retainSpanUserDataJson: options.retainSpanUserDataJson }
            : {}),
        } satisfies ChromeTraceWorkerRequest,
        options.transferInput ? [source] : undefined,
      );
    } catch (error) {
      finish({ error: toSafeWorkerError(error) });
    }
  });
}

/** Parses and prepares one Chrome trace synchronously inside a worker global. */
export function prepareChromeTraceWorkerResult(
  source: ArrayBuffer,
  options: {
    /** Maximum accepted input bytes. */
    readonly maxInputBytes?: number;
    /** Receives bounded phase progress before each expensive step. */
    readonly onProgress?: (progress: ChromeTraceWorkerProgress) => void;
  } = {},
): ChromeTraceWorkerResult {
  const maxInputBytes = normalizeMaxInputBytes(options.maxInputBytes);
  if (source.byteLength > maxInputBytes) {
    throw new Error(
      `Chrome trace worker input exceeds the ${formatByteLimit(maxInputBytes)} byte limit.`,
    );
  }

  const traceJson = parseWorkerJsonInBatches(source, options.onProgress);
  const parsedEvents = traceJson.traceEvents.length;
  options.onProgress?.(
    buildProgress(
      'normalizing',
      'Normalizing trace events…',
      1,
      source.byteLength,
      source.byteLength,
      parsedEvents,
    ),
  );
  const trace = parseChromeTrace(traceJson);
  options.onProgress?.(
    buildProgress(
      'building',
      'Building processes and tracks…',
      2,
      source.byteLength,
      source.byteLength,
      parsedEvents,
    ),
  );
  const { ranks, crossProcessDependencies } = buildTraceRanksFromChromeTrace(trace);
  return { ranks, crossProcessDependencies };
}

/** Installs the standard Chrome trace request protocol in a module worker. */
export function installChromeTraceWorkerHost(scope: ChromeTraceWorkerHostScope): () => void {
  let active = true;
  let requestAccepted = false;
  const handleMessage: EventListener = (event) => {
    const request = (event as MessageEvent<unknown>).data;
    if (!active || requestAccepted || !isChromeTraceWorkerRequest(request)) {
      return;
    }
    requestAccepted = true;
    try {
      const legacyResult = prepareChromeTraceWorkerResult(request.source, {
        maxInputBytes: request.maxInputBytes,
        onProgress: (progress) =>
          scope.postMessage({
            type: 'tracevis.chrome-trace.progress',
            progress,
          } satisfies ChromeTraceWorkerProgressResponse),
      });
      const result = buildChromeTraceWorkerTransportResult(
        legacyResult,
        request.declaredSpanAttributePaths,
        request.retainSpanUserDataJson,
      );
      scope.postMessage(
        {
          type: 'tracevis.chrome-trace.result',
          result,
        } satisfies ChromeTraceWorkerResultResponse,
        collectChromeTraceWorkerTransportTransferables(result),
      );
    } catch (error) {
      scope.postMessage({
        type: 'tracevis.chrome-trace.error',
        error: { message: limitErrorMessage(toSafeWorkerError(error).message) },
      } satisfies ChromeTraceWorkerErrorResponse);
    }
  };
  scope.addEventListener('message', handleMessage);
  let removed = false;
  return () => {
    if (removed) {
      return;
    }
    removed = true;
    active = false;
    scope.removeEventListener('message', handleMessage);
  };
}

type ChromeTraceWorkerRequest = {
  readonly type: 'tracevis.chrome-trace.load';
  readonly source: ArrayBuffer;
  readonly maxInputBytes: number;
  readonly declaredSpanAttributePaths?: readonly TraceSpanAttributePath[];
  /** Whether the worker retains serialized compatibility user data in span sidecars. */
  readonly retainSpanUserDataJson?: boolean;
};

type ChromeTraceWorkerProgressResponse = {
  readonly type: 'tracevis.chrome-trace.progress';
  readonly progress: ChromeTraceWorkerProgress;
};

type ChromeTraceWorkerResultResponse = {
  readonly type: 'tracevis.chrome-trace.result';
  readonly result: ChromeTraceWorkerTransportResult | ChromeTraceWorkerResult;
};

type ChromeTraceWorkerErrorResponse = {
  readonly type: 'tracevis.chrome-trace.error';
  readonly error: { readonly message: string };
};

type ChromeTraceWorkerResponse =
  | ChromeTraceWorkerProgressResponse
  | ChromeTraceWorkerResultResponse
  | ChromeTraceWorkerErrorResponse;

type ChromeTraceWorkerTransportResult =
  | {
      /** Transferable parser-local chunks prepared inside the worker. */
      readonly chunks: readonly DehydratedTraceChunkData[];
      /** Transferable graph-global cross-process dependency table prepared inside the worker. */
      readonly crossProcessDependencyTable: DehydratedArrowTable;
    }
  | {
      /** Transferable parser-local chunks prepared by a compatibility worker host. */
      readonly chunks: readonly DehydratedTraceChunkData[];
      /** Legacy normalized cross-process dependency objects from an older worker host. */
      readonly crossProcessDependencies: Readonly<TraceCrossProcessDependency[]>;
    };

/** Builds one finite bounded progress record. */
function buildProgress(
  phase: ChromeTraceWorkerProgressPhase,
  message: string,
  completedSteps: number,
  processedBytes: number,
  totalBytes: number,
  parsedEvents: number,
): ChromeTraceWorkerProgress {
  return {
    phase,
    message,
    completedSteps,
    totalSteps: 3,
    processedBytes,
    totalBytes,
    parsedEvents,
  };
}

/** Validates the host-provided worker input bound. */
function normalizeMaxInputBytes(value = DEFAULT_CHROME_TRACE_WORKER_MAX_INPUT_BYTES): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Chrome trace worker maxInputBytes must be a positive safe integer.');
  }
  return value;
}

/** Formats one byte limit without locale-dependent punctuation. */
function formatByteLimit(value: number): string {
  return String(value);
}

/** Parses worker-owned JSON in bounded source batches without retaining a second full JSON string. */
function parseWorkerJsonInBatches(
  source: ArrayBuffer,
  onProgress: ((progress: ChromeTraceWorkerProgress) => void) | undefined,
): ChromeTraceFileSchema {
  const tokenizer = createChromeTraceFileTokenizer(undefined);
  const traceEvents: ChromeTraceFileSchema['traceEvents'] = [];
  const decoder = new TextDecoder();

  for (
    let offset = 0;
    offset < source.byteLength;
    offset += CHROME_TRACE_WORKER_PARSE_BATCH_BYTES
  ) {
    const nextOffset = Math.min(offset + CHROME_TRACE_WORKER_PARSE_BATCH_BYTES, source.byteLength);
    const sourceBatch = new Uint8Array(source, offset, nextOffset - offset);
    try {
      const textBatch = decoder.decode(sourceBatch, { stream: nextOffset < source.byteLength });
      for (const event of appendChromeTraceFileChunk(tokenizer, textBatch)) {
        traceEvents.push(event);
      }
    } catch {
      throw new Error('The worker input is not valid Chrome Trace JSON.');
    }
    onProgress?.(
      buildProgress(
        'parsing',
        'Parsing trace JSON…',
        0,
        nextOffset,
        source.byteLength,
        traceEvents.length,
      ),
    );
  }

  if (
    !tokenizer.finishedTraceEventsArray ||
    !tokenizer.rootJsonComplete ||
    tokenizer.rootJsonInvalid ||
    tokenizer.rootSuffixInsideString
  ) {
    throw new Error('The worker input is not a supported Chrome Trace payload.');
  }
  return {
    traceEvents,
    ...(tokenizer.displayTimeUnit ? { displayTimeUnit: tokenizer.displayTimeUnit } : {}),
  };
}

/** Builds transferable Arrow chunks after the legacy graph builder has finished inside a worker. */
function buildChromeTraceWorkerTransportResult(
  result: ChromeTraceWorkerResult,
  declaredSpanAttributePaths?: readonly TraceSpanAttributePath[],
  retainSpanUserDataJson?: boolean,
): ChromeTraceWorkerTransportResult {
  return {
    chunks: buildTraceChunkDataFromTraceProcesses(result.ranks, {
      declaredSpanAttributePaths,
      retainSpanUserDataJson,
    }).map(dehydrateTraceChunkData),
    crossProcessDependencyTable: dehydrateArrowTable(
      buildArrowTraceCrossProcessDependencyTable(result.crossProcessDependencies),
      { copy: 'sliced', maxOwnedBufferPaddingBytes: 64 },
    ) as unknown as DehydratedArrowTable,
  };
}

/** Hydrates the production transport result, retaining a legacy fallback for older test hosts. */
function hydrateChromeTraceWorkerResponseResult(
  result: ChromeTraceWorkerTransportResult | ChromeTraceWorkerResult,
  declaredSpanAttributePaths?: readonly TraceSpanAttributePath[],
  retainSpanUserDataJson?: boolean,
): ChromeTraceWorkerLoadResult {
  if (isChromeTraceWorkerTransportResult(result)) {
    if ('crossProcessDependencyTable' in result) {
      const crossProcessDependencyTable = hydrateArrowTable(
        result.crossProcessDependencyTable,
      ) as unknown as ArrowTraceCrossProcessDependencyTable;
      return {
        chunks: result.chunks.map(hydrateTraceChunkData),
        crossProcessDependencyTable,
        get crossProcessDependencies(): Readonly<TraceCrossProcessDependency[]> {
          return materializeTraceCrossProcessDependenciesFromArrowTable({
            crossProcessDependencyTable,
          });
        },
      };
    }
    return {
      chunks: result.chunks.map(hydrateTraceChunkData),
      crossProcessDependencies: result.crossProcessDependencies,
    };
  }
  return {
    chunks: buildTraceChunkDataFromTraceProcesses(result.ranks, {
      declaredSpanAttributePaths,
      retainSpanUserDataJson,
    }),
    crossProcessDependencies: result.crossProcessDependencies,
  };
}

/** Collects each unique Arrow backing buffer for ownership transfer to the main thread. */
function collectChromeTraceWorkerTransportTransferables(
  result: ChromeTraceWorkerTransportResult,
): Transferable[] {
  const transferables = new Set<Transferable>();
  for (const chunk of result.chunks) {
    for (const buffer of collectDehydratedTraceChunkTransferables(chunk)) {
      transferables.add(buffer);
    }
  }
  if ('crossProcessDependencyTable' in result) {
    for (const buffer of collectDehydratedArrowTableTransferables(
      result.crossProcessDependencyTable,
    )) {
      transferables.add(buffer);
    }
  }
  return [...transferables];
}

/** Caps worker-boundary errors and removes stacks or nested causes. */
function toSafeWorkerError(error: unknown): Error {
  return new Error(limitErrorMessage(error instanceof Error ? error.message : String(error)));
}

/** Caps one public worker error message. */
function limitErrorMessage(message: string): string {
  return message.slice(0, 512);
}

/** Validates the strict single-request worker protocol. */
function isChromeTraceWorkerRequest(value: unknown): value is ChromeTraceWorkerRequest {
  if (!isRecord(value)) {
    return false;
  }
  const hasDeclaredSpanAttributePaths = Object.prototype.hasOwnProperty.call(
    value,
    'declaredSpanAttributePaths',
  );
  const hasRetainSpanUserDataJson = Object.prototype.hasOwnProperty.call(
    value,
    'retainSpanUserDataJson',
  );
  if (
    Object.keys(value).length !==
    3 + Number(hasDeclaredSpanAttributePaths) + Number(hasRetainSpanUserDataJson)
  ) {
    return false;
  }
  return (
    value.type === 'tracevis.chrome-trace.load' &&
    value.source instanceof ArrayBuffer &&
    typeof value.maxInputBytes === 'number' &&
    (!hasDeclaredSpanAttributePaths ||
      isChromeTraceWorkerDeclaredSpanAttributePaths(value.declaredSpanAttributePaths)) &&
    (!hasRetainSpanUserDataJson || typeof value.retainSpanUserDataJson === 'boolean')
  );
}

/** Bounds declared primitive attribute paths before they cross the strict worker boundary. */
function isChromeTraceWorkerDeclaredSpanAttributePaths(
  value: unknown,
): value is readonly TraceSpanAttributePath[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_CHROME_TRACE_WORKER_DECLARED_ATTRIBUTE_PATHS &&
    value.every(
      (path) =>
        Array.isArray(path) &&
        path.length > 0 &&
        path.length <= MAX_CHROME_TRACE_WORKER_DECLARED_ATTRIBUTE_DEPTH &&
        path.every(
          (segment) =>
            typeof segment === 'string' &&
            segment.length > 0 &&
            segment.length <= MAX_CHROME_TRACE_WORKER_DECLARED_ATTRIBUTE_SEGMENT_LENGTH &&
            segment !== '__proto__' &&
            segment !== 'prototype' &&
            segment !== 'constructor',
        ),
    )
  );
}

/** Validates progress, result, and error responses before exposing them to the page. */
function isChromeTraceWorkerResponse(value: unknown): value is ChromeTraceWorkerResponse {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false;
  }
  if (value.type === 'tracevis.chrome-trace.progress') {
    return Object.keys(value).length === 2 && isChromeTraceWorkerProgress(value.progress);
  }
  if (value.type === 'tracevis.chrome-trace.result') {
    return Object.keys(value).length === 2 && isChromeTraceWorkerResult(value.result);
  }
  return (
    value.type === 'tracevis.chrome-trace.error' &&
    Object.keys(value).length === 2 &&
    isRecord(value.error) &&
    Object.keys(value.error).length === 1 &&
    typeof value.error.message === 'string' &&
    value.error.message.length <= 512
  );
}

/** Validates one finite bounded progress response. */
function isChromeTraceWorkerProgress(value: unknown): value is ChromeTraceWorkerProgress {
  return (
    isRecord(value) &&
    Object.keys(value).length === 7 &&
    (value.phase === 'parsing' || value.phase === 'normalizing' || value.phase === 'building') &&
    typeof value.message === 'string' &&
    value.message.length <= 512 &&
    Number.isInteger(value.completedSteps) &&
    typeof value.completedSteps === 'number' &&
    value.completedSteps >= 0 &&
    value.completedSteps <= 3 &&
    value.totalSteps === 3 &&
    isBoundedProgressInteger(value.processedBytes) &&
    isBoundedProgressInteger(value.totalBytes) &&
    value.processedBytes <= value.totalBytes &&
    isBoundedProgressInteger(value.parsedEvents)
  );
}

/** Returns whether a protocol progress number is a finite non-negative safe integer. */
function isBoundedProgressInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Validates the worker result envelope received from the trusted worker module. */
function isChromeTraceWorkerResult(
  value: unknown,
): value is ChromeTraceWorkerTransportResult | ChromeTraceWorkerResult {
  return (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    (isChromeTraceWorkerTransportResult(value) ||
      (Array.isArray(value.ranks) && Array.isArray(value.crossProcessDependencies)))
  );
}

/** Validates the shallow transferable-chunk envelope before Arrow hydration. */
function isChromeTraceWorkerTransportResult(
  value: unknown,
): value is ChromeTraceWorkerTransportResult {
  return (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    Array.isArray(value.chunks) &&
    (Array.isArray(value.crossProcessDependencies) ||
      isChromeTraceWorkerArrowTableTransport(value.crossProcessDependencyTable)) &&
    value.chunks.every(isChromeTraceWorkerChunkTransport)
  );
}

/** Validates the shallow graph-global Arrow transport envelope before table hydration. */
function isChromeTraceWorkerArrowTableTransport(value: unknown): value is DehydratedArrowTable {
  return (
    isRecord(value) &&
    value.shape === 'arrow-table' &&
    value.transport === 'arrow-js' &&
    isRecord(value.schema) &&
    Array.isArray(value.batches)
  );
}

/** Validates one trusted-worker chunk transport envelope before Arrow hydration. */
function isChromeTraceWorkerChunkTransport(value: unknown): value is DehydratedTraceChunkData {
  return (
    isRecord(value) &&
    value.type === 'dehydrated-trace-chunk-data' &&
    typeof value.chunkKey === 'string' &&
    Array.isArray(value.processes) &&
    isRecord(value.spanTable) &&
    isRecord(value.resolvedSameProcessDependencyTable) &&
    isRecord(value.diagnostics)
  );
}

/** Narrows unknown protocol values to plain non-null objects. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

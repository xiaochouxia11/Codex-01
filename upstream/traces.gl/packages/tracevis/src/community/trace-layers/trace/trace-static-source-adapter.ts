import {
  createStaticTraceGraphRuntimeSource,
  TraceChunkStoreLoadCancelledError,
} from './trace-chunk-store';

import type {
  StaticTraceGraphRuntimeSource,
  StaticTraceGraphRuntimeSourceOptions,
} from './trace-chunk-store';

/** Context supplied while one application-owned static source is parsed and normalized. */
export type TraceStaticSourceLoadContext<TProgress> = {
  /** Signal that cancels source acquisition, parsing, and normalization. */
  readonly signal: AbortSignal;
  /** Publish one source-defined progress value while this load remains active. */
  readonly reportProgress: (progress: TProgress) => void;
};

/** Source-specific parser that produces neutral static traces.gl runtime inputs. */
export type TraceStaticSourceAdapter<TSource, TProgress = never> = {
  /**
   * Acquire and normalize one app-owned source without retaining it in the returned options.
   *
   * Credentials, signed URLs, file handles, and other sensitive source values must remain inside
   * the application adapter and must not be copied into chunks or graph metadata.
   */
  readonly load: (
    source: TSource,
    context: TraceStaticSourceLoadContext<TProgress>,
  ) => Promise<StaticTraceGraphRuntimeSourceOptions>;
};

/** Inputs for loading one static source into an eager store-backed runtime source. */
export type LoadStaticTraceGraphRuntimeSourceParams<TSource, TProgress = never> = {
  /** Application-owned source descriptor passed only to the adapter. */
  readonly source: TSource;
  /** Source-specific acquisition and normalization adapter. */
  readonly adapter: TraceStaticSourceAdapter<TSource, TProgress>;
  /** Signal that cancels this load without creating a TraceChunkStore. */
  readonly signal: AbortSignal;
  /** Optional application-owned progress observer. */
  readonly onProgress?: (progress: TProgress) => void;
};

/**
 * Load one static source and create its eager store-backed runtime after accepted normalization.
 *
 * This function is deliberately stateless: application state owns request identity, selected
 * source roles, failures, and immutable publication. The adapter owns source acquisition and
 * parsing, while the returned TraceChunkStore owns finalized chunks. Cancellation rejects promptly
 * even when an adapter has not yet observed its signal, and late adapter completion cannot create a
 * store.
 */
export async function loadStaticTraceGraphRuntimeSource<TSource, TProgress = never>(
  params: LoadStaticTraceGraphRuntimeSourceParams<TSource, TProgress>,
): Promise<StaticTraceGraphRuntimeSource> {
  throwIfStaticTraceSourceLoadCancelled(params.signal);

  let rejectCancellation: (error: TraceChunkStoreLoadCancelledError) => void = () => undefined;
  const cancellation = new Promise<never>((_resolve, reject) => {
    rejectCancellation = reject;
  });
  const handleAbort = () => {
    rejectCancellation(
      new TraceChunkStoreLoadCancelledError('Static trace source load cancelled.'),
    );
  };
  params.signal.addEventListener('abort', handleAbort, { once: true });
  if (params.signal.aborted) {
    handleAbort();
  }

  let isActive = true;
  const loadOptions = Promise.resolve().then(() => {
    throwIfStaticTraceSourceLoadCancelled(params.signal);
    return params.adapter.load(params.source, {
      signal: params.signal,
      reportProgress: (progress) => {
        if (isActive && !params.signal.aborted) {
          params.onProgress?.(progress);
        }
      },
    });
  });

  try {
    const options = await Promise.race([loadOptions, cancellation]);
    throwIfStaticTraceSourceLoadCancelled(params.signal);
    return createStaticTraceGraphRuntimeSource(options);
  } finally {
    isActive = false;
    params.signal.removeEventListener('abort', handleAbort);
  }
}

/** Reject one cancelled static source load without exposing the signal's potentially unsafe reason. */
function throwIfStaticTraceSourceLoadCancelled(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new TraceChunkStoreLoadCancelledError('Static trace source load cancelled.');
  }
}

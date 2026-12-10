import { Float64, Uint8, Vector } from 'apache-arrow';

import { arrowFindUtf8, makeUtf8StringView } from '../../infovis-layers/utils/utf8-string-view';
import {
  findArrowTraceChunkByIndex,
  getArrowTraceChunkSpanTableRowIndex,
  replaceArrowTraceSameProcessDependencyEndpointRefColumns,
  replaceArrowTraceSpanRefColumns,
} from './ingestion/arrow-trace';
import { decodeTraceDependencyWaitModeCode } from './ingestion/trace-dependency-arrow-fields';
import { decodeTraceSpanTimingStatusCode } from './ingestion/trace-span-timing-status-code';
import { getHeapUsageProbeFields, log } from './log';
import { finalizeTraceChunkData, isTraceChunk, traceChunkHasSpanRefRow } from './trace-chunk';
import { isTraceChunkData } from './trace-chunk-data';
import { buildTraceDatasetFromReadyTraceChunks } from './trace-chunk-graph-assembler';
import { TraceChunkLoadingManager } from './trace-chunk-loading-manager';
import {
  getTraceChunkStoreSpanDetailSource,
  getTraceChunkStoreSpanFilterNavigation,
  searchTraceChunkStoreSpans,
} from './trace-chunk-window';
import {
  encodeChunkRef,
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
  getProcessRefIndex,
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
  getThreadRefProcessIndex,
  getThreadRefThreadIndex,
  isProcessRef,
  isSpanRef,
  isThreadRef,
  MAX_SPAN_REF_ROW_INDEX,
} from './trace-graph/trace-id-encoder';
import { TraceOwnerRefRegistry } from './trace-graph/trace-owner-ref-registry';

import type {
  ArrowTraceChunk,
  ArrowTraceCrossProcessDependencyTable,
  ArrowTraceEventTable,
  ArrowTraceSameProcessDependencyTable,
  ArrowTraceSpanTable,
} from './ingestion/arrow-trace';
import type { TraceChunk } from './trace-chunk';
import type { TraceChunkData } from './trace-chunk-data';
import type {
  TraceChunkLoadingReadyPayload,
  TraceChunkLoadingStorage,
} from './trace-chunk-loading-manager';
import type {
  TraceChunkDescriptor,
  TraceChunkDescriptorCatalog,
  TraceChunkLoadState,
  TraceChunkSelection,
  TraceChunkSelectionPolicy,
  TraceChunkSelectionPolicyParams,
  TraceChunkSelectionWindow,
  TraceChunkStoreActiveDescriptorLoadHandle,
  TraceChunkStoreActiveDescriptorLoadListener,
  TraceChunkStoreActiveDescriptorLoadParams,
  TraceChunkStoreActiveDescriptorLoadRestartParams,
  TraceChunkStoreActiveDescriptorLoadSnapshot,
  TraceChunkStoreDiagnostics,
  TraceChunkStoreLoadResult,
  TraceChunkStorePrefetchParams,
  TraceChunkStorePrefetchResult,
  TraceChunkStoreReadyChunk,
  TraceChunkStoreUnloadSummary,
} from './trace-chunk-loading-types';
import type { TraceDataset } from './trace-dataset';
import type { TraceSpanDetailSource } from './trace-graph-accessors';
import type { TraceDatasetRuntimeSource } from './trace-graph/trace-graph-runtime-source';
import type { TraceGraphStats } from './trace-graph/trace-graph-stats';
import type {
  TraceGraphSpanFilterNavigation,
  TraceGraphSpanSearchRecord,
  TraceGraphSpanStoreAvailability,
  TraceGraphSpanStoreNavigationParams,
  TraceGraphSpanStoreSearchParams,
} from './trace-graph/trace-graph-types';
import type { ProcessRef, ThreadRef } from './trace-graph/trace-id-encoder';
import type {
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpoint,
  TraceCrossProcessEndpointId,
  TraceProcessId,
  TraceSpanLayoutMode,
  TraceThreadId,
} from './trace-graph/trace-types';

export {
  TraceChunkStoreLoadCancelledError,
  TraceChunkStoreLoadSkippedError,
} from './trace-chunk-loading-types';
export type {
  TraceChunkDescriptor,
  TraceChunkDescriptorCatalog,
  TraceChunkLoadContext,
  TraceChunkLoadState,
  TraceChunkSelection,
  TraceChunkSelectionPolicy,
  TraceChunkSelectionPolicyParams,
  TraceChunkSelectionSummary,
  TraceChunkSelectionWindow,
  TraceChunkStoreActiveDescriptorLoadEvent,
  TraceChunkStoreActiveDescriptorLoadFailure,
  TraceChunkStoreActiveDescriptorLoadHandle,
  TraceChunkStoreActiveDescriptorLoadListener,
  TraceChunkStoreActiveDescriptorLoadOutcome,
  TraceChunkStoreActiveDescriptorLoadParams,
  TraceChunkStoreActiveDescriptorLoadRequestRef,
  TraceChunkStoreActiveDescriptorLoadRestartMode,
  TraceChunkStoreActiveDescriptorLoadRestartParams,
  TraceChunkStoreActiveDescriptorLoadSnapshot,
  TraceChunkStoreActiveDescriptorLoadSnapshotBase,
  TraceChunkStoreActiveDescriptorLoadStatus,
  TraceChunkStoreActiveDescriptorLoadSummary,
  TraceChunkStoreDiagnostics,
  TraceChunkStoreLoadResult,
  TraceChunkStorePrefetchParams,
  TraceChunkStorePrefetchResult,
  TraceChunkStoreProgress,
  TraceChunkStoreReadyChunk,
  TraceChunkStoreUnloadSummary,
  TraceChunkStoreWindow,
} from './trace-chunk-loading-types';

/**
 * Source-owned URL codec for converting between stable external span ids and runtime refs.
 */
export type TraceSpanUrlCodec = {
  /** Serialize one runtime span ref into a stable URL span id. */
  serializeSpanRef: (params: TraceSpanUrlSerializeParams) => string | undefined;
  /** Resolve stable URL span ids into runtime span refs for the active graph. */
  deserializeSpanRefs: (params: TraceSpanUrlDeserializeParams) => readonly SpanRef[];
};

/**
 * Narrow Arrow-backed source needed to resolve stable URL span ids.
 *
 * URL codecs only inspect canonical retained chunks; they do not need a runtime graph,
 * compatibility projection, or full dataset snapshot.
 */
export type TraceSpanUrlSource = {
  /** Canonical row-backed chunks containing optional external span-id columns. */
  readonly chunks: readonly ArrowTraceChunk[];
};

/**
 * Inputs for serializing one runtime span ref into a stable URL id.
 */
export type TraceSpanUrlSerializeParams = {
  /** Narrow Arrow-backed source containing the span ref. */
  traceSource: Readonly<TraceSpanUrlSource>;
  /** Runtime span ref to serialize. */
  spanRef: SpanRef;
};

/**
 * Inputs for resolving stable URL ids into runtime span refs.
 */
export type TraceSpanUrlDeserializeParams = {
  /** Narrow Arrow-backed source used to resolve span refs. */
  traceSource: Readonly<TraceSpanUrlSource>;
  /** Stable URL span ids to resolve. */
  spanIds: readonly string[];
};

/**
 * Default URL codec that maps span refs to the optional Arrow `external_span_id` column.
 */
export const TRACE_EXTERNAL_SPAN_ID_URL_CODEC: TraceSpanUrlCodec = {
  serializeSpanRef: ({ traceSource, spanRef }) =>
    serializeExternalSpanIdUrlSpanRef(traceSource, spanRef),
  deserializeSpanRefs: ({ traceSource, spanIds }) =>
    deserializeExternalSpanIdUrlSpanRefs(traceSource, spanIds),
};

/**
 * Shared inputs used while materializing one result from ready selected chunks.
 */
export type TraceChunkReadyMaterializerParams<
  TPayload,
  TDescriptor extends TraceChunkDescriptor,
> = {
  /** Trace-global append-only process/thread owner-ref allocator for this chunk store identity. */
  ownerRefRegistry: TraceOwnerRefRegistry;
  /** Policy selection used to pick descriptors for the caller-owned result subset. */
  selection: TraceChunkSelection<TDescriptor>;
  /** Ready stored payloads currently available inside the selected descriptor subset. */
  readyChunks: readonly TraceChunkStoreReadyChunk<TPayload, TDescriptor>[];
};

/**
 * Constructor inputs for one active-run trace chunk store.
 */
export type TraceChunkStoreOptions<TDescriptor extends TraceChunkDescriptor> = {
  /** Stable active-run identity used for diagnostics and caller-side reset checks. */
  identityKey: string;
  /** Active catalog of fetchable retrieval chunk descriptors. */
  descriptors: TraceChunkDescriptorCatalog<TDescriptor>;
  /** Policy used to select a visible subset from the active descriptor catalog. */
  selectionPolicy: TraceChunkSelectionPolicy<TDescriptor>;
  /** Source-owned codec for URL span-id serialization, defaulting to `external_span_id` scans. */
  spanUrlCodec?: TraceSpanUrlCodec;
};

/** Inputs for creating an eager store over one immutable static trace snapshot. */
export type StaticTraceChunkStoreOptions = {
  /** Stable identity used to scope the static store instance in diagnostics. */
  readonly identityKey: string;
  /** Parser-local chunks to eagerly finalize into the static store. */
  readonly chunks: readonly TraceChunkData[];
};

/** Inputs for creating a dataset-backed runtime source from parser-local static chunks. */
export type StaticTraceGraphRuntimeSourceOptions = {
  /** Stable identity used to scope the static store instance in diagnostics. */
  readonly identityKey: string;
  /** Parser-local chunks to eagerly finalize into the static store. */
  readonly chunks: readonly TraceChunkData[];
  /** Human-friendly trace name used when materializing the runtime graph snapshot. */
  readonly name?: string;
  /** Whether spans use generated lanes or authored thread-relative vertical geometry. */
  readonly spanLayout?: TraceSpanLayoutMode;
  /** Cross-process dependencies shared across the static graph. */
  readonly crossProcessDependencies?: readonly TraceCrossProcessDependency[];
  /** Optional worker-built graph-global Arrow dependencies retained without row materialization. */
  readonly crossProcessDependencyTable?: Readonly<ArrowTraceCrossProcessDependencyTable>;
  /** Canonical graph-global event table. */
  readonly events?: Readonly<ArrowTraceEventTable>;
  /** Optional canonical graph-wide time bounds to preserve from ingestion. */
  readonly timeExtents?: {
    /** Earliest canonical timestamp in the graph. */
    readonly minTimeMs: number;
    /** Latest canonical timestamp in the graph. */
    readonly maxTimeMs: number;
  };
  /** Optional stat overrides preserved from upstream loaders or active span selections. */
  readonly stats?: Partial<TraceGraphStats>;
};

/** Store-backed runtime source materialized from one immutable static trace snapshot. */
export type StaticTraceGraphRuntimeSource = TraceDatasetRuntimeSource<
  TraceChunkStore<TraceChunk, TraceChunkDescriptor>
> & {
  /** Eager store that owns the finalized chunks borrowed by the static dataset. */
  readonly traceStore: TraceChunkStore<TraceChunk, TraceChunkDescriptor>;
};

/** Canonical ready payload and its bounded source-owned publication handoff. */
type ReadyTraceChunkPayload<TPayload> = {
  /** Finalized payload exposed to chunk readers and graph materializers. */
  readonly payload: TPayload;
  /** Optional source data released after its owner successfully publishes application state. */
  sourceData: unknown;
};

/** Authoritative immutable descriptor catalog and its one-time window-selection preparation. */
type PreparedTraceChunkDescriptorCatalog<TDescriptor extends TraceChunkDescriptor> = {
  /** Frozen descriptors retained in their original source registration order. */
  readonly descriptors: TraceChunkDescriptorCatalog<TDescriptor>;
  /** Exact registered descriptors resolved by their stable store-local chunk keys. */
  readonly descriptorsByChunkKey: ReadonlyMap<string, TDescriptor>;
  /** Inclusive interval index prepared once for this exact accepted catalog. */
  readonly windowIndex: TraceChunkDescriptorWindowIndex<TDescriptor> | null;
  /** Complete advertised-span total computed once while accepting the catalog. */
  readonly advertisedSpanCount: number;
};

/** Immutable centered interval node that owns each indexed descriptor exactly once. */
type TraceChunkDescriptorWindowIndex<TDescriptor extends TraceChunkDescriptor> = {
  /** Median source-time coordinate crossed by every descriptor stored on this node. */
  readonly centerTimeMs: number;
  /** Center-crossing descriptors ordered by ascending inclusive start time. */
  readonly descriptorsByStart: readonly TDescriptor[];
  /** The same center-crossing descriptors ordered by descending inclusive end time. */
  readonly descriptorsByEnd: readonly TDescriptor[];
  /** Intervals ending before the current center, when present. */
  readonly left: TraceChunkDescriptorWindowIndex<TDescriptor> | null;
  /** Intervals starting after the current center, when present. */
  readonly right: TraceChunkDescriptorWindowIndex<TDescriptor> | null;
};

/**
 * Generic descriptor-backed chunk store that owns chunk readiness, deduplication, and selection.
 */
export class TraceChunkStore<
  TPayload,
  TDescriptor extends TraceChunkDescriptor = TraceChunkDescriptor,
> {
  /** Stable active-run identity string supplied by the caller. */
  readonly identityKey: string;
  /** Source-owned codec for URL span-id serialization in materialized snapshots. */
  readonly spanUrlCodec: TraceSpanUrlCodec;

  /** Sole authoritative descriptor catalog, direct lookup, and immutable overlap index. */
  private descriptorCatalog: PreparedTraceChunkDescriptorCatalog<TDescriptor>;
  private readonly readyPayloads = new Map<string, ReadyTraceChunkPayload<TPayload>>();
  private readonly ownerRefRegistry = new TraceOwnerRefRegistry();
  private readonly chunkIndexByKey = new Map<string, number>();
  private readonly chunkKeyByIndex = new Map<number, string>();
  /** Single private owner of loading requests, cancellation, and asynchronous publication. */
  private readonly loadingManager: TraceChunkLoadingManager<TPayload, TDescriptor>;

  /**
   * Create one stored chunk store scoped to a caller-owned active-run identity.
   */
  constructor(options: TraceChunkStoreOptions<TDescriptor>) {
    this.identityKey = options.identityKey;
    this.spanUrlCodec = options.spanUrlCodec ?? TRACE_EXTERNAL_SPAN_ID_URL_CODEC;
    this.descriptorCatalog = prepareTraceChunkDescriptorCatalog(options.descriptors);
    this.assignChunkIndexes(this.descriptorCatalog.descriptors);
    this.loadingManager = new TraceChunkLoadingManager({
      identityKey: options.identityKey,
      storage: this.createLoadingStorage(),
      selectionPolicy: options.selectionPolicy,
    });
  }

  /** Store parser-local trace chunk data and return its finalized store-owned chunk. */
  add(traceChunkData: TraceChunkData): TraceChunk {
    if (this.loadingManager.isDisposed) {
      throw new Error('TraceChunkStore has been disposed.');
    }
    const chunk = this.buildStoreTraceChunk(traceChunkData);
    this.loadingManager.storeReadyPayloadFromDirectMutation({
      chunkKey: traceChunkData.chunkKey,
      readyPayload: {
        payload: chunk as TPayload,
        sourceData: traceChunkData.sourceData,
      },
      advertisedSpanCount:
        this.descriptorCatalog.descriptorsByChunkKey.get(traceChunkData.chunkKey)
          ?.advertisedSpanCount ?? traceChunkData.diagnostics.rowCount,
    });
    return chunk;
  }

  /** Whether this store has permanently stopped loading while preserving ready graph data. */
  get isDisposed(): boolean {
    return this.loadingManager.isDisposed;
  }

  /** Replace the active descriptor catalog without evicting stored payloads. */
  replaceDescriptors(descriptors: TraceChunkDescriptorCatalog<TDescriptor>): void {
    this.loadingManager.replaceDescriptors(descriptors);
  }

  /** Return the exact immutable active descriptor catalog in source registration order. */
  getDescriptors(): TraceChunkDescriptorCatalog<TDescriptor> {
    return this.descriptorCatalog.descriptors;
  }

  /** Resolve one current canonical descriptor without scanning its complete source catalog. */
  getDescriptor(chunkKey: string): TDescriptor | undefined {
    return this.descriptorCatalog.descriptorsByChunkKey.get(chunkKey);
  }

  /** Select exact inclusive window overlaps from the immutable source-owned interval index. */
  getDescriptorsOverlappingWindow(window: TraceChunkSelectionWindow): readonly TDescriptor[] {
    const matchingDescriptors: TDescriptor[] = [];
    collectWindowOverlappingTraceChunkDescriptors(
      this.descriptorCatalog.windowIndex,
      window,
      matchingDescriptors,
    );
    return matchingDescriptors.sort(compareTraceChunkDescriptors);
  }

  /** Return registered descriptors with ready payloads in ready-payload insertion order. */
  getReadyDescriptors(): readonly TDescriptor[] {
    const descriptors: TDescriptor[] = [];
    for (const chunkKey of this.readyPayloads.keys()) {
      const descriptor = this.descriptorCatalog.descriptorsByChunkKey.get(chunkKey);
      if (descriptor) {
        descriptors.push(descriptor);
      }
    }
    return descriptors;
  }

  /** Return the complete advertised-span total prepared for the current source catalog. */
  getAdvertisedSpanCount(): number {
    return this.descriptorCatalog.advertisedSpanCount;
  }

  /** Return advertised spans retained by ready or pending chunks, including retired descriptors. */
  getRetainedAdvertisedSpanCount(): number {
    return this.loadingManager.getRetainedAdvertisedSpanCount();
  }

  /** Return the stable append-only store slot already assigned to one chunk key. */
  getChunkIndex(chunkKey: string): number | null {
    return this.chunkIndexByKey.get(chunkKey) ?? null;
  }

  /** Returns cheap retained-state counters without walking stored payloads. */
  getDiagnostics(): TraceChunkStoreDiagnostics {
    return this.loadingManager.getDiagnostics();
  }

  /**
   * Explicitly unload retained ready chunks and cancel matching pending loads.
   */
  unloadChunks(chunkKeys: readonly string[]): TraceChunkStoreUnloadSummary {
    return this.loadingManager.unloadChunks(chunkKeys);
  }

  /** Unload only chunks held by neither the active foreground selection nor a background lease. */
  unloadUnownedChunks(chunkKeys: readonly string[]): TraceChunkStoreUnloadSummary {
    return this.loadingManager.unloadUnownedChunks(chunkKeys);
  }

  /**
   * Accept one canonical foreground descriptor selection or reuse its current generation.
   *
   * Equality is defined only by the ordered registered chunk keys. Recreated arrays,
   * descriptors, loaders, renders, and subscribers therefore cannot restart active work.
   */
  setActiveChunkDescriptorSelectionAndLoad(
    params: TraceChunkStoreActiveDescriptorLoadParams<TPayload, TDescriptor>,
  ): TraceChunkStoreActiveDescriptorLoadHandle {
    return this.loadingManager.setActiveChunkDescriptorSelectionAndLoad(params);
  }

  /** Explicitly retry missing payloads or reload every payload in the active selection. */
  restartActiveDescriptorLoad(
    params: TraceChunkStoreActiveDescriptorLoadRestartParams<TPayload, TDescriptor>,
  ): TraceChunkStoreActiveDescriptorLoadHandle | null {
    return this.loadingManager.restartActiveDescriptorLoad(params);
  }

  /** Return the current immutable foreground descriptor-load snapshot, when one exists. */
  getActiveDescriptorLoadSnapshot(): TraceChunkStoreActiveDescriptorLoadSnapshot | null {
    return this.loadingManager.getActiveDescriptorLoadSnapshot();
  }

  /** Subscribe to foreground descriptor-load transitions without acquiring work ownership. */
  subscribeActiveDescriptorLoad(listener: TraceChunkStoreActiveDescriptorLoadListener): () => void {
    return this.loadingManager.subscribeActiveDescriptorLoad(listener);
  }

  /**
   * Fetch registered descriptors without changing the active foreground selection.
   *
   * Concurrent foreground loads and background requests share pending payloads. Cancelling this
   * request releases only its own chunk ownership, preserving work required by the active
   * selection or another background request.
   */
  async prefetchChunks(
    params: TraceChunkStorePrefetchParams<TPayload, TDescriptor>,
  ): Promise<TraceChunkStorePrefetchResult> {
    return await this.loadingManager.prefetchChunks(params);
  }

  /**
   * Permanently cancel loading and release source handoffs while retaining finalized graph data.
   */
  dispose(): void {
    this.loadingManager.dispose();
  }

  /**
   * Select the catalog chunks that match one window and visible span-budget policy.
   */
  select(params: {
    /** Inclusive UTC millisecond window requested by the caller. */
    window: TraceChunkSelectionWindow;
    /** Maximum advertised spans to materialize into the visible subset; null means unlimited. */
    spanBudget: number | null;
  }): TraceChunkSelection<TDescriptor> {
    return this.loadingManager.select(params);
  }

  /**
   * Return one loaded stored chunk payload when available.
   */
  getLoadedChunk(chunkKey: string): TPayload | undefined {
    return this.readyPayloads.get(chunkKey)?.payload;
  }

  /**
   * Return unpublished source-owned data for one canonically ready chunk, when available.
   *
   * The handoff is omitted from finalized chunks and graph snapshots. Its owner must release it
   * immediately after successfully publishing the corresponding application state. A missing or
   * already-released handoff returns `undefined`.
   */
  getLoadedChunkSourceData(chunkKey: string): unknown {
    return this.readyPayloads.get(chunkKey)?.sourceData;
  }

  /**
   * Release a source-data handoff only when both expected ready-record identities still match.
   *
   * Missing, already-released, or replaced handoffs return `false`. Releasing source data never
   * changes chunk readiness or emits another lifecycle event.
   */
  releaseLoadedChunkSourceData(
    chunkKey: string,
    expectedPayload: TPayload,
    expectedSourceData: unknown,
  ): boolean {
    if (this.loadingManager.isDisposed) {
      return false;
    }
    const readyPayload = this.readyPayloads.get(chunkKey);
    if (
      !readyPayload ||
      readyPayload.payload !== expectedPayload ||
      readyPayload.sourceData === undefined ||
      readyPayload.sourceData !== expectedSourceData
    ) {
      return false;
    }
    readyPayload.sourceData = undefined;
    return true;
  }

  /** Return the current retained or in-flight state for one chunk key. */
  getChunkLoadState(chunkKey: string): TraceChunkLoadState {
    return this.loadingManager.getChunkLoadState(chunkKey);
  }

  /** Return the retained error from the latest failed load attempt, when available. */
  getChunkLoadError(chunkKey: string): unknown | null {
    return this.loadingManager.getChunkLoadError(chunkKey);
  }

  /**
   * Resolve store availability for a span ref missing from a current window graph.
   */
  getSpanRefAvailability(spanRef: SpanRef): TraceGraphSpanStoreAvailability {
    const chunkKey = this.chunkKeyByIndex.get(getSpanRefChunkIndex(spanRef));
    if (chunkKey == null) {
      return 'unknown';
    }

    const loadedPayload = this.getLoadedChunk(chunkKey);
    if (loadedPayload !== undefined) {
      return isTraceChunk(loadedPayload) &&
        !traceChunkHasSpanRefRow(loadedPayload, getSpanRefRowIndex(spanRef))
        ? 'unknown'
        : 'outside-window';
    }

    if (
      this.getChunkLoadState(chunkKey) !== 'not-loaded' ||
      this.descriptorCatalog.descriptorsByChunkKey.has(chunkKey)
    ) {
      return 'not-loaded';
    }

    return 'unknown';
  }

  /**
   * Search all ready stored chunk rows without loading additional descriptors.
   */
  searchSpans(params: TraceGraphSpanStoreSearchParams): readonly TraceGraphSpanSearchRecord[] {
    return searchTraceChunkStoreSpans({
      traceChunkStore: this,
      traceGraph: params.traceGraph,
      matchesSearchText: params.matchesSearchText,
      limit: params.limit,
      matchingSpanRefs: params.matchingSpanRefs,
      searchScope: params.searchScope,
    });
  }

  /**
   * Resolve render data for a ready stored chunk row without expanding same-process dependency ids.
   */
  getSpanDetailSource(spanRef: SpanRef): TraceSpanDetailSource | null {
    return getTraceChunkStoreSpanDetailSource(this, spanRef);
  }

  /**
   * Resolve visible navigation targets for a ready stored chunk row by exact store-backed span ref.
   */
  getSpanFilterNavigation(
    params: TraceGraphSpanStoreNavigationParams,
  ): TraceGraphSpanFilterNavigation | null {
    return getTraceChunkStoreSpanFilterNavigation({
      traceChunkStore: this,
      traceGraph: params.traceGraph,
      spanRef: params.spanRef,
    });
  }

  /**
   * Return ready stored payloads for descriptors that have already completed loading.
   */
  getReadyChunks(
    descriptors: readonly TDescriptor[],
  ): readonly TraceChunkStoreReadyChunk<TPayload, TDescriptor>[] {
    return descriptors.flatMap((descriptor) => {
      if (!this.readyPayloads.has(descriptor.chunkKey)) {
        return [];
      }
      const payload = (
        this.readyPayloads.get(descriptor.chunkKey) as ReadyTraceChunkPayload<TPayload>
      ).payload;
      return [this.buildReadyChunk(descriptor, payload)];
    });
  }

  /**
   * Return one ready stored chunk by its stable store-local chunk index.
   *
   * Exact span-ref lookups use this path to avoid rebuilding every ready chunk record while
   * resolving one row.
   */
  getReadyChunkByIndex(
    chunkIndex: number,
  ): TraceChunkStoreReadyChunk<TPayload, TDescriptor> | null {
    const chunkKey = this.chunkKeyByIndex.get(chunkIndex);
    if (chunkKey == null) {
      return null;
    }
    const descriptor = this.descriptorCatalog.descriptorsByChunkKey.get(chunkKey);
    const readyPayload = this.readyPayloads.get(chunkKey);
    if (!descriptor || !readyPayload || readyPayload.payload === undefined) {
      return null;
    }
    return this.buildReadyChunk(descriptor, readyPayload.payload);
  }

  /**
   * Invoke one caller-owned builder with a selected ready-chunk subset.
   *
   * The store keeps readiness semantics result-agnostic: a non-empty selection with no ready
   * chunks returns `null` before invoking the caller-owned builder, while an empty selection
   * is passed through so callers can intentionally build an empty result.
   */
  withReadyChunks<TResult>(
    selection: TraceChunkSelection<TDescriptor>,
    buildResult: (
      params: TraceChunkReadyMaterializerParams<TPayload, TDescriptor>,
    ) => TResult | null,
  ): TResult | null {
    const readyChunks = this.getReadyChunks(selection.selectedDescriptors);
    if (readyChunks.length === 0 && selection.selectedDescriptors.length > 0) {
      return null;
    }

    return buildResult({
      ownerRefRegistry: this.ownerRefRegistry,
      selection,
      readyChunks,
    });
  }

  /** Create the synchronous keeper capability consumed by this store's private loading manager. */
  private createLoadingStorage(): TraceChunkLoadingStorage<TPayload, TDescriptor> {
    return {
      getDescriptorCatalog: () => this.getDescriptors(),
      getDescriptorCount: () => this.descriptorCatalog.descriptorsByChunkKey.size,
      getDescriptor: (chunkKey) => this.getDescriptor(chunkKey),
      getDescriptorsOverlappingWindow: (window) => this.getDescriptorsOverlappingWindow(window),
      installDescriptorCatalog: (catalog) => {
        if (catalog === this.descriptorCatalog.descriptors) {
          return;
        }
        this.descriptorCatalog = prepareTraceChunkDescriptorCatalog(catalog);
        this.assignChunkIndexes(this.descriptorCatalog.descriptors);
      },
      getReadyPayload: (chunkKey) => this.readyPayloads.get(chunkKey),
      getReadyPayloadCount: () => this.readyPayloads.size,
      setReadyPayload: (chunkKey, readyPayload) => {
        this.readyPayloads.set(chunkKey, {
          payload: readyPayload.payload,
          sourceData: readyPayload.sourceData,
        });
      },
      deleteReadyPayload: (chunkKey) => this.readyPayloads.delete(chunkKey),
      releaseAllReadyPayloadSourceData: () => {
        for (const readyPayload of this.readyPayloads.values()) {
          readyPayload.sourceData = undefined;
        }
      },
      prepareLoadedPayload: (
        _descriptor,
        loadedPayload,
      ): TraceChunkLoadingReadyPayload<TPayload> => ({
        payload: this.prepareLoadedPayload(loadedPayload),
        sourceData: isTraceChunkData(loadedPayload) ? loadedPayload.sourceData : undefined,
      }),
    };
  }

  /** Assign append-only chunk storage slots to descriptors in catalog registration order. */
  private assignChunkIndexes(descriptors: readonly TDescriptor[]): void {
    descriptors.forEach((descriptor) => {
      this.ensureChunkIndex(descriptor.chunkKey);
    });
  }

  /** Return the append-only store slot for a chunk key, assigning one when needed. */
  private ensureChunkIndex(chunkKey: string): number {
    const existingChunkIndex = this.chunkIndexByKey.get(chunkKey);
    if (existingChunkIndex != null) {
      return existingChunkIndex;
    }
    const chunkIndex = this.chunkIndexByKey.size;
    this.chunkIndexByKey.set(chunkKey, chunkIndex);
    this.chunkKeyByIndex.set(chunkIndex, chunkKey);
    return chunkIndex;
  }

  /**
   * Build one ready stored chunk record with its stable store-local storage slot.
   */
  private buildReadyChunk(
    descriptor: TDescriptor,
    payload: TPayload,
  ): TraceChunkStoreReadyChunk<TPayload, TDescriptor> {
    const chunkIndex = this.chunkIndexByKey.get(descriptor.chunkKey);
    if (chunkIndex == null) {
      throw new Error(`Missing trace chunk index for ${descriptor.chunkKey}`);
    }
    return {
      chunkIndex,
      chunkRef: encodeChunkRef(chunkIndex),
      descriptor,
      payload,
    };
  }

  /** Convert one loader result into the payload type stored by this store. */
  private prepareLoadedPayload(loadedPayload: TraceChunkStoreLoadResult<TPayload>): TPayload {
    return isTraceChunkData(loadedPayload)
      ? (this.buildStoreTraceChunk(loadedPayload) as TPayload)
      : (loadedPayload as TPayload);
  }

  /** Finalize parser-local trace chunk data using this store's stable chunk and owner refs. */
  private buildStoreTraceChunk(traceChunkData: TraceChunkData): TraceChunk {
    const chunkIndex = this.ensureChunkIndex(traceChunkData.chunkKey);
    const registeredProcessRefs = registerTraceChunkDataProcesses(
      traceChunkData,
      this.ownerRefRegistry,
    );
    const spanTable = finalizeTraceChunkSpanTableRefs(traceChunkData, this.ownerRefRegistry);
    const processRefs = resolveTraceChunkProcessRefs(
      traceChunkData,
      spanTable,
      registeredProcessRefs,
    );
    const processes = orderTraceChunkProcessesByProcessRefs(
      traceChunkData.processes,
      processRefs,
      this.ownerRefRegistry,
    );
    const sameProcessDependencyProcessIndex = resolveTraceChunkSameProcessDependencyProcessIndex(
      traceChunkData,
      this.ownerRefRegistry,
      processRefs,
    );
    const resolvedSameProcessDependencyTable = finalizeTraceChunkSameProcessDependencyTableRefs(
      traceChunkData.resolvedSameProcessDependencyTable,
      sameProcessDependencyProcessIndex,
      chunkIndex,
      spanTable,
    );
    const crossProcessEndpointsByEndpointId = finalizeTraceChunkCrossProcessEndpointsByEndpointId(
      traceChunkData.crossProcessEndpointsByEndpointId,
      chunkIndex,
    );
    const chunk = finalizeTraceChunkData({
      data: {
        ...traceChunkData,
        processes,
        spanTable,
        resolvedSameProcessDependencyTable,
        crossProcessEndpointsByEndpointId,
      },
      chunkIndex,
      chunkRef: encodeChunkRef(chunkIndex),
      processRefs,
    });
    log.probe(1, 'TraceChunkStore finalized TraceChunkData', {
      chunkKey: chunk.chunkKey,
      chunkIndex: chunk.chunkIndex,
      diagnosticRowCount: chunk.diagnostics.rowCount,
      invalidRecordCount: chunk.diagnostics.invalidRecordCount,
      rowCount: chunk.metadata.rowCount,
      processRefCount: chunk.processRefs.length,
      processCount: chunk.processes.length,
      sourceDependencyRowCount: chunk.sourceDependencyTable?.numRows ?? 0,
      windowRowCount: chunk.rowWindowTable?.overlapRangesByRow.length ?? 0,
      minTimeMs: chunk.diagnostics.minTimeMs,
      maxTimeMs: chunk.diagnostics.maxTimeMs,
      ...getHeapUsageProbeFields(),
    })();
    return chunk;
  }
}

/**
 * Create an eager chunk store for a static Arrow trace snapshot.
 *
 * Static stores assign deterministic dense chunk indexes from parser-local chunk order so the
 * finalized dataset owns one canonical SpanRef domain.
 */
export function createStaticTraceChunkStore(
  options: StaticTraceChunkStoreOptions,
): TraceChunkStore<TraceChunk, TraceChunkDescriptor> {
  const chunks = options.chunks;
  assertStaticTraceChunkDataKeys(chunks);
  const traceChunkStore = new TraceChunkStore<TraceChunk, TraceChunkDescriptor>({
    identityKey: options.identityKey,
    descriptors: chunks.map(buildStaticTraceChunkDescriptor),
    selectionPolicy: createChronologicalTraceChunkSpanBudgetPolicy(),
  });
  chunks.forEach((chunk) => traceChunkStore.add(chunk));
  return traceChunkStore;
}

/**
 * Create a store-backed runtime source for static parser-local chunks and graph metadata.
 */
export function createStaticTraceGraphRuntimeSource(
  options: StaticTraceGraphRuntimeSourceOptions,
): StaticTraceGraphRuntimeSource {
  const traceStore = createStaticTraceChunkStore(options);
  return {
    traceDataset: buildStaticTraceDatasetFromStore(options, traceStore),
    traceStore,
  };
}

/**
 * Create the default chronological advertised-span budget policy used by trace chunk stores.
 */
export function createChronologicalTraceChunkSpanBudgetPolicy<
  TDescriptor extends TraceChunkDescriptor,
>(): TraceChunkSelectionPolicy<TDescriptor> {
  return {
    select: (params) => selectTraceChunksByChronologicalSpanBudget(params),
  };
}

/**
 * Build one deterministic chronological span-budget descriptor selection.
 */
function selectTraceChunksByChronologicalSpanBudget<TDescriptor extends TraceChunkDescriptor>(
  params: TraceChunkSelectionPolicyParams<TDescriptor>,
): TraceChunkSelection<TDescriptor> {
  const matchingDescriptors =
    params.windowDescriptors ??
    params.descriptors
      .filter((descriptor) => doesTraceChunkDescriptorOverlapWindow(descriptor, params.window))
      .sort(compareTraceChunkDescriptors);
  const matchedSpanCount = sumAdvertisedSpanCounts(matchingDescriptors);

  if (params.spanBudget === null) {
    return {
      matchingDescriptors,
      selectedDescriptors: matchingDescriptors,
      omittedDescriptors: [],
      summary: {
        spanBudget: null,
        matchedSpanCount,
        selectedSpanCount: matchedSpanCount,
        selectedChunkCount: matchingDescriptors.length,
        omittedChunkCount: 0,
        omittedSpanCount: 0,
        isSpanBudgetCapped: false,
      },
    };
  }

  const selectedDescriptorsByFamily = buildDescriptorFamilies(matchingDescriptors);
  const minimumSelectedCounts = new Map(
    [...selectedDescriptorsByFamily.entries()].map(([familyKey, descriptors]) => [
      familyKey,
      descriptors.length > 0 ? 1 : 0,
    ]),
  );
  let selectedSpanCount = matchedSpanCount;

  while (selectedSpanCount > params.spanBudget) {
    const droppableFamilyTails = [...selectedDescriptorsByFamily.entries()].flatMap(
      ([familyKey, descriptors]) => {
        const minimumSelectedCount = minimumSelectedCounts.get(familyKey) ?? 0;
        if (descriptors.length <= minimumSelectedCount) {
          return [];
        }
        const descriptor = descriptors[descriptors.length - 1];
        return descriptor ? [{ familyKey, descriptor }] : [];
      },
    );
    if (droppableFamilyTails.length === 0) {
      break;
    }

    const latestTail = droppableFamilyTails.reduce((currentLatest, candidate) =>
      compareTraceChunkDescriptorEnds(candidate.descriptor, currentLatest.descriptor) > 0
        ? candidate
        : currentLatest,
    );
    const tailsToDrop = droppableFamilyTails.filter(
      (candidate) =>
        compareTraceChunkDescriptorEnds(candidate.descriptor, latestTail.descriptor) === 0,
    );

    tailsToDrop.forEach(({ familyKey, descriptor }) => {
      const selectedFamilyDescriptors = selectedDescriptorsByFamily.get(familyKey);
      if (!selectedFamilyDescriptors) {
        return;
      }
      const removedDescriptor = selectedFamilyDescriptors.pop();
      if (!removedDescriptor) {
        return;
      }
      selectedSpanCount -= descriptor.advertisedSpanCount;
    });
  }

  const selectedDescriptorKeys = new Set(
    [...selectedDescriptorsByFamily.values()].flatMap((descriptors) =>
      descriptors.map((descriptor) => descriptor.chunkKey),
    ),
  );
  const selectedDescriptors = matchingDescriptors.filter((descriptor) =>
    selectedDescriptorKeys.has(descriptor.chunkKey),
  );
  const omittedDescriptors = matchingDescriptors.filter(
    (descriptor) => !selectedDescriptorKeys.has(descriptor.chunkKey),
  );

  return {
    matchingDescriptors,
    selectedDescriptors,
    omittedDescriptors,
    summary: {
      spanBudget: params.spanBudget,
      matchedSpanCount,
      selectedSpanCount,
      selectedChunkCount: selectedDescriptors.length,
      omittedChunkCount: omittedDescriptors.length,
      omittedSpanCount: sumAdvertisedSpanCounts(omittedDescriptors),
      isSpanBudgetCapped: omittedDescriptors.length > 0,
    },
  };
}

/** Build one uncapped selection that materializes every supplied descriptor. */
function buildTraceChunkSelectionFromDescriptors<TDescriptor extends TraceChunkDescriptor>(
  descriptors: readonly TDescriptor[],
): TraceChunkSelection<TDescriptor> {
  const selectedSpanCount = sumAdvertisedSpanCounts(descriptors);
  return {
    matchingDescriptors: descriptors,
    selectedDescriptors: descriptors,
    omittedDescriptors: [],
    summary: {
      spanBudget: null,
      matchedSpanCount: selectedSpanCount,
      selectedSpanCount,
      selectedChunkCount: descriptors.length,
      omittedChunkCount: 0,
      omittedSpanCount: 0,
      isSpanBudgetCapped: false,
    },
  };
}

/** Prepare one authoritative frozen catalog, direct lookup, interval index, and span total. */
function prepareTraceChunkDescriptorCatalog<TDescriptor extends TraceChunkDescriptor>(
  descriptors: TraceChunkDescriptorCatalog<TDescriptor>,
): PreparedTraceChunkDescriptorCatalog<TDescriptor> {
  const descriptorsByChunkKey = new Map<string, TDescriptor>();
  for (const descriptor of descriptors) {
    descriptorsByChunkKey.set(descriptor.chunkKey, descriptor);
  }
  const immutableDescriptors =
    descriptorsByChunkKey.size === descriptors.length
      ? Object.isFrozen(descriptors)
        ? descriptors
        : Object.freeze([...descriptors])
      : Object.freeze([...descriptorsByChunkKey.values()]);
  let advertisedSpanCount = 0;
  for (const descriptor of immutableDescriptors) {
    Object.freeze(descriptor);
    advertisedSpanCount += descriptor.advertisedSpanCount;
  }
  const orderedWindowDescriptors = [...immutableDescriptors]
    .filter(
      (descriptor) => !Number.isNaN(descriptor.startTimeMs) && !Number.isNaN(descriptor.endTimeMs),
    )
    .sort((left, right) =>
      left.startTimeMs < right.startTimeMs
        ? -1
        : left.startTimeMs > right.startTimeMs
          ? 1
          : compareTraceChunkDescriptors(left, right),
    );

  return {
    descriptors: immutableDescriptors,
    descriptorsByChunkKey,
    windowIndex: buildTraceChunkDescriptorWindowIndex(orderedWindowDescriptors),
    advertisedSpanCount,
  };
}

/** Build one balanced centered interval index without copying descriptor payload objects. */
function buildTraceChunkDescriptorWindowIndex<TDescriptor extends TraceChunkDescriptor>(
  descriptorsByStart: readonly TDescriptor[],
): TraceChunkDescriptorWindowIndex<TDescriptor> | null {
  if (descriptorsByStart.length === 0) {
    return null;
  }
  const centerTimeMs = descriptorsByStart[Math.floor(descriptorsByStart.length / 2)]!.startTimeMs;
  const leftDescriptors: TDescriptor[] = [];
  const rightDescriptors: TDescriptor[] = [];
  const centerDescriptors: TDescriptor[] = [];

  for (const descriptor of descriptorsByStart) {
    if (descriptor.endTimeMs < centerTimeMs && descriptor.startTimeMs < centerTimeMs) {
      leftDescriptors.push(descriptor);
    } else if (descriptor.startTimeMs > centerTimeMs && descriptor.endTimeMs > centerTimeMs) {
      rightDescriptors.push(descriptor);
    } else {
      centerDescriptors.push(descriptor);
    }
  }

  return {
    centerTimeMs,
    descriptorsByStart: centerDescriptors,
    descriptorsByEnd: [...centerDescriptors].sort((left, right) =>
      left.endTimeMs > right.endTimeMs
        ? -1
        : left.endTimeMs < right.endTimeMs
          ? 1
          : compareTraceChunkDescriptors(left, right),
    ),
    left: buildTraceChunkDescriptorWindowIndex(leftDescriptors),
    right: buildTraceChunkDescriptorWindowIndex(rightDescriptors),
  };
}

/** Visit only centered interval branches that can overlap one inclusive requested window. */
function collectWindowOverlappingTraceChunkDescriptors<TDescriptor extends TraceChunkDescriptor>(
  index: TraceChunkDescriptorWindowIndex<TDescriptor> | null,
  window: TraceChunkSelectionWindow,
  matchingDescriptors: TDescriptor[],
): void {
  if (!index || Number.isNaN(window.startTimeMs) || Number.isNaN(window.endTimeMs)) {
    return;
  }

  if (window.endTimeMs < index.centerTimeMs) {
    for (const descriptor of index.descriptorsByStart) {
      if (descriptor.startTimeMs > window.endTimeMs) {
        break;
      }
      if (doesTraceChunkDescriptorOverlapWindow(descriptor, window)) {
        matchingDescriptors.push(descriptor);
      }
    }
    collectWindowOverlappingTraceChunkDescriptors(index.left, window, matchingDescriptors);
    return;
  }

  if (window.startTimeMs > index.centerTimeMs) {
    for (const descriptor of index.descriptorsByEnd) {
      if (descriptor.endTimeMs < window.startTimeMs) {
        break;
      }
      if (doesTraceChunkDescriptorOverlapWindow(descriptor, window)) {
        matchingDescriptors.push(descriptor);
      }
    }
    collectWindowOverlappingTraceChunkDescriptors(index.right, window, matchingDescriptors);
    return;
  }

  for (const descriptor of index.descriptorsByStart) {
    if (doesTraceChunkDescriptorOverlapWindow(descriptor, window)) {
      matchingDescriptors.push(descriptor);
    }
  }
  collectWindowOverlappingTraceChunkDescriptors(index.left, window, matchingDescriptors);
  collectWindowOverlappingTraceChunkDescriptors(index.right, window, matchingDescriptors);
}

/**
 * Assert that static parser-local chunk data can be assigned deterministic dense store indexes.
 */
function assertStaticTraceChunkDataKeys(chunks: readonly TraceChunkData[]): void {
  const seenChunkKeys = new Set<string>();
  chunks.forEach((chunk) => {
    if (seenChunkKeys.has(chunk.chunkKey)) {
      throw new Error(`Static trace chunks must have unique chunk keys; found ${chunk.chunkKey}.`);
    }
    seenChunkKeys.add(chunk.chunkKey);
  });
}

/**
 * Build one descriptor for an eager static parser-local chunk.
 */
function buildStaticTraceChunkDescriptor(chunk: TraceChunkData): TraceChunkDescriptor {
  const timeRange = getStaticTraceChunkDataTimeRange(chunk);
  return {
    chunkKey: chunk.chunkKey,
    familyKey: 'static',
    startTimeMs: timeRange.startTimeMs,
    endTimeMs: timeRange.endTimeMs,
    sortStartTimeMs: timeRange.startTimeMs,
    sortEndTimeMs: timeRange.endTimeMs,
    advertisedSpanCount: chunk.diagnostics.rowCount,
  };
}

/**
 * Materialize the canonical dataset consumed by runtime TraceGraph from finalized chunks.
 */
function buildStaticTraceDatasetFromStore(
  options: StaticTraceGraphRuntimeSourceOptions,
  traceStore: TraceChunkStore<TraceChunk, TraceChunkDescriptor>,
): TraceDataset {
  const selection = buildTraceChunkSelectionFromDescriptors(traceStore.getDescriptors());
  const traceDataset = traceStore.withReadyChunks(selection, ({ ownerRefRegistry, readyChunks }) =>
    buildTraceDatasetFromReadyTraceChunks({
      name: options.name ?? options.identityKey,
      spanLayout: options.spanLayout,
      ownerRefRegistry,
      readyChunks,
      crossProcessDependencies: options.crossProcessDependencies,
      crossProcessDependencyTable: options.crossProcessDependencyTable,
      events: options.events,
      timeExtents: options.timeExtents,
      stats: options.stats,
    }),
  );
  if (!traceDataset) {
    throw new Error(
      'Static trace chunk stores require ready chunks before dataset materialization.',
    );
  }
  return traceDataset;
}

/**
 * Return a finite descriptor envelope from parser-local static chunk diagnostics.
 */
function getStaticTraceChunkDataTimeRange(chunk: TraceChunkData): {
  readonly startTimeMs: number;
  readonly endTimeMs: number;
} {
  const startTimeMs = Number.isFinite(chunk.diagnostics.minTimeMs)
    ? (chunk.diagnostics.minTimeMs as number)
    : 0;
  const endTimeMs = Math.max(
    startTimeMs,
    Number.isFinite(chunk.diagnostics.maxTimeMs)
      ? (chunk.diagnostics.maxTimeMs as number)
      : startTimeMs,
  );
  return { startTimeMs, endTimeMs };
}

/**
 * Replace parser-local process/thread refs in a chunk span table with store-global owner refs.
 */
function finalizeTraceChunkSpanTableRefs(
  data: TraceChunkData,
  ownerRefRegistry: TraceOwnerRefRegistry,
): ArrowTraceSpanTable {
  const processRefs: Array<number | null> = [];
  const threadRefs: Array<number | null> = [];
  let didChangeRefColumn = false;
  const localProcessRefColumn = getTraceChunkSpanTableColumn<unknown>(
    data.spanTable,
    'process_ref',
  );
  const localThreadRefColumn = getTraceChunkSpanTableColumn<unknown>(data.spanTable, 'thread_ref');
  const processIdColumn = getTraceChunkSpanTableColumn<TraceProcessId>(
    data.spanTable,
    'process_id',
  );
  const threadIdColumn = getTraceChunkSpanTableColumn<TraceThreadId>(data.spanTable, 'thread_id');
  const processScopedProcess =
    data.processId == null
      ? null
      : (data.processes.find((process) => process.processId === data.processId) ?? null);
  if (data.processId != null && processScopedProcess == null) {
    throw new Error(`Missing process metadata for process-scoped chunk ${data.chunkKey}.`);
  }
  const spanRowCount = data.spanTable.numRows;
  const processScopedRef =
    processScopedProcess != null && spanRowCount > 0
      ? ownerRefRegistry.getProcessRef(processScopedProcess.processId as TraceProcessId)
      : null;
  const canUseGlobalScopedThreadRefs =
    spanRowCount > 0 &&
    processScopedProcess != null &&
    processScopedRef != null &&
    processScopedProcess.threads.every((candidate) => {
      const threadRef = ownerRefRegistry.getThreadRef(candidate.threadId as TraceThreadId);
      return (
        threadRef != null &&
        getThreadRefProcessIndex(threadRef) === getProcessRefIndex(processScopedRef)
      );
    });
  if (
    tryFinalizeTraceChunkDenseSpanRefs(
      data,
      ownerRefRegistry,
      processScopedProcess,
      processScopedRef,
      canUseGlobalScopedThreadRefs,
      localProcessRefColumn,
      localThreadRefColumn,
      spanRowCount,
    )
  ) {
    return data.spanTable;
  }

  for (let rowIndex = 0; rowIndex < spanRowCount; rowIndex += 1) {
    const localProcessRef = readTraceChunkSpanTableRefValue(localProcessRefColumn, rowIndex);
    const localThreadRef = readTraceChunkSpanTableRefValue(localThreadRefColumn, rowIndex);
    const process =
      processScopedProcess ??
      resolveParserLocalProcessForSpanRow(
        data,
        localProcessRef,
        readTraceChunkSpanTableColumnValue(processIdColumn, rowIndex),
      );
    const thread = resolveParserLocalThreadForSpanRow(
      data,
      localThreadRef,
      process,
      threadIdColumn,
      rowIndex,
    );
    const finalizedProcessRef =
      processScopedProcess != null
        ? processScopedRef
        : process == null
          ? null
          : ownerRefRegistry.getProcessRef(process.processId as TraceProcessId);
    const finalizedThreadRef =
      thread == null
        ? null
        : canUseGlobalScopedThreadRefs && thread.processId === processScopedProcess?.processId
          ? ownerRefRegistry.getThreadRef(thread.threadId as TraceThreadId)
          : ownerRefRegistry.getProcessThreadRef(
              thread.processId as TraceProcessId,
              thread.threadId as TraceThreadId,
            );

    processRefs.push(finalizedProcessRef);
    threadRefs.push(finalizedThreadRef);
    didChangeRefColumn ||=
      finalizedProcessRef !== localProcessRef || finalizedThreadRef !== localThreadRef;
  }

  if (!didChangeRefColumn) {
    return data.spanTable;
  }

  return replaceArrowTraceSpanRefColumns({
    sourceTable: data.spanTable,
    processRef: processRefs,
    threadRef: threadRefs,
  });
}

/** Rebase same-process dependency endpoint span refs to the store-owned chunk slot. */
function finalizeTraceChunkSameProcessDependencyTableRefs(
  table: ArrowTraceSameProcessDependencyTable,
  processIndex: number | null,
  chunkIndex: number,
  spanTable: ArrowTraceSpanTable,
): ArrowTraceSameProcessDependencyTable {
  const dependencyRowCount = table.numRows;
  if (dependencyRowCount === 0) {
    return table;
  }
  if (
    tryFinalizeTraceChunkDenseDependencyRefs(
      table,
      processIndex,
      chunkIndex,
      dependencyRowCount,
      spanTable,
    )
  ) {
    return table;
  }

  const sourceStartSpanRefs = readNullableTraceChunkNumberColumn(table, 'startSpanRef');
  const sourceEndSpanRefs = readNullableTraceChunkNumberColumn(table, 'endSpanRef');
  const finalizedProcessIndex = requireTraceChunkSameProcessDependencyProcessIndex(processIndex);
  const startSpanRefs = sourceStartSpanRefs.map((spanRef) =>
    rebaseTraceChunkSpanRef(spanRef, chunkIndex),
  );
  const endSpanRefs = sourceEndSpanRefs.map((spanRef) =>
    rebaseTraceChunkSpanRef(spanRef, chunkIndex),
  );
  const didChange =
    startSpanRefs.some((spanRef, rowIndex) => spanRef !== sourceStartSpanRefs[rowIndex]) ||
    endSpanRefs.some((spanRef, rowIndex) => spanRef !== sourceEndSpanRefs[rowIndex]);
  const finalizedTable = didChange
    ? replaceArrowTraceSameProcessDependencyEndpointRefColumns({
        sourceTable: table,
        startSpanRef: startSpanRefs,
        endSpanRef: endSpanRefs,
      })
    : table;
  assertTraceChunkDenseDependencyEndpointRows({
    spanTable,
    dependencyTable: finalizedTable,
    chunkIndex,
    expectedProcessRef: encodeProcessRef(finalizedProcessIndex),
  });
  return finalizedTable;
}

/**
 * Finalize canonical process-scoped owner buffers in place without staging row-sized arrays.
 *
 * Every local owner row and registry thread slot is checked before either buffer is changed.
 * Unsupported metadata, foreign owners, nullable values, aliases, and unusual validity bitmaps
 * return false so the complete existing row-by-row compatibility path remains authoritative.
 */
function tryFinalizeTraceChunkDenseSpanRefs(
  data: TraceChunkData,
  ownerRefRegistry: TraceOwnerRefRegistry,
  processScopedProcess: TraceChunkData['processes'][number] | null,
  processScopedRef: ProcessRef | null,
  canUseGlobalScopedThreadRefs: boolean,
  processRefColumn: ColumnVector<unknown> | null,
  threadRefColumn: ColumnVector<unknown> | null,
  rowCount: number,
): boolean {
  if (
    rowCount === 0 ||
    !processScopedProcess ||
    processScopedRef == null ||
    !canUseGlobalScopedThreadRefs ||
    !(processRefColumn instanceof Vector) ||
    !(threadRefColumn instanceof Vector)
  ) {
    return false;
  }

  const processRefValues = getTraceChunkMutableDenseFloat64Values(processRefColumn, rowCount);
  const threadRefValues = getTraceChunkMutableDenseFloat64Values(threadRefColumn, rowCount);
  if (
    !processRefValues ||
    !threadRefValues ||
    !areTraceChunkDenseFloat64ValuesDisjoint(processRefValues, threadRefValues, rowCount)
  ) {
    return false;
  }

  const localProcessRef = processRefValues[0]!;
  if (!isProcessRef(localProcessRef)) {
    return false;
  }
  const localProcessIndex = getProcessRefIndex(localProcessRef);
  const localProcessOwner =
    data.processes[localProcessIndex] ??
    data.processes.find((candidate) => candidate.rankNum === localProcessIndex);
  if (localProcessOwner !== processScopedProcess || processScopedProcess.threads.length === 0) {
    return false;
  }

  const globalProcessIndex = getProcessRefIndex(processScopedRef);
  for (let threadIndex = 0; threadIndex < processScopedProcess.threads.length; threadIndex += 1) {
    const thread = processScopedProcess.threads[threadIndex]!;
    if (
      ownerRefRegistry.getThreadRef(thread.threadId as TraceThreadId) !==
      encodeProcessThreadRef(globalProcessIndex, threadIndex)
    ) {
      return false;
    }
  }

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const threadRef = threadRefValues[rowIndex]!;
    if (
      processRefValues[rowIndex] !== localProcessRef ||
      !isThreadRef(threadRef) ||
      getThreadRefProcessIndex(threadRef) !== localProcessIndex ||
      getThreadRefThreadIndex(threadRef) >= processScopedProcess.threads.length
    ) {
      return false;
    }
  }

  const threadRefDelta =
    encodeProcessThreadRef(globalProcessIndex, 0) - encodeProcessThreadRef(localProcessIndex, 0);
  if (localProcessRef === processScopedRef && threadRefDelta === 0) {
    return true;
  }

  processRefColumn.data[0]!.setValid(0, true);
  processRefValues.fill(processScopedRef, 0, rowCount);
  threadRefColumn.data[0]!.setValid(0, true);
  if (threadRefDelta !== 0) {
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      threadRefValues[rowIndex] = threadRefValues[rowIndex]! + threadRefDelta;
    }
  }
  return true;
}

/**
 * Rebase canonical same-process dependency endpoint buffers in place without row-sized arrays.
 *
 * Both endpoint columns are completely validated against one legal parser-local span-ref interval
 * and every finalized owner, timing, status, and dependency field before mutation. Legacy,
 * malformed, nullable, aliased, and mixed-owner columns retain their original source-column reads,
 * error ordering, and scalar replacement behavior.
 */
function tryFinalizeTraceChunkDenseDependencyRefs(
  table: ArrowTraceSameProcessDependencyTable,
  processIndex: number | null,
  chunkIndex: number,
  rowCount: number,
  spanTable: ArrowTraceSpanTable,
): boolean {
  const startSpanRefColumn = getTraceChunkTableColumn(table, 'startSpanRef');
  const endSpanRefColumn = getTraceChunkTableColumn(table, 'endSpanRef');
  if (!(startSpanRefColumn instanceof Vector) || !(endSpanRefColumn instanceof Vector)) {
    return false;
  }

  const startSpanRefValues = getTraceChunkMutableDenseFloat64Values(startSpanRefColumn, rowCount);
  const endSpanRefValues = getTraceChunkMutableDenseFloat64Values(endSpanRefColumn, rowCount);
  if (
    !startSpanRefValues ||
    !endSpanRefValues ||
    !areTraceChunkDenseFloat64ValuesDisjoint(startSpanRefValues, endSpanRefValues, rowCount)
  ) {
    return false;
  }

  const finalizedProcessIndex = requireTraceChunkSameProcessDependencyProcessIndex(processIndex);
  const firstSpanRef = startSpanRefValues[0]!;
  if (!isSpanRef(firstSpanRef)) {
    return false;
  }
  const sourceChunkIndex = getSpanRefChunkIndex(firstSpanRef);
  const minimumSourceSpanRef = encodeSpanRef(sourceChunkIndex, 0);
  const maximumSourceSpanRef = encodeSpanRef(sourceChunkIndex, MAX_SPAN_REF_ROW_INDEX);
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const spanRef = startSpanRefValues[rowIndex]!;
    if (
      !Number.isSafeInteger(spanRef) ||
      spanRef < minimumSourceSpanRef ||
      spanRef > maximumSourceSpanRef
    ) {
      return false;
    }
  }
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const spanRef = endSpanRefValues[rowIndex]!;
    if (
      !Number.isSafeInteger(spanRef) ||
      spanRef < minimumSourceSpanRef ||
      spanRef > maximumSourceSpanRef
    ) {
      return false;
    }
  }

  assertTraceChunkDenseDependencyEndpointRows({
    spanTable,
    dependencyTable: table,
    chunkIndex: sourceChunkIndex,
    expectedProcessRef: encodeProcessRef(finalizedProcessIndex),
  });

  const spanRefDelta = encodeSpanRef(chunkIndex, 0) - minimumSourceSpanRef;
  if (spanRefDelta === 0) {
    return true;
  }

  startSpanRefColumn.data[0]!.setValid(0, true);
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    startSpanRefValues[rowIndex] = startSpanRefValues[rowIndex]! + spanRefDelta;
  }
  endSpanRefColumn.data[0]!.setValid(0, true);
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    endSpanRefValues[rowIndex] = endSpanRefValues[rowIndex]! + spanRefDelta;
  }
  return true;
}

/**
 * Validates one finalized chunk's dense dependency endpoint domain exactly once.
 *
 * Store-finalized chunks are the trusted dataset boundary: malformed canonical dependency rows
 * fail publication here instead of surviving behind a render-time compatibility flag. Only rows
 * addressed by same-process dependencies are checked; unrelated spans remain on their existing
 * checked consumers and do not add a second all-span finalization scan.
 */
function assertTraceChunkDenseDependencyEndpointRows(params: {
  /** Store-finalized span table whose owner refs and timing status are checked. */
  readonly spanTable: ArrowTraceSpanTable;
  /** Store-finalized same-process dependency table whose endpoint refs are checked. */
  readonly dependencyTable: ArrowTraceSameProcessDependencyTable;
  /** Stable store chunk slot expected inside every local dependency endpoint ref. */
  readonly chunkIndex: number;
  /** Canonical owner process ref for this dependency table, or null when not process-scoped. */
  readonly expectedProcessRef: ProcessRef | null;
}): void {
  if (params.dependencyTable.numRows === 0) {
    return;
  }
  if (params.expectedProcessRef == null) {
    throw new Error('Expected one canonical process owner for same-process dependency rows.');
  }

  const processRefColumn = getTraceChunkSpanTableColumn<unknown>(params.spanTable, 'process_ref');
  const threadRefColumn = getTraceChunkSpanTableColumn<unknown>(params.spanTable, 'thread_ref');
  const statusCodeColumn = getTraceChunkSpanTableColumn<unknown>(params.spanTable, 'status_code');
  const startTimeMsColumn = getTraceChunkSpanTableColumn<unknown>(
    params.spanTable,
    'start_time_ms',
  );
  const endTimeMsColumn = getTraceChunkSpanTableColumn<unknown>(params.spanTable, 'end_time_ms');
  const startSpanRefColumn = getTraceChunkTableColumn(params.dependencyTable, 'startSpanRef');
  const endSpanRefColumn = getTraceChunkTableColumn(params.dependencyTable, 'endSpanRef');
  const waitModeCodeColumn = getTraceChunkTableColumn(params.dependencyTable, 'waitModeCode');
  const waitTimeMsColumn = getTraceChunkTableColumn(params.dependencyTable, 'waitTimeMs');
  const keywordFlagsColumn = getTraceChunkTableColumn(params.dependencyTable, 'keywordFlags');
  if (
    !processRefColumn ||
    !threadRefColumn ||
    !statusCodeColumn ||
    !startTimeMsColumn ||
    !endTimeMsColumn ||
    !startSpanRefColumn ||
    !endSpanRefColumn ||
    !waitModeCodeColumn ||
    !waitTimeMsColumn ||
    !keywordFlagsColumn
  ) {
    throw new Error('Expected canonical dense dependency endpoint columns.');
  }

  const dependencyRowCount = params.dependencyTable.numRows;
  const spanRowCount = params.spanTable.numRows;
  const processRefValues = getTraceChunkDenseValidationValues(
    processRefColumn,
    spanRowCount,
    Float64Array,
  );
  const threadRefValues = getTraceChunkDenseValidationValues(
    threadRefColumn,
    spanRowCount,
    Float64Array,
  );
  const statusCodeValues = getTraceChunkDenseValidationValues(
    statusCodeColumn,
    spanRowCount,
    Uint8Array,
  );
  const startTimeMsValues = getTraceChunkDenseValidationValues(
    startTimeMsColumn,
    spanRowCount,
    Float64Array,
  );
  const endTimeMsValues = getTraceChunkDenseValidationValues(
    endTimeMsColumn,
    spanRowCount,
    Float64Array,
  );
  const startSpanRefValues = getTraceChunkDenseValidationValues(
    startSpanRefColumn,
    dependencyRowCount,
    Float64Array,
  );
  const endSpanRefValues = getTraceChunkDenseValidationValues(
    endSpanRefColumn,
    dependencyRowCount,
    Float64Array,
  );
  const waitModeCodeValues = getTraceChunkDenseValidationValues(
    waitModeCodeColumn,
    dependencyRowCount,
    Uint8Array,
  );
  const waitTimeMsValues = getTraceChunkDenseValidationValues(
    waitTimeMsColumn,
    dependencyRowCount,
    Float64Array,
  );
  const keywordFlagsValues = getTraceChunkDenseValidationValues(
    keywordFlagsColumn,
    dependencyRowCount,
    Uint8Array,
  );
  if (
    processRefValues &&
    threadRefValues &&
    statusCodeValues &&
    startTimeMsValues &&
    endTimeMsValues &&
    startSpanRefValues &&
    endSpanRefValues &&
    waitModeCodeValues &&
    waitTimeMsValues &&
    keywordFlagsValues
  ) {
    const expectedProcessIndex = getProcessRefIndex(params.expectedProcessRef);

    /** Validate one endpoint directly against the borrowed canonical owner and timing buffers. */
    const isValidDenseEndpointRef = (spanRef: number): boolean => {
      if (
        !Number.isSafeInteger(spanRef) ||
        getSpanRefChunkIndex(spanRef as SpanRef) !== params.chunkIndex
      ) {
        return false;
      }
      const rowIndex = getSpanRefRowIndex(spanRef as SpanRef);
      if (rowIndex < 0 || rowIndex >= spanRowCount) {
        return false;
      }
      const threadRef = threadRefValues[rowIndex]!;
      return (
        processRefValues[rowIndex] === params.expectedProcessRef &&
        isThreadRef(threadRef) &&
        getThreadRefProcessIndex(threadRef) === expectedProcessIndex &&
        statusCodeValues[rowIndex]! <= 2 &&
        Number.isFinite(startTimeMsValues[rowIndex]) &&
        Number.isFinite(endTimeMsValues[rowIndex])
      );
    };

    for (let rowIndex = 0; rowIndex < dependencyRowCount; rowIndex += 1) {
      if (
        waitModeCodeValues[rowIndex]! > 3 ||
        !Number.isFinite(waitTimeMsValues[rowIndex]) ||
        !isValidDenseEndpointRef(startSpanRefValues[rowIndex]!) ||
        !isValidDenseEndpointRef(endSpanRefValues[rowIndex]!)
      ) {
        throw new Error(`Invalid finalized dense dependency row ${rowIndex}.`);
      }
    }
    return;
  }

  for (let rowIndex = 0; rowIndex < dependencyRowCount; rowIndex += 1) {
    const startSpanRef = normalizeArrowRefNumber(
      readTraceChunkTableColumnValue(startSpanRefColumn, rowIndex),
    );
    const endSpanRef = normalizeArrowRefNumber(
      readTraceChunkTableColumnValue(endSpanRefColumn, rowIndex),
    );
    const keywordFlags = readTraceChunkTableColumnValue(keywordFlagsColumn, rowIndex);
    const waitTimeMs = readTraceChunkTableColumnValue(waitTimeMsColumn, rowIndex);
    if (
      startSpanRef == null ||
      endSpanRef == null ||
      decodeTraceDependencyWaitModeCode(
        readTraceChunkTableColumnValue(waitModeCodeColumn, rowIndex),
      ) == null ||
      typeof keywordFlags !== 'number' ||
      !Number.isInteger(keywordFlags) ||
      keywordFlags < 0 ||
      keywordFlags > 0xff ||
      typeof waitTimeMs !== 'number' ||
      !Number.isFinite(waitTimeMs) ||
      !isTraceChunkValidatedDenseDependencyEndpointRef({
        spanRef: startSpanRef,
        chunkIndex: params.chunkIndex,
        rowCount: params.spanTable.numRows,
        expectedProcessRef: params.expectedProcessRef,
        processRefColumn,
        threadRefColumn,
        statusCodeColumn,
        startTimeMsColumn,
        endTimeMsColumn,
      }) ||
      !isTraceChunkValidatedDenseDependencyEndpointRef({
        spanRef: endSpanRef,
        chunkIndex: params.chunkIndex,
        rowCount: params.spanTable.numRows,
        expectedProcessRef: params.expectedProcessRef,
        processRefColumn,
        threadRefColumn,
        statusCodeColumn,
        startTimeMsColumn,
        endTimeMsColumn,
      })
    ) {
      throw new Error(`Invalid finalized dense dependency row ${rowIndex}.`);
    }
  }
}

/**
 * Borrow one canonical, null-free Arrow numeric buffer for store-owned dependency validation.
 *
 * Sliced, nullable, multi-batch, custom, and differently typed vectors return null so the caller
 * preserves the complete checked scalar validation path.
 */
function getTraceChunkDenseValidationValues<TValues extends Float64Array | Uint8Array>(
  column: ColumnVector<unknown>,
  rowCount: number,
  expectedArrayType: new (length: number) => TValues,
): TValues | null {
  if (
    !(column instanceof Vector) ||
    column.length !== rowCount ||
    !Array.isArray(column.data) ||
    column.data.length !== 1
  ) {
    return null;
  }

  const data = column.data[0];
  const values: unknown = data?.values;
  const expectedLogicalType = (expectedArrayType as unknown) === Float64Array ? Float64 : Uint8;
  return data &&
    column.type instanceof expectedLogicalType &&
    data.type instanceof expectedLogicalType &&
    data.offset === 0 &&
    data.nullCount === 0 &&
    data.length === rowCount &&
    values instanceof expectedArrayType &&
    values.length >= rowCount
    ? values
    : null;
}

/**
 * Borrow one canonical mutable owner-ref buffer only when all logical validity bits are set.
 *
 * Absent bitmaps are safe because Arrow materializes their padded all-valid representation on the
 * first write. Short and dirty bitmaps retain the existing per-row validity normalization path.
 */
function getTraceChunkMutableDenseFloat64Values(
  column: ColumnVector<unknown>,
  rowCount: number,
): Float64Array | null {
  const values = getTraceChunkDenseValidationValues(column, rowCount, Float64Array);
  if (!values || !(column instanceof Vector)) {
    return null;
  }

  const nullBitmap = column.data[0]?.nullBitmap;
  if (!nullBitmap || nullBitmap.length === 0) {
    return values;
  }
  if (!(nullBitmap instanceof Uint8Array) || nullBitmap.length < Math.ceil(rowCount / 8)) {
    return null;
  }

  const completeByteCount = Math.floor(rowCount / 8);
  for (let byteIndex = 0; byteIndex < completeByteCount; byteIndex += 1) {
    if (nullBitmap[byteIndex] !== 0xff) {
      return null;
    }
  }
  const trailingBitCount = rowCount % 8;
  if (trailingBitCount > 0) {
    const trailingMask = (1 << trailingBitCount) - 1;
    if ((nullBitmap[completeByteCount]! & trailingMask) !== trailingMask) {
      return null;
    }
  }
  return values;
}

/** Return whether two canonical row-aligned Float64 buffers have disjoint logical byte ranges. */
function areTraceChunkDenseFloat64ValuesDisjoint(
  firstValues: Float64Array,
  secondValues: Float64Array,
  rowCount: number,
): boolean {
  if (firstValues.buffer !== secondValues.buffer) {
    return true;
  }

  const byteLength = rowCount * Float64Array.BYTES_PER_ELEMENT;
  return (
    firstValues.byteOffset + byteLength <= secondValues.byteOffset ||
    secondValues.byteOffset + byteLength <= firstValues.byteOffset
  );
}

/** Returns whether one finalized local dependency endpoint ref is safe, in-bounds, and owned. */
function isTraceChunkValidatedDenseDependencyEndpointRef(params: {
  /** Safe-integer endpoint span ref read from the finalized dependency table. */
  readonly spanRef: number;
  /** Stable store chunk slot expected inside the endpoint ref. */
  readonly chunkIndex: number;
  /** Number of canonical span rows available in the expected chunk. */
  readonly rowCount: number;
  /** Canonical process ref that must own the endpoint span row. */
  readonly expectedProcessRef: ProcessRef;
  /** Borrowed process-ref span column used only during one-time validation. */
  readonly processRefColumn: ColumnVector<unknown>;
  /** Borrowed thread-ref span column used only during one-time validation. */
  readonly threadRefColumn: ColumnVector<unknown>;
  /** Borrowed compact timing-status span column used only during one-time validation. */
  readonly statusCodeColumn: ColumnVector<unknown>;
  /** Borrowed primary start-time span column used only during one-time validation. */
  readonly startTimeMsColumn: ColumnVector<unknown>;
  /** Borrowed primary source-end span column used only during one-time validation. */
  readonly endTimeMsColumn: ColumnVector<unknown>;
}): boolean {
  if (getSpanRefChunkIndex(params.spanRef as SpanRef) !== params.chunkIndex) {
    return false;
  }
  const rowIndex = getSpanRefRowIndex(params.spanRef as SpanRef);
  if (rowIndex < 0 || rowIndex >= params.rowCount) {
    return false;
  }
  const processRef = readTraceChunkSpanTableRefValue(params.processRefColumn, rowIndex);
  const threadRef = readTraceChunkSpanTableRefValue(params.threadRefColumn, rowIndex);
  const startTimeMs = readTraceChunkSpanTableColumnValue(params.startTimeMsColumn, rowIndex);
  const endTimeMs = readTraceChunkSpanTableColumnValue(params.endTimeMsColumn, rowIndex);
  return (
    processRef === params.expectedProcessRef &&
    threadRef != null &&
    isThreadRef(threadRef) &&
    getThreadRefProcessIndex(threadRef) === getProcessRefIndex(params.expectedProcessRef) &&
    decodeTraceSpanTimingStatusCode(
      readTraceChunkSpanTableColumnValue(params.statusCodeColumn, rowIndex),
    ) != null &&
    typeof startTimeMs === 'number' &&
    Number.isFinite(startTimeMs) &&
    typeof endTimeMs === 'number' &&
    Number.isFinite(endTimeMs)
  );
}

/** Rebase parser-local unresolved endpoint span refs to the store-owned chunk slot. */
function finalizeTraceChunkCrossProcessEndpointsByEndpointId(
  endpointGroups:
    Readonly<Record<TraceCrossProcessEndpointId, readonly TraceCrossProcessEndpoint[]>> | undefined,
  chunkIndex: number,
): Readonly<Record<TraceCrossProcessEndpointId, readonly TraceCrossProcessEndpoint[]>> | undefined {
  if (!endpointGroups) {
    return undefined;
  }

  let didChange = false;
  const finalizedEndpointGroups = Object.fromEntries(
    Object.entries(endpointGroups).map(([endpointId, endpoints]) => [
      endpointId,
      endpoints.map((endpoint) => {
        const finalizedEndpoint = finalizeTraceChunkCrossProcessEndpoint(endpoint, chunkIndex);
        didChange ||= finalizedEndpoint !== endpoint;
        return finalizedEndpoint;
      }),
    ]),
  ) as Readonly<Record<TraceCrossProcessEndpointId, readonly TraceCrossProcessEndpoint[]>>;
  return didChange ? finalizedEndpointGroups : endpointGroups;
}

/** Rebase one unresolved endpoint span ref to the store-owned chunk slot. */
function finalizeTraceChunkCrossProcessEndpoint<T extends { readonly spanRef?: SpanRef }>(
  endpoint: T,
  chunkIndex: number,
): T {
  if (endpoint.spanRef === undefined) {
    return endpoint;
  }
  const spanRef = rebaseTraceChunkSpanRef(endpoint.spanRef, chunkIndex);
  return spanRef === endpoint.spanRef ? endpoint : { ...endpoint, spanRef };
}

/** Rebase one parser-local span ref to the store-owned chunk slot. */
function rebaseTraceChunkSpanRef(spanRef: number | null, chunkIndex: number): SpanRef | null {
  return spanRef == null ? null : encodeSpanRef(chunkIndex, getSpanRefRowIndex(spanRef as SpanRef));
}

/**
 * Read the unique store-owned process refs represented by rows in one finalized chunk table.
 */
function readTraceChunkSpanTableProcessRefs(spanTable: ArrowTraceSpanTable): readonly ProcessRef[] {
  const processRefColumn = getTraceChunkSpanTableColumn<unknown>(spanTable, 'process_ref');
  const processRefs: ProcessRef[] = [];
  const seenProcessRefs = new Set<ProcessRef>();
  const spanRowCount = spanTable.numRows;
  for (let rowIndex = 0; rowIndex < spanRowCount; rowIndex += 1) {
    const processRef = readTraceChunkSpanTableRefValue(processRefColumn, rowIndex);
    if (processRef == null || seenProcessRefs.has(processRef as ProcessRef)) {
      continue;
    }
    processRefs.push(processRef as ProcessRef);
    seenProcessRefs.add(processRef as ProcessRef);
  }
  return processRefs;
}

/** Preserve empty process-scoped chunks while preferring refs observed on span rows. */
function resolveTraceChunkProcessRefs(
  data: TraceChunkData,
  spanTable: ArrowTraceSpanTable,
  registeredProcessRefs: readonly ProcessRef[],
): readonly ProcessRef[] {
  if (data.processId != null) {
    const processIndex = data.processes.findIndex(
      (process) => process.processId === data.processId,
    );
    if (processIndex < 0) {
      throw new Error(`Missing process metadata for process-scoped chunk ${data.chunkKey}.`);
    }
    const processRef = registeredProcessRefs[processIndex];
    return processRef == null ? [] : [processRef];
  }
  const spanTableProcessRefs = readTraceChunkSpanTableProcessRefs(spanTable);
  return spanTableProcessRefs.length > 0 ? spanTableProcessRefs : registeredProcessRefs;
}

/**
 * Keep represented process metadata aligned with finalized `processRefs`.
 *
 * Multi-process parser chunks may emit span rows in a different order than their metadata array.
 * Window/detail readers intentionally use the compact `processRefs` array as their row-owner
 * lookup, so represented metadata must follow that same order. Metadata for processes with no
 * rows stays after the represented prefix for compatibility consumers.
 */
function orderTraceChunkProcessesByProcessRefs(
  processes: TraceChunkData['processes'],
  processRefs: readonly ProcessRef[],
  ownerRefRegistry: TraceOwnerRefRegistry,
): TraceChunkData['processes'] {
  if (processRefs.length === 0 || processes.length <= 1) {
    return processes;
  }
  const processByRef = new Map<ProcessRef, TraceChunkData['processes'][number]>();
  for (const process of processes) {
    const processRef = ownerRefRegistry.getProcessRef(process.processId as TraceProcessId);
    if (processRef != null) {
      processByRef.set(processRef, process);
    }
  }
  const representedProcesses: TraceChunkData['processes'][number][] = [];
  const representedProcessIds = new Set<TraceProcessId>();
  for (const processRef of processRefs) {
    const process = processByRef.get(processRef);
    if (!process) {
      continue;
    }
    representedProcesses.push(process);
    representedProcessIds.add(process.processId as TraceProcessId);
  }
  if (representedProcesses.length === 0) {
    return processes;
  }
  const unrepresentedProcesses = processes.filter(
    (process) => !representedProcessIds.has(process.processId as TraceProcessId),
  );
  const orderedProcesses = [...representedProcesses, ...unrepresentedProcesses];
  return orderedProcesses.every((process, index) => process === processes[index])
    ? processes
    : orderedProcesses;
}

/** Resolve the store-owned process index owning one same-process dependency table. */
function resolveTraceChunkSameProcessDependencyProcessIndex(
  data: TraceChunkData,
  ownerRefRegistry: TraceOwnerRefRegistry,
  processRefs: readonly ProcessRef[],
): number | null {
  if (data.processId != null) {
    const processRef = ownerRefRegistry.getProcessRef(data.processId);
    return processRef == null ? null : getProcessRefIndex(processRef);
  }
  return getTraceChunkSingleProcessIndex(processRefs);
}

/** Resolve one unique process-scoped chunk owner when local refs use legacy row indexes. */
function getTraceChunkSingleProcessIndex(processRefs: readonly ProcessRef[]): number | null {
  return processRefs.length === 1 ? getProcessRefIndex(processRefs[0]!) : null;
}

/** Require one store-owned process index before finalizing same-process dependency endpoints. */
function requireTraceChunkSameProcessDependencyProcessIndex(processIndex: number | null): number {
  if (processIndex == null) {
    throw new Error('Expected exactly one owning process for same-process dependency refs');
  }
  return processIndex;
}

/**
 * Resolve the parser-local process metadata addressed by one span-table row.
 */
function resolveParserLocalProcessForSpanRow(
  data: TraceChunkData,
  localProcessRef: number | null,
  processId: TraceProcessId | null,
): TraceChunkData['processes'][number] | null {
  if (localProcessRef != null) {
    const processIndex = getProcessRefIndex(localProcessRef as ProcessRef);
    return (
      data.processes[processIndex] ??
      data.processes.find((process) => process.rankNum === processIndex) ??
      null
    );
  }
  if (processId) {
    return data.processes.find((process) => process.processId === processId) ?? null;
  }
  return data.processes.length === 1 ? data.processes[0]! : null;
}

/**
 * Resolve the parser-local thread metadata addressed by one span-table row.
 */
function resolveParserLocalThreadForSpanRow(
  data: TraceChunkData,
  localThreadRef: number | null,
  fallbackProcess: TraceChunkData['processes'][number] | null,
  threadIdColumn: ColumnVector<TraceThreadId> | null,
  rowIndex: number,
): TraceChunkData['processes'][number]['threads'][number] | null {
  if (localThreadRef != null) {
    const processIndex = getThreadRefProcessIndex(localThreadRef as ThreadRef);
    const threadIndex = getThreadRefThreadIndex(localThreadRef as ThreadRef);
    const process =
      data.processes[processIndex] ??
      data.processes.find((candidate) => candidate.rankNum === processIndex);
    const thread = process?.threads[threadIndex];
    if (thread) {
      return thread;
    }
  }
  const threadId = readTraceChunkSpanTableColumnValue(threadIdColumn, rowIndex);
  if (!threadId) {
    return null;
  }
  return (
    fallbackProcess?.threadMap[threadId] ??
    fallbackProcess?.threads.find((thread) => thread.threadId === threadId) ??
    null
  );
}

/** Read a nullable numeric column from one TraceChunk-owned Arrow table. */
function readNullableTraceChunkNumberColumn(
  table: TraceChunkReadableTable,
  columnName: string,
): Array<number | null> {
  const column = getTraceChunkTableColumn(table, columnName);
  return Array.from({ length: table.numRows }, (_unused, rowIndex) => {
    return normalizeArrowRefNumber(readTraceChunkTableColumnValue(column, rowIndex));
  });
}

/** Minimal Arrow vector surface used by trace chunk span-table readers. */
type ColumnVector<Value> = {
  /** Returns the value stored at one Arrow row index. */
  get(index: number): Value | null | undefined;
};

/** Minimal Arrow table surface used by trace chunk table readers. */
type TraceChunkReadableTable = {
  /** Number of rows stored in the Arrow table. */
  readonly numRows: number;
  /** Resolve one Arrow vector by column name. */
  getChild(name: string): ColumnVector<unknown> | null | undefined;
};

/** Resolves one TraceChunk span-table vector by column name. */
function getTraceChunkSpanTableColumn<Value>(
  table: ArrowTraceSpanTable,
  columnName: string,
): ColumnVector<Value> | null {
  return (
    (
      table as unknown as {
        getChild(name: string): ColumnVector<Value> | null | undefined;
      }
    ).getChild(columnName) ?? null
  );
}

/** Resolves one TraceChunk-owned Arrow table vector by column name. */
function getTraceChunkTableColumn(
  table: TraceChunkReadableTable,
  columnName: string,
): ColumnVector<unknown> | null {
  return table.getChild(columnName) ?? null;
}

/** Reads one typed value from an extracted TraceChunk span-table column when it exists. */
function readTraceChunkSpanTableColumnValue<Value>(
  column: ColumnVector<Value> | null,
  rowIndex: number,
): Value | null {
  return column ? (column.get(rowIndex) ?? null) : null;
}

/** Reads one typed value from an extracted TraceChunk-owned Arrow column when it exists. */
function readTraceChunkTableColumnValue(
  column: ColumnVector<unknown> | null,
  rowIndex: number,
): unknown {
  return column ? (column.get(rowIndex) ?? null) : null;
}

/** Reads one extracted TraceChunk span-table ref column as a normalized number. */
function readTraceChunkSpanTableRefValue(
  column: ColumnVector<unknown> | null,
  rowIndex: number,
): number | null {
  return normalizeArrowRefNumber(readTraceChunkSpanTableColumnValue(column, rowIndex));
}

/**
 * Normalize Arrow ref columns that may be nullish or bigint-backed into safe integers.
 */
function normalizeArrowRefNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return value;
  }
  if (typeof value === 'bigint') {
    const numberValue = Number(value);
    return Number.isSafeInteger(numberValue) ? numberValue : null;
  }
  return null;
}

/**
 * Register every process/thread owner represented by one parser-local trace chunk.
 */
function registerTraceChunkDataProcesses(
  payload: TraceChunkData,
  ownerRefRegistry: TraceOwnerRefRegistry,
): readonly ProcessRef[] {
  return registerTraceChunkProcesses(payload.processes, ownerRefRegistry);
}

/**
 * Register process/thread owner metadata and return unique owning process refs.
 */
function registerTraceChunkProcesses(
  processes: readonly TraceChunkData['processes'][number][],
  ownerRefRegistry: TraceOwnerRefRegistry,
): readonly ProcessRef[] {
  const processRefs: ProcessRef[] = [];
  const seenProcessRefs = new Set<ProcessRef>();
  for (const process of processes) {
    const processRef = ownerRefRegistry.upsertProcess(process);
    for (const thread of process.threads) {
      ownerRefRegistry.upsertThread(thread);
    }
    if (!seenProcessRefs.has(processRef)) {
      processRefs.push(processRef);
      seenProcessRefs.add(processRef);
    }
  }
  return processRefs;
}

/**
 * Serializes one span ref from the Arrow `external_span_id` column.
 */
function serializeExternalSpanIdUrlSpanRef(
  traceSource: Readonly<TraceSpanUrlSource>,
  spanRef: SpanRef,
): string | undefined {
  const chunk = findArrowTraceChunkByIndex(traceSource.chunks, getSpanRefChunkIndex(spanRef));
  const rowIndex = chunk
    ? getArrowTraceChunkSpanTableRowIndex(chunk, getSpanRefRowIndex(spanRef))
    : null;
  if (!chunk || rowIndex == null) {
    return undefined;
  }
  const value = chunk.spanTable.getChild('external_span_id')?.get(rowIndex);
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Resolves URL span ids by scanning Arrow `external_span_id` columns in URL-id order.
 */
function deserializeExternalSpanIdUrlSpanRefs(
  traceSource: Readonly<TraceSpanUrlSource>,
  spanIds: readonly string[],
): SpanRef[] {
  const requestedSpanIds = spanIds.filter((spanId) => spanId.length > 0);
  if (requestedSpanIds.length === 0) {
    return [];
  }

  const requestedViews = requestedSpanIds.map(makeUtf8StringView);
  const selectedSpanRefs: SpanRef[] = [];
  for (const requestedView of requestedViews) {
    for (const chunk of traceSource.chunks) {
      const externalSpanIdColumn = chunk.spanTable.getChild('external_span_id');
      if (!externalSpanIdColumn) {
        continue;
      }

      let rowIndex = arrowFindUtf8(externalSpanIdColumn, requestedView);
      while (rowIndex !== -1) {
        const spanRef = getSpanRefForChunkSpanTableRow(chunk, rowIndex);
        if (spanRef != null) {
          selectedSpanRefs.push(spanRef);
        }
        rowIndex = arrowFindUtf8(externalSpanIdColumn, requestedView, rowIndex + 1);
      }
    }
  }
  return selectedSpanRefs;
}

/**
 * Converts one published chunk span-table row into its runtime span ref.
 */
function getSpanRefForChunkSpanTableRow(
  chunk: Readonly<ArrowTraceChunk>,
  tableRowIndex: number,
): SpanRef | null {
  if (tableRowIndex < 0 || tableRowIndex >= chunk.spanTable.numRows) {
    return null;
  }
  return encodeSpanRef(chunk.chunkIndex, tableRowIndex);
}

/**
 * Group matching chunk descriptors by family while preserving deterministic policy order.
 */
function buildDescriptorFamilies<TDescriptor extends TraceChunkDescriptor>(
  descriptors: readonly TDescriptor[],
): Map<string, TDescriptor[]> {
  const descriptorsByFamily = new Map<string, TDescriptor[]>();
  descriptors.forEach((descriptor) => {
    const familyDescriptors = descriptorsByFamily.get(descriptor.familyKey);
    if (familyDescriptors) {
      familyDescriptors.push(descriptor);
      return;
    }
    descriptorsByFamily.set(descriptor.familyKey, [descriptor]);
  });
  return descriptorsByFamily;
}

/**
 * Return whether one descriptor overlaps one inclusive UTC millisecond selection window.
 */
function doesTraceChunkDescriptorOverlapWindow(
  descriptor: TraceChunkDescriptor,
  window: TraceChunkSelectionWindow,
): boolean {
  return descriptor.endTimeMs >= window.startTimeMs && descriptor.startTimeMs <= window.endTimeMs;
}

/**
 * Compare descriptors in deterministic chronological order.
 */
function compareTraceChunkDescriptors(
  left: TraceChunkDescriptor,
  right: TraceChunkDescriptor,
): number {
  return (
    left.sortStartTimeMs - right.sortStartTimeMs ||
    left.sortEndTimeMs - right.sortEndTimeMs ||
    left.familyKey.localeCompare(right.familyKey) ||
    left.chunkKey.localeCompare(right.chunkKey)
  );
}

/**
 * Compare descriptor trailing edges while trimming the latest visible chunks first.
 */
function compareTraceChunkDescriptorEnds(
  left: TraceChunkDescriptor,
  right: TraceChunkDescriptor,
): number {
  return left.sortEndTimeMs - right.sortEndTimeMs || left.sortStartTimeMs - right.sortStartTimeMs;
}

/**
 * Sum advertised span counts across one descriptor list.
 */
function sumAdvertisedSpanCounts(descriptors: readonly TraceChunkDescriptor[]): number {
  return descriptors.reduce(
    (spanCount, descriptor) => spanCount + descriptor.advertisedSpanCount,
    0,
  );
}

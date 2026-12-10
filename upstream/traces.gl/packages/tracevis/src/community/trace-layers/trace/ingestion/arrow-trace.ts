import * as arrow from 'apache-arrow';

import { arrowFindUtf8, makeUtf8StringView } from '../../../infovis-layers/utils/utf8-string-view';
import {
  buildArrowTraceEventTableFromColumns as buildArrowTraceEventTableFromColumnsInternal,
  buildArrowTraceEventTableFromRows as buildArrowTraceEventTableFromRowsInternal,
} from '../trace-graph/trace-event-table';
import {
  encodeChunkRef,
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
  getProcessRefIndex,
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
  isSpanRef,
  TraceIdEncoder,
} from '../trace-graph/trace-id-encoder';
import { getTraceSpanUserDataSource } from '../trace-graph/trace-span-user-data-fields';
import {
  isTraceSpanTimingEligibleForTimeExtents,
  isTraceSpanTimingTimestampEligibleForTimeExtents,
} from '../trace-time-extents';
import { serializeArrowTraceJson } from './arrow-trace-json';
import {
  encodeTraceDependencyKeywordFlags,
  encodeTraceDependencyWaitModeCode,
} from './trace-dependency-arrow-fields';
import {
  decodeTraceSpanTimingStatusCode,
  encodeTraceSpanTimingStatusCode,
} from './trace-span-timing-status-code';

import type { TraceChunkData } from '../trace-chunk-data';
import type {
  ArrowTraceEventTable,
  TraceEventArrowColumns,
  TraceEventArrowRow,
} from '../trace-graph/trace-event-table';
import type { ChunkRef, ProcessRef, ThreadRef } from '../trace-graph/trace-id-encoder';
import type {
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpoint,
  TraceCrossProcessEndpointId,
  TraceProcess,
  TraceProcessId,
  TraceSameProcessDependency,
  TraceSpan,
  TraceSpanAttributePath,
  TraceSpanId,
  TraceSpanTiming,
} from '../trace-graph/trace-types';
import type {
  JSONTrace,
  JSONTraceProcess,
  JSONTraceSameProcessDependency,
  JSONTraceSpan,
  MaterializedJSONTrace,
} from './json-trace';

export type {
  ArrowTraceEventTable,
  TraceEventArrowColumns,
  TraceEventArrowRow,
} from '../trace-graph/trace-event-table';

/**
 * Metadata-only Arrow process record.
 *
 * Canonical span storage lives in dataset chunks;
 * block-id lookup is a compatibility boundary.
 */
export type ArrowTraceProcessMetadata = Pick<
  TraceProcess,
  | 'type'
  | 'processId'
  | 'name'
  | 'tags'
  | 'rankNum'
  | 'processOrder'
  | 'stepNum'
  | 'threads'
  | 'threadMap'
  | 'instants'
  | 'instantMap'
  | 'threadInstantMap'
  | 'counters'
  | 'counterMap'
  | 'threadCounterMap'
  | 'remoteDependencies'
  | 'userData'
> & {
  /**
   * Legacy compatibility same-process dependencies. Arrow-backed runtime code should read
   * `sameProcessDependencyTableMap` instead of requiring this object array.
   */
  sameProcessDependencies?: TraceSameProcessDependency[];
};

/**
 * Apache Arrow schema describing one hot-path process-local span table stored within a
 * canonical dataset chunks.
 *
 * This table intentionally keeps only the scalar fields needed by filtering, visible-index
 * construction, and layout. Richer compatibility/display payloads live in the optional
 * row-aligned sidecar map.
 */
export type ArrowTraceSpanTable = arrow.Table<{
  /**
   * Canonical runtime process ref owning this span row.
   *
   * Runtime refs are safe JavaScript integers, so Float64 preserves every value exactly while
   * exposing a number-native Arrow buffer to layout and render hot paths.
   */
  process_ref: arrow.Float64;
  /**
   * Canonical runtime thread ref owning this span row.
   *
   * Runtime refs are safe JavaScript integers, so Float64 preserves every value exactly while
   * exposing a number-native Arrow buffer to layout and render hot paths.
   */
  thread_ref: arrow.Float64;
  /** Stable legacy block identifier for this span. */
  span_id: arrow.Utf8;
  /** Optional stable external span identifier for URL/deeplink identity. */
  external_span_id: arrow.Utf8;
  /** Owning thread identifier, optionally dictionary encoded when many rows share an owner. */
  thread_id: arrow.Utf8 | arrow.Dictionary<arrow.Utf8>;
  /** Span display name, optionally dictionary encoded when names repeat across many rows. */
  name: arrow.Utf8 | arrow.Dictionary<arrow.Utf8>;
  /** Optional span source label used by filters and span inspection surfaces. */
  source: arrow.Utf8;
  /** Primary timing key, optionally dictionary encoded when most rows share the same timing. */
  primary_timing_key: arrow.Utf8 | arrow.Dictionary<arrow.Utf8>;
  /** Compact completion status for the primary timing projection. */
  status_code: arrow.Uint8;
  /** Primary timing start in milliseconds. */
  start_time_ms: arrow.Float64;
  /** Primary timing end in milliseconds. */
  end_time_ms: arrow.Float64;
  /** Primary timing duration in milliseconds. */
  duration_ms: arrow.Float64;
  /** Optional thread-relative top edge used by manual span layout. */
  layout_top_y: arrow.Float64;
  /** Optional rendered height used by manual span layout. */
  layout_height: arrow.Float64;
}>;

/**
 * Apache Arrow schema for a lightweight process-local span index.
 *
 * Full span scalar/string data is owned by {@link ArrowTraceChunk.spanTable}. This table only keeps
 * process-local row order plus layout columns that need geometry-row alignment. Rows are sorted by
 * ascending `span_ref`; accessors depend on that invariant for binary-search lookup from a
 * chunk-local `SpanRef` back to this process-local row.
 */
export type TraceProcessSpanRefTable = arrow.Table<{
  /** Stable encoded span ref for the process-local row, sorted ascending within the table. */
  span_ref: arrow.Float64;
  /** Optional thread-relative top edge used by manual span layout. */
  layout_top_y: arrow.Float64;
  /** Optional rendered height used by manual span layout. */
  layout_height: arrow.Float64;
}>;

/**
 * Options for building process-local SpanRef index tables from chunk-backed span storage.
 */
export type BuildTraceProcessSpanRefTablesOptions = {
  /** Canonical process ids indexed by packed process/chunk slot. */
  processIdsByIndex?: readonly TraceProcessId[];
  /** Optional active span refs into chunks; when omitted, every published chunk row is indexed. */
  spanRefs?: readonly SpanRef[];
};

/**
 * Apache Arrow schema describing one row-aligned process-local span sidecar table stored within an
 * canonical dataset chunks.
 *
 * This table is reserved for generic trace-graph-compatible scalar/list metadata. It intentionally
 * avoids nested endpoint payloads such as `List<Struct<...>>`; structured endpoint payloads remain
 * in compatibility JS sidecars until a normalized endpoint table model is designed.
 */
type ArrowTraceSpanSidecarTableTypeMap = arrow.TypeMap & {
  /** Keyword labels shown in cards, search, and filters. */
  keywords: arrow.List<arrow.Utf8>;
  /** Optional unresolved cross-process endpoint id. */
  crossProcessEndpointId: arrow.Utf8;
  /** Optional JSON-serialized user-data payload. */
  userDataJson: arrow.Utf8;
  /** Arrow-native non-primary timing projections keyed by timing name. */
  timings?: arrow.Struct<arrow.TypeMap>;
  /** Compatibility-only legacy JSON timing maps read from older Arrow payloads. */
  timingsJson?: arrow.Utf8;
};

/** Row-aligned Arrow sidecar storage for compatibility/detail span fields. */
export type ArrowTraceSpanSidecarTable = arrow.Table<ArrowTraceSpanSidecarTableTypeMap>;

type ArrowTraceSameProcessDependencyTableTypeMap = arrow.TypeMap & {
  /** Canonical runtime source span ref for the dependency edge. */
  startSpanRef: arrow.Float64;
  /** Canonical runtime destination span ref for the dependency edge. */
  endSpanRef: arrow.Float64;
  /** Compact closed-domain wait-mode discriminator used by hot geometry. */
  waitModeCode: arrow.Uint8;
  /** Whether the dependency is bidirectional. */
  bidirectional: arrow.Bool;
  /** Wait duration in milliseconds. */
  waitTimeMs: arrow.Float64;
  /** Keyword labels attached to the dependency source block. */
  keywords: arrow.List<arrow.Utf8>;
  /** Compact hot predicates for parent and submit keyword reads. */
  keywordFlags: arrow.Uint8;
  /** Optional JSON-serialized app-owned dependency payload. */
  userDataJson?: arrow.Utf8;
};

/**
 * Apache Arrow schema describing one hot-path same-process dependency table stored within an
 * canonical dataset chunks.
 *
 * Ref-native tables may omit compatibility `dependencyId`, `startSpanId`, and `endSpanId` Utf8
 * columns; accessors derive those strings lazily from refs when callers still need them.
 */
export type ArrowTraceSameProcessDependencyTable =
  arrow.Table<ArrowTraceSameProcessDependencyTableTypeMap>;

/**
 * Graph-local storage chunk for row-backed trace tables.
 */
export type ArrowTraceChunk = {
  /** Stable graph-local chunk index encoded into row-backed refs. */
  readonly chunkIndex: number;
  /** Typed runtime reference for this loaded storage chunk. */
  readonly chunkRef: ChunkRef;
  /** App-owned stable key for this storage chunk. */
  readonly chunkKey: string;
  /** Owning process refs represented by rows in this chunk. */
  readonly processRefs: readonly ProcessRef[];
  /** Compatibility owning process id when this chunk is process-scoped. */
  readonly processId?: TraceProcessId | null;
  /** Canonical process-local Arrow span table for this chunk. */
  readonly spanTable: ArrowTraceSpanTable;
  /** Resolved same-process Arrow dependency table owned by this storage chunk. */
  readonly resolvedSameProcessDependencyTable: ArrowTraceSameProcessDependencyTable;
  /** Optional row-aligned Arrow sidecar table for this chunk. */
  readonly spanSidecarTable?: ArrowTraceSpanSidecarTable;
};

/**
 * Returns the number of published span rows represented by one canonical chunk.
 */
export function getArrowTraceChunkSpanRowCount(chunk: Readonly<ArrowTraceChunk>): number {
  const batches = chunk.spanTable.batches;
  if (batches.length === 1) {
    return batches[0]!.data.length;
  }

  let rowCount = 0;
  for (const batch of batches) {
    rowCount += batch.data.length;
  }
  return rowCount;
}

/**
 * Returns the stable span-ref row index for one published chunk-row ordinal.
 */
export function getArrowTraceChunkSpanRefRowIndex(
  chunk: Readonly<ArrowTraceChunk>,
  chunkRowOrdinal: number,
): number | null {
  if (chunkRowOrdinal < 0 || chunkRowOrdinal >= getArrowTraceChunkSpanRowCount(chunk)) {
    return null;
  }
  return chunkRowOrdinal;
}

/**
 * Returns the Arrow span-table row index for one published chunk-row ordinal.
 */
export function getArrowTraceChunkSpanTableRowIndexAt(
  chunk: Readonly<ArrowTraceChunk>,
  chunkRowOrdinal: number,
): number | null {
  if (chunkRowOrdinal < 0 || chunkRowOrdinal >= getArrowTraceChunkSpanRowCount(chunk)) {
    return null;
  }
  return chunkRowOrdinal;
}

/**
 * Resolves one stable span-ref row index into the backing Arrow span-table row index.
 */
export function getArrowTraceChunkSpanTableRowIndex(
  chunk: Readonly<ArrowTraceChunk>,
  spanRefRowIndex: number,
): number | null {
  return spanRefRowIndex >= 0 && spanRefRowIndex < getArrowTraceChunkSpanRowCount(chunk)
    ? spanRefRowIndex
    : null;
}

/**
 * Resolve one chunk by its stable chunk index without assuming dense array slots.
 */
export function findArrowTraceChunkByIndex(
  chunks: readonly ArrowTraceChunk[],
  chunkIndex: number,
): ArrowTraceChunk | null {
  let lowerBound = 0;
  let upperBound = chunks.length - 1;

  while (lowerBound <= upperBound) {
    const middleIndex = lowerBound + Math.floor((upperBound - lowerBound) / 2);
    const middleChunk = chunks[middleIndex];
    if (!middleChunk) {
      return null;
    }
    if (middleChunk.chunkIndex === chunkIndex) {
      return middleChunk;
    }
    if (middleChunk.chunkIndex < chunkIndex) {
      lowerBound = middleIndex + 1;
      continue;
    }
    upperBound = middleIndex - 1;
  }

  return null;
}

/**
 * Apache Arrow schema describing the graph-global cross-process dependency table stored within an
 * canonical datasets.
 */
export type ArrowTraceCrossProcessDependencyTable = arrow.Table<{
  /** Stable dependency identifier. */
  dependencyId: arrow.Utf8;
  /** Stable unresolved endpoint identifier. */
  endpointId: arrow.Utf8;
  /** Rank number where the dependency begins. */
  startRankNum: arrow.Int32;
  /** Rank number where the dependency ends. */
  endRankNum: arrow.Int32;
  /** Canonical runtime source span ref for the dependency edge. */
  startSpanRef: arrow.Float64;
  /** Visible source span block id for the dependency edge. */
  startSpanId: arrow.Utf8;
  /** Canonical runtime destination span ref for the dependency edge. */
  endSpanRef: arrow.Float64;
  /** Visible destination span block id for the dependency edge. */
  endSpanId: arrow.Utf8;
  /** Wait-mode discriminator used by geometry and cards. */
  waitMode: arrow.Utf8;
  /** Whether the dependency is bidirectional. */
  bidirectional: arrow.Bool;
  /** Cross-rank topology label. */
  topology: arrow.Utf8;
  /** Wait duration in milliseconds. */
  waitTimeMs: arrow.Float64;
  /** Whether the dependency is currently waiting. */
  waiting: arrow.Bool;
  /** Whether the wait is still unfinished. */
  waitNotFinished: arrow.Bool;
  /** Keyword labels attached to the dependency. */
  keywords: arrow.List<arrow.Utf8>;
  /** Whether the dependency carries the parent keyword. */
  hasParentKeyword: arrow.Bool;
  /** Optional JSON-serialized app-owned dependency payload. */
  userDataJson?: arrow.Utf8;
}>;

/**
 * Row-aligned compatibility endpoint payload kept outside the hot Arrow table.
 */
export type TraceSpanArrowSidecarEndpoint = {
  /** Stable unresolved endpoint identifier. */
  endpointId: TraceCrossProcessEndpointId;
  /** Span block id currently associated with the unresolved endpoint. */
  spanId: TraceSpanId;
  /** Rank number where the dependency begins. */
  startRankNum: number;
  /** Rank number where the dependency ends. */
  endRankNum: number;
  /** Wait duration in milliseconds. */
  waitTimeMs: number;
  /** Whether the endpoint is currently waiting. */
  waiting: boolean;
  /** Whether the wait is still unfinished. */
  waitNotFinished: boolean;
  /** Deserialized endpoint user data payload. */
  userData?: Record<string, unknown>;
};

/** Row-aligned display fields actually persisted into the canonical Arrow sidecar table. */
export type TraceSpanArrowPersistedSidecarRow = {
  /** Primary timing key already stored in the hot span table. */
  primaryTimingKey?: string;
  /** Full timing projections keyed by timing source. */
  timings?: Record<string, TraceSpanTiming>;
  /** Compatibility user data payload. */
  userData?: Record<string, unknown>;
  /** Keyword labels shown in cards, search, and filters. */
  keywords: string[];
  /** Optional unresolved cross-rank endpoint id. */
  crossProcessEndpointId: TraceCrossProcessEndpointId | null;
};

/** Row-aligned compatibility payload with additional ingestion-only dependency ownership. */
export type TraceSpanArrowSidecarRow = TraceSpanArrowPersistedSidecarRow & {
  /** Ingestion-only dependency identifiers touching the span before Arrow adjacency is built. */
  sameProcessDependencyIds: string[];
  /** Ingestion-only dependency row indexes where this span is the dependency destination. */
  incomingSameProcessDependencyRowIndexes: number[];
  /** Ingestion-only dependency row indexes where this span is the dependency source. */
  outgoingSameProcessDependencyRowIndexes: number[];
  /** Ingestion-only compact same-process refs where this span is the dependency destination. */
  incomingSameProcessDependencyRefs?: number[];
  /** Ingestion-only compact same-process refs where this span is the dependency source. */
  outgoingSameProcessDependencyRefs?: number[];
  /** Ingestion-only compact cross-process refs where this span is the dependency destination. */
  incomingCrossProcessDependencyRefs?: number[];
  /** Ingestion-only compact cross-process refs where this span is the dependency source. */
  outgoingCrossProcessDependencyRefs?: number[];
  /** Structured unresolved cross-rank endpoints attached to the span. */
  crossProcessDependencyEndpoints: TraceSpanArrowSidecarEndpoint[];
};

/** Existing span fields consumed directly by persisted sidecar columns. */
type TraceSpanArrowSidecarSource = Omit<TraceSpanArrowPersistedSidecarRow, 'keywords'> & {
  /** Optional source keywords, normalized only when building their final Arrow column. */
  readonly keywords?: string[];
};

/**
 * Row-aligned Arrow sidecar tables keyed by process id.
 */
export type ArrowTraceSpanSidecarTableMap = Readonly<
  Record<TraceProcessId, ArrowTraceSpanSidecarTable>
>;

/**
 * Sparse unresolved cross-rank endpoints keyed by exact owning span ref.
 */
export type TraceCrossProcessEndpointsBySpanRef = ReadonlyMap<
  SpanRef,
  readonly TraceCrossProcessEndpoint[]
>;

/**
 * Serialized Arrow row used to populate a {@link ArrowTraceSpanTable}.
 */
export type TraceSpanArrowRow = {
  /** Canonical runtime process ref owning this span row. */
  process_ref?: number | null;
  /** Canonical runtime thread ref owning this span row. */
  thread_ref?: number | null;
  /** Stable legacy block identifier for this span. */
  span_id: string;
  /** Optional stable external span identifier for URL/deeplink identity. */
  external_span_id?: string | null;
  /** Owning thread identifier. */
  thread_id: string;
  /** Span display name. */
  name: string;
  /** Optional span source label used by filters and span inspection surfaces. */
  source?: string | null;
  /** Primary timing key selected for the span. */
  primary_timing_key: string;
  /** Completion status for the primary timing projection. */
  status: TraceSpanTiming['status'];
  /** Primary timing start in milliseconds. */
  start_time_ms: number;
  /** Primary timing end in milliseconds. */
  end_time_ms: number;
  /** Primary timing duration in milliseconds. */
  duration_ms: number;
  /** Optional thread-relative top edge used by manual span layout. */
  layout_top_y?: number | null;
  /** Optional rendered height used by manual span layout. */
  layout_height?: number | null;
};

/**
 * Column-oriented Arrow span payload used to build one {@link ArrowTraceSpanTable}.
 */
export type TraceSpanArrowColumns = {
  /** Canonical runtime process refs owning span rows, optionally already in borrowed Float64 form. */
  process_ref?: Array<number | null> | Float64Array;
  /** Canonical runtime thread refs owning span rows, optionally already in borrowed Float64 form. */
  thread_ref?: Array<number | null> | Float64Array;
  /** Stable legacy block identifiers in process-local row order. */
  span_id: string[];
  /** Optional stable external span identifiers in process-local row order. */
  external_span_id?: Array<string | null>;
  /** Owning thread identifiers in process-local row order. */
  thread_id: string[];
  /** Span display names. */
  name: string[];
  /** Optional span source labels in process-local row order. */
  source?: Array<string | null>;
  /** Primary timing key selected for each span. */
  primary_timing_key: string[];
  /** Completion status for the primary timing projection. */
  status: Array<TraceSpanTiming['status']>;
  /** Primary timing start in milliseconds. */
  start_time_ms: number[];
  /** Primary timing end in milliseconds. */
  end_time_ms: number[];
  /** Primary timing duration in milliseconds. */
  duration_ms: number[];
  /** Optional thread-relative top edges used by manual span layout. */
  layout_top_y?: Array<number | null>;
  /** Optional rendered heights used by manual span layout. */
  layout_height?: Array<number | null>;
};

/** Mutable row-builder span columns whose owner refs have not yet become Arrow buffers. */
type MutableTraceSpanArrowColumns = Omit<TraceSpanArrowColumns, 'process_ref' | 'thread_ref'> & {
  /** Mutable canonical runtime process refs appended while lowering row payloads. */
  process_ref: Array<number | null>;
  /** Mutable canonical runtime thread refs appended while lowering row payloads. */
  thread_ref: Array<number | null>;
};

/** Options for adding declared primitive attribute columns to one span table. */
export type BuildArrowTraceSpanTableOptions = {
  /** Declared tuple paths to project from source rows into optional Arrow columns. */
  declaredSpanAttributePaths?: readonly TraceSpanAttributePath[];
  /** Row-aligned attribute sources used only for declared path projection. */
  spanAttributeRows?: readonly (Record<string, unknown> | undefined)[];
  /** Optional direct row reader that projects declared attributes without materializing sources. */
  readSpanAttributeValue?: (rowIndex: number, path: TraceSpanAttributePath) => unknown;
};

/**
 * Column-oriented Arrow span sidecar payload used to build one {@link ArrowTraceSpanSidecarTable}.
 */
export type TraceSpanArrowSidecarColumns = {
  /** Number of row-aligned span sidecar rows represented by these columns. */
  rowCount: number;
  /** Keyword labels for each span. */
  keywords?: Array<readonly string[]>;
  /** Optional unresolved cross-rank endpoint ids for each span. */
  crossProcessEndpointId?: Array<TraceCrossProcessEndpointId | string | null>;
  /** Optional JSON-serialized user-data payloads for each span. */
  userDataJson?: Array<string | null>;
  /** Optional Arrow-native non-primary timing projections keyed by timing name. */
  timings?: Readonly<Record<string, TraceSpanArrowTimingProjectionColumns>>;
  /** Compatibility-only legacy JSON timing maps read from older Arrow payloads. */
  timingsJson?: Array<string | null>;
};

/** Columnar values for one Arrow-native secondary timing projection. */
export type TraceSpanArrowTimingProjectionColumns = {
  /** Compact completion-status codes aligned with sidecar rows. */
  statusCode: Array<number | null>;
  /** Timing start values in milliseconds aligned with sidecar rows. */
  startTimeMs: Array<number | null>;
  /** Timing end values in milliseconds aligned with sidecar rows. */
  endTimeMs: Array<number | null>;
  /** Timing duration values in milliseconds aligned with sidecar rows. */
  durationMs: Array<number | null>;
};

/**
 * Column-oriented same-process dependency payload used to build one
 * {@link ArrowTraceSameProcessDependencyTable}.
 */
export type TraceSameProcessDependencyArrowColumns = {
  /** Optional stable dependency identifiers in same-process dependency row order. */
  dependencyId?: string[];
  /** Dependency source span refs. */
  startSpanRef?: Array<number | null>;
  /** Optional dependency source block ids. */
  startSpanId?: string[];
  /** Dependency destination span refs. */
  endSpanRef?: Array<number | null>;
  /** Optional dependency destination block ids. */
  endSpanId?: string[];
  /** Wait-mode discriminator used by geometry and cards. */
  waitMode: TraceSameProcessDependency['waitMode'][];
  /** Whether each dependency is bidirectional. */
  bidirectional: boolean[];
  /** Wait durations in milliseconds. */
  waitTimeMs: number[];
  /** Keyword labels attached to each dependency. */
  keywords?: Array<readonly string[]>;
  /** Whether each dependency has the parent keyword. */
  hasParentKeyword: boolean[];
  /** Optional JSON-serialized app-owned payloads. */
  userDataJson?: Array<string | null>;
};

/** Compact columns for process-local parent edges with canonical constant dependency fields. */
export type TraceParentDependencyArrowColumns = {
  /** Stable parent dependency identifiers in canonical selected-row order. */
  readonly dependencyId: string[];
  /** Canonical source span refs aligned with parent dependency rows. */
  readonly startSpanRef: number[];
  /** Stable source span identifiers aligned with parent dependency rows. */
  readonly startSpanId: string[];
  /** Canonical destination span refs aligned with parent dependency rows. */
  readonly endSpanRef: number[];
  /** Stable destination span identifiers aligned with parent dependency rows. */
  readonly endSpanId: string[];
  /** Source-owned wait modes aligned with parent dependency rows. */
  readonly waitMode: TraceSameProcessDependency['waitMode'][];
  /** Logical parent-start-to-child-start wait durations in milliseconds. */
  readonly waitTimeMs: number[];
  /** JSON-serialized parent endpoint metadata aligned with dependency rows. */
  readonly userDataJson: string[];
};

type TraceSpanArrowVectorOverrides = {
  /** Optional prebuilt non-null span-id vector that can replace staged identifier strings. */
  spanId?: arrow.Vector<arrow.Utf8>;
  /** Optional prebuilt display-name vector, including dictionary-encoded repeated names. */
  name?: arrow.Vector<arrow.Utf8 | arrow.Dictionary<arrow.Utf8>>;
  /** Optional prebuilt thread-id vector, including dictionary-encoded string storage. */
  threadId?: arrow.Vector<arrow.Utf8 | arrow.Dictionary<arrow.Utf8>>;
  /** Optional prebuilt primary-timing-key vector, including dictionary-encoded string storage. */
  primaryTimingKey?: arrow.Vector<arrow.Utf8 | arrow.Dictionary<arrow.Utf8>>;
  /** Optional prebuilt compact timing-status vector aligned with the span rows. */
  statusCode?: arrow.Vector<arrow.Uint8>;
};

/** Optional caller-owned Arrow vectors that already align with span-sidecar row order. */
type TraceSpanArrowSidecarVectorOverrides = {
  /** Optional prebuilt nullable user-data vector to borrow without staging string rows. */
  readonly userDataJson?: arrow.Vector<arrow.Utf8>;
};

/** JSON-safe or indexed process source lowered directly into parser-local Arrow chunks. */
type TraceProcessChunkSource = JSONTraceProcess | TraceProcess;

/** Options for projecting declared primitive attributes into parser-local span chunks. */
export type BuildTraceChunkDataOptions = {
  /** Declared primitive span attribute paths carried by the emitted span tables. */
  readonly declaredSpanAttributePaths?: readonly TraceSpanAttributePath[];
  /**
   * Whether to retain serialized compatibility user data in row-aligned span sidecars.
   *
   * Defaults to true. Callers that already project every required display attribute into
   * declared Arrow columns can disable this expensive compatibility payload for large traces.
   */
  readonly retainSpanUserDataJson?: boolean;
};

/**
 * Convert a plain or materialized {@link JSONTrace} into parser-local chunk payloads.
 */
export function buildTraceChunkDataFromJSONTrace(
  traceGraph: Readonly<JSONTrace> | Readonly<MaterializedJSONTrace>,
  options: BuildTraceChunkDataOptions = {},
): TraceChunkData[] {
  return buildTraceChunkDataFromTraceProcesses(traceGraph.processes, options);
}

/**
 * Convert JSON-safe or normalized compatibility processes into parser-local chunk payloads.
 *
 * This narrow static-ingestion boundary preserves process-local Arrow table identity inside each
 * returned chunk without first constructing a legacy indexed graph or materialized span objects.
 */
export function buildTraceChunkDataFromTraceProcesses(
  traceProcesses: ReadonlyArray<TraceProcessChunkSource>,
  options: BuildTraceChunkDataOptions = {},
): TraceChunkData[] {
  const processes = traceProcesses.map(toArrowTraceProcessMetadata);
  const traceIdEncoder = new TraceIdEncoder(
    traceProcesses.map((process) => process.processId as TraceProcessId),
  );
  const spanTableMap = buildTraceSpanTablesByProcessId(traceProcesses, options);
  const sourceSameProcessDependencyTableMap =
    buildSameProcessDependencyTablesByProcessId(traceProcesses);
  const spanSidecarTableMap = buildTraceSpanSidecarTablesByProcessId(traceProcesses, {
    retainSpanUserDataJson: options.retainSpanUserDataJson,
  });
  const sourceChunks = buildArrowTraceChunks({
    processes,
    processIdsByIndex: traceIdEncoder.getProcessIdsByIndex(),
    spanTableMap,
    sameProcessDependencyTableMap: sourceSameProcessDependencyTableMap,
    spanSidecarTableMap,
  });
  const dependencyEndpointSpanRefLookup = buildArrowTraceDependencyEndpointSpanRefLookup({
    chunks: sourceChunks,
    processIdsByIndex: traceIdEncoder.getProcessIdsByIndex(),
    processes,
  });
  const sameProcessDependencyTableMap = canonicalizeArrowTraceSameProcessDependencyTableMap({
    dependencyEndpointSpanRefLookup,
    processIdsByIndex: traceIdEncoder.getProcessIdsByIndex(),
    sameProcessDependencyTableMap: sourceSameProcessDependencyTableMap,
  });

  return traceProcesses.map((process, processIndex) => {
    const processId = process.processId as TraceProcessId;
    const processMetadata = processes[processIndex];
    const spanTable = spanTableMap[processId];
    const spanSidecarTable = spanSidecarTableMap[processId];
    const resolvedSameProcessDependencyTable = sameProcessDependencyTableMap[processId];
    if (!processMetadata || !spanTable || !resolvedSameProcessDependencyTable) {
      throw new Error(`Missing trace chunk tables for process ${processId}`);
    }
    return {
      type: 'trace-chunk-data',
      chunkKey: processId,
      processes: [stripArrowTraceProcessDependencyMetadata(processMetadata)],
      processId,
      spanTable,
      resolvedSameProcessDependencyTable,
      spanSidecarTable,
      crossProcessEndpointsByEndpointId: buildTraceChunkCrossProcessEndpointsByEndpointId(
        process,
        traceIdEncoder,
      ),
      diagnostics: buildTraceChunkDataDiagnostics(spanTable, spanSidecarTable),
      refState: 'parser-local',
    } satisfies TraceChunkData;
  });
}

/**
 * Build parser-local unresolved endpoint groups for one process-scoped chunk.
 *
 * Project only core endpoint fields while assigning the owning parser-local `SpanRef`.
 * This keeps later store finalization and dataset assembly ref-native without opening span rows
 * again. Application-owned `userData` is retained by identity rather than copied or interpreted.
 */
function buildTraceChunkCrossProcessEndpointsByEndpointId(
  process: Pick<TraceProcessChunkSource, 'processId' | 'spans'>,
  traceIdEncoder: TraceIdEncoder,
): Readonly<Record<TraceCrossProcessEndpointId, readonly TraceCrossProcessEndpoint[]>> | undefined {
  const endpointGroups = {} as Record<TraceCrossProcessEndpointId, TraceCrossProcessEndpoint[]>;
  const processId = process.processId as TraceProcessId;
  for (const [rowIndex, span] of (process.spans ?? []).entries()) {
    const crossProcessDependencyEndpoints = span.crossProcessDependencyEndpoints ?? [];
    if (crossProcessDependencyEndpoints.length === 0) {
      continue;
    }
    const spanRef = traceIdEncoder.getSpanRef(processId, rowIndex);
    for (const endpoint of crossProcessDependencyEndpoints) {
      const endpoints = endpointGroups[endpoint.endpointId] ?? [];
      endpoints.push({
        type: 'cross-process-dependency-endpoint',
        endpointId: endpoint.endpointId,
        spanId: endpoint.spanId,
        spanRef,
        startRankNum: endpoint.startRankNum,
        endRankNum: endpoint.endRankNum,
        waitTimeMs: endpoint.waitTimeMs,
        waiting: endpoint.waiting,
        waitNotFinished: endpoint.waitNotFinished,
        userData: endpoint.userData,
      });
      endpointGroups[endpoint.endpointId] = endpoints;
    }
  }
  return Object.keys(endpointGroups).length === 0 ? undefined : endpointGroups;
}

/**
 * Build parser-local diagnostics for one normalized span table.
 */
function buildTraceChunkDataDiagnostics(
  spanTable: ArrowTraceSpanTable,
  spanSidecarTable?: ArrowTraceSpanSidecarTable,
): TraceChunkData['diagnostics'] {
  const summary = computeArrowTraceSpanTableDiagnostics(spanTable, spanSidecarTable);
  return {
    rowCount: spanTable.numRows,
    notStartedSpanCount: summary.notStartedSpanCount,
    unfinishedSpanCount: summary.unfinishedSpanCount,
    invalidRecordCount: 0,
    minTimeMs: summary.minTimeMs,
    maxTimeMs: summary.maxTimeMs,
    warningCounters: {},
  };
}

/**
 * Compute primary status counts and all finite timing bounds for one chunk-local span table.
 *
 * Primary and native sidecar timing projections contribute to the envelope without reopening
 * source span objects. Unfinished timings without a later finite end contribute at least one
 * millisecond past their start, while not-started timings stay excluded from timing bounds.
 */
function computeArrowTraceSpanTableDiagnostics(
  spanTable: ArrowTraceSpanTable,
  spanSidecarTable?: ArrowTraceSpanSidecarTable,
): {
  /** Number of canonical not-started rows. */
  readonly notStartedSpanCount: number;
  /** Number of canonical unfinished rows. */
  readonly unfinishedSpanCount: number;
  /** Earliest finite canonical timing bound, when one exists. */
  readonly minTimeMs: number | null;
  /** Latest finite canonical timing bound, when one exists. */
  readonly maxTimeMs: number | null;
} {
  const startTimeColumn = getColumn<number>(spanTable, 'start_time_ms');
  const endTimeColumn = getColumn<number>(spanTable, 'end_time_ms');
  const statusCodeColumn = getColumn<number>(spanTable, 'status_code');
  const timingsColumn = spanSidecarTable?.getChild('timings') as
    arrow.Vector<arrow.Struct<arrow.TypeMap>> | null | undefined;
  const secondaryTimingColumns =
    timingsColumn?.type.children.flatMap((_, timingFieldIndex) => {
      const timingColumn = timingsColumn.getChildAt(timingFieldIndex) as
        arrow.Vector<arrow.Struct<arrow.TypeMap>> | null | undefined;
      if (!timingColumn) {
        return [];
      }

      const statusFieldIndex = timingColumn.type.children.findIndex(
        (field) => field.name === 'status_code',
      );
      const startFieldIndex = timingColumn.type.children.findIndex(
        (field) => field.name === 'start_time_ms',
      );
      const endFieldIndex = timingColumn.type.children.findIndex(
        (field) => field.name === 'end_time_ms',
      );
      if (statusFieldIndex < 0 || startFieldIndex < 0 || endFieldIndex < 0) {
        return [];
      }

      const statusCodeColumn = timingColumn.getChildAt(statusFieldIndex) as
        arrow.Vector<arrow.Uint8> | null | undefined;
      const startTimeColumn = timingColumn.getChildAt(startFieldIndex) as
        arrow.Vector<arrow.Float64> | null | undefined;
      const endTimeColumn = timingColumn.getChildAt(endFieldIndex) as
        arrow.Vector<arrow.Float64> | null | undefined;
      return statusCodeColumn && startTimeColumn && endTimeColumn
        ? [{ timingColumn, statusCodeColumn, startTimeColumn, endTimeColumn }]
        : [];
    }) ?? [];
  let minTimeMs = Number.POSITIVE_INFINITY;
  let finiteMaxTimeMs = Number.NEGATIVE_INFINITY;
  let unfinishedMaxTimeMs = Number.NEGATIVE_INFINITY;
  let notStartedSpanCount = 0;
  let unfinishedSpanCount = 0;

  /** Includes one eligible primary or secondary timing without materializing its Arrow row. */
  const includeTimingBounds = (
    status: TraceSpanTiming['status'] | null,
    startTimeMs: number | null,
    endTimeMs: number | null,
  ): void => {
    if (!status || !isTraceSpanTimingEligibleForTimeExtents({ status, startTimeMs })) {
      return;
    }
    const finiteStartTimeMs = startTimeMs as number;
    minTimeMs = Math.min(minTimeMs, finiteStartTimeMs);
    finiteMaxTimeMs = Math.max(finiteMaxTimeMs, finiteStartTimeMs);
    if (isTraceSpanTimingTimestampEligibleForTimeExtents(endTimeMs)) {
      minTimeMs = Math.min(minTimeMs, endTimeMs);
      finiteMaxTimeMs = Math.max(finiteMaxTimeMs, endTimeMs);
    }
    if (
      status === 'not-finished' &&
      (!isTraceSpanTimingTimestampEligibleForTimeExtents(endTimeMs) ||
        endTimeMs <= finiteStartTimeMs)
    ) {
      unfinishedMaxTimeMs = Math.max(unfinishedMaxTimeMs, finiteStartTimeMs + 1);
    }
  };

  for (let rowIndex = 0; rowIndex < spanTable.numRows; rowIndex += 1) {
    const status = decodeTraceSpanTimingStatusCode(statusCodeColumn?.get(rowIndex));
    if (status === 'not-started') {
      notStartedSpanCount += 1;
    } else if (status === 'not-finished') {
      unfinishedSpanCount += 1;
    }
    includeTimingBounds(
      status,
      startTimeColumn?.get(rowIndex) ?? null,
      endTimeColumn?.get(rowIndex) ?? null,
    );

    for (const secondaryTiming of secondaryTimingColumns) {
      if (!secondaryTiming.timingColumn.isValid(rowIndex)) {
        continue;
      }
      includeTimingBounds(
        decodeTraceSpanTimingStatusCode(secondaryTiming.statusCodeColumn.get(rowIndex)),
        secondaryTiming.startTimeColumn.get(rowIndex) ?? null,
        secondaryTiming.endTimeColumn.get(rowIndex) ?? null,
      );
    }
  }

  const maxTimeMs = Math.max(finiteMaxTimeMs, unfinishedMaxTimeMs);
  return {
    notStartedSpanCount,
    unfinishedSpanCount,
    minTimeMs: Number.isFinite(minTimeMs) ? minTimeMs : null,
    maxTimeMs: Number.isFinite(maxTimeMs) ? maxTimeMs : null,
  };
}

/**
 * Drops compatibility span containers while preparing lightweight Arrow process metadata.
 */
export function toArrowTraceProcessMetadata(
  process: Readonly<ArrowTraceProcessMetadata | TraceProcessChunkSource>,
): ArrowTraceProcessMetadata {
  const indexedProcess = 'threadMap' in process ? process : null;
  const threads = indexedProcess?.threads ?? [...(process.threads ?? [])];
  const instants = indexedProcess?.instants ?? [...(process.instants ?? [])];
  const counters = indexedProcess?.counters ?? [...(process.counters ?? [])];

  return {
    type: process.type,
    processId: process.processId,
    name: process.name,
    tags: process.tags,
    rankNum: process.rankNum,
    processOrder: process.processOrder,
    stepNum: process.stepNum,
    threads,
    threadMap:
      indexedProcess?.threadMap ??
      Object.fromEntries(threads.map((thread) => [thread.threadId, thread])),
    instants,
    instantMap:
      indexedProcess?.instantMap ??
      Object.fromEntries(instants.map((instant) => [instant.instantId, instant])),
    threadInstantMap: indexedProcess?.threadInstantMap ?? buildTraceProcessItemsByThread(instants),
    counters,
    counterMap:
      indexedProcess?.counterMap ??
      Object.fromEntries(counters.map((counter) => [counter.counterId, counter])),
    threadCounterMap: indexedProcess?.threadCounterMap ?? buildTraceProcessItemsByThread(counters),
    sameProcessDependencies: indexedProcess?.sameProcessDependencies,
    remoteDependencies: process.remoteDependencies ?? [],
    userData: process.userData,
  };
}

/**
 * Builds process-local SpanRef index tables from chunk-backed span storage.
 *
 * Rows are emitted in ascending `SpanRef` order by scanning chunks by `chunkIndex` and then their
 * chunk-local row order. The sorted `span_ref` column is the lookup invariant used by
 * `getTraceGraphProcessSpanRowIndex(...)`; optional process-local layout columns stay row-aligned
 * with it.
 */
export function buildTraceProcessSpanRefTables(
  chunks: readonly ArrowTraceChunk[],
  processes: readonly Pick<ArrowTraceProcessMetadata, 'processId'>[],
  options?: BuildTraceProcessSpanRefTablesOptions,
): Readonly<Record<TraceProcessId, TraceProcessSpanRefTable>> {
  const processIdsByIndex =
    options?.processIdsByIndex ?? processes.map((process) => process.processId as TraceProcessId);
  const sortedChunks = [...chunks].sort(compareArrowTraceChunksByIndex);
  const directProcessSpanTableMap =
    options?.spanRefs == null ? buildDirectTraceProcessSpanRefTables(sortedChunks) : {};
  const rowsByProcessId = new Map<TraceProcessId, TraceProcessSpanRefTableColumns>();
  for (const process of processes) {
    const processId = process.processId as TraceProcessId;
    if (!directProcessSpanTableMap[processId]) {
      rowsByProcessId.set(processId, createTraceProcessSpanRefColumns());
    }
  }

  if (options?.spanRefs != null) {
    appendSelectedTraceProcessSpanRefRows({
      chunks: sortedChunks,
      processIdsByIndex,
      rowsByProcessId,
      spanRefs: options.spanRefs,
    });
  } else {
    for (const chunk of sortedChunks) {
      if (chunk.processId != null && directProcessSpanTableMap[chunk.processId]) {
        continue;
      }
      const spanColumns = readTraceProcessSpanRefSourceColumns(chunk.spanTable);
      const spanRowCount = getArrowTraceChunkSpanRowCount(chunk);
      for (let chunkRowOrdinal = 0; chunkRowOrdinal < spanRowCount; chunkRowOrdinal += 1) {
        const tableRowIndex = getArrowTraceChunkSpanTableRowIndexAt(chunk, chunkRowOrdinal);
        const spanRefRowIndex = getArrowTraceChunkSpanRefRowIndex(chunk, chunkRowOrdinal);
        if (tableRowIndex == null || spanRefRowIndex == null) {
          continue;
        }
        appendTraceProcessSpanRefTableRow(
          chunk,
          processIdsByIndex,
          tableRowIndex,
          rowsByProcessId,
          spanColumns,
          encodeSpanRef(chunk.chunkIndex, spanRefRowIndex),
        );
      }
    }
  }

  return Object.fromEntries(
    processes.map(({ processId }) => {
      const typedProcessId = processId as TraceProcessId;
      return [
        typedProcessId,
        directProcessSpanTableMap[typedProcessId] ??
          buildTraceProcessSpanRefTableFromColumns(
            rowsByProcessId.get(typedProcessId) ?? createTraceProcessSpanRefColumns(),
          ),
      ];
    }),
  ) as Readonly<Record<TraceProcessId, TraceProcessSpanRefTable>>;
}

/** Visits only canonical selected refs when building bounded process-local span indexes. */
function appendSelectedTraceProcessSpanRefRows(params: {
  /** Borrowed finalized chunks sorted in canonical ascending chunk-ref order. */
  readonly chunks: readonly ArrowTraceChunk[];
  /** Canonical process ids indexed by their packed append-only owner refs. */
  readonly processIdsByIndex: readonly TraceProcessId[];
  /** Mutable process-local Arrow column builders owned by the active materialization. */
  readonly rowsByProcessId: Map<TraceProcessId, TraceProcessSpanRefTableColumns>;
  /** Requested canonical span refs, possibly unsorted or containing duplicate refs. */
  readonly spanRefs: readonly SpanRef[];
}): void {
  const spanRefs = getSortedTraceProcessSpanRefs(params.spanRefs);
  let previousSpanRef: SpanRef | null = null;
  let currentChunkIndex = -1;
  let currentChunk: ArrowTraceChunk | null = null;
  let currentSpanColumns: TraceProcessSpanRefSourceColumns | null = null;

  for (const spanRef of spanRefs) {
    if (!isValidTraceProcessSpanRef(spanRef) || spanRef === previousSpanRef) {
      continue;
    }
    previousSpanRef = spanRef;
    const chunkIndex = getSpanRefChunkIndex(spanRef);
    if (currentChunkIndex !== chunkIndex) {
      currentChunkIndex = chunkIndex;
      currentChunk = findArrowTraceChunkByIndex(params.chunks, chunkIndex);
      currentSpanColumns = currentChunk
        ? readTraceProcessSpanRefSourceColumns(currentChunk.spanTable)
        : null;
    }
    if (!currentChunk || !currentSpanColumns) {
      continue;
    }
    const rowIndex = getArrowTraceChunkSpanTableRowIndex(currentChunk, getSpanRefRowIndex(spanRef));
    if (rowIndex == null) {
      continue;
    }
    appendTraceProcessSpanRefTableRow(
      currentChunk,
      params.processIdsByIndex,
      rowIndex,
      params.rowsByProcessId,
      currentSpanColumns,
      spanRef,
    );
  }
}

/** Borrows already ordered span refs and sorts only compatibility callers with shuffled refs. */
function getSortedTraceProcessSpanRefs(spanRefs: readonly SpanRef[]): readonly SpanRef[] {
  let previousSpanRef: SpanRef | null = null;
  for (const spanRef of spanRefs) {
    if (!isValidTraceProcessSpanRef(spanRef)) {
      continue;
    }
    if (previousSpanRef !== null && previousSpanRef > spanRef) {
      return spanRefs.filter(isValidTraceProcessSpanRef).sort((left, right) => left - right);
    }
    previousSpanRef = spanRef;
  }
  return spanRefs;
}

/** Rejects malformed selected refs before decoding packed chunk/row coordinates. */
function isValidTraceProcessSpanRef(spanRef: SpanRef): boolean {
  return isSpanRef(spanRef);
}

/** Temporary span-id resolver used while canonicalizing Arrow dependency endpoint refs. */
type ArrowTraceDependencyEndpointSpanRefLookup = {
  /** Resolves one same-process endpoint span id within its owning process. */
  readonly getForProcessId: (
    processId: TraceProcessId,
    spanId: TraceSpanId | string,
  ) => SpanRef | null;
  /** Resolves one cross-process endpoint span id within its owning rank number. */
  readonly getForRankNum: (rankNum: number, spanId: TraceSpanId | string) => SpanRef | null;
};

/** Sparse current-table endpoint ids resolved only while canonicalizing cross-rank dependencies. */
type ArrowTraceCrossProcessDependencyEndpointTargets = {
  /** Rank owners following the same last-metadata-wins mapping as compatibility resolution. */
  readonly processIdByRankNum: ReadonlyMap<number, TraceProcessId>;
  /** Requested span ids and their first canonical span ref, without indexing unrelated spans. */
  readonly spanRefsByProcessIdAndSpanId: Map<TraceProcessId, Map<TraceSpanId, SpanRef | null>>;
  /** Number of unique requested owner/span pairs still awaiting their first canonical row. */
  unresolvedSpanCount: number;
};

/**
 * Canonicalize cross-process dependency endpoint refs against finalized chunk rows.
 *
 * Dataset assembly uses this after the store has assigned canonical chunk refs. The helper keeps
 * unchanged Arrow vectors by identity and is intentionally not re-exported from the public trace
 * barrel: it is an assembly seam, not a second graph materialization API.
 */
export function canonicalizeArrowTraceCrossProcessDependencyTableFromChunks(params: {
  /** Source graph-global cross-process dependency table. */
  readonly crossProcessDependencyTable: Readonly<ArrowTraceCrossProcessDependencyTable>;
  /** Canonical finalized chunks whose span rows resolve dependency ids. */
  readonly chunks: readonly ArrowTraceChunk[];
  /** Canonical process ids indexed by packed process index. */
  readonly processIdsByIndex: readonly TraceProcessId[];
  /** Process metadata used to resolve source cross-process rank numbers. */
  readonly processes: Readonly<ArrowTraceProcessMetadata[]>;
}): ArrowTraceCrossProcessDependencyTable {
  const dependencyCount = params.crossProcessDependencyTable.numRows;
  if (dependencyCount === 0) {
    return params.crossProcessDependencyTable as ArrowTraceCrossProcessDependencyTable;
  }
  const endpointTargets = buildArrowTraceCrossProcessDependencyEndpointTargets({
    crossProcessDependencyTable: params.crossProcessDependencyTable,
    dependencyCount,
    processes: params.processes,
  });
  if (endpointTargets.unresolvedSpanCount === 0) {
    return params.crossProcessDependencyTable as ArrowTraceCrossProcessDependencyTable;
  }
  const dependencyEndpointSpanRefLookup = buildArrowTraceDependencyEndpointSpanRefLookup({
    chunks: params.chunks,
    processIdsByIndex: params.processIdsByIndex,
    processes: params.processes,
    endpointTargets,
  });
  return canonicalizeArrowTraceCrossProcessDependencyTable({
    crossProcessDependencyTable: params.crossProcessDependencyTable,
    dependencyCount,
    dependencyEndpointSpanRefLookup,
  }) as ArrowTraceCrossProcessDependencyTable;
}

/** Collects only rank/span ids referenced by the cross-process rows being canonicalized. */
function buildArrowTraceCrossProcessDependencyEndpointTargets(params: {
  /** Current graph-global dependency rows whose stable endpoint ids may need canonical refs. */
  readonly crossProcessDependencyTable: Readonly<ArrowTraceCrossProcessDependencyTable>;
  /** Bound source-table row count reused throughout canonical endpoint preparation. */
  readonly dependencyCount: number;
  /** Process metadata whose rank ownership follows the compatibility last-row-wins rule. */
  readonly processes: readonly Pick<ArrowTraceProcessMetadata, 'processId' | 'rankNum'>[];
}): ArrowTraceCrossProcessDependencyEndpointTargets {
  const processIdByRankNum = new Map(
    params.processes.map((process) => [process.rankNum, process.processId as TraceProcessId]),
  );
  const endpointTargets: ArrowTraceCrossProcessDependencyEndpointTargets = {
    processIdByRankNum,
    spanRefsByProcessIdAndSpanId: new Map(),
    unresolvedSpanCount: 0,
  };
  const endpointColumns = [
    {
      rank: params.crossProcessDependencyTable.getChild('startRankNum'),
      spanId: params.crossProcessDependencyTable.getChild('startSpanId'),
    },
    {
      rank: params.crossProcessDependencyTable.getChild('endRankNum'),
      spanId: params.crossProcessDependencyTable.getChild('endSpanId'),
    },
  ];
  for (let rowIndex = 0; rowIndex < params.dependencyCount; rowIndex += 1) {
    for (const { rank, spanId } of endpointColumns) {
      const rankNum = normalizeArrowNumber(rank?.get(rowIndex));
      const endpointSpanId = readArrowTraceString(spanId?.get(rowIndex));
      const processId = rankNum == null ? undefined : processIdByRankNum.get(rankNum);
      if (!processId || endpointSpanId == null) {
        continue;
      }
      let processSpanRefs = endpointTargets.spanRefsByProcessIdAndSpanId.get(processId);
      if (!processSpanRefs) {
        processSpanRefs = new Map();
        endpointTargets.spanRefsByProcessIdAndSpanId.set(processId, processSpanRefs);
      }
      const typedSpanId = endpointSpanId as TraceSpanId;
      if (!processSpanRefs.has(typedSpanId)) {
        processSpanRefs.set(typedSpanId, null);
        endpointTargets.unresolvedSpanCount += 1;
      }
    }
  }
  return endpointTargets;
}

/**
 * Resolves dependency endpoint span ids against chunk-backed Arrow span rows during graph build.
 */
function buildArrowTraceDependencyEndpointSpanRefLookup(params: {
  /** Chunk-backed Arrow span rows whose encoded refs become canonical graph endpoint refs. */
  readonly chunks: readonly ArrowTraceChunk[];
  /** Canonical process ids indexed by packed process index. */
  readonly processIdsByIndex: readonly TraceProcessId[];
  /** Process metadata used to resolve cross-process rank numbers. */
  readonly processes: readonly Pick<ArrowTraceProcessMetadata, 'processId' | 'rankNum'>[];
  /** Optional sparse cross-rank endpoint selection that avoids indexing every graph span. */
  readonly endpointTargets?: ArrowTraceCrossProcessDependencyEndpointTargets;
}): ArrowTraceDependencyEndpointSpanRefLookup {
  const spanRefByProcessIdAndSpanId =
    params.endpointTargets?.spanRefsByProcessIdAndSpanId ??
    new Map<TraceProcessId, Map<TraceSpanId, SpanRef | null>>();
  const processIdByRankNum =
    params.endpointTargets?.processIdByRankNum ??
    new Map(
      params.processes.map((process) => [process.rankNum, process.processId as TraceProcessId]),
    );
  for (const chunk of params.chunks) {
    if (params.endpointTargets?.unresolvedSpanCount === 0) {
      break;
    }
    let unresolvedProcessSpanCount = -1;
    if (params.endpointTargets && chunk.processId != null) {
      const processSpanRefs = spanRefByProcessIdAndSpanId.get(chunk.processId);
      if (!processSpanRefs) {
        continue;
      }
      unresolvedProcessSpanCount = 0;
      for (const spanRef of processSpanRefs.values()) {
        if (spanRef == null) {
          unresolvedProcessSpanCount += 1;
        }
      }
      if (unresolvedProcessSpanCount === 0) {
        continue;
      }
    }
    const spanIdColumn = chunk.spanTable.getChild('span_id');
    if (
      params.endpointTargets &&
      chunk.processId != null &&
      unresolvedProcessSpanCount > 1 &&
      unresolvedProcessSpanCount <= 4 &&
      spanIdColumn &&
      tryResolveArrowTraceProcessDependencyEndpointSpanRefs(
        chunk,
        spanIdColumn,
        spanRefByProcessIdAndSpanId.get(chunk.processId)!,
        params.endpointTargets,
      )
    ) {
      continue;
    }
    const processRefColumn =
      chunk.processId == null
        ? getTraceProcessSpanRefSourceColumn(chunk.spanTable, 'process_ref')
        : null;
    const spanRowCount = getArrowTraceChunkSpanRowCount(chunk);
    for (let chunkRowOrdinal = 0; chunkRowOrdinal < spanRowCount; chunkRowOrdinal += 1) {
      if (params.endpointTargets?.unresolvedSpanCount === 0) {
        break;
      }
      const spanTableRowIndex = getArrowTraceChunkSpanTableRowIndexAt(chunk, chunkRowOrdinal);
      const spanRefRowIndex = getArrowTraceChunkSpanRefRowIndex(chunk, chunkRowOrdinal);
      if (spanTableRowIndex == null || spanRefRowIndex == null) {
        continue;
      }
      const processId = getTraceProcessSpanRefRowProcessId(
        chunk,
        spanTableRowIndex,
        params.processIdsByIndex,
        processRefColumn,
      );
      const spanId = spanIdColumn?.get(spanTableRowIndex);
      if (!processId || typeof spanId !== 'string') {
        continue;
      }
      let spanRefsBySpanId = spanRefByProcessIdAndSpanId.get(processId);
      if (params.endpointTargets && !spanRefsBySpanId?.has(spanId as TraceSpanId)) {
        continue;
      }
      if (!spanRefsBySpanId) {
        spanRefsBySpanId = new Map();
        spanRefByProcessIdAndSpanId.set(processId, spanRefsBySpanId);
      }
      if (spanRefsBySpanId.get(spanId as TraceSpanId) == null) {
        spanRefsBySpanId.set(
          spanId as TraceSpanId,
          encodeSpanRef(chunk.chunkIndex, spanRefRowIndex),
        );
        if (params.endpointTargets) {
          params.endpointTargets.unresolvedSpanCount -= 1;
          if (unresolvedProcessSpanCount > 0) {
            unresolvedProcessSpanCount -= 1;
            if (unresolvedProcessSpanCount === 0) {
              break;
            }
          }
        }
      }
    }
  }

  return {
    getForProcessId: (processId, spanId) =>
      spanRefByProcessIdAndSpanId.get(processId)?.get(spanId as TraceSpanId) ?? null,
    getForRankNum: (rankNum, spanId) => {
      const processId = processIdByRankNum.get(rankNum);
      return processId
        ? (spanRefByProcessIdAndSpanId.get(processId)?.get(spanId as TraceSpanId) ?? null)
        : null;
    },
  };
}

/** Resolves a few process-owned ASCII endpoint IDs from a validated Arrow UTF-8 byte buffer. */
function tryResolveArrowTraceProcessDependencyEndpointSpanRefs(
  chunk: ArrowTraceChunk,
  spanIdColumn: arrow.Vector<arrow.Utf8>,
  processSpanRefs: Map<TraceSpanId, SpanRef | null>,
  endpointTargets: ArrowTraceCrossProcessDependencyEndpointTargets,
): boolean {
  if (
    !(spanIdColumn.type instanceof arrow.Utf8) ||
    spanIdColumn.length !== getArrowTraceChunkSpanRowCount(chunk) ||
    spanIdColumn.data.length !== 1
  ) {
    return false;
  }

  const spanIdData = spanIdColumn.data[0]!;
  const valueOffsets: unknown = spanIdData.valueOffsets;
  if (
    spanIdData.offset !== 0 ||
    spanIdData.nullCount !== 0 ||
    !(valueOffsets instanceof Int32Array || valueOffsets instanceof Uint32Array) ||
    !(spanIdData.values instanceof Uint8Array) ||
    valueOffsets.length < spanIdColumn.length + 1 ||
    valueOffsets[0]! < 0 ||
    valueOffsets[spanIdColumn.length]! > spanIdData.values.length
  ) {
    return false;
  }

  for (const [spanId, spanRef] of processSpanRefs) {
    if (spanRef != null) {
      continue;
    }
    for (let charIndex = 0; charIndex < spanId.length; charIndex += 1) {
      if (spanId.charCodeAt(charIndex) > 0x7f) {
        return false;
      }
    }
  }

  for (const [spanId, spanRef] of processSpanRefs) {
    if (spanRef != null) {
      continue;
    }
    const rowIndex = arrowFindUtf8(spanIdColumn, makeUtf8StringView(spanId));
    if (rowIndex === -1) {
      continue;
    }
    const spanRefRowIndex = getArrowTraceChunkSpanRefRowIndex(chunk, rowIndex);
    if (spanRefRowIndex == null) {
      continue;
    }
    processSpanRefs.set(spanId, encodeSpanRef(chunk.chunkIndex, spanRefRowIndex));
    endpointTargets.unresolvedSpanCount -= 1;
  }
  return true;
}

/**
 * Canonicalizes same-process Arrow dependency refs and endpoint span refs for every process.
 */
function canonicalizeArrowTraceSameProcessDependencyTableMap(params: {
  /** Temporary span-id resolver used only while building canonical dependency tables. */
  readonly dependencyEndpointSpanRefLookup: ArrowTraceDependencyEndpointSpanRefLookup;
  /** Canonical process ids indexed by packed process index. */
  readonly processIdsByIndex: readonly TraceProcessId[];
  /** Source same-process Arrow dependency tables keyed by process id. */
  readonly sameProcessDependencyTableMap: Readonly<
    Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>
  >;
}): Readonly<Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>> {
  // Keep unknown compatibility owners and existing property order while visiting each canonical
  // owner exactly once; searching the owner-id array for every table becomes quadratic by rank.
  const canonicalDependencyTables = Object.fromEntries(
    Object.entries(params.sameProcessDependencyTableMap),
  ) as Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>;
  for (const processId of params.processIdsByIndex) {
    if (!Object.hasOwn(canonicalDependencyTables, processId)) {
      continue;
    }
    const dependencyTable = canonicalDependencyTables[processId];
    if (dependencyTable) {
      canonicalDependencyTables[processId] = canonicalizeArrowTraceSameProcessDependencyTable({
        dependencyEndpointSpanRefLookup: params.dependencyEndpointSpanRefLookup,
        dependencyTable,
        processId,
      });
    }
  }
  return canonicalDependencyTables;
}

/**
 * Canonicalizes one same-process Arrow dependency table without retaining JS dependency objects.
 */
function canonicalizeArrowTraceSameProcessDependencyTable(params: {
  /** Temporary span-id resolver used only while building canonical dependency tables. */
  readonly dependencyEndpointSpanRefLookup: ArrowTraceDependencyEndpointSpanRefLookup;
  /** Source same-process Arrow dependency table for one process. */
  readonly dependencyTable: ArrowTraceSameProcessDependencyTable;
  /** Stable process id owning the dependency rows. */
  readonly processId: TraceProcessId;
}): ArrowTraceSameProcessDependencyTable {
  const startSpanRefColumn = params.dependencyTable.getChild('startSpanRef');
  const startSpanIdColumn = params.dependencyTable.getChild('startSpanId');
  const endSpanRefColumn = params.dependencyTable.getChild('endSpanRef');
  const endSpanIdColumn = params.dependencyTable.getChild('endSpanId');
  const startSpanRef: Array<number | null> = new Array(params.dependencyTable.numRows);
  const endSpanRef: Array<number | null> = new Array(params.dependencyTable.numRows);
  let changed = false;
  for (let rowIndex = 0; rowIndex < params.dependencyTable.numRows; rowIndex += 1) {
    const sourceStartSpanRef = normalizeArrowSpanRef(startSpanRefColumn?.get(rowIndex));
    startSpanRef[rowIndex] = resolveArrowTraceDependencyEndpointSpanRef({
      sourceSpanRef: sourceStartSpanRef,
      spanId: readArrowTraceString(startSpanIdColumn?.get(rowIndex)),
      spanRefResolver: (spanId) =>
        params.dependencyEndpointSpanRefLookup.getForProcessId(params.processId, spanId),
    });
    changed ||= sourceStartSpanRef !== startSpanRef[rowIndex];
    const sourceEndSpanRef = normalizeArrowSpanRef(endSpanRefColumn?.get(rowIndex));
    endSpanRef[rowIndex] = resolveArrowTraceDependencyEndpointSpanRef({
      sourceSpanRef: sourceEndSpanRef,
      spanId: readArrowTraceString(endSpanIdColumn?.get(rowIndex)),
      spanRefResolver: (spanId) =>
        params.dependencyEndpointSpanRefLookup.getForProcessId(params.processId, spanId),
    });
    changed ||= sourceEndSpanRef !== endSpanRef[rowIndex];
  }
  return changed
    ? rebuildArrowTraceTableWithColumns(params.dependencyTable, {
        startSpanRef: buildArrowNullableFloat64Vector(startSpanRef, params.dependencyTable.numRows),
        endSpanRef: buildArrowNullableFloat64Vector(endSpanRef, params.dependencyTable.numRows),
      })
    : params.dependencyTable;
}

/**
 * Canonicalizes graph-global cross-process Arrow dependency endpoint span refs.
 */
function canonicalizeArrowTraceCrossProcessDependencyTable(params: {
  /** Source graph-global cross-process Arrow dependency table. */
  readonly crossProcessDependencyTable: Readonly<ArrowTraceCrossProcessDependencyTable>;
  /** Bound source-table row count reused for iteration and replacement vectors. */
  readonly dependencyCount: number;
  /** Temporary span-id resolver used only while building canonical dependency tables. */
  readonly dependencyEndpointSpanRefLookup: ArrowTraceDependencyEndpointSpanRefLookup;
}): Readonly<ArrowTraceCrossProcessDependencyTable> {
  const startRankNumColumn = params.crossProcessDependencyTable.getChild('startRankNum');
  const startSpanRefColumn = params.crossProcessDependencyTable.getChild('startSpanRef');
  const startSpanIdColumn = params.crossProcessDependencyTable.getChild('startSpanId');
  const endRankNumColumn = params.crossProcessDependencyTable.getChild('endRankNum');
  const endSpanRefColumn = params.crossProcessDependencyTable.getChild('endSpanRef');
  const endSpanIdColumn = params.crossProcessDependencyTable.getChild('endSpanId');
  let startSpanRefs: Array<number | null> | undefined;
  let endSpanRefs: Array<number | null> | undefined;
  for (let rowIndex = 0; rowIndex < params.dependencyCount; rowIndex += 1) {
    const sourceStartSpanRef = normalizeArrowSpanRef(startSpanRefColumn?.get(rowIndex));
    const startSpanId = readArrowTraceString(startSpanIdColumn?.get(rowIndex));
    const resolvedStartSpanRef =
      startSpanId == null
        ? sourceStartSpanRef
        : (params.dependencyEndpointSpanRefLookup.getForRankNum(
            normalizeArrowNumber(startRankNumColumn?.get(rowIndex)) ?? -1,
            startSpanId,
          ) ?? sourceStartSpanRef);
    const sourceEndSpanRef = normalizeArrowSpanRef(endSpanRefColumn?.get(rowIndex));
    const endSpanId = readArrowTraceString(endSpanIdColumn?.get(rowIndex));
    const resolvedEndSpanRef =
      endSpanId == null
        ? sourceEndSpanRef
        : (params.dependencyEndpointSpanRefLookup.getForRankNum(
            normalizeArrowNumber(endRankNumColumn?.get(rowIndex)) ?? -1,
            endSpanId,
          ) ?? sourceEndSpanRef);

    if (
      !startSpanRefs &&
      (sourceStartSpanRef !== resolvedStartSpanRef || sourceEndSpanRef !== resolvedEndSpanRef)
    ) {
      startSpanRefs = new Array(params.dependencyCount);
      endSpanRefs = new Array(params.dependencyCount);
      for (let previousRowIndex = 0; previousRowIndex < rowIndex; previousRowIndex += 1) {
        startSpanRefs[previousRowIndex] = normalizeArrowSpanRef(
          startSpanRefColumn?.get(previousRowIndex),
        );
        endSpanRefs[previousRowIndex] = normalizeArrowSpanRef(
          endSpanRefColumn?.get(previousRowIndex),
        );
      }
    }
    if (startSpanRefs && endSpanRefs) {
      startSpanRefs[rowIndex] = resolvedStartSpanRef;
      endSpanRefs[rowIndex] = resolvedEndSpanRef;
    }
  }
  return startSpanRefs && endSpanRefs
    ? rebuildArrowTraceTableWithColumns(params.crossProcessDependencyTable, {
        startSpanRef: buildArrowNullableFloat64Vector(startSpanRefs, params.dependencyCount),
        endSpanRef: buildArrowNullableFloat64Vector(endSpanRefs, params.dependencyCount),
      })
    : params.crossProcessDependencyTable;
}

/** Resolves one dependency endpoint span ref from a canonical span id when available. */
function resolveArrowTraceDependencyEndpointSpanRef(params: {
  /** Existing Arrow endpoint span ref retained when no canonical span id resolves. */
  readonly sourceSpanRef: SpanRef | null;
  /** Optional stable span id used to find the current graph endpoint ref. */
  readonly spanId: string | null;
  /** Process- or rank-scoped endpoint resolver for the dependency row. */
  readonly spanRefResolver: (spanId: TraceSpanId | string) => SpanRef | null;
}): SpanRef | null {
  return params.spanId == null
    ? params.sourceSpanRef
    : (params.spanRefResolver(params.spanId) ?? params.sourceSpanRef);
}

/** Rebuilds one Arrow table while retaining unchanged column vectors by identity. */
function rebuildArrowTraceTableWithColumns<TableT extends arrow.Table>(
  table: Readonly<TableT>,
  replacementColumns: Readonly<Record<string, arrow.Vector>>,
): TableT {
  return new arrow.Table({
    ...copyArrowTraceTableColumns(table),
    ...replacementColumns,
  }) as TableT;
}

/** Copies one Arrow table's existing column vectors without materializing row objects. */
function copyArrowTraceTableColumns(table: Readonly<arrow.Table>): Record<string, arrow.Vector> {
  const readableTable = table as unknown as {
    readonly schema: arrow.Schema;
    getChild: (columnName: string) => arrow.Vector | null | undefined;
  };
  return Object.fromEntries(
    readableTable.schema.fields.flatMap((field) => {
      const column = readableTable.getChild(field.name);
      return column ? [[field.name, column]] : [];
    }),
  ) as Record<string, arrow.Vector>;
}

/** Reads one Arrow Utf8 cell as a nullable JavaScript string. */
function readArrowTraceString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

const PARENT_DEPENDENCY_KEYWORD = 'PARENT';

type TraceProcessSpanRefTableColumns = {
  /** Stable encoded span refs in process-local scan order. */
  span_ref: SpanRef[];
  /** Optional layout top values aligned with span refs. */
  layout_top_y: Array<number | null>;
  /** Whether any row carries an explicit layout top value. */
  has_layout_top_y: boolean;
  /** Optional layout heights aligned with span refs. */
  layout_height: Array<number | null>;
  /** Whether any row carries an explicit layout height value. */
  has_layout_height: boolean;
};

/** Minimal Arrow vector surface used while building process-local span-ref tables. */
type ColumnVector<Value> = {
  /** Returns the value stored at one Arrow row index. */
  get(index: number): Value | null | undefined;
};

/** Source span-table vectors reused while building process-local span-ref tables. */
type TraceProcessSpanRefSourceColumns = {
  /** Runtime process ref column. */
  readonly processRef: ColumnVector<unknown> | null;
  /** Optional layout top column. */
  readonly layoutTopY: ColumnVector<unknown> | null;
  /** Optional layout height column. */
  readonly layoutHeight: ColumnVector<unknown> | null;
};

/**
 * Builds or normalizes process-scoped canonical chunks.
 */
function buildArrowTraceChunks(params: {
  /** Optional caller-provided chunks to normalize against canonical table maps. */
  chunks?: readonly ArrowTraceChunk[];
  /** Metadata-only process rows in graph order. */
  processes: Readonly<ArrowTraceProcessMetadata[]>;
  /** Canonical process ids indexed by packed process/chunk slot. */
  processIdsByIndex: readonly TraceProcessId[];
  /** Canonical span tables keyed by process id. */
  spanTableMap: Readonly<Record<TraceProcessId, ArrowTraceSpanTable>>;
  /** Canonical dependency tables keyed by process id. */
  sameProcessDependencyTableMap: Readonly<
    Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>
  >;
  /** Optional sidecar tables keyed by process id. */
  spanSidecarTableMap?: ArrowTraceSpanSidecarTableMap;
}): readonly ArrowTraceChunk[] {
  const inputChunks =
    params.chunks ??
    params.processIdsByIndex.map(
      (processId, chunkIndex) =>
        ({
          chunkIndex,
          chunkRef: encodeChunkRef(chunkIndex),
          chunkKey: processId,
          processRefs: [encodeProcessRef(chunkIndex)],
          processId,
        }) as Pick<
          ArrowTraceChunk,
          'chunkIndex' | 'chunkRef' | 'chunkKey' | 'processRefs' | 'processId'
        >,
    );
  const chunks = [...inputChunks].sort(compareArrowTraceChunksByIndex);
  const processRefByProcessId = new Map(
    params.processIdsByIndex.map(
      (processId, processIndex) => [processId, encodeProcessRef(processIndex)] as const,
    ),
  );

  return chunks.map((chunk) => {
    const processId = chunk.processId;
    if (processId == null) {
      return chunk as ArrowTraceChunk;
    }
    const spanTable = params.spanTableMap[processId];
    const resolvedSameProcessDependencyTable = params.sameProcessDependencyTableMap[processId];
    if (!spanTable || !resolvedSameProcessDependencyTable) {
      throw new Error(`Missing canonical span or dependency tables for chunk ${processId}`);
    }
    const spanSidecarTable = params.spanSidecarTableMap?.[processId];
    if (
      'spanTable' in chunk &&
      chunk.spanTable === spanTable &&
      chunk.resolvedSameProcessDependencyTable === resolvedSameProcessDependencyTable &&
      chunk.spanSidecarTable === spanSidecarTable
    ) {
      return chunk;
    }
    return {
      ...chunk,
      processRefs:
        chunk.processRefs.length > 0
          ? chunk.processRefs
          : [processRefByProcessId.get(processId)].filter(
              (processRef): processRef is ProcessRef => processRef != null,
            ),
      spanTable,
      resolvedSameProcessDependencyTable,
      spanSidecarTable,
    } satisfies ArrowTraceChunk;
  });
}

/** Orders row-backed chunks by the encoded chunk index expected by ref lookups. */
function compareArrowTraceChunksByIndex(
  left: Pick<ArrowTraceChunk, 'chunkIndex'>,
  right: Pick<ArrowTraceChunk, 'chunkIndex'>,
): number {
  return left.chunkIndex - right.chunkIndex;
}

/** Creates mutable column buffers for one process SpanRef/layout index table. */
function createTraceProcessSpanRefColumns(): TraceProcessSpanRefTableColumns {
  return {
    span_ref: [],
    layout_top_y: [],
    has_layout_top_y: false,
    layout_height: [],
    has_layout_height: false,
  };
}

/**
 * Builds direct process-local span-ref tables for one-process chunks that need no row routing.
 */
function buildDirectTraceProcessSpanRefTables(
  chunks: readonly ArrowTraceChunk[],
): Readonly<Record<TraceProcessId, TraceProcessSpanRefTable>> {
  if (chunks.some((chunk) => chunk.processId == null || chunk.processRefs.length !== 1)) {
    return {};
  }

  const directChunkByProcessId = new Map<TraceProcessId, ArrowTraceChunk | null>();
  for (const chunk of chunks) {
    const processId = chunk.processId!;
    directChunkByProcessId.set(processId, directChunkByProcessId.has(processId) ? null : chunk);
  }

  return Object.fromEntries(
    [...directChunkByProcessId].flatMap(([processId, chunk]) =>
      chunk ? [[processId, buildDirectTraceProcessSpanRefTable(chunk)] as const] : [],
    ),
  ) as Readonly<Record<TraceProcessId, TraceProcessSpanRefTable>>;
}

/**
 * Builds one process-local span-ref table from a one-process chunk without row materialization.
 */
function buildDirectTraceProcessSpanRefTable(chunk: ArrowTraceChunk): TraceProcessSpanRefTable {
  const rowCount = chunk.spanTable.numRows;
  const spanRefs = new Float64Array(rowCount);
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const spanRef = encodeSpanRef(chunk.chunkIndex, rowIndex);
    spanRefs[rowIndex] = spanRef;
  }
  const spanRefColumn = buildArrowFloat64Vector(spanRefs);
  const layoutTopYColumn = chunk.spanTable.getChild('layout_top_y');
  const layoutHeightColumn = chunk.spanTable.getChild('layout_height');

  return buildTraceProcessSpanRefTableFromVectors({
    span_ref: spanRefColumn,
    layout_top_y: layoutTopYColumn,
    layout_height: layoutHeightColumn,
    rowCount,
  });
}

/** Appends one chunk-backed global SpanRef to the matching process-local index columns. */
function appendTraceProcessSpanRefTableRow(
  chunk: ArrowTraceChunk,
  processIdsByIndex: readonly TraceProcessId[],
  rowIndex: number,
  rowsByProcessId: Map<TraceProcessId, TraceProcessSpanRefTableColumns>,
  spanColumns: TraceProcessSpanRefSourceColumns,
  spanRef: SpanRef,
): void {
  const processId = getTraceProcessSpanRefRowProcessId(
    chunk,
    rowIndex,
    processIdsByIndex,
    spanColumns.processRef,
  );
  if (!processId) {
    return;
  }
  let columns = rowsByProcessId.get(processId);
  if (!columns) {
    columns = createTraceProcessSpanRefColumns();
    rowsByProcessId.set(processId, columns);
  }

  columns.span_ref.push(spanRef);
  const layoutTopY = normalizeArrowNumber(spanColumns.layoutTopY?.get(rowIndex));
  const layoutHeight = normalizeArrowNumber(spanColumns.layoutHeight?.get(rowIndex));
  columns.layout_top_y.push(layoutTopY);
  columns.has_layout_top_y ||= layoutTopY != null;
  columns.layout_height.push(layoutHeight);
  columns.has_layout_height ||= layoutHeight != null;
}

/** Builds one Arrow process SpanRef/layout index table without copying span-name fields. */
function buildTraceProcessSpanRefTableFromColumns(
  columns: TraceProcessSpanRefTableColumns,
): TraceProcessSpanRefTable {
  return buildTraceProcessSpanRefTableFromVectors({
    span_ref: buildArrowFloat64Vector(columns.span_ref),
    layout_top_y: buildArrowNullableFloat64Vector(columns.layout_top_y, columns.span_ref.length),
    layout_height: buildArrowNullableFloat64Vector(columns.layout_height, columns.span_ref.length),
    rowCount: columns.span_ref.length,
  });
}

/** Builds one process span-ref table from prebuilt Arrow vectors. */
function buildTraceProcessSpanRefTableFromVectors(params: {
  /** Stable encoded span refs in process-local scan order. */
  span_ref?: arrow.Vector<arrow.Float64> | null;
  /** Optional layout top values aligned with span refs. */
  layout_top_y?: arrow.Vector<arrow.Float64> | null;
  /** Optional layout heights aligned with span refs. */
  layout_height?: arrow.Vector<arrow.Float64> | null;
  /** Number of process-local rows. */
  rowCount: number;
}): TraceProcessSpanRefTable {
  const spanRefColumn =
    params.span_ref ?? buildArrowFloat64Vector(new Float64Array(params.rowCount));
  const layoutTopYColumn =
    params.layout_top_y ?? buildArrowNullableFloat64Vector(undefined, params.rowCount);
  const layoutHeightColumn =
    params.layout_height ?? buildArrowNullableFloat64Vector(undefined, params.rowCount);
  return new arrow.Table({
    span_ref: spanRefColumn,
    layout_top_y: layoutTopYColumn,
    layout_height: layoutHeightColumn,
  }) as unknown as TraceProcessSpanRefTable;
}

/** Resolves the owning process id for one chunk span-table row. */
function getTraceProcessSpanRefRowProcessId(
  chunk: ArrowTraceChunk,
  rowIndex: number,
  processIdsByIndex: readonly TraceProcessId[],
  processRefColumn: ColumnVector<unknown> | null,
): TraceProcessId | null {
  if (chunk.processId != null) {
    return chunk.processId;
  }
  const processRef = normalizeArrowNumber(processRefColumn?.get(rowIndex));
  if (processRef != null) {
    return processIdsByIndex[getProcessRefIndex(processRef as ProcessRef)] ?? null;
  }
  return null;
}

/** Extracts source span-table vectors used by process-local span-ref table construction. */
function readTraceProcessSpanRefSourceColumns(
  spanTable: ArrowTraceSpanTable,
): TraceProcessSpanRefSourceColumns {
  return {
    processRef: getTraceProcessSpanRefSourceColumn(spanTable, 'process_ref'),
    layoutTopY: getTraceProcessSpanRefSourceColumn(spanTable, 'layout_top_y'),
    layoutHeight: getTraceProcessSpanRefSourceColumn(spanTable, 'layout_height'),
  };
}

/** Resolves one source span-table vector by column name. */
function getTraceProcessSpanRefSourceColumn<Value>(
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

/**
 * Builds canonical process-local Arrow span tables from raw JSON or indexed compatibility spans.
 */
export function buildTraceSpanTablesByProcessId(
  processes: ReadonlyArray<TraceProcessChunkSource>,
  options: BuildTraceChunkDataOptions = {},
): Readonly<Record<TraceProcessId, ArrowTraceSpanTable>> {
  return Object.fromEntries(
    processes.map((process, processIndex) => {
      const processRef = encodeProcessRef(processIndex);
      const threadRefByStreamId = new Map(
        (process.threads ?? []).map(
          (thread, threadIndex) =>
            [thread.threadId, encodeProcessThreadRef(processIndex, threadIndex)] as const,
        ),
      );
      const spans = process.spans ?? [];
      const columns = createTraceSpanArrowColumns();
      for (const span of spans) {
        appendTraceSpanArrowColumns(
          columns,
          span,
          processRef,
          threadRefByStreamId.get(span.threadId) ?? null,
        );
      }
      return [
        process.processId as TraceProcessId,
        buildArrowTraceSpanTableFromColumns(
          columns,
          buildRepeatedTraceSpanVectorOverrides(columns),
          {
            declaredSpanAttributePaths: options.declaredSpanAttributePaths,
            readSpanAttributeValue: (rowIndex, path) =>
              readDeclaredProcessSpanAttributeValue(spans[rowIndex], process.processId, path),
          },
        ),
      ] as const;
    }),
  ) as Readonly<Record<TraceProcessId, ArrowTraceSpanTable>>;
}

/** Compresses repeated owner, timing, and display strings without changing any logical value. */
function buildRepeatedTraceSpanVectorOverrides(
  columns: Readonly<TraceSpanArrowColumns>,
): TraceSpanArrowVectorOverrides | undefined {
  if (columns.name.length < 128) {
    return undefined;
  }
  const name = buildRepeatedTraceUtf8DictionaryVector(columns.name);
  const threadId = buildRepeatedTraceUtf8DictionaryVector(columns.thread_id);
  const primaryTimingKey = buildRepeatedTraceUtf8DictionaryVector(columns.primary_timing_key);
  return name || threadId || primaryTimingKey
    ? {
        ...(name ? { name } : {}),
        ...(threadId ? { threadId } : {}),
        ...(primaryTimingKey ? { primaryTimingKey } : {}),
      }
    : undefined;
}

/** Borrows repeated JavaScript strings into the narrowest lossless Arrow dictionary. */
function buildRepeatedTraceUtf8DictionaryVector(
  values: readonly string[],
): arrow.Vector<arrow.Dictionary<arrow.Utf8>> | undefined {
  if (values.length < 128) {
    return undefined;
  }
  const maximumUniqueValues = Math.min(4096, Math.floor(values.length / 2));
  const uniqueValues = new Set<string>();
  for (const value of values) {
    uniqueValues.add(value);
    if (uniqueValues.size > maximumUniqueValues) {
      return undefined;
    }
  }
  const indexType = uniqueValues.size <= 256 ? new arrow.Uint8() : new arrow.Uint16();
  return arrow.vectorFromArray(values, new arrow.Dictionary(new arrow.Utf8(), indexType));
}

/** Builds row-aligned Arrow sidecars directly from existing source span fields. */
export function buildTraceSpanSidecarTablesByProcessId(
  processes: ReadonlyArray<TraceProcessChunkSource>,
  options: {
    /**
     * Whether to retain serialized compatibility user data in row-aligned sidecars.
     *
     * Defaults to true; disable only when every required display attribute is separately
     * projected into the span table.
     */
    readonly retainSpanUserDataJson?: boolean;
  } = {},
): ArrowTraceSpanSidecarTableMap {
  return Object.fromEntries(
    processes.map((process) => [
      process.processId,
      buildArrowTraceSpanSidecarTableFromSources(process.spans ?? [], options),
    ]),
  ) as ArrowTraceSpanSidecarTableMap;
}

/**
 * Converts a raw JSON or compatibility {@link TraceSpan} into one serialized Arrow row.
 */
export function toTraceSpanArrowRow(
  block: TraceSpan | JSONTraceSpan,
  processRef: ProcessRef | null = null,
  threadRef: ThreadRef | null = null,
): TraceSpanArrowRow {
  return {
    process_ref: processRef,
    thread_ref: threadRef,
    span_id: block.spanId,
    thread_id: block.threadId,
    name: block.name,
    source: getTraceSpanUserDataSource(block.userData),
    primary_timing_key: block.primaryTimingKey,
    status: block.timings[block.primaryTimingKey]?.status ?? 'finished',
    start_time_ms: block.timings[block.primaryTimingKey]?.startTimeMs ?? 0,
    end_time_ms: block.timings[block.primaryTimingKey]?.endTimeMs ?? 0,
    duration_ms: block.timings[block.primaryTimingKey]?.durationMs ?? 0,
    layout_top_y:
      typeof block.layoutTopY === 'number' && Number.isFinite(block.layoutTopY)
        ? block.layoutTopY
        : null,
    layout_height:
      typeof block.layoutHeight === 'number' && Number.isFinite(block.layoutHeight)
        ? block.layoutHeight
        : null,
  };
}

/**
 * Converts a raw JSON or compatibility {@link TraceSpan} into one row-aligned sidecar payload.
 */
export function toTraceSpanArrowSidecarRow(
  block: TraceSpan | JSONTraceSpan,
): TraceSpanArrowSidecarRow {
  return {
    primaryTimingKey: block.primaryTimingKey,
    timings: block.timings,
    userData: block.userData,
    keywords: block.keywords ?? [],
    sameProcessDependencyIds: [...(block.sameProcessDependencyIds ?? [])],
    incomingSameProcessDependencyRowIndexes: [],
    outgoingSameProcessDependencyRowIndexes: [],
    crossProcessEndpointId: block.crossProcessEndpointId ?? null,
    crossProcessDependencyEndpoints: (block.crossProcessDependencyEndpoints ?? []).map(
      (endpoint) => ({
        endpointId: endpoint.endpointId,
        spanId: endpoint.spanId,
        startRankNum: endpoint.startRankNum,
        endRankNum: endpoint.endRankNum,
        waitTimeMs: endpoint.waitTimeMs,
        waiting: endpoint.waiting,
        waitNotFinished: endpoint.waitNotFinished,
        userData: endpoint.userData,
      }),
    ),
  };
}

/**
 * Build one process-local Arrow span table from pre-serialized row objects.
 */
export function buildArrowTraceSpanTableFromRows(
  rows: ReadonlyArray<TraceSpanArrowRow>,
): ArrowTraceSpanTable {
  return buildArrowTraceSpanTableFromColumns(rowsToTraceSpanArrowColumns(rows));
}

/**
 * Build one process-local Arrow span table from column-oriented span payloads.
 */
export function buildArrowTraceSpanTableFromColumns(
  columns: TraceSpanArrowColumns,
  vectorOverrides?: TraceSpanArrowVectorOverrides,
  options: BuildArrowTraceSpanTableOptions = {},
): ArrowTraceSpanTable {
  const rowCount =
    columns.span_id.length === 0 && vectorOverrides?.spanId
      ? vectorOverrides.spanId.length
      : columns.span_id.length;
  if (vectorOverrides?.spanId && vectorOverrides.spanId.length !== rowCount) {
    throw new Error('Expected prebuilt span-id vector to preserve span-table row count.');
  }
  if (vectorOverrides?.spanId && vectorOverrides.spanId.nullCount !== 0) {
    throw new Error('Expected prebuilt span-id vector to contain only non-null identifiers.');
  }
  const tableColumns = {
    process_ref: buildArrowNullableOwnerRefFloat64Vector(
      columns.process_ref,
      rowCount,
      'process_ref',
    ),
    thread_ref: buildArrowNullableOwnerRefFloat64Vector(columns.thread_ref, rowCount, 'thread_ref'),
    span_id: vectorOverrides?.spanId ?? buildArrowUtf8Vector(columns.span_id),
    external_span_id: buildArrowNullableUtf8Vector(columns.external_span_id, rowCount),
    thread_id: vectorOverrides?.threadId ?? buildArrowUtf8Vector(columns.thread_id),
    name: vectorOverrides?.name ?? arrow.vectorFromArray(columns.name, new arrow.Utf8()),
    source: buildArrowNullableUtf8Vector(columns.source, rowCount),
    primary_timing_key:
      vectorOverrides?.primaryTimingKey ?? buildArrowUtf8Vector(columns.primary_timing_key),
    status_code:
      vectorOverrides?.statusCode ??
      buildArrowUint8Vector(
        columns.status.map((status) => encodeTraceSpanTimingStatusCode(status)),
        rowCount,
      ),
    start_time_ms: buildArrowFloat64Vector(columns.start_time_ms),
    end_time_ms: buildArrowFloat64Vector(columns.end_time_ms),
    duration_ms: buildArrowFloat64Vector(columns.duration_ms),
    layout_top_y: buildArrowNullableFloat64Vector(columns.layout_top_y, rowCount),
    layout_height: buildArrowNullableFloat64Vector(columns.layout_height, rowCount),
  };
  Object.assign(
    tableColumns,
    buildDeclaredSpanAttributeColumns(
      options.declaredSpanAttributePaths,
      options.spanAttributeRows,
      rowCount,
      options.readSpanAttributeValue,
    ),
  );
  return new arrow.Table(tableColumns) as unknown as ArrowTraceSpanTable;
}

/**
 * Mutates one span table with finalized owner ref values while preserving Arrow buffers.
 */
export function replaceArrowTraceSpanRefColumns(params: {
  /** Source span table whose ref value buffers should be updated in place. */
  sourceTable: Readonly<ArrowTraceSpanTable>;
  /** Canonical runtime process refs in span row order. */
  processRef: Array<number | null>;
  /** Canonical runtime thread refs in span row order. */
  threadRef: Array<number | null>;
}): ArrowTraceSpanTable {
  const rowCount = params.sourceTable.numRows;
  if (params.processRef.length !== rowCount || params.threadRef.length !== rowCount) {
    throw new Error('Expected replacement span ref columns to preserve row count.');
  }

  mutateArrowTableColumnValues({
    sourceTable: params.sourceTable,
    columnName: 'process_ref',
    values: params.processRef,
    writeValue: writeSafeIntegerFloat64Value,
  });
  mutateArrowTableColumnValues({
    sourceTable: params.sourceTable,
    columnName: 'thread_ref',
    values: params.threadRef,
    writeValue: writeSafeIntegerFloat64Value,
  });
  return params.sourceTable as ArrowTraceSpanTable;
}

/**
 * Build one process-local Arrow span sidecar table from column-oriented sidecar payloads.
 */
export function buildArrowTraceSpanSidecarTableFromRows<
  TRow extends TraceSpanArrowPersistedSidecarRow,
>(rows: readonly TRow[]): ArrowTraceSpanSidecarTable {
  return buildArrowTraceSpanSidecarTableFromSources(rows);
}

/** Projects existing compatibility rows or source spans directly into their final columns. */
function buildArrowTraceSpanSidecarTableFromSources(
  rows: readonly TraceSpanArrowSidecarSource[],
  options: {
    /** Whether to retain serialized compatibility user data in this sidecar table. */
    readonly retainSpanUserDataJson?: boolean;
  } = {},
): ArrowTraceSpanSidecarTable {
  return buildArrowTraceSpanSidecarTableFromColumns({
    rowCount: rows.length,
    keywords: rows.map((row) => row.keywords ?? []),
    crossProcessEndpointId: rows.map((row) => row.crossProcessEndpointId ?? null),
    ...(options.retainSpanUserDataJson === false
      ? {}
      : {
          userDataJson: rows.map((row) =>
            row.userData == null ? null : serializeArrowTraceJson(row.userData),
          ),
        }),
    timings: buildTraceSpanArrowTimingProjectionColumns(rows),
  });
}

/**
 * Build one process-local Arrow span sidecar table from column-oriented sidecar payloads.
 */
export function buildArrowTraceSpanSidecarTableFromColumns(
  columns: TraceSpanArrowSidecarColumns,
  vectorOverrides?: TraceSpanArrowSidecarVectorOverrides,
): ArrowTraceSpanSidecarTable {
  const rowCount = columns.rowCount;
  if (vectorOverrides?.userDataJson && vectorOverrides.userDataJson.length !== rowCount) {
    throw new Error('Expected prebuilt span user-data vector to preserve sidecar row count.');
  }
  const tableColumns: Record<string, arrow.Vector> = {
    keywords: buildArrowUtf8ListVector(normalizeSidecarListColumn(columns.keywords, rowCount)),
    crossProcessEndpointId: buildArrowNullableUtf8Vector(columns.crossProcessEndpointId, rowCount),
    userDataJson:
      vectorOverrides?.userDataJson ?? buildArrowNullableUtf8Vector(columns.userDataJson, rowCount),
  };
  const timingsColumn = buildTraceSpanArrowTimingsStructColumn(columns.timings, rowCount);
  if (timingsColumn) {
    tableColumns.timings = timingsColumn;
  }
  if (columns.timingsJson) {
    tableColumns.timingsJson = buildArrowNullableUtf8Vector(columns.timingsJson, rowCount);
  }

  return new arrow.Table(tableColumns) as unknown as ArrowTraceSpanSidecarTable;
}

/** Builds columnar non-primary timing projection values from row-aligned sidecar inputs. */
function buildTraceSpanArrowTimingProjectionColumns(
  rows: readonly TraceSpanArrowSidecarSource[],
): Readonly<Record<string, TraceSpanArrowTimingProjectionColumns>> {
  const timingKeys = new Set<string>();
  for (const row of rows) {
    const timings = row.timings;
    if (!timings) {
      continue;
    }
    for (const timingKey in timings) {
      if (Object.hasOwn(timings, timingKey) && timingKey !== row.primaryTimingKey) {
        timingKeys.add(timingKey);
      }
    }
  }

  return Object.fromEntries(
    [...timingKeys].map((timingKey) => {
      const timings = rows.map((row) =>
        timingKey === row.primaryTimingKey ? undefined : row.timings?.[timingKey],
      );
      return [
        timingKey,
        {
          statusCode: timings.map((timing) =>
            timing ? encodeTraceSpanTimingStatusCode(timing.status) : null,
          ),
          startTimeMs: timings.map((timing) => timing?.startTimeMs ?? null),
          endTimeMs: timings.map((timing) => timing?.endTimeMs ?? null),
          durationMs: timings.map((timing) => timing?.durationMs ?? null),
        } satisfies TraceSpanArrowTimingProjectionColumns,
      ];
    }),
  );
}

/** Builds one nested Arrow Struct column for non-primary timing projections. */
function buildTraceSpanArrowTimingsStructColumn(
  timingColumns: Readonly<Record<string, TraceSpanArrowTimingProjectionColumns>> | undefined,
  rowCount: number,
): arrow.Vector | null {
  const timingEntries = Object.entries(timingColumns ?? {});
  if (timingEntries.length === 0) {
    return null;
  }

  const timingType = new arrow.Struct([
    new arrow.Field('status_code', new arrow.Uint8(), true),
    new arrow.Field('start_time_ms', new arrow.Float64(), true),
    new arrow.Field('end_time_ms', new arrow.Float64(), true),
    new arrow.Field('duration_ms', new arrow.Float64(), true),
  ]);
  const timingsType = new arrow.Struct(
    timingEntries.map(([timingKey]) => new arrow.Field(timingKey, timingType, true)),
  );
  return arrow.makeVector(
    arrow.makeData({
      type: timingsType,
      length: rowCount,
      nullCount: 0,
      children: timingEntries.map(([, columns]) =>
        buildTraceSpanArrowTimingProjectionStructData(columns, timingType, rowCount),
      ),
    }),
  );
}

/** Builds one nullable timing Struct directly from its existing aligned scalar Arrow columns. */
function buildTraceSpanArrowTimingProjectionStructData(
  columns: TraceSpanArrowTimingProjectionColumns,
  timingType: arrow.Struct,
  rowCount: number,
): arrow.Data<arrow.Struct> {
  const statusCodes = normalizeTraceSpanArrowTimingColumn(columns.statusCode, rowCount);
  const startTimes = normalizeTraceSpanArrowTimingColumn(columns.startTimeMs, rowCount);
  const endTimes = normalizeTraceSpanArrowTimingColumn(columns.endTimeMs, rowCount);
  const durations = normalizeTraceSpanArrowTimingColumn(columns.durationMs, rowCount);
  let nullCount = 0;
  let nullBitmap: Uint8Array | undefined;

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const hasTiming =
      statusCodes[rowIndex] != null ||
      startTimes[rowIndex] != null ||
      endTimes[rowIndex] != null ||
      durations[rowIndex] != null;
    if (!hasTiming) {
      nullCount += 1;
      if (!nullBitmap) {
        nullBitmap = new Uint8Array(Math.max(64, Math.ceil(rowCount / 512) * 64));
        const previousFullByteCount = Math.floor(rowIndex / 8);
        nullBitmap.fill(0xff, 0, previousFullByteCount);
        const previousPartialBitCount = rowIndex & 7;
        if (previousPartialBitCount > 0) {
          nullBitmap[previousFullByteCount] = (1 << previousPartialBitCount) - 1;
        }
      }
    } else if (nullBitmap) {
      nullBitmap[rowIndex >> 3] = nullBitmap[rowIndex >> 3]! | (1 << (rowIndex & 7));
    }
  }

  return arrow.makeData({
    type: timingType,
    length: rowCount,
    nullCount,
    ...(nullBitmap ? { nullBitmap } : {}),
    children: [
      arrow.vectorFromArray(statusCodes, new arrow.Uint8()).data[0]!,
      arrow.vectorFromArray(startTimes, new arrow.Float64()).data[0]!,
      arrow.vectorFromArray(endTimes, new arrow.Float64()).data[0]!,
      arrow.vectorFromArray(durations, new arrow.Float64()).data[0]!,
    ],
  });
}

/** Borrows complete timing scalar arrays and normalizes malformed row counts only on fallback. */
function normalizeTraceSpanArrowTimingColumn(
  values: ReadonlyArray<number | null>,
  rowCount: number,
): ReadonlyArray<number | null> {
  return values.length === rowCount
    ? values
    : Array.from({ length: rowCount }, (_, rowIndex) => values[rowIndex] ?? null);
}

/**
 * Builds an Arrow `Uint8` vector for compact mask columns.
 */
function buildArrowUint8Vector(
  values: ReadonlyArray<number | null | undefined> | Uint8Array | undefined,
  rowCount: number,
): arrow.Vector<arrow.Uint8> {
  if (values instanceof Uint8Array && values.length === rowCount) {
    return arrow.makeVector({
      type: new arrow.Uint8(),
      length: values.length,
      nullCount: 0,
      data: values,
    }) as arrow.Vector<arrow.Uint8>;
  }

  const data = new Uint8Array(rowCount);
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    data[rowIndex] = values?.[rowIndex] ?? 0;
  }
  return arrow.makeVector({
    type: new arrow.Uint8(),
    length: data.length,
    nullCount: 0,
    data,
  }) as arrow.Vector<arrow.Uint8>;
}

/**
 * Builds an Arrow `Utf8` vector, using a flat ASCII buffer for common trace identifier columns.
 */
export function buildArrowUtf8Vector(values: ReadonlyArray<string>): arrow.Vector<arrow.Utf8> {
  const asciiData = buildAsciiUtf8Data(values);
  if (!asciiData) {
    return arrow.vectorFromArray(values, new arrow.Utf8());
  }
  return arrow.makeVector(
    arrow.makeData({
      type: new arrow.Utf8(),
      length: values.length,
      nullCount: 0,
      valueOffsets: asciiData.offsets,
      data: asciiData.data,
    }),
  ) as arrow.Vector<arrow.Utf8>;
}

/**
 * Builds an Arrow `Float64` vector, reusing typed arrays when the caller already owns one.
 */
export function buildArrowFloat64Vector(
  values: ReadonlyArray<number> | Float64Array,
): arrow.Vector<arrow.Float64> {
  if (values instanceof Float64Array) {
    return arrow.makeVector({
      type: new arrow.Float64(),
      length: values.length,
      nullCount: 0,
      data: values,
    }) as arrow.Vector<arrow.Float64>;
  }
  return arrow.vectorFromArray(values, new arrow.Float64());
}

/** Builds one graph-global Arrow event table from pre-serialized row objects. */
export function buildArrowTraceEventTableFromRows(
  rows: ReadonlyArray<TraceEventArrowRow>,
): ArrowTraceEventTable {
  return buildArrowTraceEventTableFromRowsInternal(rows);
}

/** Builds one graph-global Arrow event table from column-oriented event payloads. */
export function buildArrowTraceEventTableFromColumns(
  columns: TraceEventArrowColumns,
): ArrowTraceEventTable {
  return buildArrowTraceEventTableFromColumnsInternal(columns);
}

function buildSameProcessDependencyTablesByProcessId(
  processes: ReadonlyArray<TraceProcessChunkSource>,
): Readonly<Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>> {
  return Object.fromEntries(
    processes.map((process) => [
      process.processId as TraceProcessId,
      buildArrowTraceSameProcessDependencyTable(process.sameProcessDependencies ?? []),
    ]),
  ) as Readonly<Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>>;
}

/**
 * Builds one process-local Arrow dependency table from JSON-safe or normalized dependency rows.
 */
export function buildArrowTraceSameProcessDependencyTable(
  dependencies: ReadonlyArray<TraceSameProcessDependency | JSONTraceSameProcessDependency>,
): ArrowTraceSameProcessDependencyTable {
  return buildArrowTraceSameProcessDependencyTableFromColumns({
    dependencyId: dependencies.map((dependency) => dependency.dependencyId),
    startSpanRef: dependencies.map((dependency) => dependency.startSpanRef ?? null),
    startSpanId: dependencies.map((dependency) => dependency.startSpanId),
    endSpanRef: dependencies.map((dependency) => dependency.endSpanRef ?? null),
    endSpanId: dependencies.map((dependency) => dependency.endSpanId),
    waitMode: dependencies.map((dependency) => dependency.waitMode),
    bidirectional: dependencies.map((dependency) => dependency.bidirectional),
    waitTimeMs: dependencies.map((dependency) => dependency.waitTimeMs),
    keywords: dependencies.map((dependency) => Array.from(dependency.keywords ?? [])),
    hasParentKeyword: dependencies.map((dependency) =>
      hasParentDependencyKeyword(dependency.keywords),
    ),
    userDataJson: dependencies.map((dependency) =>
      dependency.userData == null ? null : serializeArrowTraceJson(dependency.userData),
    ),
  });
}

/**
 * Builds canonical parent dependency columns without materializing constant row values.
 *
 * Parent edges are always unidirectional and contain exactly the `PARENT` keyword. Their
 * physical Arrow schema, validity bitmaps, list offsets, packed Bool padding, and scalar values
 * match the generic same-process dependency builder without staging repeated JavaScript arrays.
 */
export function buildArrowTraceParentDependencyTableFromColumns(
  columns: TraceParentDependencyArrowColumns,
): ArrowTraceSameProcessDependencyTable {
  const rowCount = columns.waitMode.length;
  if (
    columns.dependencyId.length !== rowCount ||
    columns.startSpanRef.length !== rowCount ||
    columns.startSpanId.length !== rowCount ||
    columns.endSpanRef.length !== rowCount ||
    columns.endSpanId.length !== rowCount ||
    columns.waitTimeMs.length !== rowCount ||
    columns.userDataJson.length !== rowCount
  ) {
    throw new Error('Expected parent dependency columns to preserve row count.');
  }

  const waitModeCodes = new Uint8Array(rowCount);
  const keywordFlags = new Uint8Array(rowCount);
  keywordFlags.fill(encodeTraceDependencyKeywordFlags([], true));
  const keywordListOffsets = new Int32Array(rowCount + 1);
  const keywordValueOffsets = new Int32Array(rowCount + 1);
  const keywordValues = new Uint8Array(rowCount * 6);
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    waitModeCodes[rowIndex] = encodeTraceDependencyWaitModeCode(columns.waitMode[rowIndex]!);
    keywordListOffsets[rowIndex + 1] = rowIndex + 1;
    const keywordOffset = rowIndex * 6;
    keywordValueOffsets[rowIndex + 1] = keywordOffset + 6;
    keywordValues[keywordOffset] = 80;
    keywordValues[keywordOffset + 1] = 65;
    keywordValues[keywordOffset + 2] = 82;
    keywordValues[keywordOffset + 3] = 69;
    keywordValues[keywordOffset + 4] = 78;
    keywordValues[keywordOffset + 5] = 84;
  }

  const keywordChild = arrow.makeData({
    type: new arrow.Utf8(),
    length: rowCount,
    nullCount: 0,
    valueOffsets: keywordValueOffsets,
    data: keywordValues,
  });
  const keywordVector = arrow.makeVector(
    arrow.makeData({
      type: new arrow.List(new arrow.Field('item', new arrow.Utf8(), false)),
      length: rowCount,
      nullCount: 0,
      valueOffsets: keywordListOffsets,
      child: keywordChild,
    }),
  );
  const packedBooleanByteLength = Math.max(64, Math.ceil(rowCount / 512) * 64);
  const bidirectionalVector = arrow.makeVector(
    arrow.makeData({
      type: new arrow.Bool(),
      length: rowCount,
      nullCount: 0,
      data: new Uint8Array(packedBooleanByteLength),
    }),
  );

  return new arrow.Table({
    dependencyId: buildArrowUtf8Vector(columns.dependencyId),
    startSpanRef:
      rowCount === 0
        ? buildArrowNullableFloat64Vector(columns.startSpanRef, rowCount)
        : arrow.vectorFromArray(columns.startSpanRef, new arrow.Float64()),
    startSpanId: buildArrowUtf8Vector(columns.startSpanId),
    endSpanRef:
      rowCount === 0
        ? buildArrowNullableFloat64Vector(columns.endSpanRef, rowCount)
        : arrow.vectorFromArray(columns.endSpanRef, new arrow.Float64()),
    endSpanId: buildArrowUtf8Vector(columns.endSpanId),
    waitModeCode: buildArrowUint8Vector(waitModeCodes, rowCount),
    bidirectional: bidirectionalVector,
    waitTimeMs: buildArrowFloat64Vector(columns.waitTimeMs),
    keywords: keywordVector,
    keywordFlags: buildArrowUint8Vector(keywordFlags, rowCount),
    userDataJson: arrow.vectorFromArray(columns.userDataJson, new arrow.Utf8()),
  }) as unknown as ArrowTraceSameProcessDependencyTable;
}

/**
 * Builds one process-local Arrow dependency table from column-oriented dependency payloads.
 */
export function buildArrowTraceSameProcessDependencyTableFromColumns(
  columns: TraceSameProcessDependencyArrowColumns,
): ArrowTraceSameProcessDependencyTable {
  const rowCount = columns.waitMode.length;
  const keywords =
    columns.keywords ??
    columns.hasParentKeyword.map((hasParentKeyword) => (hasParentKeyword ? ['PARENT'] : []));
  return new arrow.Table({
    ...(columns.dependencyId ? { dependencyId: buildArrowUtf8Vector(columns.dependencyId) } : {}),
    startSpanRef: buildArrowNullableFloat64Vector(columns.startSpanRef, rowCount),
    ...(columns.startSpanId ? { startSpanId: buildArrowUtf8Vector(columns.startSpanId) } : {}),
    endSpanRef: buildArrowNullableFloat64Vector(columns.endSpanRef, rowCount),
    ...(columns.endSpanId ? { endSpanId: buildArrowUtf8Vector(columns.endSpanId) } : {}),
    waitModeCode: buildArrowUint8Vector(
      columns.waitMode.map((waitMode) => encodeTraceDependencyWaitModeCode(waitMode)),
      rowCount,
    ),
    bidirectional: arrow.vectorFromArray(columns.bidirectional, new arrow.Bool()),
    waitTimeMs: buildArrowFloat64Vector(columns.waitTimeMs),
    keywords: buildArrowUtf8ListVector(keywords),
    keywordFlags: buildArrowUint8Vector(
      keywords.map((dependencyKeywords, rowIndex) =>
        encodeTraceDependencyKeywordFlags(
          dependencyKeywords,
          columns.hasParentKeyword[rowIndex] === true,
        ),
      ),
      rowCount,
    ),
    ...(columns.userDataJson
      ? {
          userDataJson: arrow.vectorFromArray(
            normalizeNullableStringColumn(columns.userDataJson, rowCount),
            new arrow.Utf8(),
          ),
        }
      : {}),
  }) as unknown as ArrowTraceSameProcessDependencyTable;
}

/**
 * Mutates one same-process dependency table with finalized endpoint refs while preserving Arrow buffers.
 */
export function replaceArrowTraceSameProcessDependencyEndpointRefColumns(params: {
  /** Source dependency table whose endpoint-ref value buffers should be updated in place. */
  sourceTable: Readonly<ArrowTraceSameProcessDependencyTable>;
  /** Canonical runtime source span refs in same-process dependency row order. */
  startSpanRef: Array<number | null>;
  /** Canonical runtime destination span refs in same-process dependency row order. */
  endSpanRef: Array<number | null>;
}): ArrowTraceSameProcessDependencyTable {
  const rowCount = params.sourceTable.numRows;
  if (params.startSpanRef.length !== rowCount || params.endSpanRef.length !== rowCount) {
    throw new Error(
      'Expected replacement same-process dependency ref columns to preserve row count.',
    );
  }

  mutateArrowTableColumnValues({
    sourceTable: params.sourceTable,
    columnName: 'startSpanRef',
    values: params.startSpanRef,
    writeValue: writeSafeIntegerFloat64Value,
  });
  mutateArrowTableColumnValues({
    sourceTable: params.sourceTable,
    columnName: 'endSpanRef',
    values: params.endSpanRef,
    writeValue: writeSafeIntegerFloat64Value,
  });
  return params.sourceTable as ArrowTraceSameProcessDependencyTable;
}

/**
 * Mutates one fixed-width Arrow column in place while leaving table/data buffers stable.
 */
function mutateArrowTableColumnValues<TTable extends arrow.Table, TValue>(params: {
  /** Source table whose column value buffer should be updated in place. */
  readonly sourceTable: Readonly<TTable>;
  /** Existing column name to mutate. */
  readonly columnName: string;
  /** Row-aligned replacement values. */
  readonly values: ReadonlyArray<TValue | null>;
  /** Writes one value into the physical Arrow value buffer. */
  readonly writeValue: (values: unknown, rowIndex: number, value: TValue | null) => void;
}): void {
  const table = params.sourceTable as TTable;
  const columnIndex = table.schema.fields.findIndex((field) => field.name === params.columnName);
  if (columnIndex < 0) {
    throw new Error(`Expected Arrow table column ${params.columnName}.`);
  }
  if (params.values.length !== table.numRows) {
    throw new Error(
      `Expected replacement Arrow column ${params.columnName} to preserve row count.`,
    );
  }

  const column = table.getChildAt(columnIndex);
  if (!column) {
    throw new Error(`Expected Arrow table column ${params.columnName}.`);
  }

  let rowOffset = 0;
  for (const data of column.data) {
    const valueBuffer = data?.values;
    if (!data || !valueBuffer) {
      throw new Error(`Expected mutable Arrow values for ${params.columnName}.`);
    }
    for (let rowIndex = 0; rowIndex < data.length; rowIndex += 1) {
      const value = params.values[rowOffset + rowIndex] ?? null;
      data.setValid(rowIndex, value != null);
      params.writeValue(valueBuffer, data.offset + rowIndex, value);
    }
    rowOffset += data.length;
  }
}

/** Writes one optional Float64 value into an Arrow value buffer. */
function writeFloat64Value(values: unknown, rowIndex: number, value: number | null): void {
  (values as Float64Array)[rowIndex] = value ?? 0;
}

/** Writes one optional safe-integer runtime ref into an Arrow Float64 value buffer. */
function writeSafeIntegerFloat64Value(
  values: unknown,
  rowIndex: number,
  value: number | null,
): void {
  assertNullableSafeIntegerRef(value, 'runtime ref', rowIndex);
  writeFloat64Value(values, rowIndex, value);
}

/**
 * Builds one graph-global Arrow cross-process dependency table from normalized dependencies.
 */
export function buildArrowTraceCrossProcessDependencyTable(
  dependencies: ReadonlyArray<TraceCrossProcessDependency>,
): ArrowTraceCrossProcessDependencyTable {
  const columns = {
    dependencyId: [] as string[],
    endpointId: [] as string[],
    startRankNum: [] as number[],
    endRankNum: [] as number[],
    startSpanRef: [] as Array<number | null>,
    startSpanId: [] as string[],
    endSpanRef: [] as Array<number | null>,
    endSpanId: [] as string[],
    waitMode: [] as string[],
    bidirectional: [] as boolean[],
    topology: [] as string[],
    waitTimeMs: [] as number[],
    waiting: [] as boolean[],
    waitNotFinished: [] as boolean[],
    keywords: [] as string[][],
    hasParentKeyword: [] as boolean[],
    userDataJson: [] as Array<string | null>,
  };
  for (const dependency of dependencies) {
    columns.dependencyId.push(dependency.dependencyId);
    columns.endpointId.push(dependency.endpointId);
    columns.startRankNum.push(dependency.startRankNum);
    columns.endRankNum.push(dependency.endRankNum);
    columns.startSpanRef.push(dependency.startSpanRef ?? null);
    columns.startSpanId.push(dependency.startSpanId);
    columns.endSpanRef.push(dependency.endSpanRef ?? null);
    columns.endSpanId.push(dependency.endSpanId);
    columns.waitMode.push(dependency.waitMode);
    columns.bidirectional.push(dependency.bidirectional);
    columns.topology.push(dependency.topology);
    columns.waitTimeMs.push(dependency.waitTimeMs);
    columns.waiting.push(dependency.waiting);
    columns.waitNotFinished.push(dependency.waitNotFinished);
    columns.keywords.push(Array.from(dependency.keywords));
    columns.hasParentKeyword.push(hasParentDependencyKeyword(dependency.keywords));
    columns.userDataJson.push(
      dependency.userData == null ? null : serializeArrowTraceJson(dependency.userData),
    );
  }

  return new arrow.Table({
    dependencyId: arrow.vectorFromArray(columns.dependencyId, new arrow.Utf8()),
    endpointId: arrow.vectorFromArray(columns.endpointId, new arrow.Utf8()),
    startRankNum: arrow.vectorFromArray(columns.startRankNum, new arrow.Int32()),
    endRankNum: arrow.vectorFromArray(columns.endRankNum, new arrow.Int32()),
    startSpanRef: buildArrowNullableFloat64Vector(
      columns.startSpanRef,
      columns.dependencyId.length,
    ),
    startSpanId: arrow.vectorFromArray(columns.startSpanId, new arrow.Utf8()),
    endSpanRef: buildArrowNullableFloat64Vector(columns.endSpanRef, columns.dependencyId.length),
    endSpanId: arrow.vectorFromArray(columns.endSpanId, new arrow.Utf8()),
    waitMode: arrow.vectorFromArray(columns.waitMode, new arrow.Utf8()),
    bidirectional: arrow.vectorFromArray(columns.bidirectional, new arrow.Bool()),
    topology: arrow.vectorFromArray(columns.topology, new arrow.Utf8()),
    waitTimeMs: arrow.vectorFromArray(columns.waitTimeMs, new arrow.Float64()),
    waiting: arrow.vectorFromArray(columns.waiting, new arrow.Bool()),
    waitNotFinished: arrow.vectorFromArray(columns.waitNotFinished, new arrow.Bool()),
    keywords: arrow.vectorFromArray(
      columns.keywords,
      new arrow.List(new arrow.Field('item', new arrow.Utf8())),
    ),
    hasParentKeyword: arrow.vectorFromArray(columns.hasParentKeyword, new arrow.Bool()),
    userDataJson: arrow.vectorFromArray(columns.userDataJson, new arrow.Utf8()),
  }) as unknown as ArrowTraceCrossProcessDependencyTable;
}

/** Recognizes parent dependency labels in JSON keyword arrays and normalized runtime sets. */
function hasParentDependencyKeyword(keywords: Iterable<string> = []): boolean {
  for (const keyword of keywords) {
    if (keyword.toUpperCase() === PARENT_DEPENDENCY_KEYWORD) {
      return true;
    }
  }
  return false;
}

/** Groups lightweight process-owned instant or counter metadata by its thread identifier. */
function buildTraceProcessItemsByThread<Item extends { threadId: string }>(
  items: readonly Item[],
): Record<string, Item[]> {
  const itemsByThread: Record<string, Item[]> = {};
  for (const item of items) {
    const threadItems = itemsByThread[item.threadId] ?? [];
    threadItems.push(item);
    itemsByThread[item.threadId] = threadItems;
  }
  return itemsByThread;
}

/** Removes ingestion-only dependency object arrays from persisted graph process metadata. */
function stripArrowTraceProcessDependencyMetadata(
  process: ArrowTraceProcessMetadata,
): ArrowTraceProcessMetadata {
  const { sameProcessDependencies: _sameProcessDependencies, ...metadata } = process;
  return metadata;
}

type DeclaredSpanAttributePrimitive = string | number | bigint | boolean;
/** Resolves one declared attribute directly from a process-local source row. */
type DeclaredSpanAttributeReader = NonNullable<
  BuildArrowTraceSpanTableOptions['readSpanAttributeValue']
>;
type DeclaredSpanAttributeValue =
  DeclaredSpanAttributePrimitive | readonly DeclaredSpanAttributePrimitive[] | null;
type DeclaredSpanAttributeNode = {
  /** Child nodes keyed by one tuple-path segment. */
  readonly children: Map<string, DeclaredSpanAttributeNode>;
  /** Full tuple path for a declared leaf node. */
  path?: TraceSpanAttributePath;
};
type DeclaredSpanAttributeColumn = {
  /** Arrow field type for the projected column or struct child. */
  readonly type: arrow.DataType;
  /** Row-aligned normalized values accepted by the Arrow type. */
  readonly values: readonly unknown[];
};

/**
 * Builds optional Arrow span columns for declared primitive attribute paths.
 *
 * Nested paths become declared-only Arrow structs. Unsupported leaves remain null and do not
 * cause arbitrary nested source objects to enter the span table.
 */
function buildDeclaredSpanAttributeColumns(
  paths: readonly TraceSpanAttributePath[] | undefined,
  rows: readonly (Record<string, unknown> | undefined)[] | undefined,
  rowCount: number,
  readSpanAttributeValue?: DeclaredSpanAttributeReader,
): Record<string, arrow.Vector> {
  if (!paths?.length || (!rows && !readSpanAttributeValue)) {
    return {};
  }
  const readAttributeValue =
    readSpanAttributeValue ??
    ((rowIndex: number, path: TraceSpanAttributePath) =>
      readDeclaredSpanAttributeValue(rows?.[rowIndex], path));

  const root = createDeclaredSpanAttributeNode();
  for (const path of paths) {
    if (path.length === 0) {
      continue;
    }
    let node = root;
    for (const key of path) {
      let child = node.children.get(key);
      if (!child) {
        child = createDeclaredSpanAttributeNode();
        node.children.set(key, child);
      }
      node = child;
    }
    node.path = path;
  }

  const columns: Record<string, arrow.Vector> = {};
  for (const [key, node] of root.children) {
    const column = buildDeclaredSpanAttributeColumn(node, readAttributeValue, rowCount);
    if (column) {
      columns[key] = arrow.vectorFromArray(column.values, column.type);
    }
  }
  return columns;
}

/** Creates one mutable declared-attribute path tree node. */
function createDeclaredSpanAttributeNode(): DeclaredSpanAttributeNode {
  return { children: new Map() };
}

/** Builds one declared leaf column or struct subtree from row-aligned source objects. */
function buildDeclaredSpanAttributeColumn(
  node: DeclaredSpanAttributeNode,
  readSpanAttributeValue: DeclaredSpanAttributeReader,
  rowCount: number,
): DeclaredSpanAttributeColumn | null {
  if (node.path) {
    return buildDeclaredSpanAttributeLeafColumn(node.path, readSpanAttributeValue, rowCount);
  }

  const children = [...node.children].flatMap(([key, child]) => {
    const column = buildDeclaredSpanAttributeColumn(child, readSpanAttributeValue, rowCount);
    return column ? [[key, column] as const] : [];
  });
  if (children.length === 0) {
    return null;
  }

  return {
    type: new arrow.Struct(
      children.map(([key, column]) => new arrow.Field(key, column.type, true)),
    ),
    values: Array.from({ length: rowCount }, (_, rowIndex) =>
      Object.fromEntries(children.map(([key, column]) => [key, column.values[rowIndex] ?? null])),
    ),
  };
}

/** Builds one declared primitive leaf column and drops incompatible row values. */
function buildDeclaredSpanAttributeLeafColumn(
  path: TraceSpanAttributePath,
  readSpanAttributeValue: DeclaredSpanAttributeReader,
  rowCount: number,
): DeclaredSpanAttributeColumn | null {
  let firstValue: Exclude<DeclaredSpanAttributeValue, null> | null = null;
  let values: DeclaredSpanAttributeValue[] | null = null;

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const value = normalizeDeclaredSpanAttributeValue(readSpanAttributeValue(rowIndex, path));
    if (value == null) {
      continue;
    }
    if (firstValue === null) {
      firstValue = value;
      values = new Array<DeclaredSpanAttributeValue>(rowCount).fill(null);
    }
    if (isDeclaredSpanAttributeValueCompatible(value, firstValue)) {
      values![rowIndex] = value;
    }
  }

  if (firstValue === null || values === null) {
    return null;
  }
  return {
    type: getDeclaredSpanAttributeArrowType(firstValue),
    values,
  };
}

/** Reads a declared process-span attribute without cloning or enumerating span user data. */
function readDeclaredProcessSpanAttributeValue(
  span: TraceSpan | JSONTraceSpan | undefined,
  processId: string,
  path: TraceSpanAttributePath,
): unknown {
  const rootKey = path[0];
  if (rootKey === 'processId') {
    return path.length === 1 ? processId : undefined;
  }

  const userData = span?.userData;
  if (
    rootKey == null ||
    userData == null ||
    !Object.prototype.propertyIsEnumerable.call(userData, rootKey)
  ) {
    return undefined;
  }
  return readDeclaredSpanAttributeValue(userData, path);
}

/** Reads one declared path from an ingestion-only source object. */
function readDeclaredSpanAttributeValue(
  source: Record<string, unknown> | undefined,
  path: TraceSpanAttributePath,
): unknown {
  let value: unknown = source;
  for (const key of path) {
    if (value == null || typeof value !== 'object' || Array.isArray(value) || !(key in value)) {
      return undefined;
    }
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** Accepts only primitive leaves and homogeneous primitive arrays of at most eight values. */
function normalizeDeclaredSpanAttributeValue(value: unknown): DeclaredSpanAttributeValue {
  if (typeof value === 'string' || typeof value === 'bigint' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) {
    return null;
  }
  const normalized = value.map((entry) => normalizeDeclaredSpanAttributePrimitive(entry));
  const first = normalized[0];
  if (
    normalized.some((entry) => entry == null) ||
    (first != null && normalized.some((entry) => typeof entry !== typeof first))
  ) {
    return null;
  }
  return normalized as readonly DeclaredSpanAttributePrimitive[];
}

/** Normalizes one supported primitive attribute leaf. */
function normalizeDeclaredSpanAttributePrimitive(
  value: unknown,
): DeclaredSpanAttributePrimitive | null {
  if (typeof value === 'string' || typeof value === 'bigint' || typeof value === 'boolean') {
    return value;
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Resolves the Arrow type for one normalized declared attribute value. */
function getDeclaredSpanAttributeArrowType(value: Exclude<DeclaredSpanAttributeValue, null>) {
  if (Array.isArray(value)) {
    const item = value[0];
    const itemType =
      typeof item === 'string'
        ? new arrow.Utf8()
        : typeof item === 'bigint'
          ? new arrow.Int64()
          : typeof item === 'boolean'
            ? new arrow.Bool()
            : new arrow.Float64();
    return new arrow.List(new arrow.Field('item', itemType, true));
  }
  if (typeof value === 'string') {
    return new arrow.Utf8();
  }
  if (typeof value === 'bigint') {
    return new arrow.Int64();
  }
  if (typeof value === 'boolean') {
    return new arrow.Bool();
  }
  return new arrow.Float64();
}

/** Returns whether one normalized row value matches the selected column type. */
function isDeclaredSpanAttributeValueCompatible(
  value: Exclude<DeclaredSpanAttributeValue, null>,
  firstValue: Exclude<DeclaredSpanAttributeValue, null>,
): boolean {
  if (Array.isArray(firstValue)) {
    return (
      Array.isArray(value) &&
      (firstValue.length === 0 || value.length === 0 || typeof value[0] === typeof firstValue[0])
    );
  }
  return !Array.isArray(value) && typeof value === typeof firstValue;
}

/**
 * Normalizes an optional row-aligned list column to the requested sidecar row count.
 */
function normalizeSidecarListColumn<T>(
  column: ReadonlyArray<readonly T[]> | undefined,
  rowCount: number,
): Array<readonly T[]> {
  return Array.from({ length: rowCount }, (_, rowIndex) => column?.[rowIndex] ?? []);
}

/**
 * Normalizes an optional row-aligned nullable string column to the requested sidecar row count.
 */
function normalizeNullableStringColumn(
  column: ReadonlyArray<string | null | undefined> | undefined,
  rowCount: number,
): Array<string | null> {
  return Array.from({ length: rowCount }, (_, rowIndex) => column?.[rowIndex] ?? null);
}

/** Builds a nullable Utf8 vector without allocating offsets for columns containing only nulls. */
function buildArrowNullableUtf8Vector(
  values: ReadonlyArray<string | null | undefined> | undefined,
  rowCount: number,
): arrow.Vector<arrow.Utf8> {
  if (!hasNonNullArrowColumnValue(values, rowCount)) {
    return arrow.makeVector(
      arrow.makeData({
        type: new arrow.Utf8(),
        length: rowCount,
        nullCount: rowCount,
        nullBitmap: new Uint8Array(Math.ceil(rowCount / 8)),
        valueOffsets: new Int32Array(0),
        data: new Uint8Array(0),
      }),
    ) as arrow.Vector<arrow.Utf8>;
  }

  return arrow.vectorFromArray(normalizeNullableStringColumn(values, rowCount), new arrow.Utf8());
}

/**
 * Builds a nullable Float64 vector for optional span refs.
 */
function buildArrowNullableFloat64Vector(
  values: ReadonlyArray<number | null | undefined> | Float64Array | undefined,
  rowCount: number,
): arrow.Vector<arrow.Float64> {
  if (values instanceof Float64Array) {
    if (values.length !== rowCount) {
      throw new Error('Expected Float64 span column to preserve row count.');
    }
    return buildArrowFloat64Vector(values);
  }

  if (!hasNonNullArrowColumnValue(values, rowCount)) {
    return arrow.makeVector(
      arrow.makeData({
        type: new arrow.Float64(),
        length: rowCount,
        nullCount: rowCount,
        nullBitmap: new Uint8Array(Math.ceil(rowCount / 8)),
        data: new Float64Array(0),
      }),
    ) as arrow.Vector<arrow.Float64>;
  }

  return arrow.vectorFromArray(
    Array.from({ length: rowCount }, (_, rowIndex) => values?.[rowIndex] ?? null),
    new arrow.Float64(),
  );
}

/** Returns whether an optional row-aligned column contains at least one non-null value. */
function hasNonNullArrowColumnValue(
  values: ReadonlyArray<unknown> | undefined,
  rowCount: number,
): boolean {
  const valueCount = Math.min(values?.length ?? 0, rowCount);
  for (let rowIndex = 0; rowIndex < valueCount; rowIndex += 1) {
    if (values?.[rowIndex] != null) {
      return true;
    }
  }
  return false;
}

/**
 * Builds one nullable Float64 owner-ref vector while preserving already-owned typed buffers.
 *
 * Array inputs are normalized and validated in the same row pass that prepares Arrow values.
 * Float64 inputs require one validation pass before their buffer is borrowed by identity.
 */
function buildArrowNullableOwnerRefFloat64Vector(
  values: ReadonlyArray<number | null | undefined> | Float64Array | undefined,
  rowCount: number,
  columnName: 'process_ref' | 'thread_ref',
): arrow.Vector<arrow.Float64> {
  if (values instanceof Float64Array) {
    if (values.length !== rowCount) {
      throw new Error(`Expected Float64 ${columnName} column to preserve row count.`);
    }
    for (let rowIndex = 0; rowIndex < values.length; rowIndex += 1) {
      assertNullableSafeIntegerRef(values[rowIndex] ?? null, columnName, rowIndex);
    }
    return buildArrowFloat64Vector(values);
  }

  return arrow.vectorFromArray(
    Array.from({ length: rowCount }, (_, rowIndex) => {
      const value = values?.[rowIndex] ?? null;
      assertNullableSafeIntegerRef(value, columnName, rowIndex);
      return value;
    }),
    new arrow.Float64(),
  );
}

/** Validates one nullable canonical runtime ref before storing it in Float64 Arrow data. */
function assertNullableSafeIntegerRef(
  value: number | null,
  columnName: string,
  rowIndex: number,
): void {
  if (value != null && !Number.isSafeInteger(value)) {
    throw new Error(`Expected ${columnName}[${rowIndex}] to be null or a safe integer.`);
  }
}

/**
 * Builds an Arrow `List<Utf8>` vector for row-aligned keyword columns.
 */
function buildArrowUtf8ListVector(
  rows: ReadonlyArray<readonly string[]>,
): arrow.Vector<arrow.List<arrow.Utf8>> {
  const listOffsets = new Int32Array(rows.length + 1);
  let childValueCount = 0;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    childValueCount += rows[rowIndex]?.length ?? 0;
    listOffsets[rowIndex + 1] = childValueCount;
  }

  const flattenedValues = new Array<string>(childValueCount);
  let childValueIndex = 0;
  for (const row of rows) {
    for (const value of row) {
      flattenedValues[childValueIndex] = value;
      childValueIndex += 1;
    }
  }

  const asciiData = buildAsciiUtf8Data(flattenedValues);
  if (!asciiData) {
    return arrow.vectorFromArray(
      rows.map((row) => [...row]),
      new arrow.List(new arrow.Field('item', new arrow.Utf8(), false)),
    );
  }

  const child = arrow.makeData({
    type: new arrow.Utf8(),
    length: flattenedValues.length,
    nullCount: 0,
    valueOffsets: asciiData.offsets,
    data: asciiData.data,
  });
  return arrow.makeVector(
    arrow.makeData({
      type: new arrow.List(new arrow.Field('item', new arrow.Utf8(), false)),
      length: rows.length,
      nullCount: 0,
      valueOffsets: listOffsets,
      child,
    }),
  ) as arrow.Vector<arrow.List<arrow.Utf8>>;
}

function buildAsciiUtf8Data(values: ReadonlyArray<string>): {
  offsets: Int32Array;
  data: Uint8Array;
} | null {
  const offsets = new Int32Array(values.length + 1);
  let byteLength = 0;
  for (let rowIndex = 0; rowIndex < values.length; rowIndex += 1) {
    const value = values[rowIndex];
    if (typeof value !== 'string') {
      return null;
    }
    for (let charIndex = 0; charIndex < value.length; charIndex += 1) {
      if (value.charCodeAt(charIndex) > 0x7f) {
        return null;
      }
    }
    byteLength += value.length;
    offsets[rowIndex + 1] = byteLength;
  }

  const data = new Uint8Array(byteLength);
  let byteOffset = 0;
  for (const value of values) {
    for (let charIndex = 0; charIndex < value.length; charIndex += 1) {
      data[byteOffset] = value.charCodeAt(charIndex);
      byteOffset += 1;
    }
  }
  return { offsets, data };
}

/** Appends one ingestion-only span directly into canonical Arrow staging columns. */
function appendTraceSpanArrowColumns(
  columns: MutableTraceSpanArrowColumns,
  span: TraceSpan | JSONTraceSpan,
  processRef: ProcessRef,
  threadRef: ThreadRef | null,
): void {
  const primaryTiming = span.timings[span.primaryTimingKey];
  columns.process_ref.push(processRef);
  columns.thread_ref.push(threadRef);
  columns.span_id.push(span.spanId);
  columns.external_span_id ??= [];
  columns.external_span_id.push(null);
  columns.thread_id.push(span.threadId);
  columns.name.push(span.name);
  columns.source ??= [];
  columns.source.push(getTraceSpanUserDataSource(span.userData));
  columns.primary_timing_key.push(span.primaryTimingKey);
  columns.status.push(primaryTiming?.status ?? 'finished');
  columns.start_time_ms.push(primaryTiming?.startTimeMs ?? 0);
  columns.end_time_ms.push(primaryTiming?.endTimeMs ?? 0);
  columns.duration_ms.push(primaryTiming?.durationMs ?? 0);
  columns.layout_top_y ??= [];
  columns.layout_height ??= [];
  columns.layout_top_y.push(
    typeof span.layoutTopY === 'number' && Number.isFinite(span.layoutTopY)
      ? span.layoutTopY
      : null,
  );
  columns.layout_height.push(
    typeof span.layoutHeight === 'number' && Number.isFinite(span.layoutHeight)
      ? span.layoutHeight
      : null,
  );
}

/**
 * Convert row-oriented span payloads into column-oriented Arrow span payloads.
 */
function rowsToTraceSpanArrowColumns(
  rows: ReadonlyArray<TraceSpanArrowRow>,
): TraceSpanArrowColumns {
  return rows.reduce<MutableTraceSpanArrowColumns>((columns, row) => {
    columns.process_ref.push(row.process_ref ?? null);
    columns.thread_ref.push(row.thread_ref ?? null);
    columns.span_id.push(row.span_id);
    columns.external_span_id ??= [];
    columns.external_span_id.push(row.external_span_id ?? null);
    columns.thread_id.push(row.thread_id);
    columns.name.push(row.name);
    columns.source ??= [];
    columns.source.push(row.source ?? null);
    columns.primary_timing_key.push(row.primary_timing_key);
    columns.status.push(row.status);
    columns.start_time_ms.push(row.start_time_ms);
    columns.end_time_ms.push(row.end_time_ms);
    columns.duration_ms.push(row.duration_ms);
    columns.layout_top_y ??= [];
    columns.layout_height ??= [];
    columns.layout_top_y.push(row.layout_top_y ?? null);
    columns.layout_height.push(row.layout_height ?? null);
    return columns;
  }, createTraceSpanArrowColumns());
}

/**
 * Create an empty column-oriented span payload container.
 */
function createTraceSpanArrowColumns(): MutableTraceSpanArrowColumns {
  return {
    process_ref: [],
    thread_ref: [],
    span_id: [],
    external_span_id: [],
    thread_id: [],
    name: [],
    source: [],
    primary_timing_key: [],
    status: [],
    start_time_ms: [],
    end_time_ms: [],
    duration_ms: [],
    layout_top_y: [],
    layout_height: [],
  };
}

function getColumn<T>(table: ArrowTraceSpanTable, columnName: string) {
  const column = (table as unknown as { getChild(name: string): unknown }).getChild(columnName);
  return (column ?? null) as { get(index: number): T | null | undefined } | null;
}

/** Normalizes one Arrow numeric cell into a finite JavaScript number. */
function normalizeArrowNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'bigint') {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : null;
  }
  return null;
}

/** Normalizes one Arrow numeric cell into a safe packed span ref. */
function normalizeArrowSpanRef(value: unknown): SpanRef | null {
  const spanRef = normalizeArrowNumber(value);
  return spanRef != null && isSpanRef(spanRef) ? spanRef : null;
}

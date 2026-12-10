import { getArrowTraceChunkSpanTableRowIndex } from '../ingestion/arrow-trace';
import {
  encodeProcessThreadRef,
  getCounterRefChunkIndex,
  getInstantRefChunkIndex,
  getProcessRefIndex,
  getSameProcessDependencyRefProcessIndex,
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
  getThreadRefProcessIndex,
  getTraceRefKind,
} from './trace-id-encoder';

import type {
  ArrowTraceChunk,
  ArrowTraceSameProcessDependencyTable,
  ArrowTraceSpanSidecarTable,
  ArrowTraceSpanSidecarTableMap,
  ArrowTraceSpanTable,
} from '../ingestion/arrow-trace';
import type { TraceDataset } from '../trace-dataset';
import type {
  CounterRef,
  CrossProcessDependencyRef,
  EventRef,
  InstantRef,
  ProcessRef,
  SameProcessDependencyRef,
  ThreadRef,
  TraceRefKind,
} from './trace-id-encoder';
import type { TraceRuntimeEntityRefs } from './trace-runtime-entity-refs';
import type { SpanRef, TraceThreadId } from './trace-types';
import type * as arrow from 'apache-arrow';

/**
 * Narrow physical-chunk surface required by the runtime chunk registry.
 *
 * Canonical TraceDataset snapshots satisfy this shape directly. The registry reads retained
 * store-finalized chunks and source process metadata to verify instant/counter ref provenance;
 * process-local dependency tables and graph-global rows are not chunks.
 */
type TraceChunkRegistrySource = Pick<TraceDataset, 'chunks' | 'processes' | 'spanSidecarTableMap'>;

/** Row-backed trace ref families accepted by physical-chunk registry lookups. */
export type TraceChunkBackedRefKind = Extract<
  TraceRefKind,
  'span' | 'sameProcessDependency' | 'event' | 'crossProcessDependency' | 'instant' | 'counter'
>;

/** Runtime refs accepted by chunk lookup, including refs without physical chunk ownership. */
export type TraceChunkBackedRef =
  | SpanRef
  | SameProcessDependencyRef
  | CrossProcessDependencyRef
  | EventRef
  | InstantRef
  | CounterRef;

/** Runtime refs that can resolve to an owning process ref. */
export type TraceProcessOwnedRef = TraceChunkBackedRef | ThreadRef | ProcessRef;

/** Runtime refs that can resolve to an owning thread ref. */
export type TraceThreadOwnedRef = SpanRef | EventRef | InstantRef | CounterRef | ThreadRef;

/** Process and thread refs resolved from one loaded span row. */
export type TraceSpanOwnerRefs = {
  /** Owning process ref, when row owner data is available. */
  readonly processRef: ProcessRef | null;
  /** Owning thread ref, when row owner data is available. */
  readonly threadRef: ThreadRef | null;
};

/** Store-finalized runtime chunk metadata used to resolve row-backed runtime refs. */
export type TraceRuntimeChunk = ArrowTraceChunk & {
  /** Store-owned stable key for this loaded physical chunk. */
  readonly chunkKey: string;
  /** Canonical Arrow span table retained by this physical storage chunk. */
  readonly spanTable: ArrowTraceSpanTable;
  /** Row-aligned owner columns extracted from {@link TraceRuntimeChunk.spanTable}. */
  readonly spanColumns: TraceRuntimeSpanColumns;
  /** Borrowed keyword-list buffers prepared once for process-scoped canonical sidecars. */
  readonly spanKeywordColumns: TraceRuntimeSpanKeywordColumns | null;
  /** Resolved same-process Arrow dependency table owned by this storage chunk. */
  readonly resolvedSameProcessDependencyTable: ArrowTraceSameProcessDependencyTable;
  /** Optional row-aligned Arrow sidecar table for this chunk. */
  readonly spanSidecarTable?: ArrowTraceSpanSidecarTable;
  /** Process refs represented by rows in this chunk. */
  readonly processRefs: readonly ProcessRef[];
  /** Process-local thread refs indexed by process-local thread row. */
  readonly threadRefs: readonly ThreadRef[];
  /** Process-local thread refs keyed by ingestion stream id. */
  readonly threadRefById: ReadonlyMap<TraceThreadId, ThreadRef>;
};

/** Minimal Arrow vector surface used by runtime chunk owner accessors. */
type ColumnVector<Value> = {
  /** Returns the value stored at one Arrow row index. */
  get(index: number): Value | null | undefined;
};

/** Span owner vectors reused by runtime chunk owner accessors. */
type TraceRuntimeSpanColumns = {
  /** Runtime process ref column. */
  readonly processRef: ColumnVector<unknown> | null;
  /** Runtime thread ref column. */
  readonly threadRef: ColumnVector<unknown> | null;
  /** Runtime thread id column. */
  readonly threadId: ColumnVector<TraceThreadId> | null;
};

/** Borrowed Arrow list buffers and scalar child vector for allocation-light keyword reads. */
export type TraceRuntimeSpanKeywordColumns = {
  /** Single Arrow list batch retaining row validity and its shared child data. */
  readonly listData: arrow.Data<arrow.List<arrow.Utf8>>;
  /** Canonical row-to-keyword boundaries borrowed directly from the list data. */
  readonly offsets: Int32Array;
  /** Scalar UTF-8 keyword values extracted once from the owning list column. */
  readonly values: arrow.Vector<arrow.Utf8>;
};

/** Loaded span chunk and canonical Arrow row resolved from one span ref. */
type TraceSpanChunkRow = {
  /** Loaded runtime chunk containing the span row. */
  readonly chunk: TraceRuntimeChunk;
  /** Canonical Arrow span-table row index inside the loaded chunk. */
  readonly rowIndex: number;
};

/** Registry that resolves tagged numeric refs to chunks and owner refs. */
export type TraceChunkRegistry = {
  /** Loaded real storage chunks, each identified by its physical chunk index. */
  readonly chunks: readonly TraceRuntimeChunk[];
  /** Resolve the physical chunk for a span, instant, or counter ref when one is loaded. */
  readonly getChunkByRef: (ref: number) => TraceRuntimeChunk | null;
  /** Resolve the loaded chunk for a span ref without generic ref-kind dispatch. */
  readonly getSpanChunkByRef: (spanRef: SpanRef) => TraceRuntimeChunk | null;
  /** Resolve the owning process ref for a supported runtime ref. */
  readonly getProcessRefByRef: (ref: number) => ProcessRef | null;
  /** Resolve the owning thread ref for a supported runtime ref. */
  readonly getThreadRefByRef: (ref: number) => ThreadRef | null;
  /** Resolve both owner refs for one loaded span row with one row lookup. */
  readonly getSpanOwnerRefs: (spanRef: SpanRef) => TraceSpanOwnerRefs | null;
};

/** Builds the chunk registry from canonical store-finalized dataset chunks. */
export function buildTraceChunkRegistry(
  traceGraphTables: Readonly<TraceChunkRegistrySource>,
  runtimeEntityRefs: Readonly<TraceRuntimeEntityRefs>,
): TraceChunkRegistry {
  const chunks = traceGraphTables.chunks.map((chunk) =>
    buildTraceChunk(chunk, runtimeEntityRefs, traceGraphTables.spanSidecarTableMap),
  );
  const chunkByIndex = new Map(chunks.map((chunk) => [chunk.chunkIndex, chunk] as const));

  return {
    chunks,
    getChunkByRef: (ref) => getChunkByRef(traceGraphTables, runtimeEntityRefs, chunkByIndex, ref),
    getSpanChunkByRef: (spanRef) => chunkByIndex.get(getSpanRefChunkIndex(spanRef)) ?? null,
    getProcessRefByRef: (ref) => getProcessRefByRef(runtimeEntityRefs, chunkByIndex, ref),
    getThreadRefByRef: (ref) => getThreadRefByRef(runtimeEntityRefs, chunkByIndex, ref),
    getSpanOwnerRefs: (spanRef) => getSpanOwnerRefs(chunkByIndex, spanRef),
  };
}

/**
 * Attach owner lookup helpers to one row-backed storage chunk.
 */
function buildTraceChunk(
  chunk: ArrowTraceChunk,
  runtimeEntityRefs: Readonly<TraceRuntimeEntityRefs>,
  spanSidecarTableMap: ArrowTraceSpanSidecarTableMap | undefined,
): TraceRuntimeChunk {
  const processId = chunk.processId;
  const processRefFromId = processId
    ? (runtimeEntityRefs.processRefById.get(processId) ?? null)
    : null;
  const processRefs =
    chunk.processRefs.length > 0
      ? chunk.processRefs
      : processRefFromId != null
        ? [processRefFromId]
        : [];
  const threadRefs = processRefs.flatMap(
    (processRef) => runtimeEntityRefs.threadRefsByProcessRef.get(processRef) ?? [],
  );
  return {
    ...chunk,
    spanColumns: readTraceRuntimeSpanColumns(chunk.spanTable),
    spanKeywordColumns: readTraceRuntimeSpanKeywordColumns(chunk, spanSidecarTableMap),
    processRefs,
    threadRefs,
    threadRefById: new Map(
      threadRefs.flatMap((threadRef) => {
        const threadId = runtimeEntityRefs.threadIdByRef.get(threadRef);
        return threadId ? [[threadId, threadRef] as const] : [];
      }),
    ),
  } satisfies TraceRuntimeChunk;
}

/**
 * Resolves a physically chunk-backed runtime ref to its loaded storage chunk.
 */
function getChunkByRef(
  traceGraphTables: Readonly<TraceChunkRegistrySource>,
  runtimeEntityRefs: Readonly<TraceRuntimeEntityRefs>,
  chunkByIndex: ReadonlyMap<number, TraceRuntimeChunk>,
  ref: number,
): TraceRuntimeChunk | null {
  const kind = getTraceRefKind(ref);
  switch (kind) {
    case 'span':
      return chunkByIndex.get(getSpanRefChunkIndex(ref as SpanRef)) ?? null;
    case 'sameProcessDependency':
    case 'event':
    case 'crossProcessDependency':
      return null;
    case 'instant': {
      const instantRef = ref as InstantRef;
      const instantId = runtimeEntityRefs.instantIdByRef.get(instantRef);
      const processRef = runtimeEntityRefs.processRefByInstantRef.get(instantRef);
      if (
        instantId == null ||
        processRef == null ||
        traceGraphTables.processes[getProcessRefIndex(processRef)]?.instantMap[instantId]
          ?.instantRef !== instantRef
      ) {
        return null;
      }
      return chunkByIndex.get(getInstantRefChunkIndex(instantRef)) ?? null;
    }
    case 'counter': {
      const counterRef = ref as CounterRef;
      const counterId = runtimeEntityRefs.counterIdByRef.get(counterRef);
      const processRef = runtimeEntityRefs.processRefByCounterRef.get(counterRef);
      if (
        counterId == null ||
        processRef == null ||
        traceGraphTables.processes[getProcessRefIndex(processRef)]?.counterMap[counterId]
          ?.counterRef !== counterRef
      ) {
        return null;
      }
      return chunkByIndex.get(getCounterRefChunkIndex(counterRef)) ?? null;
    }
    default:
      return null;
  }
}

/**
 * Resolves a runtime ref to an owning process ref when ownership is unambiguous.
 */
function getProcessRefByRef(
  runtimeEntityRefs: Readonly<TraceRuntimeEntityRefs>,
  chunkByIndex: ReadonlyMap<number, TraceRuntimeChunk>,
  ref: number,
): ProcessRef | null {
  const kind = getTraceRefKind(ref);
  switch (kind) {
    case 'process':
      return ref as ProcessRef;
    case 'thread':
      return runtimeEntityRefs.processRefByThreadRef.get(ref as ThreadRef) ?? null;
    case 'instant':
      return runtimeEntityRefs.processRefByInstantRef.get(ref as InstantRef) ?? null;
    case 'counter':
      return runtimeEntityRefs.processRefByCounterRef.get(ref as CounterRef) ?? null;
    case 'span':
      return getProcessRefBySpanRef(chunkByIndex, ref as SpanRef);
    case 'sameProcessDependency': {
      const processIndex = getSameProcessDependencyRefProcessIndex(ref as SameProcessDependencyRef);
      return runtimeEntityRefs.processRefs[processIndex] ?? null;
    }
    case 'event':
    case 'crossProcessDependency':
      return null;
    default:
      return null;
  }
}

/**
 * Resolves a runtime ref to an owning thread ref when ownership is unambiguous.
 */
function getThreadRefByRef(
  runtimeEntityRefs: Readonly<TraceRuntimeEntityRefs>,
  chunkByIndex: ReadonlyMap<number, TraceRuntimeChunk>,
  ref: number,
): ThreadRef | null {
  const kind = getTraceRefKind(ref);
  switch (kind) {
    case 'thread':
      return ref as ThreadRef;
    case 'span':
      return getThreadRefBySpanRef(chunkByIndex, ref as SpanRef);
    case 'event':
    case 'crossProcessDependency':
      return null;
    case 'instant':
      return runtimeEntityRefs.threadRefByInstantRef.get(ref as InstantRef) ?? null;
    case 'counter':
      return runtimeEntityRefs.threadRefByCounterRef.get(ref as CounterRef) ?? null;
    default:
      return null;
  }
}

/**
 * Resolves a span's owning thread from row-level owner data.
 */
function getThreadRefBySpanRef(
  chunkByIndex: ReadonlyMap<number, TraceRuntimeChunk>,
  spanRef: SpanRef,
): ThreadRef | null {
  const spanChunkRow = getSpanChunkRow(chunkByIndex, spanRef);
  return spanChunkRow ? getThreadRefBySpanRow(spanChunkRow.chunk, spanChunkRow.rowIndex) : null;
}

/** Resolves a span row to its owning thread ref from row-level owner data. */
function getThreadRefBySpanRow(chunk: TraceRuntimeChunk, rowIndex: number): ThreadRef | null {
  const threadRef = readArrowRefColumn(chunk.spanColumns.threadRef, rowIndex);
  const chunkProcessRef = chunk.processRefs.length === 1 ? (chunk.processRefs[0] ?? null) : null;
  if (
    threadRef != null &&
    (chunkProcessRef == null ||
      getThreadRefProcessIndex(threadRef as ThreadRef) === getProcessRefIndex(chunkProcessRef))
  ) {
    return threadRef as ThreadRef;
  }
  const threadId = readColumnValue(chunk.spanColumns.threadId, rowIndex);
  if (chunk.processId != null && threadId && chunk.processRefs.length === 1) {
    const threadRef = chunk.threadRefById.get(threadId);
    if (threadRef != null) {
      return threadRef;
    }
    const threadIndex = [...chunk.threadRefById.keys()].indexOf(threadId);
    if (threadIndex >= 0) {
      return encodeProcessThreadRef(getProcessRefIndex(chunk.processRefs[0]!), threadIndex);
    }
  }
  return threadId ? (chunk.threadRefById.get(threadId) ?? null) : null;
}

/** Resolves a span row to its owning process ref from row-level owner data. */
function getProcessRefBySpanRef(
  chunkByIndex: ReadonlyMap<number, TraceRuntimeChunk>,
  spanRef: SpanRef,
): ProcessRef | null {
  const spanChunkRow = getSpanChunkRow(chunkByIndex, spanRef);
  return spanChunkRow ? getProcessRefBySpanRow(spanChunkRow.chunk, spanChunkRow.rowIndex) : null;
}

/** Resolves a span row to its owning process ref from row-level owner data. */
function getProcessRefBySpanRow(chunk: TraceRuntimeChunk, rowIndex: number): ProcessRef | null {
  if (chunk.processId != null && chunk.processRefs.length === 1) {
    return chunk.processRefs[0] ?? null;
  }
  const processRef = readArrowRefColumn(chunk.spanColumns.processRef, rowIndex);
  if (processRef != null) {
    return processRef as ProcessRef;
  }
  return chunk.processRefs.length === 1 ? (chunk.processRefs[0] ?? null) : null;
}

/** Resolves both row-backed owner refs for one loaded span. */
function getSpanOwnerRefs(
  chunkByIndex: ReadonlyMap<number, TraceRuntimeChunk>,
  spanRef: SpanRef,
): TraceSpanOwnerRefs | null {
  const spanChunkRow = getSpanChunkRow(chunkByIndex, spanRef);
  if (!spanChunkRow) {
    return null;
  }
  return {
    processRef: getProcessRefBySpanRow(spanChunkRow.chunk, spanChunkRow.rowIndex),
    threadRef: getThreadRefBySpanRow(spanChunkRow.chunk, spanChunkRow.rowIndex),
  };
}

/** Resolves one loaded span ref to its chunk and canonical Arrow row. */
function getSpanChunkRow(
  chunkByIndex: ReadonlyMap<number, TraceRuntimeChunk>,
  spanRef: SpanRef,
): TraceSpanChunkRow | null {
  const chunk = chunkByIndex.get(getSpanRefChunkIndex(spanRef));
  if (!chunk) {
    return null;
  }
  const rowIndex = getArrowTraceChunkSpanTableRowIndex(chunk, getSpanRefRowIndex(spanRef));
  return rowIndex == null ? null : { chunk, rowIndex };
}

/**
 * Converts Arrow numeric ref values back to safe JavaScript numbers.
 */
function normalizeArrowRefNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? value : null;
  }
  if (typeof value === 'bigint') {
    const numberValue = Number(value);
    return Number.isSafeInteger(numberValue) ? numberValue : null;
  }
  return null;
}

/** Extracts runtime owner vectors from one span table. */
function readTraceRuntimeSpanColumns(spanTable: ArrowTraceSpanTable): TraceRuntimeSpanColumns {
  return {
    processRef: getTraceRuntimeSpanColumn(spanTable, 'process_ref'),
    threadRef: getTraceRuntimeSpanColumn(spanTable, 'thread_ref'),
    threadId: getTraceRuntimeSpanColumn(spanTable, 'thread_id'),
  };
}

/** Borrows canonical single-batch keyword buffers without retaining decoded row values. */
function readTraceRuntimeSpanKeywordColumns(
  chunk: ArrowTraceChunk,
  spanSidecarTableMap: ArrowTraceSpanSidecarTableMap | undefined,
): TraceRuntimeSpanKeywordColumns | null {
  const processId = chunk.processId;
  if (!processId) {
    return null;
  }

  const sidecarTable = spanSidecarTableMap?.[processId] ?? chunk.spanSidecarTable;
  if (!sidecarTable || sidecarTable.numRows !== chunk.spanTable.numRows) {
    return null;
  }

  const keywordColumn = sidecarTable.getChild('keywords');
  const listData = keywordColumn?.data.length === 1 ? keywordColumn.data[0] : null;
  const offsets = listData?.valueOffsets;
  // Some Chrome traces have no span keywords at all. The compact Arrow list then has a valid
  // zero-length child payload, but Arrow cannot construct a child Vector from that payload.
  if (listData?.children[0]?.length === 0) {
    return null;
  }
  let values: arrow.Vector<arrow.Utf8> | null = null;
  try {
    values = keywordColumn?.getChildAt(0) as arrow.Vector<arrow.Utf8> | null;
  } catch {
    // Keywords are optional display metadata. Older compact Arrow payloads can contain an empty
    // child shape that Arrow refuses to rehydrate, so ignore that sidecar instead of rejecting
    // an otherwise valid trace graph.
    return null;
  }
  if (!listData || !(offsets instanceof Int32Array) || !values) {
    return null;
  }

  return { listData, offsets, values };
}

/** Resolves one Arrow span-table vector by column name. */
function getTraceRuntimeSpanColumn<Value>(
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

/** Reads one typed value from an extracted Arrow column if the column exists. */
function readColumnValue<Value>(
  column: ColumnVector<Value> | null,
  rowIndex: number,
): Value | null {
  return column ? (column.get(rowIndex) ?? null) : null;
}

/** Reads one extracted Arrow ref column and normalizes numeric/bigint Arrow scalar values. */
function readArrowRefColumn(column: ColumnVector<unknown> | null, rowIndex: number): number | null {
  return normalizeArrowRefNumber(readColumnValue(column, rowIndex));
}

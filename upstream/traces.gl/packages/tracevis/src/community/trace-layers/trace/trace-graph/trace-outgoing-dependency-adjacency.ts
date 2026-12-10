import { traceDependencyKeywordFlagsHasParent } from '../ingestion/trace-dependency-arrow-fields';
import {
  decodeTraceRef,
  encodeCrossProcessDependencyRef,
  encodeLocalSpanRef,
  encodeSameProcessDependencyRef,
  isSpanRef,
} from './trace-id-encoder';

import type {
  ArrowTraceCrossProcessDependencyTable,
  ArrowTraceSameProcessDependencyTable,
} from '../ingestion/arrow-trace';
import type { TraceChunk } from '../trace-chunk';
import type { TraceDependencyRef } from './trace-id-encoder';
import type { SpanRef, TraceProcessId } from './trace-types';

/** Sparse canonical dependency refs aligned with rows in one loaded trace chunk. */
export type TraceChunkOutgoingDependencyAdjacency = {
  /** Dependency refs whose source is each chunk-local span row. */
  readonly outgoingDependencyRefsBySpanRow: readonly (readonly TraceDependencyRef[] | undefined)[];
  /** Dependency refs whose destination is each chunk-local span row. */
  readonly incomingDependencyRefsBySpanRow: readonly (readonly TraceDependencyRef[] | undefined)[];
  /** Parent dependency refs whose destination is each chunk-local span row. */
  readonly incomingParentDependencyRefsBySpanRow: readonly (
    readonly TraceDependencyRef[] | undefined
  )[];
};

/** Sparse directional dependency adjacency addressed directly by encoded span chunk index. */
export type TraceOutgoingDependencyAdjacency = readonly (
  TraceChunkOutgoingDependencyAdjacency | undefined
)[];

type MutableTraceChunkOutgoingDependencyAdjacency = {
  /** Snapshot-owned outgoing dependency buckets indexed by source span row. */
  outgoingDependencyRefsBySpanRow: Array<readonly TraceDependencyRef[] | undefined>;
  /** Snapshot-owned incoming dependency buckets indexed by destination span row. */
  incomingDependencyRefsBySpanRow: Array<readonly TraceDependencyRef[] | undefined>;
  /** Snapshot-owned incoming parent buckets used by parent-only traversals. */
  incomingParentDependencyRefsBySpanRow: Array<readonly TraceDependencyRef[] | undefined>;
};

type TraceTrustedDependencyColumnBatch<Values extends Float64Array | Uint8Array> = {
  /** Borrowed null-free Arrow values for one finalized dependency batch. */
  readonly values: Values;
  /** Number of dependency rows represented by the borrowed values. */
  readonly length: number;
};

type TraceTrustedDependencyBatch = {
  /** Inclusive dependency-table row where this aligned batch starts. */
  readonly rowStart: number;
  /** Borrowed canonical source span refs for this aligned batch. */
  readonly startSpanRefs: Float64Array;
  /** Borrowed canonical destination span refs for this aligned batch. */
  readonly endSpanRefs: Float64Array;
  /** Borrowed compact dependency keyword flags for this aligned batch. */
  readonly keywordFlags: Uint8Array;
};

/**
 * Builds canonical directional dependency adjacency for an initial immutable dataset snapshot.
 *
 * Same-process refs are read once from finalized chunk tables. Resolved cross-process refs are
 * attached to both loaded endpoint rows, while parent refs also enter the dedicated parent index.
 * Canonical Arrow dependency tables remain the authority for all dependency fields.
 */
export function buildTraceOutgoingDependencyAdjacency(params: {
  /** Finalized loaded chunks whose span rows own the sparse adjacency slots. */
  readonly chunks: readonly TraceChunk[];
  /** Canonical graph-global cross-process dependency rows. */
  readonly crossProcessDependencyTable: Readonly<ArrowTraceCrossProcessDependencyTable>;
  /** Canonical process ids indexed by packed same-process dependency process index. */
  readonly processIdsByIndex: readonly TraceProcessId[];
  /** Optional process-local dependency tables rebuilt for a row-selected dataset window. */
  readonly sameProcessDependencyTableMap?: Readonly<
    Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>
  >;
}): TraceOutgoingDependencyAdjacency {
  const adjacencyByChunkIndex = createTraceOutgoingDependencyAdjacencyForChunks(params.chunks);
  const mutableChunkIndexes = new Set<number>(params.chunks.map((chunk) => chunk.chunkIndex));
  const getMutableChunkAdjacency = createMutableChunkAdjacencyResolver({
    adjacencyByChunkIndex,
    mutableChunkIndexes,
  });
  addSameProcessOutgoingDependencyRefs({
    chunks: params.chunks,
    processIdsByIndex: params.processIdsByIndex,
    sameProcessDependencyTableMap: params.sameProcessDependencyTableMap,
    getMutableChunkAdjacency,
  });
  addCrossProcessOutgoingDependencyRefs({
    crossProcessDependencyTable: params.crossProcessDependencyTable,
    firstRowIndex: 0,
    getMutableChunkAdjacency,
  });
  return adjacencyByChunkIndex;
}

/**
 * Appends directional adjacency for newly loaded chunks and newly resolved cross-process edges.
 *
 * Existing chunk adjacency remains shared by identity unless a newly resolved cross-process edge
 * touches one of its source or destination rows.
 */
export function appendTraceOutgoingDependencyAdjacency(params: {
  /** Directional adjacency retained by the previous immutable dataset snapshot. */
  readonly previousAdjacency: TraceOutgoingDependencyAdjacency;
  /** Newly finalized chunks appended to the dataset. */
  readonly addedChunks: readonly TraceChunk[];
  /** Canonical appended graph-global cross-process dependency rows. */
  readonly crossProcessDependencyTable: Readonly<ArrowTraceCrossProcessDependencyTable>;
  /** Number of cross-process rows already represented by the previous adjacency. */
  readonly previousCrossProcessDependencyRowCount: number;
  /** Canonical process ids indexed by packed same-process dependency process index. */
  readonly processIdsByIndex: readonly TraceProcessId[];
}): TraceOutgoingDependencyAdjacency {
  const adjacencyByChunkIndex = [...params.previousAdjacency] as Array<
    TraceChunkOutgoingDependencyAdjacency | undefined
  >;
  const mutableChunkIndexes = new Set<number>();
  for (const chunk of params.addedChunks) {
    adjacencyByChunkIndex[chunk.chunkIndex] = createTraceChunkOutgoingDependencyAdjacency(
      chunk.spanTable.numRows,
    );
    mutableChunkIndexes.add(chunk.chunkIndex);
  }
  const getMutableChunkAdjacency = createMutableChunkAdjacencyResolver({
    adjacencyByChunkIndex,
    mutableChunkIndexes,
  });
  addSameProcessOutgoingDependencyRefs({
    chunks: params.addedChunks,
    processIdsByIndex: params.processIdsByIndex,
    getMutableChunkAdjacency,
  });
  addCrossProcessOutgoingDependencyRefs({
    crossProcessDependencyTable: params.crossProcessDependencyTable,
    firstRowIndex: params.previousCrossProcessDependencyRowCount,
    getMutableChunkAdjacency,
  });
  return adjacencyByChunkIndex;
}

/**
 * Reads direct outgoing dependency refs for one span without scanning dependency tables.
 */
export function getTraceOutgoingDependencyRefsForSpan(params: {
  /** Sparse adjacency owned by the current immutable dataset snapshot. */
  readonly adjacency: TraceOutgoingDependencyAdjacency;
  /** Exact encoded span ref whose row-aligned outgoing refs should be read. */
  readonly spanRef: SpanRef;
}): readonly TraceDependencyRef[] {
  const address = decodeSpanRefAddress(params.spanRef);
  if (!address) {
    return [];
  }
  return (
    params.adjacency[address.chunkIndex]?.outgoingDependencyRefsBySpanRow[address.rowIndex] ?? []
  );
}

/**
 * Reads canonical incoming dependency refs for one span without scanning dependency tables.
 */
export function getTraceIncomingDependencyRefsForSpan(params: {
  /** Sparse directional adjacency owned by the immutable dataset snapshot. */
  readonly adjacency: TraceOutgoingDependencyAdjacency;
  /** Exact encoded span ref whose destination-row dependency refs should be read. */
  readonly spanRef: SpanRef;
}): readonly TraceDependencyRef[] {
  const address = decodeSpanRefAddress(params.spanRef);
  if (!address) {
    return [];
  }
  return (
    params.adjacency[address.chunkIndex]?.incomingDependencyRefsBySpanRow[address.rowIndex] ?? []
  );
}

/**
 * Reads direct incoming parent dependency refs for one span without scanning dependency tables.
 */
export function getTraceIncomingParentDependencyRefsForSpan(params: {
  /** Sparse adjacency owned by the current immutable dataset snapshot. */
  readonly adjacency: TraceOutgoingDependencyAdjacency;
  /** Exact encoded span ref whose row-aligned incoming parent refs should be read. */
  readonly spanRef: SpanRef;
}): readonly TraceDependencyRef[] {
  const address = decodeSpanRefAddress(params.spanRef);
  if (!address) {
    return [];
  }
  return (
    params.adjacency[address.chunkIndex]?.incomingParentDependencyRefsBySpanRow[address.rowIndex] ??
    []
  );
}

/** Allocates sparse row slots for loaded chunks without allocating per-span dependency arrays. */
function createTraceOutgoingDependencyAdjacencyForChunks(
  chunks: readonly TraceChunk[],
): Array<TraceChunkOutgoingDependencyAdjacency | undefined> {
  const adjacencyByChunkIndex: Array<TraceChunkOutgoingDependencyAdjacency | undefined> = [];
  for (const chunk of chunks) {
    adjacencyByChunkIndex[chunk.chunkIndex] = createTraceChunkOutgoingDependencyAdjacency(
      chunk.spanTable.numRows,
    );
  }
  return adjacencyByChunkIndex;
}

/** Allocates sparse directional and parent-only row arrays for one loaded chunk. */
function createTraceChunkOutgoingDependencyAdjacency(
  spanRowCount: number,
): MutableTraceChunkOutgoingDependencyAdjacency {
  return {
    outgoingDependencyRefsBySpanRow: new Array(spanRowCount),
    incomingDependencyRefsBySpanRow: new Array(spanRowCount),
    incomingParentDependencyRefsBySpanRow: [],
  };
}

/** Returns a copy-on-write resolver for adjacency rows owned by one dataset snapshot build. */
function createMutableChunkAdjacencyResolver(params: {
  /** Snapshot-local chunk adjacency array mutated only while building the next snapshot. */
  readonly adjacencyByChunkIndex: Array<TraceChunkOutgoingDependencyAdjacency | undefined>;
  /** Chunk indexes whose outer row arrays are already owned by the next snapshot. */
  readonly mutableChunkIndexes: Set<number>;
}): (chunkIndex: number) => MutableTraceChunkOutgoingDependencyAdjacency | null {
  return (chunkIndex) => {
    const currentAdjacency = params.adjacencyByChunkIndex[chunkIndex];
    if (!currentAdjacency) {
      return null;
    }
    if (params.mutableChunkIndexes.has(chunkIndex)) {
      return currentAdjacency as MutableTraceChunkOutgoingDependencyAdjacency;
    }
    const mutableAdjacency: MutableTraceChunkOutgoingDependencyAdjacency = {
      outgoingDependencyRefsBySpanRow: [...currentAdjacency.outgoingDependencyRefsBySpanRow],
      incomingDependencyRefsBySpanRow: [...currentAdjacency.incomingDependencyRefsBySpanRow],
      incomingParentDependencyRefsBySpanRow: [
        ...currentAdjacency.incomingParentDependencyRefsBySpanRow,
      ],
    };
    params.adjacencyByChunkIndex[chunkIndex] = mutableAdjacency;
    params.mutableChunkIndexes.add(chunkIndex);
    return mutableAdjacency;
  };
}

/** Adds directional and parent refs from finalized same-process dependency tables. */
function addSameProcessOutgoingDependencyRefs(params: {
  /** Chunks whose canonical process-local dependency edges should be indexed. */
  readonly chunks: readonly TraceChunk[];
  /** Canonical process ids indexed by packed same-process dependency process index. */
  readonly processIdsByIndex: readonly TraceProcessId[];
  /** Optional process-local dependency tables rebuilt for a row-selected dataset window. */
  readonly sameProcessDependencyTableMap?: Readonly<
    Record<TraceProcessId, ArrowTraceSameProcessDependencyTable>
  >;
  /** Copy-on-write chunk adjacency resolver for source and destination row writes. */
  readonly getMutableChunkAdjacency: (
    chunkIndex: number,
  ) => MutableTraceChunkOutgoingDependencyAdjacency | null;
}): void {
  if (params.sameProcessDependencyTableMap) {
    for (let processIndex = 0; processIndex < params.processIdsByIndex.length; processIndex += 1) {
      const processId = params.processIdsByIndex[processIndex];
      if (!processId) {
        continue;
      }
      const dependencyTable = params.sameProcessDependencyTableMap[processId];
      if (!dependencyTable) {
        continue;
      }
      addSameProcessDependencyTableOutgoingRefs({
        dependencyTable,
        processIndex,
        getMutableChunkAdjacency: params.getMutableChunkAdjacency,
      });
    }
    return;
  }
  for (const chunk of params.chunks) {
    const processId = chunk.processId;
    if (!processId) {
      continue;
    }
    const processIndex = params.processIdsByIndex.indexOf(processId);
    if (processIndex < 0) {
      continue;
    }
    addFinalizedSameProcessDependencyTableOutgoingRefs({
      dependencyTable: chunk.resolvedSameProcessDependencyTable,
      processIndex,
      getMutableChunkAdjacency: params.getMutableChunkAdjacency,
    });
  }
}

/** Adds refs from one validated finalized dependency table without Arrow scalar validity checks. */
function addFinalizedSameProcessDependencyTableOutgoingRefs(params: {
  /** Validated null-free dependency rows owned by one finalized storage chunk. */
  readonly dependencyTable: Readonly<ArrowTraceSameProcessDependencyTable>;
  /** Canonical process index encoded into process-local dependency refs. */
  readonly processIndex: number;
  /** Copy-on-write chunk adjacency resolver for source and destination row writes. */
  readonly getMutableChunkAdjacency: (
    chunkIndex: number,
  ) => MutableTraceChunkOutgoingDependencyAdjacency | null;
}): void {
  const batches = getTrustedDependencyBatches(params.dependencyTable);
  if (!batches) {
    addSameProcessDependencyTableOutgoingRefs(params);
    return;
  }

  for (const batch of batches) {
    for (let batchRowIndex = 0; batchRowIndex < batch.startSpanRefs.length; batchRowIndex += 1) {
      const rowIndex = batch.rowStart + batchRowIndex;
      const dependencyRef = encodeSameProcessDependencyRef(
        encodeLocalSpanRef(params.processIndex, rowIndex),
      );
      const singletonDependencyRefs: readonly TraceDependencyRef[] = [dependencyRef];
      appendOutgoingDependencyRefToSpanRow({
        dependencyRef,
        getMutableChunkAdjacency: params.getMutableChunkAdjacency,
        singletonDependencyRefs,
        spanRef: batch.startSpanRefs[batchRowIndex] as SpanRef,
      });
      const endSpanRef = batch.endSpanRefs[batchRowIndex] as SpanRef;
      appendIncomingDependencyRefToSpanRow({
        dependencyRef,
        getMutableChunkAdjacency: params.getMutableChunkAdjacency,
        singletonDependencyRefs,
        spanRef: endSpanRef,
      });
      if (traceDependencyKeywordFlagsHasParent(batch.keywordFlags[batchRowIndex])) {
        appendIncomingParentDependencyRefToSpanRow({
          dependencyRef,
          getMutableChunkAdjacency: params.getMutableChunkAdjacency,
          singletonDependencyRefs,
          spanRef: endSpanRef,
        });
      }
    }
  }
}

/** Adds row-aligned directional and parent refs from one process-local dependency table. */
function addSameProcessDependencyTableOutgoingRefs(params: {
  /** Canonical dependency rows owned by one dataset process. */
  readonly dependencyTable: Readonly<ArrowTraceSameProcessDependencyTable>;
  /** Canonical process index encoded into process-local dependency refs. */
  readonly processIndex: number;
  /** Copy-on-write chunk adjacency resolver for source and destination row writes. */
  readonly getMutableChunkAdjacency: (
    chunkIndex: number,
  ) => MutableTraceChunkOutgoingDependencyAdjacency | null;
}): void {
  const startSpanRefColumn = params.dependencyTable.getChild('startSpanRef');
  const endSpanRefColumn = params.dependencyTable.getChild('endSpanRef');
  const keywordFlagsColumn = params.dependencyTable.getChild('keywordFlags');
  const dependencyRowCount = params.dependencyTable.numRows;
  for (let rowIndex = 0; rowIndex < dependencyRowCount; rowIndex += 1) {
    const dependencyRef = encodeSameProcessDependencyRef(
      encodeLocalSpanRef(params.processIndex, rowIndex),
    );
    const singletonDependencyRefs: readonly TraceDependencyRef[] = [dependencyRef];
    appendOutgoingDependencyRefToSpanRow({
      dependencyRef,
      getMutableChunkAdjacency: params.getMutableChunkAdjacency,
      singletonDependencyRefs,
      spanRef: normalizeSpanRef(startSpanRefColumn?.get(rowIndex)),
    });
    const endSpanRef = normalizeSpanRef(endSpanRefColumn?.get(rowIndex));
    appendIncomingDependencyRefToSpanRow({
      dependencyRef,
      getMutableChunkAdjacency: params.getMutableChunkAdjacency,
      singletonDependencyRefs,
      spanRef: endSpanRef,
    });
    if (traceDependencyKeywordFlagsHasParent(keywordFlagsColumn?.get(rowIndex))) {
      appendIncomingParentDependencyRefToSpanRow({
        dependencyRef,
        getMutableChunkAdjacency: params.getMutableChunkAdjacency,
        singletonDependencyRefs,
        spanRef: endSpanRef,
      });
    }
  }
}

/** Borrows aligned null-free fixed-width columns from one finalized dependency table. */
function getTrustedDependencyBatches(
  dependencyTable: Readonly<ArrowTraceSameProcessDependencyTable>,
): readonly TraceTrustedDependencyBatch[] | null {
  const startSpanRefData = getDependencyColumnData(dependencyTable, 'startSpanRef');
  const endSpanRefData = getDependencyColumnData(dependencyTable, 'endSpanRef');
  const keywordFlagsData = getDependencyColumnData(dependencyTable, 'keywordFlags');
  if (
    !startSpanRefData ||
    !endSpanRefData ||
    !keywordFlagsData ||
    startSpanRefData.length !== endSpanRefData.length ||
    startSpanRefData.length !== keywordFlagsData.length
  ) {
    return null;
  }

  const batches: TraceTrustedDependencyBatch[] = [];
  let rowStart = 0;
  for (let batchIndex = 0; batchIndex < startSpanRefData.length; batchIndex += 1) {
    const startSpanRefs = getTrustedDependencyColumnBatch(
      startSpanRefData[batchIndex],
      isFloat64Array,
    );
    const endSpanRefs = getTrustedDependencyColumnBatch(endSpanRefData[batchIndex], isFloat64Array);
    const keywordFlags = getTrustedDependencyColumnBatch(
      keywordFlagsData[batchIndex],
      isUint8Array,
    );
    if (
      !startSpanRefs ||
      !endSpanRefs ||
      !keywordFlags ||
      startSpanRefs.length !== endSpanRefs.length ||
      startSpanRefs.length !== keywordFlags.length
    ) {
      return null;
    }
    batches.push({
      rowStart,
      startSpanRefs: startSpanRefs.values,
      endSpanRefs: endSpanRefs.values,
      keywordFlags: keywordFlags.values,
    });
    rowStart += startSpanRefs.length;
  }

  return rowStart === dependencyTable.numRows ? batches : null;
}

/** Returns public Arrow data batches for one fixed-width dependency column. */
function getDependencyColumnData(
  dependencyTable: Readonly<ArrowTraceSameProcessDependencyTable>,
  columnName: 'startSpanRef' | 'endSpanRef' | 'keywordFlags',
): readonly TraceDependencyColumnData[] | null {
  const column = dependencyTable.getChild(columnName) as
    { readonly data?: unknown } | null | undefined;
  return Array.isArray(column?.data) ? (column.data as readonly TraceDependencyColumnData[]) : null;
}

/** Narrows one Arrow data batch to null-free offset-zero primitive values. */
function getTrustedDependencyColumnBatch<Values extends Float64Array | Uint8Array>(
  data: TraceDependencyColumnData | undefined,
  isValues: (values: unknown) => values is Values,
): TraceTrustedDependencyColumnBatch<Values> | null {
  if (
    !data ||
    data.offset !== 0 ||
    data.nullCount !== 0 ||
    !Number.isSafeInteger(data.length) ||
    data.length < 0 ||
    !isValues(data.values) ||
    data.values.length < data.length
  ) {
    return null;
  }
  return {
    values: data.values.subarray(0, data.length) as Values,
    length: data.length,
  };
}

/** Public Arrow data fields needed to borrow one fixed-width dependency batch. */
type TraceDependencyColumnData = {
  /** Number of logical dependency rows represented by this Arrow data batch. */
  readonly length: number;
  /** Original Arrow row offset; trusted finalized batches must start at zero. */
  readonly offset: number;
  /** Number of invalid rows; trusted finalized batches must be null-free. */
  readonly nullCount: number;
  /** Borrowed primitive value storage validated before direct reads. */
  readonly values: unknown;
};

/** Returns whether one borrowed Arrow value buffer is a Float64Array. */
function isFloat64Array(values: unknown): values is Float64Array {
  return values instanceof Float64Array;
}

/** Returns whether one borrowed Arrow value buffer is a Uint8Array. */
function isUint8Array(values: unknown): values is Uint8Array {
  return values instanceof Uint8Array;
}

/** Adds newly resolved graph-global dependency refs to their loaded endpoint rows. */
function addCrossProcessOutgoingDependencyRefs(params: {
  /** Canonical graph-global cross-process dependency rows. */
  readonly crossProcessDependencyTable: Readonly<ArrowTraceCrossProcessDependencyTable>;
  /** First row not represented by the previous immutable adjacency snapshot. */
  readonly firstRowIndex: number;
  /** Copy-on-write chunk adjacency resolver for source and destination row writes. */
  readonly getMutableChunkAdjacency: (
    chunkIndex: number,
  ) => MutableTraceChunkOutgoingDependencyAdjacency | null;
}): void {
  const startSpanRefColumn = params.crossProcessDependencyTable.getChild('startSpanRef');
  const endSpanRefColumn = params.crossProcessDependencyTable.getChild('endSpanRef');
  const hasParentKeywordColumn = params.crossProcessDependencyTable.getChild('hasParentKeyword');
  const topologyColumn = params.crossProcessDependencyTable.getChild('topology');
  const dependencyRowCount = params.crossProcessDependencyTable.numRows;
  for (let rowIndex = params.firstRowIndex; rowIndex < dependencyRowCount; rowIndex += 1) {
    const dependencyRef = encodeCrossProcessDependencyRef(rowIndex);
    let singletonDependencyRefs: readonly TraceDependencyRef[] | undefined;
    singletonDependencyRefs = appendOutgoingDependencyRefToSpanRow({
      dependencyRef,
      getMutableChunkAdjacency: params.getMutableChunkAdjacency,
      singletonDependencyRefs,
      spanRef: normalizeSpanRef(startSpanRefColumn?.get(rowIndex)),
    });
    const endSpanRef = normalizeSpanRef(endSpanRefColumn?.get(rowIndex));
    singletonDependencyRefs = appendIncomingDependencyRefToSpanRow({
      dependencyRef,
      getMutableChunkAdjacency: params.getMutableChunkAdjacency,
      singletonDependencyRefs,
      spanRef: endSpanRef,
    });
    if (
      hasParentKeywordColumn?.get(rowIndex) === true ||
      topologyColumn?.get(rowIndex) === 'parent'
    ) {
      appendIncomingParentDependencyRefToSpanRow({
        dependencyRef,
        getMutableChunkAdjacency: params.getMutableChunkAdjacency,
        singletonDependencyRefs,
        spanRef: endSpanRef,
      });
    }
  }
}

/** Appends one dependency ref to a sparse source-row bucket. */
function appendOutgoingDependencyRefToSpanRow(params: {
  /** Canonical dependency ref appended to the source row. */
  readonly dependencyRef: TraceDependencyRef;
  /** Copy-on-write chunk adjacency resolver for source-row writes. */
  readonly getMutableChunkAdjacency: (
    chunkIndex: number,
  ) => MutableTraceChunkOutgoingDependencyAdjacency | null;
  /** Existing immutable singleton shared by every first-write directional bucket for this edge. */
  readonly singletonDependencyRefs?: readonly TraceDependencyRef[];
  /** Loaded source span ref, or null while the cross source endpoint remains unresolved. */
  readonly spanRef: SpanRef | null;
}): readonly TraceDependencyRef[] | undefined {
  if (params.spanRef == null) {
    return params.singletonDependencyRefs;
  }
  const address = decodeSpanRefAddress(params.spanRef);
  if (!address) {
    return params.singletonDependencyRefs;
  }
  const chunkAdjacency = params.getMutableChunkAdjacency(address.chunkIndex);
  if (!chunkAdjacency) {
    return params.singletonDependencyRefs;
  }
  const refsBySpanRow = chunkAdjacency.outgoingDependencyRefsBySpanRow;
  if (address.rowIndex < 0 || address.rowIndex >= refsBySpanRow.length) {
    return params.singletonDependencyRefs;
  }
  const currentRefs = refsBySpanRow[address.rowIndex];
  if (currentRefs?.includes(params.dependencyRef)) {
    return params.singletonDependencyRefs;
  }
  if (currentRefs) {
    refsBySpanRow[address.rowIndex] = [...currentRefs, params.dependencyRef];
    return params.singletonDependencyRefs;
  }
  const singletonDependencyRefs = params.singletonDependencyRefs ?? [params.dependencyRef];
  refsBySpanRow[address.rowIndex] = singletonDependencyRefs;
  return singletonDependencyRefs;
}

/** Appends one canonical dependency ref to its sparse destination-span bucket. */
function appendIncomingDependencyRefToSpanRow(params: {
  /** Canonical same-process or cross-process dependency ref. */
  readonly dependencyRef: TraceDependencyRef;
  /** Copy-on-write resolver that preserves prior immutable chunk snapshots. */
  readonly getMutableChunkAdjacency: (
    chunkIndex: number,
  ) => MutableTraceChunkOutgoingDependencyAdjacency | null;
  /** Existing immutable singleton shared by every first-write directional bucket for this edge. */
  readonly singletonDependencyRefs?: readonly TraceDependencyRef[];
  /** Loaded destination span ref, or null when its endpoint remains unresolved. */
  readonly spanRef: SpanRef | null;
}): readonly TraceDependencyRef[] | undefined {
  if (params.spanRef == null) {
    return params.singletonDependencyRefs;
  }
  const address = decodeSpanRefAddress(params.spanRef);
  if (!address) {
    return params.singletonDependencyRefs;
  }
  const chunkAdjacency = params.getMutableChunkAdjacency(address.chunkIndex);
  if (!chunkAdjacency) {
    return params.singletonDependencyRefs;
  }
  const refsBySpanRow = chunkAdjacency.incomingDependencyRefsBySpanRow;
  if (address.rowIndex < 0 || address.rowIndex >= refsBySpanRow.length) {
    return params.singletonDependencyRefs;
  }
  const currentRefs = refsBySpanRow[address.rowIndex];
  if (currentRefs?.includes(params.dependencyRef)) {
    return params.singletonDependencyRefs;
  }
  if (currentRefs) {
    refsBySpanRow[address.rowIndex] = [...currentRefs, params.dependencyRef];
    return params.singletonDependencyRefs;
  }
  const singletonDependencyRefs = params.singletonDependencyRefs ?? [params.dependencyRef];
  refsBySpanRow[address.rowIndex] = singletonDependencyRefs;
  return singletonDependencyRefs;
}

/** Appends one parent dependency ref to a sparse destination-row bucket. */
function appendIncomingParentDependencyRefToSpanRow(params: {
  /** Canonical parent dependency ref appended to the destination row. */
  readonly dependencyRef: TraceDependencyRef;
  /** Copy-on-write chunk adjacency resolver for destination-row writes. */
  readonly getMutableChunkAdjacency: (
    chunkIndex: number,
  ) => MutableTraceChunkOutgoingDependencyAdjacency | null;
  /** Existing immutable singleton shared by every first-write directional bucket for this edge. */
  readonly singletonDependencyRefs?: readonly TraceDependencyRef[];
  /** Loaded destination span ref, or null while the endpoint remains unresolved. */
  readonly spanRef: SpanRef | null;
}): readonly TraceDependencyRef[] | undefined {
  if (params.spanRef == null) {
    return params.singletonDependencyRefs;
  }
  const address = decodeSpanRefAddress(params.spanRef);
  if (!address) {
    return params.singletonDependencyRefs;
  }
  const chunkAdjacency = params.getMutableChunkAdjacency(address.chunkIndex);
  if (!chunkAdjacency) {
    return params.singletonDependencyRefs;
  }
  const refsBySpanRow = chunkAdjacency.incomingParentDependencyRefsBySpanRow;
  const spanRowCount = chunkAdjacency.outgoingDependencyRefsBySpanRow.length;
  if (address.rowIndex < 0 || address.rowIndex >= spanRowCount) {
    return params.singletonDependencyRefs;
  }
  if (refsBySpanRow.length === 0) {
    refsBySpanRow.length = spanRowCount;
  }
  const currentRefs = refsBySpanRow[address.rowIndex];
  if (currentRefs?.includes(params.dependencyRef)) {
    return params.singletonDependencyRefs;
  }
  if (currentRefs) {
    refsBySpanRow[address.rowIndex] = [...currentRefs, params.dependencyRef];
    return params.singletonDependencyRefs;
  }
  const singletonDependencyRefs = params.singletonDependencyRefs ?? [params.dependencyRef];
  refsBySpanRow[address.rowIndex] = singletonDependencyRefs;
  return singletonDependencyRefs;
}

/** Decodes one exact span ref into its chunk-local sparse adjacency address. */
function decodeSpanRefAddress(
  spanRef: SpanRef,
): { readonly chunkIndex: number; readonly rowIndex: number } | null {
  const decoded = decodeTraceRef(spanRef);
  return decoded?.kind === 'span'
    ? { chunkIndex: decoded.chunkIndex, rowIndex: decoded.rowIndex }
    : null;
}

/** Normalizes one Arrow numeric source cell into a safe packed span ref. */
function normalizeSpanRef(value: unknown): SpanRef | null {
  const numericValue =
    typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : Number.NaN;
  return isSpanRef(numericValue) ? numericValue : null;
}

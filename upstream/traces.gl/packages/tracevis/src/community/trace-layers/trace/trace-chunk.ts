import {
  getArrowUtf8ColumnSource,
  getUtf8ColumnSourceRowView,
  makeUtf8StringView,
  utf8StringViewsEqual,
} from '../../infovis-layers/utils/utf8-string-view';
import { encodeTraceSpanTimingStatusCode } from './ingestion/trace-span-timing-status-code';

import type { Utf8StringView } from '../../infovis-layers/utils/utf8-string-view';
import type {
  ArrowTraceProcessMetadata,
  ArrowTraceSameProcessDependencyTable,
  ArrowTraceSpanSidecarTable,
  ArrowTraceSpanTable,
} from './ingestion/arrow-trace';
import type {
  TraceChunkData,
  TraceChunkDiagnostics,
  TraceChunkRowWindowTable,
  TraceChunkSourceDependencyTable,
} from './trace-chunk-data';
import type { ChunkRef, ProcessRef } from './trace-graph/trace-id-encoder';
import type {
  TraceCrossProcessEndpoint,
  TraceCrossProcessEndpointId,
  TraceProcessId,
} from './trace-graph/trace-types';

/** Store-owned indexes derived when `TraceChunkData` is added to a chunk store. */
export type TraceChunkIndexes = {
  /** External span ids aligned by chunk-local row, or empty when external identities are absent. */
  readonly externalSpanIdByRowIndex: readonly (string | null)[];
  /** Chunk-local span-ref row index keyed by stable external span id. */
  readonly rowIndexByExternalSpanId: ReadonlyMap<string, number>;
  /** Parent external span ids aligned by chunk-local row, or empty when identities are absent. */
  readonly parentExternalSpanIdByRowIndex: readonly (string | null)[];
  /** Source dependency row indexes keyed by destination external span id. */
  readonly sourceDependencyRowsByEndExternalSpanId: ReadonlyMap<string, readonly number[]>;
};

/** Store-owned metadata derived when `TraceChunkData` is added to a chunk store. */
export type TraceChunkMetadata = {
  /** Number of chunk-local span-ref rows represented by this chunk. */
  readonly rowCount: number;
  /** Whether any row in the chunk has a finite window-overlap envelope. */
  readonly hasWindowRows: boolean;
  /** True when a timing can grow with graph bounds; an omitted field means no such timing exists. */
  readonly hasUnfinishedTimingProjection?: true;
};

/** Store-owned trace chunk with finalized chunk refs and derived indexes. */
export type TraceChunk = {
  /** Payload discriminator for store-owned chunks. */
  readonly type: 'trace-chunk';
  /** Store-local chunk key that owns this normalized payload. */
  readonly chunkKey: string;
  /** Metadata for every process represented by rows in this chunk. */
  readonly processes: readonly ArrowTraceProcessMetadata[];
  /** Compatibility owning process id when this finalized chunk is process-scoped. */
  readonly processId?: TraceProcessId | null;
  /** Canonical Arrow span table for this chunk. */
  readonly spanTable: ArrowTraceSpanTable;
  /** Resolved same-process Arrow dependency table owned by this storage chunk. */
  readonly resolvedSameProcessDependencyTable: ArrowTraceSameProcessDependencyTable;
  /** Optional row-aligned Arrow sidecar table for this chunk. */
  readonly spanSidecarTable?: ArrowTraceSpanSidecarTable;
  /** Unresolved cross-process endpoint groups retained until selected chunks are stitched. */
  readonly crossProcessEndpointsByEndpointId?: Readonly<
    Record<TraceCrossProcessEndpointId, readonly TraceCrossProcessEndpoint[]>
  >;
  /** Source-level dependency rows that may resolve across chunk boundaries. */
  readonly sourceDependencyTable?: TraceChunkSourceDependencyTable;
  /** Row-level time-window overlap metadata. */
  readonly rowWindowTable?: TraceChunkRowWindowTable;
  /** Parser-local diagnostics for this chunk. */
  readonly diagnostics: TraceChunkDiagnostics;
  /** Ref lifecycle marker for store-finalized chunks. */
  readonly refState: 'store-finalized';
  /** Stable store chunk slot encoded into runtime span refs. */
  readonly chunkIndex: number;
  /** Typed store chunk reference matching `chunkIndex`. */
  readonly chunkRef: ChunkRef;
  /** Store-finalized process refs represented by rows in this chunk. */
  readonly processRefs: readonly ProcessRef[];
  /** Store-owned indexes derived from chunk data. */
  readonly indexes: TraceChunkIndexes;
  /** Store-owned metadata derived from chunk data. */
  readonly metadata: TraceChunkMetadata;
};

/** Promotes parser-local chunk data into a store-owned finalized chunk. */
export function finalizeTraceChunkData(params: {
  /** Parser/ingester output consumed by the store. */
  readonly data: TraceChunkData;
  /** Stable store chunk index assigned by the store. */
  readonly chunkIndex: number;
  /** Typed store chunk ref matching `chunkIndex`. */
  readonly chunkRef: ChunkRef;
  /** Store-finalized process refs represented by the chunk rows. */
  readonly processRefs: readonly ProcessRef[];
}): TraceChunk {
  const spanRowCount = params.data.spanTable.numRows;
  const indexes = buildTraceChunkIndexes(params.data, spanRowCount);
  return {
    type: 'trace-chunk',
    chunkKey: params.data.chunkKey,
    processes: params.data.processes,
    processId: params.data.processId ?? null,
    spanTable: params.data.spanTable,
    resolvedSameProcessDependencyTable: params.data.resolvedSameProcessDependencyTable,
    spanSidecarTable: params.data.spanSidecarTable,
    crossProcessEndpointsByEndpointId: params.data.crossProcessEndpointsByEndpointId,
    sourceDependencyTable: params.data.sourceDependencyTable,
    rowWindowTable: params.data.rowWindowTable,
    diagnostics: params.data.diagnostics,
    refState: 'store-finalized',
    chunkIndex: params.chunkIndex,
    chunkRef: params.chunkRef,
    processRefs: params.processRefs,
    indexes,
    metadata: buildTraceChunkMetadata(params.data, spanRowCount),
  };
}

/** Returns whether an unknown payload has the normalized trace chunk discriminator. */
export function isTraceChunk(payload: unknown): payload is TraceChunk {
  return (
    payload != null &&
    typeof payload === 'object' &&
    (payload as { readonly type?: unknown }).type === 'trace-chunk' &&
    (payload as { readonly refState?: unknown }).refState === 'store-finalized'
  );
}

/**
 * Returns whether a normalized trace chunk contains one stable chunk-local span-ref row.
 */
export function traceChunkHasSpanRefRow(payload: TraceChunk, spanRefRowIndex: number): boolean {
  return getTraceChunkSpanTableRowIndex(payload, spanRefRowIndex) != null;
}

/** Builds store-owned lookup indexes for parser-local chunk data. */
function buildTraceChunkIndexes(data: TraceChunkData, spanRowCount: number): TraceChunkIndexes {
  const externalSpanIdColumn = data.spanTable.getChild('external_span_id');
  const sourceDependencyTable = data.sourceDependencyTable;
  const sourceDependencyRowCount = sourceDependencyTable?.numRows ?? 0;
  if (
    sourceDependencyRowCount === 0 &&
    (!externalSpanIdColumn || externalSpanIdColumn.nullCount === externalSpanIdColumn.length)
  ) {
    return {
      externalSpanIdByRowIndex: [],
      rowIndexByExternalSpanId: new Map(),
      parentExternalSpanIdByRowIndex: [],
      sourceDependencyRowsByEndExternalSpanId: new Map(),
    };
  }

  const externalSpanIdByRowIndex: Array<string | null> = [];
  const rowIndexByExternalSpanId = new Map<string, number>();
  for (let rowIndex = 0; rowIndex < spanRowCount; rowIndex += 1) {
    const externalSpanId = normalizeExternalSpanId(externalSpanIdColumn?.get(rowIndex) ?? null);
    externalSpanIdByRowIndex[rowIndex] = externalSpanId;
    if (externalSpanId) {
      rowIndexByExternalSpanId.set(externalSpanId, rowIndex);
    }
  }

  const sourceDependencyRowsByEndExternalSpanId = new Map<string, number[]>();
  const parentExternalSpanIdByRowIndex: Array<string | null> = [];
  const dependencyKindColumn = sourceDependencyTable?.getChild('dependencyKind');
  const startExternalSpanIdColumn = sourceDependencyTable?.getChild('startExternalSpanId');
  const endExternalSpanIdColumn = sourceDependencyTable?.getChild('endExternalSpanId');
  const dependencyKindUtf8Source = dependencyKindColumn
    ? getArrowUtf8ColumnSource(dependencyKindColumn)
    : null;
  const parentDependencyKindView = makeUtf8StringView('parent');
  const dependencyKindRowView: Utf8StringView = {
    data: new Uint8Array(0),
    start: 0,
    end: 0,
  };
  for (let rowIndex = 0; rowIndex < sourceDependencyRowCount; rowIndex += 1) {
    if (
      !dependencyKindColumn?.isValid(rowIndex) ||
      !startExternalSpanIdColumn?.isValid(rowIndex) ||
      !endExternalSpanIdColumn?.isValid(rowIndex)
    ) {
      continue;
    }

    let isParentDependency: boolean;
    if (dependencyKindUtf8Source) {
      if (!getUtf8ColumnSourceRowView(dependencyKindUtf8Source, rowIndex, dependencyKindRowView)) {
        continue;
      }
      isParentDependency = utf8StringViewsEqual(dependencyKindRowView, parentDependencyKindView);
    } else {
      const dependencyKind = dependencyKindColumn.get(rowIndex);
      if (typeof dependencyKind !== 'string') {
        continue;
      }
      isParentDependency = dependencyKind === 'parent';
    }

    const endExternalSpanId = endExternalSpanIdColumn.get(rowIndex);
    if (typeof endExternalSpanId !== 'string') {
      continue;
    }
    const rowIndexesForEnd = sourceDependencyRowsByEndExternalSpanId.get(endExternalSpanId) ?? [];
    rowIndexesForEnd.push(rowIndex);
    sourceDependencyRowsByEndExternalSpanId.set(endExternalSpanId, rowIndexesForEnd);
    if (!isParentDependency) {
      continue;
    }
    const endRowIndex = rowIndexByExternalSpanId.get(endExternalSpanId);
    if (endRowIndex != null) {
      const startExternalSpanId = startExternalSpanIdColumn.get(rowIndex);
      if (typeof startExternalSpanId === 'string') {
        parentExternalSpanIdByRowIndex[endRowIndex] = startExternalSpanId;
      }
    }
  }
  for (let rowIndex = 0; rowIndex < spanRowCount; rowIndex += 1) {
    parentExternalSpanIdByRowIndex[rowIndex] ??= null;
  }

  return {
    externalSpanIdByRowIndex,
    rowIndexByExternalSpanId,
    parentExternalSpanIdByRowIndex,
    sourceDependencyRowsByEndExternalSpanId,
  };
}

/** Builds store-owned summary metadata for parser-local chunk data. */
function buildTraceChunkMetadata(data: TraceChunkData, spanRowCount: number): TraceChunkMetadata {
  const hasUnfinishedTimingProjection = hasUnfinishedTraceChunkTimingProjection(data);
  return {
    rowCount: spanRowCount,
    hasWindowRows: Boolean(
      data.rowWindowTable?.overlapRangesByRow.some((ranges) => ranges.length > 0),
    ),
    ...(hasUnfinishedTimingProjection ? { hasUnfinishedTimingProjection: true } : {}),
  };
}

/** Summarizes unfinished chunk timings once while their finalized store owner is created. */
function hasUnfinishedTraceChunkTimingProjection(data: TraceChunkData): boolean {
  if (data.diagnostics.unfinishedSpanCount > 0) {
    return true;
  }

  const sidecarTable = data.spanSidecarTable;
  if (
    sidecarTable?.getChild('timingsJson') ||
    data.spanTable.schema.fields.some((field) => field.name === 'timingsJson')
  ) {
    return true;
  }

  const timingsColumn = sidecarTable?.getChild('timings');
  const timingFields = timingsColumn?.type?.children;
  if (!timingsColumn || !timingFields) {
    return false;
  }

  const unfinishedStatusCode = encodeTraceSpanTimingStatusCode('not-finished');
  for (let timingIndex = 0; timingIndex < timingFields.length; timingIndex += 1) {
    const timingColumn = timingsColumn.getChildAt(timingIndex);
    const statusFieldIndex =
      timingColumn?.type?.children.findIndex(
        (field: { readonly name: string }) => field.name === 'status_code',
      ) ?? -1;
    const statusCodeColumn =
      statusFieldIndex < 0 ? null : timingColumn?.getChildAt(statusFieldIndex);
    if (!timingColumn || !statusCodeColumn) {
      continue;
    }

    const rowCount = timingColumn.length;
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      if (
        timingsColumn.isValid(rowIndex) &&
        timingColumn.isValid(rowIndex) &&
        statusCodeColumn.get(rowIndex) === unfinishedStatusCode
      ) {
        return true;
      }
    }
  }

  return false;
}

/** Resolves a stable span-ref row index into the backing Arrow span-table row index. */
function getTraceChunkSpanTableRowIndex(
  payload: Pick<TraceChunk, 'metadata'>,
  spanRefRowIndex: number,
): number | null {
  return spanRefRowIndex >= 0 && spanRefRowIndex < payload.metadata.rowCount
    ? spanRefRowIndex
    : null;
}

/** Returns a normalized external span id from a nullable Arrow string value. */
function normalizeExternalSpanId(value: string | null): string | null {
  return value && value.length > 0 ? value : null;
}

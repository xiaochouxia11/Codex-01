import {
  collectDehydratedArrowTableTransferables,
  dehydrateArrowTable,
  hydrateArrowTable,
} from '../loaders/arrow-table-transport';

import type { DehydratedArrowTable } from '../loaders/arrow-table-transport';
import type {
  ArrowTraceSameProcessDependencyTable,
  ArrowTraceSpanSidecarTable,
  ArrowTraceSpanTable,
} from './ingestion/arrow-trace';
import type {
  TraceChunkData,
  TraceChunkDiagnostics,
  TraceChunkRowWindowTable,
  TraceChunkSourceDependencyTable,
  TraceChunkSpanOverlapRange,
} from './trace-chunk-data';

/** Transferable columnar representation of chunk-local span overlap windows. */
export type DehydratedTraceChunkRowWindowTable = {
  /** Discriminator separating compact transport from legacy structural row-window payloads. */
  readonly type: 'dehydrated-trace-chunk-row-window-table';
  /** Exclusive range offsets for every row, followed by one final sentinel entry. */
  readonly rowOffsets: Uint32Array;
  /** Interleaved start/end milliseconds for every range in original source order. */
  readonly timingPairs: Float64Array;
};

/** Structured-cloneable Arrow transport for one parser-local trace chunk. */
export type DehydratedTraceChunkData = {
  /** Payload discriminator for transferable parser-local trace chunk data. */
  readonly type: 'dehydrated-trace-chunk-data';
  /** Store-local chunk key that owns this normalized payload. */
  readonly chunkKey: TraceChunkData['chunkKey'];
  /** Metadata for every process represented by rows in this chunk. */
  readonly processes: TraceChunkData['processes'];
  /** Compatibility owning process id when the parser-local chunk is process-scoped. */
  readonly processId?: TraceChunkData['processId'];
  /** Dehydrated canonical Arrow span table for the parser-local chunk. */
  readonly spanTable: DehydratedArrowTable;
  /** Dehydrated resolved same-process Arrow dependency table for the chunk. */
  readonly resolvedSameProcessDependencyTable: DehydratedArrowTable;
  /** Optional dehydrated row-aligned Arrow sidecar table. */
  readonly spanSidecarTable?: DehydratedArrowTable;
  /** Optional dehydrated source dependency rows awaiting graph-level endpoint resolution. */
  readonly sourceDependencyTable?: DehydratedArrowTable;
  /** Sparse unresolved endpoint groups preserved until selected chunks are stitched. */
  readonly crossProcessEndpointsByEndpointId?: TraceChunkData['crossProcessEndpointsByEndpointId'];
  /** Transferable row-window columns, retaining compatibility with structural legacy payloads. */
  readonly rowWindowTable?: DehydratedTraceChunkRowWindowTable | TraceChunkRowWindowTable;
  /** Parser-local diagnostics for this chunk. */
  readonly diagnostics: TraceChunkDiagnostics;
};

/**
 * Converts parser-local trace chunk data into transferable columnar worker transport.
 *
 * Source-owned publication data is deliberately excluded from the transport envelope.
 */
export function dehydrateTraceChunkData(data: TraceChunkData): DehydratedTraceChunkData {
  const arrowTransportOptions = {
    copy: 'sliced' as const,
    maxOwnedBufferPaddingBytes: 64,
  };
  return {
    type: 'dehydrated-trace-chunk-data',
    chunkKey: data.chunkKey,
    processes: data.processes,
    processId: data.processId,
    spanTable: dehydrateArrowTable(data.spanTable, arrowTransportOptions),
    resolvedSameProcessDependencyTable: dehydrateArrowTable(
      data.resolvedSameProcessDependencyTable,
      arrowTransportOptions,
    ),
    spanSidecarTable: data.spanSidecarTable
      ? dehydrateArrowTable(data.spanSidecarTable, arrowTransportOptions)
      : undefined,
    sourceDependencyTable: data.sourceDependencyTable
      ? dehydrateArrowTable(data.sourceDependencyTable, arrowTransportOptions)
      : undefined,
    crossProcessEndpointsByEndpointId: data.crossProcessEndpointsByEndpointId,
    rowWindowTable: data.rowWindowTable
      ? dehydrateTraceChunkRowWindowTable(data.rowWindowTable)
      : data.rowWindowTable,
    diagnostics: data.diagnostics,
  };
}

/** Rebuilds one parser-local trace chunk around its transferred canonical Arrow buffers. */
export function hydrateTraceChunkData(data: DehydratedTraceChunkData): TraceChunkData {
  return {
    type: 'trace-chunk-data',
    chunkKey: data.chunkKey,
    processes: data.processes,
    processId: data.processId,
    spanTable: hydrateArrowTable(data.spanTable) as unknown as ArrowTraceSpanTable,
    resolvedSameProcessDependencyTable: hydrateArrowTable(
      data.resolvedSameProcessDependencyTable,
    ) as unknown as ArrowTraceSameProcessDependencyTable,
    spanSidecarTable: data.spanSidecarTable
      ? (hydrateArrowTable(data.spanSidecarTable) as unknown as ArrowTraceSpanSidecarTable)
      : undefined,
    sourceDependencyTable: data.sourceDependencyTable
      ? (hydrateArrowTable(
          data.sourceDependencyTable,
        ) as unknown as TraceChunkSourceDependencyTable)
      : undefined,
    crossProcessEndpointsByEndpointId: data.crossProcessEndpointsByEndpointId,
    rowWindowTable: hydrateTraceChunkRowWindowTable(data.rowWindowTable),
    diagnostics: data.diagnostics,
    refState: 'parser-local',
  };
}

/** Collects every unique transferable backing buffer owned by one dehydrated trace chunk. */
export function collectDehydratedTraceChunkTransferables(
  data: DehydratedTraceChunkData,
): Transferable[] {
  const transferables = new Set<Transferable>();
  addTraceChunkArrowTableTransferables(transferables, data.spanTable);
  addTraceChunkArrowTableTransferables(transferables, data.resolvedSameProcessDependencyTable);
  if (data.spanSidecarTable) {
    addTraceChunkArrowTableTransferables(transferables, data.spanSidecarTable);
  }
  if (data.sourceDependencyTable) {
    addTraceChunkArrowTableTransferables(transferables, data.sourceDependencyTable);
  }
  if (isDehydratedTraceChunkRowWindowTable(data.rowWindowTable)) {
    if (data.rowWindowTable.rowOffsets.buffer instanceof ArrayBuffer) {
      transferables.add(data.rowWindowTable.rowOffsets.buffer);
    }
    if (data.rowWindowTable.timingPairs.buffer instanceof ArrayBuffer) {
      transferables.add(data.rowWindowTable.timingPairs.buffer);
    }
  }
  return [...transferables];
}

/** Adds the backing buffers of one dehydrated Arrow table to the chunk-level ownership set. */
function addTraceChunkArrowTableTransferables(
  transferables: Set<Transferable>,
  table: DehydratedArrowTable,
): void {
  for (const buffer of collectDehydratedArrowTableTransferables(table)) {
    transferables.add(buffer);
  }
}

/** Packs row-aligned overlap ranges into transferable offsets and Float64 timing pairs. */
function dehydrateTraceChunkRowWindowTable(
  rowWindowTable: TraceChunkRowWindowTable,
): DehydratedTraceChunkRowWindowTable | TraceChunkRowWindowTable {
  const rows = rowWindowTable.overlapRangesByRow;
  if (!Array.isArray(rows)) {
    return rowWindowTable;
  }

  let rangeCount = 0;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const ranges = rows[rowIndex];
    if (!Array.isArray(ranges) || rangeCount > 0xffffffff - ranges.length) {
      return rowWindowTable;
    }
    rangeCount += ranges.length;
  }

  const rowOffsets = new Uint32Array(rows.length + 1);
  const timingPairs = new Float64Array(rangeCount * 2);
  let nextRangeIndex = 0;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const ranges = rows[rowIndex]!;
    for (let rangeIndex = 0; rangeIndex < ranges.length; rangeIndex += 1) {
      const range = ranges[rangeIndex];
      if (!range || typeof range.startTimeMs !== 'number' || typeof range.endTimeMs !== 'number') {
        return rowWindowTable;
      }
      timingPairs[nextRangeIndex * 2] = range.startTimeMs;
      timingPairs[nextRangeIndex * 2 + 1] = range.endTimeMs;
      nextRangeIndex += 1;
    }
    rowOffsets[rowIndex + 1] = nextRangeIndex;
  }

  return {
    type: 'dehydrated-trace-chunk-row-window-table',
    rowOffsets,
    timingPairs,
  };
}

/** Reconstructs row-aligned overlap ranges from transferred columns or a legacy payload. */
function hydrateTraceChunkRowWindowTable(
  rowWindowTable: DehydratedTraceChunkData['rowWindowTable'],
): TraceChunkRowWindowTable | undefined {
  if (!rowWindowTable || !isDehydratedTraceChunkRowWindowTable(rowWindowTable)) {
    return rowWindowTable;
  }

  const { rowOffsets, timingPairs } = rowWindowTable;
  if (
    rowOffsets.length === 0 ||
    rowOffsets[0] !== 0 ||
    timingPairs.length % 2 !== 0 ||
    rowOffsets[rowOffsets.length - 1] !== timingPairs.length / 2
  ) {
    throw new Error('Invalid transferred trace chunk row-window offsets.');
  }

  const overlapRangesByRow: TraceChunkSpanOverlapRange[][] = new Array(rowOffsets.length - 1);
  for (let rowIndex = 0; rowIndex < overlapRangesByRow.length; rowIndex += 1) {
    const firstRangeIndex = rowOffsets[rowIndex]!;
    const lastRangeIndex = rowOffsets[rowIndex + 1]!;
    if (lastRangeIndex < firstRangeIndex || lastRangeIndex > timingPairs.length / 2) {
      throw new Error('Invalid transferred trace chunk row-window offsets.');
    }
    const ranges: TraceChunkSpanOverlapRange[] = new Array(lastRangeIndex - firstRangeIndex);
    for (let rangeIndex = firstRangeIndex; rangeIndex < lastRangeIndex; rangeIndex += 1) {
      ranges[rangeIndex - firstRangeIndex] = {
        startTimeMs: timingPairs[rangeIndex * 2]!,
        endTimeMs: timingPairs[rangeIndex * 2 + 1]!,
      };
    }
    overlapRangesByRow[rowIndex] = ranges;
  }
  return { overlapRangesByRow };
}

/** Distinguishes compact row-window columns from legacy structural row-window payloads. */
function isDehydratedTraceChunkRowWindowTable(
  rowWindowTable: DehydratedTraceChunkData['rowWindowTable'],
): rowWindowTable is DehydratedTraceChunkRowWindowTable {
  return rowWindowTable != null && 'type' in rowWindowTable
    ? rowWindowTable.type === 'dehydrated-trace-chunk-row-window-table'
    : false;
}

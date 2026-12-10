import * as arrow from 'apache-arrow';

import { decodeTraceDependencyWaitModeCode } from '../ingestion/trace-dependency-arrow-fields';
import { decodeTraceSpanTimingStatusCode } from '../ingestion/trace-span-timing-status-code';
import { forEachTraceDatasetActiveSpanRow } from '../trace-dataset';
import {
  encodeCrossProcessDependencyRef,
  encodeLocalSpanRef,
  encodeSameProcessDependencyRef,
  getProcessRefIndex,
  isProcessRef,
  isSpanRef,
  isThreadRef,
} from '../trace-graph/trace-id-encoder';
import { traceDependencyKeywordFlagsHasParent } from '../ingestion/trace-dependency-arrow-fields';

import type { TraceChunk } from '../trace-chunk';
import type { ProcessRef, ThreadRef } from '../trace-graph/trace-id-encoder';
import type { TraceGraph } from '../trace-graph/trace-graph';
import type { SpanRef, TraceProcessId } from '../trace-graph/trace-types';
import type { TraceSqlArrowTable, TraceSqlColumn } from './trace-sql-types';

/** Public schema for the curated `spans` SQL table. */
export const TRACE_SQL_SPANS_COLUMNS: readonly TraceSqlColumn[] = [
  column('span_ref', 'BIGINT', false, 'Stable runtime span reference for viewer navigation.'),
  column('process_ref', 'BIGINT', true, 'Stable runtime reference for the owning process.'),
  column('process_id', 'VARCHAR', false, 'Source-defined owning process identifier.'),
  column('process_name', 'VARCHAR', false, 'Human-readable owning process name.'),
  column('rank_num', 'INTEGER', false, 'Canonical process rank in the loaded trace.'),
  column('thread_ref', 'BIGINT', true, 'Stable runtime reference for the owning thread.'),
  column('thread_id', 'VARCHAR', false, 'Source-defined owning thread identifier.'),
  column('thread_name', 'VARCHAR', false, 'Human-readable owning thread name.'),
  column('span_id', 'VARCHAR', false, 'Source-defined span identifier.'),
  column('external_span_id', 'VARCHAR', true, 'Optional portable external span identifier.'),
  column('name', 'VARCHAR', false, 'Span display name.'),
  column('source', 'VARCHAR', true, 'Optional source or category label.'),
  column('primary_timing_key', 'VARCHAR', false, 'Timing projection used by the viewer.'),
  column('status', 'VARCHAR', false, 'Primary timing completion status.'),
  column('start_time_ms', 'DOUBLE', true, 'Primary timing start in milliseconds.'),
  column('end_time_ms', 'DOUBLE', true, 'Primary timing end in milliseconds.'),
  column('duration_ms', 'DOUBLE', true, 'Primary timing duration in milliseconds.'),
];

/** Public schema for the curated `dependencies` SQL table. */
export const TRACE_SQL_DEPENDENCIES_COLUMNS: readonly TraceSqlColumn[] = [
  column(
    'dependency_ref',
    'BIGINT',
    false,
    'Stable runtime dependency reference for the loaded trace.',
  ),
  column('dependency_kind', 'VARCHAR', false, 'Either same_process or cross_process.'),
  column('process_id', 'VARCHAR', true, 'Owning process for same-process dependencies.'),
  column('start_span_ref', 'BIGINT', true, 'Resolved source span reference.'),
  column('end_span_ref', 'BIGINT', true, 'Resolved destination span reference.'),
  column('wait_mode', 'VARCHAR', false, 'Dependency timing relationship.'),
  column('bidirectional', 'BOOLEAN', false, 'Whether the dependency is bidirectional.'),
  column('wait_time_ms', 'DOUBLE', false, 'Dependency wait duration in milliseconds.'),
  column('topology', 'VARCHAR', true, 'Optional cross-process topology label.'),
  column('waiting', 'BOOLEAN', true, 'Whether a cross-process dependency is waiting.'),
  column('wait_not_finished', 'BOOLEAN', true, 'Whether a cross-process wait remains unfinished.'),
  column('has_parent_keyword', 'BOOLEAN', false, 'Whether the dependency carries PARENT.'),
];

/**
 * Builds the curated Arrow tables exposed to local SQL for one immutable graph generation.
 *
 * The projection deliberately excludes sidecar JSON, keywords, application-owned user data, and
 * raw source events. It scans canonical Arrow columns once when the graph changes; render and query
 * result paths never reconstruct these tables.
 */
export function buildTraceSqlArrowTables(traceGraph: Readonly<TraceGraph>): TraceSqlArrowTable[] {
  return [buildTraceSqlSpansTable(traceGraph), buildTraceSqlDependenciesTable(traceGraph)];
}

/** Builds the curated span table without materializing compatibility span objects. */
function buildTraceSqlSpansTable(traceGraph: Readonly<TraceGraph>): TraceSqlArrowTable {
  const dataset = traceGraph.traceDataset;
  const processById = new Map(dataset.processes.map((process) => [process.processId, process]));
  const values = createSpanColumnValues();
  let currentChunk: TraceChunk | null = null;
  let columns: ReturnType<typeof readSpanColumns> | null = null;

  forEachTraceDatasetActiveSpanRow(dataset, (chunk, rowIndex, spanRef) => {
    if (currentChunk !== chunk) {
      currentChunk = chunk;
      columns = readSpanColumns(chunk);
    }
    if (!columns) {
      return;
    }
    const processRef = readProcessRef(chunk, columns.processRef, rowIndex);
    const threadRef = readThreadRef(columns.threadRef?.get(rowIndex));
    const processId =
      processRef == null ? null : dataset.ownerRefSnapshot.processIdByRef.get(processRef);
    const process = processId == null ? null : processById.get(processId);
    const threadId = readString(columns.threadId?.get(rowIndex)) ?? '';

    values.spanRef.push(spanRef);
    values.processRef.push(processRef);
    values.processId.push(processId ?? '');
    values.processName.push(process?.name ?? String(processId ?? ''));
    values.rankNum.push(
      process?.rankNum ?? (processRef == null ? -1 : getProcessRefIndex(processRef)),
    );
    values.threadRef.push(threadRef);
    values.threadId.push(threadId);
    values.threadName.push(process?.threadMap[threadId as never]?.name ?? threadId);
    values.spanId.push(readString(columns.spanId?.get(rowIndex)) ?? '');
    values.externalSpanId.push(readOptionalString(columns.externalSpanId?.get(rowIndex)));
    values.name.push(readString(columns.name?.get(rowIndex)) ?? '');
    values.source.push(readOptionalString(columns.source?.get(rowIndex)));
    values.primaryTimingKey.push(readString(columns.primaryTimingKey?.get(rowIndex)) ?? 'primary');
    values.status.push(
      decodeTraceSpanTimingStatusCode(columns.statusCode?.get(rowIndex)) ?? 'not-started',
    );
    values.startTimeMs.push(readNullableFiniteNumber(columns.startTimeMs?.get(rowIndex)));
    values.endTimeMs.push(readNullableFiniteNumber(columns.endTimeMs?.get(rowIndex)));
    values.durationMs.push(readNullableFiniteNumber(columns.durationMs?.get(rowIndex)));
  });

  const table = new arrow.Table({
    span_ref: int64(values.spanRef),
    process_ref: int64(values.processRef),
    process_id: utf8(values.processId),
    process_name: utf8(values.processName),
    rank_num: int32(values.rankNum),
    thread_ref: int64(values.threadRef),
    thread_id: utf8(values.threadId),
    thread_name: utf8(values.threadName),
    span_id: utf8(values.spanId),
    external_span_id: utf8(values.externalSpanId),
    name: utf8(values.name),
    source: utf8(values.source),
    primary_timing_key: utf8(values.primaryTimingKey),
    status: utf8(values.status),
    start_time_ms: float64(values.startTimeMs),
    end_time_ms: float64(values.endTimeMs),
    duration_ms: float64(values.durationMs),
  });
  return {
    name: 'spans',
    description: 'Curated scalar timing and ownership fields for every active loaded span.',
    rowCount: table.numRows,
    columns: TRACE_SQL_SPANS_COLUMNS,
    table,
  };
}

/** Builds one normalized dependency table from process-local and cross-process Arrow sources. */
function buildTraceSqlDependenciesTable(traceGraph: Readonly<TraceGraph>): TraceSqlArrowTable {
  const dataset = traceGraph.traceDataset;
  const values = createDependencyColumnValues();
  for (const process of dataset.processes) {
    const table = dataset.sameProcessDependencyTableMap[process.processId as TraceProcessId];
    if (!table) {
      continue;
    }
    const processRef = dataset.ownerRefSnapshot.processRefById.get(
      process.processId as TraceProcessId,
    );
    const processIndex = processRef == null ? process.rankNum : getProcessRefIndex(processRef);
    const startSpanRef = table.getChild('startSpanRef');
    const endSpanRef = table.getChild('endSpanRef');
    const waitModeCode = table.getChild('waitModeCode');
    const bidirectional = table.getChild('bidirectional');
    const waitTimeMs = table.getChild('waitTimeMs');
    const keywordFlags = table.getChild('keywordFlags');
    for (let rowIndex = 0; rowIndex < table.numRows; rowIndex += 1) {
      const startRef = readSpanRef(startSpanRef?.get(rowIndex));
      const endRef = readSpanRef(endSpanRef?.get(rowIndex));
      if (!dependencyBelongsToActiveDataset(dataset.spanRefs, startRef, endRef)) {
        continue;
      }
      values.dependencyRef.push(
        encodeSameProcessDependencyRef(encodeLocalSpanRef(processIndex, rowIndex)),
      );
      values.dependencyKind.push('same_process');
      values.processId.push(process.processId);
      values.startSpanRef.push(startRef);
      values.endSpanRef.push(endRef);
      values.waitMode.push(
        decodeTraceDependencyWaitModeCode(waitModeCode?.get(rowIndex)) ?? 'end-to-start',
      );
      values.bidirectional.push(Boolean(bidirectional?.get(rowIndex)));
      values.waitTimeMs.push(readFiniteNumber(waitTimeMs?.get(rowIndex)));
      values.topology.push(null);
      values.waiting.push(null);
      values.waitNotFinished.push(null);
      values.hasParentKeyword.push(
        traceDependencyKeywordFlagsHasParent(keywordFlags?.get(rowIndex)),
      );
    }
  }

  const crossTable = dataset.crossProcessDependencyTable;
  const startSpanRef = crossTable.getChild('startSpanRef');
  const endSpanRef = crossTable.getChild('endSpanRef');
  for (let rowIndex = 0; rowIndex < crossTable.numRows; rowIndex += 1) {
    const startRef = readSpanRef(startSpanRef?.get(rowIndex));
    const endRef = readSpanRef(endSpanRef?.get(rowIndex));
    if (!dependencyBelongsToActiveDataset(dataset.spanRefs, startRef, endRef)) {
      continue;
    }
    values.dependencyRef.push(encodeCrossProcessDependencyRef(rowIndex));
    values.dependencyKind.push('cross_process');
    values.processId.push(null);
    values.startSpanRef.push(startRef);
    values.endSpanRef.push(endRef);
    values.waitMode.push(
      readString(crossTable.getChild('waitMode')?.get(rowIndex)) ?? 'end-to-start',
    );
    values.bidirectional.push(Boolean(crossTable.getChild('bidirectional')?.get(rowIndex)));
    values.waitTimeMs.push(readFiniteNumber(crossTable.getChild('waitTimeMs')?.get(rowIndex)));
    values.topology.push(readOptionalString(crossTable.getChild('topology')?.get(rowIndex)));
    values.waiting.push(Boolean(crossTable.getChild('waiting')?.get(rowIndex)));
    values.waitNotFinished.push(Boolean(crossTable.getChild('waitNotFinished')?.get(rowIndex)));
    values.hasParentKeyword.push(Boolean(crossTable.getChild('hasParentKeyword')?.get(rowIndex)));
  }

  const table = new arrow.Table({
    dependency_ref: int64(values.dependencyRef),
    dependency_kind: utf8(values.dependencyKind),
    process_id: utf8(values.processId),
    start_span_ref: int64(values.startSpanRef),
    end_span_ref: int64(values.endSpanRef),
    wait_mode: utf8(values.waitMode),
    bidirectional: bool(values.bidirectional),
    wait_time_ms: float64(values.waitTimeMs),
    topology: utf8(values.topology),
    waiting: bool(values.waiting),
    wait_not_finished: bool(values.waitNotFinished),
    has_parent_keyword: bool(values.hasParentKeyword),
  });
  return {
    name: 'dependencies',
    description: 'Resolved same-process and cross-process dependency edges for active spans.',
    rowCount: table.numRows,
    columns: TRACE_SQL_DEPENDENCIES_COLUMNS,
    table,
  };
}

/** Creates one public column descriptor. */
function column(
  name: string,
  type: string,
  nullable: boolean,
  description: string,
): TraceSqlColumn {
  return { name, type, nullable, description };
}

/** Returns hot span vectors once per chunk during projection. */
function readSpanColumns(chunk: TraceChunk) {
  return {
    processRef: chunk.spanTable.getChild('process_ref'),
    threadRef: chunk.spanTable.getChild('thread_ref'),
    spanId: chunk.spanTable.getChild('span_id'),
    externalSpanId: chunk.spanTable.getChild('external_span_id'),
    threadId: chunk.spanTable.getChild('thread_id'),
    name: chunk.spanTable.getChild('name'),
    source: chunk.spanTable.getChild('source'),
    primaryTimingKey: chunk.spanTable.getChild('primary_timing_key'),
    statusCode: chunk.spanTable.getChild('status_code'),
    startTimeMs: chunk.spanTable.getChild('start_time_ms'),
    endTimeMs: chunk.spanTable.getChild('end_time_ms'),
    durationMs: chunk.spanTable.getChild('duration_ms'),
  };
}

/** Resolves one canonical row owner without materializing a span. */
function readProcessRef(
  chunk: TraceChunk,
  columnValue: ReturnType<TraceChunk['spanTable']['getChild']>,
  rowIndex: number,
): ProcessRef | null {
  if (chunk.processRefs.length === 1) {
    const processRef = chunk.processRefs[0];
    return processRef != null && isProcessRef(processRef) ? processRef : null;
  }
  const processRef = readSafeInteger(columnValue?.get(rowIndex));
  return processRef != null && isProcessRef(processRef) ? processRef : null;
}

/** Returns whether a dependency's resolved endpoints are active in a row-selected dataset. */
function dependencyBelongsToActiveDataset(
  activeSpanRefs: readonly SpanRef[] | undefined,
  startSpanRef: SpanRef | null,
  endSpanRef: SpanRef | null,
): boolean {
  if (!activeSpanRefs) {
    return true;
  }
  return (
    startSpanRef != null &&
    endSpanRef != null &&
    sortedIncludes(activeSpanRefs, startSpanRef) &&
    sortedIncludes(activeSpanRefs, endSpanRef)
  );
}

/** Tests membership in one ascending ref array without allocating a Set. */
function sortedIncludes(values: readonly SpanRef[], target: SpanRef): boolean {
  let low = 0;
  let high = values.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const value = values[middle]!;
    if (value === target) {
      return true;
    }
    if (value < target) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return false;
}

/** Reads one finite number, replacing malformed cells with zero. */
function readFiniteNumber(value: unknown): number {
  return readNullableFiniteNumber(value) ?? 0;
}

/** Reads one finite number while preserving malformed or missing timing cells as null. */
function readNullableFiniteNumber(value: unknown): number | null {
  const numberValue = typeof value === 'bigint' ? Number(value) : value;
  return typeof numberValue === 'number' && Number.isFinite(numberValue) ? numberValue : null;
}

/** Reads one safe integer or null. */
function readSafeInteger(value: unknown): number | null {
  const numberValue = typeof value === 'bigint' ? Number(value) : value;
  return typeof numberValue === 'number' && Number.isSafeInteger(numberValue) ? numberValue : null;
}

/** Reads one valid thread ref or null. */
function readThreadRef(value: unknown): ThreadRef | null {
  const threadRef = readSafeInteger(value);
  return threadRef != null && isThreadRef(threadRef) ? threadRef : null;
}

/** Reads one string scalar. */
function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Reads one optional string while normalizing Arrow empty-string sentinels to null. */
function readOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Reads one optional canonical span ref. */
function readSpanRef(value: unknown): SpanRef | null {
  const ref = readSafeInteger(value);
  return ref != null && isSpanRef(ref) ? ref : null;
}

/** Builds a Float64 vector with a stable type even for empty arrays. */
function float64(values: readonly (number | null)[]): arrow.Vector<arrow.Float64> {
  return arrow.vectorFromArray(values, new arrow.Float64());
}

/** Builds an Int64 vector from safe integer references while preserving nulls. */
function int64(values: readonly (number | null)[]): arrow.Vector<arrow.Int64> {
  return arrow.vectorFromArray(
    values.map((value) => (value == null ? null : BigInt(value))),
    new arrow.Int64(),
  );
}

/** Builds an Int32 vector with a stable type even for empty arrays. */
function int32(values: readonly number[]): arrow.Vector<arrow.Int32> {
  return arrow.vectorFromArray(values, new arrow.Int32());
}

/** Builds a UTF-8 vector with a stable type even for empty arrays. */
function utf8(values: readonly (string | null)[]): arrow.Vector<arrow.Utf8> {
  return arrow.vectorFromArray(values, new arrow.Utf8());
}

/** Builds a Boolean vector with a stable type even for empty arrays. */
function bool(values: readonly (boolean | null)[]): arrow.Vector<arrow.Bool> {
  return arrow.vectorFromArray(values, new arrow.Bool());
}

/** Allocates transient span columns for one graph-change projection. */
function createSpanColumnValues() {
  return {
    spanRef: [] as number[],
    processRef: [] as Array<number | null>,
    processId: [] as string[],
    processName: [] as string[],
    rankNum: [] as number[],
    threadRef: [] as Array<number | null>,
    threadId: [] as string[],
    threadName: [] as string[],
    spanId: [] as string[],
    externalSpanId: [] as Array<string | null>,
    name: [] as string[],
    source: [] as Array<string | null>,
    primaryTimingKey: [] as string[],
    status: [] as string[],
    startTimeMs: [] as Array<number | null>,
    endTimeMs: [] as Array<number | null>,
    durationMs: [] as Array<number | null>,
  };
}

/** Allocates transient dependency columns for one graph-change projection. */
function createDependencyColumnValues() {
  return {
    dependencyRef: [] as number[],
    dependencyKind: [] as string[],
    processId: [] as Array<string | null>,
    startSpanRef: [] as Array<number | null>,
    endSpanRef: [] as Array<number | null>,
    waitMode: [] as string[],
    bidirectional: [] as boolean[],
    waitTimeMs: [] as number[],
    topology: [] as Array<string | null>,
    waiting: [] as Array<boolean | null>,
    waitNotFinished: [] as Array<boolean | null>,
    hasParentKeyword: [] as boolean[],
  };
}

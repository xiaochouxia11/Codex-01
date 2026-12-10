import {
  buildArrowTraceSameProcessDependencyTableFromColumns,
  buildArrowTraceSpanTableFromColumns,
} from '../ingestion/arrow-trace';
import { createStaticTraceChunkStore } from '../trace-chunk-store';
import {
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
} from '../trace-graph/trace-id-encoder';

import type { ArrowTraceProcessMetadata } from '../ingestion/arrow-trace';
import type { TraceChunk } from '../trace-chunk';
import type { TraceChunkData } from '../trace-chunk-data';
import type {
  TraceChunkDescriptor,
  TraceChunkStore,
  TraceChunkStoreReadyChunk,
} from '../trace-chunk-store';
import type { TraceOwnerRefRegistry } from '../trace-graph/trace-owner-ref-registry';
import type {
  TraceCrossProcessDependency,
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceProcessId,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../trace-graph/trace-types';

/** Stable span name used by optional synthetic text-filter scenarios. */
export const SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME = 'synthetic-filter-match';

/** Stable span name used by optional hidden-parent projection scenarios. */
export const SYNTHETIC_ARROW_TRACE_HIDDEN_PARENT_NAME = 'synthetic-hidden-parent';

/** Options for generating a deterministic Arrow-backed synthetic trace fixture. */
export type SyntheticArrowTraceFixtureOptions = {
  /** Number of span rows generated across every process chunk. */
  readonly rowCount: number;
  /** Number of process-scoped chunks to generate. Defaults to eight for large fixtures. */
  readonly processCount?: number;
  /** Number of repeated thread lanes generated within every process. Defaults to four. */
  readonly threadsPerProcess?: number;
  /** Stable fixture identity used for chunk keys and store diagnostics. */
  readonly identityKey?: string;
  /** Optional global row stride whose matching rows receive the text-filter match name. */
  readonly textFilterMatchEvery?: number;
  /** Optional global source-row stride whose local dependencies become PARENT edges. */
  readonly parentDependencyEvery?: number;
  /** Optional global destination-row stride that adds a visible cross-process PARENT edge. */
  readonly crossProcessParentEvery?: number;
  /** Optional global row stride that adds alternating incoming/outgoing cross-process DATA edges. */
  readonly crossProcessDataEvery?: number;
  /** Optional global row stride that hides bridge spans and attaches remote PARENT edges. */
  readonly hiddenParentBridgeEvery?: number;
  /** Number of visible local children attached to each hidden parent bridge. Defaults to one. */
  readonly hiddenParentFanout?: number;
};

/** Expected deterministic counts and bounds produced by one synthetic fixture. */
export type SyntheticArrowTraceFixtureSummary = {
  /** Number of generated span rows. */
  readonly spanCount: number;
  /** Number of generated process chunks. */
  readonly processCount: number;
  /** Number of generated thread metadata rows. */
  readonly threadCount: number;
  /** Number of sequential same-process dependencies. */
  readonly sameProcessDependencyCount: number;
  /** Number of same-process dependencies marked as PARENT edges. */
  readonly parentSameProcessDependencyCount: number;
  /** Number of graph-global cross-process dependencies. */
  readonly crossProcessDependencyCount: number;
  /** Number of graph-global cross-process dependencies marked as PARENT edges. */
  readonly parentCrossProcessDependencyCount: number;
  /** Number of hidden span rows acting as cross-process parent bridges. */
  readonly hiddenParentBridgeCount: number;
  /** Earliest generated start timestamp in milliseconds. */
  readonly minTimeMs: number;
  /** Latest generated end timestamp in milliseconds. */
  readonly maxTimeMs: number;
  /** Number of rows named for the optional deterministic text-filter scenario. */
  readonly textFilterMatchCount: number;
};

/** Ready chunk inputs used by dataset and graph materialization benchmarks. */
export type SyntheticArrowTraceMaterializationInputs = {
  /** Append-only owner-ref registry finalized by the synthetic chunk store. */
  readonly ownerRefRegistry: TraceOwnerRefRegistry;
  /** Ready finalized chunks selected for the full synthetic trace. */
  readonly readyChunks: readonly TraceChunkStoreReadyChunk<TraceChunk, TraceChunkDescriptor>[];
  /** Optional deterministic compatibility-boundary cross edges consumed by dataset assembly. */
  readonly crossProcessDependencies?: readonly TraceCrossProcessDependency[];
};

/** Generated Arrow fixture plus the finalized inputs needed by materializers. */
export type SyntheticArrowTraceFixture = {
  /** Parser-local canonical Arrow chunks, retained for buffer identity assertions. */
  readonly chunks: readonly TraceChunkData[];
  /** Static store that owns finalized chunk refs for the fixture. */
  readonly traceStore: TraceChunkStore<TraceChunk, TraceChunkDescriptor>;
  /** Full-selection inputs passed to dataset and graph materializers. */
  readonly materializationInputs: SyntheticArrowTraceMaterializationInputs;
  /** Deterministic counts and timing bounds expected from materialization. */
  readonly summary: SyntheticArrowTraceFixtureSummary;
};

/**
 * Build deterministic process-scoped Arrow chunks without materializing JSONTrace or TraceSpan
 * object rows.
 */
export function buildSyntheticArrowTraceFixture(
  options: SyntheticArrowTraceFixtureOptions,
): SyntheticArrowTraceFixture {
  const rowCount = requirePositiveInteger(options.rowCount, 'rowCount');
  const processCount = Math.min(
    rowCount,
    requirePositiveInteger(options.processCount ?? Math.min(8, rowCount), 'processCount'),
  );
  const threadsPerProcess = requirePositiveInteger(
    options.threadsPerProcess ?? 4,
    'threadsPerProcess',
  );
  const textFilterMatchEvery =
    options.textFilterMatchEvery == null
      ? null
      : requirePositiveInteger(options.textFilterMatchEvery, 'textFilterMatchEvery');
  const parentDependencyEvery =
    options.parentDependencyEvery == null
      ? null
      : requirePositiveInteger(options.parentDependencyEvery, 'parentDependencyEvery');
  const crossProcessParentEvery =
    options.crossProcessParentEvery == null
      ? null
      : requirePositiveInteger(options.crossProcessParentEvery, 'crossProcessParentEvery');
  const crossProcessDataEvery =
    options.crossProcessDataEvery == null
      ? null
      : requirePositiveInteger(options.crossProcessDataEvery, 'crossProcessDataEvery');
  const hiddenParentBridgeEvery =
    options.hiddenParentBridgeEvery == null
      ? null
      : requirePositiveInteger(options.hiddenParentBridgeEvery, 'hiddenParentBridgeEvery');
  const hiddenParentFanout = requirePositiveInteger(
    options.hiddenParentFanout ?? 1,
    'hiddenParentFanout',
  );
  const identityKey = options.identityKey ?? 'synthetic-arrow-trace-' + rowCount;
  const chunks = buildSyntheticTraceChunks({
    identityKey,
    hiddenParentBridgeEvery,
    hiddenParentFanout,
    parentDependencyEvery,
    processCount,
    rowCount,
    textFilterMatchEvery,
    threadsPerProcess,
  });
  const crossProcessDependencies = buildSyntheticCrossProcessDependencies({
    chunks,
    crossProcessDataEvery,
    crossProcessParentEvery,
    hiddenParentBridgeEvery,
  });
  const traceStore = createStaticTraceChunkStore({ identityKey, chunks });
  const selection = traceStore.select({
    window: { startTimeMs: 1, endTimeMs: rowCount + 1 },
    spanBudget: null,
  });
  let materializationInputs: SyntheticArrowTraceMaterializationInputs | null = null;
  traceStore.withReadyChunks(selection, ({ ownerRefRegistry, readyChunks }) => {
    materializationInputs = {
      ownerRefRegistry,
      readyChunks,
      ...(crossProcessDependencies.length > 0 ? { crossProcessDependencies } : {}),
    };
    return null;
  });
  if (!materializationInputs) {
    throw new Error('Expected synthetic trace chunks to be ready for materialization.');
  }

  return {
    chunks,
    traceStore,
    materializationInputs,
    summary: {
      spanCount: rowCount,
      processCount,
      threadCount: computeSyntheticThreadCount(rowCount, processCount, threadsPerProcess),
      sameProcessDependencyCount: chunks.reduce(
        (count, chunk) => count + chunk.resolvedSameProcessDependencyTable.numRows,
        0,
      ),
      parentSameProcessDependencyCount:
        parentDependencyEvery != null || hiddenParentBridgeEvery != null
          ? countSyntheticParentDependencies(chunks)
          : 0,
      crossProcessDependencyCount: crossProcessDependencies.length,
      parentCrossProcessDependencyCount: crossProcessDependencies.reduce(
        (count, dependency) => count + (dependency.keywords.has('PARENT') ? 1 : 0),
        0,
      ),
      hiddenParentBridgeCount:
        hiddenParentBridgeEvery == null
          ? 0
          : countSyntheticHiddenParentBridges(chunks, hiddenParentBridgeEvery),
      minTimeMs: 1,
      maxTimeMs: rowCount + 1,
      textFilterMatchCount:
        textFilterMatchEvery == null ? 0 : Math.floor((rowCount - 1) / textFilterMatchEvery) + 1,
    },
  };
}

/** Build process-scoped parser-local chunks from aligned synthetic Arrow columns. */
function buildSyntheticTraceChunks(params: {
  /** Stable fixture identity used in generated chunk keys. */
  readonly identityKey: string;
  /** Optional global row stride that hides parent bridge spans. */
  readonly hiddenParentBridgeEvery: number | null;
  /** Number of visible children attached to each hidden bridge. */
  readonly hiddenParentFanout: number;
  /** Optional global source-row stride for local PARENT dependencies. */
  readonly parentDependencyEvery: number | null;
  /** Number of process-scoped chunks to generate. */
  readonly processCount: number;
  /** Number of span rows generated across chunks. */
  readonly rowCount: number;
  /** Optional global row stride whose matching rows receive the text-filter match name. */
  readonly textFilterMatchEvery: number | null;
  /** Number of repeated thread lanes generated per process. */
  readonly threadsPerProcess: number;
}): readonly TraceChunkData[] {
  const chunks: TraceChunkData[] = [];
  let globalRowOffset = 0;
  for (let processIndex = 0; processIndex < params.processCount; processIndex += 1) {
    const localRowCount =
      Math.floor(params.rowCount / params.processCount) +
      (processIndex < params.rowCount % params.processCount ? 1 : 0);
    chunks.push(
      buildSyntheticProcessChunk({
        chunkKey: params.identityKey + ':process:' + processIndex,
        globalRowOffset,
        hiddenParentBridgeEvery: params.hiddenParentBridgeEvery,
        hiddenParentFanout: params.hiddenParentFanout,
        localRowCount,
        parentDependencyEvery: params.parentDependencyEvery,
        processIndex,
        textFilterMatchEvery: params.textFilterMatchEvery,
        threadsPerProcess: params.threadsPerProcess,
      }),
    );
    globalRowOffset += localRowCount;
  }
  return chunks;
}

/** Build one process-scoped parser-local chunk from aligned scalar columns. */
function buildSyntheticProcessChunk(params: {
  /** Stable chunk key used by the static chunk store. */
  readonly chunkKey: string;
  /** First global synthetic row represented by this chunk. */
  readonly globalRowOffset: number;
  /** Optional global row stride that hides parent bridge spans. */
  readonly hiddenParentBridgeEvery: number | null;
  /** Number of visible children attached to each hidden bridge. */
  readonly hiddenParentFanout: number;
  /** Number of rows represented by this chunk. */
  readonly localRowCount: number;
  /** Optional global source-row stride for local PARENT dependencies. */
  readonly parentDependencyEvery: number | null;
  /** Dense synthetic process ordinal. */
  readonly processIndex: number;
  /** Optional global row stride whose matching rows receive the text-filter match name. */
  readonly textFilterMatchEvery: number | null;
  /** Number of repeated thread lanes generated for this process. */
  readonly threadsPerProcess: number;
}): TraceChunkData {
  const processId = ('synthetic-process-' + params.processIndex) as TraceProcessId;
  const threadCount = Math.min(params.threadsPerProcess, params.localRowCount);
  const threads = buildSyntheticThreads(processId, threadCount);
  const threadIds = Array.from({ length: params.localRowCount }, (_, rowIndex) => {
    const thread = threads[rowIndex % threadCount];
    if (!thread) {
      throw new Error('Expected synthetic thread metadata for every span row.');
    }
    return thread.threadId;
  });
  const spanIds = Array.from(
    { length: params.localRowCount },
    (_, rowIndex) => ('synthetic-span-' + (params.globalRowOffset + rowIndex)) as TraceSpanId,
  );
  const startTimeMs = Array.from(
    { length: params.localRowCount },
    (_, rowIndex) => params.globalRowOffset + rowIndex + 1,
  );
  const endTimeMs = startTimeMs.map((startTime) => startTime + 1);
  const dependencyStartSpanRefs = Array.from(
    { length: Math.max(0, params.localRowCount - 1) },
    (_, rowIndex) => encodeSpanRef(params.processIndex, rowIndex),
  );
  const dependencyEndSpanRefs = dependencyStartSpanRefs.map((_spanRef, rowIndex) =>
    encodeSpanRef(params.processIndex, rowIndex + 1),
  );
  const dependencyParentFlags = dependencyStartSpanRefs.map(
    (_spanRef, rowIndex) =>
      params.parentDependencyEvery != null &&
      (params.globalRowOffset + rowIndex) % params.parentDependencyEvery === 0,
  );
  for (let rowIndex = 1; rowIndex < params.localRowCount - 1; rowIndex += 1) {
    if (!isSyntheticHiddenParentRow(params, rowIndex)) {
      continue;
    }
    dependencyParentFlags[rowIndex] = true;
    for (
      let childOffset = 2;
      childOffset <= params.hiddenParentFanout && rowIndex + childOffset < params.localRowCount;
      childOffset += 1
    ) {
      dependencyStartSpanRefs.push(encodeSpanRef(params.processIndex, rowIndex));
      dependencyEndSpanRefs.push(encodeSpanRef(params.processIndex, rowIndex + childOffset));
      dependencyParentFlags.push(true);
    }
  }
  const dependencyCount = dependencyStartSpanRefs.length;
  const process = buildSyntheticProcessMetadata(processId, params.processIndex, threads);

  return {
    type: 'trace-chunk-data',
    chunkKey: params.chunkKey,
    processes: [process],
    processId,
    spanTable: buildArrowTraceSpanTableFromColumns({
      process_ref: Array(params.localRowCount).fill(encodeProcessRef(params.processIndex)),
      thread_ref: threadIds.map((_, rowIndex) =>
        encodeProcessThreadRef(params.processIndex, rowIndex % threadCount),
      ),
      span_id: spanIds,
      external_span_id: spanIds,
      thread_id: threadIds,
      name: Array.from({ length: params.localRowCount }, (_, rowIndex) =>
        isSyntheticHiddenParentRow(params, rowIndex)
          ? SYNTHETIC_ARROW_TRACE_HIDDEN_PARENT_NAME
          : params.textFilterMatchEvery != null &&
              (params.globalRowOffset + rowIndex) % params.textFilterMatchEvery === 0
            ? SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME
            : 'synthetic-work',
      ),
      primary_timing_key: Array(params.localRowCount).fill('primary'),
      status: Array(params.localRowCount).fill('finished'),
      start_time_ms: startTimeMs,
      end_time_ms: endTimeMs,
      duration_ms: Array(params.localRowCount).fill(1),
    }),
    resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTableFromColumns({
      startSpanRef: dependencyStartSpanRefs,
      endSpanRef: dependencyEndSpanRefs,
      waitMode: Array(dependencyCount).fill('end-to-start'),
      bidirectional: Array(dependencyCount).fill(false),
      waitTimeMs: Array(dependencyCount).fill(0),
      hasParentKeyword: dependencyParentFlags,
    }),
    diagnostics: {
      rowCount: params.localRowCount,
      notStartedSpanCount: 0,
      unfinishedSpanCount: 0,
      invalidRecordCount: 0,
      minTimeMs: startTimeMs[0] ?? null,
      maxTimeMs: endTimeMs[endTimeMs.length - 1] ?? null,
      warningCounters: {},
    },
    refState: 'parser-local',
  };
}

/** Return whether one process-local span row acts as a deterministic hidden parent bridge. */
function isSyntheticHiddenParentRow(
  params: {
    /** First global row represented by the candidate's process chunk. */
    readonly globalRowOffset: number;
    /** Optional global stride selecting hidden bridge rows. */
    readonly hiddenParentBridgeEvery: number | null;
    /** Number of local rows available to supply a visible child. */
    readonly localRowCount: number;
  },
  rowIndex: number,
): boolean {
  return (
    params.hiddenParentBridgeEvery != null &&
    rowIndex > 0 &&
    rowIndex + 1 < params.localRowCount &&
    (params.globalRowOffset + rowIndex) % params.hiddenParentBridgeEvery === 0
  );
}

/** Build opt-in cross-rank PARENT/DATA rows without changing the default zero-cross fixture. */
function buildSyntheticCrossProcessDependencies(params: {
  /** Process-scoped parser-local chunks used to resolve deterministic external span ids. */
  readonly chunks: readonly TraceChunkData[];
  /** Optional global row stride for alternating incoming/outgoing DATA dependencies. */
  readonly crossProcessDataEvery: number | null;
  /** Optional global row stride for visible-endpoint PARENT dependencies. */
  readonly crossProcessParentEvery: number | null;
  /** Optional global row stride for hidden-destination cross-process PARENT bridges. */
  readonly hiddenParentBridgeEvery: number | null;
}): readonly TraceCrossProcessDependency[] {
  if (
    params.chunks.length < 2 ||
    (params.crossProcessDataEvery == null &&
      params.crossProcessParentEvery == null &&
      params.hiddenParentBridgeEvery == null)
  ) {
    return [];
  }

  const dependencies: TraceCrossProcessDependency[] = [];
  let globalRowOffset = 0;
  for (const [processIndex, chunk] of params.chunks.entries()) {
    const rowCount = chunk.spanTable.numRows;
    const remoteProcessIndex = (processIndex + params.chunks.length - 1) % params.chunks.length;
    const remoteChunk = params.chunks[remoteProcessIndex];
    if (!remoteChunk || remoteChunk.spanTable.numRows === 0) {
      globalRowOffset += rowCount;
      continue;
    }
    const remoteSpanIds = remoteChunk.spanTable.getChild('span_id');
    const spanIds = chunk.spanTable.getChild('span_id');
    const remoteSpanId = remoteSpanIds?.get(0) as TraceSpanId | null;
    if (remoteSpanId == null) {
      globalRowOffset += rowCount;
      continue;
    }
    for (let rowIndex = 1; rowIndex < rowCount; rowIndex += 1) {
      const globalRowIndex = globalRowOffset + rowIndex;
      const spanId = spanIds?.get(rowIndex) as TraceSpanId | null;
      if (spanId == null) {
        continue;
      }
      if (
        params.crossProcessParentEvery != null &&
        globalRowIndex % params.crossProcessParentEvery === 0
      ) {
        dependencies.push(
          createSyntheticCrossProcessDependency({
            dependencyIndex: dependencies.length,
            endProcessIndex: processIndex,
            endSpanId: spanId,
            keyword: 'PARENT',
            startProcessIndex: remoteProcessIndex,
            startSpanId: remoteSpanId,
          }),
        );
      }
      if (
        params.hiddenParentBridgeEvery != null &&
        rowIndex + 1 < rowCount &&
        globalRowIndex % params.hiddenParentBridgeEvery === 0
      ) {
        dependencies.push(
          createSyntheticCrossProcessDependency({
            dependencyIndex: dependencies.length,
            endProcessIndex: processIndex,
            endSpanId: spanId,
            keyword: 'PARENT',
            startProcessIndex: remoteProcessIndex,
            startSpanId: remoteSpanId,
          }),
        );
      }
      if (
        params.crossProcessDataEvery != null &&
        globalRowIndex % params.crossProcessDataEvery === 0
      ) {
        const localIsSource = Math.floor(globalRowIndex / params.crossProcessDataEvery) % 2 === 0;
        dependencies.push(
          createSyntheticCrossProcessDependency({
            dependencyIndex: dependencies.length,
            endProcessIndex: localIsSource ? remoteProcessIndex : processIndex,
            endSpanId: localIsSource ? remoteSpanId : spanId,
            keyword: 'DATA',
            startProcessIndex: localIsSource ? processIndex : remoteProcessIndex,
            startSpanId: localIsSource ? spanId : remoteSpanId,
          }),
        );
      }
    }
    globalRowOffset += rowCount;
  }

  return dependencies;
}

/** Build one deterministic cross-process dependency at the fixture's compatibility boundary. */
function createSyntheticCrossProcessDependency(params: {
  /** Stable deterministic row ordinal used for compatibility ids. */
  readonly dependencyIndex: number;
  /** Rank ordinal owning the destination span. */
  readonly endProcessIndex: number;
  /** External destination span identifier. */
  readonly endSpanId: TraceSpanId;
  /** Dependency keyword and topology category. */
  readonly keyword: 'DATA' | 'PARENT';
  /** Rank ordinal owning the source span. */
  readonly startProcessIndex: number;
  /** External source span identifier. */
  readonly startSpanId: TraceSpanId;
}): TraceCrossProcessDependency {
  const dependencyId = ('synthetic-cross-' + params.dependencyIndex) as TraceDependencyId;
  return {
    type: 'trace-cross-process-dependency',
    dependencyId,
    endpointId: (dependencyId + ':endpoint') as TraceCrossProcessEndpointId,
    startRankNum: params.startProcessIndex,
    endRankNum: params.endProcessIndex,
    startSpanId: params.startSpanId,
    endSpanId: params.endSpanId,
    waitMode: 'start-to-start',
    bidirectional: false,
    topology: params.keyword === 'PARENT' ? 'parent' : 'cross',
    waitTimeMs: 0,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set([params.keyword]),
  };
}

/** Count canonical local parent rows without expanding any Arrow dependency row objects. */
function countSyntheticParentDependencies(chunks: readonly TraceChunkData[]): number {
  let count = 0;
  for (const chunk of chunks) {
    const keywordFlags = chunk.resolvedSameProcessDependencyTable.getChild('keywordFlags');
    for (
      let rowIndex = 0;
      rowIndex < chunk.resolvedSameProcessDependencyTable.numRows;
      rowIndex += 1
    ) {
      count += (Number(keywordFlags?.get(rowIndex)) & 1) === 1 ? 1 : 0;
    }
  }
  return count;
}

/** Count opt-in hidden bridge rows directly from stable chunk row ordinals. */
function countSyntheticHiddenParentBridges(
  chunks: readonly TraceChunkData[],
  hiddenParentBridgeEvery: number,
): number {
  let count = 0;
  let globalRowOffset = 0;
  for (const chunk of chunks) {
    for (let rowIndex = 1; rowIndex + 1 < chunk.spanTable.numRows; rowIndex += 1) {
      count += (globalRowOffset + rowIndex) % hiddenParentBridgeEvery === 0 ? 1 : 0;
    }
    globalRowOffset += chunk.spanTable.numRows;
  }
  return count;
}

/** Build repeated synthetic thread metadata for one generated process. */
function buildSyntheticThreads(
  processId: TraceProcessId,
  threadCount: number,
): readonly TraceThread[] {
  return Array.from({ length: threadCount }, (_, threadIndex) => {
    const threadId = (processId + ':thread:' + threadIndex) as TraceThreadId;
    return {
      type: 'trace-thread',
      processId,
      threadId,
      name: 'Thread ' + threadIndex,
    };
  });
}

/** Build lightweight process metadata without compatibility span or dependency objects. */
function buildSyntheticProcessMetadata(
  processId: TraceProcessId,
  processIndex: number,
  threads: readonly TraceThread[],
): ArrowTraceProcessMetadata {
  return {
    type: 'trace-process',
    processId,
    name: 'Synthetic Process ' + processIndex,
    tags: [],
    rankNum: processIndex,
    processOrder: processIndex,
    stepNum: 0,
    threads: [...threads],
    threadMap: Object.fromEntries(threads.map((thread) => [thread.threadId, thread])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  };
}

/** Count generated thread metadata rows across uneven process chunk sizes. */
function computeSyntheticThreadCount(
  rowCount: number,
  processCount: number,
  threadsPerProcess: number,
): number {
  let threadCount = 0;
  for (let processIndex = 0; processIndex < processCount; processIndex += 1) {
    const localRowCount =
      Math.floor(rowCount / processCount) + (processIndex < rowCount % processCount ? 1 : 0);
    threadCount += Math.min(threadsPerProcess, localRowCount);
  }
  return threadCount;
}

/** Validate one positive integer fixture option. */
function requirePositiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error('Expected ' + name + ' to be a positive integer; received ' + value + '.');
  }
  return value;
}

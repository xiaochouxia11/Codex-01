import { describe, expect, it, vi } from 'vitest';

import {
  buildArrowTraceCrossProcessDependencyTable,
  buildArrowTraceSameProcessDependencyTableFromColumns,
  buildArrowTraceSpanTableFromColumns,
} from '../ingestion/arrow-trace';
import { finalizeTraceChunkData } from '../trace-chunk';
import {
  encodeChunkRef,
  encodeCrossProcessDependencyRef,
  encodeLocalSpanRef,
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSameProcessDependencyRef,
  encodeSpanRef,
} from './trace-id-encoder';
import {
  appendTraceOutgoingDependencyAdjacency,
  buildTraceOutgoingDependencyAdjacency,
  getTraceIncomingDependencyRefsForSpan,
  getTraceIncomingParentDependencyRefsForSpan,
  getTraceOutgoingDependencyRefsForSpan,
} from './trace-outgoing-dependency-adjacency';

import type { TraceChunkData } from '../trace-chunk-data';
import type {
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceProcessId,
  TraceSpanId,
  TraceThreadId,
} from './trace-types';

describe('TraceOutgoingDependencyAdjacency', () => {
  it('stores direct same-process outgoing refs in sparse span-row buckets', () => {
    const chunk = createTraceChunk({
      chunkIndex: 0,
      processIndex: 0,
      sameProcessDependencyStartSpanRefs: [encodeSpanRef(0, 0)],
      sameProcessDependencyEndSpanRefs: [encodeSpanRef(0, 1)],
    });
    const adjacency = buildTraceOutgoingDependencyAdjacency({
      chunks: [chunk],
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([]),
      processIdsByIndex: [chunk.processId!],
    });

    expect(
      getTraceOutgoingDependencyRefsForSpan({
        adjacency,
        spanRef: encodeSpanRef(0, 0),
      }),
    ).toEqual([encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 0))]);
    expect(
      getTraceOutgoingDependencyRefsForSpan({
        adjacency,
        spanRef: encodeSpanRef(0, 1),
      }),
    ).toEqual([]);
    expect(
      getTraceIncomingDependencyRefsForSpan({
        adjacency,
        spanRef: encodeSpanRef(0, 1),
      }),
    ).toEqual([encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 0))]);
    expect(
      getTraceIncomingParentDependencyRefsForSpan({
        adjacency,
        spanRef: encodeSpanRef(0, 1),
      }),
    ).toEqual([encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 0))]);
    expect(adjacency[0]?.outgoingDependencyRefsBySpanRow[0]).toBe(
      adjacency[0]?.incomingDependencyRefsBySpanRow[1],
    );
    expect(adjacency[0]?.incomingDependencyRefsBySpanRow[1]).toBe(
      adjacency[0]?.incomingParentDependencyRefsBySpanRow[1],
    );
    expect(adjacency[0]?.outgoingDependencyRefsBySpanRow[1]).toBeUndefined();
  });

  it('stores non-parent incoming dependencies without adding them to parent adjacency', () => {
    const chunk = createTraceChunk({
      chunkIndex: 0,
      processIndex: 0,
      sameProcessDependencyStartSpanRefs: [encodeSpanRef(0, 0)],
      sameProcessDependencyEndSpanRefs: [encodeSpanRef(0, 1)],
      sameProcessDependencyHasParentKeyword: false,
    });
    const adjacency = buildTraceOutgoingDependencyAdjacency({
      chunks: [chunk],
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([]),
      processIdsByIndex: [chunk.processId!],
    });

    expect(
      getTraceIncomingDependencyRefsForSpan({
        adjacency,
        spanRef: encodeSpanRef(0, 1),
      }),
    ).toEqual([encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 0))]);
    expect(
      getTraceIncomingParentDependencyRefsForSpan({
        adjacency,
        spanRef: encodeSpanRef(0, 1),
      }),
    ).toEqual([]);
    expect(adjacency[0]?.incomingParentDependencyRefsBySpanRow).toEqual([]);
    expect(adjacency[0]?.outgoingDependencyRefsBySpanRow[0]).toBe(
      adjacency[0]?.incomingDependencyRefsBySpanRow[1],
    );
  });

  it('binds the cross-process Arrow row count once while building canonical adjacency', () => {
    const sourceChunk = createTraceChunk({ chunkIndex: 0, processIndex: 0 });
    const targetChunk = createTraceChunk({ chunkIndex: 1, processIndex: 1 });
    const crossProcessDependencyTable = buildArrowTraceCrossProcessDependencyTable(
      Array.from({ length: 3 }, () =>
        createCrossProcessDependency({
          startSpanRef: encodeSpanRef(0, 0),
          endSpanRef: encodeSpanRef(1, 0),
        }),
      ),
    );
    const readDependencyRowCount = vi.spyOn(crossProcessDependencyTable, 'numRows', 'get');

    const adjacency = buildTraceOutgoingDependencyAdjacency({
      chunks: [sourceChunk, targetChunk],
      crossProcessDependencyTable,
      processIdsByIndex: [sourceChunk.processId!, targetChunk.processId!],
    });

    expect(readDependencyRowCount).toHaveBeenCalledTimes(1);
    expect(
      getTraceOutgoingDependencyRefsForSpan({
        adjacency,
        spanRef: encodeSpanRef(0, 0),
      }),
    ).toEqual([
      encodeCrossProcessDependencyRef(0),
      encodeCrossProcessDependencyRef(1),
      encodeCrossProcessDependencyRef(2),
    ]);
    readDependencyRowCount.mockRestore();
  });

  it('keeps unresolved cross-process rows sparse until an endpoint loads', () => {
    const chunk = createTraceChunk({ chunkIndex: 0, processIndex: 0 });
    const previousAdjacency = buildTraceOutgoingDependencyAdjacency({
      chunks: [chunk],
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([]),
      processIdsByIndex: [chunk.processId!],
    });
    const unresolvedCrossProcessDependencyTable = buildArrowTraceCrossProcessDependencyTable([
      createCrossProcessDependency({}),
    ]);

    const appendedAdjacency = appendTraceOutgoingDependencyAdjacency({
      previousAdjacency,
      addedChunks: [],
      crossProcessDependencyTable: unresolvedCrossProcessDependencyTable,
      previousCrossProcessDependencyRowCount: 0,
      processIdsByIndex: [chunk.processId!],
    });

    expect(appendedAdjacency[0]).toBe(previousAdjacency[0]);
    expect(appendedAdjacency[0]?.outgoingDependencyRefsBySpanRow[0]).toBeUndefined();
    expect(appendedAdjacency[0]?.incomingDependencyRefsBySpanRow[0]).toBeUndefined();
    expect(appendedAdjacency[0]?.incomingParentDependencyRefsBySpanRow).toEqual([]);
  });

  it('binds the window-selected same-process Arrow row count once while building adjacency', () => {
    const chunk = createTraceChunk({
      chunkIndex: 0,
      processIndex: 0,
      sameProcessDependencyStartSpanRefs: [
        encodeSpanRef(0, 0),
        encodeSpanRef(0, 0),
        encodeSpanRef(0, 1),
      ],
      sameProcessDependencyEndSpanRefs: [
        encodeSpanRef(0, 1),
        encodeSpanRef(0, 1),
        encodeSpanRef(0, 0),
      ],
    });
    const dependencyTable = chunk.resolvedSameProcessDependencyTable;
    const readDependencyRowCount = vi.spyOn(dependencyTable, 'numRows', 'get');
    const crossProcessDependencyTable = buildArrowTraceCrossProcessDependencyTable([]);
    const bindDependencyColumn = vi.spyOn(dependencyTable, 'getChild');

    const adjacency = buildTraceOutgoingDependencyAdjacency({
      chunks: [chunk],
      crossProcessDependencyTable,
      processIdsByIndex: [chunk.processId!],
      sameProcessDependencyTableMap: {
        [chunk.processId!]: dependencyTable,
      },
    });

    expect(readDependencyRowCount).toHaveBeenCalledTimes(1);
    expect(bindDependencyColumn.mock.calls.map(([columnName]) => columnName)).toEqual([
      'startSpanRef',
      'endSpanRef',
      'keywordFlags',
    ]);
    expect(
      getTraceOutgoingDependencyRefsForSpan({
        adjacency,
        spanRef: encodeSpanRef(0, 0),
      }),
    ).toHaveLength(2);
    bindDependencyColumn.mockRestore();
    readDependencyRowCount.mockRestore();
  });

  it('keeps shared directional singletons isolated after fan-out and mixed parent collisions', () => {
    const chunk = createTraceChunk({
      chunkIndex: 0,
      processIndex: 0,
      sameProcessDependencyStartSpanRefs: [
        encodeSpanRef(0, 0),
        encodeSpanRef(0, 1),
        encodeSpanRef(0, 0),
      ],
      sameProcessDependencyEndSpanRefs: [
        encodeSpanRef(0, 1),
        encodeSpanRef(0, 1),
        encodeSpanRef(0, 0),
      ],
      sameProcessDependencyHasParentKeywords: [true, false, true],
    });
    const adjacency = buildTraceOutgoingDependencyAdjacency({
      chunks: [chunk],
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([]),
      processIdsByIndex: [chunk.processId!],
    });
    const firstRef = encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 0));
    const secondRef = encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 1));
    const thirdRef = encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 2));

    expect(adjacency[0]?.outgoingDependencyRefsBySpanRow[0]).toEqual([firstRef, thirdRef]);
    expect(adjacency[0]?.outgoingDependencyRefsBySpanRow[1]).toEqual([secondRef]);
    expect(adjacency[0]?.incomingDependencyRefsBySpanRow[1]).toEqual([firstRef, secondRef]);
    expect(adjacency[0]?.incomingParentDependencyRefsBySpanRow[1]).toEqual([firstRef]);
    expect(adjacency[0]?.incomingParentDependencyRefsBySpanRow[1]).not.toBe(
      adjacency[0]?.incomingDependencyRefsBySpanRow[1],
    );
    expect(adjacency[0]?.incomingDependencyRefsBySpanRow[0]).toBe(
      adjacency[0]?.incomingParentDependencyRefsBySpanRow[0],
    );
  });

  it('backfills only touched prior chunk rows when a cross-chunk edge resolves on append', () => {
    const sourceChunk = createTraceChunk({
      chunkIndex: 0,
      processIndex: 0,
    });
    const previousAdjacency = buildTraceOutgoingDependencyAdjacency({
      chunks: [sourceChunk],
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([]),
      processIdsByIndex: [sourceChunk.processId!],
    });
    const targetChunk = createTraceChunk({
      chunkIndex: 1,
      processIndex: 1,
    });
    const crossProcessDependencyTable = buildArrowTraceCrossProcessDependencyTable([
      createCrossProcessDependency({
        startSpanRef: encodeSpanRef(0, 0),
        endSpanRef: encodeSpanRef(1, 0),
      }),
    ]);

    const appendedAdjacency = appendTraceOutgoingDependencyAdjacency({
      previousAdjacency,
      addedChunks: [targetChunk],
      crossProcessDependencyTable,
      previousCrossProcessDependencyRowCount: 0,
      processIdsByIndex: [sourceChunk.processId!, targetChunk.processId!],
    });

    expect(appendedAdjacency[0]).not.toBe(previousAdjacency[0]);
    expect(previousAdjacency[0]?.outgoingDependencyRefsBySpanRow[0]).toBeUndefined();
    expect(
      getTraceOutgoingDependencyRefsForSpan({
        adjacency: appendedAdjacency,
        spanRef: encodeSpanRef(0, 0),
      }),
    ).toEqual([encodeCrossProcessDependencyRef(0)]);
    expect(
      getTraceIncomingParentDependencyRefsForSpan({
        adjacency: appendedAdjacency,
        spanRef: encodeSpanRef(1, 0),
      }),
    ).toEqual([encodeCrossProcessDependencyRef(0)]);
    expect(
      getTraceIncomingDependencyRefsForSpan({
        adjacency: appendedAdjacency,
        spanRef: encodeSpanRef(1, 0),
      }),
    ).toEqual([encodeCrossProcessDependencyRef(0)]);
    expect(appendedAdjacency[0]?.outgoingDependencyRefsBySpanRow[0]).toBe(
      appendedAdjacency[1]?.incomingDependencyRefsBySpanRow[0],
    );
    expect(appendedAdjacency[1]?.incomingDependencyRefsBySpanRow[0]).toBe(
      appendedAdjacency[1]?.incomingParentDependencyRefsBySpanRow[0],
    );
    expect(previousAdjacency[0]?.incomingParentDependencyRefsBySpanRow).toEqual([]);
    expect(appendedAdjacency[1]?.outgoingDependencyRefsBySpanRow[0]).toBeUndefined();
  });

  it('backfills incoming rows on previously loaded chunks without mutating prior snapshots', () => {
    const targetChunk = createTraceChunk({
      chunkIndex: 0,
      processIndex: 0,
    });
    const previousAdjacency = buildTraceOutgoingDependencyAdjacency({
      chunks: [targetChunk],
      crossProcessDependencyTable: buildArrowTraceCrossProcessDependencyTable([]),
      processIdsByIndex: [targetChunk.processId!],
    });
    const sourceChunk = createTraceChunk({
      chunkIndex: 1,
      processIndex: 1,
    });
    const crossProcessDependencyTable = buildArrowTraceCrossProcessDependencyTable([
      createCrossProcessDependency({
        startSpanRef: encodeSpanRef(1, 0),
        endSpanRef: encodeSpanRef(0, 0),
      }),
    ]);

    const appendedAdjacency = appendTraceOutgoingDependencyAdjacency({
      previousAdjacency,
      addedChunks: [sourceChunk],
      crossProcessDependencyTable,
      previousCrossProcessDependencyRowCount: 0,
      processIdsByIndex: [targetChunk.processId!, sourceChunk.processId!],
    });

    expect(appendedAdjacency[0]).not.toBe(previousAdjacency[0]);
    expect(previousAdjacency[0]?.incomingDependencyRefsBySpanRow[0]).toBeUndefined();
    expect(previousAdjacency[0]?.incomingParentDependencyRefsBySpanRow).toEqual([]);
    expect(
      getTraceIncomingDependencyRefsForSpan({
        adjacency: appendedAdjacency,
        spanRef: encodeSpanRef(0, 0),
      }),
    ).toEqual([encodeCrossProcessDependencyRef(0)]);
    expect(
      getTraceOutgoingDependencyRefsForSpan({
        adjacency: appendedAdjacency,
        spanRef: encodeSpanRef(1, 0),
      }),
    ).toEqual([encodeCrossProcessDependencyRef(0)]);
  });
});

/** Builds one store-finalized test chunk with optional direct same-process edges. */
function createTraceChunk(params: {
  /** Stable store chunk slot encoded into span refs. */
  readonly chunkIndex: number;
  /** Stable process index encoded into owner and dependency refs. */
  readonly processIndex: number;
  /** Optional source span refs for process-local dependency rows. */
  readonly sameProcessDependencyStartSpanRefs?: readonly SpanRef[];
  /** Optional destination span refs for process-local dependency rows. */
  readonly sameProcessDependencyEndSpanRefs?: readonly SpanRef[];
  /** Whether process-local dependency rows should also appear in parent adjacency. */
  readonly sameProcessDependencyHasParentKeyword?: boolean;
  /** Optional per-dependency parent membership used to verify mixed row buckets. */
  readonly sameProcessDependencyHasParentKeywords?: readonly boolean[];
}) {
  const processId = ('process-' + params.processIndex) as TraceProcessId;
  const threadId = ('thread-' + params.processIndex) as TraceThreadId;
  const processRef = encodeProcessRef(params.processIndex);
  const threadRef = encodeProcessThreadRef(params.processIndex, 0);
  const startSpanRefs = params.sameProcessDependencyStartSpanRefs ?? [];
  const endSpanRefs = params.sameProcessDependencyEndSpanRefs ?? [];
  const hasParentKeywords = startSpanRefs.map(
    (_, rowIndex) =>
      params.sameProcessDependencyHasParentKeywords?.[rowIndex] ??
      params.sameProcessDependencyHasParentKeyword !== false,
  );
  const data = {
    type: 'trace-chunk-data',
    chunkKey: 'chunk-' + params.chunkIndex,
    processes: [
      {
        type: 'trace-process',
        processId,
        name: processId,
        tags: [],
        rankNum: params.processIndex,
        processOrder: params.processIndex,
        stepNum: 0,
        threads: [
          {
            type: 'trace-thread',
            processId,
            threadId,
            name: threadId,
          },
        ],
        threadMap: {
          [threadId]: {
            type: 'trace-thread',
            processId,
            threadId,
            name: threadId,
          },
        },
        instants: [],
        instantMap: {},
        threadInstantMap: {},
        counters: [],
        counterMap: {},
        threadCounterMap: {},
        remoteDependencies: [],
      },
    ],
    processId,
    spanTable: buildArrowTraceSpanTableFromColumns({
      process_ref: [processRef, processRef],
      thread_ref: [threadRef, threadRef],
      span_id: ['root' as TraceSpanId, 'child' as TraceSpanId],
      thread_id: [threadId, threadId],
      name: ['root', 'child'],
      primary_timing_key: ['primary', 'primary'],
      status: ['finished', 'finished'],
      start_time_ms: [0, 1],
      end_time_ms: [1, 2],
      duration_ms: [1, 1],
    }),
    resolvedSameProcessDependencyTable: buildArrowTraceSameProcessDependencyTableFromColumns({
      startSpanRef: [...startSpanRefs],
      endSpanRef: [...endSpanRefs],
      waitMode: startSpanRefs.map(() => 'start-to-start'),
      bidirectional: startSpanRefs.map(() => false),
      waitTimeMs: startSpanRefs.map(() => 0),
      keywords: hasParentKeywords.map((hasParentKeyword) => (hasParentKeyword ? ['PARENT'] : [])),
      hasParentKeyword: hasParentKeywords,
    }),
    diagnostics: {
      rowCount: 2,
      notStartedSpanCount: 0,
      unfinishedSpanCount: 0,
      invalidRecordCount: 0,
      minTimeMs: 0,
      maxTimeMs: 2,
      warningCounters: {},
    },
    refState: 'parser-local',
  } satisfies TraceChunkData;
  return finalizeTraceChunkData({
    data,
    chunkIndex: params.chunkIndex,
    chunkRef: encodeChunkRef(params.chunkIndex),
    processRefs: [processRef],
  });
}

/** Builds one resolved cross-process dependency for append backfill coverage. */
function createCrossProcessDependency(params: {
  /** Loaded source span ref retained by an earlier chunk. */
  readonly startSpanRef?: SpanRef;
  /** Loaded destination span ref supplied by the appended chunk. */
  readonly endSpanRef?: SpanRef;
}): TraceCrossProcessDependency {
  return {
    type: 'trace-cross-process-dependency',
    dependencyRef: encodeCrossProcessDependencyRef(0),
    dependencyId: 'cross-parent' as TraceDependencyId,
    endpointId: 'cross-parent-endpoint' as TraceCrossProcessEndpointId,
    startRankNum: 0,
    endRankNum: 1,
    ...(params.startSpanRef == null ? {} : { startSpanRef: params.startSpanRef }),
    ...(params.endSpanRef == null ? {} : { endSpanRef: params.endSpanRef }),
    startSpanId: 'root' as TraceSpanId,
    endSpanId: 'root' as TraceSpanId,
    waitMode: 'start-to-start',
    bidirectional: false,
    topology: 'parent',
    waitTimeMs: 0,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set(['PARENT']),
  };
}

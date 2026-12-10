import { describe, expect, it } from 'vitest';

import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_HIDDEN_PARENT_NAME,
} from '../test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  encodeCrossProcessDependencyRef,
  encodeSpanRef,
  getProcessRefIndex,
} from '../trace-graph/trace-id-encoder';
import { buildTraceViewSnapshot } from '../trace-view-snapshot';
import { canUseTraceLayoutDensePrimaryParentHints } from './trace-geometry-layout-parent-hints';
import { INVALID_TRACE_LAYOUT_SPAN_LANE_INDEX } from './trace-layout';

import type { SyntheticArrowTraceFixtureOptions } from '../test-stubs/synthetic-arrow-trace';
import type { TraceLayoutSpanLaneColumn } from './trace-layout';

describe('canUseTraceLayoutDensePrimaryParentHints', () => {
  it('keeps cross-thread parent hints on the dense lane path, including legacy ordering', () => {
    const { traceGraph, laneColumnsByChunkIndex } = createDenseParentHintGraph({
      rowCount: 24,
      processCount: 1,
      threadsPerProcess: 2,
      parentDependencyEvery: 1,
    });

    expect(
      canUseTraceLayoutDensePrimaryParentHints({
        traceGraph,
        processId: traceGraph.processes[0]!.processId,
        processRef: traceGraph.getProcessRefs()[0]!,
        laneColumnsByChunkIndex,
        laneOrderingPolicy: 'legacy',
        parentDirection: 'non-upward',
      }),
    ).toBe(true);
  });

  it('keeps non-overlapping same-thread parents in lane zero without changing parent depth', () => {
    const { traceGraph, laneColumnsByChunkIndex } = createDenseParentHintGraph({
      rowCount: 24,
      processCount: 1,
      threadsPerProcess: 1,
      parentDependencyEvery: 2,
    });

    expect(
      canUseTraceLayoutDensePrimaryParentHints({
        traceGraph,
        processId: traceGraph.processes[0]!.processId,
        processRef: traceGraph.getProcessRefs()[0]!,
        laneColumnsByChunkIndex,
        laneOrderingPolicy: undefined,
        parentDirection: undefined,
      }),
    ).toBe(true);
  });

  it('falls back when a visible same-thread parent touches a deeper overlap lane', () => {
    const { traceGraph, laneColumnsByChunkIndex } = createDenseParentHintGraph({
      rowCount: 24,
      processCount: 1,
      threadsPerProcess: 1,
      parentDependencyEvery: 1,
    });
    const processColumn = laneColumnsByChunkIndex.get(traceGraph.chunks[0]!.chunkIndex);
    processColumn!.values[1] = 1;

    expect(
      canUseTraceLayoutDensePrimaryParentHints({
        traceGraph,
        processId: traceGraph.processes[0]!.processId,
        processRef: traceGraph.getProcessRefs()[0]!,
        laneColumnsByChunkIndex,
        laneOrderingPolicy: undefined,
        parentDirection: 'non-upward',
      }),
    ).toBe(false);
  });

  it('retains strict legacy semantics for same-thread parents even in lane zero', () => {
    const { traceGraph, laneColumnsByChunkIndex } = createDenseParentHintGraph({
      rowCount: 24,
      processCount: 1,
      threadsPerProcess: 1,
      parentDependencyEvery: 2,
    });

    expect(
      canUseTraceLayoutDensePrimaryParentHints({
        traceGraph,
        processId: traceGraph.processes[0]!.processId,
        processRef: traceGraph.getProcessRefs()[0]!,
        laneColumnsByChunkIndex,
        laneOrderingPolicy: 'legacy',
        parentDirection: 'allow-upward',
      }),
    ).toBe(false);
  });

  it('allows upward parent policies to retain dense lanes without inspecting parent rows', () => {
    const { traceGraph, laneColumnsByChunkIndex } = createDenseParentHintGraph({
      rowCount: 24,
      processCount: 1,
      threadsPerProcess: 1,
      parentDependencyEvery: 1,
    });
    const processColumn = laneColumnsByChunkIndex.get(traceGraph.chunks[0]!.chunkIndex);
    processColumn!.values[1] = 1;

    expect(
      canUseTraceLayoutDensePrimaryParentHints({
        traceGraph,
        processId: traceGraph.processes[0]!.processId,
        processRef: traceGraph.getProcessRefs()[0]!,
        laneColumnsByChunkIndex,
        laneOrderingPolicy: 'compact',
        parentDirection: 'allow-upward',
      }),
    ).toBe(true);
  });

  it('resolves projected parent owners from sparse canonical process refs', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      rowCount: 96,
      processCount: 8,
      threadsPerProcess: 1,
      parentDependencyEvery: 1,
      hiddenParentBridgeEvery: 4,
    });
    const lastReadyChunk = fixture.materializationInputs.readyChunks.at(-1);
    if (!lastReadyChunk) {
      throw new Error('Expected a sparse final process chunk in the synthetic fixture.');
    }
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'sparse-owner-parent-hint-test',
      ownerRefRegistry: fixture.materializationInputs.ownerRefRegistry,
      readyChunks: [lastReadyChunk],
    });
    const snapshot = buildTraceViewSnapshot(traceDataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_HIDDEN_PARENT_NAME],
    });
    const traceGraph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore }, snapshot);
    const processRef = traceGraph
      .getVisibleProcessRefs()
      .find((candidateProcessRef) => getProcessRefIndex(candidateProcessRef) === 7);
    if (processRef == null) {
      throw new Error('Expected one sparse canonical process ref.');
    }

    expect(getProcessRefIndex(processRef)).toBe(7);
    expect(
      snapshot.parentDependencyProjection?.sameProcessDependencyOrdinals.length,
    ).toBeGreaterThan(0);
    expect(
      canUseTraceLayoutDensePrimaryParentHints({
        traceGraph,
        processId: traceGraph.processIdsByIndex[getProcessRefIndex(processRef)]!,
        processRef,
        laneColumnsByChunkIndex: buildDenseParentHintLaneColumns(traceGraph),
        laneOrderingPolicy: undefined,
        parentDirection: undefined,
      }),
    ).toBe(true);
  });

  it('validates projected same-process parents when canonical local rows have no parent hints', () => {
    const { traceGraph, laneColumnsByChunkIndex } = createDenseParentHintGraph({
      rowCount: 24,
      processCount: 1,
      threadsPerProcess: 1,
    });
    const processRef = traceGraph.getProcessRefs()[0]!;
    const projectionGraph = new TraceGraph(
      { traceDataset: traceGraph.traceDataset },
      {
        ...traceGraph.traceViewSnapshot,
        parentDependencyProjection: {
          dependencyData: new Float64Array([
            encodeCrossProcessDependencyRef(0),
            encodeSpanRef(0, 0),
            encodeSpanRef(0, 1),
            Number.NaN,
          ]),
          incomingDependencyOrdinals: new Uint32Array([0]),
          outgoingDependencyOrdinals: new Uint32Array([0]),
          crossProcessDependencyOrdinals: new Uint32Array(),
          sameProcessDependencyOrdinals: new Uint32Array([0]),
          sameProcessDependencyProcessIndexes: new Uint32Array([getProcessRefIndex(processRef)]),
        },
      },
    );
    const params = {
      traceGraph: projectionGraph,
      processId: traceGraph.processes[0]!.processId,
      processRef,
      laneColumnsByChunkIndex,
      laneOrderingPolicy: undefined,
      parentDirection: undefined,
    } as const;

    expect(projectionGraph.hasProjectedSameProcessDependencies(processRef)).toBe(true);
    expect(canUseTraceLayoutDensePrimaryParentHints(params)).toBe(true);

    laneColumnsByChunkIndex.get(0)!.values[1] = 1;
    expect(canUseTraceLayoutDensePrimaryParentHints(params)).toBe(false);
  });
});

/** Build a deterministic Arrow graph and canonical lane-zero columns for sparse-parent checks. */
function createDenseParentHintGraph(options: SyntheticArrowTraceFixtureOptions): {
  /** Runtime graph owning canonical same-process Arrow dependency rows. */
  readonly traceGraph: TraceGraph;
  /** Build-local typed lane values aligned with every graph-owned process chunk. */
  readonly laneColumnsByChunkIndex: ReadonlyMap<number, TraceLayoutSpanLaneColumn>;
} {
  const fixture = buildSyntheticArrowTraceFixture(options);
  const traceDataset = buildTraceDatasetFromReadyTraceChunks({
    name: 'dense-parent-hint-test',
    ...fixture.materializationInputs,
  });
  const traceGraph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
  return {
    traceGraph,
    laneColumnsByChunkIndex: buildDenseParentHintLaneColumns(traceGraph),
  };
}

/** Build canonical lane-zero buffers while marking filtered span rows as absent from layout. */
function buildDenseParentHintLaneColumns(
  traceGraph: Readonly<TraceGraph>,
): ReadonlyMap<number, TraceLayoutSpanLaneColumn> {
  const laneColumnsByChunkIndex = new Map<number, TraceLayoutSpanLaneColumn>();
  for (const chunk of traceGraph.chunks) {
    const values = new Int32Array(chunk.spanTable.numRows);
    const filterMask = traceGraph.traceViewSnapshot.chunks.find(
      (viewChunk) => viewChunk.chunkIndex === chunk.chunkIndex,
    )?.filterMaskByRow;
    if (filterMask) {
      for (let rowIndex = 0; rowIndex < filterMask.length; rowIndex += 1) {
        if (filterMask[rowIndex] !== 0) {
          values[rowIndex] = INVALID_TRACE_LAYOUT_SPAN_LANE_INDEX;
        }
      }
    }
    laneColumnsByChunkIndex.set(chunk.chunkIndex, { values });
  }
  return laneColumnsByChunkIndex;
}

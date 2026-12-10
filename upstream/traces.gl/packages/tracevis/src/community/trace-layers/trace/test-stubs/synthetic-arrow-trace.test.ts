import { describe, expect, it, vi } from 'vitest';

import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { iterateTraceGraphSpanRefs } from '../trace-graph-accessors';
import { TraceGraph } from '../trace-graph/trace-graph';
import { estimateTraceGraphSize } from '../trace-graph/trace-graph-size';
import {
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSpanRef,
} from '../trace-graph/trace-id-encoder';
import { createTraceSpanOmniBoxSearchPredicate } from '../trace-graph/trace-span-name-search';
import { buildTraceViewSnapshot } from '../trace-view-snapshot';
import {
  estimatePreparedLayoutInputsSize,
  estimateTraceParentDependencyProjectionSize,
} from '../trace-view-state/trace-prepared-scene-size';
import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_HIDDEN_PARENT_NAME,
  SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
} from './synthetic-arrow-trace';

import type { SpanRef } from '../trace-graph/trace-types';
import type { TraceParentDependencyProjectionSizeSource } from '../trace-view-state/trace-prepared-scene-size';

describe('buildSyntheticArrowTraceFixture', () => {
  it('collects 100k matching span refs while materializing only 100 ranked records', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'synthetic-arrow-trace-bounded-omnibox-search',
      processCount: 4,
      rowCount: 100_000,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'synthetic-arrow-trace-bounded-omnibox-search',
      ...fixture.materializationInputs,
    });
    const traceGraph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const matchesSearchText = createTraceSpanOmniBoxSearchPredicate('synthetic-work');
    if (!matchesSearchText) {
      throw new Error('Expected a synthetic trace search predicate.');
    }
    const spanFilterReason = vi.spyOn(traceGraph, 'spanFilterReason');
    const matchingSpanRefs = new Set<SpanRef>();
    const visitedSpanRefs: SpanRef[] = [];

    const visitedCount = traceGraph.searchSpans(
      matchesSearchText,
      (record) => {
        visitedSpanRefs.push(record.spanRef);
      },
      100,
      matchingSpanRefs,
    );

    expect(visitedCount).toBe(100);
    expect(visitedSpanRefs).toHaveLength(100);
    expect(matchingSpanRefs.size).toBe(100_000);
    expect(matchingSpanRefs.has(encodeSpanRef(0, 0))).toBe(true);
    expect(matchingSpanRefs.has(encodeSpanRef(3, 24_999))).toBe(true);
    expect(spanFilterReason).toHaveBeenCalledTimes(100);
    spanFilterReason.mockRestore();
  });

  it('builds deterministic 10k-row Arrow smoke data without checked-in trace assets', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'synthetic-arrow-trace-smoke',
      processCount: 4,
      rowCount: 10_000,
      textFilterMatchEvery: 1_000,
      threadsPerProcess: 4,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'synthetic-arrow-trace-smoke',
      ...fixture.materializationInputs,
    });
    const traceGraph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const traceViewSnapshot = buildTraceViewSnapshot(traceDataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });

    expect(traceDataset.revision).toBe(0);
    expect(traceDataset.stats.spanCount).toBe(fixture.summary.spanCount);
    expect(traceDataset.stats.processCount).toBe(fixture.summary.processCount);
    expect(traceDataset.stats.threadCount).toBe(fixture.summary.threadCount);
    expect(traceDataset.stats.sameProcessDependencyCount).toBe(
      fixture.summary.sameProcessDependencyCount,
    );
    expect(traceDataset.timeExtents.minTimeMs).toBe(fixture.summary.minTimeMs);
    expect(traceDataset.timeExtents.maxTimeMs).toBe(fixture.summary.maxTimeMs);
    expect(traceViewSnapshot.filteredSpanCount).toBe(fixture.summary.textFilterMatchCount);
    expect(traceDataset.spanRefs).toBeUndefined();
    const spanRefs = Array.from(iterateTraceGraphSpanRefs(traceGraph));
    expect(spanRefs).toHaveLength(fixture.summary.spanCount);
    expect(spanRefs[0]).toBe(encodeSpanRef(0, 0));
    expect(spanRefs.at(-1)).toBe(encodeSpanRef(3, 2_499));
    expect(Number(traceDataset.chunks[3]?.spanTable.getChild('process_ref')?.get(0))).toBe(
      encodeProcessRef(3),
    );
    expect(Number(traceDataset.chunks[3]?.spanTable.getChild('thread_ref')?.get(0))).toBe(
      encodeProcessThreadRef(3, 0),
    );
    expect(
      Number(
        traceDataset.chunks[3]?.resolvedSameProcessDependencyTable.getChild('startSpanRef')?.get(0),
      ),
    ).toBe(encodeSpanRef(3, 0));
    expect(traceDataset.chunks.map((chunk) => chunk.spanTable.numRows)).toEqual([
      2_500, 2_500, 2_500, 2_500,
    ]);
    fixture.chunks.forEach((chunk, index) => {
      expect(traceDataset.chunks[index]?.spanTable).toBe(chunk.spanTable);
    });
  });

  it('keeps the original dense fixture free of parent and cross-process dependencies', () => {
    const fixture = buildSyntheticArrowTraceFixture({ rowCount: 24, processCount: 3 });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'synthetic-dense-baseline',
      ...fixture.materializationInputs,
    });

    expect(fixture.summary.parentSameProcessDependencyCount).toBe(0);
    expect(fixture.summary.crossProcessDependencyCount).toBe(0);
    expect(fixture.summary.parentCrossProcessDependencyCount).toBe(0);
    expect(fixture.summary.hiddenParentBridgeCount).toBe(0);
    expect(fixture.materializationInputs.crossProcessDependencies).toBeUndefined();
    expect(buildTraceViewSnapshot(traceDataset).parentDependencyProjection).toBeNull();
  });

  it('builds deterministic local parents, cross parents, DATA edges, and hidden fanout', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      rowCount: 48,
      processCount: 4,
      parentDependencyEvery: 3,
      crossProcessParentEvery: 7,
      crossProcessDataEvery: 5,
      hiddenParentBridgeEvery: 4,
      hiddenParentFanout: 3,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'synthetic-parent-and-cross-workload',
      ...fixture.materializationInputs,
    });
    const snapshot = buildTraceViewSnapshot(traceDataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_HIDDEN_PARENT_NAME],
    });

    expect(fixture.summary.parentSameProcessDependencyCount).toBeGreaterThan(0);
    expect(fixture.summary.sameProcessDependencyCount).toBeGreaterThan(48 - 4);
    expect(fixture.summary.parentCrossProcessDependencyCount).toBeGreaterThan(0);
    expect(fixture.summary.crossProcessDependencyCount).toBeGreaterThan(
      fixture.summary.parentCrossProcessDependencyCount,
    );
    expect(traceDataset.stats.crossProcessDependencyCount).toBe(
      fixture.summary.crossProcessDependencyCount,
    );
    expect(snapshot.filteredSpanCount).toBe(fixture.summary.hiddenParentBridgeCount);
    expect(snapshot.parentDependencyProjection).not.toBeNull();
    expect(
      snapshot.parentDependencyProjection?.crossProcessDependencyOrdinals.length,
    ).toBeGreaterThan(0);
    expect(snapshot.parentDependencyProjection?.incomingDependencyOrdinals.length).toBe(
      (snapshot.parentDependencyProjection?.dependencyData.length ?? 0) / 4,
    );
    expect(
      fixture.materializationInputs.crossProcessDependencies?.some((dependency) =>
        dependency.keywords.has('DATA'),
      ),
    ).toBe(true);
    expect(
      fixture.materializationInputs.crossProcessDependencies?.some((dependency) =>
        dependency.keywords.has('PARENT'),
      ),
    ).toBe(true);
  });

  it('counts shared parent-projection buffers once across graph and prepared-scene owners', () => {
    const sharedBuffer = new ArrayBuffer(64);
    const projection: TraceParentDependencyProjectionSizeSource = {
      dependencyData: new Float64Array(sharedBuffer, 0, 4),
      incomingDependencyOrdinals: new Uint32Array(sharedBuffer, 32, 1),
      outgoingDependencyOrdinals: new Uint32Array(sharedBuffer, 36, 1),
      crossProcessDependencyOrdinals: new Uint32Array(sharedBuffer, 40, 1),
      sameProcessDependencyOrdinals: new Uint32Array(sharedBuffer, 44, 1),
      sameProcessDependencyProcessIndexes: new Uint32Array(sharedBuffer, 48, 1),
    };
    const sizeContext = {
      seenBuffers: new WeakSet<ArrayBufferLike>(),
      seenObjects: new WeakSet<object>(),
    };

    expect(estimateTraceParentDependencyProjectionSize(projection, sizeContext)).toBe(64);
    expect(estimateTraceParentDependencyProjectionSize(projection, sizeContext)).toBe(0);

    const graphReport = estimateTraceGraphSize({
      traceViewSnapshot: { parentDependencyProjection: projection },
    });
    const projectionEntries = graphReport.entries.filter((entry) =>
      entry.path.startsWith('traceViewSnapshot.parentDependencyProjection.'),
    );
    expect(projectionEntries.filter((entry) => entry.kind === 'typed-array')).toHaveLength(1);
    expect(projectionEntries.find((entry) => entry.kind === 'typed-array')?.bytes).toBe(64);

    const createScene = (parentDependencyProjection: typeof projection | null) =>
      ({
        layout: {
          traceGraph: { traceViewSnapshot: { parentDependencyProjection } },
        },
        rows: [],
        crossProcessDependencyRefs: [],
        laneFoldToolbarRows: [],
        processRowActions: [],
        minimapSpanIndicators: [],
      }) as unknown as Parameters<typeof estimatePreparedLayoutInputsSize>[0][number];
    const createContext = () => ({
      seenBuffers: new WeakSet<ArrayBufferLike>(),
      seenObjects: new WeakSet<object>(),
    });
    const baselineBytes = estimatePreparedLayoutInputsSize(
      [createScene(null), createScene(null)],
      createContext(),
    );
    const projectedBytes = estimatePreparedLayoutInputsSize(
      [createScene(projection), createScene(projection)],
      createContext(),
    );

    expect(projectedBytes - baselineBytes).toBe(64);
  });
});

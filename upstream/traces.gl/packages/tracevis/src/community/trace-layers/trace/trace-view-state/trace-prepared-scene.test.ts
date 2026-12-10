import { Matrix4 } from '@math.gl/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getTraceLayoutSelectedCrossProcessDependencyGeometry } from '../../layers/layers/trace-layout-geometry';
import {
  buildArrowTraceSameProcessDependencyTableFromColumns,
  buildArrowTraceSpanSidecarTableFromColumns,
  buildArrowTraceSpanTableFromColumns,
  buildTraceProcessSpanRefTables,
  replaceArrowTraceSpanRefColumns,
} from '../ingestion/arrow-trace';
import { buildJSONTrace } from '../ingestion/json-trace';
import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME,
} from '../test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { buildTraceDatasetRefSources } from '../trace-dataset-ref-sources';
import { getTraceSpanCardModel } from '../trace-graph/build-trace-span-card-data';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  createBlock,
  createBlockForProcess,
  createCrossProcessDependency,
  createGraphWithBlocks,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from '../trace-graph/trace-graph-test-fixtures';
import {
  encodeChunkRef,
  encodeCrossProcessDependencyRef,
  encodeLocalSpanRef,
  encodeProcessRef,
  encodeProcessThreadRef,
  encodeSameProcessDependencyRef,
  encodeSpanRef,
  getCrossProcessDependencyRefIndex,
} from '../trace-graph/trace-id-encoder';
import {
  buildTraceLayoutGeometryDerivationContext,
  fillTraceLayoutCrossProcessDependencyGeometry,
} from '../trace-layout/trace-derived-geometry';
import { buildTraceLayout, buildTraceLayouts } from '../trace-layout/trace-geometry-layout';
import { PROCESS_TRACE_COLOR_SCHEME } from '../trace-style/trace-color-scheme';
import { buildTraceViewSnapshot } from '../trace-view-snapshot';
import * as traceArrowEndpointPages from './trace-arrow-endpoint-pages';
import { buildTraceArrowPrimaryEndpointPages } from './trace-arrow-endpoint-pages';
import type { TraceDeckBinaryCollapsedActivityData } from './trace-collapsed-activity-data';
import {
  buildTraceDeckBinaryBlockData,
  buildTraceDeckBinaryDependencyLineData,
} from './trace-deck-binary-data';
import {
  buildTracePreparedGraphScenes,
  buildTracePreparedMinimapSpanIndicators,
  buildTracePreparedOverviewGraphScenes,
  buildTracePreparedProcessRows,
} from './trace-prepared-scene';
import { estimatePreparedLayoutInputsSize } from './trace-prepared-scene-size';
import {
  buildTraceDenseSameProcessDependencyRefSource,
  buildTraceDenseSpanRefSource,
} from './trace-ref-source';

import type { TraceDataset } from '../trace-dataset';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type {
  SpanRef,
  TraceProcessId,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../trace-graph/trace-types';
import type { TraceColorScheme, TraceDeckColor } from '../trace-style/trace-color-scheme';
import type { TracePreparedGraphScene } from './trace-prepared-scene';
import type {
  TraceCrossProcessDependencyRefSource,
  TraceSameProcessDependencyRefSource,
} from './trace-ref-source';

const TRACE_PREPARED_SCENE_TEST_SETTINGS: TraceVisSettings = {
  showDependencies: true,
  sameProcessDependencyMode: 'all',
  showCrossProcessDependencies: true,
  showInstants: false,
  showCounters: false,
  showGlobalEvents: false,
  transitions: false,
  showPathsOnly: false,
  showOverview: true,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  dependencyOpacity: 0.1,
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
  selectedThreadNames: [],
  sortThreads: false,
  lineRoutingMode: 'straight',
  layoutDensity: 'comfortable',
  processLayoutMode: 'interleaved',
  trackAggregationMode: 'separate-threads',
  traceOffsetMs: 0,
  traceScale: 1,
  traceColorSchemeId: 'processes',
  traceRunSummaryAggregationKey: 'latest',
  showEmptyProcesses: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

/** Wraps deliberately mutated datasets with explicit refs to avoid trusted dense shortcuts. */
function createRawTestTraceGraph(traceDataset: TraceDataset): TraceGraph {
  const refSources = buildTraceDatasetRefSources({
    processIdsByIndex: traceDataset.ownerRefSnapshot.processIdsByIndex,
    processSpanTableMap: traceDataset.processSpanTableMap,
    sameProcessDependencyTableMap: traceDataset.sameProcessDependencyTableMap,
  });
  return new TraceGraph({
    traceDataset: {
      ...traceDataset,
      ...refSources,
      spanRefs:
        traceDataset.spanRefs ??
        traceDataset.chunks.flatMap((chunk) =>
          Array.from({ length: chunk.spanTable.numRows }, (_, rowIndex) =>
            encodeSpanRef(chunk.chunkIndex, rowIndex),
          ),
        ),
    },
  });
}

/** Builds a cross-rank parent chain whose intermediate parent can optionally be filtered. */
function createCrossProcessParentProjectionTraceGraph(
  filterIntermediateParent: boolean,
): TraceGraph {
  const visibleRoot = createBlockForProcess({
    spanId: 'visible-root',
    processId: 'rank-root',
    threadId: 'root-thread',
  });
  const hiddenParent = createBlockForProcess({
    spanId: 'hidden-parent',
    processId: 'rank-child',
    threadId: 'child-thread',
  });
  const visibleChild = createBlockForProcess({
    spanId: 'visible-child',
    processId: 'rank-child',
    threadId: 'child-thread',
  });
  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-root',
          rankNum: 0,
          threadId: 'root-thread',
          spans: [visibleRoot],
        }),
        createProcess({
          processId: 'rank-child',
          rankNum: 1,
          threadId: 'child-thread',
          spans: [hiddenParent, visibleChild],
          sameProcessDependencies: [
            createSameProcessDependency('hidden-child', hiddenParent.spanId, visibleChild.spanId, [
              'PARENT',
            ]),
          ],
        }),
      ],
      [
        createCrossProcessDependency(
          'root-hidden',
          'root-hidden-endpoint',
          visibleRoot.spanId,
          hiddenParent.spanId,
          0,
          1,
          'parent',
          ['PARENT'],
        ),
      ],
      { name: 'prepared-scene-stitched-cross-parent' },
    ),
    filterIntermediateParent ? { spanFilters: ['hidden-parent'] } : undefined,
  );
}

describe('buildTraceDeckBinaryDependencyLineData', () => {
  it('uses projected visible endpoints for stitched process-local parent lines', () => {
    const visibleRoot = createBlock('visible-root');
    const hiddenParent = createBlock('hidden-parent');
    const visibleChild = createBlock('visible-child');
    const graph = createRuntimeTraceGraph(
      createGraphWithBlocks(
        [visibleRoot, hiddenParent, visibleChild],
        [
          createSameProcessDependency('root-hidden', visibleRoot.spanId, hiddenParent.spanId, [
            'PARENT',
          ]),
          createSameProcessDependency('hidden-child', hiddenParent.spanId, visibleChild.spanId, [
            'PARENT',
          ]),
        ],
      ),
      { spanFilters: ['hidden-parent'] },
    );
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processRef = graph.getProcessRefs()[0]!;
    const visibleDependencyRefsSpy = vi.spyOn(
      graph,
      'iterateVisibleSameProcessDependencyRefsByProcess',
    );

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeSpans: false,
      includeOverflowLabels: false,
    });
    const dependencyLineData = rows[0]?.binaryDependencyLineData;
    const dependencyRefs = Array.from(dependencyLineData?.dependencies ?? []);

    expect(graph.hasProjectedSameProcessDependencies(processRef)).toBe(true);
    expect(visibleDependencyRefsSpy).toHaveBeenCalledWith(processRef);
    expect(dependencyLineData?.dependencies.denseProcessIndex).toBeUndefined();
    expect(dependencyRefs).toHaveLength(1);
    expect(graph.getDependencyStartSpan(dependencyRefs[0]!)).toBe(
      graph.getSpanRefById(visibleRoot.spanId),
    );
    expect(graph.getDependencyEndSpan(dependencyRefs[0]!)).toBe(
      graph.getSpanRefById(visibleChild.spanId),
    );
    expect(graph.getDependencySource(dependencyRefs[0]!)).toEqual(
      expect.objectContaining({
        startSpanRef: graph.getSpanRefById(visibleRoot.spanId),
        startSpanId: visibleRoot.spanId,
        endSpanRef: graph.getSpanRefById(visibleChild.spanId),
        endSpanId: visibleChild.spanId,
      }),
    );
    const visibleChildSpanRef = graph.getSpanRefById(visibleChild.spanId)!;
    const visibleChildCard = getTraceSpanCardModel(graph, visibleChildSpanRef);
    expect(visibleChildCard?.visibleIncomingDependencyEntries).toEqual([
      expect.objectContaining({
        visibleDependencyRef: dependencyRefs[0],
        startSpanRef: graph.getSpanRefById(visibleRoot.spanId),
        endSpanRef: visibleChildSpanRef,
      }),
    ]);
    expect(visibleChildCard?.fullIncomingDependencyEntries).toEqual([
      expect.objectContaining({
        startSpanRef: graph.getSpanRefById(hiddenParent.spanId),
        endSpanRef: visibleChildSpanRef,
      }),
    ]);
    expect(dependencyLineData?.data.length).toBe(1);
    expect(getBinaryAttributeValues(dependencyLineData!, 'getSourcePosition')).toHaveLength(3);
    expect(getBinaryAttributeValues(dependencyLineData!, 'getTargetPosition')).toHaveLength(3);
  });

  it('prepares stitched cross-process parent lines without addressing virtual Arrow rows', () => {
    const graph = createCrossProcessParentProjectionTraceGraph(true);
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];
    const dependencyRefs = Array.from(scene?.crossProcessDependencyRefs ?? []);

    expect(dependencyRefs).toHaveLength(1);
    expect(getCrossProcessDependencyRefIndex(dependencyRefs[0]!)).toBeGreaterThanOrEqual(
      graph.crossProcessDependencyTable.numRows,
    );
    expect(graph.getDependencyStartSpan(dependencyRefs[0]!)).toBe(
      graph.getSpanRefById('visible-root' as TraceSpanId),
    );
    expect(graph.getDependencyEndSpan(dependencyRefs[0]!)).toBe(
      graph.getSpanRefById('visible-child' as TraceSpanId),
    );
    expect(scene?.binaryCrossProcessDependencyLineData?.data.length).toBe(1);
    expect(scene?.binaryCrossProcessDependencyLineData?.dependencies.at(0)).toBe(dependencyRefs[0]);
    expect(scene?.laneFoldToolbarRows).toEqual(
      expect.arrayContaining(
        graph
          .getProcessRefs()
          .map((processRef) => expect.objectContaining({ graphIndex: 0, processRef })),
      ),
    );
  });

  it.each(
    [
      { collapsedProcessIndex: 0, filterIntermediateParent: false, lineRoutingMode: 'straight' },
      { collapsedProcessIndex: 1, filterIntermediateParent: false, lineRoutingMode: 'straight' },
      { collapsedProcessIndex: 0, filterIntermediateParent: true, lineRoutingMode: 'straight' },
      { collapsedProcessIndex: 1, filterIntermediateParent: true, lineRoutingMode: 'straight' },
      { collapsedProcessIndex: 0, filterIntermediateParent: false, lineRoutingMode: 'curve' },
      { collapsedProcessIndex: 1, filterIntermediateParent: false, lineRoutingMode: 'curve' },
      { collapsedProcessIndex: 0, filterIntermediateParent: true, lineRoutingMode: 'curve' },
      { collapsedProcessIndex: 1, filterIntermediateParent: true, lineRoutingMode: 'curve' },
    ].flatMap((testCase) =>
      (['separate-threads', 'combine-threads'] as const).map((trackAggregationMode) => ({
        ...testCase,
        trackAggregationMode,
      })),
    ),
  )(
    'renders canonical and stitched arrows into and out of collapsed ranks: %o',
    ({
      collapsedProcessIndex,
      filterIntermediateParent,
      lineRoutingMode,
      trackAggregationMode,
    }) => {
      const graph = createCrossProcessParentProjectionTraceGraph(filterIntermediateParent);
      const collapsedProcessRef = graph.getProcessRefs()[collapsedProcessIndex]!;
      const settings = {
        ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
        lineRoutingMode: lineRoutingMode === 'curve' ? 'curve' : 'straight',
        trackAggregationMode,
      } satisfies TraceVisSettings;
      const layout = buildTraceLayout({
        traceGraph: graph,
        settings,
        collapseState: {
          graphs: [
            {
              collapsedProcessRefs: new Set([collapsedProcessRef]),
              collapsedThreadRefs: new Set(),
              expandedThreadRefs: new Set(),
            },
          ],
        },
      });

      const scene = buildTracePreparedGraphScenes({
        sourceTraceGraphs: [graph],
        traceLayouts: [layout],
        settings,
        colorScheme: PROCESS_TRACE_COLOR_SCHEME,
        showCollapsedActivitySummary: false,
        getTraceModelMatrixForGraph: () => undefined,
      })[0];
      const dependencyRef = Array.from(scene?.crossProcessDependencyRefs ?? [])[0];
      const lineData = scene?.binaryCrossProcessDependencyLineData;

      expect(dependencyRef).toBeDefined();
      const dependencyGeometry = { x1: 0, y1: 0, x2: 0, y2: 0 };
      expect(
        fillTraceLayoutCrossProcessDependencyGeometry({
          traceLayout: layout,
          dependencyRef: dependencyRef!,
          target: dependencyGeometry,
        }),
      ).toBe(true);
      const expectedPath = Array.from(
        new Float32Array([
          dependencyGeometry.x1,
          dependencyGeometry.y1,
          dependencyGeometry.x2,
          dependencyGeometry.y2,
        ]),
      );
      expect(expectedPath.every(Number.isFinite)).toBe(true);
      expect(dependencyGeometry.y1).not.toBe(dependencyGeometry.y2);
      expect(
        Array.from(
          getTraceLayoutSelectedCrossProcessDependencyGeometry({
            traceLayout: layout,
            dependencyRef: dependencyRef!,
          }) ?? [],
        ),
      ).toEqual(expectedPath);

      if (lineRoutingMode === 'straight') {
        expect(lineData?.data.length).toBe(1);
        expect(lineData?.dependencies.at(0)).toBe(dependencyRef);
        const sourcePosition = Array.from(lineData!.data.attributes.getSourcePosition.value);
        const targetPosition = Array.from(lineData!.data.attributes.getTargetPosition.value);
        expect(sourcePosition).toHaveLength(3);
        expect(targetPosition).toHaveLength(3);
        expect([
          sourcePosition[0],
          sourcePosition[1],
          targetPosition[0],
          targetPosition[1],
        ]).toEqual(expectedPath);
      } else {
        expect(lineData).toBeUndefined();
      }
    },
  );

  it('keeps visible canonical refs on the Arrow-native dependency path', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-dependency-parity',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-dependency-parity',
      ...fixture.materializationInputs,
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const sourceDependencyRefs = graph.getSameProcessDependencyRefs(processRef);
    const visibleDependencyRefs = Array.from(
      graph.iterateVisibleSameProcessDependencyRefsByProcess(processRef),
    );
    const waitModeSpy = vi.spyOn(graph, 'getDependencyWaitMode');
    const geometryContext = buildTraceLayoutGeometryDerivationContext(layout);
    const threadLayoutGetSpy = vi.spyOn(geometryContext.layoutLookup.threadLayoutsByRef, 'get');
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    if (!endpointPages) {
      throw new Error('Expected generated-primary endpoint pages.');
    }
    const dependencyTable = graph.sameProcessDependencyTableMap[graph.processIdsByIndex[0]!];
    const endpointPage = endpointPages.pagesByChunkIndex.get(0);
    const startSpanRefColumn = dependencyTable?.getChild('startSpanRef');
    const endSpanRefColumn = dependencyTable?.getChild('endSpanRef');
    const waitModeCodeColumn = dependencyTable?.getChild('waitModeCode');
    const waitTimeMsColumn = dependencyTable?.getChild('waitTimeMs');
    const keywordFlagsColumn = dependencyTable?.getChild('keywordFlags');
    if (
      !endpointPage ||
      !startSpanRefColumn ||
      !endSpanRefColumn ||
      !waitModeCodeColumn ||
      !waitTimeMsColumn ||
      !keywordFlagsColumn
    ) {
      throw new Error('Expected trusted dependency and endpoint columns.');
    }
    const startSpanRefGetSpy = vi.spyOn(startSpanRefColumn, 'get');
    const endSpanRefGetSpy = vi.spyOn(endSpanRefColumn, 'get');
    const waitModeCodeGetSpy = vi.spyOn(waitModeCodeColumn, 'get');
    const waitTimeMsGetSpy = vi.spyOn(waitTimeMsColumn, 'get');
    const keywordFlagsGetSpy = vi.spyOn(keywordFlagsColumn, 'get');
    const processRefGetSpy = vi.spyOn(endpointPage.processRefColumn, 'get');
    const threadRefGetSpy = vi.spyOn(endpointPage.threadRefColumn, 'get');
    const statusCodeGetSpy = vi.spyOn(endpointPage.statusCodeColumn, 'get');
    const startTimeMsGetSpy = vi.spyOn(endpointPage.startTimeMsColumn, 'get');
    const endTimeMsGetSpy = vi.spyOn(endpointPage.endTimeMsColumn, 'get');
    const trustedEndpointBindSpy = vi.spyOn(
      traceArrowEndpointPages,
      'bindTraceArrowTrustedPrimaryEndpointCursorRow',
    );

    const denseDependencyRefs = buildTraceDenseSameProcessDependencyRefSource(
      0,
      sourceDependencyRefs.length,
    );
    const denseAtSpy = vi.fn(denseDependencyRefs.at.bind(denseDependencyRefs));
    const denseArrowData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: { ...denseDependencyRefs, at: denseAtSpy },
      traceLayout: layout,
      geometryContext,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(Array.from(denseDependencyRefs)).toEqual(sourceDependencyRefs);
    expect(denseAtSpy).not.toHaveBeenCalled();
    expect(startSpanRefGetSpy).not.toHaveBeenCalled();
    expect(endSpanRefGetSpy).not.toHaveBeenCalled();
    expect(waitModeCodeGetSpy).not.toHaveBeenCalled();
    expect(waitTimeMsGetSpy).not.toHaveBeenCalled();
    expect(keywordFlagsGetSpy).not.toHaveBeenCalled();
    expect(processRefGetSpy).not.toHaveBeenCalled();
    expect(threadRefGetSpy).not.toHaveBeenCalled();
    expect(statusCodeGetSpy).not.toHaveBeenCalled();
    expect(startTimeMsGetSpy).not.toHaveBeenCalled();
    expect(endTimeMsGetSpy).not.toHaveBeenCalled();
    expect(threadLayoutGetSpy).not.toHaveBeenCalled();
    expect(trustedEndpointBindSpy).toHaveBeenCalledTimes(2);
    startSpanRefGetSpy.mockRestore();
    endSpanRefGetSpy.mockRestore();
    waitModeCodeGetSpy.mockRestore();
    waitTimeMsGetSpy.mockRestore();
    keywordFlagsGetSpy.mockRestore();
    processRefGetSpy.mockRestore();
    threadRefGetSpy.mockRestore();
    statusCodeGetSpy.mockRestore();
    startTimeMsGetSpy.mockRestore();
    endTimeMsGetSpy.mockRestore();
    threadLayoutGetSpy.mockRestore();
    trustedEndpointBindSpy.mockRestore();

    const arrowNativeData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: sourceDependencyRefs,
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(waitModeSpy).not.toHaveBeenCalled();
    expect(getBinaryAttributeValues(denseArrowData!, 'getSourcePosition')).toEqual(
      getBinaryAttributeValues(arrowNativeData, 'getSourcePosition'),
    );
    expect(getBinaryAttributeValues(denseArrowData!, 'getTargetPosition')).toEqual(
      getBinaryAttributeValues(arrowNativeData, 'getTargetPosition'),
    );
    expect(getBinaryAttributeValues(denseArrowData!, 'getColor')).toEqual(
      getBinaryAttributeValues(arrowNativeData, 'getColor'),
    );

    const genericData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: visibleDependencyRefs,
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(waitModeSpy).not.toHaveBeenCalled();
    expect(getBinaryAttributeValues(arrowNativeData, 'getSourcePosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getSourcePosition'),
    );
    expect(getBinaryAttributeValues(arrowNativeData, 'getTargetPosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getTargetPosition'),
    );
    expect(getBinaryAttributeValues(arrowNativeData, 'getColor')).toEqual(
      getBinaryAttributeValues(genericData, 'getColor'),
    );
    waitModeSpy.mockRestore();
  });

  it('keeps dense prepared dependency rows source-backed without ref arrays', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-dense-dependency-source',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-dense-dependency-source',
      ...fixture.materializationInputs,
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const expectedDependencyRefs = graph.getSameProcessDependencyRefs(processRef);
    const dependencyRefsSpy = vi.spyOn(graph, 'getSameProcessDependencyRefs');

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeSpans: false,
      includeOverflowLabels: false,
    });
    const binaryDependencyLineData = rows[0]?.binaryDependencyLineData;
    const source = binaryDependencyLineData?.dependencies;
    if (!source || !binaryDependencyLineData) {
      throw new Error('Expected one dense prepared dependency row.');
    }

    expect(Array.isArray(source)).toBe(false);
    expect(source.denseProcessIndex).toBe(0);
    expect(Array.from(source)).toEqual(expectedDependencyRefs);
    expect(binaryDependencyLineData.data.length).toBe(expectedDependencyRefs.length);
    expect(rows[0]).not.toHaveProperty('dependencies');
    expect(dependencyRefsSpy).not.toHaveBeenCalled();
    dependencyRefsSpy.mockRestore();
  });

  it('streams text-filtered non-parent dependencies without visible ref arrays', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-dense-dependency-text-mask',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 1,
      textFilterMatchEvery: 3,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-dense-dependency-text-mask',
      ...fixture.materializationInputs,
    });
    const traceViewSnapshot = buildTraceViewSnapshot(traceDataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });
    const graph = new TraceGraph(
      { traceDataset, traceStore: fixture.traceStore },
      traceViewSnapshot,
    );
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processRef = graph.getProcessRefs()[0];
    const processId = traceDataset.processes[0]?.processId as TraceProcessId | undefined;
    if (processRef == null || processId == null) {
      throw new Error('Expected one synthetic process ref and id.');
    }
    const visibleDependencyRefsSpy = vi.spyOn(
      graph,
      'iterateVisibleSameProcessDependencyRefsByProcess',
    );

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeSpans: false,
      includeOverflowLabels: false,
    });
    const source = rows[0]?.binaryDependencyLineData?.dependencies;
    if (!source) {
      throw new Error('Expected one masked dense dependency row.');
    }
    const expectedDependencyRefs = [1, 4].map((rowIndex) =>
      encodeSameProcessDependencyRef(encodeLocalSpanRef(0, rowIndex)),
    );

    expect(Array.isArray(source)).toBe(false);
    expect(source.denseProcessIndex).toBe(0);
    expect(source.denseVisibility?.dependencyTable).toBe(
      traceDataset.sameProcessDependencyTableMap[processId],
    );
    expect(source.denseVisibility?.traceViewSnapshot).toBe(traceViewSnapshot);
    expect(Array.from(source)).toEqual(expectedDependencyRefs);
    expect(visibleDependencyRefsSpy).not.toHaveBeenCalled();

    const denseAtSpy = vi.fn(source.at.bind(source));
    const denseData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: { ...source, at: denseAtSpy },
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(denseAtSpy).not.toHaveBeenCalled();
    visibleDependencyRefsSpy.mockRestore();

    const genericData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: Array.from(
        graph.iterateVisibleSameProcessDependencyRefsByProcess(processRef),
      ),
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(getBinaryAttributeValues(denseData, 'getSourcePosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getSourcePosition'),
    );
    expect(getBinaryAttributeValues(denseData, 'getTargetPosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getTargetPosition'),
    );
    expect(getBinaryAttributeValues(denseData, 'getColor')).toEqual(
      getBinaryAttributeValues(genericData, 'getColor'),
    );
  });

  it('keeps trusted palette colors identical for regular, submit, and warning rows', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-trusted-dependency-colors',
      processCount: 1,
      rowCount: 4,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-trusted-dependency-colors',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.processes[0]?.processId;
    if (!processId) {
      throw new Error('Expected one synthetic process id.');
    }
    const dependencyTable = buildArrowTraceSameProcessDependencyTableFromColumns({
      startSpanRef: [encodeSpanRef(0, 0), encodeSpanRef(0, 1), encodeSpanRef(0, 2)],
      endSpanRef: [encodeSpanRef(0, 1), encodeSpanRef(0, 2), encodeSpanRef(0, 3)],
      waitMode: ['end-to-start', 'end-to-start', 'end-to-start'],
      bidirectional: [false, false, false],
      waitTimeMs: [0, 20, 0],
      keywords: [[], ['SUBMIT'], ['SUBMIT']],
      hasParentKeyword: [false, false, false],
    });
    const traceGraph = new TraceGraph({
      traceDataset: {
        ...traceDataset,
        sameProcessDependencyTableMap: {
          ...traceDataset.sameProcessDependencyTableMap,
          [processId]: dependencyTable,
        },
      },
      traceStore: fixture.traceStore,
    });
    const layout = buildTraceLayout({
      traceGraph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processRef = traceGraph.getProcessRefs()[0];
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    if (processRef == null || !endpointPages) {
      throw new Error('Expected one trusted dependency layout.');
    }
    const denseDependencyRefs = buildTraceDenseSameProcessDependencyRefSource(
      0,
      dependencyTable.numRows,
    );
    const denseData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const genericData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: Array.from(
        traceGraph.iterateVisibleSameProcessDependencyRefsByProcess(processRef),
      ),
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    expect(getBinaryAttributeValues(denseData, 'getColor')).toEqual(
      getBinaryAttributeValues(genericData, 'getColor'),
    );
  });

  it('keeps flattened trusted wait modes, parent routing, and implicit z rows identical', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-trusted-dependency-wait-modes',
      processCount: 1,
      rowCount: 5,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-trusted-dependency-wait-modes',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.processes[0]?.processId;
    if (!processId) {
      throw new Error('Expected one synthetic process id.');
    }
    const dependencyTable = buildArrowTraceSameProcessDependencyTableFromColumns({
      startSpanRef: [
        encodeSpanRef(0, 0),
        encodeSpanRef(0, 0),
        encodeSpanRef(0, 1),
        encodeSpanRef(0, 2),
      ],
      endSpanRef: [
        encodeSpanRef(0, 1),
        encodeSpanRef(0, 2),
        encodeSpanRef(0, 3),
        encodeSpanRef(0, 4),
      ],
      waitMode: ['end-to-start', 'end-to-end', 'start-to-start', 'end-to-end'],
      bidirectional: [false, false, false, false],
      waitTimeMs: [0, 0, 0, 0],
      keywords: [[], [], [], ['PARENT']],
      hasParentKeyword: [false, false, false, true],
    });
    const traceGraph = new TraceGraph({
      traceDataset: {
        ...traceDataset,
        sameProcessDependencyTableMap: {
          ...traceDataset.sameProcessDependencyTableMap,
          [processId]: dependencyTable,
        },
      },
      traceStore: fixture.traceStore,
    });
    const layout = buildTraceLayout({
      traceGraph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processRef = traceGraph.getProcessRefs()[0];
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    if (processRef == null || !endpointPages) {
      throw new Error('Expected one trusted dependency layout.');
    }
    const denseData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: buildTraceDenseSameProcessDependencyRefSource(0, dependencyTable.numRows),
      traceLayout: layout,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const genericData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: Array.from(
        traceGraph.iterateVisibleSameProcessDependencyRefsByProcess(processRef),
      ),
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const denseSourcePositions = getBinaryAttributeValues(denseData, 'getSourcePosition');
    const denseTargetPositions = getBinaryAttributeValues(denseData, 'getTargetPosition');

    expect(denseSourcePositions).toEqual(
      getBinaryAttributeValues(genericData, 'getSourcePosition'),
    );
    expect(denseTargetPositions).toEqual(
      getBinaryAttributeValues(genericData, 'getTargetPosition'),
    );
    expect(denseSourcePositions.filter((_, index) => index % 3 === 2)).toEqual([0, 0, 0, 0]);
    expect(denseTargetPositions.filter((_, index) => index % 3 === 2)).toEqual([0, 0, 0, 0]);
  });

  it('streams trusted dense dependency buffers across Arrow record batches', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-dense-dependency-fixed-width-batches',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-dense-dependency-fixed-width-batches',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.ownerRefSnapshot.processIdsByIndex[0];
    if (processId == null) {
      throw new Error('Expected one synthetic process id.');
    }
    const dependencyCount = fixture.summary.sameProcessDependencyCount;
    const splitRowIndex = Math.floor(dependencyCount / 2);
    const firstDependencyTable = buildDenseDependencyTableForRows(
      Array.from({ length: splitRowIndex }, (_, rowIndex) => rowIndex),
    );
    const secondDependencyTable = buildDenseDependencyTableForRows(
      Array.from(
        { length: dependencyCount - splitRowIndex },
        (_, rowOffset) => splitRowIndex + rowOffset,
      ),
    );
    const dependencyTable = firstDependencyTable.concat(
      secondDependencyTable,
    ) as typeof firstDependencyTable;
    const chunk = traceDataset.chunks[0];
    if (!chunk) {
      throw new Error('Expected one synthetic endpoint chunk.');
    }
    const endpointSplitRowIndex = Math.floor(chunk.spanTable.numRows / 2);
    const splitSpanTable = buildSplitFinishedSyntheticSpanTable(
      chunk.spanTable.numRows,
      endpointSplitRowIndex,
    ) as typeof chunk.spanTable;
    const traceGraph = new TraceGraph({
      traceDataset: {
        ...traceDataset,
        chunks: traceDataset.chunks.map((candidate) =>
          candidate === chunk ? { ...candidate, spanTable: splitSpanTable } : candidate,
        ),
        sameProcessDependencyTableMap: {
          ...traceDataset.sameProcessDependencyTableMap,
          [processId]: dependencyTable,
        },
      },
      traceStore: fixture.traceStore,
    });
    const layout = buildTraceLayout({
      traceGraph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    expect(graph.traceDataset).toBeDefined();
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    if (!endpointPages) {
      throw new Error('Expected generated-primary endpoint pages.');
    }
    const endpointPage = endpointPages.pagesByChunkIndex.get(chunk.chunkIndex);
    if (!endpointPage) {
      throw new Error('Expected one split endpoint page.');
    }
    const startSpanRefColumn = dependencyTable.getChild('startSpanRef');
    const endSpanRefColumn = dependencyTable.getChild('endSpanRef');
    const waitModeCodeColumn = dependencyTable.getChild('waitModeCode');
    const waitTimeMsColumn = dependencyTable.getChild('waitTimeMs');
    const keywordFlagsColumn = dependencyTable.getChild('keywordFlags');
    const waitModeColumn = dependencyTable.getChild('waitMode');
    const keywordsColumn = dependencyTable.getChild('keywords');
    const hasParentKeywordColumn = dependencyTable.getChild('hasParentKeyword');
    if (
      !startSpanRefColumn ||
      !endSpanRefColumn ||
      !waitModeCodeColumn ||
      !waitTimeMsColumn ||
      !keywordFlagsColumn ||
      !keywordsColumn
    ) {
      throw new Error('Expected dense numeric dependency columns.');
    }
    const expectedDependencyRefs = graph.getSameProcessDependencyRefs(processRef);
    const startSpanRefGetSpy = vi.spyOn(startSpanRefColumn, 'get');
    const endSpanRefGetSpy = vi.spyOn(endSpanRefColumn, 'get');
    const waitModeCodeGetSpy = vi.spyOn(waitModeCodeColumn, 'get');
    const waitTimeMsGetSpy = vi.spyOn(waitTimeMsColumn, 'get');
    const keywordFlagsGetSpy = vi.spyOn(keywordFlagsColumn, 'get');
    const keywordsGetSpy = vi.spyOn(keywordsColumn, 'get');
    const processRefGetSpy = vi.spyOn(endpointPage.processRefColumn, 'get');
    const threadRefGetSpy = vi.spyOn(endpointPage.threadRefColumn, 'get');
    const statusCodeGetSpy = vi.spyOn(endpointPage.statusCodeColumn, 'get');
    const startTimeMsGetSpy = vi.spyOn(endpointPage.startTimeMsColumn, 'get');
    const endTimeMsGetSpy = vi.spyOn(endpointPage.endTimeMsColumn, 'get');
    const trustedEndpointBindSpy = vi.spyOn(
      traceArrowEndpointPages,
      'bindTraceArrowTrustedPrimaryEndpointCursorRow',
    );

    const denseDependencyRefs = buildTraceDenseSameProcessDependencyRefSource(
      0,
      expectedDependencyRefs.length,
    );
    const denseArrowData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    expect(startSpanRefColumn.data).toHaveLength(2);
    expect(endSpanRefColumn.data).toHaveLength(2);
    expect(waitModeCodeColumn.data).toHaveLength(2);
    expect(waitTimeMsColumn.data).toHaveLength(2);
    expect(keywordFlagsColumn.data).toHaveLength(2);
    expect(endpointPage.fixedWidthBatches).toHaveLength(2);
    expect(waitModeColumn).toBeNull();
    expect(hasParentKeywordColumn).toBeNull();
    expect(Array.from(denseDependencyRefs)).toEqual(expectedDependencyRefs);
    expect(denseArrowData.data.length).toBe(expectedDependencyRefs.length);
    expect(startSpanRefGetSpy).not.toHaveBeenCalled();
    expect(endSpanRefGetSpy).not.toHaveBeenCalled();
    expect(waitModeCodeGetSpy).not.toHaveBeenCalled();
    expect(waitTimeMsGetSpy).not.toHaveBeenCalled();
    expect(keywordFlagsGetSpy).not.toHaveBeenCalled();
    expect(keywordsGetSpy).not.toHaveBeenCalled();
    expect(processRefGetSpy).not.toHaveBeenCalled();
    expect(threadRefGetSpy).not.toHaveBeenCalled();
    expect(statusCodeGetSpy).not.toHaveBeenCalled();
    expect(startTimeMsGetSpy).not.toHaveBeenCalled();
    expect(endTimeMsGetSpy).not.toHaveBeenCalled();
    expect(trustedEndpointBindSpy).toHaveBeenCalledTimes(4);

    const genericData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: Array.from(
        graph.iterateVisibleSameProcessDependencyRefsByProcess(processRef),
      ),
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(getBinaryAttributeValues(denseArrowData, 'getSourcePosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getSourcePosition'),
    );
    expect(getBinaryAttributeValues(denseArrowData, 'getTargetPosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getTargetPosition'),
    );
    expect(getBinaryAttributeValues(denseArrowData, 'getColor')).toEqual(
      getBinaryAttributeValues(genericData, 'getColor'),
    );
    startSpanRefGetSpy.mockRestore();
    endSpanRefGetSpy.mockRestore();
    waitModeCodeGetSpy.mockRestore();
    waitTimeMsGetSpy.mockRestore();
    keywordFlagsGetSpy.mockRestore();
    keywordsGetSpy.mockRestore();
    processRefGetSpy.mockRestore();
    threadRefGetSpy.mockRestore();
    statusCodeGetSpy.mockRestore();
    startTimeMsGetSpy.mockRestore();
    endTimeMsGetSpy.mockRestore();
    trustedEndpointBindSpy.mockRestore();
  });

  it('keeps the scalar dense fallback when numeric Arrow batches are unsupported', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-dense-dependency-fixed-width-fallback',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-dense-dependency-fixed-width-fallback',
      ...fixture.materializationInputs,
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processId = layout.traceGraph.processIdsByIndex[0];
    const dependencyTable = processId
      ? layout.traceGraph.sameProcessDependencyTableMap[processId]
      : null;
    if (!dependencyTable) {
      throw new Error('Expected one synthetic dependency table.');
    }
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    if (!endpointPages) {
      throw new Error('Expected generated-primary endpoint pages.');
    }
    const denseDependencyRefs = buildTraceDenseSameProcessDependencyRefSource(
      0,
      dependencyTable.numRows,
    );
    const nativeData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const originalGetChild = dependencyTable.getChild.bind(dependencyTable);
    const originalStartSpanRefColumn = originalGetChild('startSpanRef');
    if (!originalStartSpanRefColumn) {
      throw new Error('Expected one source span-ref column.');
    }
    const scalarStartSpanRefGet = vi.fn((rowIndex: number) =>
      originalStartSpanRefColumn.get(rowIndex),
    );
    const getChildSpy = vi.spyOn(dependencyTable, 'getChild').mockImplementation((name) => {
      const column = originalGetChild(name);
      return name === 'startSpanRef' && column
        ? ({ get: scalarStartSpanRefGet, data: [] } as never)
        : column;
    });

    const fallbackData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    expect(scalarStartSpanRefGet).toHaveBeenCalledWith(0);
    expect(scalarStartSpanRefGet).toHaveBeenCalledWith(dependencyTable.numRows - 1);
    expect(getBinaryAttributeValues(fallbackData!, 'getSourcePosition')).toEqual(
      getBinaryAttributeValues(nativeData!, 'getSourcePosition'),
    );
    expect(getBinaryAttributeValues(fallbackData!, 'getTargetPosition')).toEqual(
      getBinaryAttributeValues(nativeData!, 'getTargetPosition'),
    );
    expect(getBinaryAttributeValues(fallbackData!, 'getColor')).toEqual(
      getBinaryAttributeValues(nativeData!, 'getColor'),
    );
    getChildSpy.mockRestore();
  });

  it('streams collapsed primary endpoints without broad span geometry accessors', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-collapsed-dependency-parity',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-collapsed-dependency-parity',
      ...fixture.materializationInputs,
    });
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      collapseState: {
        graphs: [
          {
            collapsedProcessRefs: new Set([processRef]),
            collapsedThreadRefs: new Set(),
            expandedThreadRefs: new Set(),
          },
        ],
      },
    });
    const sourceDependencyRefs = graph.getSameProcessDependencyRefs(processRef);
    const visibleDependencyRefs = Array.from(
      graph.iterateVisibleSameProcessDependencyRefsByProcess(processRef),
    );
    const geometrySourceSpy = vi.spyOn(graph, 'getSpanGeometrySource');

    const arrowNativeData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: sourceDependencyRefs,
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(geometrySourceSpy).not.toHaveBeenCalled();

    const genericData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: visibleDependencyRefs,
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(geometrySourceSpy).not.toHaveBeenCalled();
    expect(getBinaryAttributeValues(arrowNativeData, 'getSourcePosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getSourcePosition'),
    );
    expect(getBinaryAttributeValues(arrowNativeData, 'getTargetPosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getTargetPosition'),
    );
    expect(getBinaryAttributeValues(arrowNativeData, 'getColor')).toEqual(
      getBinaryAttributeValues(genericData, 'getColor'),
    );
    geometrySourceSpy.mockRestore();
  });

  it('derives dense dependency refs from sparse process slots', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-sparse-dependency-slots',
      processCount: 2,
      rowCount: 8,
      threadsPerProcess: 1,
    });
    const selection = fixture.traceStore.select({
      window: { startTimeMs: 6, endTimeMs: 9 },
      spanBudget: null,
    });
    const selectedInputs: (typeof fixture.materializationInputs)[] = [];
    fixture.traceStore.withReadyChunks(selection, ({ ownerRefRegistry, readyChunks }) => {
      selectedInputs.push({ ownerRefRegistry, readyChunks });
      return null;
    });
    const materializationInputs = selectedInputs[0];
    if (!materializationInputs) {
      throw new Error('Expected selected synthetic trace inputs.');
    }
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-sparse-dependency-slots',
      ...materializationInputs,
    });
    const traceGraph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const layout = buildTraceLayouts({
      traceGraphs: [traceGraph],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    })[0];
    if (!layout) {
      throw new Error('Expected one sparse synthetic trace layout.');
    }
    const graph = layout.traceGraph;
    const sparseProcessRef = encodeProcessRef(1);
    expect(graph.getVisibleProcessRefs()).toEqual([sparseProcessRef]);
    expect(graph.processIdsByIndex[0]).toBe('synthetic-process-0');
    expect(graph.processIdsByIndex[1]).toBe('synthetic-process-1');
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    if (!endpointPages) {
      throw new Error('Expected generated-primary endpoint pages.');
    }

    const expectedDependencyRefs = graph.getSameProcessDependencyRefs(sparseProcessRef);
    const denseDependencyRefs = buildTraceDenseSameProcessDependencyRefSource(
      1,
      expectedDependencyRefs.length,
    );
    const denseArrowData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    expect(Array.from(denseDependencyRefs)).toEqual(expectedDependencyRefs);
    expect(denseArrowData.data.length).toBe(expectedDependencyRefs.length);
  });

  it('falls back per malformed sliced dense row without abandoning prior Arrow rows', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-dense-dependency-late-fallback',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-dense-dependency-late-fallback',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.ownerRefSnapshot.processIdsByIndex[0];
    if (processId == null) {
      throw new Error('Expected one synthetic process id.');
    }
    const dependencyCount = fixture.summary.sameProcessDependencyCount;
    const sourceDependencyTable = buildDenseDependencyTableForRows(
      [0, ...Array.from({ length: dependencyCount }, (_, rowIndex) => rowIndex)],
      dependencyCount - 1,
    );
    const dependencyTable = sourceDependencyTable.slice(
      1,
      dependencyCount + 1,
    ) as typeof sourceDependencyTable;
    const startSpanRefColumn = dependencyTable.getChild('startSpanRef');
    if (!startSpanRefColumn) {
      throw new Error('Expected one sliced source span-ref column.');
    }
    const layout = buildTraceLayout({
      traceGraph: createRawTestTraceGraph({
        ...traceDataset,
        sameProcessDependencyTableMap: {
          ...traceDataset.sameProcessDependencyTableMap,
          [processId]: dependencyTable,
        },
      }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    if (!endpointPages) {
      throw new Error('Expected generated-primary endpoint pages.');
    }
    const sourceDependencyRefs = graph.getSameProcessDependencyRefs(processRef);

    const denseDependencyRefs = buildTraceDenseSameProcessDependencyRefSource(
      0,
      sourceDependencyRefs.length,
    );
    const denseArrowData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: denseDependencyRefs,
      traceLayout: layout,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(startSpanRefColumn.data[0]?.offset).toBe(1);
    const arrowNativeData = buildTraceDeckBinaryDependencyLineData({
      dependencyRefs: sourceDependencyRefs,
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    expect(Array.from(denseDependencyRefs)).toEqual(sourceDependencyRefs);
    expect(getBinaryAttributeValues(denseArrowData!, 'getSourcePosition')).toEqual(
      getBinaryAttributeValues(arrowNativeData, 'getSourcePosition'),
    );
    expect(getBinaryAttributeValues(denseArrowData!, 'getTargetPosition')).toEqual(
      getBinaryAttributeValues(arrowNativeData, 'getTargetPosition'),
    );
    expect(getBinaryAttributeValues(denseArrowData!, 'getColor')).toEqual(
      getBinaryAttributeValues(arrowNativeData, 'getColor'),
    );
  });

  it('does not build endpoint pages for empty dense dependency tables', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-empty-dependency-table',
      processCount: 1,
      rowCount: 1,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-empty-dependency-table',
      ...fixture.materializationInputs,
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const spanTable = graph.chunks[0]?.spanTable;
    if (!spanTable) {
      throw new Error('Expected one synthetic span table.');
    }
    const getChildSpy = vi.spyOn(spanTable, 'getChild');

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeSpans: false,
      includeOverflowLabels: false,
    });

    expect(rows[0]?.binaryDependencyLineData?.dependencies).toEqual([]);
    expect(rows[0]).not.toHaveProperty('dependencies');
    expect(getChildSpy).not.toHaveBeenCalled();
    getChildSpy.mockRestore();
  });
});

describe('buildTracePreparedGraphScenes', () => {
  it('shares globally ordered, graph-scoped process actions across comparison scenes', () => {
    const primaryGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [
              createBlockForProcess({
                spanId: 'primary-a',
                processId: 'rank-a',
                threadId: 'thread-a',
              }),
            ],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'thread-b',
            spans: [
              createBlockForProcess({
                spanId: 'primary-b',
                processId: 'rank-b',
                threadId: 'thread-b',
              }),
            ],
          }),
        ],
        [],
        { name: 'Primary' },
      ),
    );
    const comparisonGraph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [
              createBlockForProcess({
                spanId: 'comparison-a',
                processId: 'rank-a',
                threadId: 'thread-a',
              }),
            ],
          }),
        ],
        [],
        { name: 'Comparison' },
      ),
    );
    const [primaryBaseLayout, comparisonBaseLayout] = buildTraceLayouts({
      traceGraphs: [primaryGraph, comparisonGraph],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      buildMinimapLayouts: true,
    });
    const firstPrimaryProcessLayout = primaryBaseLayout?.processLayouts[0];
    const secondPrimaryProcessLayout = primaryBaseLayout?.processLayouts[1];
    const comparisonProcessLayout = comparisonBaseLayout?.processLayouts[0];
    if (
      !primaryBaseLayout ||
      !comparisonBaseLayout ||
      !firstPrimaryProcessLayout ||
      !secondPrimaryProcessLayout ||
      !comparisonProcessLayout
    ) {
      throw new Error('Expected two primary process layouts and one comparison process layout.');
    }
    const firstPrimaryRowLayout = {
      ...firstPrimaryProcessLayout,
      yOffset: 10,
      yHeight: 8,
      labelY: 12,
      isCollapsed: true,
    };
    const secondPrimaryRowLayout = {
      ...secondPrimaryProcessLayout,
      yOffset: 30,
      yHeight: 8,
      labelY: 32,
      isCollapsed: false,
      backgroundPolygonInfinite: new Float32Array([0, 0, 0, 0, 0, 52, 0, 54]),
    };
    const comparisonRowLayout = {
      ...comparisonProcessLayout,
      yOffset: 60,
      yHeight: 8,
      labelY: 62,
      backgroundPolygonInfinite: new Float32Array([0, 0, 0, 0, 0, 82, 0, 84]),
    };
    const primaryLayout = {
      ...primaryBaseLayout,
      renderRows: primaryBaseLayout.renderRows.map((row, index) => ({
        ...row,
        name: index === 0 ? '  Primary Worker  ' : '   ',
        rankIndex: index === 0 ? 99 : row.rankIndex,
      })),
      processLayouts: [firstPrimaryRowLayout, secondPrimaryRowLayout],
      processLayoutMapByRef: new Map([
        [firstPrimaryRowLayout.processRef, firstPrimaryRowLayout],
        [secondPrimaryRowLayout.processRef, secondPrimaryRowLayout],
      ]),
    };
    const comparisonLayout = {
      ...comparisonBaseLayout,
      renderRows: comparisonBaseLayout.renderRows.map((row) => ({
        ...row,
        name: 'Secondary Worker',
      })),
      processLayouts: [comparisonRowLayout],
      processLayoutMapByRef: new Map([[comparisonRowLayout.processRef, comparisonRowLayout]]),
    };
    const comparisonMatrix = new Matrix4().identity().translate([0, -100, 0]);
    const getTraceModelMatrixForGraph = vi.fn((graphIndex: number) =>
      graphIndex === 1 ? comparisonMatrix : undefined,
    );

    const scenes = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [primaryGraph, comparisonGraph],
      traceLayouts: [primaryLayout, comparisonLayout],
      settings: {
        ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
        enableLaneFolding: false,
      },
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph,
    });
    const primaryScene = scenes[0];
    const comparisonScene = scenes[1];
    if (!primaryScene || !comparisonScene) {
      throw new Error('Expected primary and comparison foreground scenes.');
    }

    expect(firstPrimaryRowLayout.processRef).toBe(comparisonRowLayout.processRef);
    expect(getTraceModelMatrixForGraph).toHaveBeenCalledTimes(2);
    expect(comparisonScene.modelMatrix).toBe(comparisonMatrix);
    expect(primaryScene.processRowActions).toBe(comparisonScene.processRowActions);
    expect(primaryScene.processRowActions).toEqual([
      {
        id: `1:${String(comparisonRowLayout.processRef)}`,
        graphIndex: 1,
        processId: 'rank-a',
        processName: 'Secondary Worker',
        processLabel: 'Secondary Worker - Comparison',
        processRef: comparisonRowLayout.processRef,
        y: -38,
        topY: -40,
        bottomY: -16,
        isCollapsed: false,
      },
      {
        id: `0:${String(firstPrimaryRowLayout.processRef)}`,
        graphIndex: 0,
        processId: 'rank-a',
        processName: 'Primary Worker',
        processLabel: 'Primary Worker - Primary',
        processRef: firstPrimaryRowLayout.processRef,
        y: 12,
        topY: 10,
        bottomY: 30,
        isCollapsed: true,
      },
      {
        id: `0:${String(secondPrimaryRowLayout.processRef)}`,
        graphIndex: 0,
        processId: 'rank-b',
        processName: 'rank-b',
        processLabel: 'rank-b - Primary',
        processRef: secondPrimaryRowLayout.processRef,
        y: 32,
        topY: 30,
        bottomY: 54,
        isCollapsed: false,
      },
    ]);

    const overviewScenes = buildTracePreparedOverviewGraphScenes({
      isOverviewEnabled: true,
      sourceTraceGraphs: [primaryGraph, comparisonGraph],
      traceLayouts: [primaryLayout, comparisonLayout],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      getTraceModelMatrixForGraph: () => undefined,
    });

    expect(overviewScenes[0]?.processRowActions).toEqual([]);
    expect(overviewScenes[0]?.processRowActions).toBe(overviewScenes[1]?.processRowActions);
    expect(Object.isFrozen(overviewScenes[0]?.processRowActions)).toBe(true);
  });

  it('omits single-graph suffixes and falls back to the process band terminal boundary', () => {
    const graph = createRuntimeTraceGraph(createGraphWithBlocks([createBlock('process-row')], []));
    const baseLayout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processLayout = baseLayout.processLayouts[0];
    if (!processLayout) {
      throw new Error('Expected one process layout.');
    }
    const rowLayout = {
      ...processLayout,
      yOffset: 10,
      yHeight: 8,
      labelY: 12,
      backgroundPolygonInfinite: new Float32Array(),
    };
    const layout = {
      ...baseLayout,
      renderRows: baseLayout.renderRows.map((row) => ({ ...row, name: '  ' })),
      processLayouts: [rowLayout],
      processLayoutMapByRef: new Map([[rowLayout.processRef, rowLayout]]),
    };

    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];

    expect(scene?.processRowActions).toEqual([
      {
        id: `0:${String(rowLayout.processRef)}`,
        graphIndex: 0,
        processId: 'rank-1',
        processName: 'rank-1',
        processLabel: 'rank-1',
        processRef: rowLayout.processRef,
        y: 12,
        topY: 10,
        bottomY: 18,
        isCollapsed: false,
      },
    ]);
  });

  it('skips lane-fold toolbar preparation when lane folding is disabled', () => {
    const graph = createCrossProcessParentProjectionTraceGraph(true);
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings: {
        ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
        enableLaneFolding: false,
      },
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];

    expect(scene?.laneFoldToolbarRows).toEqual([]);
  });

  it('scans filtered vertical RPC parents only once across separate rows for one process', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-filtered-rpc-parent-single-process-scan',
      processCount: 1,
      rowCount: 6,
      threadsPerProcess: 3,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-filtered-rpc-parent-single-process-scan',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.processes[0]?.processId;
    if (!processId) {
      throw new Error('Expected one synthetic process id.');
    }
    const dependencyTable = buildArrowTraceSameProcessDependencyTableFromColumns({
      startSpanRef: [encodeSpanRef(0, 0)],
      endSpanRef: [encodeSpanRef(0, 1)],
      waitMode: ['child-start-to-child-start'],
      bidirectional: [false],
      waitTimeMs: [0],
      keywords: [['PARENT']],
      hasParentKeyword: [true],
    });
    const graph = new TraceGraph({
      traceDataset: {
        ...traceDataset,
        sameProcessDependencyTableMap: {
          ...traceDataset.sameProcessDependencyTableMap,
          [processId]: dependencyTable,
        },
      },
      traceStore: fixture.traceStore,
    });
    const settings: TraceVisSettings = {
      ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
      lineRoutingMode: 'curve',
      renderRpcDependenciesVertically: true,
      sameProcessDependencyMode: 'warnings',
    };
    const baseLayout = buildTraceLayout({ traceGraph: graph, settings });
    const processRow = baseLayout.renderRows[0];
    if (!processRow || processRow.threadRefs.length !== 3) {
      throw new Error('Expected three separately rendered threads owned by one process.');
    }
    const renderRows = processRow.threadRefs.map((threadRef, threadIndex) => {
      const thread = processRow.threads[threadIndex];
      if (!thread) {
        throw new Error('Expected a process thread for each separate-thread render row.');
      }
      return { ...processRow, threadRefs: [threadRef], threads: [thread] };
    });
    const layout = { ...baseLayout, renderRows };
    const visibleDependencyScanSpy = vi.spyOn(
      graph,
      'iterateVisibleSameProcessDependencyRefsByProcess',
    );

    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];

    expect(scene?.rows).toHaveLength(3);
    expect(scene?.rows.every((row) => row.row.processRef === processRow.processRef)).toBe(true);
    expect(scene?.rows.every((row) => row.binaryDependencyLineData?.data.length === 0)).toBe(true);
    expect(visibleDependencyScanSpy).toHaveBeenCalledExactlyOnceWith(processRow.processRef);
    expect(scene?.verticalSameProcessDependencyRowBitsByProcessIndex?.[0]?.[0]).toBe(1);
  });
  it('publishes bounded dependency render evidence from prepared process rows', () => {
    const spans = [createBlock('a'), createBlock('b'), createBlock('c'), createBlock('d')];
    const dependencies = [
      createSameProcessDependency('d0', spans[0]!.spanId, spans[1]!.spanId),
      createSameProcessDependency('d1', spans[1]!.spanId, spans[2]!.spanId, ['SUBMIT']),
      createSameProcessDependency('d2', spans[2]!.spanId, spans[3]!.spanId, ['SUBMIT']),
      createSameProcessDependency('d3', spans[3]!.spanId, spans[0]!.spanId, ['SUBMIT']),
    ];
    dependencies[0]!.waitTimeMs = 20;
    dependencies[1]!.waitTimeMs = 2;
    dependencies[2]!.waitTimeMs = 8;
    dependencies[3]!.waitTimeMs = 12;
    const graph = createRuntimeTraceGraph(createGraphWithBlocks(spans, dependencies));
    const settings: TraceVisSettings = {
      ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
      dependencyDisplayMode: 'include',
      dependencyKeywords: ['submit'],
      minDependencyWaitTimeMs: 5,
      maxDependencyEdgesPerLayer: 1,
    };
    const layout = buildTraceLayout({ traceGraph: graph, settings });
    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];

    expect(scene?.rows[0]?.dependencyRenderStats).toEqual({
      inputDependencyCount: 4,
      matchedDependencyCount: 2,
      sampledDependencyCount: 1,
      aggregatedDependencyCount: 0,
      renderedDependencyCount: 1,
      omittedDependencyCount: 1,
    });
    expect(scene?.rows[0]?.binaryDependencyLineData?.data.length).toBe(1);
    expect(scene?.dependencyRenderStats).toEqual(scene?.rows[0]?.dependencyRenderStats);
  });

  it('aggregates exact cross-process endpoints into bounded weighted binary rows', () => {
    const source = createBlockForProcess({
      spanId: 'source',
      processId: 'rank-source',
      threadId: 'source-thread',
      startTimeMs: 0,
      endTimeMs: 5,
    });
    const firstTarget = createBlockForProcess({
      spanId: 'first-target',
      processId: 'rank-target',
      threadId: 'target-thread',
      startTimeMs: 10,
      endTimeMs: 15,
    });
    const secondTarget = createBlockForProcess({
      spanId: 'second-target',
      processId: 'rank-target',
      threadId: 'target-thread',
      startTimeMs: 20,
      endTimeMs: 25,
    });
    const duplicateA = createCrossProcessDependency(
      'duplicate-a',
      'endpoint-a',
      source.spanId,
      firstTarget.spanId,
      0,
      1,
      'rpc',
      ['SUBMIT'],
    );
    const duplicateB = createCrossProcessDependency(
      'duplicate-b',
      'endpoint-b',
      source.spanId,
      firstTarget.spanId,
      0,
      1,
      'rpc',
      ['SUBMIT'],
    );
    const distinct = createCrossProcessDependency(
      'distinct',
      'endpoint-c',
      source.spanId,
      secondTarget.spanId,
      0,
      1,
      'rpc',
      ['SUBMIT'],
    );
    duplicateA.waitTimeMs = 10;
    duplicateB.waitTimeMs = 20;
    distinct.waitTimeMs = 5;
    const graph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-source',
            rankNum: 0,
            threadId: 'source-thread',
            spans: [source],
          }),
          createProcess({
            processId: 'rank-target',
            rankNum: 1,
            threadId: 'target-thread',
            spans: [firstTarget, secondTarget],
          }),
        ],
        [duplicateA, duplicateB, distinct],
        { name: 'prepared-cross-process-density' },
      ),
    );
    const settings: TraceVisSettings = {
      ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
      dependencyAggregationMode: 'exact',
      maxDependencyEdgesPerLayer: 10,
    };
    const layout = buildTraceLayout({ traceGraph: graph, settings });
    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];

    expect(scene?.dependencyRenderStats).toEqual({
      inputDependencyCount: 3,
      matchedDependencyCount: 3,
      sampledDependencyCount: 3,
      aggregatedDependencyCount: 1,
      renderedDependencyCount: 2,
      omittedDependencyCount: 0,
    });
    expect(scene?.crossProcessDependencyRefs.aggregateCounts).toEqual(Uint32Array.from([2, 1]));
    expect(scene?.binaryCrossProcessDependencyLineData?.data.attributes.getWidth?.value).toEqual(
      Float32Array.from([2, 1]),
    );
    expect(scene?.binaryCrossProcessDependencyLineData?.data.length).toBe(2);
    expect(graph.getDependencyWaitTimeMs(scene?.crossProcessDependencyRefs.at(0)!)).toBe(20);
  });
});

describe('buildTraceDeckBinaryBlockData', () => {
  it('streams trusted dense block rows without packed refs or scalar endpoint reads', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-trusted-dense-block-rows',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-trusted-dense-block-rows',
      ...fixture.materializationInputs,
    });
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processRef = graph.getProcessRefs()[0];
    const geometryContext = buildTraceLayoutGeometryDerivationContext(layout);
    const threadLayoutGetSpy = vi.spyOn(geometryContext.layoutLookup.threadLayoutsByRef, 'get');
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout);
    const endpointPage = endpointPages?.pagesByChunkIndex.get(0);
    if (processRef == null || !endpointPages || !endpointPage) {
      throw new Error('Expected one trusted dense block layout.');
    }

    const denseSpanSource = buildTraceDenseSpanRefSource([
      { chunkIndex: 0, rowStart: 0, rowCount: fixture.summary.spanCount },
    ]);
    const denseAtSpy = vi.fn(denseSpanSource.at.bind(denseSpanSource));
    const endpointPageGetSpy = vi.spyOn(endpointPages.pagesByChunkIndex, 'get');
    const processRefGetSpy = vi.spyOn(endpointPage.processRefColumn, 'get');
    const threadRefGetSpy = vi.spyOn(endpointPage.threadRefColumn, 'get');
    const statusCodeGetSpy = vi.spyOn(endpointPage.statusCodeColumn, 'get');
    const startTimeMsGetSpy = vi.spyOn(endpointPage.startTimeMsColumn, 'get');
    const endTimeMsGetSpy = vi.spyOn(endpointPage.endTimeMsColumn, 'get');
    const trustedData = buildTraceDeckBinaryBlockData({
      spans: { ...denseSpanSource, at: denseAtSpy },
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      geometryContext,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });

    expect(denseAtSpy).not.toHaveBeenCalled();
    expect(processRefGetSpy).not.toHaveBeenCalled();
    expect(threadRefGetSpy).not.toHaveBeenCalled();
    expect(statusCodeGetSpy).not.toHaveBeenCalled();
    expect(startTimeMsGetSpy).not.toHaveBeenCalled();
    expect(endTimeMsGetSpy).not.toHaveBeenCalled();
    expect(threadLayoutGetSpy).not.toHaveBeenCalled();
    expect(endpointPageGetSpy).not.toHaveBeenCalled();
    threadLayoutGetSpy.mockRestore();

    const checkedArrowData = buildTraceDeckBinaryBlockData({
      spans: Array.from(denseSpanSource),
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    const positions = getBinaryAttributeValues(trustedData, 'getPosition');

    expect(positions).toEqual(getBinaryAttributeValues(checkedArrowData, 'getPosition'));
    expect(getBinaryAttributeValues(trustedData, 'getSize')).toEqual(
      getBinaryAttributeValues(checkedArrowData, 'getSize'),
    );
    expect(getBinaryAttributeValues(trustedData, 'getFillColor')).toEqual(
      getBinaryAttributeValues(checkedArrowData, 'getFillColor'),
    );
    expect(getBinaryAttributeValues(trustedData, 'getLineColor')).toEqual(
      getBinaryAttributeValues(checkedArrowData, 'getLineColor'),
    );
    expect(positions.filter((_, index) => index % 3 === 2)).toEqual(
      Array(fixture.summary.spanCount).fill(0),
    );

    const shortSpanSettings = {
      ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
      minSpanTimeMs: 100,
    };
    const trustedShortSpanData = buildTraceDeckBinaryBlockData({
      spans: denseSpanSource,
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      endpointPages,
      settings: shortSpanSettings,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    const checkedShortSpanData = buildTraceDeckBinaryBlockData({
      spans: Array.from(denseSpanSource),
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      settings: shortSpanSettings,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    expect(getBinaryAttributeValues(trustedShortSpanData, 'getFillColor')).toEqual(
      getBinaryAttributeValues(checkedShortSpanData, 'getFillColor'),
    );
    expect(getBinaryAttributeValues(trustedShortSpanData, 'getLineColor')).toEqual(
      getBinaryAttributeValues(checkedShortSpanData, 'getLineColor'),
    );

    processRefGetSpy.mockRestore();
    endpointPageGetSpy.mockRestore();
    threadRefGetSpy.mockRestore();
    statusCodeGetSpy.mockRestore();
    startTimeMsGetSpy.mockRestore();
    endTimeMsGetSpy.mockRestore();
  });

  it('keeps dense prepared span rows range-backed without visible-ref arrays', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-dense-span-ranges',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-dense-span-ranges',
      ...fixture.materializationInputs,
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const visibleSpanRefsSpy = vi.spyOn(graph, 'iterateVisibleSpanRefsByProcess');

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeDependencies: false,
      includeOverflowLabels: false,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    const binaryBlockData = rows[0]?.binaryBlockData;
    const source = binaryBlockData?.spans;
    if (!source || !binaryBlockData) {
      throw new Error('Expected one prepared dense span row.');
    }
    const expectedSpanRefs = Array.from({ length: fixture.summary.spanCount }, (_, rowIndex) =>
      encodeSpanRef(0, rowIndex),
    );

    expect(source.denseRanges).toEqual([
      {
        chunkIndex: 0,
        rowStart: 0,
        rowCount: fixture.summary.spanCount,
        outputStart: 0,
      },
    ]);
    expect(source.length).toBe(expectedSpanRefs.length);
    expect(source.at(0)).toBe(expectedSpanRefs[0]);
    expect(source.at(expectedSpanRefs.length - 1)).toBe(expectedSpanRefs.at(-1));
    expect(Array.from(source)).toEqual(Array.from(expectedSpanRefs));
    expect(rows[0]).not.toHaveProperty('spans');
    expect(visibleSpanRefsSpy).not.toHaveBeenCalled();
    const arrayData = buildTraceDeckBinaryBlockData({
      spans: expectedSpanRefs,
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    expect(getBinaryAttributeValues(binaryBlockData, 'getPosition')).toEqual(
      getBinaryAttributeValues(arrayData, 'getPosition'),
    );
    expect(getBinaryAttributeValues(binaryBlockData, 'getSize')).toEqual(
      getBinaryAttributeValues(arrayData, 'getSize'),
    );
    expect(getBinaryAttributeValues(binaryBlockData, 'getFillColor')).toEqual(
      getBinaryAttributeValues(arrayData, 'getFillColor'),
    );
    expect(getBinaryAttributeValues(binaryBlockData, 'getLineColor')).toEqual(
      getBinaryAttributeValues(arrayData, 'getLineColor'),
    );

    visibleSpanRefsSpy.mockRestore();
  });

  it('borrows text-filter snapshot masks for dense prepared span rows', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-dense-text-filter-mask',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 2,
      textFilterMatchEvery: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-dense-text-filter-mask',
      ...fixture.materializationInputs,
    });
    const snapshot = buildTraceViewSnapshot(traceDataset, {
      spanFilters: [SYNTHETIC_ARROW_TRACE_TEXT_FILTER_MATCH_NAME],
    });
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore }, snapshot);
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const visibleSpanRefsSpy = vi.spyOn(graph, 'iterateVisibleSpanRefsByProcess');
    const geometryContext = buildTraceLayoutGeometryDerivationContext(layout);
    const threadLayoutGetSpy = vi.spyOn(geometryContext.layoutLookup.threadLayoutsByRef, 'get');
    const endpointPages = buildTraceArrowPrimaryEndpointPages(layout, {
      allowRowLocalSnapshotFilters: true,
    });
    const endpointPage = endpointPages?.pagesByChunkIndex.get(0);
    if (!endpointPages || !endpointPage) {
      throw new Error('Expected one masked dense endpoint page.');
    }
    const endpointPageGetSpy = vi.spyOn(endpointPages.pagesByChunkIndex, 'get');
    const processRefGetSpy = vi.spyOn(endpointPage.processRefColumn, 'get');
    const threadRefGetSpy = vi.spyOn(endpointPage.threadRefColumn, 'get');
    const statusCodeGetSpy = vi.spyOn(endpointPage.statusCodeColumn, 'get');
    const startTimeMsGetSpy = vi.spyOn(endpointPage.startTimeMsColumn, 'get');
    const endTimeMsGetSpy = vi.spyOn(endpointPage.endTimeMsColumn, 'get');

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeDependencies: false,
      includeOverflowLabels: false,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    const source = rows[0]?.binaryBlockData?.spans;
    const filterMaskByRow = snapshot.chunks[0]?.filterMaskByRow;
    if (!source || !filterMaskByRow) {
      throw new Error('Expected one masked dense prepared span row.');
    }

    const expectedSpanRefs = [1, 3, 5, 7].map((rowIndex) => encodeSpanRef(0, rowIndex));
    expect(Array.isArray(source)).toBe(false);
    expect(source.denseRanges).toEqual([
      {
        chunkIndex: 0,
        rowStart: 0,
        rowCount: fixture.summary.spanCount,
        outputStart: 0,
        visibleRowCount: expectedSpanRefs.length,
        filterMaskByRow,
      },
    ]);
    expect(source.denseRanges?.[0]?.filterMaskByRow).toBe(filterMaskByRow);
    expect(source.length).toBe(expectedSpanRefs.length);
    expect(source.at(0)).toBe(expectedSpanRefs[0]);
    expect(source.at(expectedSpanRefs.length - 1)).toBe(expectedSpanRefs.at(-1));
    expect(Array.from(source)).toEqual(Array.from(expectedSpanRefs));
    expect(visibleSpanRefsSpy).not.toHaveBeenCalled();

    const denseAtSpy = vi.fn(source.at.bind(source));
    const maskedDenseData = buildTraceDeckBinaryBlockData({
      spans: { ...source, at: denseAtSpy },
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      geometryContext,
      endpointPages,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    expect(denseAtSpy).not.toHaveBeenCalled();
    expect(processRefGetSpy).not.toHaveBeenCalled();
    expect(threadRefGetSpy).not.toHaveBeenCalled();
    expect(statusCodeGetSpy).not.toHaveBeenCalled();
    expect(startTimeMsGetSpy).not.toHaveBeenCalled();
    expect(endTimeMsGetSpy).not.toHaveBeenCalled();
    expect(threadLayoutGetSpy).not.toHaveBeenCalled();
    expect(endpointPageGetSpy).not.toHaveBeenCalled();

    const arrayData = buildTraceDeckBinaryBlockData({
      spans: expectedSpanRefs,
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });

    expect(getBinaryAttributeValues(maskedDenseData, 'getPosition')).toEqual(
      getBinaryAttributeValues(arrayData, 'getPosition'),
    );
    expect(getBinaryAttributeValues(maskedDenseData, 'getSize')).toEqual(
      getBinaryAttributeValues(arrayData, 'getSize'),
    );
    expect(getBinaryAttributeValues(maskedDenseData, 'getFillColor')).toEqual(
      getBinaryAttributeValues(arrayData, 'getFillColor'),
    );
    expect(getBinaryAttributeValues(maskedDenseData, 'getLineColor')).toEqual(
      getBinaryAttributeValues(arrayData, 'getLineColor'),
    );
    threadLayoutGetSpy.mockRestore();
    endpointPageGetSpy.mockRestore();
    processRefGetSpy.mockRestore();
    threadRefGetSpy.mockRestore();
    statusCodeGetSpy.mockRestore();
    startTimeMsGetSpy.mockRestore();
    endTimeMsGetSpy.mockRestore();
    visibleSpanRefsSpy.mockRestore();
  });

  it('keeps multi-chunk dense rows in canonical span-ref order', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-dense-span-multi-chunk-order',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-dense-span-multi-chunk-order',
      ...fixture.materializationInputs,
    });
    const sourceChunk = traceDataset.chunks[0];
    const processId = traceDataset.ownerRefSnapshot.processIdsByIndex[0];
    if (!sourceChunk || processId == null) {
      throw new Error('Expected one synthetic process chunk.');
    }
    const emptyDependencyTable = sourceChunk.resolvedSameProcessDependencyTable.slice(
      0,
      0,
    ) as typeof sourceChunk.resolvedSameProcessDependencyTable;
    const firstChunk = {
      ...sourceChunk,
      chunkIndex: 0,
      chunkRef: encodeChunkRef(0),
      chunkKey: sourceChunk.chunkKey + ':first',
      spanTable: sourceChunk.spanTable.slice(3, 8) as typeof sourceChunk.spanTable,
      resolvedSameProcessDependencyTable: emptyDependencyTable,
    };
    const secondChunk = {
      ...sourceChunk,
      chunkIndex: 1,
      chunkRef: encodeChunkRef(1),
      chunkKey: sourceChunk.chunkKey + ':second',
      spanTable: sourceChunk.spanTable.slice(0, 3) as typeof sourceChunk.spanTable,
      resolvedSameProcessDependencyTable: emptyDependencyTable,
    };
    const chunks = [firstChunk, secondChunk];
    const graph = createRawTestTraceGraph({
      ...traceDataset,
      chunks,
      processSpanTableMap: buildTraceProcessSpanRefTables(chunks, traceDataset.processes, {
        processIdsByIndex: traceDataset.ownerRefSnapshot.processIdsByIndex,
      }),
      sameProcessDependencyTableMap: {
        ...traceDataset.sameProcessDependencyTableMap,
        [processId]: emptyDependencyTable,
      },
    });
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const expectedSpanRefs = Array.from(graph.iterateVisibleSpanRefsByProcess(processRef));

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeDependencies: false,
      includeOverflowLabels: false,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    const source = rows[0]?.binaryBlockData?.spans;
    if (!source) {
      throw new Error('Expected one prepared dense span row.');
    }

    expect(source.denseRanges).toEqual([
      { chunkIndex: 0, rowStart: 0, rowCount: 5, outputStart: 0 },
      { chunkIndex: 1, rowStart: 0, rowCount: 3, outputStart: 5 },
    ]);
    expect(Array.from(source)).toEqual(Array.from(expectedSpanRefs));
    expect(Array.from(source)).toEqual([
      ...Array.from({ length: 5 }, (_, rowIndex) => encodeSpanRef(0, rowIndex)),
      ...Array.from({ length: 3 }, (_, rowIndex) => encodeSpanRef(1, rowIndex)),
    ]);
  });

  it('falls back when a process-local span table is a sparse subset of its chunk rows', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-dense-span-sparse-fallback',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-dense-span-sparse-fallback',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.ownerRefSnapshot.processIdsByIndex[0];
    const processSpanTable = processId ? traceDataset.processSpanTableMap[processId] : undefined;
    if (processId == null || !processSpanTable) {
      throw new Error('Expected one synthetic process span table.');
    }
    const graph = createRawTestTraceGraph({
      ...traceDataset,
      processSpanTableMap: {
        ...traceDataset.processSpanTableMap,
        [processId]: processSpanTable.slice(0, processSpanTable.numRows - 1),
      },
    });
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const visibleSpanRefsSpy = vi.spyOn(graph, 'iterateVisibleSpanRefsByProcess');

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeDependencies: false,
      includeOverflowLabels: false,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    const source = rows[0]?.binaryBlockData?.spans;
    if (!source) {
      throw new Error('Expected one prepared sparse-fallback span row.');
    }

    expect(source.denseRanges).toBeUndefined();
    expect(Array.from(source)).toEqual(
      Array.from(graph.iterateVisibleSpanRefsByProcess(processRef)),
    );
    expect(visibleSpanRefsSpy).toHaveBeenCalled();
    visibleSpanRefsSpy.mockRestore();
  });

  it('keeps primary Arrow block streaming enabled when secondary timing sidecars exist', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-block-secondary-sidecars',
      processCount: 1,
      rowCount: 6,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-block-secondary-sidecars',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.processes[0]?.processId;
    if (processId == null) {
      throw new Error('Expected one synthetic process id.');
    }
    const sidecarTable = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: fixture.summary.spanCount,
      timings: {
        secondary: {
          statusCode: Array(fixture.summary.spanCount).fill(2),
          startTimeMs: Array.from({ length: fixture.summary.spanCount }, (_, index) => index + 10),
          endTimeMs: Array.from({ length: fixture.summary.spanCount }, (_, index) => index + 11),
          durationMs: Array(fixture.summary.spanCount).fill(1),
        },
      },
    });
    const traceDatasetWithSidecars = {
      ...traceDataset,
      spanSidecarTableMap: {
        ...(traceDataset.spanSidecarTableMap ?? {}),
        [processId]: sidecarTable,
      },
      chunks: traceDataset.chunks.map((chunk) =>
        chunk.processId === processId ? { ...chunk, spanSidecarTable: sidecarTable } : chunk,
      ),
    };
    const layout = buildTraceLayout({
      traceGraph: createRawTestTraceGraph(traceDatasetWithSidecars),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const geometrySourceSpy = vi.spyOn(graph, 'getSpanGeometrySource');

    buildTraceDeckBinaryBlockData({
      spans: Array.from(graph.iterateVisibleSpanRefsByProcess(processRef)),
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    expect(sidecarTable.getChild('timings')).not.toBeNull();
    expect(geometrySourceSpy).not.toHaveBeenCalled();
    geometrySourceSpy.mockRestore();
  });

  it('streams unfiltered primary Arrow rows without broad geometry sources', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-block-parity',
      processCount: 2,
      rowCount: 12,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-block-parity',
      ...fixture.materializationInputs,
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[1];
    if (processRef == null) {
      throw new Error('Expected a second synthetic process ref.');
    }
    const spanRefs = Array.from(graph.iterateVisibleSpanRefsByProcess(processRef));
    const spanTable = graph.chunks.find(
      (chunk) => chunk.processId === graph.processIdsByIndex[1],
    )?.spanTable;
    const processRefColumn = spanTable?.getChild('process_ref');
    const threadRefColumn = spanTable?.getChild('thread_ref');
    const statusCodeColumn = spanTable?.getChild('status_code');
    const startTimeMsColumn = spanTable?.getChild('start_time_ms');
    const endTimeMsColumn = spanTable?.getChild('end_time_ms');
    if (
      !processRefColumn ||
      !threadRefColumn ||
      !statusCodeColumn ||
      !startTimeMsColumn ||
      !endTimeMsColumn
    ) {
      throw new Error('Expected canonical fixed-width span columns.');
    }
    const processRefGetSpy = vi.spyOn(processRefColumn, 'get');
    const threadRefGetSpy = vi.spyOn(threadRefColumn, 'get');
    const statusCodeGetSpy = vi.spyOn(statusCodeColumn, 'get');
    const startTimeMsGetSpy = vi.spyOn(startTimeMsColumn, 'get');
    const endTimeMsGetSpy = vi.spyOn(endTimeMsColumn, 'get');
    const geometrySourceSpy = vi.spyOn(graph, 'getSpanGeometrySource');
    const startTimeSpy = vi.spyOn(graph, 'getSpanStartTimeMs');
    const endTimeSpy = vi.spyOn(graph, 'getSpanEndTimeMs');

    const arrowNativeData = buildTraceDeckBinaryBlockData({
      spans: spanRefs,
      processName: graph.processes[1]?.name ?? '',
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(geometrySourceSpy).not.toHaveBeenCalled();
    expect(startTimeSpy).not.toHaveBeenCalled();
    expect(endTimeSpy).not.toHaveBeenCalled();
    expect(processRefGetSpy).not.toHaveBeenCalled();
    expect(threadRefGetSpy).not.toHaveBeenCalled();
    expect(statusCodeGetSpy).not.toHaveBeenCalled();
    expect(startTimeMsGetSpy).not.toHaveBeenCalled();
    expect(endTimeMsGetSpy).not.toHaveBeenCalled();

    const activeFilterSpy = vi.spyOn(graph, 'hasActiveSpanFilter').mockReturnValue(true);
    const genericData = buildTraceDeckBinaryBlockData({
      spans: spanRefs,
      processName: graph.processes[1]?.name ?? '',
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    expect(geometrySourceSpy).toHaveBeenCalled();
    expect(startTimeSpy).toHaveBeenCalled();
    expect(endTimeSpy).toHaveBeenCalled();
    expect(getBinaryAttributeValues(arrowNativeData, 'getPosition')).toEqual(
      getBinaryAttributeValues(genericData, 'getPosition'),
    );
    expect(getBinaryAttributeValues(arrowNativeData, 'getSize')).toEqual(
      getBinaryAttributeValues(genericData, 'getSize'),
    );
    expect(getBinaryAttributeValues(arrowNativeData, 'getFillColor')).toEqual(
      getBinaryAttributeValues(genericData, 'getFillColor'),
    );
    expect(getBinaryAttributeValues(arrowNativeData, 'getLineColor')).toEqual(
      getBinaryAttributeValues(genericData, 'getLineColor'),
    );
    activeFilterSpy.mockRestore();
    processRefGetSpy.mockRestore();
    threadRefGetSpy.mockRestore();
    statusCodeGetSpy.mockRestore();
    startTimeMsGetSpy.mockRestore();
    endTimeMsGetSpy.mockRestore();
    geometrySourceSpy.mockRestore();
    startTimeSpy.mockRestore();
    endTimeSpy.mockRestore();
  });

  it('hoists only exact built-in process colors across layout label overrides', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-process-color-hoist',
      processCount: 1,
      rowCount: 6,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-process-color-hoist',
      ...fixture.materializationInputs,
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[0];
    const processName = graph.processes[0]?.name;
    if (processRef == null || processName == null) {
      throw new Error('Expected one synthetic process row.');
    }
    const spanRefs = Array.from(graph.iterateVisibleSpanRefsByProcess(processRef));
    const labeledLayout = {
      ...layout,
      renderRows: layout.renderRows.map((row) => ({ ...row, name: 'Overridden Row Label' })),
    };
    const rankNameSpy = vi.spyOn(graph, 'getSpanRankName');

    const preparedRows = buildTracePreparedProcessRows({
      graph,
      layout: labeledLayout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeDependencies: false,
      includeOverflowLabels: false,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
    });
    const builtInData = preparedRows[0]?.binaryBlockData;
    if (!builtInData) {
      throw new Error('Expected built-in process binary block data.');
    }
    expect(labeledLayout.renderRows[0]?.name).toBe('Overridden Row Label');
    expect(labeledLayout.renderRows[0]?.name).not.toBe(processName);
    expect(rankNameSpy).not.toHaveBeenCalled();

    rankNameSpy.mockClear();
    const customProcessScheme = {
      ...PROCESS_TRACE_COLOR_SCHEME,
      id: 'custom-process-name',
    } satisfies TraceColorScheme;
    const customData = buildTraceDeckBinaryBlockData({
      spans: spanRefs,
      processName,
      traceLayout: labeledLayout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: customProcessScheme,
    });

    expect(rankNameSpy).toHaveBeenCalledTimes(spanRefs.length);
    expect(getBinaryAttributeValues(builtInData, 'getFillColor')).toEqual(
      getBinaryAttributeValues(customData, 'getFillColor'),
    );
    expect(getBinaryAttributeValues(builtInData, 'getLineColor')).toEqual(
      getBinaryAttributeValues(customData, 'getLineColor'),
    );

    const fadedSettings = {
      ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
      showPathsOnly: true,
      minSpanTimeMs: 2,
    } satisfies TraceVisSettings;
    const highlightedSpanRefs = new Set([spanRefs.at(0)!]);
    const fadedBuiltInData = buildTraceDeckBinaryBlockData({
      spans: spanRefs,
      processName,
      traceLayout: labeledLayout,
      settings: fadedSettings,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      highlightedSpanRefs,
    });
    const fadedCustomData = buildTraceDeckBinaryBlockData({
      spans: spanRefs,
      processName,
      traceLayout: labeledLayout,
      settings: fadedSettings,
      colorScheme: customProcessScheme,
      highlightedSpanRefs,
    });

    expect(getBinaryAttributeValues(fadedBuiltInData, 'getFillColor')).toEqual(
      getBinaryAttributeValues(fadedCustomData, 'getFillColor'),
    );
    expect(getBinaryAttributeValues(fadedBuiltInData, 'getLineColor')).toEqual(
      getBinaryAttributeValues(fadedCustomData, 'getLineColor'),
    );
    rankNameSpy.mockRestore();
  });

  it('borrows primary block numeric buffers across Arrow record batches', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-block-fixed-width-batches',
      processCount: 1,
      rowCount: 8,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-block-fixed-width-batches',
      ...fixture.materializationInputs,
    });
    const processId = traceDataset.ownerRefSnapshot.processIdsByIndex[0];
    const chunk = traceDataset.chunks[0];
    if (!processId || !chunk) {
      throw new Error('Expected one synthetic process chunk.');
    }
    const splitRowIndex = Math.floor(chunk.spanTable.numRows / 2);
    const splitSpanTable = chunk.spanTable
      .slice(0, splitRowIndex)
      .concat(chunk.spanTable.slice(splitRowIndex)) as typeof chunk.spanTable;
    const layout = buildTraceLayout({
      traceGraph: createRawTestTraceGraph({
        ...traceDataset,
        chunks: traceDataset.chunks.map((candidate) =>
          candidate === chunk ? { ...candidate, spanTable: splitSpanTable } : candidate,
        ),
        processSpanTableMap: {
          ...traceDataset.processSpanTableMap,
          [processId]: splitSpanTable,
        },
      }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[0];
    const processRefColumn = splitSpanTable.getChild('process_ref');
    const threadRefColumn = splitSpanTable.getChild('thread_ref');
    const statusCodeColumn = splitSpanTable.getChild('status_code');
    const startTimeMsColumn = splitSpanTable.getChild('start_time_ms');
    const endTimeMsColumn = splitSpanTable.getChild('end_time_ms');
    if (
      processRef == null ||
      !processRefColumn ||
      !threadRefColumn ||
      !statusCodeColumn ||
      !startTimeMsColumn ||
      !endTimeMsColumn
    ) {
      throw new Error('Expected canonical fixed-width span columns.');
    }
    const processRefGetSpy = vi.spyOn(processRefColumn, 'get');
    const threadRefGetSpy = vi.spyOn(threadRefColumn, 'get');
    const statusCodeGetSpy = vi.spyOn(statusCodeColumn, 'get');
    const startTimeMsGetSpy = vi.spyOn(startTimeMsColumn, 'get');
    const endTimeMsGetSpy = vi.spyOn(endTimeMsColumn, 'get');

    buildTraceDeckBinaryBlockData({
      spans: Array.from(graph.iterateVisibleSpanRefsByProcess(processRef)),
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    expect(processRefColumn.data).toHaveLength(2);
    expect(threadRefColumn.data).toHaveLength(2);
    expect(statusCodeColumn.data).toHaveLength(2);
    expect(startTimeMsColumn.data).toHaveLength(2);
    expect(endTimeMsColumn.data).toHaveLength(2);
    expect(processRefGetSpy).not.toHaveBeenCalled();
    expect(threadRefGetSpy).not.toHaveBeenCalled();
    expect(statusCodeGetSpy).not.toHaveBeenCalled();
    expect(startTimeMsGetSpy).not.toHaveBeenCalled();
    expect(endTimeMsGetSpy).not.toHaveBeenCalled();
    processRefGetSpy.mockRestore();
    threadRefGetSpy.mockRestore();
    statusCodeGetSpy.mockRestore();
    startTimeMsGetSpy.mockRestore();
    endTimeMsGetSpy.mockRestore();
  });

  it('does not invoke custom block color hooks twice after a malformed late Arrow row', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-block-late-fallback',
      processCount: 1,
      rowCount: 4,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-block-late-fallback',
      ...fixture.materializationInputs,
    });
    const chunk = traceDataset.chunks[0];
    if (!chunk) {
      throw new Error('Expected one synthetic chunk.');
    }
    replaceArrowTraceSpanRefColumns({
      sourceTable: chunk.spanTable,
      processRef: Array(chunk.spanTable.numRows).fill(encodeProcessRef(0)),
      threadRef: Array.from({ length: chunk.spanTable.numRows }, (_, rowIndex) =>
        rowIndex === chunk.spanTable.numRows - 1 ? null : encodeProcessThreadRef(0, 0),
      ),
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[0];
    if (processRef == null) {
      throw new Error('Expected one synthetic process ref.');
    }
    const spanRefs = Array.from(graph.iterateVisibleSpanRefsByProcess(processRef));
    const getSpanStyleForRef = vi.fn(() => ({
      spanFillColor: [12, 34, 56, 255] as TraceDeckColor,
      spanBorderColor: [78, 90, 12, 255] as TraceDeckColor,
    }));
    const colorScheme = {
      id: 'late-row-fallback-count',
      name: 'Late Row Fallback Count',
      getSpanStyleForRef,
    } satisfies TraceColorScheme;

    buildTraceDeckBinaryBlockData({
      spans: spanRefs,
      processName: graph.processes[0]?.name ?? '',
      traceLayout: layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme,
    });

    expect(getSpanStyleForRef).toHaveBeenCalledTimes(spanRefs.length);
  });

  it('keeps block colors when Arrow-bound geometry hides a generated thread row', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-arrow-hidden-block-colors',
      processCount: 1,
      rowCount: 4,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-arrow-hidden-block-colors',
      ...fixture.materializationInputs,
    });
    const layout = buildTraceLayout({
      traceGraph: new TraceGraph({ traceDataset, traceStore: fixture.traceStore }),
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const graph = layout.traceGraph;
    const processRef = graph.getProcessRefs()[0];
    const threadRef = graph.getThreadRefs()[0];
    const threadLayout = threadRef == null ? null : layout.threadLayoutMapByRef.get(threadRef);
    if (processRef == null || threadRef == null || threadLayout == null) {
      throw new Error('Expected one synthetic process and thread layout.');
    }
    const hiddenThreadLayoutMapByRef = new Map(layout.threadLayoutMapByRef);
    hiddenThreadLayoutMapByRef.set(threadRef, { ...threadLayout, visible: false });

    const data = buildTraceDeckBinaryBlockData({
      spans: Array.from(graph.iterateVisibleSpanRefsByProcess(processRef)),
      processName: graph.processes[0]?.name ?? '',
      traceLayout: {
        ...layout,
        threadLayoutMapByRef: hiddenThreadLayoutMapByRef,
      },
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    expect(getBinaryAttributeValues(data, 'getPosition')).toEqual(
      Array(data.data.length * 3).fill(0),
    );
    expect(getBinaryAttributeValues(data, 'getSize')).toEqual(Array(data.data.length * 2).fill(0));
    expect(getBinaryAttributeValues(data, 'getFillColor')).not.toEqual(
      Array(data.data.length * 4).fill(0),
    );
    expect(getBinaryAttributeValues(data, 'getLineColor')).not.toEqual(
      Array(data.data.length * 4).fill(0),
    );
  });
});

describe('prepared process and thread hover statistics', () => {
  it('retains unchanged owner summaries while rebuilding only invalidated process owners', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-incremental-owner-hover',
      processCount: 2,
      rowCount: 24,
      threadsPerProcess: 2,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-incremental-owner-hover',
      ...fixture.materializationInputs,
    });
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const params = {
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    };
    const previousScene = buildTracePreparedGraphScenes(params)[0];
    const [unchangedProcessRef, changedProcessRef] = graph.getProcessRefs();
    if (!previousScene || unchangedProcessRef == null || changedProcessRef == null) {
      throw new Error('Expected two prepared synthetic process owners.');
    }

    const nextScene = buildTracePreparedGraphScenes({
      ...params,
      previousScenes: [previousScene],
      changedProcessRefsByGraph: [new Set([changedProcessRef])],
    })[0];

    expect(nextScene?.ownerHoverStats?.byProcessRef.get(unchangedProcessRef)).toBe(
      previousScene.ownerHoverStats?.byProcessRef.get(unchangedProcessRef),
    );
    expect(nextScene?.ownerHoverStats?.byProcessRef.get(changedProcessRef)).not.toBe(
      previousScene.ownerHoverStats?.byProcessRef.get(changedProcessRef),
    );
    for (const threadRef of graph.getThreadRefs()) {
      const previous = previousScene.ownerHoverStats?.byThreadRef.get(threadRef);
      const current = nextScene?.ownerHoverStats?.byThreadRef.get(threadRef);
      if (previousScene.rows[0]?.row.threadRefs.includes(threadRef)) {
        expect(current).toBe(previous);
      } else {
        expect(current).not.toBe(previous);
      }
    }
  });

  it.each(['separate-threads', 'combine-threads'] as const)(
    'prepares full owner statistics even when deeper lanes are hidden (%s)',
    (trackAggregationMode) => {
      const componentNames = new Map([
        ['api-one', 'api'],
        ['api-two', 'api'],
        ['api-three', 'api'],
        ['cache-one', 'cache'],
        ['cache-two', 'cache'],
        ['queue-one', 'queue'],
        ['zeta-one', 'zeta'],
      ]);
      const spans = Array.from(componentNames.keys(), (spanId, index) => {
        const span = createBlock(spanId);
        const durationMs = spanId === 'queue-one' ? 42 : index + 1;
        span.name = `operation-${spanId}`;
        span.timings.test = {
          status: 'finished',
          startTimeMs: 0,
          endTimeMs: durationMs,
          durationMs,
          durationMsAsString: `${durationMs}ms`,
        };
        return span;
      });
      const graph = createRuntimeTraceGraph(createGraphWithBlocks(spans, []));
      vi.spyOn(graph, 'hasSpanAttribute').mockReturnValue(true);
      vi.spyOn(graph, 'getSpanAttribute').mockImplementation((spanRef: SpanRef) => {
        const spanId = graph.getSpanId(spanRef);
        return spanId == null ? undefined : componentNames.get(spanId);
      });
      const settings = {
        ...TRACE_PREPARED_SCENE_TEST_SETTINGS,
        trackAggregationMode,
        maxVisibleLanesPerThread: 2,
        maxVisibleLanesUnlimited: false,
      } satisfies TraceVisSettings;
      const layout = buildTraceLayout({ traceGraph: graph, settings });
      const scene = buildTracePreparedGraphScenes({
        sourceTraceGraphs: [graph],
        traceLayouts: [layout],
        settings,
        colorScheme: PROCESS_TRACE_COLOR_SCHEME,
        showCollapsedActivitySummary: false,
        getTraceModelMatrixForGraph: () => undefined,
      })[0];
      const processRef = graph.getProcessRefs()[0]!;
      const threadRef = graph.getThreadRefs()[0]!;
      const longestSpanRef = graph.getSpanRefById('queue-one' as TraceSpanId)!;
      const expectedStats = {
        processName: graph.getProcessSourceByRef(processRef)?.name,
        laneCount: 7,
        spanCount: 7,
        topComponents: [
          { name: 'api', spanCount: 3 },
          { name: 'cache', spanCount: 2 },
          { name: 'queue', spanCount: 1 },
        ],
        longestSpan: {
          spanRef: longestSpanRef,
          name: 'operation-queue-one',
          durationMs: 42,
        },
      };

      expect(layout.threadLayoutMapByRef.get(threadRef)?.lanes?.assignedLaneCount).toBe(7);
      expect(scene?.ownerHoverStats?.byProcessRef.get(processRef)).toEqual(expectedStats);
      expect(scene?.ownerHoverStats?.byThreadRef.get(threadRef)).toEqual(expectedStats);
    },
  );

  it('isolates process summaries and falls back to span names without a component column', () => {
    const firstSpan = createBlockForProcess({
      spanId: 'first-span',
      processId: 'rank-first',
      threadId: 'thread-first',
      name: 'first-operation',
      endTimeMs: 4,
    });
    const secondSpan = createBlockForProcess({
      spanId: 'second-span',
      processId: 'rank-second',
      threadId: 'thread-second',
      name: 'second-operation',
      endTimeMs: 9,
    });
    const graph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-first',
            rankNum: 0,
            threadId: 'thread-first',
            spans: [firstSpan],
          }),
          createProcess({
            processId: 'rank-second',
            rankNum: 1,
            threadId: 'thread-second',
            spans: [secondSpan],
          }),
        ],
        [],
        { name: 'prepared-owner-hover-process-isolation' },
      ),
    );
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];
    const [firstProcessRef, secondProcessRef] = graph.getProcessRefs();

    expect(scene?.ownerHoverStats?.byProcessRef.get(firstProcessRef!)).toMatchObject({
      laneCount: 1,
      spanCount: 1,
      topComponents: [{ name: 'first-operation', spanCount: 1 }],
      longestSpan: { name: 'first-operation', durationMs: 4 },
    });
    expect(scene?.ownerHoverStats?.byProcessRef.get(secondProcessRef!)).toMatchObject({
      laneCount: 1,
      spanCount: 1,
      topComponents: [{ name: 'second-operation', spanCount: 1 }],
      longestSpan: { name: 'second-operation', durationMs: 9 },
    });
  });

  it('keeps separate thread lane counts, component counts, and longest spans isolated', () => {
    const processId = 'rank-with-threads';
    const firstThreadId = 'thread-first';
    const secondThreadId = 'thread-second';
    const spans = [
      createBlockForProcess({
        spanId: 'first-shared-one',
        processId,
        threadId: firstThreadId,
        name: 'shared',
        endTimeMs: 3,
      }),
      createBlockForProcess({
        spanId: 'first-shared-two',
        processId,
        threadId: firstThreadId,
        name: 'shared',
        endTimeMs: 7,
      }),
      createBlockForProcess({
        spanId: 'first-worker',
        processId,
        threadId: firstThreadId,
        name: 'worker',
        endTimeMs: 4,
      }),
      createBlockForProcess({
        spanId: 'second-shared',
        processId,
        threadId: secondThreadId,
        name: 'shared',
        endTimeMs: 5,
      }),
      createBlockForProcess({
        spanId: 'second-worker',
        processId,
        threadId: secondThreadId,
        name: 'worker',
        endTimeMs: 11,
      }),
    ];
    const sourceProcess = createProcess({
      processId,
      rankNum: 0,
      threadId: firstThreadId,
      spans,
    });
    const secondThread = {
      type: 'trace-thread',
      name: secondThreadId,
      threadId: secondThreadId as TraceThreadId,
      processId,
    } satisfies TraceThread;
    const process = {
      ...sourceProcess,
      threads: [...sourceProcess.threads, secondThread],
      threadMap: { ...sourceProcess.threadMap, [secondThreadId]: secondThread },
    };
    const graph = createRuntimeTraceGraph(
      buildJSONTrace([process], [], { name: 'prepared-owner-hover-thread-isolation' }),
    );
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });
    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];
    const [firstThreadRef, secondThreadRef] = graph.getThreadRefs();

    expect(scene?.ownerHoverStats?.byProcessRef.get(graph.getProcessRefs()[0]!)).toMatchObject({
      laneCount: 5,
      spanCount: 5,
      topComponents: [
        { name: 'shared', spanCount: 3 },
        { name: 'worker', spanCount: 2 },
      ],
      longestSpan: { name: 'worker', durationMs: 11 },
    });
    expect(scene?.ownerHoverStats?.byThreadRef.get(firstThreadRef!)).toMatchObject({
      laneCount: 3,
      spanCount: 3,
      topComponents: [
        { name: 'shared', spanCount: 2 },
        { name: 'worker', spanCount: 1 },
      ],
      longestSpan: { name: 'shared', durationMs: 7 },
    });
    expect(scene?.ownerHoverStats?.byThreadRef.get(secondThreadRef!)).toMatchObject({
      laneCount: 2,
      spanCount: 2,
      topComponents: [
        { name: 'shared', spanCount: 1 },
        { name: 'worker', spanCount: 1 },
      ],
      longestSpan: { name: 'worker', durationMs: 11 },
    });
  });
});

describe('prepared graph scene lookup and collapsed activity', () => {
  it('attaches topology groups only to their representative process rows', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-sparse-topology-groups',
      processCount: 3,
      rowCount: 12,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-sparse-topology-groups',
      ...fixture.materializationInputs,
    });
    const unfilteredGraph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const processRefs = unfilteredGraph.getProcessRefs();
    const firstProcessRef = processRefs[0];
    const secondProcessRef = processRefs[1];
    const thirdProcessRef = processRefs[2];
    const firstRepresentative =
      firstProcessRef == null
        ? undefined
        : Array.from(unfilteredGraph.iterateVisibleSpanRefsByProcess(firstProcessRef))[0];
    const thirdRepresentative =
      thirdProcessRef == null
        ? undefined
        : Array.from(unfilteredGraph.iterateVisibleSpanRefsByProcess(thirdProcessRef))[0];
    if (
      firstProcessRef == null ||
      secondProcessRef == null ||
      thirdProcessRef == null ||
      firstRepresentative == null ||
      thirdRepresentative == null
    ) {
      throw new Error('Expected three synthetic process rows and two representative spans.');
    }
    const topologySpanGroups = [
      {
        representativeSpanRef: firstRepresentative,
        representedSpanCount: 3,
        isExpanded: false,
      },
      {
        representativeSpanRef: thirdRepresentative,
        representedSpanCount: 5,
        isExpanded: true,
      },
    ];
    const snapshot = {
      ...buildTraceViewSnapshot(traceDataset),
      topologySpanGroups,
    };
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore }, snapshot);
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeDependencies: false,
      includeOverflowLabels: false,
    });
    const scene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts: [layout],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: false,
      getTraceModelMatrixForGraph: () => undefined,
    })[0];
    const rowsByProcessRef = new Map(rows.map((row) => [row.row.processRef, row] as const));

    expect(scene?.topologySpanGroupByRepresentativeSpanRef?.size).toBe(2);
    expect(scene?.topologySpanGroupByRepresentativeSpanRef?.get(firstRepresentative)).toBe(
      topologySpanGroups[0],
    );
    expect(scene?.topologySpanGroupByRepresentativeSpanRef?.get(thirdRepresentative)).toBe(
      topologySpanGroups[1],
    );
    expect(rowsByProcessRef.get(firstProcessRef)?.topologySpanGroups).toEqual([
      topologySpanGroups[0],
    ]);
    expect(rowsByProcessRef.get(firstProcessRef)?.topologySpanGroups?.[0]).toBe(
      topologySpanGroups[0],
    );
    expect(rowsByProcessRef.get(secondProcessRef)).not.toHaveProperty('topologySpanGroups');
    expect(rowsByProcessRef.get(thirdProcessRef)?.topologySpanGroups).toEqual([
      topologySpanGroups[1],
    ]);
    expect(rowsByProcessRef.get(thirdProcessRef)?.topologySpanGroups?.[0]).toBe(
      topologySpanGroups[1],
    );
  });

  it('omits topology group data from prepared rows that do not include spans', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-topology-groups-without-spans',
      processCount: 1,
      rowCount: 4,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-topology-groups-without-spans',
      ...fixture.materializationInputs,
    });
    const unfilteredGraph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const processRef = unfilteredGraph.getProcessRefs()[0];
    const representativeSpanRef =
      processRef == null
        ? undefined
        : Array.from(unfilteredGraph.iterateVisibleSpanRefsByProcess(processRef))[0];
    if (representativeSpanRef == null) {
      throw new Error('Expected a synthetic representative span.');
    }
    const snapshot = {
      ...buildTraceViewSnapshot(traceDataset),
      topologySpanGroups: [{ representativeSpanRef, representedSpanCount: 4, isExpanded: true }],
    };
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore }, snapshot);
    const layout = buildTraceLayout({
      traceGraph: graph,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
    });

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      includeSpans: false,
      includeDependencies: false,
      includeOverflowLabels: false,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('topologySpanGroups');
  });

  it('uses indexed minimap process layouts while preserving missing-row suppression', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-minimap-indexed-process-layout',
      processCount: 1,
      rowCount: 4,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-minimap-indexed-process-layout',
      ...fixture.materializationInputs,
    });
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const layout = buildTraceLayouts({
      traceGraphs: [graph],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      buildMinimapLayouts: true,
    })[0];
    const minimapLayout = layout?.minimapLayout?.traceLayout;
    const processRef = graph.getProcessRefs()[0];
    const spanRef =
      processRef == null
        ? undefined
        : Array.from(graph.iterateVisibleSpanRefsByProcess(processRef))[0];
    if (!minimapLayout || processRef == null || spanRef == null) {
      throw new Error('Expected one indexed minimap process row and span.');
    }
    const renderRows = [...minimapLayout.renderRows];
    const renderRowsFindSpy = vi.spyOn(renderRows, 'find');

    const indicators = buildTracePreparedMinimapSpanIndicators({
      graph,
      layout: { ...minimapLayout, renderRows },
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      selectedSpanRefs: [spanRef],
    });

    expect(indicators).toHaveLength(1);
    expect(renderRowsFindSpy).not.toHaveBeenCalled();
    renderRowsFindSpy.mockRestore();
    expect(
      buildTracePreparedMinimapSpanIndicators({
        graph,
        layout: { ...minimapLayout, processLayoutMapByRef: new Map() },
        settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
        colorScheme: PROCESS_TRACE_COLOR_SCHEME,
        selectedSpanRefs: [spanRef],
      }),
    ).toEqual([]);
  });

  it('prepares foreground activity only for collapsed rows while keeping minimap rows populated', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-collapsed-foreground-activity',
      processCount: 2,
      rowCount: 8,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-collapsed-foreground-activity',
      ...fixture.materializationInputs,
    });
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const collapsedProcessRef = graph.getProcessRefs()[0];
    const expandedProcessRef = graph.getProcessRefs()[1];
    if (collapsedProcessRef == null || expandedProcessRef == null) {
      throw new Error('Expected two synthetic process refs.');
    }
    const emptyThreadRefSet = new Set(graph.getThreadRefs().slice(0, 0));
    const traceLayouts = buildTraceLayouts({
      traceGraphs: [graph],
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      collapseState: {
        graphs: [
          {
            collapsedProcessRefs: new Set([collapsedProcessRef]),
            collapsedThreadRefs: emptyThreadRefSet,
            expandedThreadRefs: emptyThreadRefSet,
          },
        ],
      },
      buildMinimapLayouts: true,
    });

    const foregroundScene = buildTracePreparedGraphScenes({
      sourceTraceGraphs: [graph],
      traceLayouts,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      showCollapsedActivitySummary: true,
      collapsedActivityAggregation: 'icicle',
      getTraceModelMatrixForGraph: () => undefined,
    })[0];
    const overviewScene = buildTracePreparedOverviewGraphScenes({
      isOverviewEnabled: true,
      sourceTraceGraphs: [graph],
      traceLayouts,
      settings: TRACE_PREPARED_SCENE_TEST_SETTINGS,
      colorScheme: PROCESS_TRACE_COLOR_SCHEME,
      collapsedActivityAggregation: 'icicle',
      getTraceModelMatrixForGraph: () => undefined,
    })[0];
    if (!foregroundScene || !overviewScene) {
      throw new Error('Expected foreground and minimap prepared scenes.');
    }
    const foregroundRowsByRef = new Map(
      foregroundScene.rows.map((row) => [row.row.processRef, row] as const),
    );

    expect(
      foregroundRowsByRef.get(collapsedProcessRef)?.collapsedActivityIntervals.length,
    ).toBeGreaterThan(0);
    expect(foregroundRowsByRef.get(expandedProcessRef)?.collapsedActivityIntervals).toEqual([]);
    expect(foregroundScene.collapsedActivityData?.data.length).toBeGreaterThan(0);
    for (const rowIndex of foregroundScene.collapsedActivityData!.processRowIndices) {
      expect(foregroundScene.collapsedActivityData!.processRows[rowIndex]?.processRef).toBe(
        collapsedProcessRef,
      );
    }
    expect(overviewScene.collapsedActivityData).toBeUndefined();
    expect(overviewScene.rows).toHaveLength(2);
    expect(overviewScene.rows.every((row) => row.collapsedActivityIntervals.length > 0)).toBe(true);
  });
});

describe('estimatePreparedLayoutInputsSize', () => {
  it('counts shared activity positions and colors once across both directions', () => {
    const positions = new Float64Array(6);
    const sizes = new Float32Array(4);
    const upSizes = new Float32Array(4);
    const colors = new Uint8Array(8);
    const processRowIndices = new Uint32Array(2);
    const data = {
      length: 2,
      attributes: {
        getPosition: { value: positions, size: 3 as const },
        getSize: { value: sizes, size: 2 as const },
        getFillColor: { value: colors, size: 4 as const },
      },
    };
    const activity: TraceDeckBinaryCollapsedActivityData = {
      data,
      upData: {
        ...data,
        attributes: { ...data.attributes, getSize: { value: upSizes, size: 2 } },
      },
      processRows: [],
      processRowIndices,
      bounds: null,
      upBounds: null,
      canBatchDownward: true,
      canBatchUpward: true,
    };
    const scene: TracePreparedGraphScene = {
      layout: {} as TracePreparedGraphScene['layout'],
      rows: [],
      processRowActions: [],
      laneFoldToolbarRows: [],
      crossProcessDependencyRefs: [],
      minimapSpanIndicators: [],
      collapsedActivityData: activity,
    };
    const buffers = [positions, sizes, upSizes, colors, processRowIndices].map(
      (values) => values.buffer,
    );
    const first = estimatePreparedLayoutInputsSize([scene], {
      seenBuffers: new WeakSet(),
      seenObjects: new WeakSet(),
    });
    const alreadyCounted = estimatePreparedLayoutInputsSize([scene], {
      seenBuffers: new WeakSet(buffers),
      seenObjects: new WeakSet(),
    });
    expect(first - alreadyCounted).toBe(
      buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0),
    );
  });

  it('charges dense dependency sources by descriptor instead of canonical row count', () => {
    const denseDependencyRefs = buildTraceDenseSameProcessDependencyRefSource(0, 10_000);
    const arrayDependencyRefs = Array.from(denseDependencyRefs);
    const estimate = (dependencies: TraceSameProcessDependencyRefSource) =>
      estimatePreparedLayoutInputsSize(
        [
          {
            layout: {} as TracePreparedGraphScene['layout'],
            rows: [
              {
                row: {} as never,
                binaryDependencyLineData: {
                  data: { length: dependencies.length, attributes: {} },
                  dependencies,
                },
                collapsedActivityIntervals: [],
                overflowLabels: [],
              },
            ],
            processRowActions: [],
            laneFoldToolbarRows: [],
            crossProcessDependencyRefs: [],
            minimapSpanIndicators: [],
          },
        ],
        {
          seenBuffers: new WeakSet<ArrayBufferLike>(),
          seenObjects: new WeakSet<object>(),
        },
      );

    expect(estimate(arrayDependencyRefs) - estimate(denseDependencyRefs)).toBeGreaterThan(79_000);
  });

  it('charges packed refs retained by bounded dependency render sources', () => {
    const values = Float64Array.from({ length: 1_000 }, (_, index) =>
      encodeCrossProcessDependencyRef(index),
    );
    const buildSource = (
      materializedRefs?: Float64Array,
    ): TraceCrossProcessDependencyRefSource => ({
      length: values.length,
      ...(materializedRefs ? { materializedRefs } : {}),
      at: (index) =>
        Number.isSafeInteger(index) && index >= 0 && index < values.length
          ? encodeCrossProcessDependencyRef(index)
          : undefined,
      *[Symbol.iterator]() {
        for (let index = 0; index < values.length; index += 1) {
          yield encodeCrossProcessDependencyRef(index);
        }
      },
    });
    const estimate = (crossProcessDependencyRefs: TraceCrossProcessDependencyRefSource) =>
      estimatePreparedLayoutInputsSize(
        [
          {
            layout: {} as TracePreparedGraphScene['layout'],
            rows: [],
            processRowActions: [],
            laneFoldToolbarRows: [],
            crossProcessDependencyRefs,
            minimapSpanIndicators: [],
          },
        ],
        {
          seenBuffers: new WeakSet<ArrayBufferLike>(),
          seenObjects: new WeakSet<object>(),
        },
      );

    expect(estimate(buildSource(values)) - estimate(buildSource())).toBe(values.byteLength);
  });
});

/**
 * Builds canonical dense dependency rows whose endpoint refs target synthetic chunk zero.
 *
 * The optional malformed source row keeps nullable ref tests columnar without mutating an Arrow
 * table after construction.
 */
function buildDenseDependencyTableForRows(
  rowIndexes: readonly number[],
  malformedStartRowIndex?: number,
) {
  return buildArrowTraceSameProcessDependencyTableFromColumns({
    startSpanRef: rowIndexes.map((rowIndex) =>
      rowIndex === malformedStartRowIndex ? null : encodeSpanRef(0, rowIndex),
    ),
    endSpanRef: rowIndexes.map((rowIndex) => encodeSpanRef(0, rowIndex + 1)),
    waitMode: rowIndexes.map(() => 'end-to-start' as const),
    bidirectional: rowIndexes.map(() => false),
    waitTimeMs: rowIndexes.map(() => 0),
    keywords: rowIndexes.map(() => []),
    hasParentKeyword: rowIndexes.map(() => false),
  });
}

/**
 * Builds one synthetic finished span table with independent offset-zero Arrow batches.
 *
 * Concatenating separately built tables exercises trusted endpoint batch transitions without
 * sliced-vector offsets forcing the intended null-free fast path back to checked reads.
 */
function buildSplitFinishedSyntheticSpanTable(
  rowCount: number,
  splitRowIndex: number,
): ReturnType<typeof buildArrowTraceSpanTableFromColumns> {
  const firstBatch = buildFinishedSyntheticSpanTableBatch(0, splitRowIndex);
  const secondBatch = buildFinishedSyntheticSpanTableBatch(splitRowIndex, rowCount - splitRowIndex);
  return firstBatch.concat(secondBatch) as ReturnType<typeof buildArrowTraceSpanTableFromColumns>;
}

/** Builds one offset-zero synthetic finished span batch for dependency endpoint parity tests. */
function buildFinishedSyntheticSpanTableBatch(
  rowStart: number,
  rowCount: number,
): ReturnType<typeof buildArrowTraceSpanTableFromColumns> {
  const rowIndexes = Array.from({ length: rowCount }, (_, rowOffset) => rowStart + rowOffset);
  return buildArrowTraceSpanTableFromColumns({
    process_ref: Array(rowCount).fill(encodeProcessRef(0)),
    thread_ref: Array(rowCount).fill(encodeProcessThreadRef(0, 0)),
    span_id: rowIndexes.map((rowIndex) => 'synthetic-span-' + rowIndex),
    external_span_id: rowIndexes.map((rowIndex) => 'synthetic-span-' + rowIndex),
    thread_id: Array(rowCount).fill('synthetic-process-0:thread:0'),
    name: Array(rowCount).fill('synthetic-work'),
    primary_timing_key: Array(rowCount).fill('primary'),
    status: Array(rowCount).fill('finished'),
    start_time_ms: rowIndexes.map((rowIndex) => rowIndex + 1),
    end_time_ms: rowIndexes.map((rowIndex) => rowIndex + 2),
    duration_ms: Array(rowCount).fill(1),
  });
}

/** Returns one binary dependency attribute as plain numbers for parity assertions. */
function getBinaryAttributeValues(
  data:
    | ReturnType<typeof buildTraceDeckBinaryBlockData>
    | ReturnType<typeof buildTraceDeckBinaryDependencyLineData>,
  attributeName: string,
): number[] {
  const attribute = data.data.attributes[attributeName];
  if (!attribute) {
    throw new Error('Expected binary dependency attribute ' + attributeName + '.');
  }
  return Array.from(attribute.value);
}

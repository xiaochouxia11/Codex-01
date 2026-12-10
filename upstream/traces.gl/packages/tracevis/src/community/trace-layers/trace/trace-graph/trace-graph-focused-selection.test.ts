import { describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import { getFocusedTraceSpanDependencySelection } from './trace-graph-focused-selection';
import { getTraceSpanDependencySelection } from './trace-graph-selection-utils';
import {
  createBlockForProcess,
  createCrossProcessDependency,
  createProcess,
  createRuntimeTraceGraph,
  createSameProcessDependency,
} from './trace-graph-test-fixtures';

import type { TraceGraph } from './trace-graph';
import type { TraceSpan, TraceSpanId } from './trace-types';

describe('getFocusedTraceSpanDependencySelection', () => {
  it('walks mixed cyclic chains with one scalar cross-edge scan and no graph-wide sources', () => {
    const traceGraph = createMixedFocusedDependencyGraph(96);
    const selectedSpanRef = traceGraph.getSpanRefById('selected-rank-b' as TraceSpanId)!;
    const expectedSelection = getTraceSpanDependencySelection({
      traceGraph,
      spanRef: selectedSpanRef,
      keywords: new Set(),
    });
    const crossProcessIteratorSpy = vi.spyOn(
      traceGraph,
      'iterateVisibleCrossProcessDependencyRefs',
    );
    const sameProcessIteratorSpy = vi.spyOn(
      traceGraph,
      'iterateVisibleSameProcessDependencyRefsByProcess',
    );
    const dependencySourceSpy = vi.spyOn(traceGraph, 'getDependencySource');
    const dependencyStartSpanSpy = vi.spyOn(traceGraph, 'getDependencyStartSpan');
    const dependencyEndSpanSpy = vi.spyOn(traceGraph, 'getDependencyEndSpan');

    const selection = getFocusedTraceSpanDependencySelection({
      traceGraph,
      spanRef: selectedSpanRef,
    });

    expect(selection).toEqual(expectedSelection);
    expect(selection.spanRefs.map((spanRef) => traceGraph.getSpanId(spanRef))).toEqual([
      'selected-rank-b',
      'parent-rank-a',
      'ancestor-rank-a',
      'child-rank-b',
      'child-rank-c',
      'grandchild-rank-c',
    ]);
    expect(crossProcessIteratorSpy).not.toHaveBeenCalled();
    expect(dependencyEndSpanSpy.mock.calls.length).toBeLessThan(50);
    expect(
      sameProcessIteratorSpy.mock.calls.map(
        ([processRef]) => traceGraph.getProcessSourceByRef(processRef)?.name,
      ),
    ).toEqual(['rank-b', 'rank-a']);
    expect(dependencySourceSpy).not.toHaveBeenCalled();
    expect(
      dependencyStartSpanSpy.mock.calls.some(([dependencyRef]) =>
        traceGraph.getDependencyId(dependencyRef)?.startsWith('unrelated-cross-'),
      ),
    ).toBe(false);

    vi.restoreAllMocks();
  });

  it('crosses filtered parent bridges without publishing hidden spans, DATA edges, or cycles', () => {
    const traceGraph = createFilteredParentBridgeGraph();
    const selectedSpanRef = traceGraph.getSpanRefById('client-selected' as TraceSpanId)!;
    const crossProcessIteratorSpy = vi.spyOn(
      traceGraph,
      'iterateVisibleCrossProcessDependencyRefs',
    );
    const sameProcessIteratorSpy = vi.spyOn(
      traceGraph,
      'iterateVisibleSameProcessDependencyRefsByProcess',
    );
    const visibleDirectionalDependencySpy = vi.spyOn(
      traceGraph,
      'getVisibleDirectionalDependencyRefSlice',
    );

    const selection = getFocusedTraceSpanDependencySelection({
      traceGraph,
      spanRef: selectedSpanRef,
      includeHiddenParentBridges: true,
    });

    expect(selection.spanRefs.map((spanRef) => traceGraph.getSpanId(spanRef))).toEqual([
      'client-selected',
      'visible-client-ancestor',
      'visible-daemon-child',
      'visible-worker-child',
      'visible-hierarchy-child',
    ]);
    expect(selection.parentSpanRefs.map((spanRef) => traceGraph.getSpanId(spanRef))).toEqual([
      'visible-client-ancestor',
    ]);
    expect(selection.childSpanRefs.map((spanRef) => traceGraph.getSpanId(spanRef))).toEqual([
      'visible-daemon-child',
      'visible-worker-child',
      'visible-hierarchy-child',
    ]);
    expect(selection.spanRefs.every((spanRef) => traceGraph.isSpanVisible(spanRef))).toBe(true);
    expect(
      [
        ...selection.visibleSameProcessDependencyRefs,
        ...selection.visibleCrossProcessDependencyRefs,
      ].every((dependencyRef) => traceGraph.isDependencyVisible(dependencyRef)),
    ).toBe(true);
    expect(crossProcessIteratorSpy).not.toHaveBeenCalled();
    expect(sameProcessIteratorSpy).not.toHaveBeenCalled();
    expect(
      visibleDirectionalDependencySpy.mock.calls.every(([, direction]) => direction === 'outgoing'),
    ).toBe(true);
    const focusedSpanRefSet = new Set(selection.spanRefs);
    const focusedVisibleParentDependencyRefs = selection.spanRefs.flatMap((currentSpanRef) =>
      traceGraph
        .getVisibleDirectionalDependencyRefSlice(
          currentSpanRef,
          'outgoing',
          Number.POSITIVE_INFINITY,
        )
        .dependencyRefs.filter(
          (dependencyRef) =>
            traceGraph.getDependencyIsParent(dependencyRef) &&
            focusedSpanRefSet.has(traceGraph.getDependencyEndSpan(dependencyRef)!),
        ),
    );
    expect([
      ...selection.visibleSameProcessDependencyRefs,
      ...selection.visibleCrossProcessDependencyRefs,
    ]).toEqual(expect.arrayContaining(focusedVisibleParentDependencyRefs));

    vi.restoreAllMocks();
  });
});

/** Builds a mixed-direction focus chain beside many unreachable cross-rank DATA edges. */
function createMixedFocusedDependencyGraph(unrelatedEdgeCount: number): TraceGraph {
  const createSpan = (spanId: string, processId: string): TraceSpan =>
    createBlockForProcess({
      spanId,
      processId,
      threadId: `thread-${processId}`,
    });
  const ancestorSpan = createSpan('ancestor-rank-a', 'rank-a');
  const parentSpan = createSpan('parent-rank-a', 'rank-a');
  const selectedSpan = createSpan('selected-rank-b', 'rank-b');
  const localChildSpan = createSpan('child-rank-b', 'rank-b');
  const remoteChildSpan = createSpan('child-rank-c', 'rank-c');
  const remoteGrandchildSpan = createSpan('grandchild-rank-c', 'rank-c');
  const unrelatedStartSpans = Array.from({ length: unrelatedEdgeCount }, (_, index) =>
    createSpan(`unrelated-start-${index}`, 'rank-unrelated-a'),
  );
  const unrelatedEndSpans = Array.from({ length: unrelatedEdgeCount }, (_, index) =>
    createSpan(`unrelated-end-${index}`, 'rank-unrelated-b'),
  );

  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-a',
          rankNum: 0,
          threadId: 'thread-rank-a',
          spans: [ancestorSpan, parentSpan],
          sameProcessDependencies: [
            createSameProcessDependency('ancestor-parent', ancestorSpan.spanId, parentSpan.spanId, [
              'DATA',
            ]),
          ],
        }),
        createProcess({
          processId: 'rank-b',
          rankNum: 1,
          threadId: 'thread-rank-b',
          spans: [selectedSpan, localChildSpan],
          sameProcessDependencies: [
            createSameProcessDependency(
              'selected-child',
              selectedSpan.spanId,
              localChildSpan.spanId,
              ['PARENT'],
            ),
          ],
        }),
        createProcess({
          processId: 'rank-c',
          rankNum: 2,
          threadId: 'thread-rank-c',
          spans: [remoteChildSpan, remoteGrandchildSpan],
          sameProcessDependencies: [
            createSameProcessDependency(
              'remote-child-grandchild',
              remoteChildSpan.spanId,
              remoteGrandchildSpan.spanId,
              ['DATA'],
            ),
            createSameProcessDependency(
              'remote-cycle',
              remoteGrandchildSpan.spanId,
              remoteChildSpan.spanId,
              ['DATA'],
            ),
          ],
        }),
        createProcess({
          processId: 'rank-unrelated-a',
          rankNum: 3,
          threadId: 'thread-rank-unrelated-a',
          spans: unrelatedStartSpans,
        }),
        createProcess({
          processId: 'rank-unrelated-b',
          rankNum: 4,
          threadId: 'thread-rank-unrelated-b',
          spans: unrelatedEndSpans,
        }),
      ],
      [
        createCrossProcessDependency(
          'parent-selected',
          'parent-selected-endpoint',
          parentSpan.spanId,
          selectedSpan.spanId,
          0,
          1,
          'cross',
          ['DATA'],
        ),
        createCrossProcessDependency(
          'local-child-remote-child',
          'local-child-remote-child-endpoint',
          localChildSpan.spanId,
          remoteChildSpan.spanId,
          1,
          2,
          'cross',
          ['DATA'],
        ),
        ...unrelatedStartSpans.map((startSpan, index) =>
          createCrossProcessDependency(
            `unrelated-cross-${index}`,
            `unrelated-cross-endpoint-${index}`,
            startSpan.spanId,
            unrelatedEndSpans[index]!.spanId,
            3,
            4,
            'cross',
            ['DATA'],
          ),
        ),
      ],
      { name: 'focus-local-dependency-selection' },
    ),
  );
}

/** Builds a cyclic cross-process parent tree stitched by spans hidden by a runtime filter. */
function createFilteredParentBridgeGraph(): TraceGraph {
  const createSpan = (spanId: string, processId: string): TraceSpan =>
    createBlockForProcess({
      spanId,
      processId,
      threadId: `thread-${processId}`,
    });
  const ancestorSpan = createSpan('visible-client-ancestor', 'rank-ancestor');
  const hiddenIncomingSpan = createSpan('hidden-runtime-incoming', 'rank-client');
  const selectedSpan = createSpan('client-selected', 'rank-client');
  const hiddenOutgoingClientSpan = createSpan('hidden-runtime-client', 'rank-client');
  const hiddenOutgoingDaemonSpan = createSpan('hidden-runtime-daemon', 'rank-daemon');
  const visibleDaemonSpan = createSpan('visible-daemon-child', 'rank-daemon');
  const visibleWorkerSpan = createSpan('visible-worker-child', 'rank-worker');
  const visibleHierarchySpan = createSpan('visible-hierarchy-child', 'rank-hierarchy');
  const unrelatedDataSpan = createSpan('visible-unrelated-data', 'rank-worker');

  return createRuntimeTraceGraph(
    buildJSONTrace(
      [
        createProcess({
          processId: 'rank-ancestor',
          rankNum: 0,
          threadId: 'thread-rank-ancestor',
          spans: [ancestorSpan],
        }),
        createProcess({
          processId: 'rank-client',
          rankNum: 1,
          threadId: 'thread-rank-client',
          spans: [hiddenIncomingSpan, selectedSpan, hiddenOutgoingClientSpan],
          sameProcessDependencies: [
            createSameProcessDependency(
              'hidden-incoming-selected',
              hiddenIncomingSpan.spanId,
              selectedSpan.spanId,
              ['PARENT'],
            ),
            createSameProcessDependency(
              'selected-hidden-outgoing',
              selectedSpan.spanId,
              hiddenOutgoingClientSpan.spanId,
              ['PARENT'],
            ),
          ],
        }),
        createProcess({
          processId: 'rank-daemon',
          rankNum: 2,
          threadId: 'thread-rank-daemon',
          spans: [hiddenOutgoingDaemonSpan, visibleDaemonSpan],
          sameProcessDependencies: [
            createSameProcessDependency(
              'hidden-daemon-visible',
              hiddenOutgoingDaemonSpan.spanId,
              visibleDaemonSpan.spanId,
              ['PARENT'],
            ),
          ],
        }),
        createProcess({
          processId: 'rank-worker',
          rankNum: 3,
          threadId: 'thread-rank-worker',
          spans: [visibleWorkerSpan, unrelatedDataSpan],
        }),
        createProcess({
          processId: 'rank-hierarchy',
          rankNum: 4,
          threadId: 'thread-rank-hierarchy',
          spans: [visibleHierarchySpan],
        }),
      ],
      [
        createCrossProcessDependency(
          'ancestor-hidden-incoming',
          'ancestor-hidden-incoming-endpoint',
          ancestorSpan.spanId,
          hiddenIncomingSpan.spanId,
          0,
          1,
          'parent',
          ['PARENT'],
        ),
        createCrossProcessDependency(
          'hidden-client-daemon',
          'hidden-client-daemon-endpoint',
          hiddenOutgoingClientSpan.spanId,
          hiddenOutgoingDaemonSpan.spanId,
          1,
          2,
          'parent',
          ['PARENT'],
        ),
        createCrossProcessDependency(
          'hidden-daemon-client-cycle',
          'hidden-daemon-client-cycle-endpoint',
          hiddenOutgoingDaemonSpan.spanId,
          hiddenOutgoingClientSpan.spanId,
          2,
          1,
          'parent',
          ['PARENT'],
        ),
        createCrossProcessDependency(
          'daemon-worker',
          'daemon-worker-endpoint',
          visibleDaemonSpan.spanId,
          visibleWorkerSpan.spanId,
          2,
          3,
          'parent',
          ['PARENT'],
        ),
        createCrossProcessDependency(
          'worker-hierarchy',
          'worker-hierarchy-endpoint',
          visibleWorkerSpan.spanId,
          visibleHierarchySpan.spanId,
          3,
          4,
          'parent',
          ['PARENT'],
        ),
        createCrossProcessDependency(
          'selected-unrelated-data',
          'selected-unrelated-data-endpoint',
          selectedSpan.spanId,
          unrelatedDataSpan.spanId,
          1,
          3,
          'cross',
          ['DATA'],
        ),
      ],
      { name: 'focused-filtered-parent-bridges' },
    ),
    { spanFilters: ['hidden-runtime'] },
  );
}

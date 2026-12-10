import { describe, expect, it } from 'vitest';

import { buildSyntheticArrowTraceFixture } from './test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from './trace-chunk-graph-assembler';
import { TraceGraph } from './trace-graph/trace-graph';
import { applyTraceDatasetProcessOrder } from './trace-process-order';
import { buildTraceGraphTrackState, buildTracePreparedTrackState } from './trace-track-model';
import { buildTraceViewSnapshot } from './trace-view-snapshot';

import type { TraceProcessId } from './trace-graph/trace-types';
import type { TraceTrackDescriptor } from './trace-track-model';

describe('buildTracePreparedTrackState', () => {
  it('prepares generic tracks in stable preferred order without changing source descriptors', () => {
    const tracks: TraceTrackDescriptor[] = [
      { id: 'rank-0', label: 'Rank 0', kind: 'leaf', type: 'rank' },
      { id: 'worker', label: 'CPU Worker', kind: 'leaf', type: 'process' },
      { id: 'network-0', label: 'Network 0', kind: 'leaf', type: 'network' },
    ];
    const preferredTrackIds = ['worker', 'missing', 'worker', 'rank-0'];

    const state = buildTracePreparedTrackState({
      tracks,
      arrangement: { trackOrder: preferredTrackIds },
    });

    expect(state.tracks).toBe(tracks);
    expect(state.arrangement.trackOrder).toEqual(['worker', 'rank-0', 'network-0']);
    expect(state.rows.map((row) => row.id)).toEqual(['worker', 'rank-0', 'network-0']);
    expect(state.rows.map((row) => row.rootTrackId)).toEqual(['worker', 'rank-0', 'network-0']);
    expect(state.visibleTrackIds).toEqual(['worker', 'rank-0', 'network-0']);
    expect(preferredTrackIds).toEqual(['worker', 'missing', 'worker', 'rank-0']);
    expect(tracks[0]).not.toHaveProperty('depth');
  });

  it('retains hidden tracks in prepared rows while projecting visible identities', () => {
    const tracks: TraceTrackDescriptor[] = [
      { id: 'first', label: 'First', kind: 'leaf', type: 'process' },
      { id: 'second', label: 'Second', kind: 'leaf', type: 'process' },
    ];

    const state = buildTracePreparedTrackState({
      tracks,
      arrangement: { hiddenTrackIds: ['second', 'missing', 'second'] },
    });

    expect(state.arrangement.hiddenTrackIds).toEqual(['second']);
    expect(state.rows).toEqual([
      expect.objectContaining({
        id: 'first',
        isHidden: false,
        isSuppressedByAncestor: false,
        isVisible: true,
      }),
      expect.objectContaining({
        id: 'second',
        isHidden: true,
        isSuppressedByAncestor: false,
        isVisible: false,
      }),
    ]);
    expect(state.visibleTrackIds).toEqual(['first']);
  });

  it('prepares group depth, root ownership, and inherited collapsed visibility', () => {
    const tracks: TraceTrackDescriptor[] = [
      { id: 'host', label: 'Host 17', kind: 'group', type: 'host' },
      { id: 'gpu-group', label: 'GPUs', kind: 'group', type: 'gpu-group', parentId: 'host' },
      { id: 'gpu-0', label: 'GPU 0', kind: 'leaf', type: 'gpu', parentId: 'gpu-group' },
      { id: 'cpu', label: 'CPU', kind: 'leaf', type: 'process', parentId: 'host' },
    ];

    const state = buildTracePreparedTrackState({
      tracks,
      arrangement: { collapsedTrackIds: ['gpu-group'] },
    });

    expect(state.rows).toEqual([
      expect.objectContaining({
        id: 'host',
        depth: 0,
        rootTrackId: 'host',
        childCount: 2,
        isVisible: true,
      }),
      expect.objectContaining({
        id: 'gpu-group',
        depth: 1,
        rootTrackId: 'host',
        nextSiblingId: 'cpu',
        childCount: 1,
        isCollapsed: true,
        isSuppressedByAncestor: false,
        isVisible: true,
      }),
      expect.objectContaining({
        id: 'gpu-0',
        depth: 2,
        rootTrackId: 'host',
        childCount: 0,
        isSuppressedByAncestor: true,
        isVisible: false,
      }),
      expect.objectContaining({
        id: 'cpu',
        depth: 1,
        rootTrackId: 'host',
        previousSiblingId: 'gpu-group',
        childCount: 0,
        isVisible: true,
      }),
    ]);
    expect(state.visibleTrackIds).toEqual(['host', 'gpu-group', 'cpu']);
  });

  it('normalizes preferred hierarchy order without separating parents and descendants', () => {
    const state = buildTracePreparedTrackState({
      tracks: [
        { id: 'host-a', label: 'Host A', kind: 'group', type: 'host' },
        { id: 'gpu-a', label: 'GPU A', kind: 'leaf', type: 'gpu', parentId: 'host-a' },
        { id: 'host-b', label: 'Host B', kind: 'group', type: 'host' },
        { id: 'gpu-b', label: 'GPU B', kind: 'leaf', type: 'gpu', parentId: 'host-b' },
      ],
      arrangement: { trackOrder: ['gpu-b', 'host-b', 'gpu-a', 'host-a'] },
    });

    expect(state.arrangement.trackOrder).toEqual(['host-b', 'gpu-b', 'host-a', 'gpu-a']);
    expect(state.rows.map((row) => row.id)).toEqual(state.arrangement.trackOrder);
  });

  it('inherits hidden visibility from explicit group tracks', () => {
    const state = buildTracePreparedTrackState({
      tracks: [
        { id: 'host', label: 'Host 17', kind: 'group', type: 'host' },
        { id: 'gpu-0', label: 'GPU 0', kind: 'leaf', type: 'gpu', parentId: 'host' },
      ],
      arrangement: { hiddenTrackIds: ['host'] },
    });

    expect(state.rows).toEqual([
      expect.objectContaining({
        id: 'host',
        isHidden: true,
        isSuppressedByAncestor: false,
        isVisible: false,
      }),
      expect.objectContaining({
        id: 'gpu-0',
        isHidden: false,
        isSuppressedByAncestor: true,
        isVisible: false,
      }),
    ]);
    expect(state.visibleTrackIds).toEqual([]);
  });

  it.each([
    {
      ancestorState: 'collapsed',
      arrangement: { hiddenTrackIds: ['gpu-0'], collapsedTrackIds: ['host'] },
    },
    {
      ancestorState: 'hidden',
      arrangement: { hiddenTrackIds: ['host', 'gpu-0'] },
    },
  ])(
    'distinguishes directly hidden descendants suppressed by a $ancestorState ancestor',
    ({ arrangement }) => {
      const state = buildTracePreparedTrackState({
        tracks: [
          { id: 'host', label: 'Host 17', kind: 'group', type: 'host' },
          { id: 'gpu-0', label: 'GPU 0', kind: 'leaf', type: 'gpu', parentId: 'host' },
        ],
        arrangement,
      });

      expect(state.rows[1]).toEqual(
        expect.objectContaining({
          id: 'gpu-0',
          isHidden: true,
          isSuppressedByAncestor: true,
          isVisible: false,
        }),
      );
    },
  );

  it('rejects duplicate identities, missing parents, invalid parents, and hierarchy cycles', () => {
    const track = { id: 'track', label: 'Track', kind: 'leaf', type: 'process' } as const;

    expect(() => buildTracePreparedTrackState({ tracks: [track, track] })).toThrow(
      'Duplicate trace track id "track".',
    );
    expect(() =>
      buildTracePreparedTrackState({ tracks: [{ ...track, parentId: 'missing' }] }),
    ).toThrow('references missing parent "missing"');
    expect(() =>
      buildTracePreparedTrackState({
        tracks: [
          track,
          { id: 'child', label: 'Child', kind: 'leaf', type: 'gpu', parentId: 'track' },
        ],
      }),
    ).toThrow('references non-group parent "track"');
    expect(() =>
      buildTracePreparedTrackState({
        tracks: [
          { id: 'first', label: 'First', kind: 'group', type: 'group', parentId: 'second' },
          { id: 'second', label: 'Second', kind: 'group', type: 'group', parentId: 'first' },
        ],
      }),
    ).toThrow('Cycle detected in trace track hierarchy');
  });
});

describe('buildTraceGraphTrackState', () => {
  it('prepares ordered process tracks from canonical metadata without replacing Arrow owners', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'trace-track-model-order',
      processCount: 3,
      rowCount: 9,
    });
    const dataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'trace-track-model-order',
      ...fixture.materializationInputs,
    });
    const preferredTrackIds = [
      dataset.processes[2]!.processId,
      dataset.processes[0]!.processId,
      dataset.processes[1]!.processId,
    ];
    const orderedDataset = applyTraceDatasetProcessOrder(dataset, preferredTrackIds);
    const graph = new TraceGraph({ traceDataset: orderedDataset });

    const state = buildTraceGraphTrackState({ traceGraph: graph });

    expect(state.arrangement.trackOrder).toEqual(preferredTrackIds);
    expect(state.rows.map((row) => row.id)).toEqual(preferredTrackIds);
    expect(state.rows.map((row) => row.processRef)).toEqual(
      preferredTrackIds.map((processId) =>
        orderedDataset.ownerRefSnapshot.processRefById.get(processId as TraceProcessId),
      ),
    );
    expect(graph.traceDataset.chunks).toBe(dataset.chunks);
    expect(graph.traceDataset.ownerRefSnapshot).toBe(dataset.ownerRefSnapshot);
    expect(state.rows[0]).not.toHaveProperty('spans');
  });

  it('keeps hidden process rows addressable and records ref-native collapse state', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'trace-track-model-visibility',
      processCount: 2,
      rowCount: 6,
    });
    const dataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'trace-track-model-visibility',
      ...fixture.materializationInputs,
    });
    const hiddenTrackId = dataset.processes[1]!.processId;
    const collapsedTrackId = dataset.processes[0]!.processId;
    const collapsedProcessRef = dataset.ownerRefSnapshot.processRefs[0]!;
    const graph = new TraceGraph(
      { traceDataset: dataset },
      buildTraceViewSnapshot(dataset, { hiddenProcessIds: [hiddenTrackId] }),
    );

    const state = buildTraceGraphTrackState({
      traceGraph: graph,
      collapsedProcessRefs: new Set([collapsedProcessRef]),
    });

    expect(state.arrangement.hiddenTrackIds).toEqual([hiddenTrackId]);
    expect(state.arrangement.collapsedTrackIds).toEqual([collapsedTrackId]);
    expect(state.rows).toEqual([
      expect.objectContaining({ id: collapsedTrackId, isCollapsed: true, isVisible: true }),
      expect.objectContaining({ id: hiddenTrackId, isHidden: true, isVisible: false }),
    ]);
    expect(state.visibleTrackIds).toEqual([collapsedTrackId]);
  });
});

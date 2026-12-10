import { describe, expect, it } from 'vitest';

import {
  canMoveTraceTrackSubtree,
  moveTraceTrackIds,
  moveTraceTrackSubtree,
  reconcileTraceTrackOrder,
} from './trace-track-order';

import type { TraceTrackDescriptor } from './trace-track-model';

const HIERARCHICAL_TRACKS: readonly TraceTrackDescriptor[] = [
  { id: 'host-a', label: 'Host A', kind: 'group', type: 'host' },
  { id: 'gpu-a', label: 'GPU A', kind: 'leaf', type: 'gpu', parentId: 'host-a' },
  { id: 'cpu-a', label: 'CPU A', kind: 'leaf', type: 'cpu', parentId: 'host-a' },
  { id: 'host-b', label: 'Host B', kind: 'group', type: 'host' },
  { id: 'gpu-b', label: 'GPU B', kind: 'leaf', type: 'gpu', parentId: 'host-b' },
  { id: 'loose', label: 'Loose', kind: 'leaf', type: 'custom' },
];

describe('moveTraceTrackIds', () => {
  it('moves a stable track identity after a later target without mutating the input', () => {
    const trackIds = ['first', 'second', 'third', 'fourth'];

    expect(moveTraceTrackIds(trackIds, 'second', 'fourth')).toEqual([
      'first',
      'third',
      'fourth',
      'second',
    ]);
    expect(trackIds).toEqual(['first', 'second', 'third', 'fourth']);
  });

  it('moves a stable track identity before an earlier target', () => {
    expect(moveTraceTrackIds(['first', 'second', 'third', 'fourth'], 'fourth', 'second')).toEqual([
      'first',
      'fourth',
      'second',
      'third',
    ]);
  });

  it('preserves the order when a source or target is missing or unchanged', () => {
    const trackIds = ['first', 'second', 'third'];

    expect(moveTraceTrackIds(trackIds, 'missing', 'second')).toEqual(trackIds);
    expect(moveTraceTrackIds(trackIds, 'second', 'missing')).toEqual(trackIds);
    expect(moveTraceTrackIds(trackIds, 'second', 'second')).toEqual(trackIds);
    expect(trackIds).toEqual(['first', 'second', 'third']);
  });
});

describe('hierarchical trace track ordering', () => {
  it('reconciles arbitrary preferences into contiguous parent-first subtrees', () => {
    expect(
      reconcileTraceTrackOrder(HIERARCHICAL_TRACKS, [
        'gpu-b',
        'loose',
        'cpu-a',
        'host-b',
        'host-a',
        'gpu-a',
      ]),
    ).toEqual(['loose', 'host-b', 'gpu-b', 'host-a', 'cpu-a', 'gpu-a']);
  });

  it('moves a complete root group after a sibling without separating descendants', () => {
    expect(moveTraceTrackSubtree(HIERARCHICAL_TRACKS, [], 'host-a', 'host-b')).toEqual([
      'host-b',
      'gpu-b',
      'host-a',
      'gpu-a',
      'cpu-a',
      'loose',
    ]);
  });

  it('moves nested tracks only among siblings', () => {
    expect(moveTraceTrackSubtree(HIERARCHICAL_TRACKS, [], 'cpu-a', 'gpu-a')).toEqual([
      'host-a',
      'cpu-a',
      'gpu-a',
      'host-b',
      'gpu-b',
      'loose',
    ]);
    expect(moveTraceTrackSubtree(HIERARCHICAL_TRACKS, [], 'gpu-a', 'gpu-b')).toEqual([
      'host-a',
      'gpu-a',
      'cpu-a',
      'host-b',
      'gpu-b',
      'loose',
    ]);
    expect(canMoveTraceTrackSubtree(HIERARCHICAL_TRACKS, 'gpu-a', 'cpu-a')).toBe(true);
    expect(canMoveTraceTrackSubtree(HIERARCHICAL_TRACKS, 'gpu-a', 'gpu-b')).toBe(false);
  });

  it('rejects invalid hierarchy metadata before preparing an order', () => {
    expect(() =>
      reconcileTraceTrackOrder([
        { id: 'child', label: 'Child', kind: 'leaf', type: 'gpu', parentId: 'missing' },
      ]),
    ).toThrow('references missing parent "missing"');
    expect(() =>
      reconcileTraceTrackOrder([
        { id: 'first', label: 'First', kind: 'group', type: 'group', parentId: 'second' },
        { id: 'second', label: 'Second', kind: 'group', type: 'group', parentId: 'first' },
      ]),
    ).toThrow('Cycle detected in trace track hierarchy');
  });
});

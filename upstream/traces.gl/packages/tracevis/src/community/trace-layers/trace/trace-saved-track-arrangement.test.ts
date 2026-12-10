import { describe, expect, it } from 'vitest';

import {
  createTraceSavedTrackArrangement,
  MAX_TRACE_SAVED_TRACK_ARRANGEMENT_BYTES,
  parseTraceSavedTrackArrangement,
  reconcileTraceSavedTrackArrangement,
  serializeTraceSavedTrackArrangement,
} from './trace-saved-track-arrangement';

import type { TraceTrackDescriptor } from './trace-track-model';

const TRACKS: readonly TraceTrackDescriptor[] = [
  { id: 'host', label: 'Host', kind: 'group', type: 'host' },
  { id: 'gpu', label: 'GPU', kind: 'leaf', type: 'gpu', parentId: 'host' },
  { id: 'cpu', label: 'CPU', kind: 'leaf', type: 'cpu', parentId: 'host' },
];

describe('saved trace track arrangements', () => {
  it('round-trips strict versioned ordering, visibility, and collapsed groups', () => {
    const saved = createTraceSavedTrackArrangement({
      id: 'gpu-first',
      label: 'GPU first',
      arrangement: {
        trackOrder: ['host', 'gpu', 'cpu'],
        hiddenTrackIds: ['cpu'],
        collapsedTrackIds: ['host'],
      },
    });
    const serialized = serializeTraceSavedTrackArrangement(saved);

    expect(serialized).not.toBeNull();
    expect(parseTraceSavedTrackArrangement(serialized!)).toEqual(saved);
    expect(saved.arrangement.trackOrder).not.toBe(
      parseTraceSavedTrackArrangement(serialized!)?.arrangement.trackOrder,
    );
  });

  it('reconciles unknown ids and malformed hierarchy ordering against available metadata', () => {
    const saved = createTraceSavedTrackArrangement({
      id: 'portable',
      label: 'Portable',
      arrangement: {
        trackOrder: ['missing', 'cpu', 'host', 'gpu'],
        hiddenTrackIds: ['missing', 'gpu'],
        collapsedTrackIds: ['missing', 'host'],
      },
    });

    expect(reconcileTraceSavedTrackArrangement(TRACKS, saved)).toEqual({
      trackOrder: ['host', 'cpu', 'gpu'],
      hiddenTrackIds: ['gpu'],
      collapsedTrackIds: ['host'],
    });
  });

  it.each([
    [
      'unknown field',
      '{"version":1,"id":"x","label":"X","arrangement":{"trackOrder":[],"hiddenTrackIds":[],"collapsedTrackIds":[]},"raw":true}',
    ],
    [
      'duplicate ids',
      '{"version":1,"id":"x","label":"X","arrangement":{"trackOrder":["a","a"],"hiddenTrackIds":[],"collapsedTrackIds":[]}}',
    ],
    [
      'missing collapse field',
      '{"version":1,"id":"x","label":"X","arrangement":{"trackOrder":[],"hiddenTrackIds":[]}}',
    ],
    [
      'invalid version',
      '{"version":2,"id":"x","label":"X","arrangement":{"trackOrder":[],"hiddenTrackIds":[],"collapsedTrackIds":[]}}',
    ],
  ])('rejects a strict %s document', (_label, serialized) => {
    expect(parseTraceSavedTrackArrangement(serialized)).toBeNull();
  });

  it('enforces per-field and total serialized bounds', () => {
    expect(
      parseTraceSavedTrackArrangement('x'.repeat(MAX_TRACE_SAVED_TRACK_ARRANGEMENT_BYTES + 1)),
    ).toBeNull();
    expect(parseTraceSavedTrackArrangement('😀'.repeat(5_000))).toBeNull();
    expect(() =>
      createTraceSavedTrackArrangement({
        id: 'x'.repeat(257),
        label: 'Too long',
        arrangement: { trackOrder: [], hiddenTrackIds: [], collapsedTrackIds: [] },
      }),
    ).toThrow('Invalid or oversized');
    expect(() =>
      createTraceSavedTrackArrangement({
        id: 'too-many',
        label: 'Too many',
        arrangement: {
          trackOrder: Array.from({ length: 257 }, (_, index) => `track-${index}`),
          hiddenTrackIds: [],
          collapsedTrackIds: [],
        },
      }),
    ).toThrow('Invalid or oversized');
  });
});

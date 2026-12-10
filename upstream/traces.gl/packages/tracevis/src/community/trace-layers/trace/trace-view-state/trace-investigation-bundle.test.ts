import { describe, expect, it } from 'vitest';

import {
  MAX_TRACE_INVESTIGATION_BUNDLE_BYTES,
  parseTraceInvestigationBundle,
  serializeTraceInvestigationBundle,
} from './trace-investigation-bundle';

import type { TraceInvestigationBundleV1 } from './trace-investigation-bundle';

describe('trace investigation bundle', () => {
  it('round trips ordered traces, primary state, and comparison alignment', () => {
    const bundle = createBundle({
      name: 'Rendering regression',
      comparison: {
        primarySlotId: 'baseline',
        comparisonSlotId: 'candidate',
        alignmentMode: 'anchors',
        traceOffsetMs: -5,
        traceScale: 1.25,
        anchors: [
          { primaryTimeMs: 10, comparisonTimeMs: 12, label: 'Frame start' },
          { primaryTimeMs: 30, comparisonTimeMs: 28, label: null },
        ],
        linkSelectionBySpanId: false,
      },
    });

    const serialized = serializeTraceInvestigationBundle(bundle);

    expect(serialized).not.toBeNull();
    expect(parseTraceInvestigationBundle(serialized!)).toEqual(bundle);
  });

  it('rejects unknown fields, versions, malformed JSON, and unbounded trace lists', () => {
    expect(parseTraceInvestigationBundle('{')).toBeNull();
    expect(
      parseTraceInvestigationBundle(JSON.stringify({ ...createBundle(), version: 2 })),
    ).toBeNull();
    expect(
      parseTraceInvestigationBundle(JSON.stringify({ ...createBundle(), rawTraces: [] })),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBundle(
        createBundle({
          traces: Array.from({ length: 9 }, (_, index) => ({
            slotId: `slot-${index}`,
            label: `Trace ${index}`,
            source: null,
          })),
          comparison: null,
        }),
      ),
    ).toBeNull();
  });

  it('rejects source references that resemble URLs, paths, or carry authority fields', () => {
    for (const key of ['https://example.com/trace.json', '../trace.json', '/tmp/trace.json']) {
      expect(
        serializeTraceInvestigationBundle(
          createBundle({
            traces: [
              {
                slotId: 'baseline',
                label: 'Baseline',
                source: { namespace: 'tracevis.example', key },
              },
            ],
            comparison: null,
          }),
        ),
      ).toBeNull();
    }
    expect(
      parseTraceInvestigationBundle(
        JSON.stringify({
          ...createBundle(),
          traces: [
            {
              slotId: 'baseline',
              label: 'Baseline',
              source: {
                namespace: 'tracevis.example',
                key: 'manual-layout-trace',
                headers: { authorization: 'secret' },
              },
            },
          ],
          comparison: null,
        }),
      ),
    ).toBeNull();
  });

  it('rejects duplicate slots and comparison roles outside the first two ordered slots', () => {
    expect(
      serializeTraceInvestigationBundle(
        createBundle({
          traces: [
            { slotId: 'same', label: 'A', source: null },
            { slotId: 'same', label: 'B', source: null },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBundle(
        createBundle({
          comparison: {
            primarySlotId: 'candidate',
            comparisonSlotId: 'baseline',
            alignmentMode: 'manual',
            traceOffsetMs: 0,
            traceScale: 1,
            anchors: [],
            linkSelectionBySpanId: true,
          },
        }),
      ),
    ).toBeNull();
  });

  it('rejects non-finite transforms, invalid anchor evidence, and invalid nested bookmarks', () => {
    expect(
      serializeTraceInvestigationBundle(
        createBundle({
          comparison: {
            primarySlotId: 'baseline',
            comparisonSlotId: 'candidate',
            alignmentMode: 'manual',
            traceOffsetMs: Infinity,
            traceScale: 1,
            anchors: [],
            linkSelectionBySpanId: true,
          },
        }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBundle(
        createBundle({
          comparison: {
            primarySlotId: 'baseline',
            comparisonSlotId: 'candidate',
            alignmentMode: 'bounds',
            traceOffsetMs: 0,
            traceScale: 1,
            anchors: [],
            linkSelectionBySpanId: true,
          },
        }),
      ),
    ).toBeNull();
    expect(
      serializeTraceInvestigationBundle({
        ...createBundle(),
        bookmark: { ...createBookmark(), selectedSpans: [{ spanId: '', processRank: null }] },
      }),
    ).toBeNull();
  });

  it('rejects conflicting or degenerate two-anchor transforms', () => {
    for (const comparison of [
      {
        ...createBundle().comparison!,
        alignmentMode: 'anchors' as const,
        traceScale: 2,
        anchors: [
          { primaryTimeMs: 10, comparisonTimeMs: 12, label: null },
          { primaryTimeMs: 30, comparisonTimeMs: 28, label: null },
        ],
      },
      {
        ...createBundle().comparison!,
        alignmentMode: 'anchors' as const,
        anchors: [
          { primaryTimeMs: 10, comparisonTimeMs: 12, label: null },
          { primaryTimeMs: 30, comparisonTimeMs: 12, label: null },
        ],
      },
      {
        ...createBundle().comparison!,
        alignmentMode: 'anchors' as const,
        anchors: [
          { primaryTimeMs: 10, comparisonTimeMs: 12, label: null },
          { primaryTimeMs: 10, comparisonTimeMs: 28, label: null },
        ],
      },
    ]) {
      const bundle = createBundle({ comparison });
      expect(serializeTraceInvestigationBundle(bundle)).toBeNull();
      expect(parseTraceInvestigationBundle(JSON.stringify(bundle))).toBeNull();
    }
  });

  it('enforces the serialized UTF-8 byte limit', () => {
    const oversized = `{"payload":"${'🧭'.repeat(20_000)}"}`;
    expect(oversized.length).toBeLessThan(MAX_TRACE_INVESTIGATION_BUNDLE_BYTES);
    expect(parseTraceInvestigationBundle(oversized)).toBeNull();
  });
});

/** Creates a valid bundle fixture with optional field replacements. */
function createBundle(
  replacements: Partial<TraceInvestigationBundleV1> = {},
): TraceInvestigationBundleV1 {
  return {
    version: 1,
    name: null,
    traces: [
      {
        slotId: 'baseline',
        label: 'Baseline',
        source: { namespace: 'tracevis.example', key: 'manual-layout-trace' },
      },
      {
        slotId: 'candidate',
        label: 'Candidate',
        source: { namespace: 'tracevis.example', key: 'task-streams-trace' },
      },
    ],
    bookmark: createBookmark(),
    comparison: {
      primarySlotId: 'baseline',
      comparisonSlotId: 'candidate',
      alignmentMode: 'manual',
      traceOffsetMs: 0,
      traceScale: 1,
      anchors: [],
      linkSelectionBySpanId: true,
    },
    ...replacements,
  };
}

/** Creates a valid primary-viewer bookmark fixture. */
function createBookmark(): TraceInvestigationBundleV1['bookmark'] {
  return {
    version: 1,
    selectedSpans: [],
    focusedSpanIndex: null,
    visibleTimeWindow: { startTimeMs: 10, endTimeMs: 20 },
    trackOrder: [],
    hiddenTrackIds: [],
    searchFilters: [],
    isolatedSearchFilterIndex: null,
    settings: { theme: 'dark', inspectorPresentation: 'overlay', minDurationMs: 0 },
  };
}

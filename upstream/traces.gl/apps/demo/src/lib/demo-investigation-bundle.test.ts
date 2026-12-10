import { describe, expect, it } from 'vitest';
import { serializeTraceInvestigationBundle } from 'traces.gl/trace-layers/trace';

import {
  createTracevisDemoInvestigationBundle,
  resolveTracevisDemoInvestigationBundle,
  TRACEVIS_DEMO_EXAMPLE_SOURCE_NAMESPACE,
} from './demo-investigation-bundle';

import type {
  TraceComparisonControllerSnapshot,
  TraceInvestigationBookmarkV1,
  TraceInvestigationBundleV1,
} from 'traces.gl/trace-layers/trace';

describe('demo investigation bundles', () => {
  it('exports ordered example sources and bounded comparison state', () => {
    const bundle = createTracevisDemoInvestigationBundle({
      traces: [
        { traceId: 'baseline', source: 'example', displayName: 'Baseline' },
        { traceId: 'candidate', source: 'example', displayName: 'Candidate' },
      ],
      bookmark: createBookmark(),
      comparison: createComparisonSnapshot(),
    });

    expect(bundle).toEqual(
      expect.objectContaining({
        name: 'Baseline vs Candidate',
        traces: [
          {
            slotId: 'trace-1',
            label: 'Baseline',
            source: {
              namespace: TRACEVIS_DEMO_EXAMPLE_SOURCE_NAMESPACE,
              key: 'baseline',
            },
          },
          {
            slotId: 'trace-2',
            label: 'Candidate',
            source: {
              namespace: TRACEVIS_DEMO_EXAMPLE_SOURCE_NAMESPACE,
              key: 'candidate',
            },
          },
        ],
        comparison: expect.objectContaining({
          primarySlotId: 'trace-1',
          comparisonSlotId: 'trace-2',
          alignmentMode: 'anchors',
          traceOffsetMs: 4,
          traceScale: 1.5,
          linkSelectionBySpanId: false,
        }),
      }),
    );
  });

  it('marks uploaded files as non-portable instead of retaining file authority', () => {
    const bundle = createTracevisDemoInvestigationBundle({
      traces: [{ traceId: 'local.json', source: 'uploaded', displayName: 'local.json' }],
      bookmark: createBookmark(),
      comparison: null,
    });

    expect(bundle?.traces[0]?.source).toBeNull();
  });

  it('bounds generated comparison names so otherwise valid uploads remain serializable', () => {
    const bundle = createTracevisDemoInvestigationBundle({
      traces: [
        { traceId: 'baseline', source: 'uploaded', displayName: `baseline-${'a'.repeat(119)}` },
        { traceId: 'candidate', source: 'uploaded', displayName: `candidate-${'b'.repeat(119)}` },
      ],
      bookmark: createBookmark(),
      comparison: createComparisonSnapshot(),
    });

    expect(bundle?.name).toHaveLength(256);
    expect(bundle?.name?.endsWith('…')).toBe(true);
    expect(bundle && serializeTraceInvestigationBundle(bundle)).not.toBeNull();
  });

  it('omits stale comparison state from a different pair of traces', () => {
    const comparison = createComparisonSnapshot();
    const bundle = createTracevisDemoInvestigationBundle({
      traces: [
        { traceId: 'baseline', source: 'example', displayName: 'Baseline' },
        { traceId: 'replacement', source: 'example', displayName: 'Replacement' },
      ],
      bookmark: createBookmark(),
      comparison,
    });

    expect(bundle?.comparison).toBeNull();
  });

  it('resolves only allowlisted example identifiers', () => {
    const bundle = createBundle();
    expect(
      resolveTracevisDemoInvestigationBundle(bundle, new Set(['baseline', 'candidate'])),
    ).toEqual({ ok: true, traceIds: ['baseline', 'candidate'] });
    expect(resolveTracevisDemoInvestigationBundle(bundle, new Set(['baseline']))).toEqual({
      ok: false,
      error: 'The example “candidate” is not available in this traces.gl build.',
    });
    expect(
      resolveTracevisDemoInvestigationBundle(
        {
          ...bundle,
          traces: [{ ...bundle.traces[0]!, source: { namespace: 'remote.url', key: 'baseline' } }],
          comparison: null,
        },
        new Set(['baseline']),
      ),
    ).toEqual({
      ok: false,
      error: 'This demo does not allow the source namespace “remote.url”.',
    });
  });

  it('requires local-only traces to be supplied by the user', () => {
    const bundle = createBundle();
    expect(
      resolveTracevisDemoInvestigationBundle(
        { ...bundle, traces: [{ ...bundle.traces[0]!, source: null }], comparison: null },
        new Set(['baseline']),
      ),
    ).toEqual({
      ok: false,
      error:
        '“Baseline” has no portable source. Select its local file in the Trace Catalog, then recreate the investigation manually.',
    });
  });

  it('rejects duplicate example sources that the boolean catalog cannot mount twice', () => {
    const bundle = createBundle();
    expect(
      resolveTracevisDemoInvestigationBundle(
        {
          ...bundle,
          traces: [
            bundle.traces[0]!,
            {
              ...bundle.traces[1]!,
              source: bundle.traces[0]!.source,
            },
          ],
        },
        new Set(['baseline', 'candidate']),
      ),
    ).toEqual({
      ok: false,
      error:
        'The example “baseline” appears more than once, but this demo mounts each example only once.',
    });
  });
});

/** Creates one strict primary-viewer bookmark fixture. */
function createBookmark(): TraceInvestigationBookmarkV1 {
  return {
    version: 1,
    selectedSpans: [],
    focusedSpanIndex: null,
    visibleTimeWindow: null,
    trackOrder: [],
    hiddenTrackIds: [],
    searchFilters: [],
    isolatedSearchFilterIndex: null,
    settings: { theme: null, inspectorPresentation: null, minDurationMs: null },
  };
}

/** Creates a complete comparison snapshot fixture without runtime graphs. */
function createComparisonSnapshot(): TraceComparisonControllerSnapshot {
  const role = {
    id: 'baseline',
    label: 'Baseline',
    role: 'primary' as const,
    minTimeMs: 0,
    maxTimeMs: 100,
    durationMs: 100,
    processCount: 1,
    threadCount: 1,
    spanCount: 1,
    dependencyCount: 0,
  };
  return {
    version: 1,
    revision: 2,
    primary: role,
    comparison: { ...role, id: 'candidate', label: 'Candidate', role: 'comparison' },
    alignment: {
      mode: 'anchors',
      traceOffsetMs: 4,
      traceScale: 1.5,
      anchors: [{ primaryTimeMs: 4, comparisonTimeMs: 0, label: 'Start' }],
    },
    selection: {
      sourceRole: null,
      primary: null,
      comparison: null,
      linkSelectionBySpanId: false,
      linkStatus: 'empty',
    },
    primaryVisibleTimeWindow: { startTimeMs: 0, endTimeMs: 100 },
    comparisonVisibleTimeWindow: { startTimeMs: 0, endTimeMs: 64 },
  };
}

/** Creates one valid two-example bundle fixture. */
function createBundle(): TraceInvestigationBundleV1 {
  return {
    version: 1,
    name: null,
    traces: [
      {
        slotId: 'trace-1',
        label: 'Baseline',
        source: { namespace: TRACEVIS_DEMO_EXAMPLE_SOURCE_NAMESPACE, key: 'baseline' },
      },
      {
        slotId: 'trace-2',
        label: 'Candidate',
        source: { namespace: TRACEVIS_DEMO_EXAMPLE_SOURCE_NAMESPACE, key: 'candidate' },
      },
    ],
    bookmark: createBookmark(),
    comparison: null,
  };
}

import { describe, expect, it } from 'vitest';
import {
  createTraceViewerExtensionRegistry,
  createTraceViewerExtensionTheme,
  resolveTraceViewerExtensionInspectorTabs,
} from 'traces.gl/trace-layers/react';

import {
  createTraceMidpointGuideArrangements,
  createTraceMidpointGuideExtension,
  prepareTraceMidpointGuide,
} from './trace-midpoint-guide-extension';

import type { SpanRef } from 'traces.gl/trace-layers/trace';

describe('trace midpoint guide extension', () => {
  it('prepares a bounded guide from trace bounds', () => {
    expect(prepareTraceMidpointGuide(100, 300)).toEqual({
      midpointTimeMs: 200,
      midpointX: 100,
      path: [
        [100, -1_000_000],
        [100, 1_000_000],
      ],
      boundaryPaths: [
        [
          [0, -1_000_000],
          [0, 1_000_000],
        ],
        [
          [200, -1_000_000],
          [200, 1_000_000],
        ],
      ],
    });
    expect(prepareTraceMidpointGuide(Number.NaN, 300)).toBeNull();
    expect(prepareTraceMidpointGuide(300, 100)).toBeNull();
  });

  it('registers the custom track, themed layer, and bounded inspector tab together', () => {
    const preparedData = prepareTraceMidpointGuide(100, 300);
    if (!preparedData) {
      throw new Error('Expected valid midpoint data');
    }
    const extension = createTraceMidpointGuideExtension(preparedData);
    const registry = createTraceViewerExtensionRegistry({
      extensions: [extension],
      theme: createTraceViewerExtensionTheme({
        mode: 'dark',
        colors: { accent: [2, 4, 8, 255] },
      }),
    });

    expect(registry.trackState.visibleTrackIds).toEqual([
      'tracevis-demo-guide:guide-group',
      'tracevis-demo-guide:midpoint-track',
      'tracevis-demo-guide:boundary-track',
    ]);
    expect(registry.underlayLayers[0]?.id).toBe('tracevis-demo-guide:boundary-lines');
    expect(registry.overlayLayers[0]?.id).toBe('tracevis-demo-guide:midpoint-line');
    expect(
      (registry.overlayLayers[0] as unknown as { props: { getColor: unknown } }).props.getColor,
    ).toEqual([2, 4, 8, 255]);
    expect(resolveTraceViewerExtensionInspectorTabs(registry, 5 as SpanRef)).toEqual([
      expect.objectContaining({
        id: 'tracevis-demo-guide:midpoint-inspector',
        label: 'Extension',
      }),
    ]);
  });

  it('defaults to boundaries and provides opt-in midpoint guide presets', () => {
    const arrangements = createTraceMidpointGuideArrangements();

    expect(arrangements.map(({ id }) => id)).toEqual([
      'boundaries-only',
      'all-guides',
      'midpoint-only',
      'collapsed-guides',
    ]);
    expect(arrangements[0]?.arrangement.hiddenTrackIds).toEqual([
      'tracevis-demo-guide:midpoint-track',
    ]);
    expect(arrangements[2]?.arrangement.hiddenTrackIds).toEqual([
      'tracevis-demo-guide:boundary-track',
    ]);
    expect(arrangements[3]?.arrangement.collapsedTrackIds).toEqual([
      'tracevis-demo-guide:guide-group',
    ]);
  });
});

import { ScatterplotLayer } from '@deck.gl/layers';
import { describe, expect, it, vi } from 'vitest';

import {
  createTraceViewerExtension,
  createTraceViewerExtensionRegistry,
  createTraceViewerExtensionTheme,
  resolveTraceViewerExtensionInspectorTabs,
} from './trace-viewer-extensions';

import type { SpanRef } from '../../trace';

describe('trace viewer extensions', () => {
  it('binds typed prepared data to stable tracks, layers, and inspector tabs', () => {
    const preparedData = {
      points: [{ position: [12, 4] as const }],
      label: 'Prepared marker',
    };
    const buildLayers = vi.fn(({ preparedData: data, theme }) => [
      new ScatterplotLayer({
        id: 'example-extension:markers',
        data: data.points,
        getPosition: (point: { position: readonly [number, number] }) => point.position,
        getFillColor: theme.colors.accent,
      }),
    ]);
    const extension = createTraceViewerExtension({
      id: 'example-extension',
      preparedData,
      tracks: [
        {
          id: 'example-extension:marker-track',
          label: 'Markers',
          kind: 'leaf',
          type: 'marker',
        },
      ],
      layerGroups: [
        {
          id: 'example-extension:marker-layers',
          trackId: 'example-extension:marker-track',
          placement: 'overlay',
          buildLayers,
        },
      ],
      inspectorTabs: [
        {
          id: 'example-extension:details',
          label: 'Extension',
          insertBeforeTabId: 'timings',
          render: ({ preparedData: data, spanRef, theme }) =>
            `${data.label} · ${spanRef} · ${theme.mode}`,
        },
      ],
    });
    const theme = createTraceViewerExtensionTheme({ mode: 'dark', fontFamily: 'Inter' });
    const registry = createTraceViewerExtensionRegistry({ extensions: [extension], theme });

    expect(buildLayers).toHaveBeenCalledOnce();
    expect(buildLayers).toHaveBeenCalledWith({ preparedData, theme });
    expect(registry.trackState.visibleTrackIds).toEqual(['example-extension:marker-track']);
    expect(registry.underlayLayers).toEqual([]);
    expect(registry.overlayLayers.map((layer) => layer.id)).toEqual(['example-extension:markers']);
    expect(registry.overlayLayers).toBe(registry.overlayLayers);
    expect(resolveTraceViewerExtensionInspectorTabs(registry, 7 as SpanRef)).toEqual([
      {
        id: 'example-extension:details',
        label: 'Extension',
        insertBeforeTabId: 'timings',
        minimumBodyHeightPx: undefined,
        content: 'Prepared marker · 7 · dark',
      },
    ]);
  });

  it('omits track-linked layers when the host arrangement hides their track', () => {
    const extension = createTraceViewerExtension({
      id: 'visibility-extension',
      preparedData: null,
      tracks: [
        {
          id: 'visibility-extension:optional',
          label: 'Optional',
          kind: 'leaf',
          type: 'custom',
        },
      ],
      layerGroups: [
        {
          id: 'visibility-extension:tracked-group',
          trackId: 'visibility-extension:optional',
          placement: 'underlay',
          buildLayers: () => [
            new ScatterplotLayer({ id: 'visibility-extension:tracked-layer', data: [] }),
          ],
        },
        {
          id: 'visibility-extension:always-group',
          buildLayers: () => [
            new ScatterplotLayer({ id: 'visibility-extension:always-layer', data: [] }),
          ],
        },
      ],
    });
    const registry = createTraceViewerExtensionRegistry({
      extensions: [extension],
      theme: createTraceViewerExtensionTheme({ mode: 'light' }),
      arrangement: { hiddenTrackIds: ['visibility-extension:optional'] },
    });

    expect(registry.trackState.visibleTrackIds).toEqual([]);
    expect(registry.underlayLayers).toEqual([]);
    expect(registry.overlayLayers.map((layer) => layer.id)).toEqual([
      'visibility-extension:always-layer',
    ]);
  });

  it('skips unavailable inspector content without exposing the raw graph', () => {
    const extension = createTraceViewerExtension({
      id: 'bounded-inspector',
      preparedData: new Set<SpanRef>([2 as SpanRef]),
      inspectorTabs: [
        {
          id: 'bounded-inspector:known-span',
          label: 'Known',
          render: ({ preparedData, spanRef }) =>
            preparedData.has(spanRef) ? `Known span ${spanRef}` : null,
        },
      ],
    });
    const registry = createTraceViewerExtensionRegistry({
      extensions: [extension],
      theme: createTraceViewerExtensionTheme({ mode: 'light' }),
    });

    expect(resolveTraceViewerExtensionInspectorTabs(registry, 1 as SpanRef)).toEqual([]);
    expect(resolveTraceViewerExtensionInspectorTabs(registry, 2 as SpanRef)[0]?.content).toBe(
      'Known span 2',
    );
  });

  it('provides semantic light and dark defaults with host color overrides', () => {
    expect(createTraceViewerExtensionTheme({ mode: 'light' })).toMatchObject({
      mode: 'light',
      fontFamily: 'system-ui, sans-serif',
      colors: {
        foreground: [15, 23, 42, 255],
        accent: [37, 99, 235, 255],
      },
    });
    expect(
      createTraceViewerExtensionTheme({
        mode: 'dark',
        colors: { accent: [1, 2, 3, 4] },
      }),
    ).toMatchObject({
      mode: 'dark',
      colors: {
        foreground: [241, 245, 249, 255],
        accent: [1, 2, 3, 4],
      },
    });
  });

  it.each([
    {
      label: 'extension namespace',
      extension: createTraceViewerExtension({
        id: 'Invalid Extension',
        preparedData: null,
      }),
      message: 'Invalid trace viewer extension id',
    },
    {
      label: 'track namespace',
      extension: createTraceViewerExtension({
        id: 'namespaced',
        preparedData: null,
        tracks: [{ id: 'foreign:track', label: 'Foreign', kind: 'leaf', type: 'custom' }],
      }),
      message: 'track id "foreign:track" must start with "namespaced:"',
    },
    {
      label: 'deck layer namespace',
      extension: createTraceViewerExtension({
        id: 'namespaced',
        preparedData: null,
        layerGroups: [
          {
            id: 'namespaced:group',
            buildLayers: () => [new ScatterplotLayer({ id: 'foreign-layer', data: [] })],
          },
        ],
      }),
      message: 'deck layer id "foreign-layer" must start with "namespaced:"',
    },
  ])('rejects an invalid $label', ({ extension, message }) => {
    expect(() =>
      createTraceViewerExtensionRegistry({
        extensions: [extension],
        theme: createTraceViewerExtensionTheme({ mode: 'light' }),
      }),
    ).toThrow(message);
  });

  it('rejects duplicate registrations and missing linked tracks', () => {
    const first = createTraceViewerExtension({ id: 'duplicate', preparedData: null });
    expect(() =>
      createTraceViewerExtensionRegistry({
        extensions: [first, first],
        theme: createTraceViewerExtensionTheme({ mode: 'light' }),
      }),
    ).toThrow('Duplicate trace viewer extension registration id "duplicate".');

    const missingTrack = createTraceViewerExtension({
      id: 'missing-track',
      preparedData: null,
      layerGroups: [
        {
          id: 'missing-track:group',
          trackId: 'missing-track:unknown',
          buildLayers: () => [],
        },
      ],
    });
    expect(() =>
      createTraceViewerExtensionRegistry({
        extensions: [missingTrack],
        theme: createTraceViewerExtensionTheme({ mode: 'light' }),
      }),
    ).toThrow('references missing track "missing-track:unknown"');
  });
});

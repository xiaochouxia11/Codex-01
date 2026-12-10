---
sidebar_position: 7
title: Viewer extensions
description: Add custom tracks, themed deck.gl layers, and selected-span inspector tabs from stable prepared data.
---

# Viewer extensions

traces.gl viewer extensions let an application contribute three related surfaces through one typed
registration:

- metadata-only tracks that can be presented with `TraceTrackManager`;
- deck.gl layers placed below or above the built-in trace foreground;
- selected-span inspector tabs resolved from a canonical `SpanRef`.

The [standalone demo](/demo?trace=manual-layout-trace) includes a small midpoint-guide extension.
Its **Reference guides** group owns midpoint and boundary tracks that can be reordered, hidden,
collapsed, or restored from portable presets. Selecting a span reveals an **Extension** tab in the
inspector.

## Register prepared data

Prepare row-scale or graph-scale data in your engine, loader, or application state transition. The
extension callback receives that immutable result and semantic theme tokens; it does not receive a
`TraceGraph`, engine, browser globals, or raw source payload.

```tsx
import { PathLayer } from '@deck.gl/layers';
import {
  createTraceViewerExtension,
  createTraceViewerExtensionRegistry,
  createTraceViewerExtensionTheme,
} from 'traces.gl/trace-layers/react';

const preparedData = {
  markerPaths: [
    [
      [42, -1_000_000],
      [42, 1_000_000],
    ],
  ],
};

const extension = createTraceViewerExtension({
  id: 'latency-guide',
  preparedData,
  tracks: [
    {
      id: 'latency-guide:markers',
      label: 'Latency markers',
      kind: 'leaf',
      type: 'guide',
    },
  ],
  layerGroups: [
    {
      id: 'latency-guide:marker-layers',
      trackId: 'latency-guide:markers',
      placement: 'overlay',
      buildLayers: ({ preparedData, theme }) => [
        new PathLayer({
          id: 'latency-guide:marker-lines',
          data: preparedData.markerPaths,
          getPath: (path) => path,
          getColor: theme.colors.accent,
          getWidth: 1.5,
          widthUnits: 'pixels',
        }),
      ],
    },
  ],
  inspectorTabs: [
    {
      id: 'latency-guide:details',
      label: 'Latency',
      insertBeforeTabId: 'timings',
      render: ({ spanRef, preparedData }) => (
        <div>
          Span {spanRef} · {preparedData.markerPaths.length} prepared markers
        </div>
      ),
    },
  ],
});

const theme = createTraceViewerExtensionTheme({
  mode: 'dark',
  fontFamily: 'Inter, system-ui, sans-serif',
});

const registry = createTraceViewerExtensionRegistry({
  extensions: [extension],
  theme,
  arrangement: { hiddenTrackIds: [] },
});
```

Pass the stable registry generation to `DeckTraceGraph`:

```tsx
<DeckTraceGraph engine={engine} reactConfig={{ extensionRegistry: registry }} />
```

`registry.trackState` is ready for `TraceTrackManager`. Recreate the registry when the host changes
its custom-track arrangement, then persist `registry.trackState.arrangement` if the arrangement
should survive reloads. The [track arrangement guide](./track-arrangements.md) covers groups,
subtree movement, strict saved documents, and the reusable preset selector.

## Resolve inspector tabs

The host owns the selected-span inspector, so it decides when to resolve extension tabs:

```tsx
import {
  resolveTraceViewerExtensionInspectorTabs,
  TraceSpanCard,
} from 'traces.gl/trace-layers/react';

const customTabs =
  selectedSpanRef == null
    ? []
    : resolveTraceViewerExtensionInspectorTabs(registry, selectedSpanRef);

<TraceSpanCard
  traceGraph={traceGraph}
  spanRef={selectedSpanRef}
  interactive
  customTabs={customTabs}
/>;
```

An inspector renderer can return `null` when its prepared data has no content for the selected
span. The callback receives only `preparedData`, `spanRef`, and the semantic theme.

## Stability and safety contract

- Extension ids use lowercase letters, numbers, dots, underscores, or hyphens.
- Every contributed track, layer group, top-level deck layer, and inspector tab id must begin with
  `<extension-id>:`. Registry creation rejects collisions and missing track links.
- Layer builders run once per registry generation. Keep the registry stable during pan, zoom,
  hover, and selection; rebuild it only when prepared data, theme, or track arrangement changes.
- Prepare span arrays, dependency traversals, layout geometry, and indexes before creating the
  extension. Layer builders should only instantiate deck.gl layers over immutable prepared data.
- A layer linked to a hidden or ancestor-suppressed custom track is omitted from the registry's
  visible underlay or overlay arrays.
- The default semantic theme includes foreground, muted foreground, background, surface, accent,
  and border RGBA tokens. Hosts may override individual tokens without hard-coding light-only
  colors in an extension.

Extensions do not change the WebMCP tool allowlist and do not grant an LLM raw-trace, browser,
storage, credential, or page-evaluation access.

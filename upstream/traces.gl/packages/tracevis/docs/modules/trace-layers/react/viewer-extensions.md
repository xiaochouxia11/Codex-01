# Viewer extensions

The `traces.gl/trace-layers/react` entry point exports a typed registry for application-owned custom
tracks, deck.gl layers, and selected-span inspector tabs.

```ts
const extension = createTraceViewerExtension({
  id: 'my-extension',
  preparedData,
  tracks,
  layerGroups,
  inspectorTabs,
});

const registry = createTraceViewerExtensionRegistry({
  extensions: [extension],
  theme: createTraceViewerExtensionTheme({ mode: 'dark' }),
  arrangement,
});
```

`DeckTraceGraphReactConfig.extensionRegistry` consumes `underlayLayers` and `overlayLayers` without
rebuilding them during viewport interaction. The host can render `registry.trackState` with
`TraceTrackManager`, and can call `resolveTraceViewerExtensionInspectorTabs(registry, spanRef)` when
its selected-span inspector is visible.

## Prepared-data boundary

`createTraceViewerExtension` binds one generic `preparedData` type across layer and inspector
callbacks. The callbacks receive no raw graph or engine. Build span collections, layout geometry,
and indexes before registration; layer callbacks should only instantiate deck.gl layers from that
immutable data.

Registry creation validates:

- a lowercase extension namespace;
- `<extension-id>:` prefixes on track, layer-group, top-level deck-layer, and inspector-tab ids;
- unique ids across the complete registry;
- existing custom tracks for track-linked layer groups;
- valid track hierarchy and host-owned arrangement through `buildTracePreparedTrackState`.

Layer groups default to `overlay` and may choose `underlay`. Track-linked groups are absent from the
render arrays whenever their prepared track row is hidden or suppressed by an ancestor.

## Theme contract

`createTraceViewerExtensionTheme` supplies semantic RGBA tokens for light and dark modes:
`foreground`, `mutedForeground`, `background`, `surface`, `accent`, and `border`. It also carries the
viewer font family. Applications may override individual colors.

Create a new registry only when prepared data, semantic theme, or custom-track arrangement changes.
Keep the registry object stable through pan, zoom, hover, and selection so deck.gl retains the layer
instances and attributes.

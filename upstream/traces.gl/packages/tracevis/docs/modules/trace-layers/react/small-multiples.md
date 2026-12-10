# Trace Small Multiples

`TraceSmallMultiplesViewer` renders up to eight independently prepared `TraceEngine` instances in
a responsive grid. Each trace keeps its own graph, selection, prepared scene, and deck.gl surface;
the shared controller coordinates only bounded metadata and visible time windows.

Use the detailed two-trace comparison workflow when you need semantic matching, delta overlays, or
the comparison inspector. Small multiples are intended for visually scanning three or more traces
with the same time relationship.

## Render a synchronized grid

The host owns trace acquisition and one engine per trace:

```tsx
import { TraceSmallMultiplesViewer } from 'traces.gl/trace-layers/react';
import { createEmbeddedTraceEngine } from 'traces.gl/trace-layers/trace';

const items = loadedTraces.map(({ id, label, traceGraph }) => ({
  id,
  label,
  sourceKind: 'chrome-trace',
  engine: createEmbeddedTraceEngine({ traceGraph }),
}));

<TraceSmallMultiplesViewer
  items={items}
  host={{ displayMode: 'inline' }}
  themeMode="dark"
  alignmentMode="starts"
  synchronizeViewports
  onControllerChange={(controller) => hostBridge.attachSmallMultiples(controller)}
/>;
```

Keep the `items` array and each engine stable while its trace remains mounted. Supply a new item
array when an engine is rebound to an immutable replacement graph so the coordinator can refresh
its bounded trace extents. The viewer does not fetch traces, create URLs, or retain raw trace rows.
Use `themeMode` for the semantic React surface and pass the matching deck.gl widget theme through
`reactConfig.deckWidgetTheme` when the host customizes renderer chrome.

Use `primaryReactConfig` for application widgets that must appear exactly once, such as a shared
trace catalog or settings sidebar. It applies only to the first card and falls back to
`reactConfig` when omitted; every other card continues to use the shared `reactConfig`.

## Alignment modes

The toolbar and `TraceSmallMultiplesController` expose three deterministic mappings:

- `starts` preserves duration and offsets each visible window by the difference between trace
  starts.
- `bounds` maps the visible window's normalized position in the source bounds into each target's
  bounds.
- `absolute` forwards timestamps unchanged.

Changing the alignment mode, or re-enabling synchronization, immediately reapplies the active
trace's current window. **Fit all** restores each viewer to its own local bounds. Programmatic
viewport echoes remain followers instead of becoming new source updates. Pointer, wheel, or focus
interaction makes that card the active source before its viewport changes, preventing feedback
loops while preserving bidirectional control.

For custom renderers, use `mapTraceSmallMultiplesTimeWindow` and
`TraceSmallMultiplesController` directly. Attach each mounted `EmbeddedTraceController` by stable
trace id and invoke the returned idempotent detach function when its viewport unmounts. Dispose the
coordinator when the session ends. A non-React host calls `setActiveTrace(traceId)` before applying
user-driven viewport changes from a different mounted surface.

## Responsive layout and bounds

`buildTraceSmallMultiplesLayout` is a pure renderer-independent layout helper. It preserves input
order, chooses between one and three columns by default, and returns zero-based row and column
placements. Both the helper and controller enforce `MAX_TRACE_SMALL_MULTIPLES`, currently eight,
and reject empty, whitespace-padded, duplicate, non-finite, or unordered identity and extent
inputs.

The coordinator retains at most eight embedded controllers, subscriptions, finite trace extents,
and visible windows. It does not retain a comparison match index, scan graphs, copy Arrow tables,
or combine deck scenes. Every card continues to use the normal engine-prepared rendering pipeline.

## Renderer boundary

Small multiples are renderer-neutral coordination, not a WebGPU backend. The current React viewer
uses the same `DeckTraceGraph` path as other embedded traces.gl viewers. WebGPU parity is deliberately
deferred until traces.gl upgrades to the future deck.gl renderer architecture; the controller and
layout contracts do not depend on WebGL2 or WebGPU and should survive that migration.

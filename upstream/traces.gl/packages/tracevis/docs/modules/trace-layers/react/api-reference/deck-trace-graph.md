# DeckTraceGraph

`DeckTraceGraph` is the main traces.gl React component for rendering one mounted `TraceEngine`
through the shared deck.gl trace layers.

Import it from the traces.gl package:

```tsx
import { DeckTraceGraph } from 'traces.gl/trace-layers/react';
import { TraceEngine } from 'traces.gl/trace-layers/trace';
```

Use this page for the traces.gl-owned React integration surface. For the underlying data model and
layout contracts, use:

- [TraceGraph docs](../../trace/api-reference/trace-graph.md)
- [TraceLayout docs](../../trace/api-reference/trace-layout.md)
- [TraceVisSettings docs](../../trace/api-reference/trace-vis-settings.md)
- [TraceEngine operations](../../trace/developer-guide/trace-engine-operations.md)

Sources:

- [component](../../../../../src/community/trace-layers/react/components/deck-trace-graph/deck-trace-graph.tsx)
- [public React exports](../../../../../src/community/trace-layers/react/index.ts)

## Ownership

`TraceGraph` owns normalized graph access and persistent filtering. `TraceEngine` owns mounted
selection, focus, dependency overlays, collapse refs, active layouts, and explicit render data.
`DeckTraceGraph` is the React renderer around that engine plus React-only card, widget, tooltip,
help, omnibox, and imperative-ref integration.

The app no longer passes graph, settings, selection, or collapse props through `DeckTraceGraph`.
It synchronizes durable inputs into the engine and persists semantic engine updates.

## Props

The full source type is the contract. The public React surface is intentionally small:

```ts
export type DeckTraceGraphProps = {
  engine: TraceEngine;
  className?: string;
  reactConfig?: DeckTraceGraphReactConfig;
};
```

`DeckTraceGraphReactConfig` contains React-only integration points:

- process info, trace span card options, picked-object adapters, trace event cards, and JSON
  extraction
- time-range callbacks, memory/filter report providers, and process-info clicks
- optional `onToggleTopologySpanGroup` callbacks for reversible topology count badges
- keyboard shortcuts, help links, URL parameter docs, OmniBox hooks, settings config, and widgets
- deck widget theme, control placement, overview markers and ranges, and trace event double-clicks
- a stable `extensionRegistry` containing validated custom underlays, overlays, and track metadata;
  see [Viewer extensions](../viewer-extensions.md)

### Visualization palettes

The library exports reusable light and dark palettes, including canvas, timeline, labels,
separators, and black-on-yellow measurement values. They do not require demo CSS variables.

```tsx
import {
  DARK_TRACE_VISUALIZATION_THEME,
  LIGHT_TRACE_VISUALIZATION_THEME,
} from 'traces.gl/trace-layers/react';

<DeckTraceGraph
  engine={engine}
  reactConfig={{
    visualizationTheme: isDark ? DARK_TRACE_VISUALIZATION_THEME : LIGHT_TRACE_VISUALIZATION_THEME,
  }}
/>;
```

These palettes configure visualization rendering, not the host application's CSS or deck widget
theme. Hosts can extend a preset with their own color overrides; keep the resulting object stable
between theme changes. Activity-category colors remain a separate span color scheme.

### Engine actions

Selection and collapse are engine actions:

```ts
engine.dispatch({ type: 'selectSpan', spanRef, isExtendedSelection: shiftKey });
engine.dispatch({ type: 'toggleProcess', graphIndex, processRef });
engine.dispatch({ type: 'toggleThread', graphIndex, threadRef });
```

Span and lane-overflow context menus support progressive folding. Overflow notices report both
hidden lanes and hidden spans and explain whether clicking unfolds their process or thread.
Hovering an overflow notice shows **Right click to remove or change folding**.
Combined-thread layouts offer **Unfold Process**, **Show N More Lanes**, and **Hide N More Lanes**.
Separate-thread layouts offer only **Unfold Thread**, **Show N More Thread Lanes**, and **Hide N
More Thread Lanes**. A span's **Hide Lanes Below This Span** action applies only to the process or
thread rendered in the current layout. Unfold and incremental actions report the exact number of
lanes that will actually change, up to ten lanes per increment; they never hide the final visible
lane, and actions with no remaining available lanes are omitted. Combined layouts count the visible
process row rather than hidden per-thread metadata. All actions preserve unrelated graph, process,
and thread folds. Folded rows reserve exactly one lane for their overflow notice without adding an
extra empty lane below the process.

Hosts can reveal a navigation target without changing selection by dispatching
`{ type: 'revealSpan', graphIndex, spanRef }`. The engine opens only the span's collapsed process,
thread, and necessary lane depth. Initial deep-link selections and selected search results
automatically reveal spans deeper than Overview's lane cap in both thread layouts. Spans excluded
by graph filters do not override those filters.

Interactive span inspectors and span-search results show a compact eye indicator. Hovering or
focusing the indicator reports **Span Visibility** as **Not Loaded**, **Filtered** with the active
filter reasons, **Folded**, or **Visible**. Search-result visibility is read from the current
immutable layout without materializing span rows. Folding does not hide a span from the trace graph
or change active filters. Apps can supply compact inspector actions that render alongside the span
name without introducing a separate button row.

Inspector dependency and child table filters belong to the inspected span. Their content is keyed by
span reference, preserving filter text when the same span rerenders and clearing it immediately
when inspection moves to another span without synchronization effects.

Apps subscribe to `TraceEngineUpdate` when they need durable URL or store persistence. They should
not mirror selected dependency refs, focused refs, collapse refs, active layouts, or render data in
React state.

## Rendering Behavior

Timeline navigation uses deck.gl `maxBounds` as its single source of truth. Drags and flings in the
main timeline or full-canvas interaction capture can briefly stretch beyond those bounds with
progressive resistance before springing back; bounded panning uses 900 ms of inertia with a smooth
rebound. Synchronized view-state updates do not interrupt the rebound, while a new drag can still
cancel it immediately. The run-event strip is 24 px high, and vertical navigation preserves enough
top clearance to scroll the first process fully into view. Legend and header insets are accounted
for automatically. Keyboard navigation, programmatic view updates, the minimap, and unbounded
views retain their existing behavior; no experimental setting is needed.

Hover cards are rendered through a deck.gl `PopupWidget` bridge instead of a React portal. The
component resolves hover anchors from deck picking coordinates, preferring pointer-derived
`viewport.unproject([x, y])` positions so the popup arrow stays near the hovered cursor rather than
snapping to object-center coordinates. The popup widget is kept outside the interaction-capture
container so legend, header, and minimap hover cards render without clipping.

When a prepared process row contains topology-contracted groups, its visible representative spans
receive sparse, pickable count badges. Hovering a badge explains the group and previews up to two
represented spans using ordinary span-name badges. Clicking it calls
`reactConfig.onToggleTopologySpanGroup` without changing span selection; the host owns the expanded
representative refs and synchronizes the resulting filtered graph back into `TraceEngine`.

When `settings.trackAggregationMode` is `combine-threads`, `DeckTraceGraph` collapses the
scrollable thread legend so the main timeline, header, and event strip can use the full deck width.
Process labels remain visible through a narrow overlay, and their expand/collapse interactions stay
available through engine actions.

When the overview minimap is enabled, the minimap uses translucent blended polygons for temporal
ranges outside the current main viewport and for ranges outside the loaded content window. Boundary
lines and labels render separately above those shaded ranges. Focus selection may hide the overview
without changing the durable `showOverview` setting.

When default widgets are enabled, the shared context menu preserves span-selection actions on the
main canvas. Hosts can additionally provide `onOverviewTimeContextMenuSelect` and
`overviewTimeContextMenuLabel` in `reactConfig` to offer a caller-owned action for empty minimap
picks. The selected time comes from the pointer position, is converted to an absolute timestamp
using the trace origin, and is clamped to the complete `overviewTimeRange`; no minimap action is
shown without that range.

## Search And Hidden Results

Built-in OmniBox span search calls `TraceGraph.searchSpans(...)`, which enumerates loaded chunk/store
rows rather than only the current visible graph. Hover a result, use the arrow keys, or use the
previous/next controls to temporarily preview its visible span without closing the dropdown or
changing selection. `Escape` restores the original viewport; clicking a result or pressing `Enter`
commits the selection. Hidden-span reasons such as `Hidden by: time window`, `Hidden by: span-name
filter`, and `Hidden by: filename filter` appear in the visibility icon tooltip rather than the
result description. Selecting a hidden loaded span opens the exact span in the inspector while
navigation uses the closest visible descendant or ancestor when one exists.

Applications can attach `externalOmniBoxSearchProvider` in `reactConfig` for host-owned non-span
results. The provider receives the raw query, the normalized `matchesQuery` predicate used by
built-in search, and the requested result limit.

## Host Adapters

traces.gl renders generic trace objects. Host applications can unwrap custom deck payloads before
traces.gl handles hover or selection:

```ts
import type {
  DeckTraceGraphPickedObject,
  DeckTraceGraphPickedObjectResolver,
} from 'traces.gl/trace-layers/react';

const resolvePickedTraceObject: DeckTraceGraphPickedObjectResolver = (object) =>
  object && typeof object === 'object' && 'sourceSpan' in object
    ? (object as { sourceSpan?: DeckTraceGraphPickedObject }).sourceSpan
    : undefined;
```

Graph-global events are generic by default. Source-specific metadata belongs in a host renderer:

```tsx
<DeckTraceGraph
  engine={engine}
  reactConfig={{
    renderTraceEventCard: (event, labels) =>
      event.userData?.kind === 'release' ? (
        <ReleaseEventCard event={event} labels={labels} />
      ) : undefined,
  }}
/>
```

Returning `undefined` falls back to the shared event card. Returning `null` suppresses the card.

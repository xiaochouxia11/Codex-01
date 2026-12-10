# TraceEngine and prepared render state

`TraceEngine` is the mounted, non-React owner of selection, collapse, layout, and prepared render
state. It is exported from `traces.gl/trace-layers/trace`.

## Runtime position

```text
TraceDataset + TraceViewSnapshot
  -> TraceGraph
  -> TraceEngine
  -> TraceViewState
      - active TraceLayout[]
      - metadata-only TracePreparedTrackState[]
      - foreground/overview TracePreparedGraphScene[]
      - TracePreparedPathData
  -> deck.gl layers / DeckTraceGraph
```

`TraceEngine` consumes already-normalized `TraceGraph` instances. It does not load chunks,
build filters, or parse source data.

## Construction and updates

```ts
const engine = new TraceEngine({
  traceGraph,
  secondaryTraceGraph,
  traceStyle,
  paths,
  settings,
  defaultExpandProcess,
});

engine.sync(nextInputs);
engine.dispatch({ type: 'selectSpan', spanRef });
const unsubscribe = engine.subscribe((update) => {
  render(update);
});
```

| API                                            | Use                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| `new TraceEngine(inputs)`                      | Create mounted state from durable host inputs.                           |
| `sync(inputs)`                                 | Synchronize host-owned graphs, settings, paths, and persisted selection. |
| `dispatch(action)`                             | Apply mounted interactions such as selection or process expansion.       |
| `subscribe(listener)`                          | Observe semantic engine updates.                                         |
| `getSnapshot()`                                | Read the latest immutable renderer snapshot.                             |
| `getActiveLayouts()`                           | Read the `TraceLayout[]` currently consumed by renderers.                |
| `getPreparedTrackStates()`                     | Read ordered, metadata-only track states aligned to the trace graphs.    |
| `getSelectedSpanRefs()` / `getSelectedSpans()` | Read canonical and display-oriented selection.                           |
| `getFocusedSelectionSpanRefs()`                | Read refs driving a focused layout.                                      |
| `getSerializedExpandedProcessIds()`            | Persist expansion state at the host boundary.                            |
| `getDiagnostics(options)`                      | Read counts/timings; retained-size estimation is opt-in.                 |

`TraceEngineAction` covers selection, clear-selection, process expand/collapse, focused layout,
and related mounted interactions. Use `sync` for durable host changes and `dispatch` for
mounted interaction ownership.

## Render-facing types

| Type                      | Meaning                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `TraceViewState`          | Immutable render-facing state with base layouts, active layouts, focused refs, and one render snapshot.                               |
| `TraceRenderSnapshot`     | Foreground scenes, overview scenes, path data, and derived event/instant/counter data aligned to layouts.                             |
| `TracePreparedTrackState` | Ordered, metadata-only track rows plus stable-ID ordering, visibility, and collapse arrangements.                                     |
| `TracePreparedGraphScene` | One layout plus row-aligned process inputs, visible cross-process refs, binary dependency data, model matrix, and minimap indicators. |
| `TracePreparedPathData`   | Critical-path span and dependency sources projected from the primary graph.                                                           |

The prepared scene is the deck boundary. Layers consume its row-aligned/binary inputs instead of
reconstructing graph semantics or materializing `JSONTrace` rows during rendering.

## Prepared track state

`TraceTrackDescriptor` describes a stable track identity, label, semantic type, optional group
parent, and canonical process or thread owner ref. `TraceTrackArrangement` stores presentation
state separately as `trackOrder`, `hiddenTrackIds`, and `collapsedTrackIds`; ordering never
changes source process identities, ingestion slots, Arrow chunks, or span ownership.

`buildTracePreparedTrackState` reconciles any host-owned descriptor list and arrangement into
immutable `TracePreparedTrackRow` values with hierarchy depth, root ownership, direct hidden and
collapsed flags, inherited ancestor suppression, and effective visibility. Directly hidden rows
remain addressable so a Track Manager can offer show controls, while
`isSuppressedByAncestor` keeps descendants of hidden or collapsed groups out of the presented
hierarchy even when those descendants are also directly hidden.

`buildTraceGraphTrackState` adapts canonical process metadata and refs into the same generic
contract. `TraceViewState` performs that preparation once per graph, and
`engine.getPreparedTrackStates()` publishes the prepared states directly to React and non-React
consumers without materializing span rows.

## Invalidation rules

- New dataset or new `TraceViewSnapshot`: construct/sync a new `TraceGraph`, then sync the
  engine.
- Filter change: rebuild `TraceViewSnapshot` and `TraceGraph` first.
- Collapse, selection, paths, or settings: dispatch/sync the engine; it decides whether it can
  publish an overlay-only update or must rebuild layout/prepared data.
- Viewport pan/zoom: keep it in deck/controller state; it does not rebuild graph data.

Related pages: [TraceGraph](./trace-graph.md),
[TraceLayout](./trace-layout.md),
[Rendering trace graphs](../../layers/developer-guide/rendering-trace-graphs.md), and
[layers API](../../layers/api-reference/layers-and-controllers.md).

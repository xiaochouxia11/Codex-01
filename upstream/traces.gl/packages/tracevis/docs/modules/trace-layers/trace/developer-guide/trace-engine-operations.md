# TraceEngine Operations

This page defines the mounted `TraceEngine` operations that layout code and application adapters
must support while span positioning and layout recalculation are simplified.

The mounted application boundary is one mutable `TraceEngine`:

- hosts own durable inputs: immutable `TraceGraph` snapshots, settings, URL/store-selected span
  refs, and persisted expanded process ids
- `TraceGraph` owns loaded graph access, persistent filtering, and dependency projection
- `TraceEngine` owns mounted selection, focus, dependency overlays, collapse refs, layouts, and
  explicit foreground/overview/path render data
- renderers read the current engine snapshot and dispatch semantic engine actions

The app does not reconstruct focus, collapse, or dependency-overlay state after every click.
It persists only durable engine updates that belong at URL or store boundaries.

Related pages:

- [TraceGraph](../api-reference/trace-graph.md)
- [TraceLayout](../api-reference/trace-layout.md)
- [TraceVisSettings](../api-reference/trace-vis-settings.md)
- [DeckTraceGraph](../../react/api-reference/deck-trace-graph.md)
- [TraceChunkData ingestion](./trace-chunk-data-ingestion.md)
- [Trace loading](./trace-loading.md)

## Canonical View Pipeline

Every supported operation fits this path:

```text
source payloads
  -> TraceChunkData
  -> TraceChunkStore retains chunks + caller materializes TraceDataset
  -> TraceGraph({ traceDataset, traceStore }, traceViewSnapshot?)
  -> TraceEngine.sync(inputs)
  -> TraceEngine snapshot: active layouts + foreground/overview/path render data
  -> renderer
```

The durable `TraceEngineInputs` are:

- displayed `TraceGraph` snapshots
- `TraceVisSettings`, trace style, color scheme, paths, and optional timing key
- canonical selected `SpanRef`s synchronized from URL or store state
- persisted expanded or collapsed process ids
- selection policy: `raw`, `immediate-visible-dependencies`, or `dependency-chain`

Mounted renderer state stays in the engine. `TraceEngine.dispatch(...)` handles span, dependency,
process, and thread interactions; `TraceEngine.subscribe(...)` emits semantic updates for the host
to persist when selection refs or expanded process ids changed.

## Supported Operations

| Operation                                             | Host responsibility                                                                                                                      | TraceEngine responsibility                                                                                  | Layout consequence                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Initial or replacement graph load                     | Publish immutable `TraceDataset`, pair it with the source store when needed, and construct a `TraceGraph`.                               | `sync(inputs)` consumes the new `TraceGraph` and rebuilds mounted graph-local refs.                         | Build new base layouts.                                                |
| Incremental loading                                   | Add normalized chunks to `TraceChunkStore`, select the visible window, materialize `TraceDataset`, then construct the next `TraceGraph`. | Consume the new `TraceGraph` exactly like a static load.                                                    | Build base layouts for the new graph.                                  |
| Process expand or collapse                            | Persist serialized expanded process ids from engine updates.                                                                             | Dispatch `setAllProcessesExpanded` or `toggleProcess`; engine owns ref-native collapse state.               | Rebuild base vertical structure; graph filtering does not change.      |
| Thread lane expand or collapse                        | No ref-by-ref host state.                                                                                                                | Dispatch `toggleThread`; engine prunes stale thread refs after layout rebuilds.                             | Rebuild base vertical structure; graph filtering does not change.      |
| Persistent span filtering                             | Construct a new `TraceGraph` with changed filter options.                                                                                | Consume the filtered `TraceGraph`.                                                                          | Rebuild base layouts from the filtered graph.                          |
| Layout-affecting settings                             | Synchronize changed `TraceVisSettings`.                                                                                                  | Compare direct layout fields and own only the current immutable base layouts.                               | Rebuild base layouts only when direct layout inputs changed.           |
| Timing or dependency geometry setting                 | Synchronize changed timing key or dependency geometry setting.                                                                           | Rebuild prepared binary geometry through the same engine build path.                                        | Prepared binary coordinates change; graph filtering does not change.   |
| Normal span selection                                 | Persist canonical selected `SpanRef`s from semantic engine updates.                                                                      | Dispatch `selectSpan` or `setSelection`; apply the configured selection policy.                             | No focused layout by itself.                                           |
| Dependency overlay selection                          | Persist only selected span refs when needed by host UX.                                                                                  | Keep visible same-process and cross-process dependency refs plus directions inside mounted selection state. | No focused layout by itself; endpoints participate if focus is active. |
| Focus selection, such as shift-click                  | Persist canonical selected refs only if the host wants deep links.                                                                       | Dispatch `selectSpan` with `isExtendedSelection`; engine derives temporary lane and span filters.           | Build temporary focused layouts from current base layouts.             |
| Clear focus or selection                              | Persist cleared selected refs if needed.                                                                                                 | Dispatch `clearSelection`; engine clears focused refs and dependency overlays.                              | Use current base layouts when direct layout inputs are unchanged.      |
| Pan, zoom, hover, inspector, or breadcrumb navigation | Update viewport or React-only UI state.                                                                                                  | Renderer reads existing refs, prepared binary geometry, and card models from the engine snapshot.           | No layout rebuild unless another supported engine input changed.       |

Progressive lane-fold state stays inside `TraceEngine`; hosts do not mirror per-process or
per-thread lane indices. Dispatch `setSpanLaneFold` with `unfold-process`, `fold-process`, or
`fold-thread` to fold relative to a selected span. Dispatch `adjustLaneFold` with canonical
`processRef`, optional `threadRef`, and `laneCount: 10` to unfold an owner or progressively reveal
or hide ten lanes. Use process-wide modes in combined-thread layouts; thread-specific modes belong
only to separate-thread layouts. Dispatch `revealSpan` before
navigating to reopen only the target process, thread, and minimum required lane depth without
changing selection. Dispatch `resetSpanLaneFolds` when an application explicitly restores its global
lane limit.

When a filtered graph, thread-aggregation mode, lane-ordering policy, or parent-direction policy
changes, a selected span that remains visible to the graph is automatically revealed at its newly
assigned lane depth. If the span is filtered out, selection is preserved without unfolding its
process or overriding the active filter.

## Selection Policies

Selection policy runs on engine actions, not during React render:

- `raw` keeps only refs supplied by the action
- `immediate-visible-dependencies` selects visible incoming and outgoing dependencies touching the
  primary selected span
- `dependency-chain` traverses graph-native dependency chains using optional keywords, such as
  `PARENT`

Normal dependency-chain selection may show dependency overlays without entering focused relayout.
Focused relayout begins only when the action requests extended selection, such as shift-click.

For inspection rather than relayout, construct a `TraceDependencyTraversalController` around the
mounted engine. It watches only primary graph/selection identity and prepares an immutable bounded
upstream/downstream projection outside React rendering. Depth, related-span, and inspected-
dependency budgets apply independently in each direction; cycles and reconvergent paths are
retained as bounded repeated-edge metadata instead of recursively expanding the same span. Dispose
the controller when replacing the engine.

For weighted path analysis, construct `TraceCriticalPathController` around that traversal
controller. The default semantics add span duration and dependency wait time; adapters may define
eligible edges and bounded non-negative weights. The controller analyzes only the immutable
bounded projection, publishes the existing `TracePath` render contract, and reports truncated,
cyclic, unavailable, or invalid-semantics outcomes without graph traversal in React.

## Host Persistence

Applications subscribe to semantic engine updates and persist only durable data:

```ts
const unsubscribe = engine.subscribe((update) => {
  if (update.selectionChanged) {
    store.setSelectedSpanRefs([...update.selectedSpanRefs]);
  }
  if (update.expandedProcessIdsChanged) {
    store.setExpandedProcessIds([...update.serializedExpandedProcessIds]);
  }
});
```

The host may serialize source ids for URLs, but mounted rendering resolves back to `SpanRef`s before
calling `engine.sync(...)`. Selected dependency refs, focused refs, collapse refs, active layouts,
render data, and build diagnostics remain engine reads rather than parallel app state.

Mutable loading services follow the same boundary. Keep `TraceChunkStore` in a bounded
`TraceChunkStoreSlot` for the active trace identity; persist only the immutable published dataset
plus a small identity/revision signal in application state. React consumers that need source lookup
can subscribe to that slot and pair its current store with the published dataset snapshot.

Memory diagnostics follow the same ownership boundary. `TraceChunkStore.getDiagnostics()` reports
cheap live store counters, the host may add an on-demand bounded payload-size snapshot for retained
trace data, `TraceGraph` contributes the active visualization-window estimate, and
`TraceEngine.getDiagnostics()` reports mounted selection/layout/render-data counters plus last
build timings. Retained viewer-state estimates are optional TraceEngine diagnostics and must only
run when the memory infobar explicitly requests them; they do not belong on trace load or engine
sync paths. The memory infobar should read these on demand; it should not persist a copied
viewer-state mirror in the application store.

## Focus Selection Contract

Focus selection is a temporary lane and span filter used by extended gestures.

It is intentionally layout-only:

- keep the source `TraceGraph` unchanged
- keep the current engine-owned base `TraceLayout`s unchanged
- derive focused span refs from selected spans, extended chain spans, and selected dependency
  endpoints
- build focused layouts from those explicit current base layouts
- render focused layouts until focus clears

Clearing focus uses the current base layouts instead of reconstructing the original graph or
replaying application-specific layout logic. `TraceViewState` does not retain a previous state or
serialize a graph/settings/collapse key to decide this; the mounted engine passes its current
immutable base layouts only while direct layout inputs still match.

## Incremental Loading Contract

Incremental loading is a data operation, not a layout mode:

1. choose or update a `TraceWindow`
2. normalize source responses into `TraceChunkData`
3. let `TraceChunkStore` retain ready chunks
4. select the visible descriptors and materialize immutable `TraceDataset` with the source materializer
5. pair that dataset with the source store and construct the next `TraceGraph`
6. synchronize that graph through the same `TraceEngine` path as static graphs

Do not append deck layers, span positions, or layout rows directly from a chunk callback. Stable
chunk-backed refs and immutable datasets are the handoff between loading and layout.

## Simplification Boundary

The public viewer path converges on:

- `TraceGraph` for runtime graph access and persistent graph filtering
- `TraceEngine` for mounted interaction, collapse, layout, render data, and diagnostics
- `DeckTraceGraph` for the standard React renderer around one mounted engine

`buildTraceLayouts(...)`, `buildTraceLayoutForSpanRefs(...)`, and `rebuildTraceLayoutGeometry(...)`
remain lower-level layout APIs for non-standard renderers and focused tests. New app-visible
operations should extend this operation contract and fit the engine pipeline instead of adding
another application-owned layout path.

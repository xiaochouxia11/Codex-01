# Trace Layers API reference

This index follows the public <code>traces.gl/trace-layers/\*</code> entrypoints. Start with
the [top-level documentation map](../../../README.md) for the end-to-end ownership pipeline.

## Trace runtime

- [TraceChunkData](../trace/api-reference/trace-chunk-data.md): parser-local handoff consumed by
  <code>TraceChunkStore</code>.
- [TraceChunkStore](../trace/api-reference/trace-chunk-store.md): retained chunks, stable refs,
  loading, selection, and materialization.
- [TraceDataset and Arrow chunks](../trace/api-reference/arrow-trace.md): immutable columnar
  storage assembled from ready chunks.
- [TraceViewSnapshot](../trace/api-reference/trace-view-snapshot.md): visibility masks for one
  dataset and filter plan.
- [TraceGraph](../trace/api-reference/trace-graph.md): runtime query facade over one dataset and
  snapshot.
- [TraceEngine and prepared render state](../trace/api-reference/trace-engine.md): mounted layout,
  selection, collapse, and prepared deck-scene ownership.
- [Trace streaming sessions](../trace/api-reference/trace-stream-session.md): additive live
  ingestion.
- [TraceLayout](../trace/api-reference/trace-layout.md): layout geometry and prepared-binary
  boundary.
- [Trace style](../trace/api-reference/trace-style.md): shared style, labels, and color schemes.
- [TraceVisSettings](../trace/api-reference/trace-vis-settings.md): shared visualization settings.
- [Trace objects](../trace/api-reference/trace-objects.md): normalized process, thread, span, and
  dependency types.
- [Trace IDs](../trace/api-reference/trace-ids.md): branded identifiers and conversion helpers.
- [JSONTrace](../trace/api-reference/json-trace.md): JSON ingestion/export contract.

## Deck integration

- [Layers and controllers overview](../layers/api-reference/layers-and-controllers.md): public
  exports and the intentionally narrow renderer boundary.
- [ImperativeDeckController](../layers/api-reference/imperative-deck-controller.md): app-level
  command routing to the mounted viewer.
- [DeckTraceGraphController](../layers/api-reference/deck-trace-graph-controller.md): pure
  orthographic view-state math.
- [TimeMeasureLayer](../layers/api-reference/time-measure-layer.md): time-range overlay.
- [DeckTraceGraph](../react/api-reference/deck-trace-graph.md): traces.gl React integration.

## Upstream compatibility note

This local API map is compared against the deck.gl-community trace-layers docs, but only pages for
APIs exported by this package are carried here. Upstream-only low-level layers such as
<code>TraceGraphLayer</code>, <code>TracePreparedStateLayer</code>, and
<code>TraceStoreLayer</code> are not local public APIs.

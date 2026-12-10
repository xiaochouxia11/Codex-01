# Trace Layers documentation

traces.gl turns source-specific trace records into stable, columnar runtime data before deck.gl
sees them. The hot rendering path never needs to rebuild a JSON object graph or understand a
source format.

traces.gl builds on the vis.gl and deck.gl-community ecosystem. It keeps trace-domain
logic—source normalization, trace graph and layout semantics, prepared trace scenes, and
trace-aware viewer composition—in this package. Generic deck.gl rendering primitives that are
useful beyond trace viewing should be upstreamed to deck.gl-community and consumed here.

## End-to-end ownership pipeline

![Ownership pipeline from Source payload through Source ingester, TraceChunkData, TraceChunkStore, TraceChunk and TraceDataset. TraceDataset feeds TraceGraph directly and through TraceViewSnapshot. TraceGraph feeds TraceEngine, TraceViewState, deck.gl layers and DeckTraceGraph.](./assets/ownership-pipeline.svg)

The important split is:

- `TraceChunkData` is parser-local and is consumed by the store.
- `TraceChunkStore` owns stable chunk slots, owner refs, readiness, and retained payloads.
- `TraceDataset` is one immutable Arrow-backed storage snapshot assembled from ready chunks.
- `TraceViewSnapshot` owns the visibility masks for one dataset and filter plan.
- `TraceGraph` borrows that exact dataset and snapshot to expose narrow runtime queries.
- `TraceEngine` owns mounted interaction state and publishes `TraceViewState`.
- `TraceViewState` carries `TraceLayout` plus prepared graph scenes that deck.gl can render.

## Read by task

| If you need to understand…                              | Start here                                                                                               |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| The complete pipeline and ownership boundaries          | This page, then [Architecture notes](./modules/trace-layers/trace/developer-guide/architecture-notes.md) |
| Source payload → parser-local chunk conversion          | [TraceChunkData API](./modules/trace-layers/trace/api-reference/trace-chunk-data.md)                     |
| Chunk loading, selection, retention, or materialization | [TraceChunkStore API](./modules/trace-layers/trace/api-reference/trace-chunk-store.md)                   |
| Immutable Arrow storage and canonical dependency tables | [TraceDataset and Arrow chunks](./modules/trace-layers/trace/api-reference/arrow-trace.md)               |
| Filtering masks and hidden-span provenance              | [TraceViewSnapshot API](./modules/trace-layers/trace/api-reference/trace-view-snapshot.md)               |
| Span/dependency queries and visible refs                | [TraceGraph API](./modules/trace-layers/trace/api-reference/trace-graph.md)                              |
| Layout, selection, prepared scenes, and invalidation    | [TraceEngine API](./modules/trace-layers/trace/api-reference/trace-engine.md)                            |
| Streaming append/upsert sources                         | [Trace streaming sessions](./modules/trace-layers/trace/api-reference/trace-stream-session.md)           |
| What deck.gl consumes                                   | [Rendering trace graphs](./modules/trace-layers/layers/developer-guide/rendering-trace-graphs.md)        |
| Public deck.gl controllers/layers                       | [layers API](./modules/trace-layers/layers/api-reference/layers-and-controllers.md)                      |
| React viewer integration                                | [traces.gl React docs](./modules/trace-layers/react/README.md)                                           |

For a compact list of exported surfaces, use the
[Trace Layers API index](./modules/trace-layers/api-reference/README.md).

## Module map

- [`trace`](./modules/trace-layers/trace/README.md): ingestion contracts, refs, datasets,
  snapshots, graph queries, layout, render-state builders, and streaming sessions.
- [`layers`](./modules/trace-layers/layers/README.md): public deck.gl controllers, view
  helpers, measurement layer, and renderer assumptions.
- [`react`](./modules/trace-layers/react/README.md): `DeckTraceGraph`, cards, inspectors,
  widgets, and host integration.
- [`arrow-utils`](./modules/trace-layers/arrow-utils/developer-guide.md): Arrow table/vector
  helpers used by the columnar runtime.

## API map

| Stage                | Main public API                                                            | Reference                                                                                  |
| -------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Parser handoff       | `TraceChunkData`, `TraceChunk`                                             | [TraceChunkData API](./modules/trace-layers/trace/api-reference/trace-chunk-data.md)       |
| Retained chunks      | `TraceChunkStore`, selection/load types                                    | [TraceChunkStore API](./modules/trace-layers/trace/api-reference/trace-chunk-store.md)     |
| Immutable storage    | `TraceDataset`, Arrow chunk/table types                                    | [TraceDataset and Arrow chunks](./modules/trace-layers/trace/api-reference/arrow-trace.md) |
| Visibility           | `TraceViewSnapshot`, `buildTraceViewSnapshot`                              | [TraceViewSnapshot API](./modules/trace-layers/trace/api-reference/trace-view-snapshot.md) |
| Runtime queries      | `TraceGraph`                                                               | [TraceGraph API](./modules/trace-layers/trace/api-reference/trace-graph.md)                |
| Mounted render state | `TraceEngine`, `TraceViewState`, `TracePreparedGraphScene`                 | [TraceEngine API](./modules/trace-layers/trace/api-reference/trace-engine.md)              |
| Deck integration     | `ImperativeDeckController`, `DeckTraceGraphController`, `TimeMeasureLayer` | [layers API](./modules/trace-layers/layers/api-reference/layers-and-controllers.md)        |
| React integration    | `DeckTraceGraph` and card components                                       | [DeckTraceGraph API](./modules/trace-layers/react/api-reference/deck-trace-graph.md)       |

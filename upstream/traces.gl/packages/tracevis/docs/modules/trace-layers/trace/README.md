# `trace` Documentation

This directory is the source of truth for the shared data model exported from `src/community/trace-layers/trace/index.ts`.

Use these docs when you need to understand the normalized trace types, how layout is built, and how visualization settings affect filtering, collapse, and geometry. Use `docs/modules/trace-layers/react` when the question is about the React application framework or UI integration rather than the shared trace model.

## API reference

- [JSONTrace](./api-reference/json-trace.md): JSON ingestion/export format, materialization helpers, and construction helpers.
- [TraceChunkData](./api-reference/trace-chunk-data.md): parser-local Arrow handoff consumed by
  <code>TraceChunkStore</code>.
- [TraceDataset and Arrow chunks](./api-reference/arrow-trace.md): canonical columnar storage and
  source-adapter handoff.
- [TraceChunkStore](./api-reference/trace-chunk-store.md): retained chunk loading, selection,
  stable refs, readiness, and dataset materialization.
- [TraceViewSnapshot](./api-reference/trace-view-snapshot.md): immutable chunk-local visibility
  masks for one exact dataset.
- [TraceGraph](./api-reference/trace-graph.md): dataset-backed runtime/query facade over canonical
  tables plus one immutable `TraceViewSnapshot`.
- [TraceEngine and prepared render state](./api-reference/trace-engine.md): mounted selection,
  collapse, layout, and prepared deck-scene ownership.
- [Trace streaming sessions](./api-reference/trace-stream-session.md): additive live ingestion that
  publishes immutable dataset/graph snapshots.
- [TraceLayout](./api-reference/trace-layout.md): lane/row layout contract, prepared-binary geometry boundary, and collapse/filter semantics.
- [Trace style](./api-reference/trace-style.md): shared labels, typography, and color schemes.
- [TraceVisSettings](./api-reference/trace-vis-settings.md): shared visualization settings contract and invalidation guidance.
- [Trace objects](./api-reference/trace-objects.md): `TraceProcess`, `TraceThread`, `TraceSpan`, dependency types, `TracePath`, and related object types.
- [Trace IDs](./api-reference/trace-ids.md): branded ID types, `brand`, `unbrand`, and ID-handling guidance.
- [DeckTraceGraph](../react/api-reference/deck-trace-graph.md): traces.gl component doc. This lives under `docs/modules/trace-layers/react` because it is a traces.gl-owned React surface rather than a core `trace` type.

## Developer guides

- [Architecture notes](./developer-guide/architecture-notes.md): first principles for Arrow-native storage, zero-copy boundaries, runtime layering, invalidation, and staged migration.
- [Traces overview](./developer-guide/traces-overview.md): high-level orientation to the normalization pipeline, source formats, and big-trace strategy.
- [Trace loading](./developer-guide/trace-loading.md): when to use process-sliced, time-sliced, or streaming loading strategies.
- [Ingesting traces](./developer-guide/ingesting-traces.md): how raw source data becomes typed IDs,
  trace objects, parser-local chunks, and a canonical `TraceDataset`.
- [TraceChunkData ingestion](./developer-guide/trace-chunk-data-ingestion.md): how stored chunk parsers populate `TraceChunkData` and hand it to `TraceChunkStore`.
- [TraceEngine operations](./developer-guide/trace-engine-operations.md): supported mounted engine operations, canonical view pipeline, focus selection, and incremental loading handoff.
- [Filtering traces](./developer-guide/filtering-traces.md): `TraceViewSnapshot` ownership,
  invalidation, dependency visibility, and mask-native layout/render flow.

## Loaders and formats

- [Loaders index](./loaders/README.md): parser and writer surfaces for source formats handled by `trace`.
- [Chrome trace format](./formats/chrome-trace.md): format-level documentation for Chrome traces that `trace` reads or writes.

## How to read this doc set

Start with [Traces overview](./developer-guide/traces-overview.md) if you are new to the repo.

Then drop into the API pages depending on the layer you are working in:

- architecture, performance, or migration tradeoffs: [Architecture notes](./developer-guide/architecture-notes.md)
- loading-strategy questions: [Trace loading](./developer-guide/trace-loading.md)
- supported mounted engine operations or layout recalculation paths: [TraceEngine operations](./developer-guide/trace-engine-operations.md)
- ingestion or normalization work: [JSONTrace](./api-reference/json-trace.md),
  [TraceChunkData](./api-reference/trace-chunk-data.md),
  [TraceDataset and Arrow chunks](./api-reference/arrow-trace.md),
  [TraceChunkStore](./api-reference/trace-chunk-store.md),
  [TraceChunkData ingestion](./developer-guide/trace-chunk-data-ingestion.md), and
  [Trace objects](./api-reference/trace-objects.md)
- source-format ingestion and builder flow: [Ingesting traces](./developer-guide/ingesting-traces.md)
- rendering or layout work: [TraceLayout](./api-reference/trace-layout.md)
- filtering-state work: [TraceGraph](./api-reference/trace-graph.md) and [Filtering traces](./developer-guide/filtering-traces.md)
- mounted layout/render-state work: [TraceEngine and prepared render state](./api-reference/trace-engine.md)
- settings or invalidation work: [TraceVisSettings](./api-reference/trace-vis-settings.md)
- visual labels and color-scheme work: [Trace style](./api-reference/trace-style.md)
- ID fidelity, parsing, or serialization work: [Trace IDs](./api-reference/trace-ids.md)

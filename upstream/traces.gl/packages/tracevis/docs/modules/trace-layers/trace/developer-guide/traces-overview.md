# Traces Overview

This page is the high-level guide to how traces are represented and consumed in `traces.gl`.

The short version is:

- external trace inputs come in multiple formats
- they are normalized into parser-local chunks, canonical `TraceDataset` snapshots, and
  `TraceGraph` runtime accessors
- compatibility paths may still materialize `JSONTrace`-style objects at ingestion/export edges
- layout code consumes `TraceGraph` accessors and ref-native source structs
- deck layers render the layout, not the raw source format

If you are new to this codebase, start here before reading the detailed API pages.

## Core concepts

The central idea in this codebase is that traces are normalized into a small number of shared concepts that are more general than any single source format.

The most important API pages are:

- [JSONTrace](../api-reference/json-trace.md)
- [TraceDataset and Arrow chunks](../api-reference/arrow-trace.md)
- [TraceLayout](../api-reference/trace-layout.md)
- [TraceVisSettings](../api-reference/trace-vis-settings.md)
- [Trace objects](../api-reference/trace-objects.md)
- [Trace IDs](../api-reference/trace-ids.md)
- [Ingesting traces](./ingesting-traces.md)
- [Loaders index](../loaders/README.md)
- [Chrome trace format](../formats/chrome-trace.md)

## Normalization pipeline

The shared pipeline is:

1. ingest a source format
2. normalize it into process/thread/span/dependency metadata and Arrow-backed row tables
3. publish parser-local `TraceChunkData`
4. finalize chunks into an immutable `TraceDataset`
5. build a `TraceGraph` or typed view snapshot from that dataset
6. build one or more `TraceLayout`s
7. derive explicit foreground scenes, overview scenes, and path data with binary deck inputs
8. render those inputs with deck layers or traces.gl UI components

This split is intentional.

It keeps:

- source-format logic in loaders and builders
- row-backed storage in `TraceDataset`
- runtime ownership, filtering, and ref lookup in `TraceGraph`
- lane/row layout in `TraceLayout`
- stored deck coordinates in explicit scene/path binary inputs

For the type-by-type walkthrough of this pipeline, see [Ingesting traces](./ingesting-traces.md).

## Structure of data

At a high level:

- `TraceProcess` is the top-level row grouping
- `TraceThread` is the stream inside a process
- `TraceSpan` is the primary span-like timeline entity
- `TraceInstant` and `TraceCounter` are point and sampled events
- same-process and cross-process dependencies connect spans

At runtime, span rows are stored in chunks. A chunk is a loaded row-backed storage unit and may
contain spans owned by more than one process. `SpanRef` identifies a chunk-local row, and
`TraceGraph` resolves the row's owning `ProcessRef` and `ThreadRef` from Arrow owner columns.

See [Trace objects](../api-reference/trace-objects.md) for the detailed object-family reference.

## Data formats

This repo supports multiple trace inputs that converge into the shared normalized model.

### Native normalized model

The ingestion/export compatibility format is the `JSONTrace` family of types.

Runtime code should prefer `TraceDataset`, `TraceGraph`, numeric refs, and ref-native source
structs.
Compatibility `TraceSpan` and dependency objects still exist for loader boundaries, cards, and
other low-frequency bridge surfaces.

These runtime surfaces are what:

- layout builders
- deck layers
- filtering code
- path/highlight logic
- traces.gl viewers

should operate on.

### Custom application traces

Application-owned builders can normalize any source format into `TraceProcess`, `TraceThread`,
`TraceSpan`, dependency, instant, counter, and event records before crossing the shared
`JSONTrace` or `TraceChunkData` boundary.

Custom builders often carry source-specific metadata in `userData` while leaving layout and
rendering code source-agnostic.

### Chrome trace JSON

Chrome trace JSON is supported through:

- `src/community/trace-layers/trace/loaders/chrome-trace-loader/parse-chrome-trace.ts`
- `src/community/trace-layers/trace/trace-chrome/build-trace-graph-from-chrome-trace.ts`

Chrome trace JSON is a source format. It is parsed and normalized before layout and rendering.

See:

- [Chrome trace Arrow parser](../loaders/chrome-trace-arrow-parser.md)
- [Chrome trace format](../formats/chrome-trace.md)

### Perfetto traces

Perfetto support lives under:

- `src/community/trace-layers/trace/loaders/perfetto-trace-loader`

In practice, Perfetto is often used as an interoperability format or external analysis target rather than the direct working visualization model.

See:

- [Perfetto trace loader](../loaders/perfetto-trace-loader.md)

### Apache Arrow

Arrow is the canonical row-heavy storage format for large trace datasets.

Relevant code includes:

- `src/community/trace-layers/trace/ingestion/arrow-trace.ts`
- `src/community/trace-layers/arrow-utils/arrow-utils.ts`
- `src/community/trace-layers/arrow-utils/arrow-zod-utils.ts`

Arrow is not the final render model. Its job is efficient transport, canonical chunk storage,
schema validation, and narrow field access before layout derives typed geometry.

## Big traces

Large traces are where the architecture matters most.

The main pressure points are:

- transport cost
- client-side materialization cost
- layout cost
- render cost
- interaction latency during collapse, filtering, and timing switches

### Aggregation

Aggregation lets one logical trace expose multiple timing projections without changing the object topology.

In practice this means:

- the same `TraceSpan` can carry multiple timing entries
- the active timing projection can change geometry without changing structure
- aggregated traces can reuse the same normalized object graph and most of the same layout topology

### Incremental loads

Some source formats support process-scoped incremental loading.

That matters because it allows:

- partial loading of the trace
- deferred materialization of full graph state
- better behavior for very large runs

### Apache Arrow

Arrow matters for large traces because it reduces JSON overhead and supports schema-aware columnar transport.

The common flow is:

1. fetch Arrow tables
2. validate them against expected schema shapes
3. build parser-local chunk span/dependency tables
4. finalize chunk-local rows with trace-global owner refs
5. assemble an immutable `TraceDataset`
6. construct a `TraceGraph` or typed view snapshot for runtime access, filtering, and layout

## Where to go next

- for ingestion/export semantics: [JSONTrace](../api-reference/json-trace.md) and
  [TraceDataset and Arrow chunks](../api-reference/arrow-trace.md)
- for detailed graph semantics: [TraceGraph](../api-reference/trace-graph.md)
- for detailed layout semantics: [TraceLayout](../api-reference/trace-layout.md)
- for settings and invalidation: [TraceVisSettings](../api-reference/trace-vis-settings.md)
- for ingestion mechanics: [Ingesting traces](./ingesting-traces.md)
- for parser/writer entrypoints: [Loaders index](../loaders/README.md)
- for source-format semantics: [Chrome trace format](../formats/chrome-trace.md)
- for filtering and dependency visibility: [Filtering traces](./filtering-traces.md)

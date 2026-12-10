# TraceDataset and Arrow chunks

`TraceDataset` is the immutable Arrow-backed storage snapshot consumed by the traces.gl runtime.
Source adapters emit parser-local `TraceChunkData`; `TraceChunkStore` finalizes those payloads into
canonical chunks; shared assemblers publish one `TraceDataset`; and `TraceGraph` borrows that
dataset for runtime lookup, filtering, and layout.

The important boundary is:

```text
source-specific records
  -> TraceChunkData
  -> finalized TraceChunk
  -> TraceDataset
  -> TraceGraph / TraceViewSnapshot
  -> layout and prepared render state
```

The dataset keeps row-heavy state columnar. It retains canonical Arrow tables, stable numeric refs,
and sparse chunk-row dependency-ref adjacency without duplicating per-span object graphs,
dependency payloads, or span-table maps.

## Where it lives

The Arrow ingestion, chunk, and dataset helpers live in:

- `src/community/trace-layers/trace/ingestion/arrow-trace.ts`
- `src/community/trace-layers/trace/trace-chunk-data.ts`
- `src/community/trace-layers/trace/trace-chunk-store.ts`
- `src/community/trace-layers/trace/trace-chunk-graph-assembler.ts`
- `src/community/trace-layers/trace/trace-dataset.ts`
- `src/community/trace-layers/trace/ingestion/arrow-trace-json.ts`
- `src/community/trace-layers/trace/index.ts`

Related pages:

- [JSONTrace](./json-trace.md)
- [TraceGraph](./trace-graph.md)
- [TraceChunkData ingestion](../developer-guide/trace-chunk-data-ingestion.md)

## Parser-local chunks

`TraceChunkData` is the source-adapter handoff. It carries:

- a stable `chunkKey`
- metadata-only process rows
- one canonical Arrow span table
- one resolved same-process dependency table
- optional row-aligned span sidecars
- optional unresolved cross-process endpoint groups
- row-window metadata and parser diagnostics

Its refs are parser-local. The store owns finalization: it assigns stable chunk indexes, allocates
trace-global process/thread owner refs, rewrites parser-local owner columns, and publishes a
finalized `TraceChunk`. Static sources use `createStaticTraceGraphRuntimeSource(...)`; incremental
sources retain ready chunks in `TraceChunkStore` and assemble selected datasets through
`buildTraceDatasetFromReadyTraceChunks(...)` or the chunk-window dataset assembler.

For validated, single-batch, process-scoped chunks, finalization rewrites numeric owner and
dependency endpoint buffers in place. It first validates the complete source domain, owner
metadata, Arrow logical types, validity bitmaps, and buffer ownership; nullable, sliced,
multi-batch, overlapping, or otherwise ambiguous inputs retain the checked compatibility path.
Unchanged tables, vectors, and backing buffers preserve their original identities, and invalid
inputs are rejected before either endpoint buffer is mutated.

## Canonical chunks

`TraceDataset.chunks` is the canonical row-backed storage list for span and chunk-local dependency
tables. Each finalized chunk has:

- `chunkIndex`: the stable index encoded into chunk-backed refs
- `chunkRef`: the typed runtime ref for the chunk
- `chunkKey`: the source-owned stable key for reload/rebuild bookkeeping
- `processRefs`: the process refs represented by rows in the chunk
- `spanTable`: the canonical chunk-local span rows
- `resolvedSameProcessDependencyTable`: same-process rows resolved while finalizing the chunk
- optional row-aligned sidecar rows/tables for cold detail payloads

A same-process dependency may connect spans that arrived in different source chunks; chunk
boundaries do not define dependency semantics. A chunk also need not have one owning process.
Process-scoped loaders commonly emit one chunk per process, while generic physical-span chunks may
carry rows for several processes.

Appending a dataset preserves the identity of all previous finalized chunks and Arrow tables.
Only new chunks and the changed top-level snapshot fields are added. Process-local span and
dependency ref sources are also reused when their owning Arrow tables are unchanged, so appending
one process does not rebuild the runtime sources for previously published processes.

## Dataset fields

`TraceDataset` retains the immutable graph-wide facts needed by downstream columnar stages:

- `revision`, `name`, and optional `spanLayout`
- metadata-only `processes`
- finalized `chunks`
- optional sparse active `spanRefs` for row-selected/window datasets
- `sameProcessDependencyTableMap`
- optional `spanSidecarTableMap`
- `crossProcessDependencyTable`
- graph-global `events`
- optional sparse unresolved `crossProcessEndpointsBySpanRef`
- `timeExtents` and `stats`
- `ownerRefSnapshot`
- `processSpanTableMap`
- optional sparse directional `outgoingDependencyAdjacency`

Dense datasets omit `spanRefs`: membership is every row in every retained chunk. Window datasets
may retain canonical chunk buffers by identity while exposing only explicit active refs.

## Canonical dependency tables

The dataset keeps dependency semantics in Arrow tables:

- `sameProcessDependencyTableMap`: same-process dependency rows keyed by owning process id
- `crossProcessDependencyTable`: graph-global cross-process dependency rows

Ref-native same-process dependency rows may omit compatibility string columns such as
`dependencyId`, `startSpanId`, and `endSpanId` when they already carry `dependencyRef`,
`startSpanRef`, and `endSpanRef`. Runtime accessors derive cold string identities only when a
compatibility surface requests them.

Dataset assembly derives sparse incoming, outgoing, and incoming-parent dependency-ref buckets
once from these canonical tables. Directional traversal borrows the selected span's buckets, while
incremental cross-process stitching copies only previously published chunk buckets touched by new
edges. The Arrow tables remain authoritative for dependency identity, endpoints, keywords, and
timings. Span sidecars may carry cold detail payloads but never own dependency adjacency.

Cross-process endpoint canonicalization first gathers only the process/span identifiers actually
referenced by the current dependency table. It skips unrelated chunks, stops scanning each owner as
soon as all of that owner's requested endpoints are resolved, and resolves small validated ASCII
target sets directly from borrowed Arrow UTF-8 bytes. Unicode, nullable, sliced, multi-batch, and
malformed vectors retain the scalar fallback and preserve first-duplicate behavior.

Optional span columns containing only nulls do not allocate unused value or UTF-8-offset buffers.
Nested timing projections are assembled directly as Arrow Struct children, and declared span
attributes are read from their existing source rows without cloning span metadata.

## Span row ownership

Canonical span tables include row-level owner columns:

- `process_ref`: the runtime `ProcessRef` owning the span row
- `thread_ref`: the runtime `ThreadRef` owning the span row

Runtime code resolves `SpanRef -> chunk -> row` and reads only the columns needed by the current
operation. `processSpanTableMap` is a process-local ref/layout index; full span fields such as
names, timings, ids, status, source, and owner refs stay in `chunks[].spanTable`.

Manual-layout spans additionally use:

- `layout_top_y`: thread-relative top edge
- `layout_height`: rendered height

Both columns are nullable scalar values. Runtime layout renders a manual span only when both values
are finite and satisfy the `JSONTrace` manual-layout contract.

## Runtime boundary

`TraceGraph` receives `{ traceDataset, traceStore }` plus one dataset-identical
`TraceViewSnapshot`, borrows dataset chunks/tables/refs by identity, and derives only
low-cardinality metadata maps plus query/runtime adapters. It must not reassemble a second
row-heavy graph snapshot or clone filtered process tables.

Graph-global events stay in the canonical dataset Arrow event table. `getEventSources()` reads the
event columns directly when prepared render state needs them; `TraceGraph` does not materialize or
retain a duplicate event-id-to-object map.

`TraceViewSnapshot` owns chunk-local visibility masks and filtered counts for text/source filtering.
Canonical `processSpanTableMap` tables never carry `filter_mask`. Dense layout and render stages
borrow those masks with dataset refs and narrow Arrow accessors rather than materializing full span
or dependency rows. The remaining visible-index work is limited to edge-facing/fallback consumers
and filtered directional traversal.

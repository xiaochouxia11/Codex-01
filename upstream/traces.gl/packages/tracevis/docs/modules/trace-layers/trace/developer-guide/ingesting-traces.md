# Ingesting traces

This page describes how source records cross the trace-ingestion boundary:

1. typed trace IDs
2. typed Arrow span and dependency rows plus low-cardinality process metadata
3. parser-local Arrow chunks and one canonical `TraceDataset`

It complements:

- [Trace IDs](../api-reference/trace-ids.md)
- [Trace objects](../api-reference/trace-objects.md)
- [JSONTrace](../api-reference/json-trace.md)
- [TraceDataset and Arrow chunks](../api-reference/arrow-trace.md)
- [Loaders index](../loaders/README.md)

## Ingestion in one sentence

The ingestion pipeline takes a source format, preserves or synthesizes stable identifiers, builds
schema-typed Arrow rows, and publishes parser-local `TraceChunkData` before a chunk source
finalizes one canonical `TraceDataset`. JSON and plain-object representations remain valid at
source, import, and export boundaries; they are not a second graph runtime.

The ingestion-only format definitions live under `src/community/trace-layers/trace/ingestion/`:

- `json-trace.ts` owns optional JSON-safe import and export compatibility
- `arrow-trace.ts` owns Arrow table builders and JSON-to-chunk conversion helpers
- `trace-chunk-data.ts` owns the parser-local chunk contract
- `trace-chunk-store.ts` and `trace-chunk-graph-assembler.ts` own finalization and
  immutable dataset assembly

## Step 1: parse the source format

The first step is always source-specific.

Examples in this repo include:

- Chrome trace JSON via `parseChromeTrace(...)`
- Perfetto protobuf traces via `parsePerfettoTraceToArrow(...)`
- application-specific source formats via host-owned builders

The output of this first step is still source-shaped data. Decode it once at the source adapter;
do not retain it as a parallel graph after the canonical Arrow rows have been published.

## Step 2: establish stable trace IDs

Once the raw input is parsed, the builder must decide what the stable identifiers are for:

- processes
- threads
- spans
- dependencies
- instants
- counters
- cross-process endpoints

`trace-graph` uses branded ID types for the domains where it is valuable to distinguish identifiers at compile time:

- `TraceProcessId`
- `TraceThreadId`
- `TraceSpanId`
- `TraceInstantId`
- `TraceCounterId`
- `TraceDependencyId`
- `TraceCrossProcessEndpointId`

The branded helpers live in `trace-types.ts` and are described in [Trace IDs](../api-reference/trace-ids.md).

### Why this step matters

If the builder fails to preserve identifier fidelity here, the rest of the system becomes harder to reason about:

- dependency stitching becomes fragile
- map lookups become ambiguous
- selection and highlight state cannot stay stable
- cross-process flow reconstruction becomes lossy

The ID step is part of normalization, not an implementation detail.

## Step 3: build canonical Arrow rows

After IDs are established, map source spans and dependencies directly into the existing typed
Arrow contracts:

- Arrow span columns and process-local span refs;
- Arrow same-process dependency columns;
- row-aligned Arrow sidecars for source metadata and keywords;
- source dependency rows or unresolved cross-process endpoint refs; and
- chunk diagnostics, timing bounds, and optional event rows.

Use an explicit nested Arrow schema when normalizing JSON source rows. Inferring list types from
the first row can discard later dependencies when the first dependency list is empty. Preserve
nullable metadata and optional dependency fields explicitly.

The [trace object](../api-reference/trace-objects.md) family remains available for existing
import, export, debugging, and other low-frequency compatibility boundaries. New ingestion paths
must not materialize complete `TraceSpan[]` or object dependency graphs before rebuilding
equivalent Arrow tables.

### Typical composition order

The common pattern is:

1. establish low-cardinality process and thread ownership;
2. encode canonical span IDs and refs;
3. write span and row-aligned sidecar columns;
4. write same-process dependency columns;
5. preserve unresolved cross-process endpoint refs; and
6. publish one parser-local Arrow chunk.

Spans and dependencies need stable process and thread identity, but that does not require
allocating a complete object graph.

## Step 4: attach process metadata

A parser-local chunk retains simple process and thread metadata beside its Arrow tables. The
metadata owns rank identity, display labels, and thread ownership; the Arrow tables own span and
dependency rows.

### Source-specific note

Process ownership is a visualization abstraction, not a promise that the source format actually
had OS-process semantics.

Examples:

- a source-local process or rank often becomes one process-metadata record;
- a logical pipeline stage may become one process-metadata record; and
- a Chrome process/thread hierarchy may supply process and thread ownership for canonical rows.

## Step 5: stitch graph-wide dependencies

Some inputs can build complete cross-process dependencies immediately.
Others can only emit endpoints and require a stitching pass.

This is why the graph layer exposes helpers like:

- `buildCrossProcessDependencies(...)`
- `buildCrossProcessDependenciesFromEndpoints(...)`

This stitching step is still part of ingestion/normalization. Layout should not be the place where source-format dependency semantics are reconstructed.

## Step 6: publish chunks and a dataset

Publish the normalized process metadata, Arrow span and dependency tables, endpoint refs, and
diagnostics as parser-local `TraceChunkData`. Source-native Arrow loaders construct that contract
directly. JSON-safe importers use `buildTraceChunkDataFromJSONTrace(...)` to read serialized process
and span arrays directly; normalized `TraceProcess[]` callers use
`buildTraceChunkDataFromTraceProcesses(...)`. Neither path requires `materializeJSONTrace(...)`,
graph-wide object indexes, or duplicated dependency objects.

Chunk diagnostics include primary and Arrow sidecar timing projections while keeping unfinished-span
bounds finite.

Static callers pass those chunks to `createStaticTraceGraphRuntimeSource(...)`. Incremental
callers retain them in `TraceChunkStore` and publish immutable datasets through the shared
ready-chunk or chunk-window assemblers. The finalized `TraceDataset` is the row-heavy runtime
owner.

Keep ingestion columnar throughout this handoff. Validated dense process/thread owner refs and
same-process dependency endpoint refs are finalized in their existing Arrow buffers; ambiguous,
nullable, sliced, or multi-batch inputs use the complete checked fallback. Resolve cross-process
dependencies from the requested endpoint identifiers only, preserve unchanged chunks and
process-local ref sources when appending a dataset, and avoid staging full-trace span objects,
all-null column values, or row-oriented timing structs.

When an existing import or export specifically requires `buildJSONTrace(...)`, its
compatibility format adds:

- array-first process and dependency payloads
- JSON-safe graph-global events
- optional normalized time extents
- dependency keyword arrays instead of runtime `Set` values

Runtime code reads the resulting `TraceDataset` and `TraceGraph` when it needs timing bounds,
refs, dependency tables, Arrow event tables, graph statistics, filtering, or layout. It does not
retain the JSON-safe compatibility graph.

## Example source families in this repo

### Chrome trace

The Chrome trace path typically looks like:

1. validate raw JSON with `validateChromeTraceFile(...)`
2. parse into `ChromeTrace`
3. map Chrome processes, threads, spans, instants, counters, and flows into normalized trace objects
4. call `buildJSONTrace(...)`

See:

- [Chrome trace Arrow parser](../loaders/chrome-trace-arrow-parser.md)
- [Chrome trace format](../formats/chrome-trace.md)

### Perfetto

Perfetto traces are decoded with a built-in minimal protobuf schema and streamed directly into
Arrow record batches without materializing a whole-trace object graph.

Typical flow:

1. decode protobuf packets using the built-in schema
2. stream normalized track, slice, process, and thread Arrow batches
3. publish parser-local `TraceChunkData`
4. finalize one canonical `TraceDataset`

See:

- [Perfetto trace loader](../loaders/perfetto-trace-loader.md)

### Application-specific builders

Host-owned ingestion is source-specific, but the normalization principle is the same:

1. preserve IDs and metadata
2. normalize source records into an explicit Arrow schema
3. publish process metadata, span and dependency tables, and endpoint refs
4. finalize those chunks into one canonical `TraceDataset`

## Practical rules for builders

- preserve exact identifier values before branding or storing them
- retain source-specific span metadata in the canonical Arrow sidecar
- keep stored render geometry out of source records and runtime span rows; lane assignment belongs
  to `TraceLayout`, and prepared binary deck inputs own stored coordinates
- keep source-format semantics in loaders/builders, not in generic render code
- build the graph from the finalized dataset and its canonical dependency tables

## Common mistakes

- Building render geometry during ingestion instead of during layout
- Using source-format objects directly in layers instead of normalizing into Arrow chunks
- Retaining a second object graph or rebuilding Arrow tables from compatibility spans
- Losing ID fidelity before the branded trace IDs are established
- Treating dependency stitching as a render problem instead of a normalization problem

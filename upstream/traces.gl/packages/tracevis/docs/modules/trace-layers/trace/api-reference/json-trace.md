# JSONTrace

`JSONTrace` is the public JSON interchange format for one normalized trace timeline.

It sits between ingestion and rendering:

- loaders and source-specific builders produce `JSONTrace`
- Arrow ingestion helpers convert `JSONTrace` into parser-local `TraceChunkData` when callers
  need columnar storage
- static or incremental chunk sources finalize canonical `TraceDataset` snapshots
- runtime and layout code consume `TraceGraph` or typed dataset/view snapshots rather than raw
  source payloads
- collapsed-process activity is prepared from runtime graph rows, not from JSON ingestion objects
- deck layers and traces.gl render layouts rather than raw source payloads

If you are trying to understand how trace data becomes pixels, `JSONTrace` is the first shared boundary that matters.

## Where it lives

The JSON ingestion types and helpers live in:

- `src/community/trace-layers/trace/ingestion/json-trace.ts`
- `src/community/trace-layers/trace/trace-graph/trace-graph-stats.ts`
- `src/community/trace-layers/trace/index.ts`

Related pages:

- [TraceDataset and Arrow chunks](./arrow-trace.md)
- [TraceGraph](./trace-graph.md)
- [Trace objects](./trace-objects.md)
- [TraceLayout](./trace-layout.md)
- [Traces overview](../developer-guide/traces-overview.md)

## What a `JSONTrace` contains

A `JSONTrace` is the normalized representation of one trace timeline.

At a high level it contains:

- `processes`: the top-level rank or process rows that the UI renders
- `crossProcessDependencies`: dependencies between processes
- optional `spanLayout`: `'auto'` by default, or `'manual'` for authored thread-relative Y layout
- optional canonical `timeExtents`
- graph-global `events`

It is deliberately array-first and JSON-safe. It does not carry derived lookup maps, Arrow event
tables, graph statistics, or duplicated dependency objects attached to spans.

## Relationship to `TraceProcess[]` and dependency arrays

`JSONTrace` is built from normalized process rows plus cross-process dependencies.

The important split is:

- `JSONTraceProcess` owns intra-process structure: threads, spans, same-process dependencies, instants, counters
- `JSONTrace` adds cross-process structure, optional graph-global events, and optional time extents

That means:

- source-specific loaders may still build runtime `TraceProcess[]` while normalizing source data
- `buildJSONTrace(...)` serializes that data into the public JSON-safe wire shape
- `buildTraceChunkDataFromJSONTrace(...)` converts the wire shape directly into parser-local Arrow
  chunks without first reconstructing a graph-wide object model
- `materializeJSONTrace(...)` remains available only when an explicit compatibility consumer needs
  derived plain-object indexes

This is why `JSONTrace` remains a useful ingestion/export contract. Source adapters cross directly
into parser-local chunks, a canonical `TraceDataset`, and then `TraceGraph`; runtime selection,
layout, and rendering do not require a materialized JSON object graph.

## Manual span layout

`spanLayout: 'manual'` changes only vertical span placement. Each span may provide:

- `layoutTopY`: finite thread-relative top edge, `>= 0`
- `layoutHeight`: finite rendered height, `> 0`

Only spans with both valid fields render in manual mode. Invalid manual spans remain part of the
graph contract for inspection and dependency lookup, but layout hides them and dependencies whose
endpoint is hidden do not emit visible path geometry. Omitted `spanLayout` behaves exactly like
`'auto'`.

Manual coordinates are thread-relative so process reordering and process collapse can still wrap
the authored thread bands without rewriting span data.

## Optional materialized indexes and stats

`JSONTrace` itself is not redundant. The optional `MaterializedJSONTrace` companion reconstructs
plain-object lookup maps for explicit compatibility consumers; Arrow ingestion and runtime graph
construction do not require it.

Runtime selection, highlighting, dependency traversal, geometry, filtering, and visibility use
canonical refs, Arrow tables, and the immutable view snapshot instead of materialized JSON maps.
`TraceDataset` owns the authoritative runtime statistics and timing bounds derived during chunk
assembly.

## Building a `JSONTrace`

Use `buildJSONTrace(...)` once you have normalized processes and cross-process dependencies.

The builder is responsible for:

- removing process-level lookup maps from serialized processes
- removing duplicated `TraceSpan.sameProcessDependencies` payloads from serialized spans
- serializing dependency keyword sets as JSON arrays
- keeping serialized `userData` payloads JSON-compatible
- preserving optional graph-global events and time extents

A key design rule is that source-specific loaders should normalize into the shared object types first and then call `buildJSONTrace(...)`. They should not teach layout or rendering code about source-format-specific payloads.

## Common helpers

The most important graph helpers exported from `src/community/trace-layers/trace/index.ts` are:

- `buildJSONTrace(...)`: build the public JSON-safe trace document
- `buildTraceChunkDataFromJSONTrace(...)`: build Arrow chunks directly from the JSON-safe document
- `materializeJSONTrace(...)`: rebuild optional object indexes for explicit compatibility callers
- `getProcessFromSpan(...)`: find the owning process for a block
- `getThreadFromSpan(...)`: find the owning thread for a block
- `getJSONTraceTimingBounds(...)`: compute graph timing bounds for a selected timing key
- `buildCollapsedActivityByTraceGraphRows(...)`: prepare collapsed-process activity exclusively
  from runtime `TraceGraph` rows after ingestion
- `buildCrossProcessDependenciesFromEndpoints(...)`: stitch cross-process dependencies from endpoint records

These are graph-level helpers. They work on normalized graph data, not on layouts. JSON ingestion
only normalizes and interchanges trace data; it does not own a duplicate collapsed-activity,
layout, or styling pipeline.

For Arrow-backed graphs, prefer these accessors over reaching into `process.spans`, `process.spanMap`,
or other compatibility-only fields. Dataset process rows are metadata-only, so direct block reads
from `processes[*]` should not be treated as stable.

## Relationship to filtering

Filtering does not mutate the meaning of `JSONTrace`. After ingestion, canonical `TraceDataset`
tables remain filter-free; one `TraceViewSnapshot` owns live visibility masks, and `TraceGraph`
reads that snapshot while current layout adapters derive the visible runtime graph used for lane
assignment.

In the staged layout pipeline this matters because:

- span filtering happens before layout structure is built
- the snapshot-backed runtime graph becomes the `traceGraph` recorded on `TraceLayout`
- collapse toggles should not force the filtered graph to be rebuilt

If you need stable filter semantics across collapse toggles, retain the same `TraceViewSnapshot`
and derive queries through `TraceGraph` rather than from a collapse-sensitive layout identity.

## Relationship to `TraceLayout`

`JSONTrace` describes the normalized trace model.
`TraceLayout` describes where that model is rendered.
`TraceGraph` is the runtime bridge between those concepts.

A useful mental model is:

- `JSONTrace`: what exists
- `TraceGraph`: how runtime code indexes, filters, and resolves it
- `TraceLayout`: where it goes on screen

See [TraceLayout](./trace-layout.md) for the lane-layout/prepared-binary split and how `TraceGraph`
feeds both sides.

## What should and should not mutate it

Treat `JSONTrace` as a serialized data contract, not as a render cache.

Safe uses:

- build once from normalized input
- materialize only when an explicit compatibility consumer genuinely needs object indexes
- convert directly into parser-local chunks before dataset-backed runtime consumers need columnar
  state

Filtering does not replace or mutate `JSONTrace`. Construct a new dataset-backed `TraceGraph`
or typed view snapshot when filter semantics change.

Avoid:

- stuffing geometry onto spans or dependencies
- mutating graph objects in place during rendering
- using a raw source payload as a substitute for `JSONTrace`

## Common mistakes

- Treating `JSONTrace` as source-format-specific. It is intentionally more general than any one
  source trace format.
- Treating block geometry as part of `TraceSpan`. Stored span rectangles live in prepared binary deck inputs, not on graph objects.
- Recomputing graph-derived summaries from `TraceLayout` identity when the real stable input is the filtered `JSONTrace`.
- Conflating rank collapse with filtering. Collapse changes layout visibility and spacing, not the graph topology.

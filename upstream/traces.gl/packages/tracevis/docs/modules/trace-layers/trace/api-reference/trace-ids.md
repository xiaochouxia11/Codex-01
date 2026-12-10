# Trace IDs

The `trace-graph` package uses branded string and number types so that different identifier domains remain distinct in TypeScript.

These types and helpers live in:

- `src/community/trace-layers/trace/trace-graph/trace-types.ts`
- `src/community/trace-layers/trace/trace-graph/trace-id-encoder.ts`

Related pages:

- [Trace objects](./trace-objects.md)
- [JSONTrace](./json-trace.md)

## Why branded IDs exist

Many trace object IDs are all just strings at runtime.

Without branding, it is easy to accidentally pass:

- a block ID where a thread ID is expected
- a dependency ID where a block ID is expected
- an endpoint ID where a dependency ID is expected

The branding pattern preserves runtime simplicity while giving TypeScript enough information to catch category errors.

## `brand` and `unbrand`

The helpers are:

- `brand(...)`: convert a value into a branded type
- `unbrand(...)`: recover the underlying value type

They are lightweight compile-time helpers. The runtime value is still just the underlying string.

## Main ID types

The exported ID types are:

- `TraceProcessId`: identifies a process or rank
- `TraceThreadId`: identifies a thread or stream
- `TraceSpanId`: identifies a block
- `TraceInstantId`: identifies an instant
- `TraceCounterId`: identifies a counter
- `TraceDependencyId`: identifies a dependency
- `TraceCrossProcessEndpointId`: identifies a cross-process endpoint record
- `SpanRef`: identifies one exact chunk-local span row in a packed numeric form
- `LocalSpanRef`: identifies one exact process-local span row in the same packed numeric form

`TraceSpanId` remains compatibility metadata for source payloads and UI labels. Runtime selection, path highlighting, and exact geometry lookup should prefer `SpanRef` whenever a `TraceGraph` can resolve it.

Runtime refs fall into different roles:

- owner refs such as `ProcessRef` and `ThreadRef` identify semantic trace ownership
- `ChunkRef` identifies one chunk storage chunk slot
- chunk-row refs such as `SpanRef` identify rows within stored chunk slots; event, instant, and
  counter refs have this role only when their source explicitly supplied a physical chunk row
- source dependency refs identify canonical same-process or cross-process Arrow dependency rows
- visible dependency refs identify one projection row in the currently materialized visible graph

## Packed runtime refs

`trace-id-encoder.ts` provides compact numeric refs used after a trace is loaded:

- `encodeSpanRef(chunkIndex, rowIndex)` packs a chunk index and chunk-local span row into a `SpanRef`.
- `encodeEventRefFromChunkRow(chunkIndex, rowIndex)` packs one event row into an `EventRef`.
- `encodeInstantRefFromChunkRow(chunkIndex, rowIndex)` packs one instant row into an `InstantRef`.
- `encodeCounterRefFromChunkRow(chunkIndex, rowIndex)` packs one counter row into a `CounterRef`.
- `getSpanRefChunkIndex(spanRef)` and `getSpanRefRowIndex(spanRef)` unpack the two components.
- `getSpanRefProcessId(processIdsByIndex, spanRef)` is a legacy compatibility helper for traces
  where the span-ref chunk index still matches the process index.
- `TraceIdEncoder` maintains the process-id table and produces span refs while building Arrow-backed traces.

Dependency refs are also encoded as branded numbers:

- `SameProcessDependencyRef` identifies one process-keyed row in
  `sameProcessDependencyTableMap`.
- `CrossProcessDependencyRef` identifies one graph-global row in
  `crossProcessDependencyTable`.
- `VisibleSameProcessDependencyRef` and `VisibleCrossProcessDependencyRef` identify dependency rows in the current visible graph.
- `VisibleDependencyRef` is the union used by path and selected-dependency rendering.

The category names are semantic. `SameProcessDependencyRef` does not mean “same chunk”; its
process index identifies the graph process that owns the dependency table row.

Every numeric runtime ref reserves `0` as invalid. `encodeSpanRef(0, 0)` and
`encodeLocalSpanRef(0, 0)` therefore return `1`; callers must never construct a branded ref by
casting `0`. Use `null` or `undefined` when a ref is absent, and use the exported encoder and guard
functions at untrusted or persisted-data boundaries.

## Ref encoding layout

The runtime ref scheme uses prefix-tagged safe JavaScript numbers:

- the high-order numeric prefix identifies the ref family
- the remaining payload identifies either a chunk-local row or a registry index
- all packing uses arithmetic with powers of two, not JavaScript bitwise operators

This makes runtime classification cheap:

- a caller can inspect a raw number and determine which ref family it belongs to
- the runtime type guards such as `isProcessRef(...)` and `isThreadRef(...)` are range checks
- `getTraceRefKind(...)` and `decodeTraceRef(...)` classify arbitrary runtime refs without graph lookups

The prefix identifies the ref family, whose payload may be a physical chunk row, semantic process
index, or graph-global table index. Semantic ownership, such as "which process owns this span?",
is resolved through `TraceGraph` and explicit owner metadata.

## `SpanRef` packing

`SpanRef` is the compact identity for one exact chunk-local span row.

The encoding is:

```text
spanRef = chunkIndex * 2^32 + rowIndex + 1
```

More precisely:

- `chunkIndex` is currently bounded by `MAX_SPAN_REF_CHUNK_INDEX = 0x0f_ffff`
- `rowIndex` is bounded by `MAX_SPAN_REF_ROW_INDEX = 0xffff_fffe`
- the row factor is `SPAN_REF_ROW_FACTOR = 0x1_0000_0000`, which is `2^32`
- decoding subtracts the one-based offset before recovering the chunk and row indexes

The one-based offset keeps `0` available as a universal invalid-ref sentinel. It reduces the
theoretical maximum chunk-local row index by one while preserving the same maximum encoded
`SpanRef` and staying within JavaScript's safe-integer range. `LocalSpanRef` uses the same rule,
with a process index in place of the chunk index.

## Tagged numeric prefixes

Runtime refs live in non-overlapping numeric prefixes:

| Ref family                         | Prefix                           | Payload                                          |
| ---------------------------------- | -------------------------------- | ------------------------------------------------ |
| `SpanRef`                          | `0`                              | `chunkIndex * 2^32 + rowIndex + 1`               |
| `SameProcessDependencyRef`         | `10`                             | `processIndex * 2^32 + rowIndex + 1`             |
| `EventRef`                         | `110`                            | graph-global index or explicit chunk-row payload |
| `CrossProcessDependencyRef`        | `1110`                           | graph-global cross-process dependency index      |
| `ThreadRef`                        | `11110`                          | `processIndex * 2^28 + processLocalThreadIndex`  |
| `ProcessRef`                       | `111110`                         | `processIndex`                                   |
| `ChunkRef`                         | between process and instant refs | `chunkIndex`                                     |
| `InstantRef`                       | `11111100`                       | graph-local index or explicit chunk-row payload  |
| `CounterRef`                       | `11111101`                       | graph-local index or explicit chunk-row payload  |
| `VisibleSameProcessDependencyRef`  | `11111110`                       | `visibleDependencyIndex`                         |
| `VisibleCrossProcessDependencyRef` | `11111111`                       | `visibleDependencyIndex`                         |

The one-based `SpanRef` encoding is intentionally not numerically compatible with the earlier
zero-based layout: every encoded span ref is shifted by one so no valid span can be confused with a
falsy or zero-initialized value. Runtime code should treat the first decoded component as a chunk
index. A chunk may contain rows owned by more than one process, so owner lookup must go through
`TraceGraph` rather than through `processIdsByIndex[getSpanRefChunkIndex(spanRef)]`.

`encodeEventRef(index)`, `encodeInstantRef(index)`, and `encodeCounterRef(index)` remain available as
low-level payload encoders for legacy graph-local construction. New or incremental
producers should use the chunk-row helpers so those refs remain stable across graph rebuilds.

## Chunk Ownership

Chunks are row-backed storage units. The core model does not require a chunk to belong to exactly
one process. The graph registry retains only actual dataset chunks; it never synthesizes a chunk
from a process index. Storage chunk indexes and semantic process indexes are independent domains.

Span rows store explicit owner refs in Arrow `Float64` columns:

- `process_ref`: the runtime `ProcessRef` owning the span row
- `thread_ref`: the runtime `ThreadRef` owning the span row

Process-scoped producers can still emit one chunk per process.
Those chunks also carry `processRefs` metadata and may carry a compatibility `processId`, but
runtime ownership checks should prefer row-level `process_ref` and `thread_ref`.

Same-process dependency refs encode a semantic process index and process-local dependency row, not
a physical chunk address. Graph-global events and cross-process dependencies have no inferred
chunk, process, or thread owner. Instant and counter refs retain explicit process/thread owner maps
independently of storage; they resolve a chunk only when the source provided an actual chunk-row
ref.

Use these graph accessors for semantic ownership:

- `TraceGraph.getChunkByRef(ref)`
- `TraceGraph.getProcessRefByRef(ref)`
- `TraceGraph.getThreadRefByRef(ref)`
- `TraceGraph.getProcessRefBySpanRef(spanRef)`
- `TraceGraph.getThreadRefBySpanRef(spanRef)`
- `getTraceGraphSpanRefProcessId(trace, spanRef)`

## Decoding and type checks

The encoder exposes two related patterns:

- `decodeTraceRef(ref)` returns a discriminated union with the ref kind and payload fields for diagnostics and low-frequency generic code
- `decodeTraceRefInto(ref, scratch)` writes the same generic decode fields into caller-owned storage without allocating
- `getTraceRefKind(ref)` returns only the ref family
- `encodeProcessRef(index)` returns the process-tagged ref
- `encodeProcessThreadRef(processIndex, threadIndex)` returns the process-aware thread ref
- `decodeProcessRef(ref)` subtracts the offset and validates the remaining index
- `isProcessRef(ref)` checks that the number falls within the allowed tagged range

The same guard/decode pattern applies to `ThreadRef`, `EventRef`, `InstantRef`, `CounterRef`, and both visible and source-graph dependency refs.

`SpanRef` is unpacked with:

- `getSpanRefChunkIndex(spanRef)`
- `getSpanRefRowIndex(spanRef)`

`TraceGraph` adds semantic accessors on top of storage decoding:

- `decodeRef(ref)`
- `getChunkByRef(ref)`
- `getProcessRefByRef(ref)`
- `getThreadRefByRef(ref)`

These methods are the preferred way to turn a chunk-backed ref into owner refs because future unloaded chunks may decode by type while graph accessors return `null`.

## Why the runtime uses refs instead of string ids

After JSON normalization and `TraceGraph` construction, runtime code should prefer refs because they are:

- exact for geometry and selection
- compact for Arrow-backed tables and derived caches
- easy to validate by numeric family
- separate from ingestion and serialization identifiers such as `TraceProcessId` and `TraceThreadId`

The branded string ids still matter at ingestion and export boundaries, but the runtime `TraceGraph` API is designed around refs and ref-native source payloads.

## Where plain strings still exist

Not every identifier field in the model is branded.

Examples include some fields such as `TraceProcess.processId`, which remains a plain string because it reflects an external API-facing rank identifier rather than a fully branded internal handle.

This is intentional. The codebase uses branded IDs where the distinction is most valuable, not as a blanket rule for every string field.

## How to use branded IDs correctly

Use branded IDs when:

- building normalized trace objects
- indexing graph maps keyed by specific ID domains
- calling helpers that expect a specific trace ID type

Use `unbrand(...)` when you must cross a boundary that expects a plain string, such as:

- serialization
- interop with external APIs
- DOM or generic UI keys that are intentionally stringly typed

## Serialization and parsing guidance

Branded IDs and refs are compile-time only. At runtime branded string IDs serialize as normal strings and branded numeric refs serialize as normal numbers.

That means:

- JSON and Arrow transports do not preserve the brand automatically
- loaders and builders must re-establish branded IDs and refs when normalizing data
- callers should be explicit about which ID domain they are reconstructing

This is also why preserving exact input fidelity matters. If an upstream parser rounds or mangles identifier values, the brand will not save you.

## Relationship to loaders and normalization

Source-specific builders should treat ID construction as part of normalization.

Typical flow:

1. parse raw source data
2. preserve exact ID values
3. brand them into the appropriate trace ID type during normalization
4. build `TraceProcess`, `TraceSpan`, dependencies, and then `JSONTrace`

This keeps later layers from having to guess which string domain they are handling.

## Common pitfalls

- Treating branded IDs as if they are different runtime objects. They are still strings.
- Converting to plain strings too early and then losing type-safety in the rest of the pipeline.
- Reusing one branded ID domain for another because the raw string “looks the same”.
- Forgetting that some nearby fields are intentionally plain strings, especially external rank identifiers.
- Casting `0` to a numeric ref. Zero is invalid across every numeric runtime-ref family; absence
  should be represented with `null` or `undefined`.
- Reimplementing span-ref arithmetic outside the shared encoders. The `+1` offset is part of the
  encoding contract and must be removed before decoding the chunk/process and row indexes.

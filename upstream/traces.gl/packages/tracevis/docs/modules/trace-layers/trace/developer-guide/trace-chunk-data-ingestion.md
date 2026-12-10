# TraceChunkData Ingestion

`TraceChunkData` is the parser/ingester output for trace chunks. Use it when an
application fetches a bounded source chunk, normalizes that source-specific payload once, and then
hands the normalized chunk to `TraceChunkStore`.

The ownership boundary is:

1. source loader fetches raw JSON, Arrow IPC, database rows, or another source payload
2. source ingester converts the payload into `TraceChunkData`
3. `TraceChunkStore.add(traceChunkData)` or a store `loadChunk` callback consumes it
4. the store returns or retains a finalized `TraceChunk`
5. the caller selects ready stored chunks and materializes an immutable `TraceDataset`
6. the view pairs that `TraceDataset` with the source store when constructing `TraceGraph`

After step 3, callers should treat the `TraceChunkData` object as consumed. The store owns the
resulting `TraceChunk`.

## What To Populate

Every `TraceChunkData` needs these fields:

- `type: 'trace-chunk-data'`
- `chunkKey`: the stable key used by the store descriptor and ready-payload map
- `processes`: process metadata for the rows represented by the chunk
- `spanTable`: Arrow-backed span rows
- `resolvedSameProcessDependencyTable`: Arrow-backed same-process dependencies whose endpoints
  are already resolved for this chunk payload
- `diagnostics`: chunk row count, invalid row count, time bounds, and warning counters
- `refState: 'parser-local'`

Populate these when available:

- `spanSidecarTable`: Arrow-backed row-aligned sidecar fields
- `spanSidecarRows`: temporary compatibility sidecars during migration
- `sourceDependencyTable`: neutral source-level dependency rows, including parent edges that may
  cross chunk boundaries before graph materialization classifies them
- `rowWindowTable`: row-level time-window overlap ranges for visible-window selection
- `sourceData`: bounded, normalized source-owned data needed to publish application state after
  the finalized chunk becomes ready

`same-process` and `cross-process` describe graph semantics, not chunk placement. A dependency
whose endpoints are in different source chunks can still become a same-process dependency after
the store resolves both endpoint owners. Keep dependency adjacency out of `spanSidecarTable` and
source-parser payloads. Dataset assembly prepares sparse incoming, outgoing, and incoming-parent
dependency-ref buckets once from the canonical same-process and cross-process Arrow tables.
Selection and card queries read only the selected span's prepared buckets instead of rescanning an
entire process or every cross-process edge. Incremental append reuses untouched chunk buckets and
copies only prior chunks reached by newly resolved endpoint pairs.

The `spanTable` should include stable `external_span_id` values whenever the source can provide
them. Hidden search, URL compatibility, parent navigation, and cross-chunk source dependency
resolution all use those source ids.

## Repeated String Columns

Large static trace ingestions may store repeated span names, thread identifiers, and primary
timing keys as Arrow `Dictionary<Utf8>` columns. Dictionary storage retains every original string,
including Unicode, while sharing one compact value table across all matching span rows.
Low-cardinality columns use `Uint8` indices when possible and widen to `Uint16` when required;
small or high-cardinality columns retain their original `Utf8` representation.

Consumers must support both plain and dictionary-backed strings. Span-name glyph reads, exact
search, chunk search, and literal-prefix visibility filtering resolve borrowed dictionary UTF-8
bytes directly rather than decoding each span into a JavaScript string. Worker transfer, Arrow
IPC, SQL projection, inspectors, and Chrome trace export preserve the same logical names, owner
identifiers, timing keys, and source-owned user data.

## Source Dependencies

Do not add a separate `parentExternalSpanIdsByRow` payload. Parent pointers are dependency-shaped,
so parsers should emit them through `sourceDependencyTable`:

```ts
buildTraceChunkSourceDependencyTable([
  {
    dependencyKind: 'parent',
    startExternalSpanId: 'head:1',
    endExternalSpanId: 'head:2',
    waitMode: 'start-to-start',
  },
]);
```

The ingester can only emit source ids. The store and visible-window materializer resolve those ids
against the loaded chunk set. That keeps chunk ingestion local while still supporting parent edges
whose source and destination rows live in different chunks.

`sourceDependencyTable` is an Arrow table, not a retained JavaScript `{ rows: [...] }` sidecar.
Temporary arrays used to build its Arrow vectors are fine; transport and stored chunk payloads
should carry the table itself.

## Row Windows

Use `rowWindowTable` when the source chunk is kept for a larger time range than the currently
visible window. Each entry is aligned by stable chunk-local span-ref row index:

```ts
buildTraceChunkRowWindowTable([
  [{ startTimeMs: 10, endTimeMs: 20 }],
  [{ startTimeMs: 1, endTimeMs: 2 }],
]);
```

The store can search all ready rows, while visible-window materialization selects only rows whose
overlap ranges intersect the active `TraceWindow`.

## Adding Chunks

For direct ingestion, call `add`:

```ts
const chunkData: TraceChunkData = ingestSourceChunk(response);
const chunk: TraceChunk = traceStore.add(chunkData);
```

For descriptor-backed chunk loading, return `TraceChunkData` from the loader. The
`TraceChunkStore` finalizes it before recording the ready payload:

```ts
const store = new TraceChunkStore<TraceChunk, SourceDescriptor>({
  identityKey,
  descriptors,
  selectionPolicy,
});

const selection = store.select({
  window: { startTimeMs: window.startTimeMs, endTimeMs: window.endTimeMs },
  spanBudget,
});
const handle = store.setActiveChunkDescriptorSelectionAndLoad({
  descriptors: selection.matchingDescriptors,
  loadChunk: async (descriptor, { signal }) =>
    ingestSourceChunk(await fetchChunk(descriptor, signal)),
});
await handle.completion;

const traceDataset = store.withReadyChunks(selection, ({ ownerRefRegistry, readyChunks }) =>
  buildTraceChunkWindowDataset({
    name,
    ownerRefRegistry,
    window,
    readyChunks,
    maxSpanCount: spanBudget,
  }),
);
const traceGraph = traceDataset ? new TraceGraph({ traceDataset, traceStore: store }) : null;
```

Finalization assigns `chunkIndex` and `chunkRef`, registers process/thread owner refs, derives
external-id and parent lookup indexes, and stores the finalized `TraceChunk`. Non-ref data such as
Arrow tables, sidecar tables, source dependency tables, row-window tables, and diagnostics should be
shared rather than deep-copied. Store-owned source filters are kept as a filter plan and evaluated
for exact row lookups instead of rewriting every loaded chunk when filters change.

The visible selection and immutable graph publication stay with the caller. `TraceChunkStore` owns
the active descriptor-load snapshot, per-chunk readiness, retained payloads, and stable refs; it
does not retain materialized window dataset or graph snapshots.
The optional `maxSpanCount` is enforced on overlapping rows before graph construction, including
when a selected whole chunk exceeds its advertised visible-span budget.

## Source-Owned Publication Handoff

Some source adapters need to publish normalized source-specific state alongside a ready trace
chunk. They may attach that opaque value to parser-local `TraceChunkData.sourceData`. The store
finalizes the chunk first, then commits its clean payload and source value together in the existing
private ready record. Failed finalization never publishes the handoff.

The application-owned publication workflow reads `getLoadedChunk(key)` and
`getLoadedChunkSourceData(key)` only after the canonical store payload is ready. Synchronously
publish the normalized source state, then call
`releaseLoadedChunkSourceData(key, expectedPayload, expectedSourceData)`. Both expected identities
must still match, so stale publication cannot release a replacement chunk's data. Failed
publication leaves the handoff available for reconciliation. Release does not change chunk
readiness or emit another lifecycle event. Native observers may notify an application-owned,
idempotent latest-snapshot reconciliation; their event payloads are not authoritative and a
callback must not synchronously own required publication.

Keep the handoff in memory only. Never copy it into a finalized `TraceChunk`, `TraceDataset`,
`TraceGraph`, JSON transport, or worker messages. Attach it on the owner thread after worker
hydration, and never retain raw responses, Arrow source blocks, credentials, signed URLs,
callbacks, or promises. Release it immediately after successful publication because a graph can
retain its source store even though graph-facing chunks do not contain the handoff. If the source
is retired before publication, `TraceChunkStore.dispose()` releases the remaining handoffs without
invalidating finalized chunks or existing graph snapshots.

## Relationship To ArrowTraceChunk

`TraceChunkData` and `TraceChunk` are the parser/store boundary. `ArrowTraceChunk` is still the
runtime graph/view chunk retained by `TraceDataset` and borrowed by `TraceGraph`.

They are intentionally different today:

- `TraceChunkData` is parser-local and may contain source ids or parser-local row/index placeholders.
- `TraceChunk` is store-owned and includes store indexes, diagnostics, and chunk refs.
- `ArrowTraceChunk` is the materialized runtime table chunk used by a `TraceDataset`; visible-window
  datasets may select a subset of chunk rows while preserving original span refs.

So `ArrowTraceChunk` is still needed while `TraceGraph` borrows store-backed chunks through the
dataset boundary. A later cleanup can rename or collapse runtime chunk types, but it should keep
the parser/store boundary separate from the materialized graph/view boundary.

## Ingestion Checklist

- Keep source-specific mapping in the source ingester.
- Prefer Arrow tables for row-heavy data.
- Use `external_span_id` for stable source identity.
- Emit parent and other source edges through `sourceDependencyTable`.
- Emit window overlap through `rowWindowTable`.
- Keep raw source payloads out of `TraceChunkData`.
- Keep optional `sourceData` normalized and in-memory-only; release it after successful publication.
- Return `TraceChunkData` from loaders and let `TraceChunkStore` finalize it once.

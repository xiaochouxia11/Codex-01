# TraceChunkData

<code>TraceChunkData</code> is the parser-local payload handed to
<code>TraceChunkStore.add(...)</code> or returned by a native foreground descriptor loader. It is
exported from <code>traces.gl/trace-layers/trace</code>.

    import type { TraceChunkData } from 'traces.gl/trace-layers/trace';

## Place in the pipeline

    source records
      -> source-specific ingester
      -> TraceChunkData
      -> TraceChunkStore
      -> TraceChunk
      -> TraceDataset

The ingester owns source parsing and normalization. The store owns stable chunk slots, process and
thread owner refs, retained payloads, and finalization into <code>TraceChunk</code>.

## Fields

| Field                                           | Required | Meaning                                                                  |
| ----------------------------------------------- | -------- | ------------------------------------------------------------------------ |
| <code>type</code>                               | yes      | Literal discriminator: <code>'trace-chunk-data'</code>.                  |
| <code>chunkKey</code>                           | yes      | Stable store-local identity for the normalized payload.                  |
| <code>processes</code>                          | yes      | Metadata for every process represented by rows in this chunk.            |
| <code>spanTable</code>                          | yes      | Canonical Arrow span rows.                                               |
| <code>resolvedSameProcessDependencyTable</code> | yes      | Same-process dependency rows already resolved for this storage chunk.    |
| <code>diagnostics</code>                        | yes      | Row counts, timing bounds, invalid rows, and warning counters.           |
| <code>refState</code>                           | yes      | Literal parser lifecycle marker: <code>'parser-local'</code>.            |
| <code>processId</code>                          | no       | Compatibility owner id for process-scoped parser output.                 |
| <code>spanSidecarTable</code>                   | no       | Row-aligned optional Arrow attributes.                                   |
| <code>crossProcessEndpointsByEndpointId</code>  | no       | Unresolved cross-process endpoints stitched after chunk selection.       |
| <code>sourceDependencyTable</code>              | no       | Neutral source dependencies resolved and classified at graph build time. |
| <code>rowWindowTable</code>                     | no       | Row-aligned overlap ranges used by time-window selection.                |
| <code>sourceData</code>                         | no       | Opaque, in-memory-only normalized source publication data.               |

<code>resolvedSameProcessDependencyTable</code> is the local field name; it corresponds to the
same-process dependency table described in the community trace-layers docs.

## Lifecycle rules

- Treat the payload as consumed after <code>TraceChunkStore.add(...)</code> or successful
  descriptor-loader finalization. Do not mutate or reuse it as a runtime snapshot.
- Keep source identities stable. <code>chunkKey</code>, external span ids, process ids, and
  thread ids are the inputs the store uses to preserve ref identity across windows.
- Keep row-heavy data columnar. The store retains Arrow tables and sidecars by identity instead of
  deep-copying them.
- Finalization binds the Arrow row count and external-id column once. When a chunk has no external
  ids or source dependencies, its optional identity indexes remain empty while its authoritative
  `metadata.rowCount` still describes every span.
- The finalized chunk owns its immutable unfinished-timing summary. Consumers can inspect
  `metadata.hasUnfinishedTimingProjection` without rescanning historical primary or secondary
  timing rows.
- Emit source dependencies when endpoints may cross chunks; the selected dataset resolves them
  after all ready chunks are known.
- Keep <code>sourceData</code> bounded, normalized, and source-owned. It must not contain raw
  source payloads, credentials, signed URLs, callbacks, or promises. Attach it on the owner thread
  after any worker hydration; JSON and worker transport never carry it.
- The store retains <code>sourceData</code> only in its existing private ready record after chunk
  finalization succeeds. It never copies that data into <code>TraceChunk</code>,
  <code>TraceDataset</code>, or <code>TraceGraph</code>. After successfully publishing source
  state, release the handoff with <code>releaseLoadedChunkSourceData(...)</code>.

## Related APIs

- [TraceChunkData ingestion](../developer-guide/trace-chunk-data-ingestion.md)
- [TraceChunkStore](./trace-chunk-store.md)
- [TraceDataset and Arrow chunks](./arrow-trace.md)

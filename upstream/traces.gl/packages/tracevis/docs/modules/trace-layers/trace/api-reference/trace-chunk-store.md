# TraceChunkStore

`TraceChunkStore` is the retained chunk boundary between source-specific ingestion and immutable
runtime datasets. It is exported from `traces.gl/trace-layers/trace`.

## Ownership

```text
TraceChunkData (parser-local)
  -> TraceChunkStore.add / active descriptor load / background prefetch
  -> TraceChunk (store-owned, stable refs)
  -> buildTraceChunkWindowDataset
  -> TraceDataset (immutable runtime snapshot)
```

The store owns:

- descriptor registration and stable chunk slots
- ready, pending, and failed load state
- one observable active foreground descriptor-load lifecycle
- finalization of parser-local `TraceChunkData` into `TraceChunk`
- process/thread owner-ref allocation
- ready-payload retention and explicit unloads
- optional source-publication data held temporarily in the same private ready record

It does not own the current visible selection, a materialized `TraceDataset`, a
`TraceViewSnapshot`, or a `TraceGraph`.

One private, non-exported loading manager owns foreground generations, pending/failed attempts,
cancellation, foreground/background ownership, and deferred observer delivery. Its owning
store retains descriptor catalogs, finalized chunks, source handoffs, and stable refs. Their narrow
synchronous storage boundary never invokes observers or dispatches manager commands; canonical
state commits before deferred notifications. The manager adds no public loading API or second
lifecycle owner.

Hidden-span search and navigation accept narrow structural Arrow-backed view contracts rather than
the concrete `TraceGraph`. The store reads span details from ready chunk rows directly; it never
constructs a synthetic inspector graph or a second runtime dataset.

## Construction

```ts
const store = new TraceChunkStore<TraceChunk, SourceDescriptor>({
  identityKey,
  descriptors,
  selectionPolicy,
  spanUrlCodec,
});
```

| Option            | Meaning                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------- |
| `identityKey`     | Stable caller-owned identity for one active trace/run.                                            |
| `descriptors`     | Fetchable chunk catalog with stable `chunkKey`, family, time envelope, and advertised span count. |
| `selectionPolicy` | Chooses descriptors for one visible window and span budget.                                       |
| `spanUrlCodec`    | Optional source-owned codec for URL span-id serialization.                                        |

`TraceChunkDescriptorCatalog<TDescriptor>` is the exported readonly descriptor-list type:
`readonly TDescriptor[]`. It names the source catalog without creating another runtime owner,
cache, or lifecycle.

Use `createStaticTraceChunkStore` or `createStaticTraceGraphRuntimeSource` for eager/static
sources that already have all parser-local chunks. `createStaticTraceGraphRuntimeSource` also
accepts `crossProcessDependencyTable` when a loader has already built the graph-global Arrow
dependency table. The supplied table takes precedence over compatibility
`crossProcessDependencies` objects and retains its canonical identity when endpoint refs require
no changes.

When acquisition or parsing is asynchronous, wrap the source-specific boundary in a
`TraceStaticSourceAdapter` and call `loadStaticTraceGraphRuntimeSource`:

```ts
const abortController = new AbortController();
const runtimeSource = await loadStaticTraceGraphRuntimeSource({
  source: selectedFile,
  signal: abortController.signal,
  adapter: chromeTraceAdapter,
  onProgress: publishLoadProgress,
});
```

The helper is stateless. Application state continues to own selected-source identity, progress,
failure, cancellation intent, and immutable runtime publication. The adapter owns only acquisition
and normalization, and the returned `TraceChunkStore` owns finalized chunks. Cancellation rejects
promptly and prevents late adapter completion from creating a store.

The `source` value is passed only to the adapter and is not retained by the returned runtime.
Adapters must not copy credentials, signed URLs, file handles, raw responses, or other sensitive
source values into chunks, graph metadata, or returned options. Return only normalized traces.gl
runtime inputs.

## Active descriptor loading

Use the descriptor API when the application already knows the exact ordered foreground selection,
such as selected ranks or process partitions:

```ts
const unsubscribe = store.subscribeActiveDescriptorLoad(() => scheduleLoadReconciliation());

const handle = store.setActiveChunkDescriptorSelectionAndLoad({
  catalog: refreshedCatalog,
  descriptors: selectedDescriptors,
  loadChunk: async (descriptor, { signal }) =>
    ingestSourceChunk(await fetchChunk(descriptor, signal)),
});
scheduleLoadReconciliation();

const outcome = await handle.completion;
unsubscribe();
```

`catalog` is optional. When supplied, its complete descriptor catalog and the ordered
foreground selection are accepted as one atomic command. A changed selection installs the successor
before superseding the predecessor, preserves pending loads shared by both selections, and cancels
only work with no remaining owner. An unchanged selection keeps its existing request handle even
when catalog metadata changes. Invalid catalogs or selected keys do not partially replace the
current catalog or request. Continue using `replaceDescriptors` for independent catalog-only or
streaming updates.

The ordered canonical `chunkKey` sequence defines request equality. Repeating the selection with
new arrays, descriptor objects, loader closures, renders, or subscribers returns the exact same
handle and completion promise. A changed selection synchronously installs a new generation,
resolves the old one as `superseded`, shares overlapping pending chunks, and aborts pending chunks
with no remaining owner.

The completion promise always resolves with `ready`, `failed`, `skipped`, `cancelled`, or
`superseded`. Ordinary failures wait for sibling attempts so successful payloads remain usable and
observers always receive a terminal snapshot. Replace the descriptor selection atomically to
supersede prior work, use `restartActiveDescriptorLoad` for an explicit retry or reload, and call
`dispose()` when retiring the entire store. Restart takes an expected request ref so stale owners
cannot restart newer work. Treat that ref as opaque and retain the exact object returned by the
handle; its fields are diagnostics, not a reconstructible equality key.

Subscriptions are observational only. Adding or removing a listener never acquires work ownership,
changes a generation, or cancels a request. Loading snapshots carry scalar counts and the first
ordinary failure; terminal snapshots add ordered failure, skip, and cancellation details once,
avoiding per-settlement copies of the whole selection. Observer delivery is FIFO across reentrant
commands, and observer exceptions cannot change payload or request outcomes.

Subscriptions are for progress, diagnostics, and notification. A callback may schedule idempotent
application-owned reconciliation, but event payloads are not authoritative and callbacks must not
synchronously own required publication. Schedule an initial reconciliation after the load command,
then reconcile incremental notifications from the latest store snapshot and committed payloads.
Handle publication failures in the application workflow, and keep materialization free of
descriptor, payload, or lifecycle mutations.

`getActiveDescriptorLoadSnapshot` returns the current immutable request snapshot.
`getChunkLoadState` and `getChunkLoadError` remain the retained per-chunk truth. Directly unloading
or replacing a selected key invalidates a completed current request: the getter returns `null` and
subscribers receive an event whose `snapshot` is `null`, while the old handle keeps its immutable
historical outcome. A later identical `setActiveChunkDescriptorSelectionAndLoad` therefore starts a
new generation.

## Source publication handoff

Parser-local `TraceChunkData.sourceData` may hold an opaque, normalized source-owned publication
value. Successful finalization commits the finalized payload and that value together in the
existing private ready record before an active-load event includes the chunk in `newReadyChunkKeys`.
An application owner can synchronously publish source state from that committed pair:

```ts
const payload = store.getLoadedChunk(chunkKey);
const sourceData = store.getLoadedChunkSourceData(chunkKey);

if (payload !== undefined && sourceData !== undefined) {
  publishSourceState(sourceData);
  store.releaseLoadedChunkSourceData(chunkKey, payload, sourceData);
}
```

Release occurs only after publication succeeds and only when both expected identities still match
the current ready record. It changes neither chunk readiness nor request lifecycle state. Release
promptly: graphs can retain a reference to their source store even though finalized chunks,
datasets, graphs, JSON transport, and worker messages never receive the source value.

## Disposal

Call `dispose()` when the application permanently replaces or retires a store. Disposal is
idempotent and non-observable: it first detaches listeners and clears queued notifications, then
cancels the current nonterminal foreground request. Its completion resolves `cancelled`; every
terminal handle retains its existing outcome. No terminal listener runs; the application owner
publishes its own source replacement. Disposal also aborts foreground and background pending work,
clears failure state, and releases every unpublished private source handoff.
The readonly `isDisposed` property becomes `true`. A disposed store rejects new loading and
mutation.

Disposal intentionally retains finalized ready chunks and their descriptors: immutable datasets and
graphs that already borrow the store continue to resolve chunk refs, inspect rows, and read existing
payloads. It retires source work without invalidating published graph snapshots.

## Window selection and materialization

```ts
const selection = store.select({
  window: {
    startTimeMs: window.startTimeMs,
    endTimeMs: window.endTimeMs,
  },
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
```

`select` computes matching and visible descriptors synchronously without fetching. Submit the
ordered matching selection to the native foreground command, and reconcile incremental snapshots
from its existing observational subscription. Keep viewport throttling, directional overscan,
and background-prefetch cancellation with the application owner rather than adding store-owned
window subscriptions or callback timers.
`withReadyChunks` invokes a caller-owned materializer only after selected ready payloads exist.
`maxSpanCount` caps actual overlapping rows even when one required whole chunk exceeds the
advertised descriptor budget; omit it or pass `null` for unlimited materialization.

## Public methods

| API                                                                         | Use                                                                          |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `add(traceChunkData)`                                                       | Consume parser-local data immediately and return the finalized `TraceChunk`. |
| `replaceDescriptors(descriptors)`                                           | Replace the fetch catalog independently without evicting ready payloads.     |
| `setActiveChunkDescriptorSelectionAndLoad(params)`                          | Atomically accept an optional catalog and one ordered foreground selection.  |
| `restartActiveDescriptorLoad(params)`                                       | Explicitly retry missing chunks or unload and reload the active selection.   |
| `getActiveDescriptorLoadSnapshot()` / `subscribeActiveDescriptorLoad(fn)`   | Observe immutable request state without owning work.                         |
| `prefetchChunks(params)`                                                    | Lease background descriptors without replacing the foreground selection.     |
| `select({window, spanBudget})`                                              | Apply the selection policy without loading.                                  |
| `withReadyChunks(selection, buildResult)`                                   | Materialize a dataset or another caller-owned result from ready chunks.      |
| `getReadyChunks(descriptors)` / `getReadyChunkByIndex(index)`               | Borrow retained ready payloads.                                              |
| `getLoadedChunk(key)` / `getChunkLoadState(key)` / `getChunkLoadError(key)` | Inspect one chunk's readiness.                                               |
| `getLoadedChunkSourceData(key)`                                             | Borrow an opaque source-publication handoff from a ready chunk.              |
| `releaseLoadedChunkSourceData(key, expectedPayload, expectedSourceData)`    | Release the handoff after publication if both expected identities match.     |
| `unloadChunks(keys)`                                                        | Explicitly release payloads regardless of foreground/background ownership.   |
| `unloadUnownedChunks(keys)`                                                 | Unload only chunks without foreground selection or background leases.        |
| `dispose()`                                                                 | Retire source work and handoffs while preserving already-published chunks.   |
| `isDisposed`                                                                | Read whether the store has been permanently retired.                         |
| `getDiagnostics()`                                                          | Read cheap retained-state counters.                                          |
| `searchSpans(params)` / `getSpanDetailSource(ref)`                          | Query ready store rows outside the active dataset window.                    |
| `getSpanRefAvailability(ref)` / `getSpanFilterNavigation(params)`           | Explain hidden or unloaded span refs to search/inspector surfaces.           |

## Invariants

- `chunkKey` is stable across descriptor replacement and reloads.
- Chunk slots are append-only; a `SpanRef` remains decodable after window changes.
- After `add` or successful descriptor-loader finalization, treat the input `TraceChunkData` as
  consumed.
- Arrow tables and sidecars are retained by identity; finalization must not deep-copy row-heavy
  payloads.
- Optional source-publication data is committed only after successful finalization, remains in the
  same canonical ready record, and is released after successful owner publication.
- Optional catalog replacement and foreground selection commit together, preserving overlapping
  pending chunks and an idempotently reused selection.
- Static source adapters remain stateless and never become a third loading owner or cache.
- Disposing a store stops future work and releases private source handoffs without invalidating
  finalized chunks or existing immutable graphs.
- Changing filters does not rewrite stored chunks. Build a new `TraceViewSnapshot` after
  materialization instead.

Related pages: [TraceChunkData](./trace-chunk-data.md),
[TraceChunkData ingestion](../developer-guide/trace-chunk-data-ingestion.md),
[TraceDataset and Arrow chunks](./arrow-trace.md), and
[TraceViewSnapshot](./trace-view-snapshot.md).

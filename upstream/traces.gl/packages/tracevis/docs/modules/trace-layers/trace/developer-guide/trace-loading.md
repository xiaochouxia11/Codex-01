# Trace Loading

This page describes the three main loading strategies that show up in trace applications built on
top of `trace-graph`:

1. process-sliced loading
2. time-sliced loading
3. streaming loading

All three strategies eventually converge on the same normalized contracts:

- source-shaped data becomes schema-typed Arrow span and dependency rows;
- parser-local chunks publish low-cardinality process metadata and stable endpoint refs; and
- static or streaming adapters finalize canonical `TraceDataset` snapshots borrowed by
  `TraceGraph`, `TraceViewSnapshot`, and `TraceEngine`.

Use this page when the main question is not "how do I parse one format?" but rather "what loading
shape should my application use, and where should the boundaries live?"

It complements:

- [Traces overview](./traces-overview.md)
- [Ingesting traces](./ingesting-traces.md)
- [TraceChunkData ingestion](./trace-chunk-data-ingestion.md)
- [Loaders index](../loaders/README.md)

## Choosing a loading strategy

Use process-sliced loading when the natural unit of retrieval is a process, rank, host, or shard.

Use time-sliced loading when the natural unit of retrieval is a bounded time window and the full
trace is too large to materialize at once.

Use streaming loading when the source is live or incremental and the UI should update as new rows
arrive.

The important design rule is that the loader strategy should stay upstream of the renderer.
`DeckTraceGraph`, `TraceGraph`, and most UI code should not need to know whether the current data
arrived from a static file, a time window, or a live feed.

## Load a trace directly

For a browser-selected Chrome trace, start with the public one-call loader:

```ts
import { loadTrace } from 'traces.gl/trace-layers/trace';

const traceGraph = await loadTrace(file, { signal });
```

The same function accepts parsed Chrome trace JSON, JSON text, UTF-8 buffers, and top-level event
arrays. It creates the normalized store-backed graph internally without retaining the file, raw
text, or source descriptor. Use `{ name }` to override the default filename-based graph label.

## Static source adapter boundary

When a host needs its own asynchronous source format, progress protocol, or large-trace worker,
the lower-level `TraceStaticSourceAdapter` remains available:

```ts
const runtimeSource = await loadStaticTraceGraphRuntimeSource({
  source,
  signal: request.abortController.signal,
  adapter: chromeTraceAdapter,
  onProgress: (progress) => sourceStore.publishProgress(request, progress),
});

sourceStore.publishReady(request, runtimeSource);
```

The adapter receives the application-owned source and `AbortSignal`, reports source-defined
progress, and returns neutral `StaticTraceGraphRuntimeSourceOptions`. The helper creates the eager
store-backed runtime only after normalization completes and cancellation has not won. It does not
retain the source or own request identity, retries, errors, roles, or publication.

Adapters that prepare graph-global dependencies in a worker should return
`crossProcessDependencyTable` alongside their parser-local chunks. The static runtime consumes the
supplied Arrow table directly, preserving canonical table identity and avoiding a main-thread
dependency-object round trip. Legacy adapters may continue returning `crossProcessDependencies`.

Keep the two-owner model intact:

- application state owns selected sources, canonical request identity, progress and failure state,
  cancellation intent, and immutable runtime publication;
- each returned `TraceChunkStore` owns finalized chunks and stable refs for the published runtime.

Do not add a module-global promise map, React effect lifecycle, adapter cache, or required observer
protocol between those owners. Source adapters must also keep credentials, signed URLs, raw
responses, file handles, and other sensitive acquisition values out of returned chunks and graph
metadata.

## Process-sliced trace data

Process-sliced loading is the right model when the upstream data source is already partitioned by
execution context.

Typical examples:

- one file per process or rank
- one API response per host or worker
- one trace shard per logical service instance

### What this looks like

The loader picks a set of process IDs, fetches those process-local payloads, normalizes each one
into process metadata and typed Arrow span and dependency tables, and then materializes one
dataset from the currently loaded subset.

Conceptually:

1. discover available processes
2. load one or more process payloads
3. normalize each payload into process metadata and parser-local Arrow chunks
4. stitch cross-process endpoints that can be resolved across the loaded subset
5. finalize those chunks into one canonical `TraceDataset`

### Why use it

Process slicing works well when:

- operators navigate by rank, host, actor, or service instance
- process-local payloads are independently retrievable
- partial loading by process is more useful than partial loading by time
- the application needs stable process identity even when only part of the run is loaded

### Main tradeoffs

Strengths:

- good fit for distributed-system traces
- easy to keep process identity and metadata stable
- partial loading is intuitive to users

Costs:

- cross-process dependency stitching is incomplete until all relevant processes are present
- a long-lived process can still be very large even when process slicing is available
- process discovery and paging are application concerns rather than generic `trace-graph` concerns

### Where `trace-graph` fits

`trace-graph` does not require a special process-sliced runtime. The process-sliced loader
lives in application code, produces parser-local `TraceChunkData` directly, and finalizes one
canonical `TraceDataset` through the shared chunk/store seam.

That means the reusable contract is:

- preserve stable ids
- normalize into Arrow rows and process metadata
- build parser-local chunks and one canonical `TraceDataset`

## Time-sliced trace data

Time-sliced loading is the right model when data retrieval is bounded by time rather than by
process identity.

Typical examples:

- chunk files whose metadata advertises `[start, end]` coverage
- APIs that return spans overlapping a requested time window
- trace warehouses where the efficient retrieval unit is a time bucket

### What this looks like

The loader picks chunks or windows that overlap a requested time range, loads only those slices,
then builds a trace from the selected window.

Conceptually:

1. choose a time window
2. find chunks or queries that overlap that window
3. load only that bounded subset
4. normalize the returned records
5. build one window-specific trace

### Why use it

Time slicing works well when:

- the full run is too large to load at once
- users mostly investigate a narrow time interval
- storage is already organized by time buckets
- the application needs predictable load budgets

### Main tradeoffs

Strengths:

- keeps latency and memory bounded for very large traces
- naturally matches zoomed-in or time-range-first exploration
- supports span-budget or chunk-budget guardrails

Costs:

- dependency fidelity near slice boundaries is harder
- long-lived spans can straddle windows
- "complete trace" semantics are weaker because the loaded graph only covers a bounded time view

### Design guidance

Time slicing should remain a loader concern, not a renderer concern.

The loader should materialize a canonical `TraceDataset` for the selected window, and the view
should construct the displayed `TraceGraph` from that dataset plus any source store needed for
hidden row lookup or URL navigation. The renderer should not receive raw chunk metadata.
If the application wants to surface omissions, truncation, or boundary uncertainty, expose that as
metadata or UI state next to the graph rather than teaching generic rendering code about chunk
catalogs.

### Stored chunk stores

`TraceChunkStore` is the shared primitive for time-sliced applications that want to keep fetched
retrieval chunks around while rebuilding a smaller visible view from a caller-selected subset.

It owns:

- the active descriptor catalog for one trace identity
- ready and in-flight chunk payload retention
- retry-safe deduplication for overlapping requests
- pluggable visible-subset selection policies such as the chronological span-budget policy
- one idempotent active descriptor selection with explicit terminal outcomes and native observers
- atomic catalog-plus-selection replacement that preserves overlapping pending chunks
- independent cancellable background-prefetch leases that share canonical pending payloads

Descriptors are catalog metadata for chunks that are known or available to load: stable key,
family, time envelope, ordering fields, and advertised row counts. They are intentionally separate
from retained payloads. A described chunk may be not loaded, pending, ready, or failed and
retryable; refreshing descriptors for the same trace identity does not discard ready payloads with
matching chunk keys.

It does not fetch source formats or construct displayed `TraceGraph` instances itself. Applications
still own retrieval and source-specific normalization before storing payloads. When a time-sliced
application also wants incremental display from chunk data, the caller selects the visible
descriptors for an immutable materialization window, passes that selection to `withReadyChunks(...)`, and
builds one partial or complete `TraceDataset` from the ready payloads. The view pairs that dataset
with the store when constructing the next `TraceGraph`.

Keep exactly two ownership boundaries. Application state owns the selected source, application
publication, and immutable datasets or graphs. `TraceChunkStore` owns its descriptor catalog,
accepted foreground request, cancellation, ready and pending payloads, failures, and stable refs.
Source adapters only fetch and normalize; rendering only observes published data. A bounded
application-owned holder may name the current store, but it must not become another lifecycle,
coordinator, cache, progress protocol, or mandatory observer callback.

A private manager coordinates the store's existing request generations, attempts, cancellation,
foreground/background ownership, and observer deferral without introducing another public lifecycle.
The store keeps its descriptor catalog, finalized chunks, source handoffs, and stable refs; its
synchronous storage boundary commits canonical state before manager notifications are delivered.

When a source catalog and desired foreground selection change together, pass both to the existing
command:

```ts
store.setActiveChunkDescriptorSelectionAndLoad({
  catalog: refreshedCatalog,
  descriptors: selectedDescriptors,
  loadChunk,
});
```

The exported `TraceChunkDescriptorCatalog<TDescriptor>` type names a readonly descriptor list; it
does not add a runtime owner. The store accepts the catalog and selection atomically, installs a
changed successor before superseding its predecessor, preserves overlapping pending chunks, and
reuses the existing handle when the selected ordered keys do not change. Projection reads committed
chunks; it must never refresh descriptors, start loads, or otherwise mutate the store while
constructing an immutable application snapshot. A native callback may notify the application owner
to schedule idempotent reconciliation from the latest canonical snapshot. The load command also
schedules initial reconciliation. Event payloads remain hints; callbacks never synchronously own
required publication. React selects application-owned state and does not own request cancellation
through effect cleanup.

When a source is permanently retired, call `store.dispose()`; the readonly `store.isDisposed`
property becomes `true`. Disposal detaches observers before cancelling its foreground handle and
never delivers a terminal callback; every terminal handle retains its existing outcome, and the
application owner publishes its own source replacement.
It aborts foreground/background pending source work, clears failures, and releases unpublished
source handoffs while retaining finalized payloads and descriptors for
previously published graphs. The retired store rejects new loading or mutation.

Keep the names distinct:

- `TraceChunkStore` is the mutable retained descriptor/payload owner.
- An application-owned store holder identifies one selected source and live `TraceChunkStore`; it
  does not duplicate the chunk lifecycle or own a separate event protocol.
- `TraceGraphSpanLookupStore` is the narrow optional store-backed span availability, search,
  detail, and navigation contract consumed by `TraceGraph`; it exposes no retained-chunk array.

Selection policies may distinguish between descriptors that should be loaded or retained and
descriptors that should be materialized into the visible graph. Use this when an application must
continue fetching chunks that match the active window but hide oversized chunks, explicitly
deselected chunks, or other source-specific subsets from the current view.

If an application needs to stop one ensure pass without treating the skipped descriptors as failed,
its loader may throw `TraceChunkStoreLoadSkippedError`. The store leaves those descriptors
unloaded and retryable, returns the ready subset from that ensure pass, and still rejects ordinary
loader errors so real failures remain visible to the caller.

For span-oriented retrieval chunks, prefer normalizing source responses into `TraceChunkData` at
the ingestion boundary. This keeps the store canonical in traces.gl terms: the parser output owns
Arrow-backed span, sidecar, source-dependency, and row-window tables plus chunk-level diagnostics.
`TraceChunkStore` then finalizes that data once into store-owned `TraceChunk`s. The generic chunk
helpers can then:

- materialize the visible time window from ready normalized chunks
- append newly ready process-scoped chunks to an existing `TraceDataset` with
  `appendTraceDatasetFromReadyTraceChunks(...)` when the selected ready chunks preserve the
  previous dataset prefix
- search all ready loaded chunk rows while annotating rows hidden from the active graph as
  `outside-window`
- resolve visible ancestors and descendants by walking chunk parent indexes

Use the append helper only for append-only selected ready chunk growth. When the selected subset
changes, a prior selected chunk disappears, or a source needs non-prefix rewrites, rebuild the
`TraceDataset` from the selected ready chunks. Runtime graphs borrow that canonical dataset
directly; there is no dataset-to-graph-data projection boundary.

Source adapters should keep proprietary chunk responses only long enough to produce that generic
payload. Source-specific details such as API chunk ids, URL compatibility, and source-id
namespacing should stay in source ingestion or encoding code.

For the field-by-field contract and examples, see
[TraceChunkData ingestion](./trace-chunk-data-ingestion.md).

## Streaming trace data

Streaming loading is the right model when the source produces new trace rows over time and the
application should incrementally publish updated snapshots.

Typical examples:

- live Chrome Trace event feeds
- chunked Chrome Trace JSON file replay
- custom `AsyncIterable` sources backed by sockets, polling, or in-process event streams

### What this looks like

Streaming in `trace-graph` is now a first-class runtime rather than an ad hoc app pattern.

The core pieces are:

- `TraceStreamChunk`: normalized append, upsert, or replacement operations
- `TraceStreamSession`: mutable ingestion state plus immutable published snapshots
- `createTraceStreamEngineController(...)`: one persistent interactive engine across generations
- `createChromeTraceIncrementalParser(...)`: stateful Chrome events-to-deltas normalization
- `streamChromeTraceEventChunks(...)`
- `streamChromeTraceFileChunks(...)`

Conceptually:

1. open one `TraceStreamSession`
2. consume an `AsyncIterable<TraceStreamChunk>`
3. apply chunks into mutable state
4. publish immutable `TraceDataset` + `TraceGraph` snapshots on a bounded cadence
5. render only the published snapshots

### Why use it

Streaming works well when:

- data is still being produced
- the UI should update before the full trace is available
- the source is naturally append-only or upsert-based
- the application wants one live session abstraction that can support both built-in and custom
  sources

### Default built-in support

The default built-in streaming source is Chrome Trace data:

- parsed event streams via `AsyncIterable<ChromeTraceEvent | ChromeTraceEvent[]>`
- chunked file/text streams via `AsyncIterable<string | Uint8Array>`

Those helpers normalize each newly consumed Chrome event batch into append/upsert deltas and
publish them through the same streaming session contract used by custom sources. They do not
reparse or retain the raw event prefix after a batch has been lowered. Cross-batch `B`/`E` spans
and flow anchors are carried in compact parser state. The first observed non-metadata event fixes
the live time origin; later batches never shift already-published rows, while stable ids continue
to use unshifted source timestamps.

For an interactive viewer, bind the session through `createTraceStreamEngineController(...)`.
The controller keeps one engine instance mounted, advances a separate monotonic graph generation,
and rebinds stable selected refs while the session publishes newer immutable graphs.

### Custom sources

Custom sources should target `TraceStreamChunk`, not React state and not hand-built deck objects.

That keeps the architecture consistent:

- source-specific adapters own retrieval and source semantics
- the streaming session owns mutable ingestion state
- published snapshots remain immutable and renderer-facing

### Main tradeoffs

Strengths:

- supports live data and replay workloads
- keeps expensive graph rebuilding out of React
- unifies built-in and custom live sources behind one contract

Costs:

- applications need stable ids for upserts
- snapshot publication cadence becomes a design choice
- process ordering and row stability need explicit invariants

### Invariants for streaming sources

The current streaming runtime is intentionally conservative:

- process order is first-seen stable
- row order within a process is append-only stable
- upserts mutate existing rows without reordering them
- Chrome adapters emit only newly normalized rows rather than cumulative replacements
- one engine instance can remain mounted across every published graph generation
- deletes and rolling eviction are not part of normalized session-row ownership
- normalized rows and published snapshots have finite explicit session budgets
- parser-only duration and flow state has an independent finite budget
- over-budget new rows degrade deterministically while existing-row upserts remain valid
- diagnostics are exact fixed-size counters rather than retained samples or raw rows

That bias keeps selection state, expansion state, and viewport logic easier to reason about across
published snapshots. For long-lived feeds, applications should surface `budgetState`, choose limits
for their browser memory envelope, and reset or rotate the session after publication saturation.

## Recommended boundary between loaders and rendering

No matter which loading strategy you use, keep these layers separate:

1. source retrieval
2. source-specific parsing or normalization
3. shared `trace-graph` construction or streaming publication
4. layout and rendering

If a renderer needs to understand source paging, chunk catalogs, or live transport details, the
loading architecture is leaking too far downstream.

## Rule of thumb

- process-sliced: optimize for selective process identity
- time-sliced: optimize for bounded time windows
- streaming: optimize for incremental publication

They are not mutually exclusive. A large trace product may use process-sliced retrieval for static
investigation, time-sliced retrieval for huge historical windows, and streaming sessions for live
capture, while still normalizing everything into the same shared trace model.

# traces.gl Architecture Notes

This page records the architectural direction and current migration seams for large-trace work in
`traces.gl`. API reference pages describe today's concrete contracts; this page explains the
ownership rules that keep those contracts moving toward one columnar runtime.

## North star

The runtime should have one authoritative columnar source of truth:

```text
source adapters
  -> canonical Arrow chunks / TraceDataset
  -> TraceViewSnapshot (typed visibility)
  -> TraceLayout (lane columns + row geometry)
  -> foreground scenes / overview scenes / path data (binary deck inputs)
  -> deck layers
```

`TraceLayout` is the remaining object-heavy runtime boundary. Binary render data is now exposed
as three explicit owners—foreground scenes, overview scenes, and path data—rather than another
top-level wrapper. The intended cleanup is to keep narrowing layout into explicit columnar
snapshots, not to add another parallel model.

JSON-safe and plain-object trace shapes remain useful at ingestion, card, and debugging boundaries.
Chrome Trace export reads the canonical dataset directly instead of materializing a compatibility
graph. Plain objects should not become a second runtime model that layout, rendering, and
interaction paths repeatedly rebuild.

`SpanRef` and other numeric refs are the stable identity layer. Source IDs remain useful for labels,
URLs, and compatibility, but hot runtime joins should use refs into canonical Arrow-backed rows.

## What Arrow-native means

Arrow-native does not mean every stage is an Arrow table. It means row-heavy runtime state stays
columnar and consumers read the smallest fields they need.

- Adopt canonical input Arrow buffers directly when schema and ownership allow it.
- Allocate transformed IDs, refs, timing projections, and normalized dependencies once.
- Read hot paths through field, batch, or cursor accessors rather than materializing full row
  objects.
- When a render builder already owns typed output buffers, bind canonical columns once and stream
  fields directly into those buffers. If filtering or compatibility IDs rewrite row semantics,
  fall back to the generic path instead of retaining a second projection.
- Materialize one compatibility object only when a low-frequency surface such as a tooltip, card,
  or debugger actually needs it.
- Keep low-cardinality process and thread metadata simple until it is proven hot; columnarize span,
  dependency, endpoint, and geometry paths first.

Per-span JavaScript objects, arrays, maps, and sets are often more expensive than the Arrow bytes
they summarize. They also create a second invalidation problem. Prefer chunk-aligned masks and
typed ref/range sources over cloned visible graphs.

## What zero-copy means

The useful target is zero-copy ingestion and storage plus one controlled derivation into render
buffers.

- If an input already matches the canonical schema, preserve its Arrow buffers.
- If an adapter must normalize data, allocate each derived column once and then transfer or retain
  ownership explicitly.
- Appending chunks should preserve the identity of prior Arrow chunks and record batches.
- Layout and deck geometry are derived data; they cannot honestly be called zero-copy.
- Geometry, style, dependency, label, and interaction buffers should be independently versioned so
  a small change does not rebuild all of them.

Ownership matters as much as allocation count. A worker may receive transferred buffers only after
the previous owner has stopped reading them. A fallback path must happen before transfer, or it
must refetch/rebuild rather than touching detached buffers.

## Layer responsibilities

| Layer                  | Owns                                                                         | Avoids                                                |
| ---------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------- |
| Source adapter         | Source-specific decoding and normalization                                   | Leaking proprietary formats into shared traces.gl     |
| Dataset                | Immutable Arrow chunks, canonical refs, dependency tables, explicit revision | Render geometry, React state, duplicate object graphs |
| Visibility/filter view | Chunk-local masks, normalized filter inputs, and filtered counts             | Cloned process/span/dependency trees                  |
| Layout                 | Lane columns, row geometry, process placement, and current bounds            | Deck props, colors, hover state                       |
| Render snapshot        | Stable binary geometry/style/dependency/label buffers                        | Reading source rows through object accessors          |
| React/deck             | Interaction wiring and layer instantiation from prepared snapshots           | Expensive trace assembly during render or hooks       |

Application-specific parsers and API shapes stay in the consuming application. Generic chunk
finalization, ref allocation, append behavior, and dependency normalization belong in shared
traces.gl.

Framework-neutral trace utilities and contracts, including JSON parsing, logging, and embedding
host capabilities, belong to `traces.gl/trace-layers/trace`. Host-owned stores, loaders, and
source adapters must use these capabilities without loading React presentation modules. The
`traces.gl/trace-layers/react` entrypoint is reserved for components, hooks, and UI integrations.

`trace-graph/trace-settings.ts` is the single owner of `TraceVisSettings`, interaction settings,
lane-ordering policies, parent-direction policies, and process-activity aggregation modes. Graph
modules must not import layout, prepared-state, React, or deck implementations to restate those
settings or derive presentation data.

## Entity-owned modules

Organize the trace runtime by primary owner rather than by historical JSON or Arrow implementation:

```text
trace/
  ingestion/
  dataset/
  snapshot/
  graph/
  engine/
  layout/
```

Each entity owns its implementation, internal helpers, types, and tests:

- `ingestion/` normalizes source records into typed Arrow chunks and owns JSON interchange. It does
  not compute collapsed activity or justify a parallel object graph after ingestion.
- `dataset/` owns canonical immutable chunks, Arrow span and dependency tables, and refs.
- `snapshot/` owns visibility masks, filter inputs, and filtered counts for one dataset.
- `graph/` borrows one dataset and snapshot for runtime queries and owns span navigation; it does
  not import layout or prepared-state owners or retain a competing row or dependency representation.
- `engine/` owns mounted interaction state, derives collapsed-process activity from current graph
  rows and layout geometry, and publishes immutable prepared render state.
- `layout/` derives lanes and geometry from the current graph and snapshot.

These directories describe the target ownership layout, not a claim that every existing file has
already moved. The current `trace-graph/`, `trace-layout/`, `trace-view-state/`, and root-level
dataset and snapshot modules should migrate one entity at a time. Keep the supported public
`traces.gl/trace-layers/trace` entrypoint stable during those moves. Do not introduce a
second pipeline, compatibility wrappers, additional runtime models, or an all-package rename.

Stream, exact-name, and cross-process endpoint navigation belong to the graph query owner. Consume
their ref-native helpers from `traces.gl/trace-layers/trace`; React presents the resulting
navigation without owning graph traversal or re-exporting graph-only APIs.

## Revisions instead of hidden caches

Performance reuse should be explicit and local to the data lifecycle:

- use immutable snapshots, stable object identity, and monotonic revisions;
- preserve unchanged buffer groups when their direct inputs did not change;
- avoid serialized keys over spans, dependencies, threads, rows, or geometry;
- avoid hidden caches that retain large graphs, Arrow tables, typed arrays, or deck buffers.

The system should be able to answer why a buffer changed from direct input revisions, not from a
large fingerprint or an invisible cache entry.

A cache is not a substitute for ownership. Before retaining another graph, layout, table, typed
array, or deck buffer, first ask whether the stage boundary is wrong:

- if a consumer repeatedly rebuilds the same projection, make that projection an explicit
  immutable snapshot;
- if only a few rows changed, preserve unchanged chunk pages and rebuild the affected pages;
- if a caller needs identity, pass the owning snapshot or revision directly;
- if the reuse rule needs a serialized key over row-heavy data, the reuse rule is probably too
  expensive to be worth having.

The acceptable default is no cache. An exception should name its owner, bounded lifetime, maximum
retained bytes, invalidation input, and benchmark evidence; otherwise it is deferred work hiding in
memory.

Trace layout follows that rule directly: build one layout from the current graph/snapshot pair,
then derive collapse state from that result. Do not retain process-relative layout artifacts or
attach invisible reuse state to layout objects.
Layout boundaries accept only graph-local process and thread refs; ingestion ids belong at
serialization edges and must be deserialized before geometry construction.

## Current columnar migration seams

The first migration seams keep one clear columnar owner while remaining object surfaces are
deleted as their callers move:

- Perfetto ingestion decodes packets using a built-in minimal protobuf schema and streams tracks,
  slices, processes, and threads directly into Arrow batches. It does not retain a whole-trace
  object graph, maintain a parallel object decoder, or require a generated protobuf descriptor.
- JSON ingestion reads serialized process, span, and dependency arrays directly into canonical
  Arrow chunks. Normalized process callers enter the same chunk builder without serializing and
  materializing an intermediate graph; object indexes remain an explicit compatibility boundary.
- Chrome Trace export reads active spans and same-process or cross-process flows directly from
  canonical dataset tables. `TraceDataset` is its only writer input; export does not materialize a
  compatibility graph or retain a parallel object-based writer.
- Collapsed-process activity is prepared in the engine/view-state owner from current graph rows and
  layout geometry by `buildCollapsedActivityByTraceGraphRows`. Graph and JSON-ingestion modules do
  not depend on layout or duplicate styling/activity preparation.
- TraceDataset owns canonical finalized chunks, dependency/sidecar Arrow tables, required event
  rows, refs, time extents, stats, and sparse chunk-row directional dependency-ref adjacency.
  Canonical span tables stay owned once by their chunks; the dataset does not retain a duplicate
  process-id span-table map, duplicate dependency payloads, or speculative indexes beside
  compatibility sidecars.
- The graph chunk registry indexes only actual dataset storage chunks. It never synthesizes
  process-indexed compatibility chunks or treats a semantic process index as a chunk address.
- Storage location and process/thread ownership remain separate: spans read row-level owner refs,
  same-process dependencies encode their process owner, and graph-global events or cross-process
  dependencies acquire no inferred owner. Instants and counters keep explicit owner maps and
  resolve storage only when their source retained an actual chunk-row ref.
- TraceChunkStore exposes one result-agnostic `withReadyChunks` seam for selected ready
  chunks. Dataset and graph projections stay in caller-owned assemblers instead of growing
  duplicate store APIs whose only difference is their return type.
- Chunk-store and chunk-window helpers depend only on narrow structural Arrow-backed search,
  filter, and span-accessor views. They never import, construct, or require the concrete
  `TraceGraph`; graph ownership stays downstream. Hidden-span details read the existing ready
  chunk directly instead of creating a synthetic object graph or a second dataset.
- Dense TraceDataset membership is implicit in its selected non-empty chunks. It does not retain a
  second graph-wide `SpanRef[]` that restates every chunk row; sparse membership remains an
  explicit view/runtime concern until that owner moves upstream.
- Append accepts the exact previous TraceDataset only. Runtime graph construction reads that dataset
  directly; no graph-data projection may rehydrate or impersonate canonical dataset ownership.
- Dataset-only edge readers share narrow active-row traversal and owner-ref accessors. Summary,
  selection, diagnostics, and URL paths read only the Arrow columns they need; they do not project
  a compatibility graph merely to recover process ids or scan retired user-data fallbacks.
- TraceViewSnapshot is the sole immutable owner of live text/source visibility. It keeps
  the exact dataset identity, normalized filter inputs, chunk-local combined provenance masks, and
  filtered counts. Dense unfiltered chunks allocate no per-span view arrays, and filtered
  chunks do not retain a second visible-row index that merely restates the mask complement.
  Canonical process-local Arrow tables remain filter-free; `filter_mask` is view state, never a
  copied dataset column.
- Literal text filters compare build-local borrowed Arrow Utf8 offsets and bytes directly. SpanRef
  already identifies the canonical row, so text filtering does not read span_id; name and source
  are the only bound columns, and explicit regex remains the checked string fallback.
- TraceGraph is a runtime/query facade over canonical dataset tables plus one TraceViewSnapshot.
  It reads that snapshot for exact visibility and filter-reason queries; it does not own a second
  filter scan, filter set, or masked process-table clone. Filtered dependencies keep canonical
  endpoint identity and disappear when either endpoint is hidden; render-time parent contraction
  is deliberately gone. Dense layout and prepared-scene paths now borrow chunk masks directly.
- Dataset-backed generated primary layout streams one process's null-free, offset-zero borrowed
  thread/status/timing batches directly into final chunk-aligned Int32 lane columns. It keeps only
  tiny per-thread heap state and lane counts while the build runs; it does not build per-row
  ordinals, timing closures, or packed SpanRefs merely to decode them again. One unsupported chunk,
  richer timing/affinity source, explicit lane override, or unsorted process sends that complete
  process to the semantic fallback before any local output is published. Its parent-hint gate scans
  only the explicit parent-keyword Arrow flag through borrowed null-free Uint8 batches, with one
  whole-table checked fallback for unsupported columns; interval containment is not parenthood and
  must not force a dependency/timing rescan.
- TraceDataset is the trusted canonicalization boundary. Only store-finalized datasets produced by
  the shared ready-chunk or chunk-window assemblers carry that contract; manually fabricated
  structural lookalikes are outside the runtime contract. TraceGraph borrows dataset chunks, tables,
  refs, owner snapshot, time extents, and stats by identity; it derives only low-cardinality
  process/event maps and must not re-run span-id lookup or dependency canonicalization scans.
- Process-local SpanRef/layout tables are immutable snapshot inputs. Runtime consumers trust table
  and graph identity directly; they do not hash every ref and layout scalar into a hidden content
  generation just to validate graph-owned derived rows.
- Finalized chunk diagnostics are the authority for span counts, incomplete-status counts, and
  span timing extents. Dataset build and append fold those summaries together with low-cardinality
  process/event timestamps; they must not reopen every Arrow span row just to rediscover counts or
  bounds the parser already computed.
- A runtime TraceGraph source has exactly one row-heavy owner: the canonical TraceDataset. Callers
  cannot pair it with separately projected graph tables, so there is no second identity to validate
  or retain. Live-stream snapshots and hidden-span inspection use the same dataset contract instead
  of keeping raw-graph escape hatches.
- Static runtime sources accept parser-local chunks only. Callers that still own normalized
  compatibility processes build those chunks directly; they do not first materialize a
  compatibility graph snapshot and then reverse it back into parser-local chunks. Streams publish the
  canonical dataset directly rather than projecting it back into a second outward snapshot.
- Static ready-chunk TraceDataset assembly accepts one finalized process-scoped chunk per process.
  Repeated temporal chunks for one process belong only to the chunk-window dataset assembler,
  which retains finalized chunks by identity and supplies explicit active span refs plus merged
  visible dependency tables. Generic append must not silently keep the last dependency table,
  sidecar, or cold metadata record.
- Layout currently accepts only the canonical runtime TraceGraph chosen by its caller. It does not
  accept raw compatibility graph tables, construct a second graph, or apply filters while assigning
  lanes; the caller chooses one TraceViewSnapshot upstream. Dense generated rows read that
  snapshot's chunk masks directly; semantic fallbacks may still ask the graph for visible refs.
- TraceViewState receives an explicit current base-layout snapshot when its mounted owner can prove
  direct graph, settings, timing, and collapse inputs are unchanged. It does not retain a previous
  TraceViewState, serialize a graph/settings/collapse fingerprint, or hash that fingerprint for
  diagnostics. Focus derives temporary layouts from the current base snapshot; ordinary selection
  remains an overlay-only engine update.
- Collapse runtime retains only the already-applied numeric selection refs and compares that short
  sequence directly. It does not serialize span refs into a change-detection key just to decide
  whether a selection expansion has already run.
- Binary block and same-process dependency builders bind canonical Arrow columns directly into
  caller-owned deck buffers. Dependency endpoints use batch-local borrowed chunk pages keyed by
  packed ref chunk index; those pages borrow Arrow vectors, public fixed-width `Data.values` /
  validity buffers, and existing lane columns, then disappear when the buffer build ends. They are
  not a retained per-span geometry index and never copy multi-batch vectors just to read scalars.
- Layout geometry and layer bounds consume canonical span or dependency refs directly. Render
  owners must not materialize span/dependency objects or keep duplicate object-based geometry
  adapters when the existing ref-native layout readers provide the same coordinates.
- Closed-domain primary timing status is canonical `status_code: Uint8`, not a repeated Utf8
  span column. Endpoint and generated-lane pages borrow that aligned Uint8 buffer beside refs and
  timing values, then decode only the tiny scalar domain when timing semantics require it. A hot
  endpoint loop must not pay one Arrow string lookup per block or dependency endpoint.
- Canonical span owner refs are `Float64`, not `Uint64`. Runtime process and thread refs are safe
  JavaScript integers by construction, so Float64 represents them exactly while exposing borrowed
  number-native buffers to layout and endpoint loops. Do not force hot readers through
  `BigUint64Array` cells and per-row `BigInt` conversion for values whose runtime contract is
  already numeric. Canonical builders accept only null or exact safe integers at this boundary;
  fractional or out-of-range owner refs are malformed input, not a reason to widen the hot schema.
- Same-process dependency identity is implicit: process owner index plus canonical dependency-table
  row index encodes the runtime ref. Storing that derivable ref as another Arrow column only adds
  bytes and a decode/re-encode pass, so readers synthesize it at the boundary instead.
- Runtime process metadata stays canonical and low-cardinality. It does not clone each process to
  attach a lazy `sameProcessDependencies` array/Proxy facade; callers that need dependency rows scan
  compact process-owned refs and materialize only the specific matches they consume. Filtered
  rendering drops canonical rows with hidden endpoints rather than allocating stitched replacements.
- Cold dense dependency preparation retains one O(1) numeric ref source: process owner index plus
  canonical dependency-table row count. The binary writer recovers the process table only for its
  build-local Arrow pass and synthesizes a packed dependency ref only for picking, curve routing,
  or one malformed-row semantic fallback. Binary payloads own typed attributes only; they do not
  duplicate the row source just to make picking possible. A ref array must not become a reason to
  scan once to allocate refs and then decode every ref back to the same Arrow row in a second pass.
  Closed-domain wait modes and parent/submit keyword predicates are compact Uint8 scalars in that
  hot table, so the dense pass does not decode Utf8 or List<Utf8> cells just to route or color a
  line; full keyword lists remain detail-only data for cards and arbitrary low-frequency filters.
- Dataset-owned dense dependency rendering uses one coarse trusted gate before entering its hot
  loop: dependency and endpoint batches must be aligned, offset-zero, null-free fixed-width
  buffers, and the generated layout must not require authored/manual thread geometry. Once that
  gate passes, a build-local raw endpoint cursor keeps only the current sparse page and record
  batch, exposes borrowed Float64/Uint8 arrays directly, and selects from three precomposited
  dependency colors. Trusted loops bind the row and read only the endpoint scalars they consume;
  they do not fill broad endpoint objects, decode status strings, or call generic timing resolvers
  per row. The trusted dataset boundary also owns safe endpoint refs, finite timing/wait values,
  plus closed status/wait-mode codes; malformed finalized rows fail publication instead of
  surviving behind render-time normalization. Raw graph tables never opt into this path. If any
  table or page misses the gate, the whole table stays on the checked semantic path; do not
  reintroduce row-local fallback branches, retained endpoint indexes, or a cache to make malformed
  rows look fast. Inside the trusted loop, bind layout maps, timeline origin, and process collapse
  state once, then write x/y and palette bytes directly into fresh typed buffers. Start and end
  refs keep separate build-local current-page/current-batch cursors, so sequential same-batch refs
  read borrowed arrays directly and call the checked transition binder only when that side crosses
  a sparse chunk or record-batch boundary. Those cursors are O(1) traversal state, not retained
  endpoint indexes. Do not rebuild object-shaped geometry arguments per row or store z/hidden-row
  zeros that fresh typed arrays already own. For process-local generated lanes, bind one ephemeral
  O(threads) descriptor array
  indexed by `threadRef - baseThreadRef`; sparse thread slots, manual rows, or compact
  `visibleLaneIndices` shapes keep the whole table on the checked path. Aligned RGBA buffers may
  copy one precomposited palette word per row, but that word view remains build-local.
- Dataset-owned dense block rendering uses the same coarse-boundary rule for the narrow common
  case: canonical whole-chunk ranges, exact built-in process colors, no highlight membership, and
  generated non-manual/non-collapsed layouts. A build-local raw endpoint cursor accepts chunk/row
  numbers directly so the loop does not synthesize one packed ref per span or fill a broad endpoint
  target, then writes position, size, and precomputed normal/short-duration color bytes into fresh
  typed buffers. It reuses the same process-local lane descriptor shape as trusted dependencies and
  copies aligned fill/line palette words when possible; do not grow a second lane table for blocks.
  Custom styles,
  highlights, authored/manual geometry, collapsed rows, and nullable/sliced pages stay wholly on
  the checked writer; do not hide those semantics behind row-local fallbacks or retained caches.
- Prepared graph scenes and path data are direct one-way projections of the current graph and
  layout. Builders accept
  no previous scene or row payload, attach no reuse metadata, and retain no cross-generation
  binary buffers. Dense rows borrow chunk ranges plus snapshot masks; semantic fallbacks borrow
  visible refs and batch-local Arrow endpoint pages only for the duration of the build, then write
  fresh caller-owned deck buffers. The orphan compatibility layer bridge is gone; the renderer
  consumes the engine-owned foreground scenes, overview scenes, and path data directly. Process-row
  identities, labels, model-transformed anchors, and drop-target boundaries are prepared once in the
  engine and shared by identity across foreground scenes; widgets consume those immutable rows only
  to project the viewport, render DOM, and dispatch interactions. A future incremental render
  snapshot must be an explicit bounded owner, not a hidden previous-scene argument.
- Dense unfiltered prepared rows do not restate canonical chunk membership as one JavaScript
  `SpanRef` value per span. They retain only numeric whole-chunk range descriptors and let the
  binary writer stream those ranges against build-local borrowed Arrow pages. A packed ref is
  synthesized only when picking, labels, custom color hooks, highlighted membership, or a semantic
  fallback actually needs identity; the common geometry/color loop must not allocate one merely to
  decode it again.
- The built-in process color scheme is canonical process-name coloring, so one prepared process row
  resolves its fill and border colors once and applies only per-span visibility alpha in the hot
  loop. Custom schemes remain per-span; never infer row invariance from a scheme id, declared
  attributes, or a cache.
- Dataset assembly prepares sparse incoming, outgoing, and incoming-parent dependency-ref buckets
  directly from canonical dependency rows. Selection and dependency cards borrow only the
  requested span's immutable buckets; they must not scan every process-local or graph-global
  dependency, rebuild an interaction-local incidence index, or restore Arrow-list adjacency to
  span sidecars. Incremental endpoint stitching copies only previously published chunks touched
  by new edges. Canonical Arrow tables remain the sole dependency authority, and dependency cards
  read endpoint, wait, topology, and keyword scalars through the owning graph rather than passing
  materialized dependency objects or reconstructing compatibility records.

## Remaining cleanup

The foundation is in place, but the runtime is not yet at the north star:

- narrow the object-heavy `TraceLayout` wrapper into explicit layout snapshots without
  introducing a second retained model;
- keep the checked semantic paths for manual geometry, sparse rows, and richer timing projections,
  but make each fallback local and measurable;
- remove compatibility materializers as their last callers move, rather than preserving aliases,
  bridge layers, or serialized reuse keys.

## Interaction invariants

Large-trace behavior should be defended by structural tests and benchmarks:

- pan and zoom must not rebuild trace layout or all-span buffers;
- hover and small selections should update only sparse overlays or uniforms;
- style-only changes should preserve geometry buffer identity;
- append should scale with new or affected chunks rather than total trace size;
- filtering should not read timing, sidecar, keyword, detail, or compatibility ID columns when it
  only needs name and optional source;
- common SQL and export paths should not deserialize every row into JavaScript first.

Use deterministic 10k, 100k, and 1m Arrow fixtures to measure dataset assembly, graph
materialization, typed text views, layout, and render-data costs independently. Capture
retained-size estimates alongside timings so a faster path that retains much more memory is not
mistaken for an improvement.

## Breaking cleanup posture

This work favors a series of small, reviewable clean breaks over compatibility facades:

1. move the live caller to the narrower columnar owner;
2. delete the old API, adapter, cache, or duplicate index in the same slice;
3. preserve a fallback only when it carries semantics the narrow path cannot yet represent;
4. benchmark the new hot path and test the fallback boundary explicitly;
5. repeat until object graph construction is no longer on the runtime path.

A semantic fallback is not legacy support. Secondary timing projections, sparse filtered refs, and
manual geometry may temporarily use a general path because they mean something different. A
fallback must not turn typed rows back into per-span objects merely to keep an old caller alive.
When a caller moves, its compatibility materializer goes away.

## Non-goals

- Do not promise zero-copy deck geometry.
- Do not add caches to hide repeated work.
- Do not build large change-detection keys.
- Do not move proprietary adapter formats into shared traces.gl.
- Do not touch performance-sensitive React/deck surfaces when a lower-level data or render-state
  change can solve the problem.

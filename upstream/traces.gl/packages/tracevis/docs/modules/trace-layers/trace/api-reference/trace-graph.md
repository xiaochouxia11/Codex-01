# TraceGraph

`TraceGraph` is the dataset-backed runtime/query facade for accessing a store-backed Arrow trace.

For the viewer operations that consume `TraceGraph`, including collapse, selection, focus
selection, and incremental loading, see [TraceEngine operations](../developer-guide/trace-engine-operations.md).

## Creating

A `TraceGraph` is created from a `TraceGraphRuntimeSource`.

Static ingestion should emit parser-local `TraceChunkData[]` plus graph-level metadata. Use
`createStaticTraceGraphRuntimeSource` to eagerly load those chunks into a `TraceChunkStore` and
materialize the canonical `TraceDataset` needed by runtime accessors.

## Purpose

It borrows canonical dataset-owned Arrow tables plus one immutable `TraceViewSnapshot`. The
snapshot is the only owner of live per-span visibility masks and filtered-row counts; the graph
adds query methods plus streaming visible-ref iterators for edge-facing/fallback consumers and
filtered directional traversal.

Use `TraceGraph` when you need to answer either of these questions:

- is this span filtered out by the current `spanFilter`?
- which canonical dependency rows still have two visible endpoints?

`TraceGraph` keeps:

- dataset-owned Arrow tables shared from the runtime source snapshot
- actual dataset-owned storage chunks indexed by their physical `chunkIndex`
- canonical process-local SpanRef/layout tables
- dataset-owned incoming, outgoing, and incoming-parent dependency-ref adjacency
- one dataset-identical `TraceViewSnapshot`
- streaming visible-ref queries and metadata lookups needed by remaining edge consumers

## Public State

Instances expose:

- dataset-owned Arrow table fields borrowed by the graph, such as `chunks`, process-local `processSpanTableMap` SpanRef
  indexes, `sameProcessDependencyTableMap`, `crossProcessDependencyTable`,
  `processIdsByIndex`, and `stats`
- `traceViewSnapshot`, which owns chunk-local visibility masks and first-removal counts
- lazy compatibility views such as `dependencyMap` for callers that still need object-shaped
  dependency materialization

Each canonical process-local `processSpanTableMap` table has one row per active process span with
these columns:

- `span_ref: Float64`
- `layout_top_y: Float64`
- `layout_height: Float64`

Canonical process tables never carry `filter_mask`. `TraceViewSnapshot` stores a combined
chunk-local `Uint8Array` only for chunks that hide at least one active row.
`TRACE_SPAN_FILTER_MASK_REGEXP` covers text, prefix, and explicit regular-expression filtering;
and `TRACE_SPAN_FILTER_MASK_SOURCE` covers source-column matching. Bits may be combined for one
span, while an absent chunk mask means every active row in that chunk stays visible.

The `span_ref` column is sorted ascending, and all process-local columns are row-aligned to it.
Runtime layout accessors use that invariant for process-local geometry lookup. Visibility reads
decode `SpanRef` to its canonical chunk row and read the snapshot's chunk-local mask directly.

`sameProcessDependencyTableMap` and `crossProcessDependencyTable` are the only dependency
authority. Dataset assembly prepares sparse row-aligned incoming, outgoing, and incoming-parent
dependency-ref buckets from those canonical tables once per dataset revision. Directional
selection, traversal, and card reads use the selected span's buckets without scanning unrelated
process-local or graph-global dependency rows. The adjacency stores refs rather than duplicate
dependency payloads, preserves canonical table authority, and is copy-on-write when incremental
cross-process stitching touches an existing chunk. Chunk sidecars never own dependency adjacency.

Filtered-state rows are still process-scoped. Source span rows are chunk-scoped: `SpanRef` decodes
to `chunkIndex` plus chunk-local row, and owner lookup reads the row-level `process_ref` and
`thread_ref` columns from the chunk span table. Process-keyed maps remain compatibility surfaces.

## Construction

- `new TraceGraph(runtimeSource, traceViewSnapshot)`

Build a `TraceViewSnapshot` at the dataset boundary and pass that exact snapshot to the
constructor. Omitting it currently builds an unfiltered snapshot, and the transitional
filter-options overload builds one internally; live filtered callers should not rely on that
convenience because it obscures the visibility owner.

Runtime sources carry both the canonical `TraceDataset` and the `TraceChunkStore` that owns
loaded chunk payloads. SpanRefs decode directly to a store chunk index and chunk-local span-table
row. The graph registry retains only actual dataset chunks; it never synthesizes process-indexed
compatibility chunks or assumes a storage chunk index is a process index.

`TraceGraph` does not store a compatibility `JSONTrace` or clone filtered Arrow tables on the
instance. Compatibility `TraceSpan` objects are still materialized on demand by a few methods
that serve card, dependency-chain, and other edge-facing consumers.

## Implementation Structure

The public runtime class lives in `trace-graph.ts`. `trace-view-snapshot.ts` owns visibility
construction and masks. Supporting runtime shapes live in `trace-graph-types.ts`, while
parent-chain and visible dependency materialization helpers live in
`trace-graph-internal-helpers.ts`.

Keep new helper code in those lower-level modules when it can be expressed without adding state to
the `TraceGraph` class. Do not add hidden caches or a second row-heavy owner; helper modules
should build explicit immutable indexes or small runtime views from the dataset-owned tables.

## Methods

`TraceViewSnapshotOptions` supports:

- `spanFilters?: string[]`

Text/source filters share one snapshot contract: hidden spans remain queryable, and the current
dependency adapters retain only canonical rows whose two endpoints survive. Layout and rendering
consume snapshot masks directly on the dense path while remaining edge-facing adapters move off the
intermediate visible index and stream canonical refs directly.

### Preferred span-ref methods

Use `TraceGraph` as the canonical query facade when the caller already has an exact `SpanRef`.

- Identity: `getSpanId(...)`, `getSpanRefById(...)`, `getProcessScopedSpanRef(...)`, and
  `getProcessScopedSpanRefs(...)`
- Ownership: `getSpanOwnerRefs(...)`, then `getProcessSourceByRef(...)` or `getThreadSourceByRef(...)`
- Scalars: `getSpanName(...)`, `getSpanStreamId(...)`, `getSpanStatus(...)`,
  `getSpanStartTimeMs(...)`, `getSpanEndTimeMs(...)`, `getSpanDurationMs(...)`,
  `getSpanDurationLabel(...)`, and `getSpanKeywords(...)`
- Declared format attributes: `getSpanAttribute(...)`
- Source projections: `getSpanLaneSource(...)`, `getSpanGeometrySource(...)`, and
  `getSpanDetailSource(...)`
- Visibility: `isSpanVisible(...)` and `iterateVisibleSpanRefsByProcess(...)`

Visible spans and dependencies are streamed from canonical tables instead of retained in a
graph-owned visible index. Use `iterateVisibleSpanRefsByProcess(...)`,
`iterateVisibleSameProcessDependencyRefsByProcess(...)`, and
`iterateVisibleCrossProcessDependencyRefs(...)`; materialize those iterators only at explicit
edge boundaries that need a collection.

Use `getProcessScopedSpanRefs(...)` when one caller needs several external span ids from the same
process. It builds a call-local result map with one process scan instead of repeating the
single-id scan; the graph does not retain that lookup.

`getSpanDetailSource(...)` is the explicit card, export, and debugging boundary. Layout and deck
rendering should use scalar, lane, geometry, or prepared-scene data instead.

### Dependency methods

Use canonical dependency getters for both source and visible dependency refs. Call
`isDependencyVisible(...)` first when filtered visibility matters.

- `getDependencyId(...)`
- `getDependencyStartSpan(...)`
- `getDependencyEndSpan(...)`
- `getDependencyWaitMode(...)`
- `getDependencyBidirectional(...)`
- `getDependencyWaitTimeMs(...)`
- `getDependencyIsParent(...)`
- `getDependencyKeywords(...)`
- `getDependencySource(...)`

For traversal from a span, use `getSpanDirectionalDependencyRefs(...)`,
`getSpanDirectionalDependencyRefSlice(...)`, or
`getSpanDirectionalCrossProcessDependencyRefSlice(...)`. These methods consume the dataset-owned
prepared directional buckets, so lookup scales with the selected span's dependency count rather
than total graph size. Reconstructed source dependencies and newly stitched cross-process edges
participate even when their original chunk sidecars contain no dependency ref lists. Use
`getSpanIncomingParentDependencyRefs(...)` for parent-only traversals and
`getVisibleDirectionalDependencyRefSlice(...)` when filtered endpoint projection matters.

Use `iterateVisibleSpanDirectionalDependencyRefs(...)` for lazy visible reads. Bounded algorithms
that must also charge filtered-out adjacency work should use
`iterateSpanDirectionalDependencyRefCandidates(...)` and inspect each candidate's `visible` flag.
That candidate API requires dataset-owned sparse adjacency and yields nothing for legacy datasets.
`buildTraceDependencyTraversalProjection(...)` is the higher-level public boundary: it
prepares deterministic upstream and downstream span/edge rows with explicit depth, span, and
inspected-dependency limits, cycle/repeated-reference metadata, and truncation reasons. Rejected
keyword and filtered-out candidates count against the inspection budget. The projection requires dataset-owned
sparse adjacency and safely reports `adjacency-unavailable` for legacy datasets rather than
performing an unbounded fallback scan.

Pass that bounded projection to `buildTraceCriticalPathAnalysis(...)` to compute a deterministic
weighted path through the selected origin. The default semantics add span duration and dependency
wait time. Adapters can provide explicit edge eligibility and non-negative span or dependency
weights without exposing source-specific formats to traces.gl. The analysis returns the existing
`TracePath` render contract plus prepared span contributions and structured status metadata.
It never expands beyond the supplied traversal budgets: truncated neighborhoods produce an
explicitly incomplete candidate, unavailable adjacency declines analysis, and eligible cycles
produce `cycle-detected` rather than an unsupported longest-path claim.

For runtime path highlighting, use `getVisiblePathDependencyRefs(...)` after resolving the path's
span-ref set. Unfiltered graphs stream each referenced process-local dependency source and the
cross-process source once for that call; filtered graphs preserve the directional visible-endpoint
rewrite behavior.

Use the exported `buildTraceFilterSummary(...)` helper when UI diagnostics need aggregated
visible-versus-total process, thread, span, same-process-dependency, and
cross-process-dependency counts across one or more displayed `TraceGraph` instances.
`hasTraceFilteredItems(...)` is the cheap companion check for deciding whether the summary can show
an active filtered state.

Use `searchSpans(...)` for user-facing span search. It enumerates loaded chunk/store rows and uses
the active graph only to annotate filter and window provenance. `searchBlockRecords(...)` remains a
lower-level active-graph table scan for callers that explicitly need that behavior.

Use `getTraceSpanFilterNavigation(...)` when an inspector needs the hidden span's filter
provenance plus separate closest-visible descendant and ancestor targets.

### Grouped metadata methods

Use these methods for process, thread, event, instant, and counter metadata without reaching into
legacy id/ref conversion helpers.

- `getProcessRefs(...)`
- `getProcessSourceByRef(...)`
- `getThreadRefs(...)`
- `getThreadSourceByRef(...)`
- `getThreadSourcesByProcessRef(...)`
- `getEventSources(...)`
- `getInstantSources(...)`
- `getInstantSourcesByThreadRef(...)`
- `getCounterSources(...)`
- `getCounterSourcesByThreadRef(...)`
- `getCounterExtentByThreadRef(...)`

### Ref owner methods

Use these methods to move from storage refs to semantic owners:

- `getChunkByRef(ref)` returns an actual loaded dataset chunk only when the ref identifies a
  physical chunk row.
- `getProcessRefByRef(ref)` returns an owning process when it can be resolved without ambiguity.
- `getThreadRefByRef(ref)` returns an owning thread when it can be resolved without ambiguity.

For spans, process and thread ownership comes from row-level owner columns. Same-process dependency
refs encode a process owner and dependency-table row, not a physical chunk address. Graph-global
events and cross-process dependencies have no inferred chunk, process, or thread owner. Instants
and counters resolve semantic process/thread ownership through explicit owner maps; they resolve a
chunk only when their source retained an actual chunk-row ref.

## Rebuild Behavior

Build a new `TraceViewSnapshot` when the dataset identity or `spanFilter` semantics change. Build a
new `TraceGraph` when its dataset or snapshot changes.

It should not rebuild for collapse-only or timing-only updates.

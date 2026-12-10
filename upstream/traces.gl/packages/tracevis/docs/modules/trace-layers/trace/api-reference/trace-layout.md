# TraceLayout

`TraceLayout` is the lane and row layout for a filtered Arrow-backed trace.

It answers three questions at once:

1. structure: where ranks and streams live vertically
2. visibility: which rows, streams, and lanes can render in the current collapse state
3. bounds: how large the trace is in its current and fully-expanded states

Span rectangle coordinates are not stored on `TraceLayout`. A span's X range comes from inherent
timing in `TraceGraph`; its Y range comes from the assigned lane in `TraceLayout`; prepared deck
binary inputs are the only stored span rectangle coordinates.

This page is the authoritative home for `TraceLayout` documentation. The root-level `TRACE_LAYOUTS.md` now points here.

Related pages:

- [TraceGraph](./trace-graph.md)
- [TraceVisSettings](./trace-vis-settings.md)
- [TraceEngine operations](../developer-guide/trace-engine-operations.md)
- [Filtering traces](../developer-guide/filtering-traces.md)

## Where it lives

The core layout types live in:

- `src/community/trace-layers/trace/trace-layout/trace-layout.ts`
- `src/community/trace-layers/trace/trace-layout/lane-layout.ts`
- `src/community/trace-layers/trace/trace-layout/lane-affinity-refinement.ts`
- `src/community/trace-layers/trace/trace-layout/trace-geometry-layout.ts`
- `src/community/trace-layers/trace/index.ts`

## What a `TraceLayout` contains

The type includes:

- `traceGraph`: filtered runtime graph whose span timing and dependency refs feed later render derivation
- `layoutConfiguration`: density, timing key, and X origin used when prepared geometry is derived
- `spanLaneColumnsByChunkIndex`: generated lane columns aligned with canonical span-table rows by packed `SpanRef` chunk/row
- `processLayouts`: per-rank row state such as process-band `yOffset`, `labelY`, `contentStartY`, `yHeight`, `collapsedActivityY`, and the infinite-width background polygon
- `processLayoutMapByRef`: those process rows keyed by canonical `ProcessRef`
- `renderRows`: stable row metadata consumed by legend and deck row builders
- `threadLayoutMapByRef`: per-thread row state such as visibility, `yPosition`, and lane positions
- `currentBounds`: bounds for the current collapse state
- optional `globalEventRow` and `minimapLayout` row-layout helpers

For manual-layout traces, `threadLayoutMapByRef` also carries each visible thread band's inferred
`manualContentHeight`. Span bounding boxes use `thread.yPosition + layoutTopY` and
`layoutHeight`, rather than generated lane centers.

## Prepared binary geometry

`TraceLayout` owns lane assignment, not stored span rectangles.

Render-data builders derive deck inputs from:

1. `SpanRef -> TraceGraph` timing and ownership
2. `ThreadRef -> ThreadLayout` lane assignment and lane Y
3. `layoutConfiguration` density, timing key, and X origin

The resulting graph scenes then own the authoritative stored coordinates:

- row-local `TraceDeckBinaryBlockData` stores span rectangle attributes
- row-local `TraceDeckBinaryDependencyLineData` stores straight same-process dependency line attributes
- `spanBinaryLocationByRef` may map a `SpanRef` to binary row/index metadata, but it does not duplicate coordinates

Helpers such as `fillTraceLayoutSpanGeometry(...)` and dependency geometry fills derive ephemeral
coordinates from current timing plus lane layout for callers that need one geometry tuple. They are
not layout-owned geometry maps or caches.

## `currentBounds`

`currentBounds` is the bounds of the layout as currently rendered.
It reflects:

- rank collapse
- stream collapse
- the visible structural Y layout
- the canonical graph-wide X window from the original Arrow-backed source graph

Use `currentBounds` when you need to fit or align the currently visible layout. If a caller needs
an all-expanded reference, it should build that explicit collapse state instead of retaining a
second bounds value on every layout.

## Layout and geometry

`buildTraceLayouts(...)` is the main public entrypoint. It accepts canonical runtime
`TraceGraph` instances whose `TraceViewSnapshot` was already chosen by the caller. Dense
generated rows borrow snapshot masks directly; semantic fallback rows may still use graph-visible
refs.

It handles:

- process and thread layout assignment
- collapse-aware vertical layout
- timing/density inputs needed by later prepared binary geometry derivation
- `currentBounds`

### Generated lane assignment

Generated traces assign each visible span in a generated row a zero-based lane index, where lane
`0` is the uppermost generated lane in that row. `TraceLayout.spanLaneColumnsByChunkIndex`
stores one layout-owned lane column with `Int32Array` values per canonical span-table chunk;
packed `SpanRef` chunk/row lookup resolves the lane without keeping a per-span `Map`. Manual
traces skip generated lanes because their authored Y coordinates are already the row structure.

The generated-lane algorithm is interval packing with optional vertical hints:

- Span timing resolves from the filtered `TraceGraph`, then spans sort by start time with longer
  same-start spans first.
- A finite span can reuse a lane only when its normalized timing window does not overlap another
  finite window already assigned to that lane. A span ending exactly when the next span starts is a
  legal lane reuse.
- Zero-width spans receive a minimal normalized window so point-like events still reserve visible
  lane time.
- Layout first computes the exact overlap-only interval width and uses it as the starting lane
  budget. Affinity cannot make the row taller. An explicit parent can add a lane only when every
  existing legal lane would put its child above the parent.
- After assignment, each transitively overlap-connected time island is renumbered independently so
  lanes carrying longer spans rise toward the top without displacing unrelated later bursts. The
  island-local remapping is injective, so it preserves overlap safety while removing unused lane
  gaps inside the island. Under the default `duration-bands` policy, recurring lanes
  form an affinity band inside one leader-relative duration stratum; longer strata win first, then
  recurring blocks retain their familiar internal order. An older lower home therefore cannot hold
  a later long root down or let a tiny foreign span split a repeated band.

#### Lane ordering policies

`kahnLaneLayout(events, options)` resolves two algorithm-level policy options before assigning
generated lanes:

| Option               | Default            | Effect                                                                                                      |
| -------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `laneOrderingPolicy` | `'duration-bands'` | Chooses legacy compatibility, compactness, long-span duration bands, or affinity bands for generated lanes. |
| `parentDirection`    | `'non-upward'`     | Chooses whether visible parent hints prevent a child from rendering above its assigned parent.              |

`laneOrderingPolicy` accepts:

- `'legacy'`: preserve the pre-policy affinity-aware Kahn assignment, including chronological
  parent-safe ordering, strict `parentLane + 1` child depth, and expiring compact-affinity homes.
  This compatibility mode is useful for application-level gradual rollout and ignores
  `parentDirection`.
- `'compact'`: keep the overlap-safe compact packing order and disable affinity-driven band
  grouping. This is the smallest-policy surface when callers do not want duration or recurring
  structure to reorder legal lanes.
- `'duration-bands'`: the default. Inside each overlap-connected time island, longer-duration
  bands sort above shorter bands; trace-id affinity keeps similarly sized recurring work together
  only after the duration ordering has been decided.
- `'affinity-bands'`: make affinity-connected bands the primary island-local grouping. Established
  affinity-home order wins before duration, and duration breaks ties inside or between otherwise
  comparable groups. Use this when preserving a recurring trace-id shape matters more than putting
  every longer legal lane above it.

`parentDirection` accepts for non-legacy policies:

- `'non-upward'`: the default. When `getParentSpanRef` resolves a visible parent, a child stays
  on the same or a deeper lane. The allocator may add one lane only when the overlap-width budget
  has no legal non-upward placement.
- `'allow-upward'`: ignore parent hints for placement. Children may render above a referenced
  parent, and the layout keeps the exact overlap-only height.

The two options are independent outside `'legacy'`. For example, `'duration-bands'` plus `'allow-upward'` keeps
long spans easy to spot while preserving exact overlap height; `'affinity-bands'` plus
`'non-upward'` favors recurring shape while keeping visible dependency direction.

The movable unit for an island-local reorder is one already legal source lane inside one time
island, not an individual span. Moving whole lanes preserves interval legality without rerunning
coloring. A duration band ranks those lane units by their longest normalized span duration. An
affinity band connects lane units carrying the same raw affinity key inside the policy-selected
duration scope, while the surrounding duration stratum keeps similarly scaled lanes together so a
small unkeyed lane does not split a repeated shape.
Trace-id affinity is not name- or role-pattern recognition: spans with different trace ids need an
explicit shared affinity key if a caller wants them treated as one recurring band.

Explicit visible parent dependencies add a hard direction rule. A child searches from
`parentLane`; an overlapping parent already occupies that row and naturally forces the child
deeper, while disjoint parent and child may share one lane. The child never renders above its
assigned parent when `parentDirection` is `'non-upward'`. With `'allow-upward'`, parent hints
do not constrain placement. Missing, malformed, or cyclic hints still fall back to overlap-safe
assignment.

Trace metadata can add soft lane affinity. When spans carry conventional `userData.traceId` or
`userData.trace_id`, generated layout uses that raw trace id to keep overlapping related spans near
the same legal lane band. This is an optional refinement before lane scoring, not a relaxation of
the core interval-packing rules. The refinement partitions each raw key into overlap-connected
activity components: a span joins the current component only while another span with that key is
still active at its start. When the last same-key span in a component ends, its active ownership and
reservations expire. The raw key keeps a soft recurring preference across local time islands. Under
the default `duration-bands` policy, longer bands win first; later disconnected activity can reuse
a familiar row only when doing so does not push longer work down or increase height.

Shared `TraceLayout` uses the default `laneOrderingPolicy = 'duration-bands'` and
`parentDirection = 'non-upward'`, and passes the hard-coded
`COMPACT_TRACE_LANE_AFFINITY = true` option beside the raw trace-id callback. With compact affinity
enabled, active component ownership expires after idle gaps while the raw key keeps its soft
recurring preference; flipping it to `false` preserves raw-key ownership for the full
chronological pass.

Applications that need a gradual rollout can explicitly pass `laneOrderingPolicy = 'legacy'`.
That compatibility path preserves the earlier generated-lane assignment while the shared algorithm
default remains duration bands for callers that do not opt out.

Affinity only ranks already-legal, already-budgeted lanes:

- same active affinity component in its reserved home band
- same active component in a previously claimed nearby lane
- unclaimed legal lane
- foreign active affinity lane only when it is the remaining existing legal fit

The shared `TraceLayout` builder uses `visitKahnLaneAssignments(...)` for generated lanes. Its
affinity preprocessing is one time-ordered pass with active-end heaps; each finite affinity span
enters and leaves one heap at most once. The hot path probes the active component home band plus a
fixed local window near the parent floor. If those candidates miss, an available-lane tree
returns the shallowest legal lane without rescanning every rendered lane. Island-local remapping
then compacts disconnected time regions independently and lets long-lived affinity lanes outrank
older short homes, which is important for dense traces with thousands of spans or lanes.

Lane limits apply after assignment. `maxVisibleLanesPerThread` can fold deeper assigned lanes into
overflow rendering, but it does not change overlap-safe lane assignment. Explicit process and
thread folds can override that global limit for selected canonical thread refs. In
`separate-threads`, the limit and overrides apply to each thread's lanes; in `combine-threads`,
they use the process's shared lane assignment. Overflow summaries count only spans whose assigned
lanes are actually hidden by the effective fold.

Overflow labels include exact hidden lane and span counts plus the canonical `ProcessRef` and, for
separate-thread layouts, `ThreadRef`. This lets click and context-menu interactions unfold or adjust
only the owning process or thread without scanning span rows or matching source thread IDs.

### Prepared geometry refresh inputs

`rebuildTraceLayoutGeometry(...)` is a lower-level helper. It refreshes the
layout's timing, density, graph, ref-index, and bounds inputs without rerunning filtering or lane
assignment. The next graph-scene build derives fresh binary block and dependency coordinates from
those inputs.

Typical triggers:

- change `timingKey`
- change `minTimeMs`
- change `sameProcessDependencyMode`

### Focused relayout in `combine-threads`

`buildTraceLayoutForSpanRefs(...)` is the focused relayout entrypoint used by shift-click selection.

When `trackAggregationMode` is `combine-threads`, focused relayout preserves the original combined
lane ordering from the source `TraceLayout` and then compacts only the surviving visible lanes for
rendering.

That means focused relayout should:

- keep parent/child vertical order consistent with the unfocused combined row
- avoid recomputing a new combined lane assignment for the surviving spans
- derive focused prepared block and same-process-dependency geometry from the selected chain only

Manual traces do not enter combined-thread focused relayout. Their authored vertical coordinates
already define the row structure.

## Builder APIs

### `buildTraceLayout(...)`

Use this when you have one canonical runtime `TraceGraph` and want one fully-built layout.

It is the simplest entrypoint and runs the full pipeline in one pass.

### `buildTraceLayouts(...)`

Use this when you want one or more fully-built layouts from canonical runtime `TraceGraph`
instances plus current display settings.

This is the main public API for collapse and layout generation. It does not construct graphs or
apply text filters.

### `rebuildTraceLayoutGeometry(...)`

Use this when the vertical structure is already correct and later prepared geometry derivation
inputs must change.

It should not rerun span filtering or lane assignment.

## Filtering semantics

Span filtering happens while constructing a runtime `TraceGraph`, before layout structure is built.

That means:

- `spanFilter` changes the filtered runtime `TraceGraph`
- dependencies with a filtered canonical endpoint are omitted
- lane assignment runs on the filtered graph, not the original graph
- changing `spanFilter` requires a new runtime graph and invalidates structure

Practical rule:

- if `spanFilter` changes, construct the next filtered `TraceGraph`, then rebuild the layout
- if only timing or same-process-dependency display changes, `rebuildTraceLayoutGeometry(...)` can refresh prepared geometry inputs from the existing layout

## Collapse semantics

There are two collapse axes:

- process collapse via `TraceGraphCollapseState.collapsedProcessRefs`
- thread collapse via `TraceGraphCollapseState.collapsedThreadRefs` and
  `TraceGraphCollapseState.expandedThreadRefs`

Collapse affects visibility and spacing, but it should not change the filtered graph topology.
Runtime collapse state is keyed by `ProcessRef` and `ThreadRef`, and multi-graph layouts receive a
`TraceLayoutCollapseState` whose `graphs` array is aligned with the graph inputs passed to
`buildTraceLayouts(...)`. Process and thread ids are serialization-boundary data only. Use
`serializeTraceGraphCollapseState(...)` and `deserializeTraceGraphCollapseState(...)` when crossing
store, URL, or deep-link boundaries; stale ids are ignored during deserialization.

Layout builders accept only ref-native `collapseState`; they do not resolve ingestion ids while
building geometry.

### Process Collapse

Process collapse:

- hides stream rows inside the rank
- recomputes the rank height
- recomputes downstream process `yOffset`s so unused space is removed below the collapsed process
- preserves label anchoring via `labelY`
- preserves collapsed-strip anchoring via `collapsedActivityY`

### Thread Collapse

Thread collapse:

- changes visible lane count for a stream
- updates lane visibility and `laneYPositions`
- can change rank height when streams shrink
- lets `expandedThreadRefs` win over `collapsedThreadRefs` when both contain the same thread ref

Manual traces suppress thread collapse because there are no generated lanes to compress. Process
collapse still works around the inferred manual thread bands.

### Aggregated track modes

When `trackAggregationMode` is not `separate-threads`:

- multiple logical threads may share one visible row
- `threadLayoutMapByRef` still contains per-logical-thread entries
- the layout-owned generated lane columns still describe each visible span's combined-row lane

Renderers should read the current `ThreadLayout` values rather than assuming one visible row per logical thread.

When a trace uses `spanLayout: 'manual'`, layout behaves as `separate-threads` even if a persisted
viewer setting requests `combine-threads`.

High-cardinality traces can have tens of thousands of logical threads while still rendering only a
small number of process rows. In aggregated modes, layout and rendering code should preserve
per-thread lookup compatibility, but hot paths should scale with visible rows, spans, and
dependencies rather than repeatedly cloning or iterating every logical-thread layout when a shared
combined row is sufficient.

## Runtime identity

Runtime layout and prepared geometry should treat `ProcessRef`, `ThreadRef`, and `SpanRef` as the canonical namespace.

`threadId` remains process-local metadata and can repeat across ranks. It is valid for labels and
compatibility fallbacks, but it should not be used as a graph-global key for prepared geometry
derivation when refs are available.

The practical rules are:

- resolve prepared block geometry from `SpanRef -> TraceGraph timing -> ThreadRef -> ThreadLayout`
- resolve same-process and cross-process dependency endpoints from each endpoint span ref
- use `threadLayoutMapByRef` for ref-native row lookup

This matters for multi-process traces where every process can have streams named `main_thread`,
`compute_low`, or similar. Those stream ids identify rows only inside their owning process.

## Append semantics

Process append must preserve existing `ProcessRef` values. If rank 44 is loaded first and rank 0 is appended later, rank 44 remains the first process ref even if the visual rows are sorted by rank number.

Each layout build computes one graph-wide expanded layout from the current visible graph, then
applies process and thread collapse as a pure projection of that expanded result. Layout does not
retain process-local artifacts, hidden reuse state, or serialized keys between builds.

Layer ids should be keyed by semantic process identity, such as `processId`, not by the runtime
storage order. The `ProcessRef` is still the canonical in-memory graph ref, but append order and
visual row order are intentionally allowed to differ.

When a newly loaded process sorts above already-rendered rows, the existing rows' absolute
process-band top `yOffset` changes even though their process-local lane assignment did not.
Prepared row binary buffers must rebuild or refresh when those absolute coordinates move; no
separate coordinate store should preserve stale binary Y coordinates.

## Prepared dependency render policy

Prepared graph scenes apply `TraceDependencyRenderPolicy` once to each visible same-process row and
to the cross-process source. Keyword and minimum-wait filters run before deterministic per-layer
sampling. Optional exact aggregation runs over the bounded sample and groups only dependencies with
matching endpoints, wait mode, parent/submit flags, and direction semantics.

When filtering, sampling, and aggregation are all inactive and the source is within its limit,
preparation preserves the original dependency-source identity. Otherwise it materializes a bounded
`Float64Array` of refs and, for aggregates, an aligned `Uint32Array` of multiplicities. Prepared
binary straight-line data and curved layers consume those same sources; they do not reconstruct
groups in a render callback. Aggregate line widths are derived from the prepared multiplicities
and capped at four times the base width.

Every row and graph scene publishes `TraceDependencyRenderStats`. These immutable counts cover
input, matched, sampled, combined, rendered, and omitted dependencies, so presentation code can
explain degradation without inspecting rows or retaining the graph. Use
`combineTraceDependencyRenderStats(...)` to sum multiple already-prepared scenes.

## Timing semantics

Timing changes affect prepared geometry, not vertical topology.

Changing the active timing projection can move:

- block X positions
- dependency X positions

It should not change:

- canonical trace bounds
- lane assignment
- rank ordering
- stream ordering
- thread visibility rules derived from filtering semantics

This is why timing changes invalidate prepared geometry derivation rather than lane assignment.

## Recommended usage patterns

### Layout plus render data

Use `buildTraceLayouts(...)` to produce the base layouts, then build foreground scenes, overview
scenes, and path data for binary blocks, dependencies, collapsed activity intervals, selection,
and overlays.

This is the preferred pattern for `DeckTraceGraph` and similar interactive viewers.

## Invalidation matrix

Use this mental model when deciding what should recompute.

### Rebuild layout

Trigger on:

- upstream `JSONTrace` changes
- `spanFilter` changes
- `threadDisplayMode` changes
- `selectedThreadNames` changes
- `sortThreads` changes
- `trackAggregationMode` changes
- `processLayoutMode` changes
- `layoutDensity` changes
- `collapseState` changes

### Refresh prepared geometry from an existing layout

Trigger on:

- `timingKey` changes
- `minTimeMs` changes
- `sameProcessDependencyMode` changes

### Recompute collapsed activity prepared data

Trigger on:

- filtered `traceGraph` changes
- color scheme changes
- `processOverviewAggregation` changes
- render settings that affect the collapsed summary output change

Do not trigger it just because collapse state changed.

## Common mistakes

- Treating `TraceLayout` as stored span geometry. It carries lane/row structure, visibility, and bounds.
- Treating `traceGraph` as the raw unfiltered graph. In modern usage it is the filtered runtime graph used for layout.
- Assuming block geometry belongs on `TraceSpan` or `TraceLayout`. Stored span rectangles belong in prepared binary deck inputs.
- Recomputing collapsed activity summaries from layout identity rather than the stable filtered graph.

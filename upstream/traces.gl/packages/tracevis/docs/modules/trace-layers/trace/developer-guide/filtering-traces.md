# Filtering Traces

When working with large trace graphs, it is often useful to hide sets of spans that come from
runtime scaffolding, framework plumbing, or other sources that do not affect the logic you want to
study.

Filtering those spans makes the trace more compact and easier to read.

At the same time, inspection can still follow canonical relationships when a hidden span explains a
visible span. Rendering does not contract parent chains or synthesize replacement edges.

The key rule is:

- the original `JSONTrace` stays immutable
- canonical `TraceDataset` tables stay immutable and filter-free
- one immutable `TraceViewSnapshot` owns normalized filter inputs, prepared matchers, masks, and counts
- `TraceGraph` borrows that snapshot directly; rebinding never retains duplicate compiled filters

## Why this exists

`TraceViewSnapshot` keeps one chunk-local typed visibility projection alongside the canonical
dataset, so shared code can answer filtering questions without cloning process tables or pushing
that logic into ad hoc UI code. `TraceGraph` remains the query facade for exact span checks,
inspection, and the current visible dependency adapters.

## Flow

The filter flow is:

1. start from the canonical `TraceDataset`
2. evaluate hidden-process, text, source, search, status, string-column, duration, and topology
   filters into one snapshot
3. retain combined provenance masks only for chunks with hidden active rows
4. pass the same dataset-identical snapshot to `TraceGraph`
5. let dense layout/render paths borrow the snapshot's chunk masks directly, while edge-facing
   accessors use canonical refs

`spanFilter` syntax is:

- plain tokens: literal-prefix matches
- explicit regex: wrap the pattern in `/.../flags`

Examples:

- `rpc.request_`
- `packages/distributed_tracing/base.py`
- `/^executeRpc-\\d+$/`

`TraceViewSnapshotOptions.spanSearchFilters` provides a separate, omnibox-compatible inclusion
path. Plain entries use case-insensitive substring search across span names, source filenames,
keywords, process names, and thread labels; external span ids also support exact, case-sensitive
matches. Explicit `/.../flags` entries retain the omnibox regular-expression behavior. A span stays
visible when at least one search query matches it. Keeping this path separate preserves the
borrowed-UTF-8 exclusion scan for runtime-only `spanFilters`.

`TraceViewSnapshotOptions.durationSpanFilter` removes spans shorter than an inclusive minimum
duration for one named timing projection. Native non-primary timing durations are read directly
from Arrow sidecar columns; missing projections fall back to the canonical primary duration. For
example, `{ timingKey: 'p50', minDurationMs: 10 }` keeps spans whose p50 duration is at least
10 ms without materializing span objects.

`TraceViewSnapshotOptions.hiddenProcessIds` masks spans owned by selected processes without
unloading canonical rows; `spanStatuses` retains only the selected primary timing statuses.

## Reusable search-filter state

Applications can use `TraceSearchFilterState` to expose the same bounded include/exclude workflow
as the standalone viewer. The state stores at most 32 normalized definitions and an optional
show-only id. It never contains matched trace rows, Arrow values, or span refs, so it remains small
even when a query matches a very large trace.

```ts
import {
  addTraceSearchFilters,
  applyTraceSearchFilterState,
  createTraceSearchFilterState,
} from 'traces.gl/trace-layers/trace';

let filterState = createTraceSearchFilterState();
filterState = addTraceSearchFilters(filterState, {
  query: '/gpu|render/i',
  searchScope: 'name',
  mode: 'include',
});
const filteredGraph = applyTraceSearchFilterState(traceGraph, filterState);
```

Name scope scans span names. All-fields scope also scans supported source, keyword, process, and
thread fields. Enabled inclusion definitions are ORed together; enabled exclusions then hide their
matches. `showOnlyTraceSearchFilter` temporarily isolates one definition as an inclusion without
destroying the preceding enabled modes. Applying a state rebuilds only the immutable view snapshot,
preserving the canonical dataset and unrelated process, duration, status, and topology filters.

## State semantics

For each active canonical span row:

- an absent chunk mask, or a zero row mask, means the span stays visible
- `TRACE_SPAN_FILTER_MASK_REGEXP` marks span-name text, prefix, or regular-expression filtering
- `TRACE_SPAN_FILTER_MASK_SOURCE` marks filename/source text filtering
- `TRACE_SPAN_FILTER_MASK_SEARCH` marks a span that missed every active search inclusion query
- `TRACE_SPAN_FILTER_MASK_STRING_COLUMN` marks hidden processes, statuses, or string-column filters
- `TRACE_SPAN_FILTER_MASK_DURATION` marks a span shorter than its selected duration threshold
- `TRACE_SPAN_FILTER_MASK_TOPOLOGY` marks an overlapping child or similar-duration chain member
- masks can combine when both name and source text match the same span

The mask is aligned to canonical chunk-local row order, not to a process-local table. Arbitrary
`SpanRef` lookups decode the canonical chunk and row, then read the snapshot's typed mask. The
canonical `processSpanTableMap` remains a filter-free SpanRef/layout index.

Hidden-process masks participate in span visibility, dependency visibility, and filter reasons,
including store-backed rows outside the active graph. Configured filters remain active even when
they match zero loaded rows; this is distinct from the snapshot's actual `filteredSpanCount`.

Inspection surfaces use the provenance split too: span-name and source filtered spans remain hidden
until the user requests hidden spans explicitly. UI labels should use the reason helpers instead of
assembling copy by hand, so combined masks can render both text reasons.

Time-window hiding is intentionally outside the generic `TraceGraph` filter mask. Consumers that
retain already-loaded rows outside the active window should derive that status from their own
window metadata and pass an explicit hidden-result reason label through their application UI;
outside-window hidden-process, text, and source filter reasons always derive from the graph's
current snapshot and reuse its prepared text matchers.

## Reversible topology groups

The overlapping-child filter assigns contracted children to their visible parent. The
similar-duration-chain filter assigns contracted predecessors to the visible terminal span.
`TraceViewSnapshot.topologySpanGroups` resolves transitive ownership and exposes only sparse
representative metadata: a representative ref, the total count including that representative, up to
two member refs for tooltip previews, and whether the group is expanded.

Keep expanded representative refs in the host view and pass them through
`TraceViewSnapshotOptions.expandedTopologySpanRefs`. Rebuilding the snapshot clears only the
matching members' topology mask bits; unrelated text/source filters stay in force. Construct a new
`TraceGraph` over the same canonical dataset and synchronize it into `TraceEngine` so lane layout
and prepared scenes include the newly visible spans. Expanded groups retain their badge metadata,
allowing the same interaction to collapse them again.

## Dependency visibility

Filtering removes dependency rows whose canonical start or end span is hidden. This rule is the
same for ordinary and `PARENT` dependencies: an edge renders only when both stored endpoints
survive the snapshot mask. traces.gl does not synthesize replacement dependency identities or
contract parent chains across hidden rows.

Unresolved cross-process endpoint sidecars remain attached to surviving visible spans. Popup and
inspection surfaces can still walk the original parent chain and mark filtered ancestors without
changing render topology.

## Invalidation rules

Build a new `TraceViewSnapshot` when:

- `spanFilter` changes
- hidden process identities or retained primary timing statuses change
- an omnibox-compatible `spanSearchFilters` query changes
- the duration filter's timing projection or minimum threshold changes
- a topology-filter setting or its expanded representative refs change
- the underlying `TraceDataset` changes

Build a new `TraceGraph` when its dataset changes, or rebind the existing graph to a new
dataset-identical snapshot with `withTraceViewSnapshot`.

Do not rebuild it when only these change:

- collapse / expand state
- timing-key selection
- purely geometric settings

Those paths should reuse the existing snapshot.

## Practical guidance

When you need filtered behavior:

- use `traceGraph.spanIsFiltered(...)` for exact span-ref checks
- use `traceGraph.spanFilterReason(...)` when UI needs both filtered state and provenance
- use `traceGraph.getTraceSpanFilteredParentRef(...)` only for inspection/navigation
- use the dependency and endpoint accessors for inspection surfaces and UI state
- build one `TraceViewSnapshot` at the dataset boundary and pass it to `TraceGraph`
- use `TraceSearchFilterState` for bounded reusable include/exclude UI instead of retaining match refs
- keep the remaining visible-index compatibility logic out of new code; dense layout and prepared
  scenes already consume chunk masks directly

If you are adding new code, prefer snapshot masks plus span-level and dependency-level accessors
instead of materializing a filtered graph-shaped view.

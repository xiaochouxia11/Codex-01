# TraceViewSnapshot

`TraceViewSnapshot` is the immutable visibility projection for one exact `TraceDataset`. It is
exported from `traces.gl/trace-layers/trace`.

## Why it exists

Canonical Arrow tables stay filter-free. A snapshot is the sole owner of normalized hidden-process,
text, source, search, status, string-column, duration, and topology filters, their chunk-local
their once-prepared text matchers, chunk-local visibility masks, and filtered counts:

```text
TraceDataset
  + TraceViewSnapshotOptions
  -> buildTraceViewSnapshot(...)
  -> TraceViewSnapshot
  -> new TraceGraph(runtimeSource, snapshot)
```

This keeps filtering cheap and explicit: changing filters builds a new snapshot, while changing
collapse state or view transforms does not. `TraceGraph` borrows its current snapshot directly and
can rebind to another snapshot without retaining duplicate normalized or compiled filter state.

## Construction

```ts
const traceViewSnapshot = buildTraceViewSnapshot(traceDataset, {
  hiddenProcessIds,
  spanFilters,
  spanSearchFilters,
  spanStatuses,
  stringColumnFilters,
  durationSpanFilter: { timingKey: 'p50', minDurationMs: 10 },
  overlappingParentSpanFilter,
  similarDurationChainSpanFilter,
  expandedTopologySpanRefs,
});

const traceGraph = new TraceGraph({ traceDataset, traceStore }, traceViewSnapshot);
```

Always pass the snapshot built from the same dataset identity that the runtime source exposes.
`TraceGraph` has transitional convenience construction for an unfiltered view, but filtered
callers should build and pass the snapshot explicitly.

## Public fields

| Field                            | Meaning                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------- |
| `dataset`                        | Canonical immutable dataset retained by identity.                             |
| `hiddenProcessIds`               | Normalized process identities excluded from graph and span visibility.        |
| `spanFilters`                    | Normalized literal-prefix and explicit-regex filters represented by the view. |
| `compiledSpanFilterPlan`         | Immutable text matchers shared by snapshot scans and missing-row inspection.  |
| `spanSearchFilters`              | Normalized omnibox-compatible inclusion filters represented by the view.      |
| `spanStatuses`                   | Normalized primary timing statuses retained by the view.                      |
| `stringColumnFilters`            | Normalized exact-value Arrow string-column filters represented by the view.   |
| `durationSpanFilter`             | Selected timing projection and minimum duration, or `null` when disabled.     |
| `overlappingParentSpanFilter`    | Normalized overlapping-parent topology filter, or `null`.                     |
| `similarDurationChainSpanFilter` | Normalized similar-duration-chain topology filter, or `null`.                 |
| `topologySpanGroups`             | Sparse visible representatives for topology-contracted span groups.           |
| `chunks`                         | Chunk projections sorted by stable chunk slot.                                |
| `filteredSpanCount`              | Total active canonical rows hidden by the view.                               |
| `filteredSpanCountsByFilter`     | Counts attributed to the first filter stage that removed each row.            |

Each `TraceViewChunkSnapshot` contains `chunkIndex`, `rowCount`, `filteredSpanCount`, and
an optional `filterMaskByRow`. A `null` mask means every active row in that chunk is visible.
Hidden processes contribute `TRACE_SPAN_FILTER_MASK_STRING_COLUMN` provenance and participate in
graph span/dependency visibility. Configured filters remain active even when they hide zero rows;
`hasTraceViewSnapshotFilters` separately reports whether any rows actually matched.

Each `TraceTopologySpanGroup` stores its `representativeSpanRef`, `representedSpanCount` including
the representative, up to two `previewSpanRefs`, and `isExpanded`. Pass representative refs in
`TraceViewSnapshotOptions.expandedTopologySpanRefs` to remove only their members' topology mask
bits. Text/source masks remain active, filter counts remain accurate, and expanded groups retain
their sparse badge metadata so they can be collapsed again. Ownership structures are build-local;
canonical Arrow tables do not acquire extra columns.

## Helper functions

| API                                                 | Use                                              |
| --------------------------------------------------- | ------------------------------------------------ |
| `buildTraceViewSnapshot(dataset, options)`          | Build the cache-free visibility projection.      |
| `hasTraceViewSnapshotFilters(snapshot)`             | Test whether any active row is hidden.           |
| `hasTraceViewSnapshotTopologyFilters(snapshot)`     | Test whether topology filters are configured.    |
| `getTraceViewChunkFilterMask(snapshot, chunkIndex)` | Borrow the combined chunk-local mask.            |
| `getTraceViewSpanFilterMask(snapshot, spanRef)`     | Read one span's combined filter provenance mask. |

## Rebuild rules

Build a new snapshot when:

- `TraceDataset` identity changes
- hidden processes, text, source, search, status, exact-column, or duration filter semantics change
- overlapping-parent or similar-duration-chain filter settings change
- the caller-owned set of expanded topology representatives changes

Reuse the existing snapshot when only collapse state, selection, viewport, timing transform, or
deck interaction state changes.

Related pages: [Filtering traces](../developer-guide/filtering-traces.md),
[TraceGraph](./trace-graph.md), and [TraceEngine](./trace-engine.md).

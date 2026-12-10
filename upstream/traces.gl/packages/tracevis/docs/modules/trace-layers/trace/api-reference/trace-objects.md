# Trace objects

This page documents the normalized trace object family exported from `src/community/trace-layers/trace/index.ts`.

These types are defined primarily in:

- `src/community/trace-layers/trace/trace-graph/trace-types.ts`

Related pages:

- [JSONTrace](./json-trace.md)
- [Trace IDs](./trace-ids.md)
- [Traces overview](../developer-guide/traces-overview.md)

## Overview

The object model is intentionally more general than any single source format.

The important categories are:

- container objects: `TraceProcess`, `TraceThread`
- timeline objects: `TraceSpan`, `TraceInstant`, `TraceCounter`
- dependency objects: `TraceSameProcessDependency`, `TraceCrossProcessDependency`, `TraceCrossProcessEndpoint`
- union/helper objects: `TraceObject`, `TraceDependency`, `TracePath`, `TraceProcessInfoObject`

These types describe the normalized trace model. They do not carry render geometry.

## `TraceProcess`

`TraceProcess` is the top-level row grouping that becomes a rank or process row in the visualization.

It contains:

- rank identity and display metadata: `processId`, `name`, `rankNum`, `stepNum`
- child threads
- spans
- same-process dependencies
- instants and counters
- lookup maps for those children
- optional `userData`

Despite the name, `TraceProcess` is not always an OS process.
It can represent a GPU rank, a logical process, or another top-level execution partition.

## `TraceThread`

`TraceThread` is the child stream inside a process.

It contains:

- `threadId`
- `processId`
- display `name`
- optional `userData`

Again, “thread” is a visualization abstraction. It might represent a CUDA stream, a queue, or an actual thread depending on the source trace.

## `TraceSpan`

`TraceSpan` is the primary span-like timeline object.

It contains:

- stable ids: optional runtime `spanRef`, `spanId`, `threadId`
- display metadata: `processName`, `name`, optional `keywords`
- timing data: `primaryTimingKey` plus a `timings` map
- dependency references: `sameProcessDependencyIds`, `sameProcessDependencies`
- cross-process endpoint information
- optional `userData`

A `TraceSpan` carries semantic timing data, not stored render geometry. Lane assignment belongs in
`TraceLayout`; stored span rectangles belong in prepared binary deck inputs.

When a block is materialized from an Arrow-backed `TraceGraph`, `spanRef` is the exact runtime identity for that process-local row. Prefer `spanRef` for selection, dependency traversal, and geometry lookups. Keep `spanId` for compatibility with source payloads, labels, and older APIs where duplicate block ids may still exist.

### Timing projections

The `timings` map allows one logical block to carry multiple timing projections.

Examples:

- latest timing
- aggregate timing projections such as p50 or p95
- source-format-specific timing keys

The active projection is chosen by `primaryTimingKey` or by a higher-level timing-selection path during layout.

## `TraceInstant`

`TraceInstant` represents a point-in-time event.

It contains:

- `instantId`
- `threadId`
- `name`
- `atTimeMs`
- `scope`
- optional `userData`

Instants are first-class trace objects even though many traces in this repo are dominated by spans.

## `TraceCounter`

`TraceCounter` represents a sampled value over time.

It contains:

- `counterId`
- `threadId`
- `name`
- `atTimeMs`
- `totalValue`
- `series`
- optional `userData`

Counters are rendered alongside spans when enabled in the viewer.

## `TraceSameProcessDependency`

`TraceSameProcessDependency` connects two spans in the same process.

It contains:

- optional runtime refs: `dependencyRef`, `startSpanRef`, `endSpanRef`
- `dependencyId`
- `startSpanId`
- `endSpanId`
- `keywords`
- `waitMode`
- `bidirectional`
- `waitTimeMs`
- optional `userData`

Same-process dependencies often participate in filter modes such as “warnings” or “submit”, which is why they have viewer-specific filtering behavior distinct from cross-process dependencies.

## `TraceCrossProcessDependency`

`TraceCrossProcessDependency` connects spans across processes.

It contains:

- optional runtime refs: `dependencyRef`, `startSpanRef`, `endSpanRef`
- `dependencyId`
- `endpointId`
- start/end rank numbers
- `startSpanId` and `endSpanId`
- `waitMode`
- `bidirectional`
- `topology`
- `waitTimeMs`
- `waiting`
- `waitNotFinished`
- `keywords`
- optional `userData`

This type is distinct from same-process dependencies because cross-process dependencies are stitched differently, rendered differently, and often filtered differently.

## `TraceCrossProcessEndpoint`

`TraceCrossProcessEndpoint` represents one endpoint of a potential cross-process dependency.

It exists because some ingestion paths load processes independently and cannot fully materialize the dependency until a later stitching step.

The core fields describe shared endpoint identity (`endpointId`), local span identity and ownership
(`spanId`, optional `spanRef`, `startRankNum`, `endRankNum`), and wait state (`waitTimeMs`,
`waiting`, `waitNotFinished`). Applications may attach optional `userData` without expanding
the normalized endpoint contract with source-specific metadata.

This is why the graph-building pipeline has helpers like `buildCrossProcessDependenciesFromEndpoints(...)`.

## `TraceDependency`

`TraceDependency` is the union:

- `TraceSameProcessDependency | TraceCrossProcessDependency`

Use it when generic dependency logic should accept either kind.
Use the specific types when the logic depends on topology or rendering differences.

## `TraceObject`

`TraceObject` is the high-level union of things that can appear in trace-oriented selections, tooltips, or render interactions.

It currently includes:

- `TraceThread`
- `TraceSpan`
- `TraceInstant`
- `TraceCounter`
- `TraceSameProcessDependency`
- `TraceCrossProcessDependency`
- `TraceProcessInfoObject`

This is useful in generic UI code that needs to work across multiple object kinds.

## `TracePath`

`TracePath` represents a selected or computed path through the trace.

It contains:

- `pathId`
- a ref-native `spanRefSet`, with optional `orderedSpanRefs`
- ref-native visible dependency sets for same-process and cross-process dependencies
- optional compatibility `spanIdSet`, `orderedSpanIds`, and `dependencyIdSet`

Path helpers use the ref-native fields first so duplicate block ids do not collapse into the wrong geometry. The compatibility ID sets remain useful for older payloads and debug ingress boundaries.

## `TraceProcessInfoObject`

`TraceProcessInfoObject` is a trace-adjacent object used for rank/process information display.

It carries:

- rank identity and display metadata
- optional process info
- optional node name
- a `copyText` representation suitable for UI affordances

This lets process-level metadata participate in the same trace-object-oriented UI surfaces as spans and dependencies.

## Notes on `userData`

Many trace object types include optional `userData`.

This is the escape hatch for source-specific or application-specific metadata that should survive normalization without polluting the shared top-level schema.

Use it for:

- preserved backend metadata
- source-specific annotations
- UI-facing supplemental data

Avoid using it as a substitute for fields that are truly part of the normalized shared contract.

## Common mistakes

- Treating `TraceSpan` as geometry-bearing. Prepared binary geometry is derived later from span timing plus lane layout.
- Assuming `TraceProcess` means OS process and `TraceThread` means OS thread. These are visualization abstractions.
- Mixing same-process and cross-process dependencies in code that depends on their topology or render path.
- Dropping important source metadata before it reaches `userData`.

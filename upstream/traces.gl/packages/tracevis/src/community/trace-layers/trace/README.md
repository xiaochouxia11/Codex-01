# trace

`trace` is optimized for visualizing very large traces.

## Trace Data Format

"Processes" and "Threads" are the basic hierarchical model of data, with same-process dependencies being dependencies between spans inside a process and

Examples:

- On a single CPU, processes and threads are often just that.
- In a distributed system, `process` is often a CPU or GPU, a `thread` is a stream of
  operations of some type, and a `cross-process dependency` is an RPC between CPUs/GPUs.
- In an LLM training workload, processes might represent ranks and threads might represent streams of operations on the GPU or its associated control CPU.

## Arrow Storage

Span tables contain fixed canonical columns plus optional declared attribute columns. Ingestion
passes tuple paths from `collectTraceColorSchemeAttributePaths(...)` into
`buildArrowTraceSpanTableFromColumns(...)`; only primitive leaves and homogeneous primitive arrays
with at most eight items are projected. Nested paths become Arrow structs, and undeclared nested
user data is not retained in attribute columns.

`TraceGraph.getSpanAttribute(spanRef, path)` reads those declared columns directly and returns
`undefined` when a path is absent from the loaded schema. Full `userDataJson` remains in the Arrow
sidecar table only for cards, exports, detail views, and debugging. Chunk and graph transport use
`spanSidecarTable` / `spanSidecarTableMap`; JS `spanSidecarRows` and `spanSidecarMap` are not runtime
fallbacks.

Large public samples can explicitly pass `retainSpanUserDataJson: false` to
`buildTraceChunkDataFromTraceProcesses(...)` or `loadChromeTraceInWorker(...)` after declaring the
primitive attributes their color schemes need. This skips serializing bulky compatibility details
while preserving those Arrow-native attributes. The default remains true; opted-out loads
intentionally omit arbitrary user data from cards, exports, detail views, and debugging.

Dependency rendering and layout consume canonical scalar getters or prepared render projections.
Ref-native same-process dependency tables may omit compatibility `dependencyId`, `startSpanId`, and
`endSpanId` string columns when they store `dependencyRef`, `startSpanRef`, and `endSpanRef`.
TraceGraph derives those strings lazily for compatibility callers; omitted same-process dependency ids
materialize as `same-process-dependency-ref(<SameProcessDependencyRef>)`. Legacy/object-built tables may
continue storing the string columns.

`TraceDataset.sameProcessDependencyTableMap` and `TraceDataset.crossProcessDependencyTable`
are the canonical dependency rows. Runtime `TraceGraph` borrows them by identity. Directional
selection and traversal scan those columns on demand instead of retaining a second per-span
adjacency table; span sidecars carry detail payloads, not authoritative dependency refs.

`TraceGraph.getDependencySource(ref)` returns lightweight runtime sources. Cross-process dependency
sources stay render-native; callers that need endpoint ids, topology, keywords, or user data must
materialize explicitly from the canonical Arrow table with
`materializeTraceCrossProcessDependencyFromArrowRow(...)` at a card or export boundary.

## Chunked Traces

`TraceChunkStore` keeps descriptor metadata separate from loaded payloads so callers can retain a
large catalog while loading only one ordered foreground descriptor selection.
`setActiveChunkDescriptorSelectionAndLoad(...)` accepts an optional replacement catalog atomically,
shares overlapping pending payloads, and cancels obsolete work without another remaining owner.
Native request snapshots provide foreground progress and terminal outcomes. Background prefetch
leases can retain overlapping or adjacent descriptors independently; immutable time-window graph
materialization remains a separate pure operation.

Static files and other eager sources can use `loadStaticTraceGraphRuntimeSource(...)` with a
source-specific `TraceStaticSourceAdapter`. The adapter receives application-owned cancellation and
progress callbacks, returns normalized static runtime inputs, and is not a lifecycle owner or
cache. The source value itself is never retained in the resulting store-backed runtime.

## License

`trace` will be open sourced under the MIT license.

# traces.gl roadmap

traces.gl is intended to be the reusable, open-source foundation for purpose-built trace viewers.
This roadmap prioritizes capabilities that are useful with local or user-provided traces and do not
depend on private services, authentication, proprietary trace formats, or private data sources.
Product-specific adapters and analyses can build on these primitives downstream.

## How to read the roadmap

Impact estimates the value to trace authors and investigators:

- **Very high:** materially changes which investigations traces.gl can complete or how quickly they
  can be completed.
- **High:** substantially improves a common workflow or makes the library useful to more viewers.
- **Medium:** valuable polish or a specialized workflow built on the core platform.

Complexity is a relative delivery estimate that includes public API design, implementation,
performance work, tests, documentation, and examples:

- **S:** focused change, usually less than one engineer-week.
- **M:** coordinated feature, usually one to three engineer-weeks.
- **L:** substantial cross-layer feature, usually three to six engineer-weeks.
- **XL:** multi-phase investment with significant performance or architecture work.

The ordering below is directional. Each tranche should leave independently useful public APIs and
examples rather than requiring every later tranche to land.

## Open-source feature portfolio

### Tranche 0 — Landed foundations

These capabilities are already present. Future work should extend their public contracts rather
than creating demo-only alternatives.

| Capability                                                                                 | Impact    | Complexity | Current state     |
| ------------------------------------------------------------------------------------------ | --------- | ---------- | ----------------- |
| Chrome Trace and Perfetto ingestion with an Arrow-backed runtime                           | Very high | L          | Landed            |
| GPU-accelerated timeline rendering, process tracks, dependencies, and large-trace controls | Very high | XL         | Landed            |
| Span inspection, span tree navigation, omnibox search, and time measurement                | Very high | L          | Landed            |
| Track Manager with process visibility and drag reordering                                  | High      | L          | Foundation landed |
| Two-trace loading, comparison transforms, and synchronized rendering                       | High      | L          | Foundation landed |
| Shareable URL state for trace choice, viewport options, and selected span                  | High      | M          | Foundation landed |
| Bounded WebMCP controller plus the skill-only `tracevis` Codex integration                 | Very high | L          | Landed            |
| Composable automation facade shared by WebMCP and downstream viewers                       | Very high | M          | Landed            |

### Tranche 1 — Fast, shareable investigations

Turn the existing controls into a coherent investigation surface that embedders can reuse without
copying the demo application.

This tranche landed through PR #9 and PRs #11–#17. The public toolbar, bounded filters, portable
bookmarks, inspector context, WebMCP commands, and Codex recipes now share the same
engine/controller contracts.

| Feature                                          | Impact    | Complexity | Deliverable                                                                                                                        |
| ------------------------------------------------ | --------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Reusable investigation toolbar and command model | Very high | M          | Public React components and controller commands for search, filtering, navigation, measurement, layout, and reset actions          |
| Search and filter workflow                       | Very high | M          | Query builder, result navigation, active-filter summary, duration/category/process filters, and clear empty/error states           |
| Investigation bookmarks and complete share state | High      | M          | Stable serialization for viewport, selection, filters, track arrangement, inspector mode, and named local bookmarks                |
| Inspector productivity actions                   | High      | S          | Copy span identity, copy a deep link, compact attribute tables, and bounded structured-context export                              |
| Richer bounded WebMCP workflows                  | Very high | L          | Allowlisted search, filter, navigation, measurement, and track-arrangement commands with bounded summaries and no raw-trace access |
| Codex recipes and interaction evals              | High      | M          | Public prompts, golden tool sequences, and repeatable tests for common trace investigations                                        |

### Tranche 2 — Explain causality and latency

Make dependencies useful for answering why a span was slow, not just for drawing connecting lines.
All analyses operate on dependency data supplied in the loaded trace; source-specific inference
remains the responsibility of adapters.

Bounded cycle-safe traversal and generic adapter-defined critical-path analysis landed through PR
#18. Engine-prepared dependency and latency summaries plus prepared dense-dependency budgets and
controls reached `master` through PR #21. PR #22 landed bounded causal investigation commands in
the existing WebMCP contract.

| Feature                               | Impact    | Complexity | Deliverable                                                                                                       |
| ------------------------------------- | --------- | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| Bounded upstream/downstream traversal | Very high | L          | Cycle-safe dependency neighborhoods, hop limits, path selection, and focus/highlight commands                     |
| Generic critical-path analysis        | Very high | XL         | Extensible weighting and edge semantics, critical-path computation, timeline highlighting, and structured results |
| Dependency and latency summaries      | High      | M          | Fan-in/fan-out, blocked-time, longest-edge, and per-process/category summaries prepared once in the engine        |
| Dense dependency rendering            | High      | L          | Edge filtering, aggregation, routing, and visibility controls that remain interactive on large traces             |
| Causal investigation WebMCP commands  | Very high | M          | Bounded path and critical-path queries that return span references and summaries instead of raw trace records     |

### Tranche 3 — Compare traces and find regressions

Promote the current two-trace demo foundation into a reusable comparison API for before/after and
peer-to-peer investigations.

PRs #23 through #26 and #36 landed the public comparison controller, stable trace roles, alignment
anchors, role-qualified linked selection, synchronized navigation, exact adapter-defined semantic
matching, bounded aggregate deltas, visual overlays, and Codex summaries without retaining
trace-sized indexes. PR #27 adds renderer-neutral small multiples for scanning three to eight
independently prepared traces.

| Feature                        | Impact    | Complexity | Deliverable                                                                                                |
| ------------------------------ | --------- | ---------- | ---------------------------------------------------------------------------------------------------------- |
| Public comparison controller   | Very high | L          | Stable trace roles, alignment anchors, linked selection, synchronized navigation, and comparison snapshots |
| Span and aggregate matching    | Very high | L          | Adapter-supplied match keys with generic duration, count, and dependency deltas                            |
| Visual regression overlays     | Very high | L          | Themeable added/removed/changed states, delta coloring, and inspector comparisons                          |
| Comparison summaries for Codex | High      | M          | Bounded structured deltas and allowlisted navigation to matched or regressed spans                         |
| Multi-trace small multiples    | Medium    | XL         | Responsive layouts and synchronized viewports for three to eight independently prepared traces             |

### Tranche 4 — Scale, stream, and embed

Keep interaction responsive as traces become larger and make traces.gl easier to adopt inside other
applications.

PR #31 introduces the first typed extension seam: metadata-only tracks, theme-aware deck.gl layers,
and selected-span inspector tabs over immutable caller-prepared data without exposing raw graphs to
rendering callbacks. PR #28 moved Chrome Trace parsing and normalization into cancellable workers.
PR #29 adds normalized live deltas and stable engine generations without retaining raw event or
graph history.

| Feature                                             | Impact    | Complexity | Deliverable                                                                                                                 |
| --------------------------------------------------- | --------- | ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| Worker-based progressive loading                    | Very high | L          | Cancellable parsing, bounded-batch progress publication, and deterministic resource limits                                  |
| Incremental trace ingestion                         | High      | XL         | Append/update APIs and stable engine generations for live or streaming sources without retaining duplicate graphs           |
| Large-trace resilience                              | Very high | L          | Explicit budgets, graceful degradation, diagnostics, and stress fixtures covering cycles and pathological dependency graphs |
| Custom track, layer, and inspector extension points | High      | L          | Typed registration APIs with stable prepared data and theme contracts                                                       |
| WebGPU renderer parity                              | High      | XL         | Deferred until the planned future deck.gl upgrade; then add a WebGPU path with WebGL2 fallback and shared conformance tests |

### Tranche 5 — Local analysis and reusable arrangements

Add higher-level workflows once investigation, causality, comparison, and scale contracts are
stable.

The current stack through draft PR #32 adds validated fixed track hierarchies, contiguous subtree
movement, accessible group collapse, and strict portable saved-arrangement presets without changing
track identities or trace ownership.

| Feature                                          | Impact | Complexity | Deliverable                                                                                                                      |
| ------------------------------------------------ | ------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Hierarchical track groups and saved arrangements | High   | L          | Implemented in draft PR #32 with grouped tracks, subtree movement, collapse/visibility, presets, and portable serialized layouts |
| Local SQL over normalized trace tables           | High   | L          | Read-only queries against in-memory Arrow tables, bounded result sets, and no remote data-service dependency                     |
| Portable investigation bundles                   | Medium | M          | Export/import of viewer state, annotations, matching rules, and summaries without embedding credentials or private source URLs   |
| Generic annotations                              | Medium | M          | Local span and time-range notes with adapter-controlled persistence                                                              |

## Recommended sequence

1. Finish renderer-neutral small multiples in **Tranche 3** without adding combined graphs or
   trace-sized coordination indexes.
2. Preserve the landed progressive-loading and bounded-streaming contracts from **Tranche 4** while
   extending large-trace stress coverage.
3. Continue local-analysis features from **Tranche 5** only on the landed extension and hierarchical
   arrangement foundations.
4. Defer WebGPU implementation until the future deck.gl upgrade establishes the renderer contract.

## Deliberate exclusions

The open-source package should not contain product-specific clients or schemas, private
authentication, private run lookup, proprietary source discovery, or private data-service queries.
WebMCP remains origin-scoped and allowlisted: it may inspect bounded prepared context and operate
the loaded viewer, but it does not gain cookies, storage, credentials, page evaluation, file
opening, URL fetching, or raw-trace extraction.

## Unified Track Manager

Make the track sidebar the authoritative representation of the timeline's vertical stack. A
single, reusable Track Manager should represent ranks, processes, GPU lanes, CPU threads, network
resources, and future trace sources as tracks. Downstream applications can supply source-specific
labels, metadata, grouping, and arrangements without adding application-specific dependencies to
traces.gl.

### Stable identity and presentation order

Keep process, rank, and span identities immutable. Track ordering is independent presentation
state: a `trackOrder` array of stable track IDs, or `processOrder` when adapting an existing
process-based consumer, defines the vertical order in both the Track Manager and the timeline.

```ts
const trackOrder = ['host17/gpu0', 'host22/gpu5', 'host17/cpu'];
```

Dragging a track changes only its position in `trackOrder`; it never rewrites a process ID, rank
number, span, dependency, or underlying Arrow-backed trace data. Prepare layout and rendering
state from the ordered track IDs so the sidebar and timeline always agree without materializing
trace rows or rebuilding source records.

### Ordering, grouping, and visibility

- Support drag-and-drop track ordering and explicit sorting by consumer-supplied metadata, such as
  duration, rank, host, node, GPU, or critical-path participation.
- Represent hierarchical groups, such as hosts containing GPU and CPU tracks. Dragging a group
  moves its complete subtree; dragging a child reorders its siblings. Collapsed groups remain
  movable as one unit.
- Provide per-track and per-group visibility controls, filtering, and bulk show/hide actions.
  Visibility changes should affect the view snapshot and layout without changing track identity or
  the source dataset.
- Preserve and restore arrangement state, including order, visibility, grouping, and collapsed
  groups. Allow downstream consumers to serialize this state into URLs or saved views so shared
  links reproduce the same debugging arrangement.

### Track Manager delivery tranches

| Capability                                                                                | Impact    | Complexity | Status                      |
| ----------------------------------------------------------------------------------------- | --------- | ---------- | --------------------------- |
| Shared stable-ID ordering, accessible drag handles, and native drop handlers              | High      | M          | Landed                      |
| Generic track identities, ordering, visibility, and engine-prepared rows                  | Very high | L          | Foundation landed           |
| Searchable, visibility-controlled reusable Track Manager                                  | High      | M          | Foundation landed           |
| Rank-track adapter support that preserves host metadata, selection, and Arrow tables      | High      | M          | Adapter work remains        |
| Hierarchical groups, subtree movement, sibling reordering, collapse, and group visibility | High      | L          | Implemented in draft PR #32 |
| Persisted application-defined arrangements and presets                                    | High      | M          | Implemented in draft PR #32 |

### Saved arrangements

Provide generic save, restore, and application-defined preset mechanisms. Downstream applications
can build arrangements such as:

- **Critical Path View:** prioritize and show tracks involved in the critical path.
- **Slowest Ranks:** sort ranks by step or execution duration.
- **Failed Node View:** isolate a failed node and its related tracks.
- **Network Topology View:** group and order tracks by host, rack, or network relationships.
- **Custom Debug View:** retain a manually ordered and filtered set of tracks for a specific
  investigation.

Preset detection, proprietary metadata, and product-specific analysis remain the responsibility
of the consuming application; traces.gl provides the shared track identity, arrangement, layout,
and viewer primitives.

The standalone demo now restores a strict versioned investigation bookmark containing stable span
selection and focus, the visible time window, bounded query filters, process order and visibility,
and allowlisted presentation settings. It also demonstrates named extension-track presets and a
strict 16 KiB saved-arrangement document for hierarchy order, direct visibility, and collapse
state. Trace acquisition and raw trace data remain outside both portable contracts.

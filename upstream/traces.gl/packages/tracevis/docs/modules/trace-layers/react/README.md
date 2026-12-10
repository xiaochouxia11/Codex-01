# traces.gl

traces.gl is the package-local React viewer layer for normalized traces. It combines
`traces.gl/trace-layers/trace` runtime graphs with `traces.gl/trace-layers/layers` rendering helpers
and exposes reusable cards, inspector surfaces, widgets, and viewer interactions.

## Package Boundary

### Inspector presentation and host policy

Import `traces.gl/styles.css` for the complete shared inspector, dependency-table, diagnostics,
and resize-handle styling; no demo stylesheet is required. Shared components expose semantic
`data-tracevis-component` styling hooks separately from test IDs. Span badges keep trace-derived
colors, including filtered-state treatment.

Hosts choose panel dimensions and placement, branding, footer contents, tab order and availability.
Use `TraceSpanCard.tabOptions.dependencyLabel` and `childrenLabel` to supply application wording.
Set `retainVisitedTabs` explicitly to keep visited tabs mounted; its default is false. Unvisited
tabs remain lazy, and retained subtrees reset when the selected span changes. Hidden retained tabs
can still have live subscriptions, so enable retention only when the host needs that lifecycle.

`SpanInspectorPopup` scrolls generic docked content by default. Set `contentOwnsScrolling` only
when children supply their own scroll containers; the optional `footer` slot stays outside them.
Explorer owns its 360px initial sidebar, SQL placement, catalog, and inspector tab composition.

traces.gl owns:

- `DeckTraceGraph`, the main deck.gl-backed timeline component.
- [Viewer extensions](./viewer-extensions.md) for typed custom tracks, themed deck layers, and
  selected-span inspector tabs over immutable prepared data.
- [Hierarchical tracks and portable arrangements](./track-arrangements.md) for fixed group trees,
  sibling-only subtree movement, collapse state, and strict host-owned saved documents.
- Shared cards such as `TraceSpanCard`, `TraceThreadCard`, `TraceInstantCard`, and
  `TraceCounterCard`.
- Inspector and breadcrumb UI for host-owned selection state.
- Generic, accessible track drag-and-drop controls for host-owned sidebar and timeline ordering.
- Keyboard shortcuts, help links, deck widget hooks, and hover/pinned-card rendering.
- Generic extension points for source-specific cards, picked-object wrappers, color schemes, and
  search providers.

Host applications own:

- file upload and trace catalog UI
- state stores, URL persistence, SQL/DuckDB integration, and backend clients
- source-format adapters outside the normalized trace contracts
- domain-specific tooltip cards, selected-span tabs, query panels, and app actions

The `traces.gl/trace-layers/react` entrypoint owns presentation. Import Arrow conversion and
schema validation from `traces.gl/arrow-utils`, and resolve process/rank ownership directly
through `TraceGraph.getRankNumBySpanRef` from the trace runtime.

traces.gl does not require any application-specific store. A host can keep viewer state
in React, Zustand, Redux, URL params, or another state layer as long as it passes the controlled
selection and collapse props expected by `DeckTraceGraph`.

## Key Features

- **GPU-accelerated exploration.** `DeckTraceGraph` renders one or two normalized `TraceGraph`
  instances with the shared deck.gl trace layers, hover cards, selection overlays, minimap support,
  and keyboard navigation.
- **Trace-native selection.** Span refs, visible dependency refs, process refs, and thread refs are
  the canonical identities while the viewer is mounted, which keeps filtering, compare mode, and
  inspector surfaces aligned.
- **Composable cards.** `TraceSpanCard` and the shared tooltip cards provide generic span,
  dependency, instant, counter, thread, process, and event surfaces, while host apps can inject
  source-specific tabs or event cards.
- **Chrome trace path.** The package includes Chrome trace parsing, normalization, static runtime
  graph construction, and rendering helpers for standalone viewers.
- **Host-owned chrome.** Apps can attach help links, settings widgets, URL parameter docs, custom
  deck widgets, hidden-result search, and custom JSON extraction without forking the renderer.
- **Utility toolbox.** Shared helpers cover Arrow/JSON trace ingestion, filtering summaries,
  formatting, highlighting, logging, lane layout, and badge presentation.

## Trace Timeline Concepts

traces.gl uses Perfetto-style terminology to keep timeline layouts predictable across data sources:

- **Process.** A top-level rendered grouping such as a process, host, rank, or logical source.
- **Thread.** A timeline row within a process. Threads are the unit passed into lane and layout
  helpers and should contain events that share one execution context.
- **Span.** An interval event rendered as a rectangle. Spans store timing data in
  `TraceSpan.timings`, keyed by source; consumers read the `primaryTimingKey` entry for the active
  start, end, and duration.
- **Lane.** A vertical stack position within a thread. Lane 0 is the top rendered row; higher lane
  indices render below it so overlapping or nested spans remain visible.

When parent links are intact, child spans ideally sit one lane below their parent. If nesting is
missing or broken, traces.gl falls back to overlap packing that prevents rendered span collisions.

## Architecture

### Runtime Stack

| Layer            | Responsibilities                                                                |
| ---------------- | ------------------------------------------------------------------------------- |
| `trace`          | Normalized trace objects, runtime refs, Arrow-backed chunks, filtering, layout, |
|                  | collapse state, color schemes, and Chrome/Perfetto ingestion helpers.           |
| `layers`         | Trace-specific deck.gl layers, controllers, views, widget plumbing, and render  |
|                  | helpers consumed by the React layer.                                            |
| `react`          | React composition around the renderer: `DeckTraceGraph`, cards, inspector UI,   |
|                  | breadcrumbs, widget hooks, and viewer shortcuts.                                |
| Host application | Uploads, catalogs, persistence, backend clients, domain-specific cards, query   |
|                  | tools, and product-specific workflows.                                          |

### Data Flow

1. Parse or fetch a source format.
2. Normalize it into `JSONTrace` or parser-local `TraceChunkData`.
3. Finalize immutable `TraceDataset` storage and build a `TraceGraph`.
4. Render the graph with `DeckTraceGraph`.
5. Keep controlled selection, collapse state, persistence, and app-specific panels in the host.

The [standalone Chrome trace example](./example-application.md) shows the package-local path from a
Chrome trace payload to a rendered viewer.

### Lane Layout Utilities

traces.gl consumes lane helpers from
[`trace/trace-layout/lane-layout`](../../../../src/community/trace-layers/trace/trace-layout/lane-layout.ts):

- `sortSpansByTime(events)` orders spans by start time, with longer spans first when timestamps
  tie.
- `kahnLaneLayout(events, options)` starts from overlap width and defaults to
  `laneOrderingPolicy: 'duration-bands'` plus `parentDirection: 'non-upward'`: long-lived
  bands rise within local time islands, affinity stays within the budget, and visible children do
  not render above parents. Callers can choose `'legacy'` for the pre-policy Kahn assignment,
  `'compact'`, or `'affinity-bands'` ordering, and
  `parentDirection: 'allow-upward'` keeps exact overlap-only height when parent direction is not a
  constraint.
- `layoutLanesByOverlap(events)` ignores nesting and simply packs by interval overlap.

Each helper returns lane assignments sorted in display order so hosts can map them directly to
rendered rows or aggregate statistics.

### Track Ordering And Drag Interactions

`moveTraceTrackIds` from `traces.gl/trace-layers/trace` reorders a list of stable track IDs
without mutating the caller's array or changing process, rank, or span identities.

The `traces.gl/trace-layers/react` entrypoint exposes `TraceTrackDragHandle` and
`buildTraceTrackDropHandlers` for accessible keyboard and native browser drag interactions. Hosts
supply stable track IDs and controlled callbacks, keep arrangement state in their own stores, and
can attach the same primitives to process lists, rank tables, or other trace tracks.

`TraceEngine.getPreparedTrackStates()` exposes metadata-only process descriptors, stable-ID
ordering, hidden tracks, collapse state, and prepared hierarchy rows. React Track Manager
surfaces should consume those immutable engine-owned states instead of rebuilding graph-wide
track metadata during rendering.

`TraceTrackManager` turns one prepared state into a reusable, searchable, visibility-controlled
sidebar. It consumes engine-owned rows directly, keeps hidden tracks available for restoration,
and publishes controlled stable-ID ordering through accessible keyboard or native drag
interactions:

```tsx
<TraceTrackManager
  trackState={engine.getPreparedTrackStates()[0]}
  onTrackOrderChange={setTrackOrder}
  onToggleTrackVisibility={toggleTrackVisibility}
  onToggleTrackCollapse={toggleTrackCollapse}
  onSetAllTracksVisible={setAllTracksVisible}
/>
```

Hosts may customize section/search labels, loading and empty states, prepared row labels, and
application-owned row actions. Fixed descriptor hierarchies support sibling-only subtree movement,
inherited visibility, and group collapse. Portable saved documents and the reusable preset selector
keep persistence host-controlled; this component never traverses graphs or materializes trace
spans. The standalone OSS-oriented `tracevis-demo` reference application mounts this component
beside its timeline and demonstrates the complete controlled workflow.

### Visualization Controls

`TraceVisSettings` describes dependency display, filtering, layout mode, opacity, popup behavior,
interaction mode, and other renderer-facing controls. `DeckTraceGraph` consumes those settings as
plain props; host apps decide how settings are edited, persisted, or documented.

`TraceDependencyControls` provides the compact dependency-specific subset used by an investigation
toolbar or popover. It is fully controlled and only publishes `VisSettings` patches, so the host
retains persistence and engine synchronization:

```tsx
import { TraceDependencyControls } from 'traces.gl/trace-layers/react';

<TraceDependencyControls
  settings={visSettings}
  renderStats={preparedScene.dependencyRenderStats}
  onSettingsChange={(patch) => setVisSettings((current) => ({ ...current, ...patch }))}
/>;
```

The controls cover same- and cross-process visibility, normalized include/exclude keywords,
minimum wait, deterministic per-layer sampling, exact endpoint aggregation, line routing, RPC
alignment, and dependency opacity. The optional `renderStats` prop reports filtering, sampling,
aggregation, and omission from engine-prepared evidence. The component does not traverse the graph
or construct render data. Hosts with multiple scenes can combine their prepared counts with
`combineTraceDependencyRenderStats(...)`.

`TraceLayoutControls` provides the matching compact workspace for row and lane presentation. It
publishes controlled `VisSettings` patches for density, thread compaction, process overviews, lane
limits, empty-process visibility, and the process startup preset:

```tsx
import { TraceLayoutControls } from 'traces.gl/trace-layers/react';

<TraceLayoutControls
  settings={visSettings}
  onSettingsChange={(patch) => setVisSettings((current) => ({ ...current, ...patch }))}
/>;
```

Place custom viewer chrome and portal-mounted controls inside the same `.dark` token scope as the
canvas when using the dark theme. The standalone viewer demonstrates this for both its toolbar and
the track manager rendered into deck.gl sidebar chrome.

### Navigation And Collaboration

traces.gl keeps mounted viewer state ref-native. Host apps can persist ids at URL or workspace
boundaries, then resolve them back to refs before rendering. `BreadcrumbNavigator`,
`TraceSpanCard`, hover cards, pinned inspectors, and imperative zoom helpers all build on the same
selection payloads, so a host can keep investigation trails and deep links coherent without teaching
the package about backend clients.

Stream, exact-name, and cross-process span navigation are graph-owned query operations. Import
`getThreadNavigation`, `getSameNameNavigation`, and `getCrossProcessEndpointNavigation` from
`traces.gl/trace-layers/trace`; the React entrypoint owns presentation, not graph traversal.

### Span Tree

`TraceSpanTreeController` owns the bounded root, expansion, focus/back, duration filter, and
cycle-safe projection for one loaded `TraceGraph`. `TraceSpanTreePanel` subscribes to those
immutable projections and virtualizes the visible rows; it never traverses the graph during React
rendering.

```tsx
import { TraceSpanTreePanel } from 'traces.gl/trace-layers/react';
import { TraceSpanTreeController } from 'traces.gl/trace-layers/trace';

const tree = new TraceSpanTreeController({
  traceGraph,
  rootSpanRef: selectedSpanRef,
  maxRows: 10_000,
});

<TraceSpanTreePanel
  controller={tree}
  selectedSpanRef={selectedSpanRef}
  onSelectSpanRef={selectSpan}
  onZoomToSpanRef={zoomToSpan}
/>;
```

Hosts should create the controller when a trace identity loads, call `syncTraceGraph` for filtered
or reordered snapshots of that same trace, and create a new controller when the trace identity
changes. The panel supports expanding and collapsing parent branches, reversible subtree focus,
minimum-duration filtering, cycle/repeated-span references, bounded truncation, and selection or
zoom callbacks without taking ownership of trace acquisition or application state.

### Dependency Paths

`TraceDependencyTraversalController` follows the mounted engine's primary selection and prepares
bounded upstream and downstream paths from dataset-owned sparse adjacency. Its breadth-first walk
has independent depth, span, and inspected-dependency caps for each direction, charges rejected
filter candidates to the work budget, terminates cycles with a visited-ref set, and publishes
explicit truncation and repeated-reference metadata.

```tsx
import { TraceDependencyTraversalPanel } from 'traces.gl/trace-layers/react';
import { TraceDependencyTraversalController } from 'traces.gl/trace-layers/trace';

const traversal = new TraceDependencyTraversalController({
  engine,
  maxDepth: 4,
  maxSpans: 64,
  maxDependencies: 128,
});

<TraceDependencyTraversalPanel
  controller={traversal}
  onSelectSpanRef={selectSpan}
  onZoomToSpanRef={zoomToSpan}
/>;
```

Call `dispose()` when the mounted engine is replaced. The controller ignores engine publications
that do not change graph identity or primary selection, while the panel renders only immutable
prepared rows. Legacy datasets without sparse adjacency decline the traversal instead of scanning
unbounded dependency tables on the UI thread.

### Critical Path Candidates

`TraceCriticalPathController` derives a deterministic weighted candidate from the bounded
dependency projection. Its default adapter treats span duration and dependency wait time as the
path weight; source adapters can replace edge eligibility and weighting while retaining the same
bounded result and `TracePath` highlighting contract.

```tsx
import { TraceCriticalPathPanel } from 'traces.gl/trace-layers/react';
import { TraceCriticalPathController } from 'traces.gl/trace-layers/trace';

const criticalPath = new TraceCriticalPathController({
  traversalController: traversal,
});

<TraceCriticalPathPanel
  controller={criticalPath}
  highlighted={highlightedPath !== null}
  onHighlightPath={setHighlightedPath}
  onClearHighlight={() => setHighlightedPath(null)}
  onSelectSpanRef={selectSpan}
  onZoomToSpanRef={zoomToSpan}
/>;
```

The panel labels the result a candidate because its completeness is constrained by the traversal
budgets and adapter semantics. It shows explicit incomplete, cycle, unavailable-adjacency, and
invalid-semantics states. The host owns the optional highlighted path and passes it through the
normal engine `paths` input; the controller retains no trace rows and should be disposed with its
traversal controller.

### Block Card Extension Points

Interactive `TraceSpanCard` surfaces organize secondary workflows into tabs. Built-in tabs cover
same-process dependencies, cross-process dependencies, children, histograms, timings, and raw span data.
Aggregated spans show envelope and representative duration summaries. Applications can pass
caller-owned tab content or event renderers so product-specific actions stay outside the shared
package.

Process headings and communication summaries use explicit presentation inputs.
`TraceProcessCard` displays the supplied `processInfo` fields as generic metadata. Pass `nodeName`
and `onOpenNode` explicitly for a node link, or `headerMetadata` for caller-owned badges. A host can
compose that card through `DeckTraceGraph`'s existing `getTooltipReact` override.

The integrated viewer retains `processInfoMap`'s `node_name` field as a legacy host-label
compatibility input. Its label/picking paths normalize that label to
`TraceProcessInfoObject.nodeName`, which `TraceTooltip` forwards to the card, preserving the
`onProcessInfoClick` navigation callback. Other source fields do not become specialized headings.
Hosts own redaction: supply only process metadata appropriate for display and copying. The generic
card is not a sensitive-field filter.

For normalized communication summaries, set `getSpanCommunicationDetails` in
`TraceSpanCardTabOptions` (or `reactConfig.traceSpanCardOptions`). It receives the exact `spanRef`
and its `traceGraph`, and returns `TraceSpanCommunicationDetails` with optional `operation`,
`topology`, `recvBytes`, and `sendBytes` fields. Labels are displayed as supplied; byte counts must
be finite and nonnegative, with zero preserved. Returning `null` or `undefined` leaves specialized
communication metadata hidden without suppressing actual cross-process dependencies. The type is
exported from `traces.gl/trace-layers/react`.

Resolve these values from already-prepared data for that span; do not scan the trace in a card
callback. The communication presentation hook does not remove source metadata from Span Data;
the usual runtime-reference and layout-field filtering still applies. Use the existing
`renderSpanHeaderBadge` option for other caller-owned span badges.

### Data Ingestion Pipeline

For Chrome traces, `parseChromeTrace`, `buildTraceRanksFromChromeTrace`, `buildJSONTrace`,
`materializeJSONTrace`, `buildTraceChunkDataFromJSONTrace`, and
`createStaticTraceGraphRuntimeSource` form the package-local normalization path before constructing a
`TraceGraph`. Other source formats should adapt into the same normalized runtime contracts outside
the React layer.

### Comparison Overlay

`DeckTraceGraph` accepts an optional `secondaryTraceGraph` for compare mode. Each graph keeps its own
runtime refs and time extents, while the renderer composes their foreground/overview graph scenes
and path data into one viewer. `TraceComparisonController` adds stable primary/comparison roles,
one- or two-anchor alignment, exact stable-id or adapter-supplied linked selection, role-aware
navigation, and immutable windows in both trace clocks. Matching adapters can resolve exact peer
keys on demand and stream canonical spans into bounded count, duration, and dependency deltas. Host
apps still decide how traces are acquired and how comparison state is persisted. See the
[comparison controller guide](./comparison-controller.md) for the lifecycle and boundaries.

`TraceSmallMultiplesViewer` composes up to eight independent engines in a responsive grid for
broader visual comparison. `TraceSmallMultiplesController` synchronizes only bounded visible-window
state using trace starts, normalized bounds, or absolute time; it does not merge graphs, scan rows,
or build a multi-trace match index. See the [small-multiples guide](./small-multiples.md).

## Extension Points

- `colorScheme` changes span, thread, process, and keyword presentation.
- `traceSpanCardOptions` configures built-in span-card tabs.
- `renderTraceEventCard` lets a host render source-specific graph-global event metadata.
- `resolvePickedTraceObject` unwraps host-owned deck picking payloads before traces.gl handles
  selection or hover.
- `getTooltipReact` and `getJSONForTraceObject` customize tooltip and raw-object surfaces.
- `widgets`, `helpLinks`, `settingsConfig`, `urlParameters`, and
  `externalOmniBoxSearchProvider` attach host-owned viewer chrome.

## Docs

- [Getting Started](./getting-started.md)
- [Standalone Chrome Trace Example](./example-application.md)
- [Comparison Controller](./comparison-controller.md)
- [Trace Small Multiples](./small-multiples.md)
- [DeckTraceGraph API](./api-reference/deck-trace-graph.md)
- [TraceGraph docs](../trace/README.md)
- [layers docs](../layers/README.md)

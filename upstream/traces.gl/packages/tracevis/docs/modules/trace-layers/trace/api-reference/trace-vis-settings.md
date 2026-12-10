# TraceVisSettings

`TraceVisSettings` is the shared visualization settings contract used across layout, rendering, and traces.gl UI state.

It is exported from `src/community/trace-layers/trace/index.ts` and defined in:

- `src/community/trace-layers/trace/trace-graph/trace-settings.ts`

Related pages:

- [TraceLayout](./trace-layout.md)
- [JSONTrace](./json-trace.md)
- [Filtering traces](../developer-guide/filtering-traces.md)

## What it controls

`TraceVisSettings` is not a random bag of UI toggles. It is the contract that tells the layout and rendering pipeline how a trace should be displayed.

It controls:

- dependency visibility and filtering
- whether instants and counters are shown
- highlight and path-fade behavior
- which threads are visible
- rank and stream layout density
- collapsed process overview aggregation
- routing and scale behavior
- span filtering
- text-layer implementation selection
- color-scheme and timing-projection selection

Because the same settings object is used across multiple layers, it is also part of the invalidation story for layout and geometry recomputation.

## Major setting groups

### Dependency visibility and filtering

These fields affect whether dependencies are shown and how they are filtered:

- `showDependencies`
- `sameProcessDependencyMode`
- `showCrossProcessDependencies`
- `dependencyDisplayMode`
- `dependencyKeywords`
- `minDependencyWaitTimeMs`
- `dependencyAggregationMode`
- `maxDependencyEdgesPerLayer`
- `dependencyOpacity`

These settings are mostly render and geometry related.

Important nuance:

- `sameProcessDependencyMode` changes which same-process dependency refs reach prepared binary dependency data
- `dependencyDisplayMode`, `dependencyKeywords`, and `minDependencyWaitTimeMs` filter visible dependency refs while prepared scenes are built
- `maxDependencyEdgesPerLayer` deterministically bounds retained candidates for each prepared deck layer; it defaults to 20,000 and is clamped to 100,000
- `dependencyAggregationMode: 'exact'` combines semantically identical endpoints after bounded sampling and preserves multiplicity for line width and diagnostics

### Instants and counters

These fields control auxiliary trace objects:

- `showInstants`
- `showCounters`

They do not change the graph topology, but they do change what the viewer renders.

### Path, highlight, and fade behavior

These fields control how highlighted or followed paths affect rendering:

- `followCriticalPathAnimationMode`
- `showPathsOnly`
- `highlightFadeFactor`
- `extendedSelectionFadeOpacity`
- `useExtendedSelectionFadeOpacity`
- `criticalPathAnimationIntervalMs`
- `criticalPathTrailSpanLength`
- `transitions`

These are pure-render settings. They should not invalidate layout structure.

### Stream display and filtering

These fields decide which streams are considered visible inputs to layout:

- `threadDisplayMode`
- `selectedThreadNames`
- `sortThreads`
- `maxVisibleLanesPerThread`
- `maxVisibleLanesUnlimited`
- `overflowLabelSuffix`
- `trackAggregationMode`
- `showEmptyProcesses`

These are structural settings because they affect which rows are created and how lanes are assigned.

`threadDisplayMode: 'minimal'` excludes only the generic transfer and work-queue names `h2d`,
`d2h`, and `cpu_work_queue`. Other names remain visible. Use `threadDisplayMode: 'selected'`
with application-owned `selectedThreadNames` for exact-name selection; that mode does not
apply the minimal-mode exclusions.

The UI exposes `maxVisibleLanesPerThread` as `Lane Limit`. A lane limit of `0` renders all lanes without overflow pruning; positive values fold deeper lanes into an overflow summary.

Applications may provide `overflowLabelSuffix` to explain why spans are hidden. Without a suffix,
overflow summaries retain their existing `N deeper spans hidden` wording; with a suffix such as
`in overview mode`, they read `N spans hidden in overview mode`. Because overflow labels are built
as part of the layout, changing the suffix invalidates layout structure.

### Layout shape and density

These fields control the vertical layout strategy:

- `layoutDensity`
- `processLayoutMode`
- `laneOrderingPolicy`
- `parentDirection`

These are structural settings.

`laneOrderingPolicy` selects the generated-lane algorithm. `legacy` preserves the pre-policy
affinity-aware Kahn assignment for gradual rollouts, while `compact`, `duration-bands`, and
`affinity-bands` opt into the explicit island-local policy engine. `parentDirection` controls
whether non-legacy policies may render a child above a visible parent.

The associated `LaneOrderingPolicy` and `LaneParentDirection` unions are owned by
`trace-graph/trace-settings.ts`; layout consumes those settings rather than defining policy types
that the graph must import.

### Collapsed process overviews

`processOverviewAggregation` selects how collapsed process activity strips are summarized.
`density` keeps the legacy bucketed summary, while `icicle` preserves compact top-to-bottom span
structure using explicit `yOffset` and `height` intervals.

Its `TraceProcessActivityAggregation` union also belongs to `trace-settings.ts`. The prepared-state
owner consumes that setting while deriving collapsed activity; graph settings never depend on the
presentation helper.

This setting should recompute collapsed activity enrichment, not the underlying layout structure.

### Time and scale controls

These fields control X-space geometry:

- `minSpanTimeMs`
- `traceOffsetMs`
- `traceScale`

These are geometry or view settings, not structural settings.

### Span filtering

`spanFilter` controls which spans are removed before structure is built.

This is a structural setting because it changes the filtered graph used by layout.

### Color scheme and timing projection

These fields tie the viewer to a chosen color/timing interpretation:

- `traceColorSchemeId`
- `traceRunSummaryAggregationKey`
- `timezone`

`traceRunSummaryAggregationKey` is especially important for aggregated traces because it chooses the active timing projection without changing the logical trace topology.

### Text rendering

`enableFastTextLayer` switches dense span labels from the stock deck.gl `TextLayer` to the
experimental traces.gl `FastTextLayer`. It is a pure-render setting: it changes the label layer
implementation, not trace filtering, lane assignment, or geometry. The default is `false` so traces
use `TextLayer` unless an application explicitly opts into the experimental fast path.

## Structural vs prepared geometry vs pure-render settings

A useful way to think about `TraceVisSettings` is by invalidation domain.

### Layout settings

These should force a fresh `buildTraceLayouts(...)` pass:

- `threadDisplayMode`
- `selectedThreadNames`
- `sortThreads`
- `maxVisibleLanesPerThread`
- `maxVisibleLanesUnlimited`
- `overflowLabelSuffix`
- `trackAggregationMode`
- `showEmptyProcesses`
- `processLayoutMode`
- `layoutDensity`
- `laneOrderingPolicy`
- `parentDirection`

`spanFilter` is upstream of layout: changing it constructs a new `TraceViewSnapshot` and
`TraceGraph`, then forces a fresh `buildTraceLayouts(...)` pass for that graph.

### Prepared geometry settings

These should invalidate prepared geometry but not structure:

- `sameProcessDependencyMode`
- `minSpanTimeMs`
- the active timing key or aggregation key used to choose a timing projection

Depending on the code path, some dependency display settings may also participate in prepared
geometry generation.

### Pure-render settings

These should not force structure or prepared geometry rebuilds:

- `lineRoutingMode`
- highlight and fade settings
- transition settings
- path animation settings
- most color-scheme selection behavior unless a render enrichment depends on it
- `processOverviewAggregation`
- `enableFastTextLayer`

## How settings interact with `TraceLayout`

The layout pipeline works best when not all settings are treated as full layout invalidations.

The high-level rule is:

- settings that change filtered topology or lane assignment belong to structure
- settings that change X positions or dependency path generation belong to prepared geometry
- settings that only change color, opacity, or animation belong to render

If you add a new field to `TraceVisSettings`, you should decide which of those three groups it belongs to before wiring it into the viewer.

## Viewer settings versus engine settings

`VisSettings` and `DEFAULT_VIS_SETTINGS` are the framework-neutral viewer-state contract and
defaults exported by `traces.gl/trace-layers/trace`. They live in
`trace-view-state/trace-view-settings.ts`, separate from the graph-owned `TraceVisSettings` engine
contract. Viewer preferences such as process startup presets, widget theme, and popup behavior do
not belong in graph settings.

Applications may extend the viewer contract with their own process startup modes and source-specific
filters. Keep proprietary presets, source-specific filters, and application defaults in the consuming
application; generic traces.gl and OSS demo code must not depend on those extensions.

## Extending `TraceVisSettings` safely

When adding a field:

1. decide whether it is structural, prepared-geometry-only, or pure-render
2. document that decision near the field or in the relevant doc
3. update the memoization or invalidation boundaries accordingly
4. avoid pushing application-specific semantics into the shared type unless the contract is genuinely reusable

A good extension is one that:

- has a clear rendering or layout meaning
- can be expressed without referring to a single product-specific workflow
- fits cleanly into the structure / geometry / render split

A bad extension is one that:

- only exists for one app-specific widget
- silently changes invalidation behavior without documentation
- mixes normalized trace concerns with application state that should live elsewhere

## Relationship to `TraceColorScheme`

`TraceVisSettings` and `TraceColorScheme` are adjacent but distinct.

- `TraceVisSettings` selects or configures how the viewer should behave
- `TraceColorScheme` decides how spans, streams, keywords, dependencies, and ranks are colored

Fields such as `traceColorSchemeId` may select a scheme, but the actual color behavior belongs to `TraceColorScheme`, not to `TraceVisSettings` itself.
Span color hooks are ref-native: implement `getSpanFillColorForRef`, `getSpanBorderColorForRef`, `getSpanStyleForRef`, or `getSpanTextColorForRef` against the provided span ref and accessor source instead of expecting a materialized span object.

## Common mistakes

- Treating every setting as a full-layout invalidation trigger. Many settings are prepared-geometry-only or pure-render.
- Putting app-specific UI state into `TraceVisSettings` when it is not a shared trace-graph concern.
- Treating `traceRunSummaryAggregationKey` as a topology switch. It is usually a timing-projection switch.
- Referring readers to `trace-types.ts` for this type. The canonical definition now lives in `trace-settings.ts`.

# Comparison Controller

`TraceComparisonController` is the framework-neutral state owner for a primary trace and an
optional comparison trace. It promotes traces.gl's existing two-graph renderer into a reusable
contract for stable roles, alignment, linked selection, synchronized navigation, and immutable
comparison snapshots.

Import it from `traces.gl/trace-layers/trace`. The controller retains graph facades and small scalar
state only. Exact adapter matching and aggregate analysis scan canonical span refs only when their
methods are explicitly called. They retain bounded result rows rather than a trace-sized matching
index, do not cache trace data, and do not mutate the mounted `TraceEngine`.

## Create and render a comparison

```tsx
import { DeckTraceGraph } from 'traces.gl/trace-layers/react';
import { TraceComparisonController, TraceEngine } from 'traces.gl/trace-layers/trace';

const comparison = new TraceComparisonController({
  primary: { id: 'baseline', label: 'Baseline', traceGraph: baselineGraph },
  comparison: { id: 'candidate', label: 'Candidate', traceGraph: candidateGraph },
  getViewportPort: () => deckTraceGraphRef.current,
});

const alignment = comparison.alignBounds().alignment;
const engine = new TraceEngine({
  traceGraph: baselineGraph,
  secondaryTraceGraph: candidateGraph,
  settings: {
    ...settings,
    traceOffsetMs: alignment.traceOffsetMs,
    traceScale: alignment.traceScale,
  },
  // Other normal TraceEngine inputs are omitted here.
});

<DeckTraceGraph ref={deckTraceGraphRef} engine={engine} />;
```

The primary role is the baseline clock used by the shared viewport. The comparison role is the
candidate graph transformed by `traceOffsetMs + traceScale * comparisonLocalTime`. Absolute graph
timestamps remain available in snapshots and navigation methods.

## Alignment

The controller supports five explicit alignment modes:

- `setTransform(offset, scale)` records a manual transform without inventing evidence.
- `alignStarts()` aligns trace starts with unit scale.
- `alignEnds()` aligns trace ends with unit scale.
- `alignBounds()` aligns both start and end, deriving a positive scale from trace durations.
- `alignAnchors(anchors, scale?)` aligns one caller-supplied event pair or derives scale from two
  event pairs.

Anchors use absolute timestamps in their respective trace clocks. Every timestamp and transform
must be finite, scales must be positive, and two-anchor alignment rejects zero-width or conflicting
anchors. The immutable snapshot retains the mode, transform, and supporting anchor evidence so UI
does not need to reverse-engineer how the traces were aligned.

## Linked selection

`selectSpan(role, spanRef)` stores a role-qualified selection. By default, the controller resolves
the same stable span id in the peer graph only when that id is unique. The snapshot distinguishes
an exact match from disabled linking, missing stable ids, ambiguous or absent peer matches, and
explicit adapter matches.

```ts
comparison.selectSpan('primary', selectedSpanRef);

const selection = comparison.getSnapshot().selection;
if (selection.linkStatus === 'exact-id') {
  console.log(selection.primary?.spanId, selection.comparison?.spanId);
}
```

A source adapter can also supply an already-resolved domain-specific pair:

```ts
comparison.setLinkedSelection({
  sourceRole: 'primary',
  primarySpanRef,
  comparisonSpanRef: adapterMatchedSpanRef,
});
```

Runtime refs remain graph-local and role-qualified. The controller never assumes that the same
numeric ref identifies the same span in both graphs.

## Adapter-defined exact matching

`TraceComparisonMatchingAdapter` lets a source integration define an exact semantic key without
putting source-specific fields in traces.gl. Matching scans the peer's canonical refs under an
explicit limit and returns a peer only after a complete scan proves that the key occurs exactly
once. Missing, ambiguous, truncated, unavailable, and invalid-adapter outcomes remain distinct and
never guess a match.

```ts
const operationAdapter: TraceComparisonMatchingAdapter = {
  id: 'operation-name',
  label: 'Operation name',
  getSpanMatchKey: (_role, graph, spanRef) => graph.getSpanName(spanRef),
  getAggregateGroup: (_role, graph, spanRef) => graph.getSpanName(spanRef),
};

const { match, snapshot } = comparison.selectSpanWithMatchingAdapter(
  'primary',
  primarySpanRef,
  operationAdapter,
  { maxInspectedSpans: 250_000 },
);

if (match.status === 'matched') {
  console.log(snapshot.selection.comparison?.spanRef);
}
```

Keys are trimmed, must contain 1–256 characters, and are compared exactly. Adapter id, label, group
label, and safe error fields are independently bounded. Adapter failures return stack-free
structured errors instead of throwing through the viewer.

## Bounded aggregate deltas

`buildAggregateAnalysis` streams canonical spans once per trace into at most `maxGroups` retained
adapter groups. It reports span count, summed duration, and outgoing dependency count for the
primary and comparison traces, along with signed comparison-minus-primary deltas and finite ratios.
Groups are classified as `added`, `removed`, `changed`, or `unchanged`.

```ts
const analysis = comparison.buildAggregateAnalysis(operationAdapter, {
  maxInspectedSpansPerTrace: 250_000,
  maxGroups: 64,
});

for (const group of analysis.groups) {
  console.log(group.label, group.delta.durationMs, group.change);
}
```

The default scan limit is 1,000,000 canonical spans per trace, hard-capped at 5,000,000. The default
group limit is 64 and the hard cap is 256. Metrics beyond the retained group limit are accumulated
in `overflow`; scan evidence, `totalsComplete`, and `groupsComplete` prevent a partial result from
appearing exhaustive. Dependency counts are `null` when exact sparse outgoing adjacency is not
available.

## Synchronized navigation

The shared renderer uses the primary clock. Call `observePrimaryVisibleTimeWindow(...)` when the
viewport changes; snapshots then expose the same window in both clocks. `centerOnTime` and
`fitTimeWindow` accept either role and map comparison timestamps into the primary viewport before
calling the optional viewport port.

```ts
comparison.observePrimaryVisibleTimeWindow({ startTimeMs: 150, endTimeMs: 250 });
comparison.fitTimeWindow('comparison', {
  startTimeMs: candidateGraph.minTimeMs,
  endTimeMs: candidateGraph.maxTimeMs,
});
```

Navigation returns `false` when no viewport is mounted. It does not acquire traces or access the
page, network, storage, or credentials.

## Graph replacement lifecycle

Call `syncTraces(...)` when filtering, ordering, or another immutable snapshot replaces a graph
facade. If stable role ids are unchanged, the controller preserves alignment and rebinds selected
stable ids, including an adapter-defined pair whose role-local ids differ. If a role id changes, it
clears selection, resets the visible primary window, and aligns the new trace starts.

Subscribe with `subscribe(listener)` and call the returned cleanup function when the subscriber
unmounts. Call `dispose()` when the comparison session ends; disposal is idempotent.

## Deliberate boundaries

This controller does not claim semantic equivalence between arbitrary traces: adapters own exact
keys and group meaning, and traces.gl reports ambiguity and truncation explicitly. Fuzzy matching,
inferred equivalence, and aggregate semantic matching across more than two traces remain later
roadmap tranches. Themeable exact-pair overlays and bounded WebMCP summaries build on this
two-role contract. For renderer-neutral viewport coordination across three to eight independent
engines, use [Trace Small Multiples](./small-multiples.md).

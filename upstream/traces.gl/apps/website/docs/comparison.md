---
title: Compare traces
---

traces.gl can render a baseline and candidate trace in one synchronized GPU timeline. Select two
examples or uploads in the standalone viewer; the first loaded trace becomes **primary** and the
second becomes **comparison**.

Select three to eight traces to switch the standalone viewer into a responsive small-multiples
grid. Each card has an independent prepared engine and renderer, while a bounded coordinator keeps
visible windows aligned by trace start, normalized bounds, or absolute timestamps. The first two
traces remain the primary and comparison roles for bounded WebMCP summaries; the grid itself does
not infer semantic matches across every trace.

## Try a live small-multiples workspace

[Open three traces in the interactive docs demo](../demo?trace=simple-synthetic-chrome-trace&trace=manual-layout-trace&trace=chrome-devtools-threejs-gpu&theme=dark).
The link is the example: it restores all three sources and the dark theme from ordinary URL
parameters, then leaves the documentation navigation in place around the live viewer. Drag or zoom
inside an active card to move the other timelines through the selected alignment. Change **Align**
to compare absolute timestamps, trace-relative starts, or normalized bounds, and use **Fit all** to
reset every card.

The two small synthetic traces ship with the demo. The third source is a public compressed Chrome
DevTools fixture and is fetched only after you open the example, so reading this page does not
silently download a multi-megabyte trace. You can share the resulting demo URL or replace any
repeated `trace=` value with another catalog id.

## Align the timelines

The comparison controls in the bottom status bar expose four common operations:

- **Starts** aligns both trace starts without changing scale.
- **Ends** aligns both trace ends without changing scale.
- **Match bounds** aligns start and end, scaling the comparison duration to the primary duration.
- **View peer** frames the comparison trace through the shared viewport.

The status chip reports the active alignment mode and scale. Alignment is represented by a public
snapshot, including caller-supplied event anchors when a custom application knows which events
correspond across traces.

## Follow corresponding spans

Selection linking is enabled by default. When the primary selected span has a stable id that is
unique in the comparison trace, the status reports **Exact span ID** and the public snapshot
contains both role-qualified refs. Ambiguous or missing ids report **No peer match** instead of
guessing. Use **Link same span IDs** to disable or re-enable automatic linking.

Source adapters can provide explicit matched refs for domain-specific identities. Fuzzy matching
and inferred equivalence remain separate roadmap features.

The demo also exposes **Match name** for the current selection. It uses a simple exact-name adapter
to demonstrate the public contract. A match is published only when a complete bounded peer scan
finds exactly one occurrence; ambiguous names and limited scans report their status instead of
guessing. Production integrations can define stronger keys from their own normalized span
semantics.

## Analyze aggregate deltas

Choose **Analyze names** to build an on-demand bounded comparison grouped by exact span name. The
compact result reports comparison-minus-primary span and duration totals. The underlying public API
also returns outgoing dependency deltas, ratios, added/removed/changed classification, retained
groups, overflow metrics, and per-trace scan evidence.

Analysis is deliberately not run during React rendering. The controller streams canonical span
refs once per explicitly requested analysis, retains at most 64 groups in the demo, and scans at
most 250,000 spans in each role. The library defaults are 64 retained groups and 1,000,000 inspected
spans per role, with hard caps of 256 groups and 5,000,000 spans. Always check `totalsComplete` and
`groupsComplete` before describing a result as exhaustive.

## Highlight visual regressions

An exact match can produce a bounded `TraceComparisonVisualOverlay`. The default fallback palette
marks slower candidate spans as regressions, faster candidate spans as improvements, source-only
spans as removed, candidate-only spans as added, dependency-only differences as changed, and
equivalent pairs as unchanged. Applications should replace every fill and outline color through
`TraceComparisonOverlayPalette`; the library does not read page theme state or hard-code
application colors.

The demo's **Match name** action installs the returned overlay in `TraceEngine` and adds a
**Compare** tab to the selected span inspector. The tab displays only prepared scalar evidence:
role-local name, start time, duration, outgoing dependency count, signed deltas, and finite ratios.
It never retains a raw span row or reads either graph during React rendering.

Custom matching systems can build the same model from already-proven exact pairs:

```ts
const overlay = buildTraceComparisonVisualOverlay({
  primary: { id: 'baseline', traceGraph: baselineGraph },
  comparison: { id: 'candidate', traceGraph: candidateGraph },
  pairs: [{ primarySpanRef, comparisonSpanRef }],
  maxPairs: 128,
});

engine.sync({ ...engineInputs, comparisonOverlay: overlay });
```

The builder performs no matching or graph-wide scan. It reads only caller-supplied refs, retains
256 pairs by default, and enforces a hard maximum of 2,048 pairs. Invalid refs and omitted pairs
remain explicit in `invalidPairCount`, `omittedPairCount`, and `complete`. Geometry is derived once
inside the engine's prepared-scene pipeline; overlay-only updates preserve base layouts and base
row binary data.

Trace ids are stable host-owned identities rather than display strings. The builder rejects empty,
control-character, and overlong ids instead of truncating them into collisions. Bounded pair ids
retain their caller-order suffix so distinct pairs remain distinct after label truncation.

## Ask Codex for a bounded comparison

Comparison-enabled hosts can register the optional comparison provider on their app-owned
automation facade. `installTracevisAutomationWebMcp` exposes that existing provider as the direct,
strictly typed `tracevis_compare_traces` tool without a generic command dispatcher. The
read-only result includes bounded role metadata, alignment, selected-pair metrics, aggregate
deltas, adapter semantics, per-role scan evidence, overflow, and completeness. Graph-local refs,
raw rows, arbitrary attributes, and theme colors are removed at the boundary.

WebMCP defaults to 100,000 inspected spans per trace and 32 retained groups, with hard maxima of
250,000 and 64. A `truncated` result is useful bounded evidence, not an exhaustive regression
ranking. See the [Codex WebMCP guide](./webmcp.md) for the command schema and skill workflow.

## Embed comparison state

Custom applications create a `TraceComparisonController`, pass the primary and comparison graphs
to the normal `TraceEngine`, and apply the controller's `traceOffsetMs` and `traceScale` to viewer
settings. Viewport observations are published in both trace clocks, while role-aware navigation is
mapped into the shared primary clock.

When a host incrementally replaces a graph while retaining the same role id, stable-id selections
rebind to the new graph. Bounds-derived alignment is recomputed from the new trace bounds, while an
adapter-derived peer is cleared until the host explicitly reruns that adapter. This prevents stale
matching evidence from surviving an incremental publication.

Read the complete
[comparison-controller contract](/reference/modules/trace-layers/react/comparison-controller).

For custom multi-trace viewers, read the
[small-multiples contract](/reference/modules/trace-layers/react/small-multiples). It covers the
eight-trace bound, responsive layout helper, synchronization lifecycle, and renderer boundary.

Comparison remains local to graphs already supplied by the host. It does not fetch traces, inspect
browser storage, use credentials, or expose raw trace data. Matching adapters receive only the
role, mounted `TraceGraph`, and current canonical span ref; no index or result cache survives a
call. Visual overlays likewise accept only exact role-qualified refs and bounded display strings;
they do not perform fuzzy matching, page evaluation, or trace acquisition.

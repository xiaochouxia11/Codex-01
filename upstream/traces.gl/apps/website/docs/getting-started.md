---
title: Getting started
---

traces.gl requires Node.js 22 or newer and a WebGL-capable browser.

## Install

```bash
npm install traces.gl react react-dom
```

The initial release candidate remains private while it goes through review. Until the package is
published, install from a checkout of the repository workspace.

## Load a Chrome trace

```ts
import { loadTrace } from 'traces.gl/trace-layers/trace';

const traceGraph = await loadTrace(file);
```

Parsed JSON, JSON text, UTF-8 bytes, and bare Chrome trace event arrays work too. Pass
`{ name, signal }` when the host needs a custom display name or cancellable loading.

## Render an embedded viewer

```tsx
import { EmbeddedTraceViewer } from 'traces.gl/trace-layers/react';

export function TracePage({ engine }) {
  return (
    <div style={{ height: '100vh' }}>
      <EmbeddedTraceViewer
        engine={engine}
        host={{ displayMode: 'inline' }}
        sourceKind="chrome-trace"
        title="Trace"
      />
    </div>
  );
}
```

The embedded viewer includes a searchable process sidebar with visibility controls and drag or
keyboard reordering. Pass `showTrackManager={false}` if your application provides its own sidebar.

The standalone viewer action bar also exposes canvas time measurement. Select **Measure**, then
choose two timeline positions or Shift-drag a range. The committed duration remains visible in the
toolbar while its endpoints can be adjusted on the canvas.

Select **Arrows** to adjust dependency visibility, opacity, routing, and vertical RPC alignment
without leaving the trace. The same panel can include or exclude normalized dependency keywords,
discard waits below a threshold, cap each prepared deck layer, and combine exact duplicate
endpoints. Engine-prepared counts show how many arrows matched, were sampled, were combined, or
were omitted without rescanning the graph in React. Applications with custom chrome can reuse the
controlled `TraceDependencyControls` component from `traces.gl/trace-layers/react`.

Select **Layout** to switch timeline density, compact threads into process rows, choose collapsed
process summaries, limit visible lanes, retain empty process rows, or set the expansion preset for
newly loaded traces. Custom viewers can compose the controlled `TraceLayoutControls` component.

The standalone demo composes the public `TraceInvestigationToolbar` from
`traces.gl/trace-layers/react`. Custom viewers can connect its typed `onCommand` callback to their
mounted `DeckTraceGraphHandle`, settings store, Span Tree, and help surfaces without adopting the
demo's command manager. The toolbar and portal-mounted track manager share the active viewer theme
scope, so their semantic surface, text, border, hover, and input colors follow light and dark mode
together.

Open **Filters** to build reusable span queries. Each definition can search names or all supported
fields, include or exclude matches, be disabled, or temporarily become the only active query.
Queries accept plain text and `/regular expressions/i`; the OmniBox can promote its current query
into the same filter list. Filter state is capped at 32 compact definitions and retains no matching
span rows, so a broad query does not grow application state with trace size. Library consumers can
compose `TraceSearchFilterControls` or apply `TraceSearchFilterState` directly to an immutable
`TraceGraph` snapshot.

Select a span and expand **Dependency paths** in the inspector to follow bounded upstream and
downstream relations. The public controller uses sparse adjacency, terminates cyclic graphs, and
reports when depth, span, or dependency-inspection budgets omit additional results. Click a related
span to select it, or double-click to frame it in the timeline.

Expand **Dependency summary** for an engine-prepared explanation of the same bounded neighborhood:
direct fan-in and fan-out, edge-attributed blocked time, total retained wait, the longest wait, and
bounded process and category breakdowns. The panel reports traversal truncation rather than
presenting an incomplete neighborhood as exhaustive. Library consumers can build their own UI from
`buildTraceDependencySummary` or subscribe to `TraceDependencySummaryController`; neither API reads
the trace graph after the traversal projection has been prepared.

Expand **Critical path candidate** to inspect the highest-weight acyclic route through the selected
span using duration-plus-wait semantics. Highlighting composes the candidate with the normal
timeline path renderer, while selection and zoom stay host-controlled. traces.gl calls it a
candidate because adapter semantics and traversal limits determine completeness; cycles and
truncation are shown explicitly instead of being hidden.

Select two traces to enter comparison mode. The bottom status bar can align starts, ends, or both
bounds, frame the comparison trace, and report whether the selected span has an exact stable-id
peer. Custom viewers can own the same lifecycle through `TraceComparisonController`; see
[Compare traces](./comparison.md).

Select three to eight traces to enter **Small multiples** mode. Each trace renders in its own
responsive card. Use the compact grid toolbar to align trace starts, normalized bounds, or absolute
timestamps, pause viewport synchronization, or fit every card back to its own complete bounds.
One- and two-trace selections retain the richer inspector and detailed comparison workflow.

Select **Copy link** to capture a versioned investigation bookmark with selection and focus, the
visible time window, query filters, track arrangement, and key presentation settings. Trace source
selection remains host-owned, and trace rows or local-file contents are never embedded. See the
[bookmark contract and security boundary](./investigation-bookmarks.md).

For applications that own their toolbar, panels, and state, use `DeckTraceGraph` and `TraceEngine`
directly. The [React integration reference](/reference/modules/trace-layers/react/getting-started)
explains both paths.

## Next steps

- Explore the [standalone viewer](/demo).
- Review the [example application](/reference/modules/trace-layers/react/example-application).
- Learn how
  [trace loading](/reference/modules/trace-layers/trace/developer-guide/trace-loading) works.

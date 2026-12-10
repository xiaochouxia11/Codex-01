# Embedded Trace Viewer

`EmbeddedTraceViewer` is a small host-agnostic shell around `DeckTraceGraph`. It provides the
boundary needed by conversation, document, and dashboard hosts without placing any host SDK inside
traces.gl.

The host contract, controller, compact persisted-state helpers, and default follow-up formatter live
in the framework-neutral `traces.gl/trace-layers/trace` module. React only connects that
controller to the mounted deck viewport through the minimal `EmbeddedTraceViewportPort` interface
and observes visible time-window changes with a non-visual deck widget. Non-React hosts can construct
the same controller with a different viewport port, or omit the port when they only need engine
actions and bounded context.

The host provides three optional capabilities:

- persist compact selected-span and expanded-process state;
- switch between inline and fullscreen presentation, including returning to the conversation;
- send a follow-up message about the visible trace or current selection.

The compact header reads its process count and trace duration directly from the mounted engine's
prepared snapshot. When a conversation capability is available, it remains visible without a
selection and offers **Ask about trace**. Selecting one span changes the action to **Explain span**;
selecting multiple spans changes it to **Compare spans**. A compact selection summary displays the
primary span's name, process, and finite primary duration without traversing the trace graph. Hosts
that support presentation changes receive symmetric **Expand** and **Return to conversation**
controls.

The viewer also renders an engine-backed **Processes** sidebar by default. It searches prepared
process metadata, toggles process visibility, and supports mouse drag or keyboard arrow reordering.
Ordering changes replace only presentation metadata: canonical Arrow chunks, owner refs, and span
refs remain stable. Set `showTrackManager={false}` when an embedding application supplies its own
track-management surface.

`buildEmbeddedTraceFollowUpMessage` formats a single selected span as an explanation and multiple
selected spans as a comparison; it returns `null` when no spans are selected. Non-React hosts can
import this helper from `traces.gl/trace-layers/trace` without depending on the React viewer.

```tsx
import { EmbeddedTraceViewer } from 'traces.gl/trace-layers/react';

import type { EmbeddedTraceController } from 'traces.gl/trace-layers/trace';

<EmbeddedTraceViewer
  engine={engine}
  sourceKind="chrome-trace"
  title="Request trace"
  onControllerChange={(controller) => hostBridge.attachTraceController(controller)}
  host={{
    displayMode: 'inline',
    persistViewState: (state) => hostBridge.setState(state),
    requestDisplayMode: (mode) => hostBridge.requestDisplayMode(mode),
    sendFollowUpMessage: (message) => hostBridge.sendFollowUpMessage(message),
  }}
/>;
```

`onControllerChange` exposes selection, focus, span zoom, time centering, viewport reset, and
expand/collapse operations for the mounted viewer. Stable span ids are resolved against the primary
mounted graph; missing and duplicate ids produce explicit results rather than silently selecting an
arbitrary span. The controller also publishes a versioned, bounded context containing source kind,
selected-span summaries, the live visible time window, process counts, and engine revision. A host
can subscribe to that context and forward it through its own model-context API without serializing
the trace itself.

The host should resolve `selectedSpanIds` against the newly loaded graph, then restore those refs as
`selectedSpanRefs`. Restore `expandedProcessIds` and `collapsedProcessIds` as the corresponding
`TraceEngineInputs` defaults before constructing the engine. Stable span ids avoid coupling saved
state to packed runtime row refs; recording both process override directions supports expanded- and
collapsed-by-default traces. Trace data, prepared scenes, layout geometry, and viewport objects do
not belong in embedded host state.

Keep large traces out of model- or document-visible state. Supply a trace handle to the host and load
the underlying Chrome Trace or Arrow chunks through an authorized data boundary owned by the
embedding application.

To scan three to eight already-loaded traces, compose stable engines with
`TraceSmallMultiplesViewer`. It mounts this same embedded controller lifecycle per card and
coordinates only bounded visible windows. See [Trace Small Multiples](./small-multiples.md).

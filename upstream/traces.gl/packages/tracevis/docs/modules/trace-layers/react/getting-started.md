# Getting Started

This guide walks through wiring traces.gl into a standalone trace analysis surface. The shared
traces.gl package provides the trace graph, layout helpers, React rendering components, and reusable
deck.gl panel/widget primitives. Application shells own their state store and any SQL or data-source
integration.

## 1. Load Chrome Trace Data

Load a browser-selected Chrome trace file directly into a ready `TraceGraph`.

```ts
import { loadTrace } from 'traces.gl/trace-layers/trace';

const traceGraph = await loadTrace(file);
```

`loadTrace` also accepts parsed Chrome trace JSON, a JSON string, UTF-8 bytes, or a top-level event
array. Pass `{ name, signal }` to override the graph name or cancel an in-flight load. Files and
raw input stay application-owned; the returned graph retains only its normalized runtime data.

Keep selected trace ids, breadcrumbs, highlight state, visualization settings, and persisted
expanded process ids in your application store.

## 2. Render The Timeline

Create one mounted `TraceEngine`, synchronize durable graph and settings inputs into it, then render
that engine with `DeckTraceGraph`. Synchronize a second graph through the engine when you want
side-by-side comparison in interleaved or sequential layouts.

```tsx
import { useLayoutEffect, useMemo, useRef } from 'react';
import { DeckTraceGraph, TRACEVIS_SHORTCUTS } from 'traces.gl/trace-layers/react';
import { DEFAULT_TRACE_STYLE, TraceEngine } from 'traces.gl/trace-layers/trace';

export function TraceViewer({ traceGraph, secondaryTraceGraph, settings }) {
  const inputs = useMemo(
    () => ({
      traceGraph,
      secondaryTraceGraph,
      traceStyle: DEFAULT_TRACE_STYLE,
      paths: [],
      settings,
      defaultExpandProcess: true,
    }),
    [secondaryTraceGraph, settings, traceGraph],
  );
  const engineRef = useRef<TraceEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new TraceEngine(inputs);
  }
  useLayoutEffect(() => {
    engineRef.current?.sync(inputs);
  }, [inputs]);
  const reactConfig = useMemo(
    () => ({
      keyboardShortcuts: TRACEVIS_SHORTCUTS,
      processInfoMap: {},
    }),
    [],
  );

  return <DeckTraceGraph engine={engineRef.current} reactConfig={reactConfig} />;
}
```

Call `engine.sync(inputs)` from a layout effect when durable inputs change. Subscribe to
`TraceEngineUpdate` when your app needs to persist selected span refs or expanded process ids.
Mounted focus, dependency overlays, collapse refs, active layouts, and explicit render data stay
inside the engine.

## 3. Add Panels And Widgets

traces.gl includes Preact-based deck.gl panels and widgets under `traces.gl/panels` and
`traces.gl/widgets`. Use them for standalone viewers that should avoid a React shell
dependency.

```tsx
import { createStudioSettingsWidget, SidebarPanelWidget } from 'traces.gl/widgets';

const settingsWidget = createStudioSettingsWidget({
  id: 'tracevis-settings',
  title: 'Visualization settings',
  triggerLabel: 'Visualization settings',
  placement: 'top-right',
  schema,
  settings,
  onSettingsChange,
});

const tracesWidget = new SidebarPanelWidget({
  id: 'tracevis-traces',
  title: 'Traces',
  triggerLabel: 'Traces',
  placement: 'top-left',
  side: 'left',
  defaultOpen: true,
  panel,
});
```

Pass widgets through `DeckTraceGraph.widgets` or to a plain deck.gl shell while no trace is loaded.
`controlWidgetPlacement` lets apps move traces.gl built-in controls away from app-owned sidebars.

traces.gl defaults are opt-in. Apps can own the widget surface or add traces.gl defaults:

```tsx
<DeckTraceGraph widgets={appWidgets} /> // no widgets
<DeckTraceGraph showDefaultWidgets widgets={appWidgets} /> // default widgets
```

## 4. Use Shared UI Components

traces.gl exports reusable React components for trace-focused UI:

- `TraceInvestigationToolbar` composes search, filter, dependency, layout, measurement, Span Tree,
  reset, settings, color, and help actions behind a typed host-command callback.
- `TraceSpanCard` and `TraceSpanBadge` render span details.
- `SpanInspectorPopup` provides the resizable inspector shell.
- `BreadcrumbNavigator` renders span navigation history.
- `AccordionSection` provides the lightweight accordion section used by traces.gl panels.

The toolbar does not depend on a global command registry. Connect its typed commands to the mounted
viewer and host-owned surfaces:

```tsx
import { TraceInvestigationToolbar } from 'traces.gl/trace-layers/react';
import {
  applyTraceSearchFilterState,
  createTraceSearchFilterState,
} from 'traces.gl/trace-layers/trace';

const [searchFilterState, setSearchFilterState] = useState(createTraceSearchFilterState);

<TraceInvestigationToolbar
  colorSchemes={colorSchemes}
  omniBoxAnchorRef={setOmniBoxAnchor}
  searchFilterState={searchFilterState}
  themeMode="dark"
  threadNameOptions={engine.getThreadNameOptions()}
  traceAvailable={true}
  visSettings={settings}
  onCommand={(command) => {
    if (command.type === 'settings.update') {
      setSettings(command.settings);
    } else if (command.type === 'view.reset') {
      deckTraceGraphRef.current?.resetView();
    } else if (command.type === 'search-filters.change') {
      setSearchFilterState(command.state);
      setTraceGraph((graph) => applyTraceSearchFilterState(graph, command.state));
    }
  }}
/>;
```

Providing `searchFilterState` adds name or all-fields include/exclude definitions, enable toggles,
reversible show-only actions, removal, and clear-all controls to the Filters panel. The OmniBox also
offers an action that promotes its current query into a reusable name-scoped inclusion filter. For
custom layouts, compose `TraceSearchFilterControls` and
`useTraceSearchFilterOmniBoxAction` directly.

Subscribe to the engine when supplying `threadNameOptions` so the toolbar consumes the immutable
prepared options published by `TraceEngine`. These components do not require an application
framework. SQL/DuckDB integrations can still be implemented by an application as legacy adapters
around the shared trace graph and rendering APIs.

## 5. Embed traces.gl In A Host Surface

Use [`EmbeddedTraceViewer`](./embedded-viewer.md) when a conversation, document, or dashboard host
needs compact state persistence, fullscreen expansion, or a follow-up action for the current span
selection. The host adapter remains outside traces.gl so the shared viewer does not depend on a
specific embedding SDK.

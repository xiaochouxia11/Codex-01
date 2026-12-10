# Standalone Chrome Trace Viewer

This example shows the package boundary traces.gl expects: the host owns the uploaded Chrome trace
payload and viewer state, while `traces.gl` parses, normalizes, lays out, and renders the trace.

## Build A TraceGraph

```ts
import {
  buildJSONTrace,
  buildTraceChunkDataFromJSONTrace,
  buildTraceRanksFromChromeTrace,
  createStaticTraceGraphRuntimeSource,
  materializeJSONTrace,
  parseChromeTrace,
  TraceGraph,
} from 'traces.gl/trace-layers/trace';

export function buildChromeTraceGraph(traceJson: unknown): TraceGraph {
  const chromeTrace = parseChromeTrace(traceJson);
  const { ranks, crossProcessDependencies } = buildTraceRanksFromChromeTrace(chromeTrace);
  const jsonTrace = buildJSONTrace(ranks, crossProcessDependencies, { name: 'Chrome Trace' });
  const materializedTrace = materializeJSONTrace(jsonTrace);

  return new TraceGraph(
    createStaticTraceGraphRuntimeSource({
      identityKey: 'chrome-trace',
      name: materializedTrace.name,
      spanLayout: materializedTrace.spanLayout,
      chunks: buildTraceChunkDataFromJSONTrace(materializedTrace),
      crossProcessDependencies: materializedTrace.crossProcessDependencies,
      events: materializedTrace.events,
      timeExtents: {
        minTimeMs: materializedTrace.minTimeMs,
        maxTimeMs: materializedTrace.maxTimeMs,
      },
      stats: materializedTrace.stats,
    }),
  );
}
```

## Render The Viewer

`DeckTraceGraph` renders one mounted `TraceEngine`. A standalone app keeps durable selected span refs
and expanded process ids in React, Zustand, Redux, or another host-owned store, then synchronizes
those inputs into the engine.

```tsx
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DeckTraceGraph, TRACEVIS_SHORTCUTS } from 'traces.gl/trace-layers/react';
import { DEFAULT_TRACE_STYLE, TraceEngine } from 'traces.gl/trace-layers/trace';

import type { SpanRef, TraceGraph, TraceVisSettings } from 'traces.gl/trace-layers/trace';

export function ChromeTraceViewer({
  traceGraph,
  settings,
}: {
  traceGraph: TraceGraph;
  settings: TraceVisSettings;
}) {
  const [selectedSpanRefs, setSelectedSpanRefs] = useState<readonly SpanRef[]>([]);
  const [expandedProcessIds, setExpandedProcessIds] = useState<readonly string[]>([]);
  const inputs = useMemo(
    () => ({
      traceGraph,
      traceStyle: DEFAULT_TRACE_STYLE,
      paths: [],
      settings,
      selectedSpanRefs,
      selectionPolicy: { type: 'immediate-visible-dependencies' as const },
      defaultExpandProcess: true,
      defaultExpandedProcessIds: expandedProcessIds,
    }),
    [expandedProcessIds, selectedSpanRefs, settings, traceGraph],
  );
  const engineRef = useRef<TraceEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new TraceEngine(inputs);
  }
  const engine = engineRef.current;
  useLayoutEffect(() => {
    engine.sync(inputs);
  }, [engine, inputs]);
  useEffect(
    () =>
      engine.subscribe((update) => {
        if (update.selectionChanged) {
          setSelectedSpanRefs(update.selectedSpanRefs);
        }
        if (update.expandedProcessIdsChanged) {
          setExpandedProcessIds(update.serializedExpandedProcessIds);
        }
      }),
    [engine],
  );
  const reactConfig = useMemo(
    () => ({
      keyboardShortcuts: TRACEVIS_SHORTCUTS,
      onTimeRangeSelectionChange: () => {},
    }),
    [],
  );

  return <DeckTraceGraph className="h-full w-full" engine={engine} reactConfig={reactConfig} />;
}
```

Keep uploads, persistence, query panels, and domain-specific event cards outside traces.gl. The app
should not mirror focused refs, selected dependency refs, collapse refs, active layouts, or prepared
scenes outside the engine.

## Extend The Viewer

- **Color scheme per source.** Synchronize a `TraceColorScheme` through `TraceEngineInputs` so
  Chrome traces, imported runtime traces, or comparison overlays keep source-specific presentation.
  Custom span coloring uses the ref-native `getSpan*ForRef` hooks so render paths do not
  materialize spans just to decide colors.
- **Custom graph-global events.** Pass `renderTraceEventCard` in `reactConfig` when source metadata
  should not enter the shared generic event card.
- **Custom deck picking payloads.** Pass `resolvePickedTraceObject` in `reactConfig` when app-owned
  layers wrap a picked span, dependency, or other traces.gl object.
- **Search and navigation.** Use `externalOmniBoxSearchProvider`, `getJSONForTraceObject`, and the
  imperative `DeckTraceGraphHandle` through the React surface for catalogs, deep links, or inspectors.
- **Comparison mode.** Synchronize `secondaryTraceGraph` through `TraceEngineInputs` to render a
  second normalized trace graph in the same viewer.

This is the intended OSS boundary: traces.gl owns normalized rendering and reusable viewer surfaces;
the host owns product-specific loading, persistence, query tools, and source-specific semantics.

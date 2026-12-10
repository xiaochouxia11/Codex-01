# DeckTraceGraph

This path mirrors the canonical [DeckTraceGraph API doc](../deck-trace-graph.md) so existing links
keep working after the package-local docs rewrite.

`DeckTraceGraph` renders one mounted `TraceEngine` through the shared deck.gl trace layers.
Applications synchronize durable graph, settings, selected span refs, and persisted expanded
process ids into the engine, then pass React-only integration through `reactConfig`.

```tsx
<DeckTraceGraph
  engine={engine}
  reactConfig={{
    keyboardShortcuts: TRACEVIS_SHORTCUTS,
    onTimeRangeSelectionChange: setSelectedTimeRange,
  }}
/>
```

Selection, focus, dependency overlays, collapse refs, active layouts, and explicit render data stay
inside `TraceEngine`. Apps subscribe to `TraceEngineUpdate` only to persist durable selection refs
or expanded process ids.

---
sidebar_position: 5
title: LLM-ready span inspector
description: Add bounded structured context and evidence-oriented prompt actions to a selected span.
---

# LLM-ready span inspector

traces.gl provides reusable inspector actions for navigating to a selected span, focusing its local
execution neighborhood, opening it in Span Tree, and handing bounded context to an LLM. The demo
uses the same public component that custom viewers can import.

## Use the actions

```tsx
import { TraceSpanInspectorActions } from 'traces.gl/trace-layers/react';

<TraceSpanCard
  traceGraph={traceGraph}
  spanRef={selectedSpanRef}
  interactive
  inspectorActions={
    <TraceSpanInspectorActions
      traceGraph={traceGraph}
      spanRef={selectedSpanRef}
      isFiltered={selectedSpan.isFiltered}
      focused={focusedSpanRef === selectedSpanRef}
      onNavigateToSpanRef={(spanRef) => viewer.zoomToSpanRef(spanRef)}
      onFocusSpanRef={(spanRef) => engine.focusSpan(spanRef)}
      onOpenSpanTree={(spanRef) => spanTree.open(spanRef)}
    />
  }
/>;
```

Navigation and entering focused mode are disabled when active filters hide the selected span.
Exiting an existing focused mode remains available. Copying context also remains available so users
can understand why the inspector is showing a hidden selection.

## Build context without React

Library integrations can use the same versioned contract directly:

```ts
import {
  buildTraceSpanContext,
  formatTraceSpanInvestigationPrompt,
  serializeTraceSpanContext,
} from 'traces.gl/trace-layers/trace';

const context = buildTraceSpanContext(traceGraph, selectedSpanRef);
const json = context && serializeTraceSpanContext(context);
const prompt = context && formatTraceSpanInvestigationPrompt(context);
```

The context includes stable span, process, and thread identity; bounded timings and keywords;
sanitized attributes; and direct incoming and outgoing dependencies. Each dependency contains only
the peer identity and edge timing relationship. It does not traverse parent chains or descendants.

## Bounds and privacy

- Serialized structured context is at most 64 KiB.
- At most 16 immediate dependencies are retained per direction, 16 timings, and 32 keywords.
- Attribute values are JSON-only, have bounded depth, collection size, node count, and string
  length, and never invoke property accessors.
- Cycles, unsupported values, excess fields, and non-finite numbers are removed or normalized, with
  truncation reported in the payload.
- If attributes would exceed the final output cap, traces.gl omits them and marks them truncated.
- Context is created only after the user chooses a copy action. traces.gl writes it to the clipboard;
  it does not send it to a model or network service.

Attributes are application-owned and may still contain source URLs, identifiers, or other metadata
that the trace producer included. Users should inspect data provenance before pasting context into
another service.

The generated prompt tells an agent to separate evidence from hypotheses, use direct typed WebMCP
operations, read a snapshot only when source or readiness is unknown, and avoid raw-trace extraction, page evaluation, credentials,
cookies, and browser storage. These inspector actions do not add new WebMCP tools or widen the
[WebMCP security boundary](webmcp).

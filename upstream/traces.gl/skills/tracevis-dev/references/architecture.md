# Architecture

## Ownership

- `traces.gl/trace-layers/trace` owns normalized trace data, graph access, filtering, layout, prepared
  scenes, engine state, and framework-neutral embedded control.
- `traces.gl/trace-layers/layers` owns deck.gl layers and viewport presentation over prepared data.
- `traces.gl/trace-layers/react` owns React lifecycle, refs, widgets, and component composition.
- `traces.gl/webmcp` adapts a mounted embedded controller to an optional browser-native WebMCP host.

Applications own trace acquisition, product navigation, authentication, persistence, and UI outside
the reusable viewer.

## Data flow

1. Parse or adapt the source into normalized trace chunks.
2. Build a `TraceGraph` and create or synchronize a `TraceEngine`.
3. Let the engine prepare layouts, filtered projections, selected state, and render scenes.
4. Pass stable prepared data to React and deck.gl.
5. Route user or embedded-controller actions back through engine operations.

Do not reconstruct process ownership, lane layout, dependencies, or render rows in React callbacks,
deck.gl accessors, widgets, or `renderLayers`.

## Embedding

Use the public embedded viewer for the standard composition. Use `useEmbeddedTraceController` when a
custom viewer needs the same engine and viewport lifecycle. Keep the controller provider dynamic so
integrations survive trace replacement without re-registering browser tools.

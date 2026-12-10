# `layers` Documentation

`layers` provides the shared rendering and trace-specific deck.gl building spans used
by traces.gl viewers.

Use this doc set when the question is about:

- deck.gl layers and controllers
- trace-specific layer and controller behavior

For the normalized trace model itself, start with `docs/modules/trace-layers/trace`.

## Core API reference

- [layers controllers and public deck.gl surfaces](./api-reference/layers-and-controllers.md):
  `ImperativeDeckController`, `DeckTraceGraphController`, view helpers, and
  `TimeMeasureLayer`.
- [ImperativeDeckController](./api-reference/imperative-deck-controller.md): app-level command
  routing to the mounted viewer.
- [DeckTraceGraphController](./api-reference/deck-trace-graph-controller.md): trace-specific
  orthographic view-state math.
- [TimeMeasureLayer](./api-reference/time-measure-layer.md): time-range selection overlay.
- [DeckTraceGraph](../react/api-reference/deck-trace-graph.md): traces.gl-facing deck view component integration. This doc lives under `docs/modules/trace-layers/react` because `DeckTraceGraph` is not a `layers` export.
- [JSONTrace](./api-reference/trace-graph.md): pointer to the canonical `trace` model docs.

## Ecosystem boundary

traces.gl builds on the vis.gl and deck.gl-community ecosystem. Trace-specific rendering contracts
stay in this module; generic reusable deck.gl primitives should be upstreamed to
deck.gl-community and consumed from its published packages when available.

Community-derived helpers used by traces.gl are documented under sibling modules:

- [Infovis Layers](../../infovis-layers/README.md)
- [Panels](../../panels/README.md)
- [Widgets](../../widgets/README.md)

## Developer guides

- [Rendering trace graphs](./developer-guide/rendering-trace-graphs.md): how `layers` consumes
  prepared scenes and `TraceLayout`, and where the package boundary sits.

## Notes on ownership

- `docs/modules/trace-layers/trace` is the source of truth for the shared trace data model.
- `docs/modules/trace-layers/layers` is the source of truth for trace-specific deck-layer integration surfaces.

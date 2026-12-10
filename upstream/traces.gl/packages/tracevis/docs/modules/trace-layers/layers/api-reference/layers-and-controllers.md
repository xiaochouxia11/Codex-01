# layers controllers and public deck.gl surfaces

The public `traces.gl/trace-layers/layers` entrypoint is intentionally narrow. It exposes
deck-facing controllers, view helpers, handler types, and the time-measure overlay. The higher
level trace renderer is `DeckTraceGraph` from `traces.gl/trace-layers/react`.

## Public exports

| Export                                               | Purpose                                                                      |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| `ImperativeDeckController`                           | Global command facade for the currently attached mounted trace graph.        |
| `imperativeDeckController`                           | Shared singleton command facade.                                             |
| `DeckController` / `deckController`                  | Deprecated aliases for the imperative controller.                            |
| `DeckTraceGraphController`                           | Pure viewport/view-state math for fitting, centering, tracking, and zooming. |
| `widenBoundsForMinimumBlockWidth`                    | Keep a selected span wide enough to see after fitting.                       |
| `buildTracevisViewLayout`                            | Build the view arrangement used by trace deck composition.                   |
| `getTraceBounds` / `getVerticalBounds`               | Derive bounds consumed by view fitting.                                      |
| `TraceDeckLayerHandlers` / `TraceDeckLayerSelection` | Typed callbacks and selection values used by layer composition.              |
| `TimeMeasureLayer`                                   | Composite deck.gl overlay for a committed or in-progress time range.         |

## ImperativeDeckController

See the [ImperativeDeckController API](./imperative-deck-controller.md) for its import and
lifecycle contract.

`ImperativeDeckController` delegates commands to one attached
`ImperativeDeckControllerTarget`. It is safe to call while detached; commands become no-ops and
`areAllProcessesExpanded()` returns `false`.

| Method group          | Methods                                                                              |
| --------------------- | ------------------------------------------------------------------------------------ |
| Attachment            | `attach(target)`, `detach(target?)`                                                  |
| Horizontal navigation | `panLeft()`, `panRight()`, `zoomInHorizontal()`, `zoomOutHorizontal()`               |
| Vertical navigation   | `panUp()`, `panDown()`, `panUpFast()`, `panDownFast()`, `fitYToBounds()`             |
| Time/span navigation  | `zoomToSpanRef(ref)`, `centerOnTime(ms)`, `trackTime(ms)`, `centerOnTimeAndFitY(ms)` |
| Reset/collapse        | `resetView()`, `expandAllProcesses(expand)`, `areAllProcessesExpanded()`             |

Use the singleton `imperativeDeckController` for shortcut or app-level command routing; attach
and detach the mounted target with the component lifecycle.

## DeckTraceGraphController

See the [DeckTraceGraphController API](./deck-trace-graph-controller.md) for its complete method
map.

`DeckTraceGraphController` receives a `getViewState` callback and returns the next
`OrthographicViewState` for view operations. Set its `width` and `height` before fitting.

Important methods include `clearTransition()`, `fitToBounds(...)`, `fitEntireBounds(...)`,
`zoomToSpan(...)`, and time-centering/tracking helpers. Methods return `null` when viewport
dimensions are unavailable.

## TimeMeasureLayer

See the [TimeMeasureLayer API](./time-measure-layer.md) for its props and selection behavior.

`TimeMeasureLayer` is a `CompositeLayer<TimeMeasureLayerProps>` that renders:

- start/end cursor previews while a range is being selected
- a committed or draft duration header and completed interval boundaries
- a hovered or actively adjusted boundary highlight
- optional theme-color, `fontFamily`, `fontSize`, `yMin`, and `yMax` overrides

It consumes a `timeMeasureRange` plus optional renderer-owned `TimeMeasureLayerSelectionState`; it
does not import or own the selection interaction. All sublayers use public deck.gl line/text
primitives and remain non-pickable so host trace interactions are preserved.

## What is intentionally not public

Low-level process, path, legend, dependency, and viewport-highlight composite layers are internal
renderer pieces. Consumers should pass `TraceViewState` / `TracePreparedGraphScene` through
the shared renderer or use `DeckTraceGraph` rather than instantiate those implementation layers
from raw graph data.

Related pages: [Rendering trace graphs](../developer-guide/rendering-trace-graphs.md),
[TraceEngine](../../trace/api-reference/trace-engine.md), and
[DeckTraceGraph](../../react/api-reference/deck-trace-graph.md).

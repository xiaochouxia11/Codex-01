# DeckTraceGraphController

<code>DeckTraceGraphController</code> computes the next deck.gl
<code>OrthographicViewState</code> for trace navigation. It is exported from
<code>traces.gl/trace-layers/layers</code>.

    import { DeckTraceGraphController } from 'traces.gl/trace-layers/layers';

## Construction

    const controller = new DeckTraceGraphController(() => currentViewState);
    controller.width = deckWidth;
    controller.height = deckHeight;

The constructor receives a getter for the current view state. Set <code>width</code> and
<code>height</code> before calling fit operations; methods that need unavailable dimensions return
<code>null</code>.

## Methods

| API                                              | Result                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------ |
| <code>clearTransition()</code>                   | Current state with transition fields cleared.                      |
| <code>fitToBounds(bounds, transition)</code>     | Fits horizontally and uses the trace top-aligned vertical zoom.    |
| <code>fitEntireBounds(bounds, transition)</code> | Fits both axes to the supplied bounds.                             |
| <code>zoomToSpan(geometry)</code>                | Fits padded span bounds while keeping the span visibly wide.       |
| <code>centerOnSpan(geometry)</code>              | Places one span near the preferred navigation anchor.              |
| <code>panTo(target, options?)</code>             | Returns a state centered at an explicit trace-coordinate target.   |
| <code>panBy(delta, options?)</code>              | Pans by pixel-scaled deltas.                                       |
| <code>zoomXBy(delta, options?)</code>            | Adjusts horizontal zoom within current min/max limits.             |
| <code>trackTime(timeMs)</code>                   | Keeps one absolute time at the preferred horizontal screen anchor. |
| <code>fitYToBounds(bounds, baseState?)</code>    | Fits vertical bounds while preserving horizontal state.            |
| <code>centerOnTimeAndFitY(timeMs, bounds)</code> | Tracks one time and fits the supplied vertical bounds.             |

<code>widenBoundsForMinimumBlockWidth(...)</code> is exported alongside the controller for callers
that need the same selected-span fit rule.

Related pages: [ImperativeDeckController](./imperative-deck-controller.md),
[Layers and controllers overview](./layers-and-controllers.md), and
[Rendering trace graphs](../developer-guide/rendering-trace-graphs.md).

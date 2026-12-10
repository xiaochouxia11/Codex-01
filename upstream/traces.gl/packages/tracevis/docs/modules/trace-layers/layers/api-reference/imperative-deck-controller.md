# ImperativeDeckController

<code>ImperativeDeckController</code> is a command facade for the currently mounted trace viewer.
It is exported from <code>traces.gl/trace-layers/layers</code>.

    import {
      ImperativeDeckController,
      imperativeDeckController,
    } from 'traces.gl/trace-layers/layers';

## Contract

Attach an <code>ImperativeDeckControllerTarget</code> while a viewer is mounted and detach it
during unmount. Calls made while detached are safe no-ops;
<code>areAllProcessesExpanded()</code> returns <code>false</code>.

    const controller = new ImperativeDeckController();
    controller.attach(target);
    controller.zoomToSpanRef(spanRef);
    controller.detach(target);

Use the singleton <code>imperativeDeckController</code> for shared keyboard shortcuts, menus, or
other app-level command routing.

## Methods

| Group                 | Methods                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Lifecycle             | <code>attach(target)</code>, <code>detach(target?)</code>                                                                        |
| Horizontal navigation | <code>panLeft()</code>, <code>panRight()</code>, <code>zoomInHorizontal()</code>, <code>zoomOutHorizontal()</code>               |
| Vertical navigation   | <code>panUp()</code>, <code>panDown()</code>, <code>panUpFast()</code>, <code>panDownFast()</code>, <code>fitYToBounds()</code>  |
| Time/span navigation  | <code>zoomToSpanRef(ref)</code>, <code>centerOnTime(ms)</code>, <code>trackTime(ms)</code>, <code>centerOnTimeAndFitY(ms)</code> |
| Reset/collapse        | <code>resetView()</code>, <code>expandAllProcesses(expand)</code>, <code>areAllProcessesExpanded()</code>                        |

<code>DeckController</code>, <code>deckController</code>, and
<code>DeckControllerTarget</code> remain deprecated aliases.

Related pages: [DeckTraceGraphController](./deck-trace-graph-controller.md),
[Layers and controllers overview](./layers-and-controllers.md), and
[DeckTraceGraph](../../react/api-reference/deck-trace-graph.md).

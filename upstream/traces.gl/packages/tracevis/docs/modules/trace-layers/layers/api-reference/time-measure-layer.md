# TimeMeasureLayer

<code>TimeMeasureLayer</code> is a deck.gl <code>CompositeLayer</code> that renders time-selection
previews, completed interval boundaries, duration labels, and draggable-boundary highlights using
only public deck.gl <code>LineLayer</code> and <code>TextLayer</code> primitives. It is exported from
<code>traces.gl/trace-layers/layers</code>.

    import {
      TimeMeasureLayer,
      type TimeMeasureBoundary,
      type TimeMeasureLayerRange,
      type TimeMeasureLayerSelectionState,
    } from 'traces.gl/trace-layers/layers';

## Props

| Prop                                  | Required | Meaning                                                            |
| ------------------------------------- | -------- | ------------------------------------------------------------------ |
| <code>timeMeasureRange</code>         | yes      | Committed start/end time range, or <code>null</code>.              |
| <code>selectionState</code>           | no       | Renderer-owned interaction phase, cursor, draft anchor, and hover. |
| <code>activeBoundaryColor</code>      | no       | Theme color for the hovered or actively adjusted boundary.         |
| <code>boundaryColor</code>            | no       | Theme color for committed boundaries and the duration header.      |
| <code>previewBoundaryColor</code>     | no       | Theme color for the moving interval-selection cursor.              |
| <code>layerIdPrefix</code>            | no       | Optional caller-owned sublayer id prefix.                          |
| <code>fontFamily</code>               | no       | CSS font family used by the duration label.                        |
| <code>fontSize</code>                 | no       | Duration-label size in screen pixels.                              |
| <code>yMin</code> / <code>yMax</code> | no       | Vertical extent for previews and committed interval boundaries.    |

The layer shows cursor lines during <code>selecting-start</code> and
<code>selecting-end</code>, renders a draft duration header while the end is being selected, and
renders committed interval boundaries for a non-zero range. A hovered boundary is highlighted;
while an existing endpoint is adjusted, the moving preview and duration header follow the cursor
without mutating or repicking the underlying trace layers.

The interaction contract is structural and renderer-owned: any host or widget may provide a
<code>TimeMeasureLayerSelectionState</code>. The rendering layer does not import widget code,
register pointer listeners, create pickable resize handles, or depend on application-specific deck.gl
extensions. Previously supported selection objects remain valid because boundary-hover and
boundary-adjustment fields are optional.

    new TimeMeasureLayer({
      id: 'time-measure',
      timeMeasureRange,
      selectionState,
      activeBoundaryColor: theme.measurementFocus,
      boundaryColor: theme.foreground,
      previewBoundaryColor: theme.measurementPreview,
      yMin: 0,
      yMax: 100,
    });

Related pages: [Layers and controllers overview](./layers-and-controllers.md),
[Rendering trace graphs](../developer-guide/rendering-trace-graphs.md), and
[DeckTraceGraph](../../react/api-reference/deck-trace-graph.md).

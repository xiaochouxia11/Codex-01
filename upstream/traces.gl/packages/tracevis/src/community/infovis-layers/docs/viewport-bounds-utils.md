# Viewport bounds utilities

The helpers in `views/viewport-bounds-utils.ts` provide a shared vocabulary for translating Deck.gl
orthographic view state into world-space bounds, testing those bounds against other regions, and
comparing previously computed bounds.

## `ViewportBounds`

`ViewportBounds` describes the minimum and maximum world-space X/Y coordinates that are currently
visible in a Deck.gl viewport. The structure is convenient for downstream logic that needs to
reason about view extents without coupling to Deck.gl internals.

## `getViewportBoundsForViewState`

`getViewportBoundsForViewState(view, deckDimensions)` converts an `OrthographicViewState` and Deck.gl
canvas size into a `ViewportBounds` object. It handles zoom values expressed as scalars or
per-axis arrays, normalising them into a scale that can be used to derive the visible range.

## `isBoundsCompletelyOutside`

`isBoundsCompletelyOutside(bounds, viewportBounds)` checks whether a set of bounds lies entirely
outside of a viewport. This is useful for heuristics that trigger when rendered content leaves the
screen.

## `boundsAreEqual`

`boundsAreEqual(a, b, { epsilon })` performs a tolerant comparison between two bounds tuples. This
is handy for ignoring insignificant floating-point differences when deciding if content has moved.

All of these helpers live in the shared library so they can be reused by multiple Deck.gl-based
visualisations that need to coordinate viewport state.

# Rendering trace graphs

This guide explains how `layers` consumes the shared columnar trace runtime.

Use this page when the question is:

- which runtime boundaries the renderer actually reads
- how `TraceLayout` flows into deck.gl layers
- what assumptions the renderer makes about IDs, timings, and dependency maps
- what belongs in `trace-graph` versus `layers`

For the canonical type definitions, use:

- `docs/modules/trace-layers/trace/api-reference/trace-graph.md`
- `docs/modules/trace-layers/trace/api-reference/trace-layout.md`
- `docs/modules/trace-layers/trace/api-reference/trace-vis-settings.md`

## Ownership split

The package boundary is:

- `trace-graph`: normalized data model and layout contracts
- `layers`: rendering primitives, controllers, widgets, and helper managers
- `traces.gl`: React integration surfaces such as `DeckTraceGraph`

That split matters because the renderer should consume normalized contracts, not source-format-specific payloads or app-specific state.

This boundary also defines the ecosystem split: traces.gl owns trace-domain semantics and the
prepared inputs that express them. It builds on vis.gl and deck.gl-community for generic reusable
deck.gl rendering primitives; when a primitive can render without understanding traces, upstream
it to deck.gl-community and consume it here.

## vis.gl versions and custom layers

The reference application and library use deck.gl, luma.gl, and
`@deck.gl-community/infovis-layers` 9.4.0. Keep these versions aligned when embedding traces.gl
alongside other deck.gl layers. The reference viewer currently renders with WebGL2; upgrading the
dependencies does not enable WebGPU for the remaining custom layers.

`traces.gl/infovis-layers` exports a small `BlockLayer` subclass of the published community layer.
The upstream package owns its attributes, dense-block controls, and rendering. The subclass
corrects the 9.4.0 GLSL picking path and stroke expansion for negative sizes; it can be removed
once those fixes are available upstream. Existing binary span buffers are passed through unchanged.

The layout compiler/tree, bounds and view-state helpers, and font-atlas implementation are direct
re-exports from the same published package. Local forwarding modules preserve import paths and
shared constructor identity. FastText glyph layout and UTF-8 handling remain local; importing the
atlas does not opt the viewer into upstream FastText or change the default text renderer.

Deck.gl 9.4 no longer creates `instancePickingColors` automatically. Custom instanced layers must
derive picking colors with `picking_getPickingColorFromInstanceID()` or explicitly provide the
logical picking IDs. The matrix layer uses instance IDs, while dependency markers keep their
explicit colors because several rendered segments can represent one dependency.

The published community package uses bundler-resolved shader imports. The Vite builds and Vitest
configuration resolve those imports; native Node ESM execution of the rendering entrypoint is not
supported. The package-consumer check validates strict declarations and bundles every public
entrypoint with Vite.

## What the renderer consumes

At render time, `layers` consumes prepared binary inputs plus layout rows, not raw loader output
or a materialized `JSONTrace` object graph.

Rendering tests follow the same boundary: authored source fixtures are finalized once into an
Arrow-backed `TraceGraph`, and that exact graph identity is shared by layout, prepared rows, and
deck scenes. Test-only object-graph adapters, materialization paths, and retention caches must not
recreate a second runtime representation.

The important inputs are:

- `TraceDataset`-backed refs and narrow accessors for low-frequency lookup
- `TraceViewSnapshot` masks for filtered visibility
- `TraceLayout` rows and lane columns for vertical placement
- explicit foreground/overview scene arrays plus path data for binary blocks, dependencies,
  labels, and overlays

`JSONTrace.spanLayout` controls vertical span placement. The default `auto` mode lets traces.gl
assign generated lanes. `manual` mode keeps the process/thread tree intact but reads
thread-relative `layoutTopY` and `layoutHeight` from each span instead of generating lanes.
Manual spans render only when both values are finite, `layoutTopY >= 0`, and `layoutHeight > 0`.

The renderer should not have to understand whether the graph came from Chrome trace, Perfetto, or
another source. That normalization work belongs before rendering.

## What the renderer consumes from `TraceLayout`

`TraceLayout` is the lane and row contract that tells layers where normalized trace objects can
render vertically. Explicit graph-scene inputs own stored binary span and dependency coordinates.

In practice, deck layers consume:

- current rank and stream positions
- prepared binary block and dependency geometry
- `currentBounds`
- collapse-aware layout state
- prepared shared binary activity geometry for collapsed-process visualization

Manual layouts still produce a regular `TraceLayout`: each visible thread becomes a band whose
height is inferred from valid manual spans, malformed manual spans stay hidden, and dependencies
with hidden endpoints do not emit geometry. Manual traces always lay out as separate thread rows so
their authored Y coordinates remain meaningful while process collapse and process reordering still
operate around those bands.

The useful mental model is:

- `TraceDataset` and `TraceGraph`: the normalized Arrow-backed spans and dependencies
- `TraceLayout`: which rows and lanes it can use
- render inputs: stored deck coordinates for the current render

`layers` mostly renders explicit scene/path inputs plus layout rows, not raw graph objects.

Future auto-layout work may expose explicit policy controls for parent-depth placement or trace-id
affinity. Those remain implementation details today rather than public trace settings.

## Bounded labels and dormant dependency layers

Foreground scene preparation assigns one `spanLabelGlyphBudget` across all comparison graphs before
publishing immutable process rows. The default is
`DEFAULT_TRACE_SPAN_LABEL_GLYPH_BUDGET` (2,500,000 glyphs); the explicit
`UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET` sentinel retains every eligible label. Expanded rows
share the budget in stable graph and process order, while collapsed or empty rows receive zero.

`TraceProcessLayer` samples each row's existing span refs evenly before either text implementation
can expand glyph attributes. Sampling retains original binary-row indices so positioning, clipping,
and picking still refer to the canonical span geometry. Labels are capped by Unicode code points;
the optional FastText path caps borrowed UTF-8 bytes at the same code-point boundary. Masked Arrow
sources are iterated sequentially for both labels and transient search highlighting, avoiding
quadratic random-access mask scans.

Stock-compatible text layers defer font-atlas creation until they are both visible and nonempty.
When ordinary same-process or cross-process arrows are hidden, prepared scenes skip the
corresponding source traversal and binary attributes; rank layers do not mount hidden ordinary
dependency sublayers. Explicitly selected arrows continue to use their separate bounded overlays.

Foreground scenes similarly own one `collapsedActivityData` payload for all collapsed process
rows. It includes double-precision positions, signed sizes for both growth directions, colors,
bounds, and an instance-to-process mapping. The renderer reads that immutable payload through
one layer, so patterned overviews have one pair of deck.gl pattern textures per graph instead
of one pair per process. Highlight fading changes a constant opacity value, not the geometry.
The separate minimap summary retains its own compact-band layout.

`buildTracePreparedGraphScenes` always sets `collapsedActivityData` (to `null` when empty).
Custom scene builders can use `buildTraceDeckBinaryCollapsedActivityData` at their preparation
boundary. Legacy hand-built scenes that omit the field retain their per-process interval path;
they should adopt the shared payload when rendering many collapsed rows.
Preparation also marks whether each growth direction is safe to batch. Upward bars or custom
layouts that can overlap earlier process rows retain interleaved per-process drawing and picking
order instead of entering the shared path.

## Typical rendering flow

The common flow is:

1. A loader or source adapter normalizes raw data into parser-local chunks.
2. Finalization publishes canonical Arrow chunks in an immutable `TraceDataset`.
3. One `TraceViewSnapshot` owns text/source visibility masks; `TraceGraph` provides narrow query access.
4. Layout code produces a `TraceLayout` from the graph, current settings, and collapse state.
5. Render-data builders derive foreground scenes, overview scenes, and path inputs from runtime
   trace state, `TraceLayout`, current path/highlight state, and UI settings.
6. `layers` builds deck.gl layers from those explicit render inputs and current UI state.
7. A higher-level integration surface such as traces.gl handles React wiring, callbacks, and widget composition.

This is why `layers` should document renderer assumptions and composition patterns, but not redefine the trace model itself.

## Renderer assumptions

The renderer assumes:

- numeric refs are stable within the dataset snapshot
- timing fields are already normalized to the expected units
- prepared binary inputs already contain the geometry needed by the hot render path
- dependency rows keep canonical endpoints; filtered rendering drops edges with hidden endpoints
- filtering and collapse semantics have already been expressed through the active graph and layout inputs
- exact runtime identity uses `SpanRef` and visible dependency refs where available; block and dependency IDs are compatibility fallbacks

If those assumptions are violated, rendering code becomes format-aware or starts reconstructing graph semantics on the fly, which is the wrong abstraction boundary.

## Controllers and layer composition

`layers` owns the deck-facing pieces that sit below traces.gl:

- layer builders
- controllers such as `DeckTraceGraphController` and `ImperativeDeckController`
- widgets such as the OmniBox, settings, shortcuts, and toast overlays
- helper managers for keyboard shortcuts, settings state, and toasts

Those surfaces are reusable because they operate on normalized graphs and layouts.

The distinction is intentional:

- `DeckTraceGraphController` is the local viewport/math helper that computes view-state updates.
- `ImperativeDeckController` is the higher-level command facade used by shortcuts and app-driven
  navigation to talk to the currently mounted graph.

`DeckTraceGraph` itself belongs in traces.gl because it is the React wrapper that assembles those pieces into an application-ready trace view.

## What should stay in `trace-graph`

Keep these in `trace-graph` docs and APIs:

- the canonical `JSONTrace` type
- object and ID families
- layout contracts such as `TraceLayout`
- filtering and collapse semantics
- loader and format documentation

If a page is primarily describing the normalized data model, it belongs there.

## What should stay in `layers`

Keep these in `layers` docs and APIs:

- deck-layer composition
- controller behavior
- widget APIs
- helper managers
- renderer-specific integration guidance

If a page is primarily about how the renderer consumes the shared model, it belongs here.

## Common mistakes

- Re-documenting `JSONTrace` shapes in `layers` docs. That drifts quickly and creates conflicting sources of truth.
- Treating `DeckTraceGraph` as a `layers` export. It is a traces.gl component that uses this package.
- Putting source-format semantics into deck layers. Source-specific translation belongs before `buildJSONTrace(...)`.
- Reconstructing graph-level facts from render state when the normalized graph already provides them.

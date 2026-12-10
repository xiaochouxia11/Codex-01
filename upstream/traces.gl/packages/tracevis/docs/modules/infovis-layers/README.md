# infovis-layers

`traces.gl/infovis-layers` exposes the visualization helpers used by the trace renderer. It reuses
published deck.gl-community implementations where compatibility has been verified; remaining
helpers and trace-specific adaptations stay local.

## Upstream reuse

These implementations come directly from the public `@deck.gl-community/infovis-layers` 9.4.0
entrypoint, without private deep imports or copied implementation bodies:

| Area                       | Upstream implementation                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| View layout                | `ViewLayoutItem`, `buildViewsFromViewLayout`, and their types                              |
| Bounds and view state      | Padded bounds, viewport bounds, bounds filters, `mergeViewStates`, and `validateViewState` |
| View filtering and fitting | `makeLayerFilter`, `fitBoundsOrthographic`, and `getBoundsOrthographic`                    |
| Font atlas                 | Atlas builders, `FastTextFontAtlasManager`, settings, and types                            |

Thin forwarding modules preserve existing import paths. The layout compiler and `ViewLayoutItem`
share upstream identity, including when applications pass layout nodes created upstream. These
layout, bounds and font-atlas forwards preserve their existing public exports; internal-only
helpers are not added to the public barrel.

The filter wrapper preserves the existing policy that unconfigured views are hidden and snapshots
configured view IDs when the filter is created. The fitting wrapper preserves the existing
`{target, zoomX, zoomY}` result shape; the inverse bounds helper is a direct re-export.

The BlockLayer compatibility subclass, FastText glyph layout/UTF-8 handling, and time formatting
still have local behavior that must be preserved before further reuse. The unused, unexported DOT
parser is no longer shipped.

## Procedural fill patterns

`FillStyleExtension` and its public configuration types are direct re-exports from
`@deck.gl/extensions` 9.4. No local fill-pattern shaders remain.

The pre-release `FillPattern`, `FillPatternExtension`, `FillPatternExtensionOptions` and
`FillPatternExtensionProps` exports have been removed without compatibility aliases. Replace the
integer pattern selection with a named `ProceduralPatternMapping`, and replace
`getFillPatternSize` with dimensions in the pattern definition plus `getFillPatternScale` when
needed. Enable procedural rendering with `new FillStyleExtension({ proceduralPattern: true })`.

For example, these props and extensions configure the collapsed-overview hatch on a fill-rendering
layer:

```ts
import {
  FillStyleExtension,
  type FillStyleExtensionProps,
  type ProceduralPatternMapping,
} from 'traces.gl/infovis-layers';

const fillPatternMapping: ProceduralPatternMapping = {
  collapsedActivity: {
    type: 'hatch',
    angle: 45,
    strokeWidth: 3 / Math.SQRT2,
    gap: 3 / Math.SQRT2,
  },
};
const getFillPattern = () => 'collapsedActivity';
const extensions = [new FillStyleExtension({ proceduralPattern: true })];
const fillProps: FillStyleExtensionProps = {
  fillPatternMapping,
  fillPatternSizeUnits: 'pixels',
  getFillPattern,
  getFillPatternScale: 1,
};
```

Keep the mapping, accessor and extension references stable across pan and zoom updates. The
`FillStyleExtensionOptions` type describes constructor options; `HatchPatternConfig`,
`CrossHatchPatternConfig`, `DotPatternConfig` and `ProceduralPatternConfig` describe the supported
pattern definitions.

Procedural means the shader generates the pattern, not that it is texture-free: deck.gl 9.4
stores the pattern parameters in a small GPU data texture and also creates a fallback texture
for each host layer. Engine-prepared foreground scenes therefore draw their collapsed activity
in one shared layer per graph, rather than mounting the extension separately for every process.
Upward or custom overlapping layouts retain per-process layers when batching would change drawing
or picking order.
Expanded, empty, and disabled activity summaries do not mount that layer. No texture cache or
local pattern shader is involved.

This preserves the collapsed-overview hatch's nominal direction and spacing, not pixel-identical
legacy rendering. The old shader measured diagonal stripes in a per-block coordinate system;
upstream uses common-space alignment, zoom-aware pixel sizing and its own antialiasing. Pattern
phase, edge smoothing and zoom transitions can therefore differ. The square-root conversion above
accounts for the old diagonal stripe measure. See the pinned public
[extension](https://github.com/visgl/deck.gl/blob/5eded84b438eef83387dc6579c51670389053602/modules/extensions/src/fill-style/fill-style-extension.ts)
and [pattern definitions](https://github.com/visgl/deck.gl/blob/5eded84b438eef83387dc6579c51670389053602/modules/extensions/src/fill-style/procedural-pattern.ts)
for the supported API.

## Fast Text Layer

`FastTextLayer` is a lightweight SDF text layer for dense, single-line labels. It keeps only the small surface traces.gl span labels need, expands source rows into packed glyph typed arrays, and renders them through one instanced layer instead of allocating per-character objects through `TextLayer` and `MultiIconLayer`.

traces.gl span labels still use stock deck.gl `TextLayer` by default. Applications can opt into
`FastTextLayer` with `TraceVisSettings.enableFastTextLayer` while the fast path remains
experimental.

The retained implementation follows the public deck.gl-community WebGL baseline: a generated
glyph vertex record stores signed 16-bit glyph offsets, unsigned 16-bit atlas frames, a signed
16-bit clip rectangle, and 8-bit RGBA text color. Its font atlas is imported from the published
community package; glyph layout and dictionary-aware UTF-8 handling remain local. This reuse does
not change the viewer's rendering backend.

The layer is intentionally narrower than stock `TextLayer`: it supports generated SDF atlas text by default, optional bitmap atlases through `fontSettings: {sdf: false}`, per-row 2D positioning, per-row 16-bit clip rectangles, per-row color, layer-wide size, layer-wide pixel offset, layer-wide text anchor and baseline, and content clipping/cutoff/alignment. It does not implement picking, rotation, per-row size, per-row pixel offset, backgrounds, word wrapping, or SDF outlines. Use stock `TextLayer` for those richer text layout features and for small label sets where `TextLayer` setup cost is not material.

```ts
const labels = new FastTextLayer({
  id: 'labels',
  data,
  getText: (row) => row.label,
  getPosition: (row) => [row.x, row.y],
  getColor: (row) => row.color,
  size: 12,
  textAnchor: 'start',
  getClipRect: (row) => [0, -1, row.width, 2],
  characterSet: 'auto',
});
```

## View Layout

The view layout helpers build stable deck.gl view arrays from a declarative layout tree. They are generic deck.gl utilities for applications that need multiple coordinated views without hand-computing every view rectangle in component render code.

## API

The compatibility modules are split by responsibility:

- `view-layout-item.ts` re-exports the authored layout tree API, centered on `ViewLayoutItem` and its
  discriminated prop types.
- `build-views-from-view-layout.ts` re-exports the compiler that produces concrete deck.gl views for
  the current canvas size.

`ViewLayoutItem` wraps one discriminated layout node:

- `row`: lays out children left to right.
- `column`: lays out children top to bottom.
- `overlay`: gives each child the same parent rectangle, so views can draw over one another.
- `view`: wraps a raw deck.gl `View`.
- `spacer`: reserves empty fixed or flexible space.

`buildViewsFromViewLayout` compiles a `ViewLayoutItem` tree into:

- `views`: concrete deck.gl views with numeric `x`, `y`, `width`, and `height`.
- `rectsById`: resolved rectangles keyed by deck view id.

`width`, `height`, `x`, and `y` accept either numbers or deck-style CSS length strings such as percentages and `calc(...)`. The compiler resolves those strings against the parent rectangle before passing numeric bounds to deck.gl.

## Example

```ts
const layout = new ViewLayoutItem({
  type: 'column',
  children: [
    new ViewLayoutItem({
      type: 'view',
      height: 48,
      view: new OrthographicView({ id: 'header', controller: false }),
    }),
    new ViewLayoutItem({
      type: 'row',
      children: [
        new ViewLayoutItem({
          type: 'view',
          width: 160,
          view: new OrthographicView({ id: 'sidebar', controller: false }),
        }),
        new OrthographicView({ id: 'main', controller: true }),
      ],
    }),
  ],
});

const { views, rectsById } = buildViewsFromViewLayout({
  layout,
  width,
  height,
});
```

## View Reuse

Pass the previous `CompiledDeckViews` result back to `buildViewsFromViewLayout` when a caller needs structural view reuse across renders. A previous view is reused when its id and resolved layout props match the next compilation. This keeps React/deck render paths from allocating shallowly new view objects when layout inputs are unchanged.

## Package Boundary

The upstream layout compiler does not know about domain data, application state, React, or any host
framework. Application-specific code should build a `ViewLayoutItem` tree outside the compiler,
then call `buildViewsFromViewLayout` with the current canvas size. traces.gl owns that composition,
while deck.gl-community owns the generic compiler.

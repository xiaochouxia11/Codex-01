---
title: Examples
---

The examples are adapted from the trace-layer documentation and reference application developed in
the deck.gl-community ecosystem. They now build directly against the standalone `traces.gl` package.

## Standalone viewer

The [interactive demo](/demo) is the most complete example. It includes:

- Local Chrome Trace upload and drag-and-drop loading.
- Built-in synthetic and custom-layout examples.
- Lazy public Chrome DevTools examples ranging from GPU and network captures to 99–135 MB JSON
  traces.
- Process and track management.
- Span inspection, filtering, search, detailed two-trace comparison, and synchronized small
  multiples for three to eight traces.
- Bounded, read-only local SQL over curated Arrow span and dependency tables.

Open **traces.gl feature demos** in the sidebar to launch a complete, ready-made workflow with one
click. These are capability demos rather than additional datasets; traces.gl chooses the supporting
sample traces automatically:

- **Compare two traces** demonstrates baseline/candidate alignment, linked selection, and deltas.
- **Navigate small multiples** demonstrates synchronized navigation across three independent
  viewers.
- **Query trace data with SQL** opens the browser-local analysis panel for bounded, read-only span
  and dependency queries.

Each feature card identifies its automatically selected demo data in secondary text. The separate
**Sample traces** section remains available for building a custom one- to eight-trace workspace.

[Open a ready-made three-trace small-multiples workspace](../demo?trace=simple-synthetic-chrome-trace&trace=manual-layout-trace&trace=chrome-devtools-threejs-gpu&theme=dark).
The live docs route restores the selected fixtures from repeated `trace=` parameters and keeps the
viewer inside the normal documentation shell.

Its source lives in [`apps/demo`](https://github.com/openai/traces.gl/tree/master/apps/demo).

Expand **Analysis** in the demo sidebar to run the live DuckDB-WASM example. Queries stay in the
browser and return bounded JSON-only results; see [Local SQL analysis](./local-sql.md).

## Live incremental trace

The [live streaming example](/live) generates a two-process Chrome Trace pipeline directly in the
browser. New spans and flow dependencies arrive every 650 ms as delta chunks while one persistent
`TraceEngine` remains mounted. Pause the stream, select a span, reorder or hide tracks, and resume
to see interaction state survive later graph generations.

The example uses `createChromeTraceIncrementalParser`, `TraceStreamSession`,
`createTraceStreamEngineController`, and `EmbeddedTraceViewer` together. It performs no network
requests, retains no raw Chrome event history, and uses the same WebGL renderer as the full demo.
Its intentionally small row and publication limits make graceful degradation observable in under a
minute: the budget badge reports exact omissions while the latest retained graph stays usable.

### Shareable viewer URLs

The standalone viewer keeps a versioned investigation bookmark in compact, named URL parameters.
Reloading or sharing that URL restores span selection and focus, the visible time window, query
filters, track arrangement, the span inspector, and key display preferences after trace preparation
finishes. Other query parameters are preserved. Use **Copy link** in the action bar to capture the
current state.

- Repeat `trace=<example-id>` to load up to eight examples. One or two use detailed
  primary/comparison mode; three or more use synchronized small multiples in URL order.
- `bookmark=1` identifies the readable version-one URL contract; repeated `span`, `trackOrder`,
  `hiddenTrack`, and `filter` values retain bounded investigation state while scalar settings omit
  defaults.
- Legacy `span`, `process`, `focus`, `inspector`, `theme`, `minDurationMs`, `trackOrder`, and
  `hiddenTrack` links remain readable. Earlier base64url and percent-encoded JSON `view` links also
  remain readable but are no longer emitted.

The bookmark is capped at 16 KiB, with independent limits for selections, queries, and tracks.
Unknown ids are ignored, and omitted processes retain their source-relative order, so stale links
remain safe as a trace evolves. See [Investigation bookmarks](./investigation-bookmarks.md) for the
complete contract and security boundary.

For example,
`/demo?trace=manual-layout-trace&span=manual-layout-render&process=0&focus=1&theme=dark` loads the
authored layout example, restores its Render span, and enters focus mode when it is ready. Uploaded
local files are intentionally not persisted because a reload cannot reacquire browser-local file
data.

## Embedded viewer

Use `EmbeddedTraceViewer` when the host application only needs to provide a `TraceGraph`. It owns
the `TraceEngine` lifecycle while allowing the application to react to bounded viewer state.

[Read the embedded viewer guide](/reference/modules/trace-layers/react/embedded-viewer).

## Custom application shell

Use `DeckTraceGraph` when your application already owns panels, settings, and trace-selection state.
The standalone demo follows this model and is designed to remain a readable reference rather than a
minimal toy.

[Read the complete application example](/reference/modules/trace-layers/react/example-application).

## Public fixture catalog

The demo catalog includes four commit-pinned Chrome DevTools fixtures. Select one to download,
decompress, validate, and prepare it entirely in the browser. The largest sources are never fetched
until selected.

[See large-trace guidance](./large-traces.md).

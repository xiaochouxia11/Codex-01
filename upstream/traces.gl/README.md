# traces.gl

traces.gl is a TypeScript library for building high-performance, customizable trace viewers with
deck.gl. It provides normalized trace ingestion, Arrow-backed runtime data, layout and filtering,
deck.gl rendering layers, and reusable React viewer components.

This repository is private while the initial open-source release candidate is prepared and
reviewed. The intended first release is the unscoped [`traces.gl`](https://www.npmjs.com/package/traces.gl)
package.

The package and public-facing brand use `traces.gl`. Stable implementation identifiers, WebMCP
tool names, and the existing Codex plugin and skill ids keep their `tracevis` prefix in this
release so integrations do not need a simultaneous protocol migration.

## Load a trace

```ts
import { loadTrace } from 'traces.gl/trace-layers/trace';

const traceGraph = await loadTrace(file);
```

Browser files, parsed Chrome trace JSON, JSON text, and UTF-8 buffers are accepted directly. Pass
`{ name, signal }` for an optional display name or cancellation.

## Repository layout

- `packages/tracevis` — the reusable library, tests, and API documentation.
- `apps/demo` — a standalone drag-and-drop Chrome Trace viewer and reference application.
- `apps/website` — the Docusaurus documentation site and landing page.
- `plugins/tracevis-webmcp` — a skill-only Codex plugin for the browser integration.
- `docs/webmcp.md` — the public WebMCP contract, setup, and security boundary.
- `docs/local-sql.md` — bounded browser-local SQL tables, API, and security contract.
- `ROADMAP.md` — planned shared viewer and track-management capabilities.

## Codex WebMCP

traces.gl includes a first-class Codex integration for browser hosts that expose WebMCP. The demo
registers two bounded tools that let Codex inspect and control the currently loaded trace without
exposing raw trace payloads, credentials, browser storage, or arbitrary page evaluation. Tool
discovery remains stable before and between trace loads. Bounded causal commands can traverse
cycle-safe dependency neighborhoods, summarize latency, and return a duration-plus-wait
critical-path candidate without exposing graph-runtime references or arbitrary trace attributes.
Comparison-enabled viewers can add a bounded, read-only regression summary through the same
automation registry without teaching the browser transport about comparison controllers.
The tools are a thin transport over the reusable `traces.gl/automation` facade, so browser hosts,
custom viewers, and downstream applications can compose the same command registry without putting
application policy in the WebMCP adapter.

See [`docs/webmcp.md`](./docs/webmcp.md) for the tool contract, library integration, Codex plugin,
investigation recipes, repeatable golden interactions, local development workflow, and security
properties.

## LLM-ready span inspector

The reusable span inspector actions can navigate or focus the selected span, open it in Span Tree,
copy bounded structured JSON, or copy an evidence-oriented investigation prompt. Context is limited
to the selected span and at most 16 immediate dependencies in each direction; attributes are
sanitized to JSON and the serialized context is capped at 64 KiB. See the
[span inspector guide](./apps/website/docs/span-inspector.md) for integration and privacy details.

## Investigation bookmarks

The public trace API also exposes a strict versioned bookmark contract for portable viewer state.
It captures bounded selection/focus, viewport, query filters, track arrangement, and allowlisted
presentation settings without trace acquisition or raw trace data. The demo's **Copy link** action
stores that bookmark in the URL. See the
[investigation bookmark guide](./apps/website/docs/investigation-bookmarks.md).

For multi-trace workspaces, the public trace API adds a strict 64 KiB investigation bundle. A
bundle composes the primary bookmark with up to eight ordered trace slots and optional two-trace
alignment. Source references are inert host-resolved `{namespace, key}` identities—not URLs or file
instructions—and the demo resolves only allowlisted public examples. Use **Export** and **Import**
in the demo toolbar, or read the
[investigation bundle guide](./apps/website/docs/investigation-bundles.md).

## Trace comparison

`TraceComparisonController` promotes the two-graph renderer into a reusable comparison contract.
It owns stable primary/comparison roles, one- or two-anchor alignment, exact stable-id or explicit
adapter selection links, synchronized navigation, and immutable snapshots in both trace clocks.
Host-defined adapters can resolve exact semantic keys and build bounded span-count, duration, and
dependency deltas without retaining a trace-sized match index. Exact caller-supplied pairs can
also drive themeable GPU overlays and a reusable scalar-only inspector comparison without scanning
graphs from React or deck.gl render paths. The optional automation provider exposes bounded
candidate-minus-baseline metrics, adapter semantics, and explicit scan/group completeness to Codex
without graph-local refs or raw rows. See the
[comparison guide](./apps/website/docs/comparison.md).

## Viewer extensions

Applications can register typed custom tracks, themed deck.gl underlays or overlays, and
selected-span inspector tabs against one immutable prepared-data generation. The registry validates
namespaced ids, omits layers linked to hidden custom tracks, and gives inspector extensions only a
canonical span reference rather than the raw trace graph. See the
[viewer extension guide](./apps/website/docs/extensions.md) and the working midpoint-guide example
in the standalone demo.

## Hierarchical tracks and saved arrangements

Applications can define fixed groups of processes, devices, threads, or custom extension tracks.
traces.gl prepares a canonical parent-first tree, moves complete group subtrees only among siblings,
and publishes controlled visibility and collapse changes without altering stable identities or
Arrow-backed trace data. Strict versioned saved arrangements carry only bounded stable-id order,
visibility, and collapse state; hosts own storage and source acquisition. The reusable preset
selector and the demo's guide presets show the full workflow. See the
[track arrangement guide](./apps/website/docs/track-arrangements.md).

## Large-trace loading

`loadChromeTraceInWorker(...)` and `installChromeTraceWorkerHost(...)` provide cancellable browser
preparation for large Chrome Trace payloads. Parsing runs in bounded source batches in a fresh
module worker, reports byte and event progress, accepts a deterministic 160 MiB default input
limit, and builds both canonical Arrow-backed trace chunks and graph-global cross-process
dependencies off the UI thread. Their buffers transfer directly to the page instead of
structured-cloning span/dependency objects or rebuilding Arrow tables on the main thread. The
worker is terminated after success, failure, or cancellation. The standalone demo uses this path
for both remote examples and uploaded files; see the
[large-trace guide](./apps/website/docs/large-traces.md) for integration and ownership details.

## Live trace streaming

`TraceStreamSession` publishes immutable Arrow-backed graph generations while one mounted engine
preserves interaction state. The incremental Chrome Trace parser emits true deltas without keeping
raw source history. Both owners apply finite configurable budgets: over-budget new rows degrade
deterministically, existing-row upserts continue, the latest good snapshot survives publication
saturation, and fixed-size diagnostics expose exact retained and omitted counts. See the
[streaming contract](./packages/tracevis/docs/modules/trace-layers/trace/api-reference/trace-stream-session.md)
and [live-example guide](./apps/website/docs/examples.md#live-incremental-trace).

## Small multiples

For broader visual scanning, `TraceSmallMultiplesViewer` composes three to eight independently
prepared engines in a responsive grid and synchronizes their visible windows by trace start,
normalized bounds, or absolute time. The coordinator retains only bounded trace metadata and
mounted controller references; it never combines graphs or scans trace rows. See the
[small-multiples guide](./packages/tracevis/docs/modules/trace-layers/react/small-multiples.md).

## Local SQL analysis

`TraceSqlController` projects each immutable loaded dataset into curated Arrow `spans` and
`dependencies` tables and returns bounded, JSON-only results from a host-supplied local executor.
The reference demo runs DuckDB-WASM in an isolated worker with external access and extension
loading disabled. `TraceSqlPanel` provides a themeable SELECT-only editor and navigable result
table. See the [local SQL contract and security guide](./docs/local-sql.md) and the
[live example](./apps/website/docs/local-sql.md).

## Development

Requirements: Node.js 22 and npm 10 or newer.

```bash
npm install
npm run types
npm test
npm run build
```

Run the standalone demo with:

```bash
npm run dev --workspace tracevis-demo
```

Run the documentation website with:

```bash
npm run dev:website
```

The production build publishes the website and standalone demo as one static artifact, with the
viewer available under `/demo/`.

## Release status

The repository is not yet approved for publication. Before making it public, complete the items in
[`OSS_READINESS.md`](./OSS_READINESS.md), freeze an exact release-candidate commit, and obtain the
required Legal/IP and Product Security approvals.

## License

MIT. The release candidate and third-party notices remain subject to release review before
publication.

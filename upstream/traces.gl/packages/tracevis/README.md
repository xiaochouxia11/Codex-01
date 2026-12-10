# traces.gl

Reusable trace ingestion, layout, deck.gl rendering, and React viewer components.

The published package name is `traces.gl`. Stable TypeScript symbol names and WebMCP tool ids
retain their existing `TraceVis`/`tracevis` prefixes for compatibility.

```bash
npm install traces.gl
```

```ts
import { loadTrace } from 'traces.gl/trace-layers/trace';
import { DeckTraceGraph } from 'traces.gl/trace-layers/react';
import { createEmbeddedTraceAutomationFacade } from 'traces.gl/automation';
import { installTracevisWebMcp } from 'traces.gl/webmcp';
import 'traces.gl/styles.css';

const traceGraph = await loadTrace(file);
```

`loadTrace` turns a Chrome trace file, parsed JSON, JSON text, or UTF-8 bytes into a ready
`TraceGraph`. Pass `{ name, signal }` to customize its name or cancel loading; no adapter or manual
chunk construction is required.

The `traces.gl/automation` entry point owns the reusable, schema-validated facade for bounded
snapshots and viewer commands. The optional `traces.gl/webmcp` entry point is a browser transport
over that facade. See the repository's
[WebMCP guide](https://github.com/openai/traces.gl/blob/master/docs/webmcp.md) for the supported
commands, React controller hook, host extension pattern, bounded dependency/critical-path queries,
bounded comparison summaries, and security contract.

`TraceSqlController` and `TraceSqlPanel` support bounded, read-only local analysis over curated
Arrow span and dependency tables. The executor is application-owned, so the core package does not
pull in DuckDB or a remote data service. See the repository's
[local SQL contract](https://github.com/openai/traces.gl/blob/master/docs/local-sql.md).

`TraceSpanInspectorActions` adds portable selected-span navigation, focus, Span Tree, bounded JSON
copy, and investigation-prompt copy actions. The underlying `buildTraceSpanContext` contract is
JSON-only, immediate-dependency-only, and capped at 64 KiB. See the repository's
[span inspector guide](https://github.com/openai/traces.gl/blob/master/apps/website/docs/span-inspector.md).

`createTraceViewerExtension(...)` binds custom tracks, themed deck.gl layers, and inspector tabs to
immutable caller-prepared data. Pass the validated registry through
`DeckTraceGraphReactConfig.extensionRegistry`; see the
[viewer extension guide](https://github.com/openai/traces.gl/blob/master/apps/website/docs/extensions.md).

The package is currently preparing its first public `0.1.0` release. See the repository README and
the documentation under `docs/` for the current API map.

For large Chrome Trace files, `loadChromeTraceInWorker(...)` builds Arrow-backed chunks in a fresh
cancellable module worker, prepares graph-global cross-process Arrow dependencies in that same
worker, transfers their buffers without cloning span/dependency objects, and provides byte/event
progress plus a 160 MiB default input bound. See the
[Chrome trace loader guide](https://github.com/openai/traces.gl/blob/master/packages/tracevis/docs/modules/trace-layers/trace/loaders/chrome-trace-loader.md)
for the worker entry and buffer-transfer contract.

## Licenses and attribution

The package ships [third-party notices](https://github.com/openai/traces.gl/blob/master/THIRD_PARTY_NOTICES.md), the workspace
dependency-license inventory, fixture provenance, and selected retained license texts under
`dist/notices/`. Their original relative paths are preserved. The inventory includes build and
development dependencies and does not imply that every listed package is bundled. See the
[retained-text scope](https://github.com/openai/traces.gl/blob/master/third-party/README.md) for coverage and remaining review work.

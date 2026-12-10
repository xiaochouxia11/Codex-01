---
title: Working with large traces
---

traces.gl is intended for traces that are too large for DOM-based timeline renderers. Large files
still require deliberate loading behavior: download and decompression should be lazy, progress
should be visible, and applications should avoid retaining duplicate decoded payloads.

## Public example sources

The demo exposes four fixtures from the Chrome DevTools Performance Panel test repository:

| Fixture                                                                                                                                                                                                | What it demonstrates                         | Download   | JSON        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- | ---------- | ----------- |
| [`threejs-gpu.json.gz`](https://raw.githubusercontent.com/ChromeDevTools/devtools-frontend/cf5c715e767d1f153dec32047921c4c69e537a29/front_end/panels/timeline/fixtures/traces/threejs-gpu.json.gz)     | Three.js browser, renderer, and GPU activity | 2,253,077  | 4,214,175   |
| [`many-requests.json.gz`](https://raw.githubusercontent.com/ChromeDevTools/devtools-frontend/cf5c715e767d1f153dec32047921c4c69e537a29/front_end/panels/timeline/fixtures/traces/many-requests.json.gz) | Dense network and renderer activity          | 804,834    | 9,121,031   |
| [`forced-reflow.json.gz`](https://raw.githubusercontent.com/ChromeDevTools/devtools-frontend/cf5c715e767d1f153dec32047921c4c69e537a29/front_end/panels/timeline/fixtures/traces/forced-reflow.json.gz) | Expensive synchronous layout work            | 10,414,670 | 98,963,100  |
| [`yahoo-news.json.gz`](https://raw.githubusercontent.com/ChromeDevTools/devtools-frontend/cf5c715e767d1f153dec32047921c4c69e537a29/front_end/panels/timeline/fixtures/traces/yahoo-news.json.gz)       | Real-world multi-process page load           | 16,950,731 | 134,763,858 |

Sizes are bytes before and after decompression. All URLs are pinned to immutable source revision
[`cf5c715`](https://github.com/ChromeDevTools/devtools-frontend/commit/cf5c715e767d1f153dec32047921c4c69e537a29),
so the demo inputs cannot change silently.

The fixtures are part of the BSD-3-Clause Chrome DevTools repository. traces.gl links to the upstream
files rather than redistributing them; applications that redistribute a fixture should retain the
relevant attribution and perform their own content review.

## Browser-side decompression

Raw GitHub serves each fixture as a gzip file rather than applying HTTP content decompression. Modern
browsers can decode it with `DecompressionStream`:

```ts
const response = await fetch(traceUrl);
if (!response.ok || !response.body) {
  throw new Error(`Trace download failed: ${response.status}`);
}

const decompressed = response.body.pipeThrough(new DecompressionStream('gzip'));
const traceBytes = await new Response(decompressed).arrayBuffer();
```

traces.gl starts this work only after an explicit selection, omits credentials and referrer data,
accepts only commit-pinned raw GitHub sources, and caps compressed and decompressed input at 32 MiB
and 160 MiB respectively. A 135 MB JSON string and its parsed object graph can still consume several
times the source size while parsing.

## Cancellable worker preparation

The standalone demo sends the decompressed `ArrayBuffer` to a fresh module worker instead of
parsing it on the browser's UI thread. The worker tokenizes JSON in 1 MiB source batches and reports
processed bytes plus complete event counts before normalizing processes, tracks, spans, and
dependencies. Canonical Arrow span, sidecar, and same-process dependency chunks are built inside
the worker together with the graph-global cross-process dependency table. Their backing buffers
are transferred to the page, which hydrates lightweight Arrow wrappers instead of
structured-cloning every span or cross-process dependency and rebuilding complete tables on the
UI thread. The viewer shows those phases and provides **Cancel** while work is active.

Cancellation aborts an in-flight download or stream read and terminates an active parse worker.
Remote example buffers are transferred to the worker to avoid a second page-owned copy. Uploaded
buffers are cloned instead so deselecting and reselecting the same local file can load it again.
Workers terminate after every success, failure, or cancellation.

The reusable chunk transport preserves process ownership, source dependency tables, sparse
cross-process endpoints, and column-packed row windows. It deduplicates shared transfer buffers,
avoids copying independently owned Arrow builder padding of 64 bytes or less, and intentionally
excludes source-owned publication data from the transport envelope. Static runtimes retain the
worker-built cross-process Arrow table directly; compatibility object arrays remain available on
demand for older consumers but are never materialized by the demo's normal loading path.

Custom applications can use `loadChromeTraceInWorker(...)` and
`installChromeTraceWorkerHost(...)` from `traces.gl/trace-layers/trace`. See the
[Chrome trace worker integration guide](/reference/modules/trace-layers/trace/loaders/chrome-trace-loader#browser-worker-loading)
for the worker entry, progress fields, cancellation, transfer semantics, and the 160 MiB default
input bound.

Worker preparation publishes the complete prepared graph once. Live partial graphs and stable
incremental engine generations are intentionally a separate streaming feature.

## Canonical chunk and hover-summary ownership

Chunk finalization binds Arrow row counts and span-identity vectors once per chunk. Chrome and
PyTorch traces usually have no external span identities or cross-chunk source dependencies; those
chunks keep empty optional identity indexes instead of allocating two span-sized JavaScript arrays.
Their actual row counts and unfinished primary or secondary timing state remain available through
immutable finalized chunk metadata.

Process and thread hover cards also consume summaries prepared by the trace engine. Canonical span
columns are borrowed once per process chunk, filtered rows are streamed in order, and only three
component winners are retained. When an existing scene is republished with authoritative
process-owner invalidations, unchanged process and thread summaries keep their exact previous
identity without scanning historical spans again.

## Live-stream budgets and graceful degradation

Live or replayed traces can outgrow memory even when raw source events are released. traces.gl
therefore applies finite policies at both retained-state owners:

- `TraceStreamSession` bounds normalized processes, threads, spans, dependencies, instants,
  counters, graph-global events, and immutable snapshot publications.
- `ChromeTraceIncrementalParser` separately bounds unmatched durations, completed flow-lookup
  intervals, active flow anchors, deferred flow edges, and owner metadata.

First-seen retained rows keep stable ids and ordering. When a row category fills, traces.gl omits new
rows in that category while continuing existing-row upserts and any other categories with room.
When the publication limit is reached, the latest good graph remains available and later chunks are
discarded. Fixed-size diagnostics report exact retained, dropped, and discarded counts without
keeping row samples.

[Open the live example](/live) to see deliberately small demonstration limits transition from
**Within budgets** to **Degraded** and finally **Snapshot limit** while the retained graph stays
interactive. Production hosts should configure limits for their own memory envelope; the public
defaults are safety ceilings, not target working-set sizes. See the
[streaming session contract](/reference/modules/trace-layers/trace/api-reference/trace-stream-session)
for defaults and policy semantics.

## Dense dependency budgets

Dependency arrows use an explicit render policy during prepared-scene construction. traces.gl first
applies keyword and minimum-wait filters, then retains an evenly spaced deterministic sample when a
single deck layer exceeds its configured bound. The default is 20,000 retained candidates per
layer and the public setting has a hard maximum of 100,000. The bound applies independently to each
same-process row and to the cross-process layer; it is not a graph-wide edge limit.

Optional exact aggregation runs over the bounded sample. It combines dependencies only when their
endpoints, wait mode, parent/submit flags, and direction semantics agree, and renders the aggregate
with a capped thicker line. This preserves meaningful differences while bounding retained refs,
binary attributes, and deck rendering work. Filtering still scans the visible source during a
prepared-state rebuild, so preparation remains linear in the supplied dependency count.

The prepared scene publishes input, matched, sampled, combined, rendered, and omitted counts. The
reusable **Arrows** controls consume those counts directly instead of traversing the trace graph.
Unknown or non-finite wait values remain visible at the default zero threshold and are rejected
when a positive minimum wait is requested.

## Scene-wide text and hidden-layer budgets

Span labels are bounded independently from the source span count. The default
`spanLabelGlyphBudget` is 2,500,000 glyphs shared across the complete foreground scene, including
every graph in a comparison. Expanded, nonempty process rows receive a small fair baseline and then
share the remaining budget according to their visible span counts; collapsed and empty rows receive
none.

Each row evenly samples its visible span refs before deck.gl constructs text attributes and caps
every retained label at 160 Unicode characters. Mask-filtered sources stream their existing Arrow
visibility masks once rather than repeatedly rescanning them. Lower the setting for a constrained
browser or set `UNLIMITED_TRACE_SPAN_LABEL_GLYPH_BUDGET` explicitly when every label is required:

```ts
import { DEFAULT_VIS_SETTINGS } from 'traces.gl/trace-layers/trace';

const settings = {
  ...DEFAULT_VIS_SETTINGS,
  spanLabelGlyphBudget: 250_000,
};
```

Hidden or empty text layers do not initialize font atlases. Turning off ordinary dependency arrows
also skips their graph scans, binary buffers, and deck layers while leaving explicitly selected
dependency overlays available. Hidden cross-process arrows likewise allocate no render buffers.

## Production recommendations

- Parse and normalize off the main UI path.
- Show separate download, decompression, and preparation states.
- Make active downloads and workers explicitly cancellable.
- Release decoded byte buffers and raw JSON after building runtime data.
- Keep remote examples commit-pinned and load them on demand.
- Treat third-party traces as untrusted input and never render trace-provided HTML.
- Surface prepared dependency counts whenever a render budget omits or combines arrows.
- Tune the shared span-label glyph budget to the actual browser and graphics-memory envelope.
- Surface stream budget state and exact dropped counts instead of silently truncating live data.

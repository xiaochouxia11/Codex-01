# Trace streaming sessions

`createTraceStreamSession` provides an additive live-ingestion surface that publishes immutable
`TraceDataset` and `TraceGraph` snapshots. It is exported from
`traces.gl/trace-layers/trace`.

## When to use it

Use a streaming session when a source emits normalized process/thread/span/dependency updates over
time and the consumer wants periodic immutable runtime snapshots. For descriptor/window loading,
use `TraceChunkStore` instead.

```text
TraceStreamChunk append/upsert operations
  -> TraceStreamSession mutable ingest state
  -> publishSnapshot()
  -> TraceStreamPublishedSnapshot
      - sequence
      - traceDataset
      - traceGraph
```

## API

```ts
const session = createTraceStreamSession({
  name: 'live trace',
  publishIntervalMs: 250,
  budget: {
    maxSpans: 500_000,
    maxDependencies: 500_000,
    maxPublishedSnapshots: 2_000,
  },
});

session.applyChunk({
  processUpserts,
  threadUpserts,
  appendSpans,
  appendSameProcessDependencies,
});

const unsubscribe = session.subscribe(({ traceDataset, traceGraph }) => {
  render(traceGraph);
});

session.publishSnapshot();
console.log(session.getDiagnostics());
session.close();
```

| Method                   | Use                                                                      |
| ------------------------ | ------------------------------------------------------------------------ |
| `applyChunk(chunk)`      | Apply normalized append/upsert operations and schedule publication.      |
| `publishSnapshot()`      | Flush dirty state immediately and return the current immutable snapshot. |
| `getPublishedSnapshot()` | Read the latest published snapshot without forcing a flush.              |
| `getDiagnostics()`       | Read bounded retained-row counters without exposing mutable trace data.  |
| `subscribe(listener)`    | Observe newly published snapshots; returns an unsubscribe function.      |
| `close()`                | Cancel scheduled publication and reject later mutation.                  |

`TraceStreamChunk` supports optional full replacement plus process/thread upserts, span
append/upsert operations, same-process and cross-process dependency updates, instants, counters,
and graph-global events.

## Finite session budgets

Every session has a finite `TraceStreamBudgetLimits` policy. The defaults retain at most 4,096
processes, 65,536 threads, 1,000,000 spans, 1,000,000 dependencies, 250,000 instants, 250,000
counters, 250,000 graph-global events, and 10,000 published snapshots. These are safety ceilings,
not a claim that every browser can render the maximum combination. Set lower limits for a known
application memory envelope.

Row limits are global to the session and deterministic: first-seen rows keep their stable order,
new rows beyond a category limit are omitted, and upserts to already retained ids continue to work.
A replacement snapshot is replayed through the same policy, so an oversized replacement retains
its stable prefix instead of bypassing the limits. Dependency limits combine same-process and
cross-process edges.

After `maxPublishedSnapshots`, the session preserves its latest good immutable snapshot and
discards later chunks without mutating retained state. A chunk containing only over-budget new rows
does not publish an identical generation or consume the snapshot budget.

`getDiagnostics()` and every `TraceStreamPublishedSnapshot.diagnostics` expose fixed-size scalar
state:

- `budgetState`: `within-budget`, `degraded`, or `snapshot-limit-reached`
- exact retained and dropped counts by row category
- discarded chunk and operation counts after publication saturation
- the resolved immutable limits, dirty state, and closed state

Diagnostics never expose raw trace rows and do not grow with the trace.

## Published boundary

Each `TraceStreamPublishedSnapshot` has a monotonic `sequence`, one immutable
`traceDataset`, and one `traceGraph` built from that dataset. Treat the published values as
immutable and replace the consumer's active graph when a newer sequence arrives.

## Persistent engine generations

`createTraceStreamEngineController` keeps one `TraceEngine` mounted while published stream graphs
advance. This is the recommended bridge for interactive viewers because selection, process
expansion, and other engine-owned interaction state can survive append generations.

```ts
const controller = createTraceStreamEngineController({
  session,
  getInputs: ({ streamSnapshot }) => ({
    traceGraph: streamSnapshot.traceGraph,
    traceStyle,
    paths: [],
    settings,
    defaultExpandProcess: true,
  }),
});

controller.subscribe(({ generation, streamSequence, engine }) => {
  render(engine, { generation, streamSequence });
});
```

The controller overrides the callback's `traceGraph` with the exact published graph. If the
callback omits `selectedSpanRefs`, the current engine-owned selection is rebound into the next
generation. `refresh()` reapplies host settings without incrementing the stream generation.
`getSnapshot()` remains referentially stable between notifications, and engine-owned interactions
publish fresh controller snapshots without advancing the graph generation. `close()` only detaches
the binding; the caller continues to own the session.

## Incremental Chrome Trace parsing

`createChromeTraceIncrementalParser` consumes event batches and emits normalized
`TraceStreamChunk` deltas. It does not retain raw events or previous output chunks. Its retained
state is limited to process/thread metadata, unmatched `B` events, the latest point for each flow,
deferred flow edges waiting for an enclosing span, and a fixed-size FIFO of compact span intervals
used to anchor later flows. When that interval limit is reached, diagnostics report evictions and a
flow point that arrives after its enclosing span was evicted can remain unresolved.

```ts
const parser = createChromeTraceIncrementalParser({
  displayTimeUnit: 'us',
  budget: {
    maxPendingBeginSpans: 25_000,
    maxRetainedSpanIntervals: 500_000,
  },
});

for await (const events of source) {
  parser.push(events);
  const chunk = parser.flush();
  if (chunk) session.applyChunk(chunk);
}
```

The higher-level `streamChromeTraceEventChunks`, `streamChromeTraceArrowChunks`, and
`streamChromeTraceFileChunks` helpers use this same delta parser. `B`/`E` duration pairs and flow
chains can cross source and publish boundaries. Process and row ordering remain first-seen stable.
The first non-metadata event establishes a stable live time origin, so large monotonic Chrome
timestamps stay renderable without shifting rows that were already published. Source-based span
ids retain their original millisecond timestamps.

For file streams, pass `displayTimeUnit` when the host knows it to begin publishing immediately.
Without an override, `streamChromeTraceFileChunks` waits until the file reveals its root
`displayTimeUnit`; Chrome Trace permits that field after `traceEvents`. If the field is absent, the
helper applies Chrome's default microsecond unit at end-of-file. Parsed event and Arrow streams can
always publish immediately because their host supplies the time-unit contract directly or accepts
the default.

The parser has a separate finite policy because its flow-resolution state is not owned by the
session. Defaults cap retained processes, threads, unmatched `B` durations, completed span
intervals, active flow anchors, and deferred flow edges. Completed-span correlation uses a bounded
FIFO index: after its configurable limit is reached, the oldest anchor is evicted while newer spans
remain available to resolve later flows. Other parser limits continue emitting safe visible rows
where possible, omit only over-budget retained state or derived flow edges, and increment exact
diagnostics. Dropped nested `B` events retain only a bounded per-thread depth counter so matching
`E` events cannot accidentally close an outer accepted duration.

The higher-level Chrome stream helpers accept the same partial policy as `parserBudget`.

[Open the live browser example](/live) to watch one engine consume new Chrome events while keeping
selection and track state interactive.

Related pages: [TraceChunkStore](./trace-chunk-store.md),
[TraceDataset and Arrow chunks](./arrow-trace.md), and [TraceGraph](./trace-graph.md).

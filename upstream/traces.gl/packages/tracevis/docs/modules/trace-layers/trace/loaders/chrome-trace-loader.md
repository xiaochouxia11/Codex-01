# Chrome trace loader

Parser for Chrome Trace JSON files.

| Loader        | Characteristic                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Entry points  | `parseChromeTrace`, `validateChromeTraceFile`, `maybeChromeTraceFile`                                                                            |
| Source format | JSON                                                                                                                                             |
| Media type    | `application/json`                                                                                                                               |
| Input shape   | Chrome Trace event file with `traceEvents`                                                                                                       |
| Output shape  | Normalized `ChromeTrace` object model                                                                                                            |
| Main use      | Convert Chrome Trace JSON into structured processes, threads, spans, instants, counters, and flows before further normalization into `JSONTrace` |

## Usage

```ts
import {
  maybeChromeTraceFile,
  parseChromeTrace,
  validateChromeTraceFile,
} from 'traces.gl/trace-layers/trace';

const json = JSON.parse(traceText);

if (!maybeChromeTraceFile(json)) {
  throw new Error('Not a Chrome trace file');
}

const validated = validateChromeTraceFile(json);
const chromeTrace = parseChromeTrace(validated);
```

Typical next step:

```ts
import { buildJSONTrace, buildTraceRanksFromChromeTrace } from 'traces.gl/trace-layers/trace';

const { ranks, crossProcessDependencies } = buildTraceRanksFromChromeTrace(chromeTrace);
const traceGraph = buildJSONTrace(ranks, crossProcessDependencies, { name: 'Chrome trace' });
```

## Browser worker loading

Large browser traces should be prepared outside the page's UI thread. traces.gl provides a strict
single-request worker protocol that parses Chrome Trace JSON in 1 MiB source batches, publishes
byte and event progress, normalizes the trace, and builds Arrow-backed chunks plus the graph-global
cross-process dependency table off the UI thread. The worker transfers all backing buffers
directly to the page instead of structured-cloning hundreds of thousands of span/dependency
objects and rebuilding Arrow tables on the main thread.

Create a module-worker entry owned by your application:

```ts title="chrome-trace-loader.worker.ts"
import {
  installChromeTraceWorkerHost,
  type ChromeTraceWorkerHostScope,
} from 'traces.gl/trace-layers/trace';

installChromeTraceWorkerHost(self as unknown as ChromeTraceWorkerHostScope);
```

Then load caller-selected bytes from the page:

```ts
import {
  createStaticTraceGraphRuntimeSource,
  loadChromeTraceInWorker,
} from 'traces.gl/trace-layers/trace';

const abortController = new AbortController();
const result = await loadChromeTraceInWorker(traceBytes, {
  createWorker: () =>
    new Worker(new URL('./chrome-trace-loader.worker.ts', import.meta.url), {
      type: 'module',
      name: 'tracevis-chrome-trace-loader',
    }),
  signal: abortController.signal,
  transferInput: true,
  onProgress: ({ phase, processedBytes, totalBytes, parsedEvents }) => {
    console.log({ phase, processedBytes, totalBytes, parsedEvents });
  },
});

// Keep modern workers columnar while preserving cross-process arrows from older workers.
const runtimeSource = createStaticTraceGraphRuntimeSource({
  identityKey: 'uploaded-chrome-trace',
  chunks: result.chunks,
  ...(result.crossProcessDependencyTable
    ? { crossProcessDependencyTable: result.crossProcessDependencyTable }
    : { crossProcessDependencies: result.crossProcessDependencies }),
});
```

Calling `abortController.abort()` immediately terminates the isolated worker. Each worker is also
terminated after success or failure, so it cannot retain the trace graph after the request. Set
`transferInput: true` only when the caller will not reuse the `ArrayBuffer`; transferring detaches
the page's buffer instead of cloning it.

The default input limit is 160 MiB and can only be replaced with a positive safe-integer limit.
The worker accepts both `{traceEvents: [...]}` envelopes and top-level event arrays. It publishes
bounded progress during parsing and phase changes during normalization and graph construction. The
prepared graph is published once at completion; incremental graph generations are a separate
streaming API concern.

`result.crossProcessDependencies` remains available for older applications, but reading it
materializes compatibility objects from the worker-built Arrow table. Pass
`result.crossProcessDependencyTable` directly to `createStaticTraceGraphRuntimeSource(...)` to keep
cross-process arrows columnar and avoid this optional object conversion. Older workers returning
object dependencies continue to work with newer clients.

The public `dehydrateTraceChunkData(...)`, `hydrateTraceChunkData(...)`, and
`collectDehydratedTraceChunkTransferables(...)` helpers support the same ownership-transfer
contract for other application-owned workers. They preserve canonical span, sidecar, same-process,
and source-dependency Arrow tables; process ownership; sparse cross-process endpoints; and
column-packed row windows. Transferable backings are deduplicated, compact owned Arrow slices
avoid unnecessary copies, and `TraceChunkData.sourceData` is deliberately omitted.

This boundary does not fetch URLs, open files, read credentials or browser storage, evaluate page
content, or expose raw trace text. Source acquisition and authorization remain application-owned.

## What it does

`parseChromeTrace(...)`:

- validates the top-level file shape
- interprets Chrome trace phase letters such as `B`, `E`, `X`, `i`, `C`, `s`, `t`, and `f`
- groups events into Chrome-trace processes and threads
- assembles spans from complete-duration (`X`) events and begin/end (`B`/`E`) pairs
- emits instants, counters, and flows in a normalized `ChromeTrace` object model
- converts time units into milliseconds for the returned object model

## Data format

The parser returns a `ChromeTrace` object with:

- `processes`
- per-process `threads`
- per-thread `spans`
- per-thread `instants`
- per-thread `counters`
- per-thread `flows`
- optional top-level `metadata`

This output is still format-specific. It is usually mapped into trace-graph object types and then into a `JSONTrace`.

## Arrow-backed streaming

Chrome trace streaming also accepts Arrow tables and record batches produced by the
Chrome trace Arrow parser. The streaming adapter reads each event field directly from
its Arrow column, including across multiple record batches, without iterating or
materializing Arrow rows. Numeric identifiers, nullable event fields, scope values,
passthrough properties, and top-level schema metadata retain their original semantics.

## Options

`parseChromeTrace(...)` accepts:

| Option      | Type     | Default     | Description                                                                              |
| ----------- | -------- | ----------- | ---------------------------------------------------------------------------------------- |
| `maxLength` | `number` | `1000`      | Passed through to validation; validates only the leading event slice for shape checking. |
| `log`       | `Log`    | `undefined` | Optional probe.gl logger for parse-time diagnostics.                                     |

`validateChromeTraceFile(...)` accepts:

| Option      | Type     | Default | Description                                         |
| ----------- | -------- | ------- | --------------------------------------------------- |
| `maxLength` | `number` | `1000`  | Maximum number of events sampled during validation. |

## Notes

- The parser is aimed at Chrome Trace JSON, not the final `JSONTrace` contract.
- The returned `ChromeTrace` object is intentionally closer to the source format than the shared trace-graph model.
- The follow-up normalization step is what converts this into `TraceProcess`, `TraceThread`, `TraceSpan`, dependencies, and finally `JSONTrace`.

## Related pages

- [Chrome trace format](../formats/chrome-trace.md)
- [Ingesting traces](../developer-guide/ingesting-traces.md)

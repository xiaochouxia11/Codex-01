# Chrome trace writer

Writer for exporting a canonical `TraceDataset` as Chrome Trace JSON.

| Writer        | Characteristic                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| Entry points  | `ArrowChromeTraceWriter`, `buildArrowChromeTraceFile`, `writeArrowChromeTrace`                        |
| Output format | Chrome Trace JSON                                                                                     |
| Input format  | `TraceDataset`                                                                                        |
| Main use      | Chrome Trace export path with configurable time origin, user-data inclusion, and bigint serialization |

## Usage

```ts
import {
  ArrowChromeTraceWriter,
  buildArrowChromeTraceFile,
  writeArrowChromeTrace,
} from 'traces.gl/trace-layers/trace';

const text = writeArrowChromeTrace(traceDataset, {
  includeUserData: true,
  includeFlows: true,
});

const traceFile = buildArrowChromeTraceFile(traceDataset);
const bytes = ArrowChromeTraceWriter.encode(traceDataset);
```

## What it writes

The writer emits:

- process metadata
- thread metadata
- block duration events
- instant events
- counter events
- dependency flows

This path is centered around a configurable `timeOriginMs`, explicit `includeUserData` behavior, and caller-controlled bigint serialization.

## Options

| Option                | Type                       | Default             | Description                                                                      |
| --------------------- | -------------------------- | ------------------- | -------------------------------------------------------------------------------- |
| `timeOriginMs`        | `number`                   | source minimum time | Offset applied to all emitted timestamps.                                        |
| `includeBlocks`       | `boolean`                  | `true`              | Emit spans as duration events.                                                   |
| `includeInstants`     | `boolean`                  | `true`              | Emit instant events.                                                             |
| `includeCounters`     | `boolean`                  | `true`              | Emit counter events.                                                             |
| `includeFlows`        | `boolean`                  | `true`              | Emit dependencies as flow events.                                                |
| `includeUserData`     | `boolean`                  | `true`              | Copy `userData` into emitted `args` payloads.                                    |
| `bigintSerialization` | `'string' \| 'raw-number'` | `'string'`          | Emit bigint values as JSON strings or raw integer literals in serialized output. |

## Notes

- This path is useful when a caller wants explicit control over timestamp origin and emitted `userData`.
- `raw-number` affects serialized JSON output; the in-memory trace file object still carries JSON-safe placeholder strings before `writeArrowChromeTrace(...)` performs the final replacement.
- The output is a derived Chrome Trace export, not necessarily a byte-for-byte round-trip of an original source file.
- `ArrowChromeTraceWriter` reads active spans from canonical chunk tables and flows from canonical same-process and cross-process dependency tables. It does not build a second row-heavy graph snapshot or materialize a compatibility object graph.

## Related pages

- [Chrome trace format](../formats/chrome-trace.md)

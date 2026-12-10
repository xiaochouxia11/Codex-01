# Chrome Trace

- _Format used by the Chrome Trace parser and writers in `trace-graph`_
- _Commonly visualized in Chrome tracing tools and Perfetto_

Chrome Trace is a JSON event format designed for append-friendly timeline tracing across processes and threads.

## Format summary

| Format           | Characteristic                    |
| ---------------- | --------------------------------- |
| File extension   | `.json`                           |
| Media type       | `application/json`                |
| File type        | Text                              |
| Main payload key | `traceEvents`                     |
| Time units       | Usually microseconds in raw files |
| Event model      | phase-driven event records        |

## Overview

A Chrome Trace file is typically a stream-friendly list of event objects inside a top-level payload:

```json
{
  "traceEvents": [
    { "ph": "B", "name": "Task", "pid": 1, "tid": 11, "ts": 1000 },
    { "ph": "E", "name": "Task", "pid": 1, "tid": 11, "ts": 2000 },
    { "ph": "i", "name": "Mark", "pid": 1, "tid": 11, "ts": 1500, "s": "t" },
    { "ph": "C", "name": "CPU", "pid": 1, "tid": 11, "ts": 1700, "args": { "value": 42 } }
  ],
  "displayTimeUnit": "us",
  "metadata": {}
}
```

The key property of the format is that events can be appended as they occur. Readers later reconstruct durations, flows, counters, and metadata relationships.

## Incremental JSON parsing

Transport chunks can split a Chrome Trace event anywhere, including within nested objects, JSON strings, and escape sequences. The streaming tokenizer resumes from its previous scan position so partially received objects are completed without rescanning text or emitting earlier events twice. Top-level metadata remains separate from the `traceEvents` array after its closing bracket.

## Core fields

Common event fields include:

| Field  | Meaning                            |
| ------ | ---------------------------------- |
| `name` | Event name                         |
| `ph`   | Phase letter describing event kind |
| `ts`   | Timestamp                          |
| `pid`  | Process identifier                 |
| `tid`  | Thread identifier                  |
| `cat`  | Optional category                  |
| `dur`  | Duration for complete events       |
| `args` | Arbitrary event payload            |

Top-level fields commonly include:

| Field             | Meaning                     |
| ----------------- | --------------------------- |
| `traceEvents`     | The event array             |
| `displayTimeUnit` | Optional unit hint          |
| `metadata`        | Optional top-level metadata |

## Common phase letters

The most important Chrome Trace phases for `trace-graph` are:

| Phase     | Meaning           | Assembly required                          |
| --------- | ----------------- | ------------------------------------------ |
| `B`       | begin duration    | pair with `E`                              |
| `E`       | end duration      | pair with `B`                              |
| `X`       | complete duration | convert directly to a span                 |
| `I` / `i` | instant event     | normalize only                             |
| `C`       | counter sample    | normalize only                             |
| `s`       | flow start        | connect to `t` / `f`                       |
| `t`       | flow step         | connect to adjacent flow phases            |
| `f`       | flow end          | connect to prior flow phase                |
| `M`       | metadata event    | process/thread naming and related metadata |

## Why readers must assemble it

The raw file is not timeline-ready by itself.

Readers typically must:

- pair `B` and `E` into spans
- interpret `X` as a complete span
- map `I` / `i` into instants
- map `C` into counter samples
- connect `s`, `t`, and `f` into flows or dependency edges
- interpret `M` records as process/thread metadata

This is why `trace-graph` has both:

- a parser that returns a Chrome-trace-specific object model
- builder steps that later normalize the data into trace objects and `JSONTrace`

## Mapping to `trace-graph`

A common mapping is:

- Chrome process -> normalized process row
- Chrome thread -> `TraceThread`
- duration event -> `TraceSpan`
- instant event -> `TraceInstant`
- counter event -> `TraceCounter`
- flow chain -> dependency or cross-process endpoint/dependency records

The normalized model is deliberately different from the raw format because it is optimized for layout and rendering rather than raw event fidelity.

## Time units

Raw Chrome Trace timestamps are commonly emitted in microseconds.

`trace-graph` parser paths typically convert to milliseconds for the normalized object model, then writers convert back to microseconds when exporting Chrome Trace JSON again.

## Metadata events

Metadata events (`ph: 'M'`) are frequently used to carry:

- process names
- thread names
- related trace metadata

These events are important because they let a parser replace opaque numeric IDs with human-meaningful labels in the parsed representation.

## Related pages

- [Chrome trace Arrow parser](../loaders/chrome-trace-arrow-parser.md)
- [Chrome trace writer](../loaders/chrome-trace-writer.md)
- [Ingesting traces](../developer-guide/ingesting-traces.md)

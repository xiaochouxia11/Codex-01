# Perfetto trace loader

Parser utilities for Perfetto protobuf traces.

| Loader        | Characteristic                                               |
| ------------- | ------------------------------------------------------------ |
| Entry point   | `parsePerfettoTraceToArrow`                                  |
| Source format | Perfetto protobuf trace                                      |
| Input type    | `Uint8Array` / binary trace payload                          |
| Output shape  | Apache Arrow `RecordBatch` stream                            |
| Main use      | Normalize Perfetto packets directly into columnar trace data |

## Usage

The parser decodes packets using a built-in minimal protobuf schema and streams Arrow batches:

```ts
import { parsePerfettoTraceToArrow } from 'traces.gl/trace-layers/trace';

parsePerfettoTraceToArrow(uint8Array, {
  onRecordBatch: (table, batch) => {
    console.log(table, batch);
  },
  onError: (error) => {
    throw error;
  },
  onEnd: () => {
    console.log('done');
  },
});
```

## What it emits

`parsePerfettoTraceToArrow(...)` exposes batches for a small set of normalized Arrow tables:

- tracks
- slices
- processes
- threads

It also exports Arrow schemas and row types for those tables:

- `TracksSchema`
- `SlicesSchema`
- `ProcessesSchema`
- `ThreadsSchema`
- `TrackRow`
- `SliceRow`
- `ProcessRow`
- `ThreadRow`

## Data format

The Arrow batches are source-ingestion data, not the final render model.

Typical downstream flow:

1. decode protobuf packets using the built-in minimal schema
2. stream track, slice, process, and thread Arrow batches
3. convert those batches into parser-local `TraceChunkData`
4. finalize one canonical `TraceDataset`

## Notes

- Perfetto support is intentionally minimal and focused on the tables needed by current consumers.
- Direct Arrow ingestion avoids materializing or retaining a whole-trace JavaScript object graph.
- The built-in schema removes the need for a separate generated protobuf descriptor.

## Related pages

- [Ingesting traces](../developer-guide/ingesting-traces.md)

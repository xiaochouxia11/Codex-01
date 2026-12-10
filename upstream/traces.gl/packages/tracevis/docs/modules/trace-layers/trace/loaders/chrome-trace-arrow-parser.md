# Chrome trace Arrow parser

This page documents the standalone Chrome trace Arrow parsing helpers in `trace-graph`. They convert Chrome trace JSON into Arrow tables or streamed Arrow record batches without requiring `loaders.gl`.

## Usage

Whole-file parsing:

```ts
import { parseChromeTraceToArrowTable } from 'traces.gl/trace-layers/trace';

const table = parseChromeTraceToArrowTable(traceTextOrBuffer);
```

Streamed batch parsing:

```ts
import { parseChromeTraceToArrowRecordBatches } from 'traces.gl/trace-layers/trace';

for await (const batch of parseChromeTraceToArrowRecordBatches(chunkStream, { batchSize: 256 })) {
  // consume Arrow record batches incrementally
}
```

## Behavior

- accepts Chrome trace JSON text, `ArrayBuffer` payloads, or validated `ChromeTraceFileSchema` objects
- builds all typed Arrow event columns in one pass, without allocating separate per-column event
  arrays; missing optional values remain true Arrow nulls
- preserves top-level `displayTimeUnit` and `metadata` on Arrow schema metadata
- supports chunked parsing without replaying previously emitted rows when trailing metadata closes the JSON payload
- emits raw Chrome trace events; span/flow assembly still happens in the higher-level Chrome trace normalization path

## Related pages

- [Chrome trace format](../formats/chrome-trace.md)
- [Chrome trace writer](./chrome-trace-writer.md)

# Local SQL contract and security

traces.gl can project the currently loaded immutable trace into two curated Apache Arrow tables and
run bounded, read-only analytical SQL against them in the browser. The reference demo uses an
isolated DuckDB-WASM worker. Applications may provide another local executor while retaining the
same controller limits and result contract.

This feature is intentionally separate from trace acquisition and WebMCP. It does not fetch a
trace, contact a remote query service, or add an unrestricted SQL tool to the Codex boundary.

## Public API

`TraceSqlController` and its supporting types are exported from `traces.gl/trace-layers/trace`.
`TraceSqlPanel` is exported from `traces.gl/trace-layers/react`.

```tsx
import { TraceSqlController, type TraceSqlExecutor } from 'traces.gl/trace-layers/trace';
import { TraceSqlPanel } from 'traces.gl/trace-layers/react';

const executor: TraceSqlExecutor = createYourLocalExecutor();
const controller = new TraceSqlController({ executor });

await controller.replaceTraceGraph(traceGraph);

const outcome = await controller.execute(`
  SELECT process_name, COUNT(*) AS span_count
  FROM spans
  GROUP BY process_name
  ORDER BY span_count DESC
`);

// React composition:
<TraceSqlPanel controller={controller} />;

// On trace unload and application teardown:
await controller.replaceTraceGraph(null);
await controller.dispose();
```

The controller registers a graph once per immutable `TraceDataset` identity. A replacement aborts
older registration/query work and the executor must discard its previous database generation.

## Curated tables

### `spans`

`spans` exposes scalar identity, ownership, and primary-timing fields:

- `span_ref`, `process_ref`, and `thread_ref`
- `process_id`, `process_name`, and `rank_num`
- `thread_id` and `thread_name`
- `span_id` and optional `external_span_id`
- `name`, optional `source`, `primary_timing_key`, and `status`
- `start_time_ms`, `end_time_ms`, and `duration_ms`

Timing columns are nullable: missing or non-finite source timings become SQL `NULL`, so aggregates
such as `AVG(duration_ms)` do not mistake unknown durations for measured zero-duration spans.

### `dependencies`

`dependencies` normalizes same-process and cross-process edges:

- `dependency_ref` and `dependency_kind`
- optional `process_id`
- optional resolved `start_span_ref` and `end_span_ref`
- `wait_mode`, `bidirectional`, and `wait_time_ms`
- optional cross-process `topology`, `waiting`, and `wait_not_finished`
- `has_parent_keyword`

The projection never includes sidecar JSON, application-owned `userData`, raw Chrome events,
arbitrary attributes, cookies, credentials, browser storage, request headers, or source trace text.

## Enforced bounds

Default controller limits are:

| Boundary                            |                                       Limit |
| ----------------------------------- | ------------------------------------------: |
| UTF-8 query text                    |                                      16 KiB |
| Returned rows                       | 1,000 plus one internal truncation sentinel |
| Result columns                      |                                          64 |
| Characters retained per string cell |                                       4,096 |
| Public result payload               |                               128 KiB UTF-8 |
| Wall-clock execution                |                                  10 seconds |
| Safe error message                  |                              512 characters |

Successful results contain JSON-only scalar cells, an exact retained row count, elapsed time, and
explicit `row_limit`, `string_limit`, or `output_limit` evidence when shortened. Non-finite numbers
become `null`; bigint and other scalar values become bounded strings.

## Read-only enforcement

The controller accepts one statement beginning with `SELECT` or `WITH`. It rejects statement
separators, state-changing keywords including `CREATE`, `INSERT`, `UPDATE`, `DELETE`, `COPY`,
`ATTACH`, `INSTALL`, `LOAD`, `PRAGMA`, and `SET`, and external-reading table functions such as
`read_csv`, `read_json`, `read_parquet`, and `glob`. Accepted SQL is executed as a derived relation:

```sql
SELECT * FROM (<validated query>) AS tracevis_query LIMIT <max rows + 1>
```

Executors must create an isolated, in-memory database containing only the supplied curated tables,
observe the abort signal, and release all tables and workers on replacement or disposal. The demo
also disables DuckDB external access, extension autoinstall, and extension autoload before any
table is registered.

Errors cross the public boundary only as a stable code and a flattened capped message. Stacks and
nested causes are never published.

## Reference queries

Longest span categories:

```sql
SELECT process_name, name, COUNT(*) AS span_count,
       ROUND(SUM(duration_ms), 2) AS total_duration_ms
FROM spans
GROUP BY process_name, name
ORDER BY total_duration_ms DESC
LIMIT 25
```

Largest waits with navigable span references:

```sql
SELECT start_span_ref AS span_ref, dependency_kind, wait_mode, wait_time_ms
FROM dependencies
WHERE wait_time_ms > 0
ORDER BY wait_time_ms DESC
LIMIT 50
```

The reference panel lets users double-click a numeric `span_ref` result to select that span in the
current viewer.

## Non-goals

- No remote SQL service, database credentials, authentication, or persistence.
- No file paths, URLs, `httpfs`, extension loading, or browser storage.
- No mutation of the loaded trace or viewer through SQL.
- No raw-trace extraction or unrestricted WebMCP query tool.
- No promise that every source-specific field becomes a SQL column. Hosts should add a separate,
  explicitly reviewed executor/table contract for additional data.

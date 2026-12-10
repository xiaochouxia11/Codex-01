---
title: Local SQL analysis
---

traces.gl can query the trace already loaded in your browser using bounded, read-only SQL. The
standalone viewer prepares curated Apache Arrow `spans` and `dependencies` tables once per trace
generation and runs queries in an isolated DuckDB-WASM worker—there is no remote data service.

## Try the live example

[Open the local SQL demo](/demo?trace=manual-layout-trace&theme=dark). The **Traces** sidebar starts
open with **SQL Analysis** expanded and revealed. Enter a query in **Local SQL**, then choose
**Run query** or press <kbd>⌘/Ctrl</kbd>+<kbd>Enter</kbd>. A result containing a numeric `span_ref`
can be double-clicked to select that span in the timeline.

```sql
SELECT process_name, name, COUNT(*) AS span_count,
       ROUND(SUM(duration_ms), 2) AS total_duration_ms
FROM spans
GROUP BY process_name, name
ORDER BY total_duration_ms DESC
LIMIT 25
```

For a larger exercise, select **Yahoo News Page Load** in **Sample traces** and aggregate the 100+
MiB trace locally after loading completes.

## What is queryable

- `spans` contains curated scalar IDs, ownership, names, status, and primary timing columns.
- `dependencies` combines same-process and cross-process edges with resolved span references,
  wait modes, wait durations, and bounded topology flags.

Sidecar JSON, application user data, raw events, source trace text, credentials, cookies, storage,
headers, and arbitrary attributes are excluded.

## Bounded by construction

Queries are limited to one `SELECT` or `WITH … SELECT` statement. State-changing SQL and
external-reading functions such as `read_csv`, `read_json`, `read_parquet`, and `glob` are rejected.
The controller enforces 16 KiB query text, 1,000 returned rows, 64 columns, 4,096 characters per
string, a 128 KiB result payload, and a 10-second timeout. Results report why they were truncated.
Errors contain only a stable code and a capped, stack-free message.

The demo additionally disables DuckDB external access and extension loading. Trace replacement or
unload cancels active work, discards the old in-memory database, and releases its Arrow tables.

## Integrate it

Use `TraceSqlController` from `traces.gl/trace-layers/trace`, supply a local `TraceSqlExecutor`, and
render `TraceSqlPanel` from `traces.gl/trace-layers/react`. The controller is engine-agnostic so an
application with an existing DuckDB or SQLRooms owner can reuse the same curated table and bounded
result contract.

Read the complete [local SQL contract and security guide](https://github.com/openai/traces.gl/blob/master/docs/local-sql.md)
for table schemas, executor responsibilities, limits, and non-goals.

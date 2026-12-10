# Local SQL analysis

`TraceSqlController` projects the active immutable `TraceDataset` into curated `spans` and
`dependencies` Arrow tables, delegates execution to a host-owned local `TraceSqlExecutor`, and
publishes bounded JSON-only results. `TraceSqlPanel` is the reusable React surface.

The projection runs only when the dataset identity changes. It does not run from React rendering,
deck.gl callbacks, viewport changes, or result-table rendering. Replacing or unloading a trace
aborts stale work and removes the executor's previous database generation.

See the repository's [Local SQL contract and security guide](https://github.com/openai/traces.gl/blob/master/docs/local-sql.md)
for public schemas, default limits, read-only enforcement, executor responsibilities, and example
queries. The [live documentation example](/demo?trace=manual-layout-trace)
uses an isolated DuckDB-WASM worker without any remote query service.

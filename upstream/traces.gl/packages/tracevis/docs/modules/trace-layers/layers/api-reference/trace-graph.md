# JSONTrace

The canonical `JSONTrace` documentation lives under `trace-graph`, not under `layers`:

- [`docs/modules/trace-layers/trace/api-reference/trace-graph.md`](../../trace/api-reference/trace-graph.md)

Use that page for:

- the normalized `JSONTrace` data model
- `TraceProcess`, `TraceThread`, `TraceSpan`, and dependency types
- graph construction helpers such as `buildJSONTrace(...)`
- ownership of `TraceLayout`, `TraceVisSettings`, and related trace-model APIs

`layers` consumes `JSONTrace`, but it does not own the type.

If you are trying to understand how the renderer uses `JSONTrace` and `TraceLayout`, use the renderer-focused guide instead:

- [Rendering trace graphs](../developer-guide/rendering-trace-graphs.md)

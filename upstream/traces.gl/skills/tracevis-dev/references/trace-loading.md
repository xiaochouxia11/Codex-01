# Trace loading

## Choose the source path

- Use the Chrome Trace loader for JSON object, JSON array, or supported compressed Chrome Trace
  input.
- Use Perfetto helpers for supported Perfetto sources.
- Prefer Arrow-backed or chunked paths when the source is large or arrives incrementally.
- Keep source-specific parsing outside React and outside deck.gl rendering.

Verify exact support against the installed package exports and the format documentation for that
version.

## Large traces

For traces around 100 MB or larger:

1. Test with a representative source rather than a tiny synthetic trace alone.
2. Avoid duplicating the raw source, parsed objects, graph rows, and render projections in memory.
3. Preserve chunk identity and use bounded search/materialization APIs.
4. Report compressed and decompressed sizes separately.
5. Measure load completion, browser responsiveness, and memory after interaction, not only parser
   duration.

Do not fetch a trace from a URL unless the application explicitly owns that acquisition flow and the
user authorized it. WebMCP never acquires traces.

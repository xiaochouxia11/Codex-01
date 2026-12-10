# traces.gl contributor guidance

traces.gl is an open-source TypeScript toolkit for building high-performance Chrome Trace and
Perfetto viewers. Keep reusable trace behavior in the library, app composition in the demo, and
documentation presentation in the website.

## Repository boundaries

- `packages/tracevis` contains public loaders, normalized trace data, the engine, prepared scene
  data, deck.gl layers, reusable React components, and the optional WebMCP adapter.
- `apps/demo` is the public reference application. It may compose library APIs but must not become
  the only implementation of reusable behavior.
- `apps/website` owns the Docusaurus site. Package reference pages under
  `packages/tracevis/docs` remain the canonical API and architecture documentation.
- `plugins/tracevis-webmcp` is a skill-only Codex plugin. Do not add a local MCP server,
  authentication, an app manifest, or browser automation to it.
- `skills/tracevis-dev` teaches agents how to build with and contribute to traces.gl. Keep detailed
  guidance in its references instead of expanding the root skill indefinitely.

## Engineering rules

- Use neutral synthetic identifiers in public tests, fixtures, comments, and examples. Do not copy
  private project names, service URLs, employee identifiers, or internal filesystem paths.
- Put exported functions and types before private helpers. Add TSDoc to every new exported function,
  type, and type field.
- Prepare trace traversal, layout, and render data in the engine or prepared-scene pipeline. React,
  widgets, accessors, and deck.gl render methods consume prepared immutable data.
- Do not add caches, serialized reuse keys, or large change-detection keys without maintainer
  approval. They can retain large traces and hide repeated work.
- Avoid allocating new deck.gl data, accessors, update triggers, or parameter objects during simple
  pan and zoom renders.
- Keep source files below 150,000 bytes. Generated output and lockfiles are exempt.
- Preserve themeable colors and use standard Tailwind text-size classes where Tailwind is used.

## WebMCP safety boundary

- WebMCP operates only on the trace already loaded by the user.
- Keep schemas strict and values JSON-only, finite, size-bounded, and depth-bounded.
- Never expose raw trace rows, cookies, storage, headers, credentials, workspace paths, arbitrary
  page evaluation, local-file opening, or unrestricted URL fetching.
- Preserve stable tool discovery before, during, and between trace loads. Browser hosts without
  WebMCP must continue to run traces.gl normally.
- Treat performance conclusions as evidence-backed hypotheses. Never claim a root cause from a
  selected span name or viewport state alone.

## Validation

Run these commands before handing off changes:

```bash
npm run format:write
npm run types
npm test
npm run build
npm audit --omit=dev
```

For plugin or skill changes, also run the repository LLM validation plus the Codex plugin and skill
validators documented in `apps/website/docs/ai-agents.md`.

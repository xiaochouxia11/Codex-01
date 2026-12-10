# Contributing to traces.gl

Read the root `AGENTS.md`, then inspect the nearest package documentation and existing tests before
editing.

## Change placement

- Put reusable trace ingestion, graph, engine, layout, and rendering behavior in `packages/tracevis`.
- Put reference-app composition in `apps/demo`.
- Put public guides and site presentation in `apps/website`.
- Keep the WebMCP plugin skill-only; browser behavior belongs in `traces.gl/webmcp` and the demo host.
- Keep trace-domain behavior in `packages/tracevis`; when a deck.gl rendering primitive is generic
  beyond trace viewing, upstream it to deck.gl-community and consume the published upstream package
  here.

Add TSDoc to exported functions, types, and fields. Keep tracked source files under 150,000 bytes.

## Required checks

```bash
npm run format:write
npm run types
npm test
npm run build
npm audit --omit=dev
```

Run `npm test` and `npm run build` sequentially: the build removes the package `dist` directory
before rebuilding it, while some tests resolve package self-imports from that output.

Also validate changed skills and plugins with the Codex quick validators. Inspect the built website's
`llms.txt` and representative Markdown pages after documentation changes.

For rendering or performance changes, exercise a representative trace in a real browser and report
observable evidence. Focused tests do not replace the complete final checks.

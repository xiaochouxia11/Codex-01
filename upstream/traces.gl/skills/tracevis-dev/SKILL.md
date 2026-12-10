---
name: tracevis-dev
description: Build, integrate, optimize, and debug traces.gl TypeScript or React trace viewers with version-aware API selection, Chrome Trace and Perfetto ingestion, deck.gl rendering, large-trace performance discipline, embedded controllers, and WebMCP host integration. Use when working with the traces.gl npm package, the openai/traces.gl repository, trace viewer architecture, trace loading, timeline rendering, or browser-based trace diagnostics.
---

# traces.gl

Work from the installed package and observable browser behavior. Do not substitute model memory for
the consuming project's exports and declarations, and do not infer rendering or large-trace success
from typechecking alone.

## Establish local truth

1. Determine whether the task is in a consuming application or the traces.gl repository.
2. Inspect the lockfile and installed `traces.gl`, React, deck.gl, and luma.gl versions.
3. Read `traces.gl/package.json` exports and the installed TypeScript declarations for every entry
   point used.
4. Consult documentation for the same release. Use repository Markdown sources or the running
   documentation site's root `llms.txt` endpoint, and read only relevant Markdown pages.
5. State constraints that affect format support, rendering backend, trace size, or browser behavior.

Never silently use an API that is absent from the installed declarations.

## Route the task

- For package boundaries, engine ownership, React composition, or prepared rendering data, read
  [references/architecture.md](references/architecture.md).
- For Chrome Trace, Perfetto, Arrow, streaming, or large-file ingestion, read
  [references/trace-loading.md](references/trace-loading.md).
- For dropped frames, high memory, repeated layouts, deck.gl rebuilds, or large-trace behavior, read
  [references/performance.md](references/performance.md).
- For WebMCP or embedded-controller work, read
  [references/browser-integration.md](references/browser-integration.md).
- For work inside `openai/traces.gl`, read
  [references/contributing.md](references/contributing.md) and the repository's root `AGENTS.md`.

Read every reference that applies. Loading and performance commonly overlap.

## Implement

1. Keep reusable trace state and transformations in `traces.gl`; keep app-specific composition in the
   consuming application.
2. Normalize trace input once, then prepare graph, layout, and render data once per relevant engine
   state change.
3. Keep React and deck.gl render paths thin. Avoid repeated graph traversal or fresh data/accessor
   allocation during pan and zoom.
4. Preserve existing package-manager, framework, styling, and resource-lifecycle conventions.
5. Keep browser integrations capability-based and optional so unsupported hosts still render.
6. Make the smallest independently verifiable change before broadening the surface.

## Verify

Run the project's typecheck and focused tests. Then load a representative trace in a current browser
and verify the actual interaction path. For performance work, include a realistically large trace
and report trace size, browser, observed memory, frame responsiveness, console errors, and whether
loading completed.

For repository changes, run the checks required by `AGENTS.md`. Do not claim success from a process
exit if the trace did not visibly load, render, and respond to the requested interaction.

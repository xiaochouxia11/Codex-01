# Performance discipline

## Diagnose from state changes

First identify which change triggers work: source load, filtering, selection, process expansion,
resize, pan, or zoom. Record engine revisions and deck.gl diagnostics around that interaction.

## Common regressions

- Graph traversal, bucketing, or lane assignment repeated during render or viewport callbacks.
- Fresh arrays, accessors, update triggers, or parameter objects causing deck.gl attribute rebuilds.
- Caches retaining raw traces, Arrow tables, layouts, scenes, or GPU buffers after replacement.
- Serialized reuse keys proportional to spans, dependencies, threads, or geometry.
- Parsing paths that hold multiple complete representations of a large trace.

Fix ownership and invalidation at the preparation boundary. Do not hide repeated work behind a new
cache or large equality key without maintainer approval.

## Verification evidence

Use focused unit tests for preparation semantics, then exercise a real browser with a representative
large trace. Report the source size, load time, interaction tested, browser console errors, retained
memory when available, and whether deck.gl attributes or layouts rebuild during simple navigation.

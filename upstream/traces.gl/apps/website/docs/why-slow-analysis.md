---
sidebar_position: 8
title: Why slow? investigations
description: Build evidence-first selected-span explanations with explicit confidence and coverage.
---

# Why slow? investigations

Select a span in the demo and choose **Analyze selection** in the inspector's **Why slow?** panel.
traces.gl publishes one immutable, bounded analysis session that remains visible while you inspect
the result.

The panel deliberately separates:

- **Observed** facts calculated from the loaded graph, such as duration, retained dependency waits,
  and bounded same-name peer timing.
- **Hypotheses** inferred conservatively from those facts, each with an explicit confidence level.
- **Coverage and limitations**, including dependency, depth, cycle, row, process, and peer-sample
  bounds.
- **Next steps** expressed as existing allowlisted viewer actions. traces.gl never executes a
  suggested action automatically.

Changing the selected span marks the session stale instead of silently rewriting its evidence.
Running the analysis again creates a new generation and retains the previous session as superseded
for bounded status lookup.

## Library composition

The trace package provides renderer-neutral evidence, peer-comparison, dossier, and immutable
session models. `TraceWhySlowPanel` renders a session without traversing a graph. Applications own
when sessions start, how long they remain available, and which safe actions they expose.

The same architecture is available to Codex through the optional investigation automation provider.
See [Codex WebMCP](./webmcp.md) for the commands and browser safety boundary.

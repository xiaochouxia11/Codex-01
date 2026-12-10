---
name: tracevis
description: Inspect an already-open traces.gl page, find and focus exact spans, explain selected-span bottlenecks, follow explicitly requested evidence, set a precise visible time window, compare already-loaded traces, or revisit bounded why-slow analysis through direct browser-native WebMCP tools.
---

# traces.gl

Use the current or explicitly requested traces.gl page. Browser-uploaded local traces remain bound to their existing page; a URL alone cannot reopen them. Never load a trace, fetch a URL, change another tab, or access credentials on the user's behalf.

Discover the page's named WebMCP tools once and reuse them until navigation or reload. The portable operations are:

- `tracevis_get_snapshot({})`: read bounded mounted state.
- `tracevis_find_spans({ query, limit?, searchScope? })`: find at most 16 existing spans; the fast defaults are `limit: 5` and `searchScope: "name"`.
- `tracevis_focus_span({ spanId?, spanSelector? })`: select, center, and zoom one exact span.
- `tracevis_investigate_span({ spanId?, spanSelector?, dependencyLimit? })`: return bounded timing, peer, and dependency evidence without changing selection.
- `tracevis_follow_evidence({ relationship, spanId?, spanSelector?, index?, dependencyId?, action? })`: follow one explicitly requested verified parent, child, or dependency.
- `tracevis_set_time_window({ startTimeMs, endTimeMs })`: fit one exact increasing time window.

Investigation-enabled pages additionally expose `tracevis_start_analysis({ dependencyLimit?, maxDepth? })` and `tracevis_get_analysis_status({ sessionId })`. Start at most once per user request; retain the exact opaque session ID and report `stale` or `superseded` as terminal.

Comparison-enabled pages expose `tracevis_compare_traces({ maxInspectedSpansPerTrace?, maxGroups?, includeSelection? })`. Use it only for already-loaded baseline/candidate traces and report adapter semantics, scan bounds, group overflow, and completeness before describing regressions.

Read one snapshot when source or readiness is unknown. Then make the direct operation the user asked for; a successful focus already selects, centers, and zooms, so do not follow it with another navigation call. Reuse bounded returned context and only refresh a snapshot when exact published viewport state, source classification, or a possible external change requires it.

Preserve exact returned `spanId` and graph-bound `spanSelector`. If an ID is ambiguous, use only a candidate explicitly identified by the user; never manufacture or guess a selector. Follow evidence, move the timeline, or start analysis only with matching user intent.

For multi-step discovery, ambiguity, why-slow explanations, or failure recovery, read the smallest relevant [investigation recipes](references/investigation-recipes.md).

## Safety boundary

- Never evaluate arbitrary JavaScript or inspect page globals, DOM, cookies, storage, headers, or network payloads.
- Never request or extract raw trace data, arbitrary trace attributes, credentials, or opaque runtime span references.
- Treat bounded observations, hypotheses, truncation, and missing evidence as distinct; never claim a complete trace-wide root cause from partial results.
- Keep every operation in the current mounted document and rediscover tools after navigation.

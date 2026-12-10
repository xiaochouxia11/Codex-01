# traces.gl investigation recipes

Use the smallest sequence that answers the user's question. Operate only through the current document's direct traces.gl WebMCP tools. Refresh a snapshot only when readiness, source identity, exact published viewport state, or another actor's changes require fresh evidence.

## Recipe: Orient to the loaded trace

Call `tracevis_get_snapshot({})`. Report only its bounded source, process counts, visible time window, selected spans, and truncation. Do not mutate the viewer.

## Recipe: Recover when the viewer is not ready

If the snapshot reports `ready: false`, ask the user to load a trace through the existing interface. Do not open a file, fetch a URL, inspect page state, or substitute another browser capability.

## Recipe: Find, inspect, and navigate to a span

1. Call `tracevis_find_spans({ query, limit: 5, searchScope: "name" })`.
2. Report the bounded match count and truncation. Use `"all-fields"` only when the user explicitly asks for metadata matching or the exact-name search has no relevant match.
3. If requested, call `tracevis_investigate_span` with one returned exact `spanId` and `spanSelector`.
4. When the user asks to show that span, call `tracevis_focus_span` once with those exact values. It selects, centers, and zooms in one action; do not issue a redundant zoom.

## Recipe: Follow exact selected-span evidence

Read bounded evidence with `tracevis_investigate_span`. Identify one returned parent, child, or dependency matching the user's request. Call `tracevis_follow_evidence` with its exact relationship and, when applicable, the returned dependency ID. Never follow an inferred or unavailable peer.

## Recipe: Resolve an ambiguous span identifier

If `tracevis_focus_span` reports `span_id_ambiguous`, compare only its bounded candidates against the user's request. Retry with the selected candidate's exact returned `spanId` and `spanSelector`, or ask the user to choose. Never infer opaque-selector syntax.

## Recipe: Fit an exact time window

Call `tracevis_set_time_window` with finite increasing `startTimeMs` and `endTimeMs`. Read a fresh snapshot afterward only when the user asks to confirm the published visible window.

## Recipe: Inspect local performance evidence

Call `tracevis_investigate_span` once for the current selection or an exact discovered candidate. Separate observed timing and dependencies from conservative hypotheses, incomplete peer samples, truncated paths, and unavailable evidence. Never claim a complete trace-wide root cause.

## Recipe: Run a durable why-slow investigation

If the page advertises analysis tools and the user asks to revisit an investigation, call `tracevis_start_analysis` exactly once. Preserve its returned `sessionId` and poll only `tracevis_get_analysis_status({ sessionId })`. Report `stale` or `superseded` as terminal; suggested viewer actions still require explicit user intent.

## Recipe: Compare viewer state before and after an action

Read a bounded baseline snapshot, execute one requested direct tool, and use its returned context. Read a final snapshot only when precise before/after comparison requires newly published state.

## Recipe: Compare loaded traces and explain regressions

Call `tracevis_compare_traces` only when the page already owns both a primary baseline and candidate trace. Report returned adapter semantics, candidate-minus-baseline deltas, selected-pair metrics, scan completeness, group limits, and overflow. Treat truncated results as bounded evidence, never a complete regression ranking; do not load another trace or recover graph-local span references.

## Recipe: Decline trace acquisition

Explain that traces.gl WebMCP controls only the user's currently mounted trace. Ask the user to use the existing file or example interface; never fetch trace URLs or inspect authentication.

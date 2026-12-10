---
sidebar_position: 6
title: Codex WebMCP
description: Inspect and control the loaded trace through a bounded browser-native tool contract.
---

# Codex WebMCP

traces.gl registers a small set of direct, strictly typed WebMCP tools in supported browser hosts.
They let Codex inspect bounded evidence and navigate the mounted trace without a generic command
dispatcher or model-visible command catalog.

The WebMCP adapter is intentionally transport-only. The reusable `traces.gl/automation` facade owns
command registration, command-specific schemas, snapshots, and controller dispatch so custom
viewers and downstream applications can share one automation architecture.

WebMCP does not acquire traces. Open the [demo](/demo), load an example or local trace through the
interface, and then ask Codex to reuse that tab.

## Plugin workflow

The skill-only plugin lives at `plugins/tracevis-webmcp`. It bundles no MCP server, app manifest,
authentication, marketplace entry, or local-file reader.

A robust interaction follows this order:

1. Reuse the current traces.gl tab or open a URL supplied by the user.
2. Discover the direct `tracevis_get_snapshot`, `tracevis_find_spans`, `tracevis_focus_span`,
   `tracevis_investigate_span`, `tracevis_follow_evidence`, and `tracevis_set_time_window` tools
   supported by the mounted page.
3. Read a snapshot when source or readiness is unknown.
4. Call the requested direct operation and reuse its bounded returned context.
5. If a span id is ambiguous, use one of the returned opaque selectors instead of guessing.

Try prompts such as:

- “Inspect the trace loaded in traces.gl and summarize the visible state.”
- “Focus the current selection and collapse the other process rows.”
- “Find the longest spans named `render`, inspect the first exact match, and zoom to it.”
- “Explain the selected span's bounded dependency paths and critical-path candidate.”
- “Run a bounded Why slow? investigation, separate observations from hypotheses, and suggest the
  safest next viewer action.”
- “Compare the loaded baseline and candidate traces and summarize bounded regressions.”
- “Center the timeline at 250 ms, then tell me the resulting visible window.”
- “Fit the timeline to 100–140 ms and compare the resulting visible window.”

## Investigation recipes

For multi-step requests, the `tracevis` skill loads a focused recipe library instead of placing all
workflow detail in its always-loaded instructions. Each recipe preserves the same sequence:
observe when necessary, decide from returned values, execute one direct action at a time, and verify
from bounded context. Recipes cover discovery and exact inspection, ambiguity, navigation, exact
time windows, state comparison, loaded-trace regression comparison, not-ready recovery, and
evidence-qualified causal questions. The comparison recipe reports adapter semantics,
candidate-minus-baseline deltas, selected-pair evidence, scan limits, group overflow, and
completeness before making any regression claim.

The durable why-slow recipe uses `tracevis_start_analysis` to publish the same immutable session shown
in the viewer, records its opaque `sessionId`, and uses `tracevis_get_analysis_status` to revisit it.
Sessions become
honestly `stale` after selection changes and retained predecessors become `superseded` after an
explicit successor. Suggested actions are existing allowlisted commands and are never executed just
because the analysis returned them.

The repository also ships versioned golden interactions under `test/llm`. The offline LLM check
validates their tool order, strict argument shapes, prior-result references, documented-recipe
coverage, and security prohibitions without requiring an API key or calling a model.

## User-requested Codex launch

`buildTracevisCodexLaunchUrl` from `traces.gl/webmcp` prepares a task draft; it does not submit it.
By default, the draft includes only the source kind, visible time window, and an optional selected
span identifier, and asks Codex to use the already-connected viewer. If no viewer is connected,
Codex must ask the user to connect it. The demo uses this default and never copies its current
origin or path into the draft. These context identifiers may still be sensitive: launch only when
the user is authorized to share that bounded context with Codex. Span names, process names, and
arbitrary attributes are not copied into the draft.

Hosts can opt into sharing a viewer URL through `approvedViewerBaseUrl`: an explicitly approved
HTTP(S) origin and exact path, without credentials, query parameters, or a fragment. Supply it from
trusted deployment configuration, **never by deriving it from the current page URL**. Approval
also authorizes sharing the bounded navigation identifiers. The helper includes `pageUrl` only
when its normalized origin and path exactly match that base; subdomains, other ports, and child
paths do not match. Missing, invalid, or mismatched URLs fall back to the connected-viewer draft.

```ts
const launchUrl = buildTracevisCodexLaunchUrl({
  context: controller.getContext(),
  pageUrl: window.location.href,
  // Explicit deployment policy, not automatic detection of a public host.
  approvedViewerBaseUrl: 'https://viewer.example/demo',
});
```

An approved URL keeps only the navigation parameters `view`, `trace`, `span`, `process`, `focus`,
`bookmark`, `start`, and `end`. Unknown parameters and fragments are omitted; credential-bearing
URLs are never shared. Source acquisition and application-specific URL translation remain
host-owned. Set `reopenable` only when the approved URL can reconstruct the intended trace;
`reopenable` alone never authorizes URL sharing.

During WebMCP tool execution, unexpected host or controller failures use fixed public error
messages, with no original message, stack, cause, or other error properties. Locally generated input
and output validation failures retain useful bounded messages without including rejected values.

## Boundaries

The snapshot contains process counts, a visible time window, an engine revision, and bounded
selected-span summaries. Direct tools find at most 16 literal span matches, focus exact selections,
fit a requested time window, and inspect bounded dependency evidence. Investigation reports
truncation and completeness explicitly. Arbitrary trace attributes and graph-runtime refs are omitted
at the browser boundary; bounded results are not proof of a complete trace-wide root cause.

When two traces are loaded, the read-only `tracevis_compare_traces` tool can inspect at most
250,000 canonical spans per trace and retain at most 64 adapter-defined groups; its defaults are
100,000 spans and 32 groups. It returns bounded aggregate deltas and ratios, trace/alignment
metadata, optional scalar selected-pair evidence, and explicit scan and group completeness. It
never returns graph-local refs, raw rows, arbitrary attributes, or theme colors.

The optional investigation provider adds a read-only bounded dossier plus durable analysis-session
commands. Dossiers include direct evidence, a cycle-safe causal chain, bounded same-name peer timing,
visibility provenance, confidence-graded hypotheses, and explicit truncation. Durable sessions
project that evidence into separate observed and hypothesis findings, an inspectable plan, safe
limitations, and suggested allowlisted follow-ups. They do not retain raw trace rows.

The complete schemas, library installation example, limits, and failure behavior are maintained in
the repository's [WebMCP contract](https://github.com/openai/traces.gl/blob/master/docs/webmcp.md).

WebMCP never authorizes cookies, browser storage, headers, credentials, page evaluation, local-file
opening, unrestricted network access, or raw-trace extraction.

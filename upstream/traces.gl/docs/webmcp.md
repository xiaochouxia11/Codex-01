# Codex WebMCP integration

traces.gl exposes a compact, directly typed WebMCP surface for the trace already loaded in the
current browser document. The demo registers its tools automatically when the browser provides
`document.modelContext` or `navigator.modelContext`. Ordinary browsers continue to work unchanged.

The integration never loads traces. Open traces.gl, load an example or local file through the existing
interface, and connect Codex to that page. Uploaded local traces remain document-bound and cannot be
reconstructed from a new copy of the page URL.

## Direct tool contract

The portable direct tools are:

| Tool                        | Bounded input                                                                                       | Viewer effect                                          |
| --------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `tracevis_get_snapshot`     | `{}`                                                                                                | Read source, selection, visible window, and readiness. |
| `tracevis_find_spans`       | `{ query, limit?: 1..16, searchScope?: "name" \| "all-fields" }`                                    | Read bounded existing span matches.                    |
| `tracevis_focus_span`       | `{ spanId?, spanSelector? }`                                                                        | Select, center, and zoom one exact span.               |
| `tracevis_investigate_span` | `{ spanId?, spanSelector?, dependencyLimit?: 1..20 }`                                               | Read bounded timing and dependency evidence.           |
| `tracevis_follow_evidence`  | `{ relationship, spanId?, spanSelector?, index?, dependencyLimit?: 1..20, dependencyId?, action? }` | Follow one explicitly requested verified relationship. |
| `tracevis_set_time_window`  | `{ startTimeMs, endTimeMs }`                                                                        | Fit one exact increasing visible time interval.        |

`tracevis_investigate_span` and `tracevis_follow_evidence` are present when the host has registered
the existing investigation provider. When following a child by its returned index, reuse the same
`dependencyLimit` supplied to the original investigation; omit it for both calls to preserve the
shared default evidence budget. Investigation-enabled hosts can additionally expose:

- `tracevis_start_analysis({ dependencyLimit?, maxDepth? })` to start one app-owned why-slow session.
- `tracevis_get_analysis_status({ sessionId })` to inspect that exact bounded session.

Comparison-enabled hosts expose `tracevis_compare_traces({ maxInspectedSpansPerTrace?, maxGroups?,
includeSelection? })`. It inspects already-loaded baseline and candidate traces only and reports
explicit adapter semantics, scan limits, group overflow, and completeness.

There is no generic command-dispatch tool, private command-ID enum, or backward-compatibility alias.
Each operation advertises its own strict input schema and truthful read-only annotation.

Before a trace loads, the snapshot returns:

```json
{ "version": 1, "ready": false, "context": null }
```

Duplicate span IDs return bounded candidates with opaque graph-revision-bound `spanSelector` values.
Use only an exact selector returned by the mounted viewer. Focus already selects and zooms, so a
second navigation round trip is unnecessary.

## Install the browser integration

Create one stable facade, register the desired existing bounded providers, and install WebMCP once:

```ts
import {
  createEmbeddedTraceAutomationFacade,
  registerTracevisInvestigationAutomationCommands,
} from 'traces.gl/automation';
import { installTracevisWebMcp } from 'traces.gl/webmcp';

const facade = createEmbeddedTraceAutomationFacade({
  getController: () => currentController,
  registerCommands: (manager) => {
    registerTracevisInvestigationAutomationCommands({
      manager,
      getController: () => currentController,
      startAnalysis,
      getAnalysisStatus,
    });
  },
});

const cleanup = installTracevisWebMcp({ facade });
```

Controller replacement does not require re-registering tools. Call `cleanup()` when its owning page
unmounts. Hosts that only need navigation can use the controller-only convenience form:

```ts
installTracevisWebMcp({ getController: () => currentController });
```

## Codex plugin

The skill-only plugin lives at [`plugins/tracevis-webmcp`](../plugins/tracevis-webmcp). It contains
no MCP server, authentication, or application bundle. Start the demo with:

```bash
npm run dev --workspace tracevis-demo
```

Useful prompts include:

- “Find the longest `render` span and show it.”
- “Explain why my selected span is slow without claiming more than the evidence supports.”
- “Follow the selected span's explicit incoming dependency.”
- “Show the interval from 100 ms through 125 ms.”

The trace toolbar's **Open in Codex** and inspector's **Why slow?** actions prefill a new Codex task;
they never submit it or grant additional browser permissions.

The plugin loads its [investigation recipes](../plugins/tracevis-webmcp/skills/tracevis/references/investigation-recipes.md)
only for multi-step work. Versioned golden interactions live in
[`test/llm/tracevis-webmcp-interactions.json`](../test/llm/tracevis-webmcp-interactions.json) and
are validated by `npm run test:llm`.

## Safety properties

- Arguments are bounded to 16 KiB and responses to 128 KiB.
- JSON nesting, arrays, object fields, strings, and finite numeric values are bounded.
- Investigation follows only exact, explicitly requested mounted-graph relationships.
- The browser bridge never reads cookies, storage, credentials, raw trace rows, or arbitrary trace
  attributes.
- Tool registration is document-bound, origin-scoped, and removed when its owner unmounts.

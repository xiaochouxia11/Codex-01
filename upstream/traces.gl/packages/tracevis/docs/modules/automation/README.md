# Automation

`traces.gl/automation` is the reusable application boundary for bounded snapshots and
schema-validated commands. It separates app-owned policy from transports such as WebMCP.

## Standard loaded-trace facade

`createEmbeddedTraceAutomationFacade` creates a stable facade around a dynamic
`EmbeddedTraceController` provider. The facade remains usable while traces load, unload, or replace
their controller. Its snapshot reports `ready: false` while no controller is mounted, and its
commands return the stable `viewer_not_ready` result.

```ts
import { createEmbeddedTraceAutomationFacade } from 'traces.gl/automation';

const facade = createEmbeddedTraceAutomationFacade({
  getController: () => controllerRef.current,
});
```

The standard provider owns the thirteen public loaded-trace commands, their strict argument
schemas, controller delegation, and redaction of arbitrary span attributes.

## Optional comparison provider

Comparison-enabled viewers can register `registerTraceComparisonAutomationCommands` through the
factory's `registerCommands` callback. The provider dynamically reads the currently mounted
comparison controller and matching adapter, so trace replacement does not rebuild the facade.

```ts
import {
  createEmbeddedTraceAutomationFacade,
  registerTraceComparisonAutomationCommands,
} from 'traces.gl/automation';

const facade = createEmbeddedTraceAutomationFacade({
  getController,
  registerCommands: (manager) =>
    registerTraceComparisonAutomationCommands({
      manager,
      getController,
      getComparisonSource,
    }),
});
```

`tracevis.trace.getComparisonSummary` is read-only. It returns bounded scalar metrics, matching
semantics, and explicit scan/group completeness while removing graph-local refs, raw rows,
arbitrary attributes, theme colors, and host-owned trace ids or labels. Roles use fixed model-safe
identifiers (`primary` and `comparison`) so file paths or source handles cannot cross the automation
boundary. The exported summary builder enforces the same scan and group limits as the command
schema, including when downstream code calls it directly.

## Optional investigation provider

`registerTracevisInvestigationAutomationCommands` adds three bounded commands to hosts that own an
investigation-session lifecycle:

- `tracevis.trace.investigateSpan` returns a read-only local evidence dossier with bounded causal
  traversal and optional same-name peer timing.
- `tracevis.trace.startAnalysis` asks the host to publish a durable why-slow session for the current
  selection.
- `tracevis.trace.getAnalysisStatus` retrieves one exact retained immutable session.

The package owns schemas and scalar evidence contracts. The application owns session identity,
generation, stale/superseded transitions, and retention. Suggested actions name existing allowlisted
commands but are never executed by the session model.

## Composable hosts

Downstream viewers can use a shared `CommandManager`, call
`registerEmbeddedTraceAutomationCommands`, register additional app-owned providers, and then call
`createTracevisAutomationFacade`. Only commands with `exposure: 'automation'` appear in
`facade.commands.list()` or execute through the facade.

The WebMCP transport exposes only the automation descriptors present when it installs. Hosts choose
that allowlist by composing providers before installation and must keep provider authority,
schemas, result bounds, and serialization boundaries explicit. WebMCP accepts at most 64 exposed
command ids of at most 512 characters each; invalid custom-facade metadata leaves the viewer
operational and registers no tools.

---
title: Investigation bookmarks
---

traces.gl investigation bookmarks are portable, versioned viewer state. They let a host restore an
investigation without embedding trace data or deciding how the trace itself is acquired.

For an ordered multi-trace workspace and comparison alignment, compose the bookmark inside an
[investigation bundle](./investigation-bundles.md).

For workspaces containing only built-in examples, the standalone demo writes bookmarks as compact
named query parameters and keeps its example selection in separate `trace` parameters. Select
**Copy link** in the investigation toolbar to copy the current URL. Reloading it restores the viewer after the selected examples finish
loading. Generated links start with `bookmark=1`, omit default and empty values, and keep ordinary
span ids, settings, filters, and time windows readable. Existing `view` links containing either
base64url or percent-encoded JSON remain supported as read-only compatibility formats.

For example, a generated link can include
`bookmark=1&span=7:render&focus=0&start=10&end=20&theme=dark`. Multiple selections, tracks, and
filters use repeated parameters. Filter tuples use
`filter=<include|exclude>:<name|all>:<1|0>:<query>`; only characters that must be escaped by URL
syntax are percent encoded.

## Version 1 contract

Import `TraceInvestigationBookmarkV1`, `serializeTraceInvestigationBookmark`, and
`parseTraceInvestigationBookmark` from `traces.gl/trace-layers/trace`.

Version 1 includes:

- Up to 16 selected external span ids, with optional process ranks for disambiguation, plus focused
  selection.
- The finite visible absolute trace-time window.
- Up to 256 stable process ids for track order and 256 for hidden tracks.
- Up to 32 reusable name or all-field include/exclude queries, including enabled and show-only
  state.
- Theme, inspector placement, and the bounded minimum-duration setting.

Every object uses a strict schema; unknown fields and duplicate track ids are rejected. The complete
serialized JSON is capped at 16 KiB. Strings and arrays have independent limits, numbers must be
finite, and an invalid bookmark returns `null` rather than partially restoring untrusted state.

## Security and ownership boundary

The bookmark schema does not read raw trace rows, span details, dependencies, file contents,
credentials, cookies, storage, or headers, and does not authorize trace acquisition. Its identifiers
and search queries are caller-supplied strings, not redacted content: inspect them before sharing a
bookmark, and do not put sensitive values into public example filters. URL state can appear in
browser history and in hosting requests after navigation or reload.

The demo only restores commit-pinned built-in examples from its separate bounded `trace`
parameters. When any local upload is selected, including a mixed example/upload workspace, the
demo removes all trace-dependent URL parameters, including compact and legacy `view` bookmarks.
It retains safe viewer preferences such as theme, inspector placement, and minimum duration, plus
unrelated host query parameters. This does not redact values supplied in those host parameters.
**Copy link** is unavailable because browser-local uploads cannot be reacquired after reload.
The header explains this restriction; local selection, filters, inspection, and explicit
investigation-bundle export continue to work.

Filters used with local uploads remain local when returning to examples. Clear these carried-over
filters to enable example links again. This preserves the active filter state without publishing
upload-derived queries. Source changes also wait for matching example runtimes before writing a
new bookmark, so a previous trace's graph state cannot be serialized for the next selection.
While a replacement example is loading or has failed, its requested example id remains in the URL
with viewer preferences, but the previous example's bookmark is removed.

Stable identifiers can become stale as a trace evolves. Restoration safely drops missing spans and
reconciles unknown process ids against the loaded dataset while retaining source-relative order for
remaining tracks.

## Host integration

Hosts should serialize bookmarks only at explicit persistence or sharing boundaries. Keep live
runtime refs and prepared trace state in `TraceEngine`; convert selected refs to stable external ids
when creating a bookmark, then resolve those ids only after the intended trace is mounted. Apply
the viewport last so graph preparation does not overwrite the restored time window.

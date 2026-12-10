---
title: Investigation bundles
---

Investigation bundles package an ordered traces.gl workspace into one portable, versioned JSON
document. Use them when a bookmark URL is not enough—for example, when an investigation compares
two traces with a custom alignment or opens several examples as small multiples.

Try the live workflow in the [standalone demo](/demo): load one or more examples, adjust the viewer,
then use **Export investigation bundle** in the toolbar. **Import investigation bundle** restores a
bundle after validating its complete contents and resolving every source through the demo's narrow
built-in example allowlist.

## Version 1 contract

Import `TraceInvestigationBundleV1`, `serializeTraceInvestigationBundle`, and
`parseTraceInvestigationBundle` from `traces.gl/trace-layers/trace`.

Version 1 retains:

- One to eight ordered trace slots, each with a bundle-local id and display label.
- The complete primary-viewer `TraceInvestigationBookmarkV1` state.
- Optional two-trace comparison roles, alignment mode, finite transform, up to two timestamp
  anchors, and stable-id selection-link preference.
- Optional inert `{namespace, key}` source references that a host may resolve through its own
  allowlist.

The complete serialized document is capped at 64 KiB measured as UTF-8. All objects reject unknown
fields; arrays, strings, ids, transforms, and anchor counts have independent bounds. Parsing or
serializing an invalid document returns `null` rather than partially accepting it.

## Source resolution is host-controlled

A source reference is an identifier, not an acquisition instruction. Its namespace and key accept
only letters, numbers, dots, underscores, and hyphens. They cannot contain a URL, file path, query
string, header, credential, or arbitrary browser request.

Importing a bundle never grants traces.gl permission to fetch or open anything. An embedding host
must explicitly recognize the namespace, verify the key against its own allowlist, and decide how
to obtain the trace. Unknown namespaces and keys should fail closed.

The standalone demo recognizes only `tracevis.example` keys already present in its public example
catalog. Browser-local uploads export with `source: null`; the bundle retains their place and label
without retaining file handles or a way to reacquire them. The demo therefore asks the user to
provide those files instead of opening a path automatically.

## Bundle versus bookmark

A bookmark describes the primary viewer after a trace is mounted: selection, focus, viewport,
filters, track arrangement, and presentation settings. A bundle composes that bookmark with the
ordered workspace and optional comparison alignment.

Neither format contains raw trace rows, dependency records, SQL results, annotations, cookies,
storage, credentials, or executable values. Neither format is exposed as a WebMCP command; import
and export remain explicit user gestures.

## Host integration

1. Build a primary-viewer bookmark from stable external ids and current presentation state.
2. Add ordered trace slots with bundle-local ids. Include a source reference only if the host has a
   narrow, documented resolver for its namespace.
3. Serialize at an explicit user persistence or sharing boundary.
4. On import, parse first, resolve every trace source without partial loading, then mount the traces
   in bundle order.
5. Apply the bookmark after the primary graph is ready and comparison alignment after both roles are
   mounted. Apply the viewport last.

Keep annotations, matching adapters, and derived summaries in separate versioned documents until a
host has an explicit trust, freshness, and identity model for each of them.

# Embedded controllers and WebMCP

## Controller lifecycle

Create the controller around the mounted engine and a ref-backed viewport port. Publish engine
changes and visible-window changes through the controller adapter. For custom React viewers, use
`useEmbeddedTraceController` and add its viewport-observation widget to a stable widget list.

Keep external registration stable across trace loading and replacement by providing the current
controller through a ref-backed callback.

## WebMCP boundary

Install `traces.gl/webmcp` once. Unsupported browser hosts and registration failures must not prevent
the viewer from loading.

Allow only bounded viewer snapshots and explicit navigation commands. Enforce strict schemas,
finite JSON values, input/output size limits, depth/count limits, safe errors, and idempotent cleanup.

Never expose raw trace rows, page evaluation, DOM scraping, cookies, storage, headers, credentials,
local-file opening, or unrestricted network access. Trace acquisition stays in the application's
existing user interface.

Use the separate `tracevis` skill when operating a page; this development skill is for
building and debugging the integration.

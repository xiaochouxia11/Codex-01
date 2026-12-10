# tracevis-demo

tracevis-demo is a standalone drag-and-drop demo application showing how to build a custom trace
viewer on top of `traces.gl`. Application-specific data sources and query integrations belong in
the consuming application; this demo keeps only the small adapters needed by the standalone
surface.

## File Formats

traces.gl is intended to support a growing list of open and standardized trace formats, including:

- Chrome Traces (JSON)
- Perfetto Traces (protobuf)
- ... TBD

## Built-in Examples

The trace catalog sidebar includes small synthetic examples below the upload controls. These examples
exercise both Chrome trace loading and traces.gl-native graph features such as manual span layout via
`spanLayout: 'manual'`, `layoutTopY`, and `layoutHeight`.

## Static Runtime Ownership

The demo keeps its ordered selected-source roles and their ready runtime slots in the Zustand app
store. Each source is normalized through `loadStaticTraceGraphRuntimeSource`, and its returned
`TraceChunkStore` owns the finalized chunks while the app store owns progress, cancellation,
failures, and immutable graph publication.

Primary, comparison, and small-multiple roles publish as one settled batch. Recreated source
descriptors and role reordering reuse the same runtime; deselection cancels pending work and
disposes orphaned stores. React derives the viewer composition from ready slots and does not own a
parallel request generation or parsed-trace cache.

## Track Manager

After a trace loads, the reference app renders the shared `TraceTrackManager` inside the existing
**Traces** sidebar, between uploaded traces and built-in examples. Users can search process tracks,
reorder them with the keyboard or native drag-and-drop, hide or restore individual tracks, and show
or hide every track together without opening a second sidebar.

The sidebar opens automatically in the standalone app, but starts collapsed when the viewer is
embedded in another application so the loaded trace keeps the available screen space.

The manager consumes metadata-only rows prepared by the mounted `TraceEngine`. Track reordering
changes only stable process-order metadata, and visibility changes rebuild the immutable view
snapshot; both preserve canonical Arrow chunks, span refs, and process ownership. The same sidebar
continues to manage source selection independently.

## Streaming Mode

Streaming data is supported through finite-budget `TraceStreamSession` snapshots, the incremental
Chrome Trace parser, and one persistent trace engine across graph generations. The `/live` example
demonstrates the public lifecycle and observable graceful-degradation policy.

## Comparison with other tools: Perfetto

Perfetto is more mature and open sourced, but arguably not designed to facilitate the development of custom trace viewer applications.

### Origin

traces.gl grew out of work on visualizing large traces related to machine-learning workloads.

This demo is the reference application for building custom trace applications with the library.

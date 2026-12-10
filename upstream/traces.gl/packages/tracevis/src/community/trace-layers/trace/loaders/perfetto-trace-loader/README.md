# Perfetto Trace Parser

This module decodes Perfetto protobuf traces directly into Apache Arrow record batches. It uses
[`protobufjs`](https://github.com/protobufjs/protobuf.js) with a built-in minimal schema for the
supported trace packets; no generated descriptor or whole-trace object decoder is required.

`parsePerfettoTraceToArrow` accepts a binary trace payload and streams normalized track, slice,
process, and thread batches to an `ArrowTraceConsumer`. Source adapters can convert those batches
into parser-local chunks and publish a canonical `TraceDataset` without retaining a parallel
JavaScript object graph.

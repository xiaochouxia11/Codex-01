---
id: overview
slug: /
title: traces.gl documentation
sidebar_label: Overview
---

traces.gl is a TypeScript library for building high-performance, customizable trace viewers with
deck.gl. It separates trace ingestion, immutable runtime data, prepared rendering scenes, and UI so
applications can use the complete viewer or assemble a specialized experience.

## Choose a starting point

| Goal                                            | Start here                                          |
| ----------------------------------------------- | --------------------------------------------------- |
| Try traces.gl with a local Chrome trace         | [Open the standalone demo](/demo)                   |
| Add a viewer to a React application             | [Getting started](./getting-started.md)             |
| Understand the ingestion and rendering pipeline | [Trace Layers reference](/reference)                |
| Exercise the viewer with a large public fixture | [Working with large traces](./large-traces.md)      |
| Analyze the loaded trace with local SQL         | [Local SQL analysis](./local-sql.md)                |
| Explain a selected slow span with bounded facts | [Why slow? investigations](./why-slow-analysis.md)  |
| Export or restore a multi-trace workspace       | [Investigation bundles](./investigation-bundles.md) |

## Architecture at a glance

![Architecture pipeline: Chrome Trace / Perfetto → Ingestion → Arrow-backed runtime → TraceEngine → Prepared scene → deck.gl layers → React viewer.](./assets/architecture-overview.svg)

Trace source formats end at the ingestion boundary. The rendering path consumes stable,
source-independent data and does not rebuild a JSON object graph during viewport interactions.

## Public package surfaces

- `traces.gl/trace-layers/trace` — ingestion, Arrow storage, graphs, layout, and the trace engine.
- `traces.gl/trace-layers/layers` — deck.gl layers and imperative viewer control.
- `traces.gl/trace-layers/react` — complete and embedded React viewers.
- `traces.gl/panels` and `traces.gl/widgets` — reusable application controls.

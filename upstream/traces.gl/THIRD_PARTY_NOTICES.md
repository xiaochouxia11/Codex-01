# Third-party notices

This file records the source and license evidence for third-party material that is copied into or
linked from the traces.gl release candidate. It does not replace the dependency-license inventory
required before publication.

The package carries this document under `dist/notices/`; the built website carries the same
documents under `notices/` and links them from its Third-party notices page. The original relative
paths are preserved so fixture provenance and retained license links work outside this repository.

Selected redistributed dependency license texts and their pinned source evidence are recorded in
[`third-party/README.md`](./third-party/README.md). That list is deliberately scoped; it does not
claim complete transitive, native-component, or adapted-source clearance.

## Runtime dependencies

traces.gl depends on open-source packages including deck.gl, luma.gl, math.gl, Apache Arrow, React,
Preact, protobuf.js, Zod, and related transitive dependencies. The lockfile-derived inventory is
[`THIRD_PARTY_DEPENDENCIES.md`](./THIRD_PARTY_DEPENDENCIES.md); its usage labels describe npm's
dependency classification, not proof that a dependency is absent from a browser bundle.

The demo's browser-local SQL example uses DuckDB-WASM, distributed under the MIT License, and
Apache Arrow JavaScript, distributed under the Apache License 2.0.

## Bundled demo trace fixtures

The bundled fixture inventory, checksums, transformation notes, and publication status live in
[`apps/demo/fixtures/PROVENANCE.md`](./apps/demo/fixtures/PROVENANCE.md).

### Meta HTA H100 training trace

`apps/demo/fixtures/traces/h100_trace.tracevis.json.gz` is an adapted copy of Meta Holistic Trace
Analysis's [`tests/data/h100/h100_trace.json.gz`](https://github.com/facebookresearch/HolisticTraceAnalysis/blob/3fe0cd2bfe1403077ed69134baca93caee47673e/tests/data/h100/h100_trace.json.gz)
at commit `3fe0cd2bfe1403077ed69134baca93caee47673e`. The upstream project is distributed under the
[MIT License](https://github.com/facebookresearch/HolisticTraceAnalysis/blob/3fe0cd2bfe1403077ed69134baca93caee47673e/LICENSE).

The traces.gl copy preserves all categorized trace events. Relative to the pinned upstream file, it
removes 21 metadata events for seven unused GPU process ids, renames the retained CPU and GPU
process labels, and removes two top-level instant markers. The exact upstream and adapted SHA-256
checksums are in the fixture provenance table.

The following notice is retained for that fixture:

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### traces.gl synthetic fixtures

`apps/demo/fixtures/traces/cpu-gpu-training-causality.tracevis.json.gz` is a synthetic traces.gl demo
fixture. Its embedded metadata identifies `tracevis-demo` as the source, sets `synthetic: true`, and
names the `single-step-cpu-gpu-training-causality` scenario. It is covered by this repository's MIT
License; no third-party source is recorded for the fixture.

`apps/demo/fixtures/traces/all-ranks.tracevis.json.gz` is a project-generated synthetic workload.
Shan He generated it from scratch by training a small randomly initialized transformer across four
GPUs with PyTorch DDP and NCCL: four encoder layers, eight attention heads per layer, hidden size
512, feed-forward size 2,048, vocabulary size 8,192, and about 21 million parameters. Each rank
processes batches of 8 × 256 random tokens for a global batch of 32. The run uses AdamW,
cross-entropy, and bfloat16 where supported, and records three active profiler steps after
initialization and warmup. The workload uses generated weights and training data, with no
proprietary data, pretrained model, upstream source artifact, or third-party license.

## Remote Chrome DevTools fixtures

The demo links to commit-pinned trace fixtures from the Chrome DevTools frontend project, licensed
under the BSD 3-Clause License. The fixture contents are downloaded from their upstream repository
only after explicit user selection and are not redistributed with traces.gl.

## Website standards marks

The website's WebGPU and WebGL marks are copied through luma.gl's pinned
[`standards` asset directory](https://github.com/visgl/luma.gl/blob/6750ae953af4e37bc7c675ca2ef5086771d23bc5/website/static/img/standards/README.md)
at commit `6750ae953af4e37bc7c675ca2ef5086771d23bc5`, but each mark retains its own
authoritative rights rather than inheriting luma.gl's repository license.

| traces.gl asset                                | Pinned copied asset                                                                                                                                           | Official source                                                                                                   | Attribution and use                                                                                                                                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/website/static/img/standards/webgpu.svg` | [`webgpu.svg`](https://github.com/visgl/luma.gl/blob/6750ae953af4e37bc7c675ca2ef5086771d23bc5/website/static/img/standards/webgpu.svg), byte-identical        | [GPU for the Web official logo](https://github.com/gpuweb/gpuweb/blob/main/logo/webgpu-horizontal-responsive.svg) | WebGPU logo by the World Wide Web Consortium, licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/) and subject to the [W3C WebGPU logo usage guidelines](https://www.w3.org/2023/02/webgpu-logos.html). |
| `apps/website/static/img/standards/webgl.svg`  | [`webgl.svg`](https://github.com/visgl/luma.gl/blob/6750ae953af4e37bc7c675ca2ef5086771d23bc5/website/static/img/standards/webgl.svg), line endings normalized | [Khronos WebGL resources](https://github.com/KhronosGroup/WebGL/blob/main/resources/WebGL-Logo.svg)               | WebGL and the WebGL logo are trademarks of The Khronos Group Inc. Use is subject to the [Khronos trademark and logo usage guidelines](https://www.khronos.org/legal/trademarks/).                                                                                |

These standards marks identify supported technologies only. They do not imply endorsement,
certification, conformance, partnership, or membership, and this notice does not grant downstream
trademark rights.

`apps/website/static/img/trace-timeline-mark.svg` is a small project-owned timeline illustration
drawn for this repository. It is not copied from a third-party logo or trademark.

## Source adaptations and shared helpers

The [per-file source inventory](./third-party/SOURCE_PROVENANCE.md) records public source references,
license evidence, recorded component origins and project-written local additions for the shared helpers and
explicitly attributed loader code. It includes supporting files that remain in the release tree,
even when they are not compiled. A public counterpart is not, by itself, proof of original
authorship or copying direction. All currently inventoried source paths are recorded; this is not
a repository-wide originality claim or publication approval.

View layout, bounds and view-state helpers, and the font-atlas implementation are imported from
`@deck.gl-community/infovis-layers` 9.4.1 rather than copied locally. Its
[release source](https://github.com/visgl/deck.gl-community/tree/8f7eb2bd9202ec60f208671ad017225178f8ca6d/modules/infovis-layers)
is licensed under MIT. Local forwarding modules preserve the existing APIs; this does not change
the dependency's attribution requirements or constitute release approval.

View filtering and orthographic fitting also delegate to that package, with small compatibility
wrappers. Generic command/settings/keyboard-shortcut managers and selected UI primitives are
imported from `@deck.gl-community/panels` 9.4.1. `ToastManager` and its types now come from that
public API too, while one traces.gl-owned instance keeps its notification queue separate from the
upstream singleton. `CommandToggleWidget`, `CommandResetViewWidget` and their props are forwarded
from `@deck.gl-community/widgets` 9.4.1. Local toast rendering, other widgets, panel containers and
supporting files are covered by the recorded component-level baselines and project-written changes.

The three community packages' retained licenses are verified against the exact 9.4.1 release
source, with distinct module and repository notices preserved. This is not verification of their
9.4.1 npm archive bytes. The [retained-text record](./third-party/README.md) separates this evidence
from prior archive checks; validation of the newly resolved packages and final build remains pending.

Local source includes project-maintained visualization primitives, files carrying MIT/vis.gl
contributor headers, and explicit adaptations of public modules. The inventory preserves distinct
origins and applicable notices rather than assigning one origin to a directory. Final artifact
validation and Legal/IP approval remain separate from these completed source records.

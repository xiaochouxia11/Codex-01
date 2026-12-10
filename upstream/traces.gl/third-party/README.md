# Retained third-party license texts

This directory retains complete upstream license and notice files for selected dependencies and
ecosystem code reused by traces.gl. The [source manifest](./license-sources.json) records the covered
package versions, source locations, archive paths, and SHA-256 checksums. A package may name an exact
array of reviewed versions when those versions share the retained text; the check rejects missing
or extra locked versions, not just unexpected versions. These files are copied
unchanged into the package and website notice bundles.

Only the package names listed in the manifest are covered by a package-family row below. The
historical package-distribution rows record archive-byte checks; newer entries with
`verification.kind: installed-package-text` record name/version and full-text comparisons against
an already installed package, not verification of its published archive or integrity. Source-revision
texts are recorded separately, even when grouped under a related locked package. That grouping
does not claim that the source-revision text appears in the current npm archive. Shared files are
deduplicated only when their complete bytes match, without dropping copyright holders or notices.

## Retained package-distribution sources

The community 9.4.0 rows record earlier archive checks, not verification of the current 9.4.1
archives. The current release-source evidence is recorded separately below.

| Component                                                        | Retained text                                                                                                 | Verified source                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| deck.gl 9.4.0 and probe.gl 4.1.1 packages listed in the manifest | [MIT license](./licenses/deck-gl-widgets-LICENSE.txt)                                                         | Byte-identical `package/LICENSE` files; representative [widgets archive](https://registry.npmjs.org/@deck.gl/widgets/-/widgets-9.4.0.tgz). The existing filename is retained.                                                                                                                                                                                                                  |
| `@deck.gl-community/infovis-layers@9.4.0`                        | [MIT license](./licenses/deck-gl-community-LICENSE.txt)                                                       | `package/LICENSE` in the [infovis archive](https://registry.npmjs.org/@deck.gl-community/infovis-layers/-/infovis-layers-9.4.0.tgz), from [release source](https://github.com/visgl/deck.gl-community/tree/2019392bca135d0d80c75eca888553377ac36a40).                                                                                                                                          |
| luma.gl 9.4.0 packages listed in the manifest                    | [Complete license file](./licenses/luma-gl-LICENSE.txt)                                                       | Byte-identical `package/LICENSE` files; representative [core archive](https://registry.npmjs.org/@luma.gl/core/-/core-9.4.0.tgz). Includes the upstream Uber, PhiloGL, three.js, and Spark attribution.                                                                                                                                                                                        |
| loaders.gl 4.4.4 packages listed in the manifest                 | [Complete license file](./licenses/loaders-gl-LICENSE.txt)                                                    | Byte-identical `package/LICENSE` files; representative [core archive](https://registry.npmjs.org/@loaders.gl/core/-/core-4.4.4.tgz). Retains the upstream MIT and component notices in full.                                                                                                                                                                                                   |
| math.gl 4.1.0 packages listed in the manifest                    | [Complete license file](./licenses/math-gl-LICENSE.txt)                                                       | Byte-identical `package/LICENSE` files; representative [core archive](https://registry.npmjs.org/@math.gl/core/-/core-4.1.0.tgz). Retains gl-matrix, three.js, and Cesium attribution.                                                                                                                                                                                                         |
| `react@19.0.0`, `react-dom@19.0.0`, and `scheduler@0.25.0`       | [Shared MIT license](./licenses/react-LICENSE.txt)                                                            | Byte-identical `package/LICENSE` files in the [React](https://registry.npmjs.org/react/-/react-19.0.0.tgz), [ReactDOM](https://registry.npmjs.org/react-dom/-/react-dom-19.0.0.tgz), and [Scheduler](https://registry.npmjs.org/scheduler/-/scheduler-0.25.0.tgz) archives.                                                                                                                    |
| `preact@10.26.4`                                                 | [MIT license](./licenses/preact-LICENSE.txt)                                                                  | `package/LICENSE` in the [Preact archive](https://registry.npmjs.org/preact/-/preact-10.26.4.tgz).                                                                                                                                                                                                                                                                                             |
| `apache-arrow@17.0.0`                                            | [Complete license file](./licenses/apache-arrow-LICENSE.txt) and [NOTICE](./licenses/apache-arrow-NOTICE.txt) | `package/LICENSE.txt` and `package/NOTICE.txt` in the [Arrow archive](https://registry.npmjs.org/apache-arrow/-/apache-arrow-17.0.0.tgz), including their upstream component notices.                                                                                                                                                                                                          |
| `@duckdb/duckdb-wasm@1.32.0`                                     | [MIT license](./licenses/duckdb-wasm-LICENSE.txt)                                                             | The npm archive omits a standalone license file. This text comes from [upstream commit `a20b8290e79e37a7b914e62621aa412d69ba95fc`](https://github.com/duckdb/duckdb-wasm/blob/a20b8290e79e37a7b914e62621aa412d69ba95fc/LICENSE), matching the package's `gitHead` and [v1.32.0 release tag](https://github.com/duckdb/duckdb-wasm/releases/tag/v1.32.0). See the native-component limit below. |
| `@mapbox/tiny-sdf@2.2.0`                                         | [BSD 2-Clause license](./licenses/tiny-sdf-LICENSE.txt)                                                       | `package/LICENSE.txt` in the [TinySDF archive](https://registry.npmjs.org/@mapbox/tiny-sdf/-/tiny-sdf-2.2.0.tgz).                                                                                                                                                                                                                                                                              |
| `protobufjs@7.6.5`                                               | [Complete BSD 3-Clause license file](./licenses/protobufjs-LICENSE.txt)                                       | `package/LICENSE` in the [protobuf.js archive](https://registry.npmjs.org/protobufjs/-/protobufjs-7.6.5.tgz), including its generated-code and scope notices.                                                                                                                                                                                                                                  |
| `lucide-react@0.456.0`                                           | [Complete ISC license file](./licenses/lucide-LICENSE.txt)                                                    | `package/LICENSE` in the [Lucide archive](https://registry.npmjs.org/lucide-react/-/lucide-react-0.456.0.tgz), including its Feather attribution.                                                                                                                                                                                                                                              |
| `class-variance-authority@0.7.1`                                 | [Apache License 2.0](./licenses/class-variance-authority-LICENSE.txt)                                         | Complete `package/LICENSE` in the [package archive](https://registry.npmjs.org/class-variance-authority/-/class-variance-authority-0.7.1.tgz), including the author's copyright notice.                                                                                                                                                                                                        |

The panels dependency also brings the following retained package texts. Monaco belongs to the
upstream editor panel; it is not a new traces.gl editor feature. The 9.4.0-based Vite demo build kept
editor code out of the viewer JavaScript but emitted unreferenced editor worker/font assets;
their notices are retained too. Recheck the final 9.4.1-based build: package installation and shipped
build assets are separate checks.

| Component                         | Retained text                                                                                                                          | Verified source                                                                                                                                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@deck.gl-community/panels@9.4.0` | [MIT license](./licenses/deck-gl-community-panels-LICENSE.txt)                                                                         | `package/LICENSE` in the [panels archive](https://registry.npmjs.org/@deck.gl-community/panels/-/panels-9.4.0.tgz). It matches the community source-root notice, rather than the infovis package notice.                        |
| `monaco-editor@0.53.0`            | [MIT license](./licenses/monaco-editor-LICENSE.txt) and [complete third-party notices](./licenses/monaco-editor-ThirdPartyNotices.txt) | `package/LICENSE` and `package/ThirdPartyNotices.txt` in the [Monaco archive](https://registry.npmjs.org/monaco-editor/-/monaco-editor-0.53.0.tgz).                                                                             |
| `@types/trusted-types@1.0.6`      | [MIT license](./licenses/trusted-types-LICENSE.txt)                                                                                    | `trusted-types/LICENSE` in the [1.0.6 archive](https://registry.npmjs.org/@types/trusted-types/-/trusted-types-1.0.6.tgz), retained for the panel dependency. The website's separate 2.0.7 copy left the lockfile with Mermaid. |

The full composite license files are retained without deciding that every component they mention is
present in every traces.gl artifact. The source ledger separately records which source-level
notices apply to the inventoried copied or adapted code; retaining a repository license alone does
not establish that mapping.

## Community 9.4.1 release-source evidence

The lockfile now resolves the community infovis, panels and widgets packages to 9.4.1. Their retained
license texts are checked against the exact
[9.4.1 release source](https://github.com/visgl/deck.gl-community/tree/8f7eb2bd9202ec60f208671ad017225178f8ca6d),
not against the 9.4.1 npm archives. Resolving the lockfile does not verify package contents or runtime
behavior. Archive-byte verification, installed-package checks and validation of the final build
remain pending.

| Component                                 | Retained text                                                            | Verified release-source file                                                                                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@deck.gl-community/infovis-layers@9.4.1` | [MIT license](./licenses/deck-gl-community-LICENSE.txt)                  | [modules/infovis-layers/LICENSE](https://github.com/visgl/deck.gl-community/blob/8f7eb2bd9202ec60f208671ad017225178f8ca6d/modules/infovis-layers/LICENSE).                                       |
| `@deck.gl-community/panels@9.4.1`         | [MIT license](./licenses/deck-gl-community-panels-LICENSE.txt)           | [Repository LICENSE](https://github.com/visgl/deck.gl-community/blob/8f7eb2bd9202ec60f208671ad017225178f8ca6d/LICENSE).                                                                          |
| `@deck.gl-community/widgets@9.4.1`        | [Complete MIT license](./licenses/deck-gl-community-widgets-LICENSE.txt) | [modules/widgets/LICENSE](https://github.com/visgl/deck.gl-community/blob/8f7eb2bd9202ec60f208671ad017225178f8ca6d/modules/widgets/LICENSE), retaining both Uber and vis.gl contributor notices. |

## Retained source-revision licenses

The upstream repository's root license can differ from the license in its published package. In
particular, the community source revisions below carry the 2020 vis.gl / LF Projects notice, while
the verified infovis 9.4.0 archive carries a 2022–2025 contributor notice. Both complete texts are
retained.
The following public root files were fetched at the exact revisions and compared byte-for-byte;
the manifest's SHA-256 values identify the retained texts.

| Source family            | Retained text                                                                                                                                         | Verified root `LICENSE` files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| deck.gl-community source | [Source-root MIT license](./licenses/deck-gl-community-source-LICENSE.txt), distinct from the [npm license](./licenses/deck-gl-community-LICENSE.txt) | Identical at [1eefded5](https://github.com/visgl/deck.gl-community/blob/1eefded5229e04dbab0a15f0e2f480c9bf87be69/LICENSE), [2019392b](https://github.com/visgl/deck.gl-community/blob/2019392bca135d0d80c75eca888553377ac36a40/LICENSE), [93b97cc3](https://github.com/visgl/deck.gl-community/blob/93b97cc3793af8d639066b07b843085df877d987/LICENSE), [635bb230](https://github.com/visgl/deck.gl-community/blob/635bb230a6295d789e8c6162f28e5f238b642c4a/LICENSE), [a8ec3416](https://github.com/visgl/deck.gl-community/blob/a8ec3416c8812d7721b0ccc3eb8e5b5bb2d96430/LICENSE), and [8bf4df4b](https://github.com/visgl/deck.gl-community/blob/8bf4df4bba30ba6e86f8e104ecba18e0cef584c8/LICENSE). |
| deck.gl source           | [MIT license](./licenses/deck-gl-widgets-LICENSE.txt), identical to the retained npm text                                                             | [5eded84b](https://github.com/visgl/deck.gl/blob/5eded84b438eef83387dc6579c51670389053602/LICENSE).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| loaders.gl source        | [Complete license file](./licenses/loaders-gl-LICENSE.txt), identical to the retained npm text                                                        | Identical at [00bf91b3](https://github.com/visgl/loaders.gl/blob/00bf91b3bbfcefdd1379ff96e0f0f1fb67bc9531/LICENSE) and [300b97f8](https://github.com/visgl/loaders.gl/blob/300b97f8fc589432c72e33f40c2227db4b318b1d/LICENSE).                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

These root-text checks do not establish individual files' origins or replace file-specific
attribution. The [source ledger](./SOURCE_PROVENANCE.md) records the completed source mappings,
project-written local changes and bounded inventory scope.

## Runtime and website coverage

The delivery checker requires a retained-text record for every external runtime package/version in
the lockfile, including nested and optional runtime dependencies. A new uncovered runtime dependency
therefore fails notice staging and verification. This is a conservative baseline, not a claim that
every runtime dependency is bundled or that a package marked `dev` cannot reach the browser.

The manifest also covers reviewed website and UI families, including Radix, Floating UI, TanStack,
Docusaurus, local search and syntax highlighting. Some supporting build/type packages are
included conservatively. Embedded components, such as the search plugin's Lunr implementation and
the DuckDB worker's SHA-256 implementation, are recorded under their containing package rather than
inventing a dependency that is absent from the lockfile.

The exact package/version-to-text mappings and verification basis are in
[`license-sources.json`](./license-sources.json). Existing installed-package comparisons are
preparatory evidence; they do not replace final installation and build checks against the approved
lockfile.

## DuckDB MVP components

The demo imports only `duckdb-mvp.wasm` and `duckdb-browser-mvp.worker.js` from
`@duckdb/duckdb-wasm@1.32.0`. Its SQL setup disables external access and automatic extension
installation/loading. A read-only check of the installed MVP binary reports DuckDB 1.4.3,
source `d1dc88f950`, platform `wasm_mvp`, and only `core_functions` as statically linked. The existing
demo/site copies match that installed binary; this does not validate a newly rebuilt release.

| Source/build component         | Pinned evidence and retained texts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DuckDB-Wasm wrapper and engine | [Wrapper release](https://github.com/duckdb/duckdb-wasm/tree/a20b8290e79e37a7b914e62621aa412d69ba95fc), [engine submodule](https://github.com/duckdb/duckdb/tree/d1dc88f950d456d72493df452dabdcd13aa413dd), and [native link configuration](https://github.com/duckdb/duckdb-wasm/blob/a20b8290e79e37a7b914e62621aa412d69ba95fc/lib/cmake/duckdb.cmake). The engine's MIT text matches the retained wrapper text. Engine dependency licenses and supplementary copyright blocks are recorded individually in the manifest. |
| Native Arrow                   | [Submodule](https://github.com/apache/arrow/tree/6a2e19a852b367c72d7b12da4d104456491ed8b7) and [build configuration](https://github.com/duckdb/duckdb-wasm/blob/a20b8290e79e37a7b914e62621aa412d69ba95fc/lib/cmake/arrow.cmake). Its complete LICENSE/NOTICE match the already retained Arrow texts. IPC is enabled; optional dataset, Parquet and compression integrations are disabled.                                                                                                                                  |
| RapidJSON                      | [Submodule](https://github.com/Tencent/rapidjson/tree/973dc9c06dcd3d035ebd039cfb9ea457721ec213) and [headers-only configuration](https://github.com/duckdb/duckdb-wasm/blob/a20b8290e79e37a7b914e62621aa412d69ba95fc/lib/cmake/rapidjson.cmake), with the complete composite license retained. Its JSON-checker test material is not part of this target.                                                                                                                                                                  |
| C/C++ runtime                  | [Release build workflow](https://github.com/duckdb/duckdb-wasm/blob/a20b8290e79e37a7b914e62621aa412d69ba95fc/.github/workflows/main.yml) selects Emscripten 3.1.71. Retained texts cover [that pinned toolchain](https://github.com/emscripten-core/emscripten/tree/35632d66a678851091855f87261b9cb651e81c72), musl, libc++, libc++abi and compiler-rt.                                                                                                                                                                    |
| Worker JavaScript              | The worker's embedded `js-sha256@0.11.1` is covered by its full upstream MIT text, separately from the native components.                                                                                                                                                                                                                                                                                                                                                                                                  |

This scope does not include unused EH/COI variants or separately downloadable optional extensions.
Complete composite licenses can mention more material than this build contains; retaining them does
not assert that every listed component ships or that every alternative license applies. Supplementary
Fast_float and PostgreSQL scanner/node copyright blocks are retained verbatim, with exact source
ranges in the manifest. Verify the final built assets against this scope before distribution.

## Website source availability

The current dependency set excludes Mermaid and its optional ELK layout integration. Their
package-only license texts are no longer part of this notice bundle. This does not retroactively
change the notice requirements for previously generated artifacts that include those packages.

Installed dependencies and old website output can still contain Mermaid or ELK. Rebuild the final
website from the reviewed lockfile and verify that their code and assets are absent before relying
on this exclusion. Previously generated artifacts must retain the notices applicable to their
actual contents.

The `lunr-languages` MPL-1.1 text is retained conservatively. The current search configuration uses
the plugin's English default, which does not add its conditional language-module imports. Do not
treat its presence in the lockfile or notice bundle as proof that those modules ship; recheck if
the language configuration changes. The search plugin's embedded Lunr implementation is separately
covered by its MIT text.

## Coverage limits and remaining checks

The [repository notices](../THIRD_PARTY_NOTICES.md) separately describe demo fixtures, standards
marks, and source classification. The [dependency inventory](../THIRD_PARTY_DEPENDENCIES.md)
includes development/build tools as well as runtime dependencies. Neither npm's classification nor
an SPDX label proves that a package is absent from a browser bundle or that its notices are complete.

Before publication:

- Reconcile the final package, demo and website contents against the retained set, including worker,
  font and WebAssembly assets. A lockfile coverage check cannot discover code embedded inside a
  dependency or prove which modules survived bundling.
- Check newly emitted website/browser code even when npm calls its package a development dependency.
  Generated `*.LICENSE.txt` comment extracts are useful evidence, not a completeness check or a
  replacement for required full license texts. Verify the source-availability basis for any
  copyleft components actually included in the final build, and confirm that removed diagram
  dependencies have not survived in stale output.
- Reconfirm the DuckDB engine/build and redistributed variants when its version or asset imports
  change. The wrapper-project MIT license alone does not enumerate its compiled components.
- Preserve applicable file-level copyright and attribution notices for copied or adapted source,
  including notices that are more specific than the upstream repository's root license.

The manifest and delivery checks verify runtime baseline coverage and the selected files' versions,
hashes and presence. They do not automatically discover missing licensors, prove complete website
or native-component coverage, establish trademark rights, or constitute release approval.

### Verify the artifacts users receive

| Check                                               | What it verifies                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `npm run licenses:check` and `npm run test:notices` | Source inventory consistency, actual retained-text/runtime coverage and regression tests for delivery.              |
| `npm run notices:check`                             | Checks canonical text hashes, locked runtime coverage and notice links without installing dependencies or building. |
| `npm run build`                                     | The package stages its notice bundle and the website checks the exact notice bytes in its completed output.         |
| `npm run package:smoke`                             | A locally packed and unpacked npm tarball includes the canonical notices and works in an isolated consumer.         |
| Open the built site's Third-party notices page      | The footer/page links and full texts are reachable under the intended deployment base path.                         |

The consumer smoke check installs dependencies into a temporary consumer, so run it only when that
installation is permitted. These commands do not publish a package or deploy a website. A passed
fixture test or source-only staging check is not evidence that a fresh production build passed.

Keep retained texts byte-identical to their recorded sources. When a covered dependency changes,
verify the corresponding source files and update the manifest. Do not reformat license text or
replace a complete upstream notice file with a generic license template.

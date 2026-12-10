# Package consumer fixture

This fixture typechecks representative types from every public `traces.gl` JavaScript entry point
and Vite-builds those entry points plus the stylesheet from the packed tarball.

The build also rejects Monaco editor modules in its JavaScript chunks. The shared panel package
installs Monaco for its optional editor; Vite can still emit unreferenced editor worker/font assets
while removing the editor from the viewer code. Those assets have retained notices. Exported
fixture helpers exercise declaration compatibility during typechecking; behavior and
shared-manager identity are executed by the library unit tests.

`skipLibCheck` is disabled so the consumer must pass strict checking of both package and dependency
declarations. The package smoke script also checks each published declaration graph independently
and parses every packed `traces.gl` declaration for local-path leaks, unresolved relative targets,
and undeclared bare dependencies. No upstream diagnostic exceptions are allowed.

The fixture also sets `types: []` so transitive `@types/*` packages hoisted by npm cannot mask an
ambient type leak. Published declarations that need ambient types must opt into them explicitly.

The smoke test also verifies the unpacked tarball's `dist/notices` against the canonical source
bytes, checks retained license hashes and versions, and rejects missing, stale, or extra notice
files. Local notice links must resolve inside the artifact. The package prepack check rejects a
stale bundle; run the package build after updating the canonical notices.

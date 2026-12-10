# Contributing

traces.gl is still preparing its first public release. Issue and pull-request workflows will be
enabled when the repository is approved for publication.

For now, changes should include focused tests and pass:

```bash
npm run format
npm run types
npm test
npm run build
```

Keep trace ingestion and prepared render state independent of application-specific APIs. Rendering
components should consume prepared immutable data instead of repeating graph traversal or layout
work during React or deck.gl renders.

## Distribution notices

Keep source notices in `THIRD_PARTY_NOTICES.md`, the generated dependency inventory, fixture
provenance, and `third-party/`. Retained license texts must remain byte-identical to the sources
recorded in `third-party/license-sources.json`; review their evidence when a covered dependency
version changes. This selected inventory does not replace the separate source-provenance records
and final artifact review.

The package build stages these files under `dist/notices`, and `npm pack` rejects missing or stale
copies. Website build and development commands stage the same hierarchy under `static/notices`;
the production build checks the copies actually delivered in `build/notices`. Do not edit those
generated directories. Run `npm run test:notices`, `npm run build`, and `npm run package:smoke`
after changing canonical notices or their delivery.

Every locked runtime package/version needs a retained-text record; notice staging rejects uncovered
runtime dependencies. Website code marked as a development dependency and components embedded in
workers or WebAssembly still need separate coverage review. See the [artifact checks and coverage
limits](./third-party/README.md#coverage-limits-and-remaining-checks). Run `npm run notices:check` to
check the current source texts and runtime coverage without an install or build. The consumer smoke check creates
a local tarball and installs a temporary consumer; it does not publish the package.

## Source provenance

### Reuse before retaining source

Apply this rule before adding or reviewing a local copy of ecosystem code:

| Situation                                                     | Action                                                                                                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Unused code, obsolete documentation or a disconnected example | Check imports, public exports, documentation links and build entrypoints, then delete the file and its inventory row.                   |
| Used code with a compatible published export                  | Import the supported public API and remove the duplicate implementation. Keep tests for the behavior our callers depend on.             |
| No compatible published export yet                            | Record the exact package/API or behavior blocking replacement, and the upstream change needed. Do not add private package-path imports. |
| A necessary local extension                                   | Delegate shared behavior upstream and keep only the adapter or extension, with focused compatibility tests.                             |

Wrappers and import facades are **adapters, not forks**. File inventory totals are not fork counts.
A byte-identical source match is a replacement candidate, not proof of a compatible published API:
check transitive behavior, supported exports and the locked version. Do not remove a public API just
because this repository has no caller. Keep useful API documentation and required attribution;
deleting an unused file does not establish the origin of any retained code.

### Evidence for retained code

The [per-file source inventory](./third-party/SOURCE_PROVENANCE.md) separates imports and adapters,
identified adaptations, licensed public baselines and project-authored components or additions.
Record any newly unresolved origin explicitly. Update the relevant row when changing a covered
file; a public comparison link alone does not establish original authorship or copying direction.
Keep existing copyright and license headers.

Run `npm run provenance:check` to verify path coverage and commit-pinned source references. It is
also part of `npm run licenses:check` and `npm test`. This check includes supporting tests, docs,
examples and disabled files in the inventoried directories. It reports any pending source evidence
explicitly; zero pending records is not release approval and does not prove the absence of unmarked
copies.

Keep public source citations and concise provenance conclusions in the release tree. Detailed
confirmations, private source history and approval records belong in the private review packet.
Before publication, ensure the records cover the final tree and obtain separate review of the
distributed artifacts.

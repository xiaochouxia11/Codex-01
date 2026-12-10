# Release readiness

This public checklist tracks packaging and publication quality for traces.gl. Private provenance,
review, and approval records are intentionally kept outside this repository.

## Remaining release work

- Confirm the final source tree matches the completed [source provenance inventory](./third-party/SOURCE_PROVENANCE.md),
  and complete the separate dependency and redistributed-component notice review. Recorded
  provenance and passing inventory checks are not Legal/IP approval.
- Review the traces.gl name and unscoped `traces.gl` npm package with the appropriate IP reviewers.
- Remove the package's `private` flag only after publication is approved.
- Rerun the implemented distributable CSS, notice-delivery and npm-package consumer smoke tests on
  the final candidate; record that exact commit, tree and archive checksum in the private packet.
- Keep public examples, fixtures, and docs free of private terminology and document their
  source/license provenance.
- Publish the approved source snapshot into a fresh, clean-history repository. Do not make the
  staging repository public or copy its old branches, tags, issues, or pull-request history;
  removing a file from the current tree does not remove its earlier contents from Git history.
- Scan the exact source archive, compressed fixtures, package contents, and generated website
  assets. Review unexplained identifiers and generated metadata as well as known private terms;
  preserve legitimate public attribution and required license notices.
- Rebuild website artifacts with the approved public origin and base path. Local-preview URLs
  and their generated canonical, social, and agent-documentation links are not release artifacts.
- Review untrusted trace parsing, HTML rendering, resource limits, and external-viewer handoff with
  security reviewers.
- Add npm trusted publishing only after the repository and package are approved.
- Add GitHub Pages deployment only after the demo is approved for external hosting.
- Add the GitHub Actions CI workflow after publication configuration is ready.

# Panels

`traces.gl/panels` combines published deck.gl-community primitives with the viewer's compatibility
layer. Generic command, settings, and keyboard-shortcut implementations, `IconButton`,
`WidgetTooltip`, and the `ToastManager` class come from the public `@deck.gl-community/panels` 9.4.1
entrypoint. Existing local module paths forward to those implementations rather than maintaining
separate copies.

URL parsing and descriptor serialization also use the released helpers. The search-parameter
serializer retains a small wrapper so timestamp colons remain readable in existing links.

Command, settings, and keyboard-shortcut managers and their singleton instances share upstream
identity. A command registered through either package is visible to both; consumers must not
introduce a second registry. Small type and normalization adapters preserve traces.gl's existing
settings metadata and keyboard-manager API.

The `ToastManager` class also shares upstream identity, but `toastManager` is one traces.gl-owned
instance. Its queue, timers and duplicate-key replacement remain separate from the upstream
singleton. Existing local toast widgets and callers continue to use this instance.

Legacy panel containers, settings presentation, and toast rendering remain local. Importing the
generic managers does not change their presentation or lifecycle. Source remains organized under
`src/community/panels` with `lib` and `panels` sibling folders.

Panel definitions such as `SqlSchemaDocumentationPanel` accept app-owned typed data and can be
mounted in the shared modal, sidebar, tabbed, column, or accordion containers. This keeps content
rendering reusable while allowing each application to own its domain-specific registry and trigger.

## Docs

- [Managers and utilities](./api-reference/managers/README.md): command, keyboard shortcut,
  settings, toast, and URL parameter utilities.
- [Widgets](../widgets/README.md): generic deck.gl HTML widgets that consume panel primitives.

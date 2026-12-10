# Widgets

`traces.gl/widgets` ships a local partial copy of HTML widgets that can be mounted into
deck.gl view corners.

Most of these widgets extend `Widget` from `@deck.gl/core` and render Preact content into the deck
overlay. They are independent of host application state and trace-specific data models.

## Publicly exported widgets

These are re-exported from `src/community/widgets/index.ts`:

- [HeapMemoryWidget](./heap-memory-widget.md)
- `CommandToggleWidget` and `CommandResetViewWidget` for controls that expose static action methods
  and accept caller-owned tooltip HTML.
- [ModalWidget and panel containers](./modal-widget.md)
- [OmniBoxWidget](./omni-box-widget.md)
- [Studio settings widget and panel](./studio-settings-widget.md)
- [TimeMeasureWidget](./time-measure-widget.md)
- [ToastWidget](./toast-widget.md)

## Related managers

Panel surfaces wrap manager libraries rather than requiring low-level widgets to import them:

- [KeyboardShortcutsManager](../../../panels/api-reference/managers/keyboard-shortcuts-manager.md)
- [SettingsManager](../../../panels/api-reference/managers/settings-manager.md)
- [ToastManager](../../../panels/api-reference/managers/toast-manager.md)

## Panel composition

`ModalWidget`, `TabbedPanel`, `TabbedPanelContainer`, and related panel helpers live under
`src/community/panels/panels` and
`src/community/panels/panels/preact`.

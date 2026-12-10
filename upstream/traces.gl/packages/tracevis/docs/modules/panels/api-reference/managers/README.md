# Managers And Utilities

These pages document the UI-agnostic helper functionality that powers local panels and widgets.

## Managers

- [KeyboardShortcutsManager](./keyboard-shortcuts-manager.md)
- [CommandManager](./command-manager.md)
- [SettingsManager](./settings-manager.md)
- [ToastManager](./toast-manager.md)
- [URL Parameters](./url-parameters.md)

## Relationship to widgets

- `ModalWidget` and `PanelSidebar` bind their open shortcuts with `KeyboardShortcutsManager`.
- `CommandManager` lets shortcuts and host surfaces invoke the same command ids without duplicating action logic.
- `StudioSettingsPanel` renders controls, while `SettingsManager` handles change tracking and propagation.
- `ToastWidget` renders the stack, while `ToastManager` owns toast lifecycle and subscriptions.
- URL parameter descriptors keep deep-link parsing, serialization, and documentation sourced from one app-provided list.

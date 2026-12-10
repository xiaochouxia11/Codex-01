# Keyboard Shortcuts (lib)

Utilities for describing and matching keyboard shortcuts in the trace UI. This module is
UI-agnostic and can bind shortcuts for `ModalWidget`, `PanelSidebar`, or host-owned controls.

## Exports

- `KeyboardShortcutDisplayPair`: metadata for rendering two related shortcuts on one panel row
- `KeyboardShortcut`: shortcut shape used across the app
- `DEFAULT_SHORTCUTS`: baseline shortcut list (e.g. show shortcuts)
- `isShortcutMatchingKeyEvent(e, shortcut)`
- `findShortcutMatchingKeyEvent(e, shortcuts)` (prefers the most specific matching shortcut)
- `formatKey(key)` and `keyCharacter`
- `KeyboardShortcutsManager` / `KeyboardShortcutsManagerDocument`

## Usage

```ts
import {
  DEFAULT_SHORTCUTS,
  findShortcutMatchingKeyEvent,
  KeyboardShortcutsManager,
} from 'traces.gl/panels';
```

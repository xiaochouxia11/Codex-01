# KeyboardShortcutsManager

`KeyboardShortcutsManager` is the UI-agnostic helper that binds a list of `KeyboardShortcut`s to a `mjolnir.js` `EventManager`.

It lives in:

- `src/community/panels/lib/keyboard-shortcuts/keyboard-shortcuts-manager.ts`

## Related exports

The keyboard-shortcuts helper package also exports:

- `KeyboardShortcut`
- `DEFAULT_SHORTCUTS`
- `isShortcutMatchingKeyEvent(...)`
- `findShortcutMatchingKeyEvent(...)`
- `formatKey(...)`
- `KeyboardShortcutsManagerDocument`

## `KeyboardShortcut`

```ts
type KeyboardShortcut = {
  key: string;
  commandKey?: boolean;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  commandId?: string;
  dragMouse?: boolean;
  displaySection?: 'navigation' | 'interaction' | 'commands' | 'settings';
  displayInputs?: Array<{
    kind: 'keyboard' | 'mouse' | 'trackpad';
    label: string;
    modifiers?: Array<'command' | 'ctrl' | 'shift' | 'alt'>;
    icon?: 'keyboard' | 'mouse-drag' | 'trackpad-click' | 'trackpad-pan' | 'trackpad-zoom';
  }>;
  displayPair?: {
    id: string;
    position: 'primary' | 'secondary';
    description: string;
  };
  name: string;
  description: string;
  onKeyPress?: () => void;
};
```

## Behavior

`KeyboardShortcutsManager`:

- stores a shortcut list
- subscribes to `keydown` on the provided `EventManager`
- finds the most specific matching shortcut for an incoming key event
- invokes `commandManager.executeCommand(shortcut.commandId)` when `commandId` is set
- otherwise invokes `shortcut.onKeyPress()` when a match is found
- records formatted shortcut labels by `commandId` for host or panel tooltip rendering

`KeyboardShortcutsManagerDocument` does the same thing against `document.addEventListener('keydown', ...)` instead of deck's event manager.

Host applications and panel surfaces may use `KeyboardShortcutsManager.getKeyHTML(commandId)` to
build tooltip HTML. Low-level files in `widgets/` should receive rendered tooltip content from the
caller instead of importing this manager.

## Usage

```ts
const manager = new KeyboardShortcutsManager(eventManager, shortcuts);
manager.start();

// later
manager.stop();
```

## Relationship to panels and widgets

`ModalWidget` and `PanelSidebar` use this manager to bind their open shortcuts. Applications can
pair it with `KeyboardShortcutsPanel` when they also need shortcut discovery UI.

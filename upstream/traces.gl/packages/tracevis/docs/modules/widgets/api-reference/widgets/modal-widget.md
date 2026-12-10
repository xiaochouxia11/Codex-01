# ModalWidget and Widget Panels

`ModalWidget` is a deck.gl HTML widget for composing modal help surfaces from reusable widget
panels. The implementation is kept under the local community module path:

- `src/community/panels/panels/modal-widget.tsx`
- `src/community/panels/panels/panel-containers.tsx`
- `src/community/panels/panels/preact/icon-button.tsx`

These paths keep panel composition separate from application-specific widgets so the code can be
evaluated as a standalone deck.gl widget utility.

## Composition

`ModalWidget` accepts either a single `panel` or a structured `container`. A host application can
use a tab container with:

- `KeyboardShortcutsPanel` for keyboard, mouse, and trackpad interactions.
- `URLParametersPanel` for URL deep-link parameters.
- `CommandDocumentationPanel` for registered commands, including User and Automation availability
  columns, command ids beneath labels/descriptions, duplicate action aliases merged into one row,
  and any automation surfaces installed with `CommandManager.installAutomation(...)`. Installed
  automation entries include a command execution example.
- `DocumentationLinksPanel` for app-provided documentation/resource links. Its tab title is `Docs`.

```ts
const widget = new ModalWidget({
  id: 'tracevis-help',
  title: 'Help',
  triggerLabel: 'Help',
  container: {
    kind: 'tabs',
    props: {
      panels: [
        new KeyboardShortcutsPanel({ keyboardShortcuts }),
        new URLParametersPanel({ urlParameters }),
        new CommandDocumentationPanel({ manager: commandManager }),
        new DocumentationLinksPanel({ links }),
      ],
    },
  },
});
```

## Presentation Modes

The default modal presentation is blocking. It renders the standard backdrop and prevents pointer
interaction with the deck until the panel is closed.

For modeless deck tools, set `presentation: 'floating'`. Floating modals render without a backdrop,
keep pointer events scoped to the trigger and panel, and let pointer events outside the panel pass
through to the deck. Escape handling and the close button still close the panel.

```ts
const widget = new ModalWidget({
  id: 'tracevis-studio-settings',
  title: 'Settings',
  triggerLabel: 'Settings',
  presentation: 'floating',
  panel: createStudioSettingsPanel({
    schema,
    settings,
    onSettingsChange,
  }),
});
```

Floating modals can opt into dragging by setting `draggable: true`. Use `dragHandleSelector` when
only part of the panel should start drags, such as a custom title bar rendered by the panel content.
Set `dialogPlacement: 'left'` when a floating tool should open against the left edge instead of
covering the center of the deck.

```ts
const widget = new ModalWidget({
  id: 'tracevis-studio-settings',
  title: 'Settings',
  triggerLabel: 'Settings',
  presentation: 'floating',
  dialogPlacement: 'left',
  draggable: true,
  dragHandleSelector: '[data-studio-settings-drag-handle="true"]',
  panel,
});
```

## Host Panels

`CommandDocumentationPanel`, `DocumentationLinksPanel`, and the interaction icon helpers are
optional host-facing panels layered on the same primitives. Keep product-specific behavior in host
packages instead of adding it to the generic panel primitives.

# ToastWidget

`ToastWidget` is a deck.gl HTML widget that renders a compact toast stack in the deck overlay.

It is exported from `src/community/widgets/index.ts`.

## Import

```ts
import { toastManager } from 'traces.gl/panels';
import { ToastWidget } from 'traces.gl/widgets';

import type { ToastEntry, ToastKind, ToastRequest } from 'traces.gl/panels';
```

## Types

```ts
export type ToastKind = 'info' | 'warning' | 'error';

export type ToastRequest = {
  type: ToastKind;
  title?: string;
  message: string;
  key?: string;
};

export type ToastEntry = ToastRequest & {
  id: string;
  createdAtMs: number;
};
```

## Props

```ts
type ToastWidgetProps = WidgetProps & {
  placement?: WidgetPlacement;
  showBorder?: boolean;
};
```

Default props:

- `id: 'toast'`
- `placement: 'bottom-right'`
- `showBorder: false`

## Behavior

- Subscribes to the traces.gl-owned `toastManager` singleton, separate from the upstream queue.
- Renders up to the currently active toast entries.
- Supports dismiss buttons per toast.
- Applies type-specific iconography and accent colors.
- Uses deck widget theme variables for integration with the host UI.

## Usage

```ts
new Deck({
  widgets: [new ToastWidget()],
});

toastManager.toast({
  type: 'warning',
  title: 'Build delayed',
  message: 'Dependency graph refresh is still running',
  key: 'build-status',
});
```

## Related manager

See [ToastManager](../../../panels/api-reference/managers/toast-manager.md) for the lifecycle and
subscription model behind the rendered toast stack.

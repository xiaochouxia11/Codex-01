# ToastManager

`ToastManager` is the UI-agnostic lifecycle manager behind local widget toast notifications. The
class and its types are re-exported from the public `@deck.gl-community/panels` 9.4.1 API through
`traces.gl/panels`.

The `toastManager` singleton is one traces.gl-owned instance of that class, created in
`src/community/panels/lib/toasts/toast-manager.ts`. It does not share the upstream singleton's
queue, timers or duplicate-key replacement. Use this instance with the traces.gl `ToastWidget`;
notifications sent to the upstream singleton are not part of that widget's queue.

## Types

```ts
type ToastKind = 'info' | 'warning' | 'error';

type ToastRequest = {
  type: ToastKind;
  title?: string;
  message: string;
  key?: string;
};

type ToastEntry = ToastRequest & {
  id: string;
  createdAtMs: number;
};
```

## Behavior

`ToastManager` owns:

- the active toast list
- listener subscriptions
- auto-dismiss timers
- duplicate-key replacement
- max-visible-toast enforcement

Important defaults:

- max visible toasts: `3`
- auto-dismiss: `info` 4s, `warning` 6s, `error` 8s
- keyed toasts replace an existing toast with the same `key`

## Main methods

- `toast(request)`
- `dismiss(toastId)`
- `clear()`
- `getToasts()`
- `subscribe(listener)`

## Usage

```ts
import { toastManager } from 'traces.gl/panels';

const id = toastManager.toast({
  type: 'info',
  title: 'Loaded',
  message: 'Trace metadata is ready',
  key: 'trace-load',
});

const unsubscribe = toastManager.subscribe((toasts) => {
  console.log(toasts);
});

// later
toastManager.dismiss(id);
unsubscribe();
```

## Relationship to `ToastWidget`

`ToastWidget` is only the rendered deck overlay. `ToastManager` is the source of truth and can be used even when no widget is mounted yet.

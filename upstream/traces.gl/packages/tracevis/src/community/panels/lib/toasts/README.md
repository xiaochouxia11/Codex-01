# Toasts (lib)

Shared toast manager exports for the trace UI. This module is UI-agnostic, can be used without widgets, and is designed to work seamlessly with the `ToastWidget` when you want rendering.

The class and types are forwarded from the public `@deck.gl-community/panels` 9.4.1 API. The
`toastManager` export is one traces.gl-owned instance, not the upstream singleton; local callers
and `ToastWidget` share this isolated notification queue.

## Exports

- `toastManager` singleton
- `ToastManager` class
- `ToastEntry`, `ToastKind`, `ToastRequest` types

## Usage

```ts
import { toastManager } from 'traces.gl/panels';

toastManager.toast({
  type: 'info',
  title: 'Example',
  message: 'Hello from a toast',
  key: 'example-toast',
});
```

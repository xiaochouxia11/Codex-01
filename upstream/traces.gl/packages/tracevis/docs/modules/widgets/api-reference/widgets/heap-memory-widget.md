# HeapMemoryWidget

`HeapMemoryWidget` is a small diagnostic widget that displays browser page-memory or JS heap usage
in gigabytes.

It is exported from `src/community/widgets/index.ts`.

## Import

```ts
import { HeapMemoryWidget } from 'traces.gl/widgets';
```

## Props

```ts
type HeapMemoryWidgetProps = WidgetProps & {
  placement?: WidgetPlacement;
  pollIntervalMs?: number;
};
```

## Behavior

- Prefers `performance.measureUserAgentSpecificMemory()` when the page is cross-origin isolated.
- Falls back to `window.performance.memory` when modern measurements are unavailable or fail.
- Displays modern page memory or legacy used heap in GB.
- Uses a background gradient to show used, reserved, and remaining capacity.
- Falls back to `N/A` when the browser does not expose heap metrics.
- Enforces a minimum effective poll interval of 500ms for legacy counters and 30 seconds for
  asynchronous page-memory measurements.

Default props:

- `id: 'heap-memory'`
- `placement: 'top-right'`
- `pollIntervalMs: 2000`

## Usage

```ts
new Deck({
  widgets: [new HeapMemoryWidget({ pollIntervalMs: 1000 })],
});
```

## Notes

This is a debugging/observability widget. Modern page-memory measurements require a supported,
cross-origin-isolated browser; legacy heap counters are used as a compatibility fallback.

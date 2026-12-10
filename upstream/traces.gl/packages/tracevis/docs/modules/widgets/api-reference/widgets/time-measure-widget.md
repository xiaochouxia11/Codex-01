# TimeMeasureWidget

`TimeMeasureWidget` is an interactive measurement widget for selecting a time range directly from a deck trace view.

It is exported from `src/community/widgets/index.ts`.

## Import

```ts
import { TRACEVIS_TIME_MEASURE_COMMAND_ID, TimeMeasureWidget } from 'traces.gl/widgets';

import type {
  TimeMeasureRange,
  TimeMeasureSelectionState,
  TimeMeasureWidgetProps,
} from 'traces.gl/widgets';
```

## Types

```ts
type TimeMeasureRange = { startTimeMs: number; endTimeMs: number };

type TimeMeasureSelectionState = {
  phase: 'idle' | 'selecting-start' | 'selecting-end' | 'selected';
  cursorTimeMs: number | null;
  draftStartTimeMs: number | null;
  range: TimeMeasureRange | null;
  hoveredBoundary?: 'start' | 'end' | null;
  adjustingBoundary?: 'start' | 'end' | null;
};
```

## Props

```ts
type TimeMeasureWidgetProps = WidgetProps & {
  placement?: WidgetPlacement;
  viewId?: string | null;
  eventViewId?: string | string[] | null;
  projectionViewId?: string | null;
  label?: string;
  activeLabel?: string;
  commandId?: string;
  renderTooltipHTML?: ({ widget }: { widget: TimeMeasureWidget }) => HTMLElement | string;
  onActivate?: () => void;
  onDeactivate?: () => void;
  onRangeChange?: (range: TimeMeasureRange | null) => void;
  onSelectionChange?: (selection: TimeMeasureSelectionState) => void;
};
```

Default props:

- `id: 'time-measure'`
- `placement: 'top-left'`
- `eventViewId: 'main'`
- `projectionViewId: 'main'`

## Behavior

- Renders a toolbar button for entering measurement mode.
- Positions its tooltip toward the deck for both left- and right-aligned placements.
- Supports click-based two-step range selection.
- Supports Shift-drag selection directly in the target view.
- Supports dragging either boundary of an existing range without requiring a modifier key.
- Emits incremental `onSelectionChange` updates while the user is dragging, selecting, or hovering
  a completed boundary.
- Calls `onRangeChange` only when a completed range is committed or cleared, not for each
  intermediate boundary-drag position.
- Cancels new selections on `Escape` and restores the previous completed range when boundary
  adjustment is canceled.
- Preserves secondary-button gestures for the host deck controller.
- Works with standalone deck.gl canvas roots, React-managed event roots, and asynchronous picking.
- Tracks separate event and projection views so input and coordinate projection can be decoupled.
- Exposes `TimeMeasureWidget.performAction({ widget })` so applications can wire commands outside
  the low-level widget.
- Exports `TRACEVIS_TIME_MEASURE_COMMAND_ID` for toolbars that execute the built-in command without
  hard-coding its stable id.

## Usage

```ts
new TimeMeasureWidget({
  onRangeChange: (range) => setSelectedRange(range),
  onSelectionChange: (selection) => setMeasureState(selection),
});
```

## Related surface

The selected range and interaction state can be passed to `TimeMeasureLayer` or to any other
compatible renderer. The widget does not depend on a specific measurement layer.

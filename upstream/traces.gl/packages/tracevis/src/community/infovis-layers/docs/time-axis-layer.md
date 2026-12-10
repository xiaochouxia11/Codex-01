# TimeAxisLayer

A deck.gl composite layer that renders a horizontal axis with automatically spaced tick marks and labels.

## Props

`TimeAxisLayerProps` includes `CompositeLayerProps` plus selected `TextLayerProps` (`characterSet`, `fontFamily`, `fontSettings`, `fontWeight`) and adds:

- `mode: 'timestamp' | 'duration'`: render absolute timestamps or relative durations.
- `unit: 's' | 'ms'`: length of time per 1 world unit on the x axis.
- `minX`: optional minimum x value to render ticks.
- `maxX`: optional maximum x value to render ticks.
- `minY`: optional Y coordinate where grid lines start.
- `maxY`: optional Y coordinate where grid lines end.
- `startTimeMs`: optional x=0 start time in ms (timestamp or duration offset depending on `mode`).
- `tickCount`: optional number of major tick marks.
- `minorTickCount`: optional number of minor ticks between major marks (0 disables).
- `color`: optional RGBA color for axis + ticks.
- `coverage`: optional extra range to render ticks beyond the viewport (1 = 100vw).
- `axisLine`: optional toggle for horizontal axis line.
- `tickLabels`: optional toggle for tick labels.
- `fontSize`: optional tick label font size.
- `labelY`: optional Y coordinate for tick labels.
- `formatTick`: optional custom tick formatter.
- `timeZoneOffsetHours`: optional hour offset applied before formatting timestamps.

Tick labels default to formatted timestamps for major ticks in `timestamp` mode, and formatted durations for `duration` mode. Minor ticks show a shorter duration label by default.

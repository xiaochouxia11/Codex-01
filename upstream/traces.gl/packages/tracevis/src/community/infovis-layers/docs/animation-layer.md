---
title: AnimationLayer
description: Animate deck.gl layer props using a simple frame-based scheduler.
weight: 50
---

`AnimationLayer` is a thin wrapper around a deck.gl layer that drives prop changes over time. It schedules one
or more frames and updates the wrapped layer’s props as time advances.

## When To Use

Use this layer when you want simple, deterministic animations without wiring up deck.gl transitions by hand.
It is especially useful for:

- Stepping through visualization states in a timeline.
- Staggered or concurrent transitions across multiple props.
- Replaying a short animation loop.

## Basic Usage

```ts
import { ScatterplotLayer } from '@deck.gl/layers';
import { AnimationLayer } from 'traces.gl/infovis-layers';

import type { AnimationFramesGroup } from 'traces.gl/infovis-layers';

const baseLayer = new ScatterplotLayer({
  id: 'points',
  data,
  getPosition: (d) => d.position,
  getRadius: 2,
  opacity: 0,
});

const frames: AnimationFramesGroup<typeof baseLayer> = {
  type: 'sequence',
  frames: [
    { props: { opacity: 1 }, duration: 300 },
    { props: { getRadius: 6 }, duration: 200, delay: 50 },
  ],
};

const layer = new AnimationLayer({
  id: 'animated-points',
  layer: baseLayer,
  frames,
  repeat: 1,
  repeatType: 'reverse',
  repeatDelay: 200,
});
```

## Frames And Scheduling

`AnimationLayer` takes a root `AnimationFramesGroup` with a scheduling `type` and child frames.

### Frame

Each frame targets a partial set of props over a duration.

```ts
{
  props: { opacity: 1 },
  duration: 250,
  delay: 50,
  easing: (t) => t * t
}
```

### Group Types

- `sequence`: child frames run one after another. `delay` is the gap between steps.
- `concurrence`: child frames start together. `delay` is applied before all children.
- `stagger`: child frames start one-by-one. `delay` is the interval between starts.

Groups can be nested to build complex schedules.

## Repeat Behavior

- `repeat`: number of additional iterations after the first run.
- `repeatType: 'loop'`: repeat using the same order and timing.
- `repeatType: 'reverse'`: alternate by reversing the resolved frames each iteration.
- `repeatDelay`: pause between iterations.

## Prop Resolution Details

`AnimationLayer` resolves props at each animation tick:

- Numbers and numeric arrays are interpolated linearly (with the frame easing).
- Strings and functions are set directly (no interpolation).
- Props whose names start with `get` and are functions are assigned directly and
  also emit transition metadata via `transitions` and `updateTriggers` on the
  cloned layer props.

## API

```ts
type AnimationLayerProps<LayerT extends Layer> = CompositeLayerProps & {
  layer: LayerT;
  frames: AnimationFramesGroup<LayerT>;
  repeat?: number;
  repeatType?: 'loop' | 'reverse';
  repeatDelay?: number;
};
```

Related exports:

- `AnimationLayerProps`
- `AnimationFrame`
- `AnimationFramesGroup`

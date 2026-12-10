import { Layer } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';

import { resolveAnimationFrames, resolveProps } from './animation';
import { AnimationLayer } from './animation-layer';

import type { AnimationFramesGroup } from './animation';

type TestProps = {
  opacity: number;
  position: [number, number];
  color: [number, number, number];
  getValue?: (d: unknown) => number;
  transitions?: Record<string, unknown>;
  updateTriggers?: Record<string, unknown>;
};

class TestLayer extends Layer<TestProps> {
  initializeState() {}
}

describe('resolveAnimationFrames', () => {
  it('resolves sequence frames with delays', () => {
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'sequence',
      delay: 50,
      frames: [
        { props: { opacity: 0.5 }, duration: 100, delay: 10 },
        { props: { opacity: 1 }, duration: 200 },
      ],
    };

    const state = resolveAnimationFrames(1000, { frames });
    expect(state.start).toBe(1000);
    expect(state.end).toBe(1360);
    expect(state.frames).toHaveLength(2);
    expect(state.frames[0]!.start).toBe(10);
    expect(state.frames[0]!.end).toBe(110);
    expect(state.frames[1]!.start).toBe(160);
    expect(state.frames[1]!.end).toBe(360);
  });

  it('resolves concurrence frames and overall duration', () => {
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'concurrence',
      delay: 20,
      frames: [
        { props: { opacity: 0.5 }, duration: 100 },
        { props: { opacity: 1 }, duration: 200, delay: 10 },
      ],
    };

    const state = resolveAnimationFrames(0, { frames });
    expect(state.end).toBe(230);
    const starts = state.frames.map((frame) => frame.start);
    const ends = state.frames.map((frame) => frame.end);
    expect(starts).toEqual([20, 30]);
    expect(ends).toEqual([120, 230]);
  });

  it('resolves stagger frames and sorts by end time', () => {
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'stagger',
      delay: 40,
      frames: [
        { props: { opacity: 0.2 }, duration: 50 },
        { props: { opacity: 0.6 }, duration: 60 },
        { props: { opacity: 1 }, duration: 20, delay: 10 },
      ],
    };

    const state = resolveAnimationFrames(0, { frames });
    expect(state.end).toBe(110);
    const starts = state.frames.map((frame) => frame.start);
    const ends = state.frames.map((frame) => frame.end);
    expect(starts).toEqual([0, 40, 90]);
    expect(ends).toEqual([50, 100, 110]);
  });

  it('repeats with reverse timing and delay', () => {
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'sequence',
      frames: [{ props: { opacity: 1 }, duration: 100 }],
    };

    const initial = resolveAnimationFrames(0, {
      frames,
      repeat: 1,
      repeatType: 'reverse',
      repeatDelay: 20,
    });
    const repeated = resolveAnimationFrames(
      150,
      { frames, repeat: 1, repeatType: 'reverse', repeatDelay: 20 },
      initial,
    );

    expect(repeated.start).toBe(120);
    expect(repeated.end).toBe(220);
    expect(repeated.iterations).toBe(1);
  });

  it('loops by rebuilding frames after completion', () => {
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'sequence',
      frames: [{ props: { opacity: 1 }, duration: 100 }],
    };

    const initial = resolveAnimationFrames(0, { frames, repeat: 1, repeatType: 'loop' });
    const repeated = resolveAnimationFrames(
      150,
      { frames, repeat: 1, repeatType: 'loop' },
      initial,
    );

    expect(repeated.start).toBe(150);
    expect(repeated.end).toBe(250);
    expect(repeated.iterations).toBe(1);
  });

  it('starts the next loop at the exact frame boundary', () => {
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'sequence',
      frames: [{ props: { opacity: 1 }, duration: 100 }],
    };

    const initial = resolveAnimationFrames(0, { frames, repeat: 1, repeatType: 'loop' });
    const repeated = resolveAnimationFrames(
      100,
      { frames, repeat: 1, repeatType: 'loop' },
      initial,
    );

    expect(repeated).not.toBe(initial);
    expect(repeated.start).toBe(100);
    expect(repeated.end).toBe(200);
    expect(repeated.inProgress).toBe(true);
    expect(repeated.iterations).toBe(1);
  });
});

describe('resolveProps', () => {
  const baseLayer = new TestLayer({
    opacity: 0,
    position: [0, 0],
    color: [255, 0, 0],
    getValue: () => 1,
    transitions: {},
    updateTriggers: {},
  });

  it('returns empty props before start', () => {
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'sequence',
      frames: [{ props: { opacity: 1 }, duration: 100 }],
    };
    const state = resolveAnimationFrames(0, { frames });
    expect(resolveProps(baseLayer, state.frames, -1)).toEqual({});
  });

  it('interpolates numbers and arrays and respects function props', () => {
    const getValue = () => 2;
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'sequence',
      frames: [
        {
          props: {
            opacity: 1,
            position: [10, 20],
            getValue,
          },
          duration: 100,
        },
      ],
    };
    const state = resolveAnimationFrames(0, { frames });
    const mid = resolveProps(baseLayer, state.frames, 50);

    expect(mid).toEqual({
      opacity: 0.5,
      position: [5, 10],
      getValue,
    });
  });

  it('applies final values after frame end', () => {
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'sequence',
      frames: [{ props: { opacity: 1, position: [10, 20] }, duration: 100 }],
    };
    const state = resolveAnimationFrames(0, { frames });
    const endProps = resolveProps(baseLayer, state.frames, 100);
    expect(endProps).toEqual({ opacity: 1, position: [10, 20] });
  });
});

describe('AnimationLayer', () => {
  it('rebases animated child layers onto the current base layer props', () => {
    let time = 0;
    const frames: AnimationFramesGroup<TestLayer> = {
      type: 'sequence',
      frames: [{ props: { opacity: 1 }, duration: 100 }],
    };
    const firstChild = new TestLayer({
      id: 'child',
      opacity: 0,
      position: [0, 0],
      color: [255, 0, 0],
      parameters: { depthCompare: 'less', depthWriteEnabled: true },
    });
    const animationLayer = new AnimationLayer<TestLayer>({
      id: 'animation',
      layer: firstChild,
      parameters: { depthCompare: 'always' },
      frames,
    });
    animationLayer.context = { timeline: { getTime: () => time } } as any;
    animationLayer.state = {};

    animationLayer.updateState();
    time = 50;
    animationLayer.updateState();
    expect((animationLayer.renderLayers() as TestLayer).props.parameters).toEqual({
      depthCompare: 'always',
      depthWriteEnabled: true,
    });

    const nextChild = new TestLayer({
      id: 'child',
      opacity: 0,
      position: [0, 0],
      color: [255, 0, 0],
      parameters: { depthCompare: 'less', depthWriteEnabled: true },
    });
    const nextAnimationLayer = new AnimationLayer<TestLayer>({
      id: 'animation',
      layer: nextChild,
      parameters: { depthCompare: 'always', depthWriteEnabled: false },
      frames,
    });
    animationLayer.props = nextAnimationLayer.props;

    time = 75;
    animationLayer.updateState();
    expect((animationLayer.renderLayers() as TestLayer).props.parameters).toEqual({
      depthCompare: 'always',
      depthWriteEnabled: false,
    });
  });
});

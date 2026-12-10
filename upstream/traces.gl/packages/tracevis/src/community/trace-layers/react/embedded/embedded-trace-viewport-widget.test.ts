import { describe, expect, it, vi } from 'vitest';

import { EmbeddedTraceViewportWidget } from './embedded-trace-viewport-widget';

import type { Viewport } from '@deck.gl/core';

describe('EmbeddedTraceViewportWidget', () => {
  it('publishes the main viewport as an absolute trace-time window', () => {
    const onVisibleTimeWindowChange = vi.fn();
    const widget = new EmbeddedTraceViewportWidget({
      minTimeMs: 1_000,
      onVisibleTimeWindowChange,
    });

    widget.onViewportChange({
      x: 100,
      y: 20,
      width: 400,
      unproject: ([x]: number[]) => [x! / 2, 0],
    } as unknown as Viewport);

    expect(onVisibleTimeWindowChange).toHaveBeenCalledWith({
      startTimeMs: 1_000,
      endTimeMs: 1_200,
    });
  });

  it('ignores non-finite viewport projections', () => {
    const onVisibleTimeWindowChange = vi.fn();
    const widget = new EmbeddedTraceViewportWidget({
      minTimeMs: 1_000,
      onVisibleTimeWindowChange,
    });

    widget.onViewportChange({
      x: 0,
      y: 0,
      width: 100,
      unproject: () => [Number.NaN, 0],
    } as unknown as Viewport);

    expect(onVisibleTimeWindowChange).not.toHaveBeenCalled();
  });
});

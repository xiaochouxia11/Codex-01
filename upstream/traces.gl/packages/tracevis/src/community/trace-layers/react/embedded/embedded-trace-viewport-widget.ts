import { Widget } from '@deck.gl/core';

import type { EmbeddedTraceVisibleTimeWindow } from '../../trace';
import type { Viewport, WidgetProps } from '@deck.gl/core';

const EMBEDDED_TRACE_VIEWPORT_WIDGET_ID = 'tracevis-embedded-viewport-observer';

/** Props for the non-visual embedded viewport observer. */
type EmbeddedTraceViewportWidgetProps = WidgetProps & {
  /** Absolute minimum timestamp used to translate trace-space X coordinates. */
  readonly minTimeMs: number;
  /** Receives the latest finite visible absolute time window. */
  readonly onVisibleTimeWindowChange: (timeWindow: EmbeddedTraceVisibleTimeWindow) => void;
};

/** Non-visual deck widget that observes the main viewport without modifying renderer internals. */
export class EmbeddedTraceViewportWidget extends Widget<EmbeddedTraceViewportWidgetProps, null> {
  static override defaultProps: Required<EmbeddedTraceViewportWidgetProps> = {
    ...Widget.defaultProps,
    id: EMBEDDED_TRACE_VIEWPORT_WIDGET_ID,
    minTimeMs: 0,
    onVisibleTimeWindowChange: undefined!,
  };

  override className = 'tracevis-embedded-viewport-observer';
  override placement = 'fill' as const;
  override viewId = 'main';

  /** Creates one viewport observer for an embedded trace. */
  constructor(props: EmbeddedTraceViewportWidgetProps) {
    super({ ...EmbeddedTraceViewportWidget.defaultProps, ...props });
  }

  /** Keeps the observer invisible and non-interactive. */
  override onRenderHTML(rootElement: HTMLElement): void {
    rootElement.hidden = true;
    rootElement.style.pointerEvents = 'none';
  }

  /** Publishes the visible horizontal trace range after each main viewport change. */
  override onViewportChange(viewport: Viewport): void {
    const left = viewport.unproject([0, 0])[0];
    const right = viewport.unproject([viewport.width, 0])[0];
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      return;
    }
    this.props.onVisibleTimeWindowChange({
      startTimeMs: this.props.minTimeMs + Math.min(left, right),
      endTimeMs: this.props.minTimeMs + Math.max(left, right),
    });
  }
}

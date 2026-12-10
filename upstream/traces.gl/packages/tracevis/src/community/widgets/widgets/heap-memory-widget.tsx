/** @jsxImportSource preact */
import { Widget } from '@deck.gl/core';
import { render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

import {
  measureBrowserMemoryInfo,
  readLegacyBrowserMemoryInfo,
  supportsUserAgentSpecificMemory,
} from '../utils/browser-memory';

import type { BrowserMemoryInfo } from '../utils/browser-memory';
import type { WidgetPlacement, WidgetProps } from '@deck.gl/core';
import type { JSX } from 'preact';

export type HeapMemoryWidgetProps = WidgetProps & {
  /** Deck widget placement within the current view. */
  placement?: WidgetPlacement;
  /** How frequently to poll the heap usage, in milliseconds. */
  pollIntervalMs?: number;
};

const MIN_USER_AGENT_MEMORY_POLL_MS = 30_000;

function clampRatio(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function formatGigabytesValue(bytes: number): string {
  if (!Number.isFinite(bytes)) {
    return '0.00';
  }
  const gigabytes = bytes / 1024 / 1024 / 1024;
  return gigabytes.toFixed(2);
}

type HeapMemoryWidgetViewProps = {
  /** Requested interval between browser-memory measurements. */
  pollIntervalMs: number;
};

function HeapMemoryWidgetView({ pollIntervalMs }: HeapMemoryWidgetViewProps) {
  const [memoryInfo, setMemoryInfo] = useState<BrowserMemoryInfo | null>(null);

  useEffect(() => {
    let isMounted = true;
    let isMeasurementInFlight = false;
    const supportsModernMeasurement = supportsUserAgentSpecificMemory();

    const updateMemory = () => {
      if (!isMounted || isMeasurementInFlight || typeof window === 'undefined') {
        return;
      }

      if (!supportsModernMeasurement) {
        setMemoryInfo(readLegacyBrowserMemoryInfo());
        return;
      }

      isMeasurementInFlight = true;
      void measureBrowserMemoryInfo()
        .then((nextMemoryInfo) => {
          if (isMounted) {
            setMemoryInfo(nextMemoryInfo);
          }
        })
        .finally(() => {
          isMeasurementInFlight = false;
        });
    };

    updateMemory();
    const interval = window.setInterval(
      updateMemory,
      Math.max(supportsModernMeasurement ? MIN_USER_AGENT_MEMORY_POLL_MS : 500, pollIntervalMs),
    );
    return () => {
      isMounted = false;
      window.clearInterval(interval);
    };
  }, [pollIntervalMs]);

  const jsHeapSizeLimit = memoryInfo?.jsHeapSizeLimitBytes ?? 0;
  const totalJSHeapSize = memoryInfo?.allocatedJsHeapBytes ?? 0;
  const usedJSHeapSize = memoryInfo?.usedBytes ?? 0;

  const { usedRatio, reservedRatio } = useMemo(() => {
    const limit = jsHeapSizeLimit || 0;
    if (!limit) {
      return { usedRatio: 0, reservedRatio: 0 } as const;
    }
    const used = clampRatio(usedJSHeapSize / limit);
    const total = clampRatio(totalJSHeapSize / limit);

    return {
      usedRatio: used,
      reservedRatio: Math.max(0, total - used),
    } as const;
  }, [jsHeapSizeLimit, totalJSHeapSize, usedJSHeapSize]);

  const gradient = useMemo(() => {
    const usedColor =
      usedRatio < 0.5
        ? 'rgba(107, 114, 128, 0.55)'
        : usedRatio < 0.8
          ? 'rgba(234, 179, 8, 0.6)'
          : 'rgba(239, 68, 68, 0.7)';
    const reservedColor = 'rgba(148, 163, 184, 0.35)';
    const remainingColor = 'rgba(226, 232, 240, 0.35)';

    const usedPercent = (usedRatio * 100).toFixed(2);
    const reservedEnd = ((usedRatio + reservedRatio) * 100).toFixed(2);

    return `linear-gradient(90deg, ${usedColor} 0%, ${usedColor} ${usedPercent}%, ${reservedColor} ${usedPercent}%, ${reservedColor} ${reservedEnd}%, ${remainingColor} ${reservedEnd}%, ${remainingColor} 100%)`;
  }, [reservedRatio, usedRatio]);

  const hasMemoryInfo = memoryInfo !== null;
  const valueText = hasMemoryInfo ? formatGigabytesValue(usedJSHeapSize) : 'N/A';
  const memoryLabel = memoryInfo?.source === 'user-agent-specific' ? 'Page Memory' : 'Heap Size';
  const title = hasMemoryInfo ? `${memoryLabel}: ${valueText}GB` : 'Heap Size unavailable';

  const buttonStyle: JSX.CSSProperties = {
    position: 'relative',
    padding: 0,
    borderRadius: 'var(--button-corner-radius)',
    backgroundImage: gradient,
    backgroundColor: 'var(--button-background)',
    color: 'var(--button-text, currentColor)',
    border: '1px solid var(--button-stroke)',
    boxShadow: 'var(--button-shadow)',
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'column',
    gap: '0px',
    fontSize: '10px',
    fontWeight: 700,
    userSelect: 'none',
    backgroundRepeat: 'no-repeat',
    backgroundSize: '100% 100%',
    width: '100%',
    height: '100%',
  };

  return (
    <div className="deck-widget-button">
      <button
        className="deck-widget-icon-button deck-widget-heap-memory"
        type="button"
        title={title}
        aria-label={memoryInfo?.source === 'user-agent-specific' ? 'Page memory' : 'Heap size'}
        style={buttonStyle}
      >
        <span
          style={{
            lineHeight: 1.05,
            fontSize: '10px',
          }}
        >
          {valueText}
        </span>
        <span
          style={{
            lineHeight: 1,
            fontSize: '9px',
          }}
        >
          GB
        </span>
      </button>
    </div>
  );
}

export class HeapMemoryWidget extends Widget<HeapMemoryWidgetProps> {
  static override defaultProps = {
    ...Widget.defaultProps,
    id: 'heap-memory',
    placement: 'top-right',
    pollIntervalMs: 2000,
  } satisfies Required<WidgetProps> &
    Required<Pick<HeapMemoryWidgetProps, 'placement' | 'pollIntervalMs'>> &
    HeapMemoryWidgetProps;

  placement: WidgetPlacement = HeapMemoryWidget.defaultProps.placement;
  className = 'deck-widget-heap-memory';

  #pollIntervalMs = HeapMemoryWidget.defaultProps.pollIntervalMs;
  #rootElement: HTMLElement | null = null;

  constructor(props: HeapMemoryWidgetProps = {}) {
    super({ ...HeapMemoryWidget.defaultProps, ...props });
    if (props.placement !== undefined) {
      this.placement = props.placement;
    }
    if (props.pollIntervalMs !== undefined) {
      this.#pollIntervalMs = props.pollIntervalMs;
    }
  }

  override setProps(props: Partial<HeapMemoryWidgetProps>): void {
    if (props.placement !== undefined) {
      this.placement = props.placement;
    }
    if (props.pollIntervalMs !== undefined) {
      this.#pollIntervalMs = props.pollIntervalMs;
    }
    super.setProps(props);
  }

  override onRenderHTML(rootElement: HTMLElement): void {
    this.#rootElement = rootElement;
    const className = ['deck-widget', this.className, this.props.className]
      .filter(Boolean)
      .join(' ');

    rootElement.className = className;

    render(<HeapMemoryWidgetView pollIntervalMs={this.#pollIntervalMs} />, rootElement);
  }

  override onRemove(): void {
    if (this.#rootElement) {
      render(null, this.#rootElement);
    }
  }
}

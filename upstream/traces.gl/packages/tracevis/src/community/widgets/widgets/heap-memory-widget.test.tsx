import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HeapMemoryWidget } from './heap-memory-widget';

const originalCrossOriginIsolated = Object.getOwnPropertyDescriptor(window, 'crossOriginIsolated');
const originalPerformanceMemory = Object.getOwnPropertyDescriptor(window.performance, 'memory');
const originalModernMemoryMeasurement = Object.getOwnPropertyDescriptor(
  window.performance,
  'measureUserAgentSpecificMemory',
);

afterEach(() => {
  vi.useRealTimers();
  restoreProperty(window, 'crossOriginIsolated', originalCrossOriginIsolated);
  restoreProperty(window.performance, 'memory', originalPerformanceMemory);
  restoreProperty(
    window.performance,
    'measureUserAgentSpecificMemory',
    originalModernMemoryMeasurement,
  );
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('HeapMemoryWidget', () => {
  it('uses modern isolated page memory without reading the legacy heap API', async () => {
    const readLegacyMemory = vi.fn(() => ({
      jsHeapSizeLimit: 4 * 1024 * 1024 * 1024,
      totalJSHeapSize: 2 * 1024 * 1024 * 1024,
      usedJSHeapSize: 1024 * 1024 * 1024,
    }));
    Object.defineProperty(window.performance, 'memory', {
      configurable: true,
      get: readLegacyMemory,
    });
    const measureMemory = vi.fn().mockResolvedValue({ bytes: 1.5 * 1024 * 1024 * 1024 });
    setModernMemoryMeasurement(measureMemory);
    const view = renderHeapMemoryWidget();

    await act(async () => {
      await Promise.resolve();
    });

    expect(measureMemory).toHaveBeenCalledTimes(1);
    expect(readLegacyMemory).not.toHaveBeenCalled();
    expect(view.root.querySelector('button')?.title).toBe('Page Memory: 1.50GB');
    expect(view.root.querySelector('button')?.getAttribute('aria-label')).toBe('Page memory');
    view.cleanup();
  });

  it('falls back to legacy heap counters when modern page memory is unavailable', () => {
    Object.defineProperty(window, 'crossOriginIsolated', {
      configurable: true,
      value: false,
    });
    Object.defineProperty(window.performance, 'memory', {
      configurable: true,
      value: {
        jsHeapSizeLimit: 4 * 1024 * 1024 * 1024,
        totalJSHeapSize: 2 * 1024 * 1024 * 1024,
        usedJSHeapSize: 1024 * 1024 * 1024,
      },
    });
    const view = renderHeapMemoryWidget();

    expect(view.root.querySelector('button')?.title).toBe('Heap Size: 1.00GB');
    expect(view.root.querySelector('button')?.getAttribute('aria-label')).toBe('Heap size');
    view.cleanup();
  });

  it('does not overlap slow modern page-memory measurements', async () => {
    vi.useFakeTimers();
    let finishMeasurement: ((measurement: { bytes: number }) => void) | undefined;
    const measureMemory = vi.fn(
      () =>
        new Promise<{ bytes: number }>((resolve) => {
          finishMeasurement = resolve;
        }),
    );
    setModernMemoryMeasurement(measureMemory);
    const view = renderHeapMemoryWidget();

    expect(measureMemory).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await Promise.resolve();
    });
    expect(measureMemory).toHaveBeenCalledTimes(1);

    await act(async () => {
      finishMeasurement?.({ bytes: 1024 });
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await Promise.resolve();
    });

    expect(measureMemory).toHaveBeenCalledTimes(2);
    view.cleanup();
  });
});

/** Installs the optional isolated-browser page-memory measurement API. */
function setModernMemoryMeasurement(measurement: unknown): void {
  Object.defineProperty(window, 'crossOriginIsolated', {
    configurable: true,
    value: true,
  });
  Object.defineProperty(window.performance, 'measureUserAgentSpecificMemory', {
    configurable: true,
    value: measurement,
  });
}

/** Renders a heap-memory deck widget and returns its cleanup handle. */
function renderHeapMemoryWidget() {
  const widget = new HeapMemoryWidget();
  const root = document.createElement('div');
  document.body.appendChild(root);

  act(() => {
    widget.onRenderHTML(root);
  });

  return {
    root,
    cleanup() {
      act(() => {
        widget.onRemove();
      });
      root.remove();
    },
  };
}

/** Restores an optional browser property after a memory-widget test. */
function restoreProperty(
  target: object,
  propertyName: string,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, propertyName, descriptor);
    return;
  }

  Reflect.deleteProperty(target, propertyName);
}

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  measureBrowserMemoryInfo,
  readLegacyBrowserMemoryInfo,
  supportsUserAgentSpecificMemory,
} from './browser-memory';

const originalCrossOriginIsolated = Object.getOwnPropertyDescriptor(window, 'crossOriginIsolated');
const originalPerformanceMemory = Object.getOwnPropertyDescriptor(window.performance, 'memory');
const originalModernMemoryMeasurement = Object.getOwnPropertyDescriptor(
  window.performance,
  'measureUserAgentSpecificMemory',
);

afterEach(() => {
  restoreProperty(window, 'crossOriginIsolated', originalCrossOriginIsolated);
  restoreProperty(window.performance, 'memory', originalPerformanceMemory);
  restoreProperty(
    window.performance,
    'measureUserAgentSpecificMemory',
    originalModernMemoryMeasurement,
  );
  vi.restoreAllMocks();
});

describe('browser memory measurements', () => {
  it('prefers isolated page-memory measurements and strips attribution URLs', async () => {
    setCrossOriginIsolated(true);
    const readLegacyMemory = vi.fn(() => ({
      jsHeapSizeLimit: 100,
      totalJSHeapSize: 80,
      usedJSHeapSize: 60,
    }));
    Object.defineProperty(window.performance, 'memory', {
      configurable: true,
      get: readLegacyMemory,
    });
    const measureMemory = vi.fn().mockResolvedValue({
      bytes: 150,
      breakdown: [
        {
          attribution: [{ url: 'https://sensitive.example/private-trace' }],
          bytes: 120,
          types: ['JavaScript', 'DOM'],
        },
        { bytes: Number.NaN, types: ['invalid'] },
        { bytes: 30, types: ['Shared', 42] },
      ],
    });
    setModernMemoryMeasurement(measureMemory);

    expect(supportsUserAgentSpecificMemory()).toBe(true);
    await expect(measureBrowserMemoryInfo()).resolves.toEqual({
      allocatedJsHeapBytes: null,
      breakdown: [
        { bytes: 120, types: ['JavaScript', 'DOM'] },
        { bytes: 30, types: ['Shared'] },
      ],
      jsHeapSizeLimitBytes: null,
      source: 'user-agent-specific',
      usedBytes: 150,
    });
    expect(measureMemory).toHaveBeenCalledTimes(1);
    expect(readLegacyMemory).not.toHaveBeenCalled();
  });

  it('does not invoke the modern API outside a cross-origin-isolated document', async () => {
    setCrossOriginIsolated(false);
    setLegacyMemory({ jsHeapSizeLimit: 100, totalJSHeapSize: 80, usedJSHeapSize: 60 });
    const measureMemory = vi.fn();
    setModernMemoryMeasurement(measureMemory);

    expect(supportsUserAgentSpecificMemory()).toBe(false);
    await expect(measureBrowserMemoryInfo()).resolves.toEqual({
      allocatedJsHeapBytes: 80,
      breakdown: [],
      jsHeapSizeLimitBytes: 100,
      source: 'performance-memory',
      usedBytes: 60,
    });
    expect(measureMemory).not.toHaveBeenCalled();
  });

  it('falls back to legacy heap counters when an isolated measurement fails', async () => {
    setCrossOriginIsolated(true);
    setLegacyMemory({ jsHeapSizeLimit: 100, totalJSHeapSize: 80, usedJSHeapSize: 60 });
    setModernMemoryMeasurement(
      vi.fn().mockRejectedValue(new DOMException('Blocked', 'SecurityError')),
    );

    await expect(measureBrowserMemoryInfo()).resolves.toEqual({
      allocatedJsHeapBytes: 80,
      breakdown: [],
      jsHeapSizeLimitBytes: 100,
      source: 'performance-memory',
      usedBytes: 60,
    });
  });

  it('rejects invalid modern measurements and invalid legacy counters', async () => {
    setCrossOriginIsolated(true);
    setLegacyMemory({ jsHeapSizeLimit: 100, totalJSHeapSize: 80, usedJSHeapSize: 60 });
    setModernMemoryMeasurement(vi.fn().mockResolvedValue({ bytes: Number.POSITIVE_INFINITY }));

    await expect(measureBrowserMemoryInfo()).resolves.toMatchObject({
      source: 'performance-memory',
      usedBytes: 60,
    });

    setLegacyMemory({ jsHeapSizeLimit: 100, totalJSHeapSize: 80, usedJSHeapSize: -1 });
    expect(readLegacyBrowserMemoryInfo()).toBeNull();
  });

  it('returns no measurement when neither browser memory API is available', async () => {
    setCrossOriginIsolated(false);
    setLegacyMemory(undefined);
    setModernMemoryMeasurement(undefined);

    expect(readLegacyBrowserMemoryInfo()).toBeNull();
    await expect(measureBrowserMemoryInfo()).resolves.toBeNull();
  });
});

/** Sets whether the test browser document exposes cross-origin-isolated APIs. */
function setCrossOriginIsolated(isIsolated: boolean): void {
  Object.defineProperty(window, 'crossOriginIsolated', {
    configurable: true,
    value: isIsolated,
  });
}

/** Installs or clears Chromium's optional legacy browser-memory counters. */
function setLegacyMemory(memory: unknown): void {
  Object.defineProperty(window.performance, 'memory', {
    configurable: true,
    value: memory,
  });
}

/** Installs or clears the optional user-agent-specific page-memory API. */
function setModernMemoryMeasurement(measurement: unknown): void {
  Object.defineProperty(window.performance, 'measureUserAgentSpecificMemory', {
    configurable: true,
    value: measurement,
  });
}

/** Restores one optional browser property without leaking state between tests. */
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

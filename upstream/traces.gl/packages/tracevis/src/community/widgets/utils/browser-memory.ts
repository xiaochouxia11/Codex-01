/** Browser API that supplied one normalized memory measurement. */
export type BrowserMemoryMeasurementSource = 'user-agent-specific' | 'performance-memory';

/** One browser-reported partition of the modern page-memory measurement. */
export type BrowserMemoryBreakdown = {
  /** Browser-estimated bytes assigned to this partition. */
  bytes: number;
  /** Browser-defined memory categories, without potentially sensitive attribution URLs. */
  types: readonly string[];
};

/** Memory counters exposed by either the modern page API or the legacy Chromium heap API. */
export type BrowserMemoryInfo = {
  /** JavaScript heap bytes allocated from the OS, when the legacy API supplies them. */
  allocatedJsHeapBytes: number | null;
  /** Browser-defined page-memory partitions, available only from the modern API. */
  breakdown: readonly BrowserMemoryBreakdown[];
  /** Maximum JavaScript heap size, when the legacy API supplies it. */
  jsHeapSizeLimitBytes: number | null;
  /** Browser API that supplied the primary used-memory value. */
  source: BrowserMemoryMeasurementSource;
  /** Page-memory bytes or legacy used-JavaScript-heap bytes. */
  usedBytes: number;
};

/** Reports whether the current isolated browser can provide modern page-memory measurements. */
export function supportsUserAgentSpecificMemory(): boolean {
  if (typeof window === 'undefined' || window.crossOriginIsolated !== true) {
    return false;
  }

  return typeof getBrowserPerformance().measureUserAgentSpecificMemory === 'function';
}

/** Measures browser page memory first and falls back to Chromium's legacy heap counters. */
export async function measureBrowserMemoryInfo(): Promise<BrowserMemoryInfo | null> {
  if (!supportsUserAgentSpecificMemory()) {
    return readLegacyBrowserMemoryInfo();
  }

  const browserPerformance = getBrowserPerformance();
  try {
    const measurement = await browserPerformance.measureUserAgentSpecificMemory?.();
    if (!measurement || !isValidMemoryByteCount(measurement.bytes)) {
      return readLegacyBrowserMemoryInfo();
    }

    return {
      allocatedJsHeapBytes: null,
      breakdown: normalizeBrowserMemoryBreakdown(measurement.breakdown),
      jsHeapSizeLimitBytes: null,
      source: 'user-agent-specific',
      usedBytes: measurement.bytes,
    };
  } catch {
    return readLegacyBrowserMemoryInfo();
  }
}

/** Reads Chromium's synchronous legacy heap counters when they are valid and available. */
export function readLegacyBrowserMemoryInfo(): BrowserMemoryInfo | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const memory = getBrowserPerformance().memory;
  if (!memory || !isValidMemoryByteCount(memory.usedJSHeapSize)) {
    return null;
  }

  return {
    allocatedJsHeapBytes: getOptionalMemoryByteCount(memory.totalJSHeapSize),
    breakdown: [],
    jsHeapSizeLimitBytes: getOptionalMemoryByteCount(memory.jsHeapSizeLimit),
    source: 'performance-memory',
    usedBytes: memory.usedJSHeapSize,
  };
}

/** Performance extensions that are not yet represented in the installed DOM typings. */
type BrowserPerformanceWithMemory = Performance & {
  /** Optional legacy Chromium JavaScript-heap counters. */
  memory?: {
    /** Maximum JavaScript heap size reported by Chromium. */
    jsHeapSizeLimit?: unknown;
    /** JavaScript heap bytes allocated by Chromium. */
    totalJSHeapSize?: unknown;
    /** JavaScript heap bytes currently used by Chromium. */
    usedJSHeapSize?: unknown;
  };
  /** Optional cross-origin-isolated browser page-memory measurement API. */
  measureUserAgentSpecificMemory?: () => Promise<{
    /** Browser-estimated total page-memory bytes. */
    bytes: unknown;
    /** Optional browser-defined page-memory partitions. */
    breakdown?: readonly unknown[];
  }>;
};

/** Returns the current browser performance object with optional memory extensions. */
function getBrowserPerformance(): BrowserPerformanceWithMemory {
  return window.performance as BrowserPerformanceWithMemory;
}

/** Keeps valid browser-defined breakdown categories without retaining attribution URLs. */
function normalizeBrowserMemoryBreakdown(
  breakdown: readonly unknown[] | undefined,
): BrowserMemoryBreakdown[] {
  if (!Array.isArray(breakdown)) {
    return [];
  }

  return breakdown.flatMap((entry): BrowserMemoryBreakdown[] => {
    if (!entry || typeof entry !== 'object') {
      return [];
    }

    const memoryEntry = entry as { bytes?: unknown; types?: unknown };
    if (!isValidMemoryByteCount(memoryEntry.bytes)) {
      return [];
    }

    return [
      {
        bytes: memoryEntry.bytes,
        types: Array.isArray(memoryEntry.types)
          ? memoryEntry.types.filter((type): type is string => typeof type === 'string')
          : [],
      },
    ];
  });
}

/** Converts valid optional browser byte counters while rejecting missing or invalid values. */
function getOptionalMemoryByteCount(value: unknown): number | null {
  return isValidMemoryByteCount(value) ? value : null;
}

/** Reports whether a browser-provided byte count is finite and nonnegative. */
function isValidMemoryByteCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

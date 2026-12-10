import type {
  TraceComparisonControllerSnapshot,
  TraceInvestigationBookmarkV1,
  TraceInvestigationBundleV1,
} from 'traces.gl/trace-layers/trace';

/** Source namespace resolved only against the demo's allowlisted example catalog. */
export const TRACEVIS_DEMO_EXAMPLE_SOURCE_NAMESPACE = 'tracevis.example';

const MAX_TRACEVIS_DEMO_BUNDLE_NAME_LENGTH = 256;

/** One trace selected in the standalone demo workspace. */
export type TracevisDemoBundleTraceInput = {
  /** Stable demo catalog or upload identity. */
  readonly traceId: string;
  /** Whether the trace came from the allowlisted example catalog or a user upload. */
  readonly source: 'example' | 'uploaded';
  /** Human-readable trace label. */
  readonly displayName: string;
};

/** Input for building a portable bundle from the current demo workspace. */
export type CreateTracevisDemoInvestigationBundleParams = {
  /** Ordered selected trace slots. */
  readonly traces: readonly TracevisDemoBundleTraceInput[];
  /** Current primary-viewer bookmark. */
  readonly bookmark: TraceInvestigationBookmarkV1;
  /** Current two-trace comparison snapshot, when available. */
  readonly comparison: TraceComparisonControllerSnapshot | null;
};

/** Result of resolving a bundle through the demo's narrow example resolver. */
export type TracevisDemoBundleResolution =
  | {
      /** Resolution succeeded. */
      readonly ok: true;
      /** Ordered allowlisted example trace ids. */
      readonly traceIds: readonly string[];
    }
  | {
      /** Resolution failed without loading any source. */
      readonly ok: false;
      /** Safe user-facing failure reason. */
      readonly error: string;
    };

/** Builds a version-one bundle without embedding traces or acquisition authority. */
export function createTracevisDemoInvestigationBundle({
  traces,
  bookmark,
  comparison,
}: CreateTracevisDemoInvestigationBundleParams): TraceInvestigationBundleV1 | null {
  if (traces.length === 0) {
    return null;
  }
  const bundleTraces = traces.map((trace, index) => ({
    slotId: `trace-${index + 1}`,
    label: trace.displayName,
    source:
      trace.source === 'example'
        ? { namespace: TRACEVIS_DEMO_EXAMPLE_SOURCE_NAMESPACE, key: trace.traceId }
        : null,
  }));
  const comparisonState =
    traces.length === 2 &&
    comparison?.comparison &&
    comparison.primary.id === traces[0]?.traceId &&
    comparison.comparison.id === traces[1]?.traceId
      ? {
          primarySlotId: bundleTraces[0]!.slotId,
          comparisonSlotId: bundleTraces[1]!.slotId,
          alignmentMode: comparison.alignment.mode,
          traceOffsetMs: comparison.alignment.traceOffsetMs,
          traceScale: comparison.alignment.traceScale,
          anchors: comparison.alignment.anchors.map((anchor) => ({
            primaryTimeMs: anchor.primaryTimeMs,
            comparisonTimeMs: anchor.comparisonTimeMs,
            label: anchor.label ?? null,
          })),
          linkSelectionBySpanId: comparison.selection.linkSelectionBySpanId,
        }
      : null;
  return {
    version: 1,
    name: comparisonState
      ? boundBundleName(`${bundleTraces[0]!.label} vs ${bundleTraces[1]!.label}`)
      : null,
    traces: bundleTraces,
    bookmark,
    comparison: comparisonState,
  };
}

/** Resolves only allowlisted built-in examples and never interprets URLs, paths, or credentials. */
export function resolveTracevisDemoInvestigationBundle(
  bundle: TraceInvestigationBundleV1,
  availableExampleTraceIds: ReadonlySet<string>,
): TracevisDemoBundleResolution {
  const traceIds: string[] = [];
  const seenTraceIds = new Set<string>();
  for (const trace of bundle.traces) {
    if (trace.source === null) {
      return {
        ok: false,
        error: `“${trace.label}” has no portable source. Select its local file in the Trace Catalog, then recreate the investigation manually.`,
      };
    }
    if (trace.source.namespace !== TRACEVIS_DEMO_EXAMPLE_SOURCE_NAMESPACE) {
      return {
        ok: false,
        error: `This demo does not allow the source namespace “${trace.source.namespace}”.`,
      };
    }
    if (!availableExampleTraceIds.has(trace.source.key)) {
      return {
        ok: false,
        error: `The example “${trace.source.key}” is not available in this traces.gl build.`,
      };
    }
    if (seenTraceIds.has(trace.source.key)) {
      return {
        ok: false,
        error: `The example “${trace.source.key}” appears more than once, but this demo mounts each example only once.`,
      };
    }
    seenTraceIds.add(trace.source.key);
    traceIds.push(trace.source.key);
  }
  return { ok: true, traceIds };
}

/** Truncates a generated display name to the public bundle codec's bounded string contract. */
function boundBundleName(value: string): string {
  return value.length <= MAX_TRACEVIS_DEMO_BUNDLE_NAME_LENGTH
    ? value
    : `${value.slice(0, MAX_TRACEVIS_DEMO_BUNDLE_NAME_LENGTH - 1)}…`;
}

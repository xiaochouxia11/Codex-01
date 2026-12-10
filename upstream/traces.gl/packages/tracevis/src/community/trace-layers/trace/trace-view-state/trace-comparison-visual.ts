import type { TraceGraph } from '../trace-graph/trace-graph';
import type { SpanRef } from '../trace-graph/trace-types';
import type { TraceColor } from '../trace-style/trace-color-scheme';
import type {
  TraceComparisonAnalysisRole,
  TraceComparisonAnalysisTrace,
} from './trace-comparison-analysis';

/** Stable schema version for public comparison-overlay results. */
export const TRACE_COMPARISON_VISUAL_VERSION = 1;
/** Default number of exact caller-supplied span pairs retained in one overlay. */
export const DEFAULT_TRACE_COMPARISON_VISUAL_PAIR_LIMIT = 256;
/** Hard maximum number of exact caller-supplied span pairs retained in one overlay. */
export const MAX_TRACE_COMPARISON_VISUAL_PAIR_LIMIT = 2_048;

/** Semantic presence or value-change classification for one exact span pair. */
export type TraceComparisonVisualChange = 'added' | 'removed' | 'changed' | 'unchanged';

/** Direction of a changed comparison span relative to the primary baseline. */
export type TraceComparisonVisualDirection = 'regression' | 'improvement' | 'neutral';

/** Theme-owned fill and line colors for one comparison-overlay state. */
export type TraceComparisonOverlayStyle = {
  /** Translucent RGBA fill rendered over the represented span. */
  readonly fillColor: TraceColor;
  /** Opaque RGBA outline rendered around the represented span. */
  readonly lineColor: TraceColor;
};

/** Themeable palette for every comparison-overlay state. */
export type TraceComparisonOverlayPalette = {
  /** Style for spans that exist only in the comparison trace. */
  readonly added: TraceComparisonOverlayStyle;
  /** Style for spans that exist only in the primary trace. */
  readonly removed: TraceComparisonOverlayStyle;
  /** Style for matched spans whose duration regressed. */
  readonly regression: TraceComparisonOverlayStyle;
  /** Style for matched spans whose duration improved. */
  readonly improvement: TraceComparisonOverlayStyle;
  /** Style for matched spans with a non-duration semantic change. */
  readonly changed: TraceComparisonOverlayStyle;
  /** Style for matched spans without a material metric change. */
  readonly unchanged: TraceComparisonOverlayStyle;
};

/**
 * Default high-contrast fallback palette for comparison consumers without a theme-owned palette.
 *
 * Hosts should normally supply semantic colors from their own theme.
 */
export const DEFAULT_TRACE_COMPARISON_OVERLAY_PALETTE: TraceComparisonOverlayPalette = {
  added: {
    fillColor: [14, 165, 233, 44],
    lineColor: [14, 165, 233, 255],
  },
  removed: {
    fillColor: [244, 63, 94, 44],
    lineColor: [244, 63, 94, 255],
  },
  regression: {
    fillColor: [239, 68, 68, 52],
    lineColor: [239, 68, 68, 255],
  },
  improvement: {
    fillColor: [34, 197, 94, 44],
    lineColor: [34, 197, 94, 255],
  },
  changed: {
    fillColor: [245, 158, 11, 44],
    lineColor: [245, 158, 11, 255],
  },
  unchanged: {
    fillColor: [100, 116, 139, 28],
    lineColor: [100, 116, 139, 220],
  },
};

/** One exact role-qualified span pair supplied by a host or matching adapter. */
export type TraceComparisonVisualPairInput = {
  /** Optional stable pair id used by inspector and overlay consumers. */
  readonly id?: string;
  /** Optional bounded human-readable pair label. */
  readonly label?: string;
  /** Exact primary graph-local span ref, or null for a comparison-only addition. */
  readonly primarySpanRef?: SpanRef | null;
  /** Exact comparison graph-local span ref, or null for a primary-only removal. */
  readonly comparisonSpanRef?: SpanRef | null;
};

/** Bounded scalar details for one role-qualified span in an exact comparison. */
export type TraceComparisonVisualSpan = {
  /** Stable role that owns this graph-local span ref. */
  readonly role: TraceComparisonAnalysisRole;
  /** Exact graph-local span ref. */
  readonly spanRef: SpanRef;
  /** Bounded display name. */
  readonly name: string;
  /** Finite span start time in milliseconds, or null when unavailable. */
  readonly startTimeMs: number | null;
  /** Non-negative finite span duration in milliseconds. */
  readonly durationMs: number;
  /** Exact outgoing dependency count, or null when sparse adjacency is unavailable. */
  readonly outgoingDependencyCount: number | null;
};

/** Signed comparison-minus-primary metrics for one exact span pair. */
export type TraceComparisonVisualMetricDeltas = {
  /** Signed comparison-minus-primary duration in milliseconds. */
  readonly durationMs: number | null;
  /** Signed comparison-minus-primary outgoing dependency count. */
  readonly outgoingDependencyCount: number | null;
};

/** Candidate-to-baseline ratios for one exact span pair. */
export type TraceComparisonVisualMetricRatios = {
  /** Comparison duration divided by primary duration, or null for a zero/missing baseline. */
  readonly duration: number | null;
  /** Comparison outgoing dependency count divided by primary count, or null when unsupported. */
  readonly outgoingDependencyCount: number | null;
};

/** Immutable scalar comparison and theme state for one exact pair. */
export type TraceComparisonVisualPair = {
  /** Stable bounded pair id. */
  readonly id: string;
  /** Bounded human-readable pair label. */
  readonly label: string;
  /** Primary span details, or null for a comparison-only addition. */
  readonly primary: TraceComparisonVisualSpan | null;
  /** Comparison span details, or null for a primary-only removal. */
  readonly comparison: TraceComparisonVisualSpan | null;
  /** Presence or value-change classification. */
  readonly change: TraceComparisonVisualChange;
  /** Duration direction for changed pairs. */
  readonly direction: TraceComparisonVisualDirection;
  /** Signed comparison-minus-primary metrics. */
  readonly delta: TraceComparisonVisualMetricDeltas;
  /** Candidate-to-baseline ratios. */
  readonly ratio: TraceComparisonVisualMetricRatios;
  /** Theme-owned style shared by this pair's role-specific overlay markers. */
  readonly style: TraceComparisonOverlayStyle;
};

/** One role-local marker consumed by engine-side geometry preparation. */
export type TraceComparisonOverlayMarker = {
  /** Stable pair id shared with the inspector comparison. */
  readonly pairId: string;
  /** Graph role that owns the span ref. */
  readonly role: TraceComparisonAnalysisRole;
  /** Exact graph-local span ref. */
  readonly spanRef: SpanRef;
  /** Presence or value-change classification. */
  readonly change: TraceComparisonVisualChange;
  /** Duration direction for changed pairs. */
  readonly direction: TraceComparisonVisualDirection;
  /** Theme-owned marker colors. */
  readonly style: TraceComparisonOverlayStyle;
};

/** Outcome of bounded exact-pair visual preparation. */
export type TraceComparisonVisualStatus = 'ready' | 'partial' | 'unavailable';

/**
 * Immutable renderer-neutral bounded comparison model.
 *
 * The model retains graph-local refs for trusted in-process consumers. Hosts must project or
 * redact those refs before publishing model-visible evidence.
 */
export type TraceComparisonVisualOverlay = {
  /** Stable structured-result schema version. */
  readonly version: typeof TRACE_COMPARISON_VISUAL_VERSION;
  /** Preparation outcome. */
  readonly status: TraceComparisonVisualStatus;
  /** Stable host-owned primary trace id. */
  readonly primaryTraceId: string;
  /** Stable host-owned comparison trace id, or null when unavailable. */
  readonly comparisonTraceId: string | null;
  /** Bounded human-readable overlay label. */
  readonly label: string;
  /** Retained exact-pair comparisons in caller-supplied order. */
  readonly pairs: readonly TraceComparisonVisualPair[];
  /** Role-local markers projected by the mounted trace engine. */
  readonly markers: readonly TraceComparisonOverlayMarker[];
  /** Number of caller-supplied pairs inspected. */
  readonly inspectedPairCount: number;
  /** Total caller-supplied pair count. */
  readonly totalPairCount: number;
  /** Number of supplied pairs omitted by the configured work bound. */
  readonly omittedPairCount: number;
  /** Number of inspected pairs rejected because refs were missing or both sides were null. */
  readonly invalidPairCount: number;
  /** Normalized maximum pair count retained by this result. */
  readonly pairLimit: number;
  /** Finite duration threshold below which matched pairs are treated as unchanged. */
  readonly durationChangeThresholdMs: number;
  /** Whether every supplied pair was inspected and valid. */
  readonly complete: boolean;
};

/** Inputs for one bounded exact-pair comparison overlay. */
export type BuildTraceComparisonVisualOverlayOptions = {
  /** Primary baseline trace. */
  readonly primary: TraceComparisonAnalysisTrace;
  /** Comparison candidate trace, or null when unavailable. */
  readonly comparison?: TraceComparisonAnalysisTrace | null;
  /** Exact caller- or adapter-supplied role-qualified pairs. */
  readonly pairs: readonly TraceComparisonVisualPairInput[];
  /** Optional human-readable overlay label. */
  readonly label?: string;
  /** Optional theme-owned overlay palette. */
  readonly palette?: TraceComparisonOverlayPalette;
  /** Optional maximum number of pairs inspected and retained. */
  readonly maxPairs?: number;
  /** Optional non-negative duration delta treated as unchanged. */
  readonly durationChangeThresholdMs?: number;
};

/**
 * Builds bounded semantic comparisons and role-local overlay markers from exact supplied pairs.
 *
 * This function performs no matching and never scans either graph. It reads only the supplied
 * refs, retains at most `maxPairs` scalar rows, and leaves geometry preparation to TraceEngine.
 */
export function buildTraceComparisonVisualOverlay(
  options: BuildTraceComparisonVisualOverlayOptions,
): TraceComparisonVisualOverlay {
  const pairLimit = normalizePositiveLimit(
    options.maxPairs,
    DEFAULT_TRACE_COMPARISON_VISUAL_PAIR_LIMIT,
    MAX_TRACE_COMPARISON_VISUAL_PAIR_LIMIT,
  );
  const durationChangeThresholdMs = normalizeNonNegativeFinite(options.durationChangeThresholdMs);
  const totalPairCount = Math.min(Number.MAX_SAFE_INTEGER, options.pairs.length);
  const comparisonTraceId = options.comparison?.id ?? null;
  const base = {
    version: TRACE_COMPARISON_VISUAL_VERSION,
    primaryTraceId: validateTraceId(options.primary.id, 'primary'),
    comparisonTraceId: comparisonTraceId ? validateTraceId(comparisonTraceId, 'comparison') : null,
    label: boundText(options.label ?? 'Span comparison', MAX_OVERLAY_LABEL_LENGTH),
    pairLimit,
    durationChangeThresholdMs,
    totalPairCount,
  } as const;
  if (!options.comparison) {
    return {
      ...base,
      status: 'unavailable',
      pairs: [],
      markers: [],
      inspectedPairCount: 0,
      omittedPairCount: totalPairCount,
      invalidPairCount: 0,
      complete: false,
    };
  }

  const palette = normalizePalette(options.palette ?? DEFAULT_TRACE_COMPARISON_OVERLAY_PALETTE);
  const pairs: TraceComparisonVisualPair[] = [];
  const markers: TraceComparisonOverlayMarker[] = [];
  const inspectedPairCount = Math.min(totalPairCount, pairLimit);
  let invalidPairCount = 0;
  for (let index = 0; index < inspectedPairCount; index += 1) {
    const input = options.pairs[index];
    if (!input) {
      invalidPairCount += 1;
      continue;
    }
    const primary = buildVisualSpan('primary', options.primary.traceGraph, input.primarySpanRef);
    const comparison = buildVisualSpan(
      'comparison',
      options.comparison.traceGraph,
      input.comparisonSpanRef,
    );
    const expectedPrimary = input.primarySpanRef != null;
    const expectedComparison = input.comparisonSpanRef != null;
    if (
      (!expectedPrimary && !expectedComparison) ||
      (expectedPrimary && !primary) ||
      (expectedComparison && !comparison)
    ) {
      invalidPairCount += 1;
      continue;
    }
    const pair = buildVisualPair({
      input,
      index,
      primary,
      comparison,
      durationChangeThresholdMs,
      palette,
    });
    pairs.push(pair);
    if (pair.primary) {
      markers.push(buildOverlayMarker(pair, pair.primary));
    }
    if (pair.comparison) {
      markers.push(buildOverlayMarker(pair, pair.comparison));
    }
  }
  const omittedPairCount = Math.max(0, totalPairCount - inspectedPairCount);
  const complete = omittedPairCount === 0 && invalidPairCount === 0;
  return {
    ...base,
    status: complete ? 'ready' : 'partial',
    pairs,
    markers,
    inspectedPairCount,
    omittedPairCount,
    invalidPairCount,
    complete,
  };
}

const MAX_TRACE_ID_LENGTH = 120;
const MAX_OVERLAY_LABEL_LENGTH = 160;
const MAX_PAIR_ID_LENGTH = 160;
const MAX_PAIR_LABEL_LENGTH = 160;
const MAX_SPAN_NAME_LENGTH = 240;

type BuildVisualPairOptions = {
  /** Caller-supplied pair metadata. */
  readonly input: TraceComparisonVisualPairInput;
  /** Bounded caller-order index used for stable fallback ids. */
  readonly index: number;
  /** Validated primary span details. */
  readonly primary: TraceComparisonVisualSpan | null;
  /** Validated comparison span details. */
  readonly comparison: TraceComparisonVisualSpan | null;
  /** Finite duration delta treated as unchanged. */
  readonly durationChangeThresholdMs: number;
  /** Validated theme palette. */
  readonly palette: TraceComparisonOverlayPalette;
};

/** Builds one immutable exact-pair comparison from already validated role-local spans. */
function buildVisualPair(options: BuildVisualPairOptions): TraceComparisonVisualPair {
  const { primary, comparison } = options;
  const durationDelta =
    primary && comparison ? saturatingSignedDelta(comparison.durationMs, primary.durationMs) : null;
  const outgoingDependencyDelta =
    primary?.outgoingDependencyCount != null && comparison?.outgoingDependencyCount != null
      ? comparison.outgoingDependencyCount - primary.outgoingDependencyCount
      : null;
  const direction = getVisualDirection(durationDelta, options.durationChangeThresholdMs);
  const change = getVisualChange(primary, comparison, direction, outgoingDependencyDelta);
  const style = getOverlayStyle(change, direction, options.palette);
  const label = options.input.label ?? comparison?.name ?? primary?.name ?? 'Span comparison';
  return {
    id: buildStablePairId(options.input.id, options.index),
    label: boundText(label, MAX_PAIR_LABEL_LENGTH),
    primary,
    comparison,
    change,
    direction,
    delta: {
      durationMs: durationDelta,
      outgoingDependencyCount: outgoingDependencyDelta,
    },
    ratio: {
      duration:
        primary && comparison ? finiteRatio(comparison.durationMs, primary.durationMs) : null,
      outgoingDependencyCount:
        primary?.outgoingDependencyCount != null && comparison?.outgoingDependencyCount != null
          ? finiteRatio(comparison.outgoingDependencyCount, primary.outgoingDependencyCount)
          : null,
    },
    style,
  };
}

/** Reads bounded scalar span details without materializing or retaining raw trace rows. */
function buildVisualSpan(
  role: TraceComparisonAnalysisRole,
  graph: TraceGraph,
  spanRef: SpanRef | null | undefined,
): TraceComparisonVisualSpan | null {
  if (spanRef == null || !graph.getSpanDetailSource(spanRef)) {
    return null;
  }
  const durationMs = graph.getSpanDurationMs(spanRef);
  const startTimeMs = graph.getSpanStartTimeMs(spanRef);
  return {
    role,
    spanRef,
    name: boundText(graph.getSpanName(spanRef) ?? 'Unnamed span', MAX_SPAN_NAME_LENGTH),
    startTimeMs: startTimeMs != null && Number.isFinite(startTimeMs) ? startTimeMs : null,
    durationMs:
      durationMs != null && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0,
    outgoingDependencyCount:
      graph.traceDataset.outgoingDependencyAdjacency === undefined
        ? null
        : graph.getSpanOutgoingDependencyRefs(spanRef).length,
  };
}

/** Creates one role-local marker from an immutable comparison pair. */
function buildOverlayMarker(
  pair: TraceComparisonVisualPair,
  span: TraceComparisonVisualSpan,
): TraceComparisonOverlayMarker {
  return {
    pairId: pair.id,
    role: span.role,
    spanRef: span.spanRef,
    change: pair.change,
    direction: pair.direction,
    style: pair.style,
  };
}

/** Classifies the direction of one finite duration delta. */
function getVisualDirection(
  durationDelta: number | null,
  durationChangeThresholdMs: number,
): TraceComparisonVisualDirection {
  if (durationDelta == null || Math.abs(durationDelta) <= durationChangeThresholdMs) {
    return 'neutral';
  }
  return durationDelta > 0 ? 'regression' : 'improvement';
}

/** Classifies exact pair presence and scalar changes. */
function getVisualChange(
  primary: TraceComparisonVisualSpan | null,
  comparison: TraceComparisonVisualSpan | null,
  direction: TraceComparisonVisualDirection,
  outgoingDependencyDelta: number | null,
): TraceComparisonVisualChange {
  if (!primary) {
    return 'added';
  }
  if (!comparison) {
    return 'removed';
  }
  return direction !== 'neutral' ||
    (outgoingDependencyDelta != null && outgoingDependencyDelta !== 0)
    ? 'changed'
    : 'unchanged';
}

/** Selects one theme style from semantic comparison state. */
function getOverlayStyle(
  change: TraceComparisonVisualChange,
  direction: TraceComparisonVisualDirection,
  palette: TraceComparisonOverlayPalette,
): TraceComparisonOverlayStyle {
  if (change === 'added' || change === 'removed' || change === 'unchanged') {
    return palette[change];
  }
  return direction === 'regression'
    ? palette.regression
    : direction === 'improvement'
      ? palette.improvement
      : palette.changed;
}

/** Copies and validates caller-owned palette tuples before retaining them. */
function normalizePalette(palette: TraceComparisonOverlayPalette): TraceComparisonOverlayPalette {
  return {
    added: normalizeOverlayStyle(palette.added),
    removed: normalizeOverlayStyle(palette.removed),
    regression: normalizeOverlayStyle(palette.regression),
    improvement: normalizeOverlayStyle(palette.improvement),
    changed: normalizeOverlayStyle(palette.changed),
    unchanged: normalizeOverlayStyle(palette.unchanged),
  };
}

/** Copies one theme style into finite byte-clamped RGBA tuples. */
function normalizeOverlayStyle(style: TraceComparisonOverlayStyle): TraceComparisonOverlayStyle {
  return {
    fillColor: normalizeTraceColor(style.fillColor),
    lineColor: normalizeTraceColor(style.lineColor),
  };
}

/** Copies one color into a four-channel byte-clamped tuple. */
function normalizeTraceColor(color: TraceColor): TraceColor {
  return [
    normalizeColorChannel(color[0]),
    normalizeColorChannel(color[1]),
    normalizeColorChannel(color[2]),
    normalizeColorChannel(color[3]),
  ];
}

/** Normalizes one finite color channel into an integer byte. */
function normalizeColorChannel(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(255, Math.round(value))) : 0;
}

/** Builds a finite signed difference without overflowing JSON numbers. */
function saturatingSignedDelta(comparison: number, primary: number): number {
  const delta = comparison - primary;
  if (Number.isFinite(delta)) {
    return delta;
  }
  return comparison >= primary ? Number.MAX_VALUE : -Number.MAX_VALUE;
}

/** Returns one finite non-negative ratio or null when the baseline is zero. */
function finiteRatio(comparison: number, primary: number): number | null {
  if (primary === 0) {
    return null;
  }
  const ratio = comparison / primary;
  return Number.isFinite(ratio) ? ratio : Number.MAX_VALUE;
}

/** Normalizes a positive integer limit against a default and hard maximum. */
function normalizePositiveLimit(
  value: number | undefined,
  fallback: number,
  maximum: number,
): number {
  return value == null || !Number.isFinite(value)
    ? fallback
    : Math.min(maximum, Math.max(1, Math.floor(value)));
}

/** Normalizes an optional duration threshold to a finite non-negative value. */
function normalizeNonNegativeFinite(value: number | undefined): number {
  return value == null || !Number.isFinite(value) ? 0 : Math.max(0, value);
}

/** Keeps the caller-order suffix intact so bounded long pair ids remain unique. */
function buildStablePairId(id: string | undefined, index: number): string {
  const suffix = `:${index}`;
  const prefixLength = Math.max(1, MAX_PAIR_ID_LENGTH - suffix.length);
  return `${boundText(id ?? 'pair', prefixLength)}${suffix}`;
}

/** Rejects unstable, unsafe host trace identities instead of truncating them into collisions. */
function validateTraceId(id: string, role: TraceComparisonAnalysisRole): string {
  if (
    typeof id !== 'string' ||
    id.trim().length === 0 ||
    id.length > MAX_TRACE_ID_LENGTH ||
    /[\u0000-\u001f\u007f]/u.test(id)
  ) {
    throw new Error(`The ${role} trace id must be a nonempty safe string up to 120 characters.`);
  }
  return id;
}

/** Bounds one caller-owned display string. */
function boundText(value: string, maximumLength: number): string {
  const normalized = String(value);
  return normalized.length <= maximumLength
    ? normalized
    : `${normalized.slice(0, maximumLength - 1)}…`;
}

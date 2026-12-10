import {
  parseTraceInvestigationBookmark,
  serializeTraceInvestigationBookmark,
} from './trace-investigation-bookmark';

import type { TraceInvestigationBookmarkV1 } from './trace-investigation-bookmark';

/** Maximum UTF-8 byte length accepted for one serialized investigation bundle. */
export const MAX_TRACE_INVESTIGATION_BUNDLE_BYTES = 64 * 1024;

/** Maximum number of ordered trace slots retained by one investigation bundle. */
export const MAX_TRACE_INVESTIGATION_BUNDLE_TRACES = 8;

const MAX_BUNDLE_NAME_LENGTH = 256;
const MAX_TRACE_LABEL_LENGTH = 256;
const MAX_SOURCE_NAMESPACE_LENGTH = 64;
const MAX_SOURCE_KEY_LENGTH = 256;
const MAX_SLOT_ID_LENGTH = 64;
const MAX_ANCHOR_LABEL_LENGTH = 256;
const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Inert host-resolved source identity that carries no URL, path, or authorization data. */
export type TraceInvestigationBundleSourceReference = {
  /** Host-defined resolver namespace, such as `tracevis.example`. */
  readonly namespace: string;
  /** Opaque bounded key interpreted only by an allowlisted host resolver. */
  readonly key: string;
};

/** One ordered trace slot retained by a portable investigation bundle. */
export type TraceInvestigationBundleTraceV1 = {
  /** Bundle-local stable identity used by comparison state. */
  readonly slotId: string;
  /** Human-readable trace label. */
  readonly label: string;
  /** Optional inert source reference; null means the host must match an already loaded trace. */
  readonly source: TraceInvestigationBundleSourceReference | null;
};

/** One absolute timestamp pair supporting a comparison alignment. */
export type TraceInvestigationBundleAlignmentAnchor = {
  /** Absolute timestamp in the primary trace. */
  readonly primaryTimeMs: number;
  /** Absolute timestamp in the comparison trace. */
  readonly comparisonTimeMs: number;
  /** Optional bounded human-readable alignment reason. */
  readonly label: string | null;
};

/** Bounded two-trace comparison state retained by an investigation bundle. */
export type TraceInvestigationBundleComparisonV1 = {
  /** Slot mounted as the primary comparison role. */
  readonly primarySlotId: string;
  /** Slot mounted as the comparison role. */
  readonly comparisonSlotId: string;
  /** How the serialized comparison transform was established. */
  readonly alignmentMode: 'manual' | 'starts' | 'ends' | 'bounds' | 'anchors';
  /** Horizontal translation in primary trace milliseconds. */
  readonly traceOffsetMs: number;
  /** Positive horizontal scale applied to comparison-local time. */
  readonly traceScale: number;
  /** Zero, one, or two absolute timestamp pairs supporting the transform. */
  readonly anchors: readonly TraceInvestigationBundleAlignmentAnchor[];
  /** Whether stable span ids should link selections across the two traces. */
  readonly linkSelectionBySpanId: boolean;
};

/** Version-one portable workspace state without raw traces or acquisition authority. */
export type TraceInvestigationBundleV1 = {
  /** Bundle schema version. */
  readonly version: 1;
  /** Optional human-readable investigation name. */
  readonly name: string | null;
  /** Ordered trace slots; the first slot is the primary viewer trace. */
  readonly traces: readonly TraceInvestigationBundleTraceV1[];
  /** Primary-viewer investigation state. */
  readonly bookmark: TraceInvestigationBookmarkV1;
  /** Optional comparison state for the first two trace slots. */
  readonly comparison: TraceInvestigationBundleComparisonV1 | null;
};

/** Parses and validates one bounded, strict version-one investigation bundle. */
export function parseTraceInvestigationBundle(
  serializedBundle: string,
): TraceInvestigationBundleV1 | null {
  if (
    serializedBundle.length === 0 ||
    getUtf8ByteLength(serializedBundle) > MAX_TRACE_INVESTIGATION_BUNDLE_BYTES
  ) {
    return null;
  }
  try {
    return normalizeTraceInvestigationBundle(JSON.parse(serializedBundle));
  } catch {
    return null;
  }
}

/** Serializes one bounded version-one investigation bundle, returning null when invalid. */
export function serializeTraceInvestigationBundle(
  bundle: Readonly<TraceInvestigationBundleV1>,
): string | null {
  const normalizedBundle = normalizeTraceInvestigationBundle(bundle);
  if (!normalizedBundle) {
    return null;
  }
  try {
    const serializedBundle = JSON.stringify(normalizedBundle);
    return getUtf8ByteLength(serializedBundle) <= MAX_TRACE_INVESTIGATION_BUNDLE_BYTES
      ? serializedBundle
      : null;
  } catch {
    return null;
  }
}

/** Validates strict bundle fields and returns an owned JSON-safe value. */
function normalizeTraceInvestigationBundle(value: unknown): TraceInvestigationBundleV1 | null {
  if (!isStrictRecord(value, BUNDLE_KEYS) || value.version !== 1) {
    return null;
  }
  const name = normalizeOptionalBoundedString(value.name, MAX_BUNDLE_NAME_LENGTH);
  const traces = normalizeTraces(value.traces);
  const bookmark = normalizeBookmark(value.bookmark);
  if (name === undefined || !traces || !bookmark) {
    return null;
  }
  const comparison = normalizeComparison(value.comparison, traces);
  if (comparison === undefined) {
    return null;
  }
  return { version: 1, name, traces, bookmark, comparison };
}

/** Validates and owns the nested bookmark through its public strict codec. */
function normalizeBookmark(value: unknown): TraceInvestigationBookmarkV1 | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  try {
    const serialized = serializeTraceInvestigationBookmark(value as TraceInvestigationBookmarkV1);
    return serialized ? parseTraceInvestigationBookmark(serialized) : null;
  } catch {
    return null;
  }
}

/** Validates ordered trace slots and their inert source identities. */
function normalizeTraces(value: unknown): TraceInvestigationBundleTraceV1[] | null {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_TRACE_INVESTIGATION_BUNDLE_TRACES
  ) {
    return null;
  }
  const traces: TraceInvestigationBundleTraceV1[] = [];
  const slotIds = new Set<string>();
  for (const candidate of value) {
    if (
      !isStrictRecord(candidate, TRACE_KEYS) ||
      !isSafeIdentifier(candidate.slotId, MAX_SLOT_ID_LENGTH) ||
      slotIds.has(candidate.slotId) ||
      !isBoundedNonemptyString(candidate.label, MAX_TRACE_LABEL_LENGTH)
    ) {
      return null;
    }
    const source = normalizeSourceReference(candidate.source);
    if (source === undefined) {
      return null;
    }
    traces.push({ slotId: candidate.slotId, label: candidate.label, source });
    slotIds.add(candidate.slotId);
  }
  return traces;
}

/** Validates an inert source reference without accepting URLs or file paths. */
function normalizeSourceReference(
  value: unknown,
): TraceInvestigationBundleSourceReference | null | undefined {
  if (value === null) {
    return null;
  }
  if (
    !isStrictRecord(value, SOURCE_KEYS) ||
    !isSafeIdentifier(value.namespace, MAX_SOURCE_NAMESPACE_LENGTH) ||
    !isSafeIdentifier(value.key, MAX_SOURCE_KEY_LENGTH)
  ) {
    return undefined;
  }
  return { namespace: value.namespace, key: value.key };
}

/** Validates optional comparison state against the first two ordered trace slots. */
function normalizeComparison(
  value: unknown,
  traces: readonly TraceInvestigationBundleTraceV1[],
): TraceInvestigationBundleComparisonV1 | null | undefined {
  if (value === null) {
    return null;
  }
  if (
    traces.length < 2 ||
    !isStrictRecord(value, COMPARISON_KEYS) ||
    value.primarySlotId !== traces[0]?.slotId ||
    value.comparisonSlotId !== traces[1]?.slotId ||
    !isAlignmentMode(value.alignmentMode) ||
    !isFiniteNumber(value.traceOffsetMs) ||
    !isFiniteNumber(value.traceScale) ||
    value.traceScale <= 0 ||
    typeof value.linkSelectionBySpanId !== 'boolean'
  ) {
    return undefined;
  }
  const anchors = normalizeAnchors(value.anchors);
  if (
    !anchors ||
    !areAnchorsValidForMode(value.alignmentMode, anchors.length) ||
    !areComparisonAnchorsConsistentWithScale(value.alignmentMode, anchors, value.traceScale)
  ) {
    return undefined;
  }
  return {
    primarySlotId: value.primarySlotId,
    comparisonSlotId: value.comparisonSlotId,
    alignmentMode: value.alignmentMode,
    traceOffsetMs: value.traceOffsetMs,
    traceScale: value.traceScale,
    anchors,
    linkSelectionBySpanId: value.linkSelectionBySpanId,
  };
}

/** Validates at most two finite comparison alignment anchors. */
function normalizeAnchors(value: unknown): TraceInvestigationBundleAlignmentAnchor[] | null {
  if (!Array.isArray(value) || value.length > 2) {
    return null;
  }
  const anchors: TraceInvestigationBundleAlignmentAnchor[] = [];
  for (const candidate of value) {
    if (
      !isStrictRecord(candidate, ANCHOR_KEYS) ||
      !isFiniteNumber(candidate.primaryTimeMs) ||
      !isFiniteNumber(candidate.comparisonTimeMs)
    ) {
      return null;
    }
    const label = normalizeOptionalBoundedString(candidate.label, MAX_ANCHOR_LABEL_LENGTH);
    if (label === undefined) {
      return null;
    }
    anchors.push({
      primaryTimeMs: candidate.primaryTimeMs,
      comparisonTimeMs: candidate.comparisonTimeMs,
      label,
    });
  }
  return anchors;
}

/** Returns whether the alignment mode has the expected amount of supporting evidence. */
function areAnchorsValidForMode(
  mode: TraceInvestigationBundleComparisonV1['alignmentMode'],
  anchorCount: number,
): boolean {
  if (mode === 'manual') {
    return anchorCount === 0;
  }
  if (mode === 'bounds') {
    return anchorCount === 2;
  }
  return anchorCount >= 1 && anchorCount <= 2;
}

/** Validates a two-anchor transform before it reaches the comparison controller. */
function areComparisonAnchorsConsistentWithScale(
  mode: TraceInvestigationBundleComparisonV1['alignmentMode'],
  anchors: readonly TraceInvestigationBundleAlignmentAnchor[],
  traceScale: number,
): boolean {
  if (mode !== 'anchors' || anchors.length !== 2) {
    return true;
  }
  const primaryDelta = anchors[1]!.primaryTimeMs - anchors[0]!.primaryTimeMs;
  const comparisonDelta = anchors[1]!.comparisonTimeMs - anchors[0]!.comparisonTimeMs;
  if (primaryDelta === 0 || comparisonDelta === 0) {
    return false;
  }
  const anchorScale = primaryDelta / comparisonDelta;
  return (
    Number.isFinite(anchorScale) && anchorScale > 0 && approximatelyEqual(anchorScale, traceScale)
  );
}

/** Compares finite transform values using the controller's scale tolerance. */
function approximatelyEqual(left: number, right: number): boolean {
  return Math.abs(left - right) <= Number.EPSILON * Math.max(1, Math.abs(left), Math.abs(right));
}

/** Returns whether a value is a supported comparison alignment mode. */
function isAlignmentMode(
  value: unknown,
): value is TraceInvestigationBundleComparisonV1['alignmentMode'] {
  return (
    value === 'manual' ||
    value === 'starts' ||
    value === 'ends' ||
    value === 'bounds' ||
    value === 'anchors'
  );
}

/** Returns whether a value is a bounded authority-free identifier. */
function isSafeIdentifier(value: unknown, maximumLength: number): value is string {
  return isBoundedNonemptyString(value, maximumLength) && SAFE_IDENTIFIER_PATTERN.test(value);
}

/** Normalizes a nullable bounded string. */
function normalizeOptionalBoundedString(
  value: unknown,
  maximumLength: number,
): string | null | undefined {
  if (value === null) {
    return null;
  }
  return isBoundedNonemptyString(value, maximumLength) ? value : undefined;
}

/** Returns whether a value is a finite JSON number. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Returns whether a value is a nonempty bounded string. */
function isBoundedNonemptyString(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximumLength;
}

/** Returns whether a plain object has exactly the expected keys. */
function isStrictRecord(
  value: unknown,
  expectedKeys: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return false;
  }
  const keys = Object.keys(value);
  return keys.length === expectedKeys.length && keys.every((key) => expectedKeys.includes(key));
}

/** Counts UTF-8 bytes without relying on a browser-only API. */
function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

const BUNDLE_KEYS = ['version', 'name', 'traces', 'bookmark', 'comparison'] as const;
const TRACE_KEYS = ['slotId', 'label', 'source'] as const;
const SOURCE_KEYS = ['namespace', 'key'] as const;
const COMPARISON_KEYS = [
  'primarySlotId',
  'comparisonSlotId',
  'alignmentMode',
  'traceOffsetMs',
  'traceScale',
  'anchors',
  'linkSelectionBySpanId',
] as const;
const ANCHOR_KEYS = ['primaryTimeMs', 'comparisonTimeMs', 'label'] as const;

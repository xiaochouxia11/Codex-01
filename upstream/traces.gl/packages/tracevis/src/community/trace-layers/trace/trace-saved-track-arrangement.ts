import { buildTracePreparedTrackState } from './trace-track-model';

import type { TraceTrackArrangement, TraceTrackDescriptor } from './trace-track-model';

/** Maximum encoded UTF-8 size accepted for one portable saved track arrangement. */
export const MAX_TRACE_SAVED_TRACK_ARRANGEMENT_BYTES = 16 * 1024;

const MAX_TRACK_IDS = 256;
const MAX_TRACK_ID_LENGTH = 256;
const MAX_ARRANGEMENT_ID_LENGTH = 256;
const MAX_ARRANGEMENT_LABEL_LENGTH = 256;

/** Creates one validated, owned saved-arrangement document for host persistence. */
export function createTraceSavedTrackArrangement(
  params: CreateTraceSavedTrackArrangementParams,
): TraceSavedTrackArrangementV1 {
  const normalized = normalizeTraceSavedTrackArrangement({ version: 1, ...params });
  if (
    !normalized ||
    getUtf8ByteLength(JSON.stringify(normalized)) > MAX_TRACE_SAVED_TRACK_ARRANGEMENT_BYTES
  ) {
    throw new Error('Invalid or oversized traces.gl saved track arrangement.');
  }
  return normalized;
}

/** Parses one strict, bounded saved-arrangement JSON document. */
export function parseTraceSavedTrackArrangement(
  serializedArrangement: string,
): TraceSavedTrackArrangementV1 | null {
  if (
    serializedArrangement.length === 0 ||
    serializedArrangement.length > MAX_TRACE_SAVED_TRACK_ARRANGEMENT_BYTES ||
    getUtf8ByteLength(serializedArrangement) > MAX_TRACE_SAVED_TRACK_ARRANGEMENT_BYTES
  ) {
    return null;
  }
  try {
    return normalizeTraceSavedTrackArrangement(JSON.parse(serializedArrangement));
  } catch {
    return null;
  }
}

/** Serializes one strict, bounded saved-arrangement document. */
export function serializeTraceSavedTrackArrangement(
  arrangement: Readonly<TraceSavedTrackArrangementV1>,
): string | null {
  const normalized = normalizeTraceSavedTrackArrangement(arrangement);
  if (!normalized) {
    return null;
  }
  const serialized = JSON.stringify(normalized);
  return getUtf8ByteLength(serialized) <= MAX_TRACE_SAVED_TRACK_ARRANGEMENT_BYTES
    ? serialized
    : null;
}

/** Reconciles portable stable ids against the tracks currently available to a host. */
export function reconcileTraceSavedTrackArrangement(
  tracks: readonly TraceTrackDescriptor[],
  savedArrangement: Readonly<TraceSavedTrackArrangementV1>,
): TraceTrackArrangement {
  return buildTracePreparedTrackState({
    tracks,
    arrangement: savedArrangement.arrangement,
  }).arrangement;
}

/** Inputs used to create one named, portable track arrangement. */
export type CreateTraceSavedTrackArrangementParams = {
  /** Stable host-defined preset or saved-view identity. */
  readonly id: string;
  /** Human-readable arrangement label. */
  readonly label: string;
  /** Stable-id ordering, visibility, and collapse state to persist. */
  readonly arrangement: TraceTrackArrangement;
};

/** Version-one portable track arrangement without trace rows or source metadata. */
export type TraceSavedTrackArrangementV1 = {
  /** Saved-arrangement schema version. */
  readonly version: 1;
  /** Stable host-defined preset or saved-view identity. */
  readonly id: string;
  /** Human-readable arrangement label. */
  readonly label: string;
  /** Stable-id ordering, visibility, and collapse state. */
  readonly arrangement: TraceTrackArrangement;
};

/** Validates strict document fields and returns an owned JSON-safe value. */
function normalizeTraceSavedTrackArrangement(value: unknown): TraceSavedTrackArrangementV1 | null {
  if (
    !isStrictRecord(value, DOCUMENT_KEYS) ||
    value.version !== 1 ||
    !isBoundedNonemptyString(value.id, MAX_ARRANGEMENT_ID_LENGTH) ||
    !isBoundedNonemptyString(value.label, MAX_ARRANGEMENT_LABEL_LENGTH) ||
    !isStrictRecord(value.arrangement, ARRANGEMENT_KEYS)
  ) {
    return null;
  }
  const trackOrder = normalizeBoundedUniqueTrackIds(value.arrangement.trackOrder);
  const hiddenTrackIds = normalizeBoundedUniqueTrackIds(value.arrangement.hiddenTrackIds);
  const collapsedTrackIds = normalizeBoundedUniqueTrackIds(value.arrangement.collapsedTrackIds);
  if (!trackOrder || !hiddenTrackIds || !collapsedTrackIds) {
    return null;
  }
  return {
    version: 1,
    id: value.id,
    label: value.label,
    arrangement: { trackOrder, hiddenTrackIds, collapsedTrackIds },
  };
}

/** Validates one bounded, duplicate-free stable track-id sequence. */
function normalizeBoundedUniqueTrackIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_TRACK_IDS) {
    return null;
  }
  const trackIds: string[] = [];
  const trackIdSet = new Set<string>();
  for (const trackId of value) {
    if (!isBoundedNonemptyString(trackId, MAX_TRACK_ID_LENGTH) || trackIdSet.has(trackId)) {
      return null;
    }
    trackIds.push(trackId);
    trackIdSet.add(trackId);
  }
  return trackIds;
}

/** Checks one plain record against an exact allowlist of keys. */
function isStrictRecord(
  value: unknown,
  allowedKeys: ReadonlySet<string>,
): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  return keys.length === allowedKeys.size && keys.every((key) => allowedKeys.has(key));
}

/** Checks one non-empty string against a finite UTF-16 length bound. */
function isBoundedNonemptyString(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximumLength;
}

/** Counts encoded UTF-8 bytes for the portable document boundary. */
function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

const DOCUMENT_KEYS = new Set(['version', 'id', 'label', 'arrangement']);
const ARRANGEMENT_KEYS = new Set(['trackOrder', 'hiddenTrackIds', 'collapsedTrackIds']);

const TRACE_RUBBER_BAND_TARGETS = new WeakSet<readonly number[]>();

/** Marks a target produced by an active trace rubber-band gesture or spring. */
export function markTraceRubberBandTarget(target: readonly number[]): void {
  TRACE_RUBBER_BAND_TARGETS.add(target);
}

/** Returns whether a target belongs to an active trace rubber-band gesture or spring. */
export function isTraceRubberBandTarget(target: readonly number[] | null | undefined): boolean {
  return Boolean(target && TRACE_RUBBER_BAND_TARGETS.has(target));
}

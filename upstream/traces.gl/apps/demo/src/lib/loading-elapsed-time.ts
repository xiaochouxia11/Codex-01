/** Formats a visible trace load's elapsed wall-clock time as whole seconds. */
export function formatLoadingElapsedTime(
  startTimestampMs: number | null | undefined,
  nowTimestampMs: number,
): string | null {
  if (
    startTimestampMs == null ||
    !Number.isFinite(startTimestampMs) ||
    !Number.isFinite(nowTimestampMs)
  ) {
    return null;
  }
  const elapsedSeconds = Math.max(0, Math.floor((nowTimestampMs - startTimestampMs) / 1000));
  return `${elapsedSeconds}s`;
}

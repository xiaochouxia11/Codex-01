import { formatDuration } from 'traces.gl/infovis-layers';
import type { TimeAxisTickFormatter } from 'traces.gl/infovis-layers';

/** Formats elapsed milliseconds with explicit units and enough precision for the current tick spacing. */
export const formatElapsedTimeAxisTick: TimeAxisTickFormatter = (tick, context) => {
  if (!Number.isFinite(tick.value)) return '';
  const magnitude = Math.abs(tick.value) || context.step;
  const [divisor, unit] =
    magnitude >= 1000
      ? ([1000, 's'] as const)
      : magnitude >= 1
        ? ([1, 'ms'] as const)
        : magnitude >= 0.001
          ? ([0.001, 'µs'] as const)
          : ([0.000001, 'ns'] as const);
  // Keep minor ticks distinct even when zoomed into a small interval far from the origin.
  const digits = Math.min(
    9,
    Math.max(0, Math.ceil(Math.log10(divisor / Math.max(context.step, 1e-12))) + 1),
  );
  return `${Number((tick.value / divisor).toFixed(digits))}${unit}`;
};

/** Formats a fixed source-clock origin without repeating dates on elapsed-time ticks. */
export function formatTimeAxisOrigin(originMs: number): string {
  if (!Number.isFinite(originMs)) return 'Time origin unavailable';
  // Only timestamps outside the JavaScript Date range need a numeric fallback.
  if (Math.abs(originMs) > 8.64e15) {
    return `Source clock: ${originMs} ms`;
  }
  return `Trace start: ${new Date(originMs).toISOString().replace('T', ' ').replace('Z', ' UTC')}`;
}

/** Formats one graph-relative duration for a time-axis label. */
export function formatRelativeTimeAxisDuration(
  durationMs: number,
  format: 'long' | 'short',
  includeUnit: boolean,
): string {
  if (!Number.isFinite(durationMs)) {
    return '';
  }
  if (durationMs === 0) {
    return '0';
  }

  const absoluteDurationMs = Math.abs(durationMs);
  if (absoluteDurationMs < 1) {
    return formatCompactRelativeTimeAxisDuration(durationMs);
  }

  if (!includeUnit) {
    return formatDuration(durationMs, format);
  }

  const suffix = getRelativeTimeAxisDurationSuffix(durationMs);
  return `${formatDuration(durationMs, format)}${suffix}`;
}

/** Returns the compact duration unit suffix for one graph-relative axis duration. */
function getRelativeTimeAxisDurationSuffix(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs === 0) {
    return '';
  }

  const absoluteDurationMs = Math.abs(durationMs);
  return absoluteDurationMs >= 24 * 60 * 60 * 1000
    ? 'd'
    : absoluteDurationMs >= 60 * 60 * 1000
      ? 'h'
      : absoluteDurationMs >= 60 * 1000
        ? 'm'
        : absoluteDurationMs >= 1000
          ? 's'
          : absoluteDurationMs >= 1
            ? 'ms'
            : absoluteDurationMs >= 0.001
              ? 'µs'
              : 'ns';
}

/** Formats one graph-relative duration using compact numeric units. */
function formatCompactRelativeTimeAxisDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs)) {
    return '';
  }
  if (durationMs === 0) {
    return '0';
  }

  const sign = durationMs < 0 ? '-' : '';
  const absoluteDurationMs = Math.abs(durationMs);
  const unit =
    absoluteDurationMs >= 24 * 60 * 60 * 1000
      ? { divisor: 24 * 60 * 60 * 1000, suffix: 'd' }
      : absoluteDurationMs >= 60 * 60 * 1000
        ? { divisor: 60 * 60 * 1000, suffix: 'h' }
        : absoluteDurationMs >= 60 * 1000
          ? { divisor: 60 * 1000, suffix: 'm' }
          : absoluteDurationMs >= 1000
            ? { divisor: 1000, suffix: 's' }
            : absoluteDurationMs >= 1
              ? { divisor: 1, suffix: 'ms' }
              : absoluteDurationMs >= 0.001
                ? { divisor: 0.001, suffix: 'µs' }
                : { divisor: 0.000001, suffix: 'ns' };
  const scaledValue = absoluteDurationMs / unit.divisor;
  const formattedValue =
    scaledValue >= 100
      ? scaledValue.toFixed(0)
      : scaledValue >= 10
        ? scaledValue.toFixed(1).replace(/\.0$/, '')
        : scaledValue.toFixed(2).replace(/(?:\.0+|(?<=\.\d)0)$/, '');

  return `${sign}${formattedValue}${unit.suffix}`;
}

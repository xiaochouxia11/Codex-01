// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

/**
 * Convert a time in microseconds to a human-readable string
 * @param us Time in microseconds
 */
export function formatTimeMs(
  timeMs: number,
  options?: {
    space?: boolean;
    roundDigits?: number;
  },
): string {
  const { space = true, roundDigits = 5 } = options || {};
  const sep = space ? ' ' : '';
  const sign = Math.sign(timeMs);
  const us = Math.abs(timeMs) * 1000;
  if (us === 0) {
    return `0${sep}s`;
  }
  if (us < 1000) {
    return assembleTimeString(sign, sep, roundDigits, { µs: us });
  }
  const ms = us / 1000;
  if (ms < 1000) {
    return assembleTimeString(sign, sep, roundDigits, { ms });
  }
  const s = ms / 1000;
  if (s < 60) {
    return assembleTimeString(sign, sep, roundDigits, { s });
  }
  const m = s / 60;
  if (m < 60) {
    const roundedMins = Math.floor(m);
    const remainingSecs = s % 60;
    return assembleTimeString(sign, sep, roundDigits, {
      m: roundedMins,
      s: remainingSecs,
    });
  }
  const h = m / 60;
  if (h < 24) {
    const roundedHrs = Math.floor(h);
    const roundedMins = Math.floor(m % 60);
    const remainingSecs = s % 60;
    return assembleTimeString(sign, sep, roundDigits, {
      h: roundedHrs,
      m: roundedMins,
      s: remainingSecs,
    });
  } else {
    const roundedDays = Math.floor(h / 24);
    const roundedHrs = Math.floor(h % 24);
    const roundedMins = Math.floor(m % 60);
    const remainingSecs = s % 60;
    return assembleTimeString(sign, sep, roundDigits, {
      d: roundedDays,
      h: roundedHrs,
      m: roundedMins,
      s: remainingSecs,
    });
  }
}

function assembleTimeString(
  sign: number,
  separator: string,
  roundDigits: number,
  parts: { [unit: string]: number },
) {
  return (
    (sign < 0 ? '-' : '') +
    Object.keys(parts)
      .filter((unit) => parts[unit] !== 0)
      .flatMap((unit) => [floatToStr(parts[unit]!, roundDigits), unit])
      .join(separator)
  );
}

export function formatTimeRangeMs(startMs: number, endMs: number): string {
  return `${formatTimeMs(startMs)} - ${formatTimeMs(endMs)}`;
}

/**
 * Convert a float to a string with a specified number of significant digits.
 * @param f The float to convert.
 * @param roundDigits The number of significant digits to round to (default is 5).
 * @returns The float as a string, rounded to the specified precision.
 */
export function floatToStr(f: number, roundDigits: number = 5): string {
  if (roundDigits < 1 || Number.isInteger(f)) {
    return f.toString();
  }

  // Round the float to the specified precision
  const precision = f.toPrecision(roundDigits);
  return parseFloat(precision).toString();
}

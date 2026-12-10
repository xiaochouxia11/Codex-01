import { describe, expect, it } from 'vitest';

import {
  formatRelativeTimeAxisDuration,
  formatElapsedTimeAxisTick,
  formatTimeAxisOrigin,
} from './deck-trace-graph-time-format';

describe('formatRelativeTimeAxisDuration', () => {
  it.each([
    { durationMs: 0.5, expected: '500µs' },
    { durationMs: 0.125, expected: '125µs' },
    { durationMs: 0.001, expected: '1µs' },
    { durationMs: 0.0005, expected: '500ns' },
    { durationMs: 0.000001, expected: '1ns' },
    { durationMs: -0.0005, expected: '-500ns' },
  ])('formats a deeply zoomed major tick as $expected', ({ durationMs, expected }) => {
    expect(formatRelativeTimeAxisDuration(durationMs, 'long', true)).toBe(expected);
  });

  it.each([
    { durationMs: 0.5, expected: '500µs' },
    { durationMs: 0.125, expected: '125µs' },
    { durationMs: 0.001, expected: '1µs' },
    { durationMs: 0.0005, expected: '500ns' },
    { durationMs: 0.000001, expected: '1ns' },
    { durationMs: -0.0005, expected: '-500ns' },
  ])('formats a deeply zoomed minor tick as $expected', ({ durationMs, expected }) => {
    expect(formatRelativeTimeAxisDuration(durationMs, 'short', false)).toBe(expected);
  });

  it.each([
    { durationMs: 0.9999, expected: '1000µs' },
    { durationMs: 0.012345, expected: '12.3µs' },
    { durationMs: 0.0012345, expected: '1.23µs' },
    { durationMs: 0.000012345, expected: '12.3ns' },
    { durationMs: 0.0000012345, expected: '1.23ns' },
  ])('keeps deeply zoomed axis labels compact as $expected', ({ durationMs, expected }) => {
    const label = formatRelativeTimeAxisDuration(durationMs, 'short', false);

    expect(label).toBe(expected);
    expect(label.length).toBeLessThanOrEqual(6);
    expect(label).not.toMatch(/\s|e[+-]?\d/i);
  });

  it('preserves zero and non-finite tick handling', () => {
    expect(formatRelativeTimeAxisDuration(0, 'short', false)).toBe('0');
    expect(formatRelativeTimeAxisDuration(Number.NaN, 'long', true)).toBe('');
    expect(formatRelativeTimeAxisDuration(Number.POSITIVE_INFINITY, 'short', false)).toBe('');
  });
});

describe('formatElapsedTimeAxisTick', () => {
  it.each([
    [0, 20000, '0s'],
    [5000, 20000, '5s'],
    [20000, 20000, '20s'],
    [60000, 20000, '60s'],
    [0.5, 0.1, '500µs'],
    [0.0005, 0.0001, '500ns'],
    [20000.01, 0.01, '20.00001s'],
  ])('formats %s milliseconds with unambiguous units', (value, step, expected) => {
    const context = {
      step,
      ticks: [],
      visibleRange: [0, 100000] as [number, number],
      coveredRange: [0, 100000] as [number, number],
    };
    expect(
      formatElapsedTimeAxisTick({ type: 'major', x: value, value, stepStart: 0 }, context),
    ).toBe(expected);
    expect(
      formatElapsedTimeAxisTick({ type: 'minor', x: value, value, stepStart: 10000 }, context),
    ).toBe(expected);
  });
});

describe('formatTimeAxisOrigin', () => {
  it('preserves date, milliseconds, and explicit UTC independently of local timezone', () => {
    expect(formatTimeAxisOrigin(Date.UTC(2026, 8, 8, 23, 6, 36, 123))).toBe(
      'Trace start: 2026-09-08 23:06:36.123 UTC',
    );
  });
  it('displays mocked dates at the Unix epoch as UTC dates', () => {
    expect(formatTimeAxisOrigin(20.4423828125)).toBe('Trace start: 1970-01-01 00:00:00.020 UTC');
    expect(formatTimeAxisOrigin(0)).toBe('Trace start: 1970-01-01 00:00:00.000 UTC');
  });
  it('handles invalid and out-of-calendar-range timestamps without throwing', () => {
    expect(formatTimeAxisOrigin(NaN)).toBe('Time origin unavailable');
    expect(formatTimeAxisOrigin(Infinity)).toBe('Time origin unavailable');
    expect(formatTimeAxisOrigin(9e15)).toBe('Source clock: 9000000000000000 ms');
  });
});

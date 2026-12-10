import { describe, expect, it } from 'vitest';

import {
  buildTraceComparisonAggregateCard,
  MAX_TRACE_COMPARISON_AGGREGATE_CARD_ROW_LIMIT,
} from './trace-comparison-aggregate-card';

import type { TraceComparisonAggregateMetrics } from './trace-comparison-analysis';

describe('buildTraceComparisonAggregateCard', () => {
  it('projects caller-owned aggregate rows without graph access', () => {
    const card = buildTraceComparisonAggregateCard({
      primary: { id: 'baseline', label: 'Baseline' },
      comparison: { id: 'candidate', label: 'Candidate' },
      label: 'Operations',
      rows: [
        {
          id: 'attention',
          label: 'Attention',
          group: 'compute',
          primary: metrics(2, 10),
          comparison: metrics(3, 16),
        },
        {
          id: 'comm',
          primary: metrics(1, 8),
          comparison: metrics(1, 4),
        },
      ],
      primaryTotals: metrics(3, 18),
      comparisonTotals: metrics(4, 20),
    });

    expect(card).toMatchObject({
      version: 1,
      status: 'ready',
      complete: true,
      totalRowCount: 2,
      omittedRowCount: 0,
      rows: [
        {
          id: 'attention',
          label: 'Attention',
          group: 'compute',
          delta: { spanCount: 1, durationMs: 6, dependencyCount: null },
          ratio: { spanCount: 1.5, durationMs: 1.6, dependencyCount: null },
          change: 'changed',
          direction: 'regression',
        },
        {
          id: 'comm',
          label: 'comm',
          group: null,
          change: 'changed',
          direction: 'improvement',
        },
      ],
      totalDelta: { spanCount: 1, durationMs: 2, dependencyCount: null },
      totalRatio: { spanCount: 4 / 3, durationMs: 20 / 18, dependencyCount: null },
    });
  });

  it('keeps dependency-only changes distinct from unchanged rows', () => {
    const card = buildTraceComparisonAggregateCard({
      primary: { id: 'baseline', label: 'Baseline' },
      comparison: { id: 'candidate', label: 'Candidate' },
      rows: [
        {
          id: 'same-duration',
          primary: metrics(1, 10, 1),
          comparison: metrics(1, 10, 2),
        },
      ],
      primaryTotals: metrics(1, 10, 1),
      comparisonTotals: metrics(1, 10, 2),
    });

    expect(card.rows[0]).toMatchObject({
      change: 'changed',
      direction: 'neutral',
      delta: { dependencyCount: 1 },
    });

    const unchanged = buildTraceComparisonAggregateCard({
      primary: { id: 'baseline', label: 'Baseline' },
      comparison: { id: 'candidate', label: 'Candidate' },
      rows: [
        {
          id: 'same',
          primary: metrics(1, 10),
          comparison: metrics(1, 10),
        },
      ],
      primaryTotals: metrics(1, 10),
      comparisonTotals: metrics(1, 10),
    });
    expect(unchanged.rows[0]).toMatchObject({ change: 'unchanged', direction: 'neutral' });
  });

  it('reports unavailable, invalid, and omitted evidence honestly', () => {
    const unavailable = buildTraceComparisonAggregateCard({
      primary: { id: 'baseline', label: 'Baseline' },
      comparison: null,
      rows: [
        {
          id: 'not-inspected',
          primary: metrics(1, 1),
          comparison: metrics(1, 2),
        },
      ],
      totalRowCount: 3,
      primaryTotals: metrics(0, 0),
      comparisonTotals: metrics(0, 0),
    });
    expect(unavailable).toMatchObject({
      status: 'unavailable',
      rows: [],
      inspectedRowCount: 0,
      omittedRowCount: 3,
      complete: false,
    });

    const rows = Array.from(
      { length: MAX_TRACE_COMPARISON_AGGREGATE_CARD_ROW_LIMIT + 3 },
      (_, i) =>
        i === 0
          ? {
              id: 'bad\u0000id',
              primary: metrics(1, 1),
              comparison: metrics(1, 2),
            }
          : {
              id: `row-${i}`,
              primary: metrics(1, 1),
              comparison: metrics(1, 2),
            },
    );
    const partial = buildTraceComparisonAggregateCard({
      primary: { id: 'baseline', label: 'Baseline' },
      comparison: { id: 'candidate', label: 'Candidate' },
      rows,
      totalRowCount: rows.length + 2,
      primaryTotals: metrics(1, 1),
      comparisonTotals: metrics(1, 2),
      maxRows: Number.MAX_SAFE_INTEGER,
    });

    expect(partial).toMatchObject({
      status: 'partial',
      complete: false,
      inspectedRowCount: MAX_TRACE_COMPARISON_AGGREGATE_CARD_ROW_LIMIT,
      totalRowCount: rows.length + 2,
      omittedRowCount: 5,
      invalidRowCount: 1,
    });
    expect(partial.rows).toHaveLength(MAX_TRACE_COMPARISON_AGGREGATE_CARD_ROW_LIMIT - 1);

    const invalidTotals = buildTraceComparisonAggregateCard({
      primary: { id: 'baseline', label: 'Baseline' },
      comparison: { id: 'candidate', label: 'Candidate' },
      rows: [],
      primaryTotals: metrics(0, Number.NaN),
      comparisonTotals: metrics(0, 0),
    });
    expect(invalidTotals).toMatchObject({ status: 'unavailable', complete: false });
  });

  it('preserves explicit partial status and finite duration deltas', () => {
    const largeDuration = Number.MAX_SAFE_INTEGER + 10_000;
    const card = buildTraceComparisonAggregateCard({
      primary: { id: 'baseline', label: 'Baseline' },
      comparison: { id: 'candidate', label: 'Candidate' },
      status: 'partial',
      rows: [
        {
          id: 'large-duration',
          primary: metrics(1, 0),
          comparison: metrics(1, largeDuration),
        },
      ],
      primaryTotals: metrics(1, 0),
      comparisonTotals: metrics(1, largeDuration),
    });

    expect(card).toMatchObject({
      status: 'partial',
      complete: false,
      totalDelta: { durationMs: largeDuration },
      rows: [{ delta: { durationMs: largeDuration } }],
    });
  });
});

/** Builds one valid aggregate metric fixture. */
function metrics(
  spanCount: number,
  durationMs: number,
  dependencyCount: number | null = null,
): TraceComparisonAggregateMetrics {
  return { spanCount, durationMs, dependencyCount };
}

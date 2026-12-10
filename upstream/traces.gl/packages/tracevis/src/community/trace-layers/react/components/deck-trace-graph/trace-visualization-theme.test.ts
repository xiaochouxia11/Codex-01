import { describe, expect, it } from 'vitest';

import {
  DARK_TRACE_VISUALIZATION_THEME,
  LIGHT_TRACE_VISUALIZATION_THEME,
} from './trace-visualization-theme';

describe('shared visualization palettes', () => {
  it('provides concrete canvas colors without requiring demo CSS', () => {
    expect(LIGHT_TRACE_VISUALIZATION_THEME.canvasBackgroundColor).toBe('#fff');
    expect(DARK_TRACE_VISUALIZATION_THEME.canvasBackgroundColor).toBe('#111722');
  });

  it.each([LIGHT_TRACE_VISUALIZATION_THEME, DARK_TRACE_VISUALIZATION_THEME])(
    'keeps measurement values black on yellow in either theme',
    (theme) => {
      expect(theme.measurementLabelColor).toEqual([0, 0, 0, 255]);
      expect(theme.measurementLabelBackgroundColor).toEqual([250, 204, 21, 255]);
    },
  );
});

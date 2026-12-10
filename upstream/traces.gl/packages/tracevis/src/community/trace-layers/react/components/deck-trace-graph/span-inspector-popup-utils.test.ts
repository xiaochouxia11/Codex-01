import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clampSpanInspectorTabBodyHeightPx,
  clampSpanInspectorWidthPx,
  getSpanInspectorMaxTabBodyHeightPx,
  getSpanInspectorMaxWidthPx,
  persistSpanInspectorPresentation,
  readSpanInspectorPresentation,
  SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY,
} from './span-inspector-popup-utils';

afterEach(() => {
  window.localStorage.removeItem(SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY);
  vi.restoreAllMocks();
});

describe('span-inspector-popup-utils', () => {
  it('defaults invalid or missing stored presentations to the sidebar', () => {
    window.localStorage.removeItem(SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY);
    expect(readSpanInspectorPresentation()).toBe('sidebar');

    window.localStorage.setItem(SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY, 'invalid');
    expect(readSpanInspectorPresentation()).toBe('sidebar');
  });

  it('uses a caller-supplied fallback without overriding a stored presentation', () => {
    window.localStorage.removeItem(SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY);
    expect(readSpanInspectorPresentation('overlay')).toBe('overlay');

    window.localStorage.setItem(SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY, 'sidebar');
    expect(readSpanInspectorPresentation('overlay')).toBe('sidebar');
  });

  it('persists and restores the selected presentation', () => {
    persistSpanInspectorPresentation('overlay');

    expect(readSpanInspectorPresentation()).toBe('overlay');
    expect(window.localStorage.getItem(SPAN_INSPECTOR_PRESENTATION_STORAGE_KEY)).toBe('overlay');
  });

  it('falls back safely when browser storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage unavailable');
    });

    expect(readSpanInspectorPresentation('overlay')).toBe('overlay');
    expect(() => persistSpanInspectorPresentation('overlay')).not.toThrow();
  });

  it('clamps the tab-body height to the configured min and max range', () => {
    expect(clampSpanInspectorTabBodyHeightPx(80, 116, 220)).toBe(116);
    expect(clampSpanInspectorTabBodyHeightPx(180, 116, 220)).toBe(180);
    expect(clampSpanInspectorTabBodyHeightPx(280, 116, 220)).toBe(220);
  });

  it('clamps the popup width to the configured min and max range', () => {
    expect(clampSpanInspectorWidthPx(240, 320, 720)).toBe(320);
    expect(clampSpanInspectorWidthPx(480, 320, 720)).toBe(480);
    expect(clampSpanInspectorWidthPx(920, 320, 720)).toBe(720);
  });

  it('subtracts fixed popup chrome when resolving the maximum tab-body height', () => {
    const container = {
      getBoundingClientRect: () => ({
        height: 180,
        bottom: 300,
      }),
    } as HTMLDivElement;

    expect(getSpanInspectorMaxTabBodyHeightPx(400, container, 116)).toBe(224);
  });

  it('never returns less than the default minimum tab-body height', () => {
    expect(getSpanInspectorMaxTabBodyHeightPx(80, null, 116)).toBe(116);
  });

  it('uses the popup right edge to resolve the maximum popup width', () => {
    const container = {
      getBoundingClientRect: () => ({
        right: 500,
      }),
    } as HTMLDivElement;

    expect(getSpanInspectorMaxWidthPx(1200, container)).toBe(488);
  });

  it('never returns less than the default minimum popup width', () => {
    expect(getSpanInspectorMaxWidthPx(200, null)).toBe(320);
  });
});

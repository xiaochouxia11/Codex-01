/** @jsxImportSource preact */

import type { JSX } from 'preact';

/** Geometric glyphs available to the Studio settings panel. */
export type StudioSettingsIconName =
  'settings' | 'layout' | 'filter' | 'branch' | 'compare' | 'path' | 'chevron';

/** Props accepted by the Studio SVG icon renderer. */
export type StudioSettingsIconProps = {
  /** Icon glyph name. Unknown names fall back to the settings glyph. */
  name: StudioSettingsIconName;
  /** Square icon size in CSS pixels. */
  size?: number;
  /** Optional inline style merged into the SVG node. */
  style?: JSX.CSSProperties;
};

/** Renders newly authored geometric artwork using the surrounding text color. */
export function StudioSettingsIcon({
  name,
  size = 18,
  style,
}: StudioSettingsIconProps): JSX.Element {
  const glyph = Object.prototype.hasOwnProperty.call(STUDIO_ICON_PATHS, name) ? name : 'settings';
  const filled = glyph === 'settings';
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ width: size, height: size, flex: '0 0 auto', ...style }}
    >
      <path d={STUDIO_ICON_PATHS[glyph]} fill-rule="evenodd" />
    </svg>
  );
}

/** Builds the same filled gear as a self-contained, theme-colored widget mask. */
export function getStudioSettingsTriggerIcon(): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
    '<path fill-rule="evenodd" d="' +
    STUDIO_ICON_PATHS.settings +
    '"/></svg>';
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

/**
 * Newly authored Studio artwork: an eight-tooth gear, layout rows, a sieve,
 * fan-out nodes, comparison panes, a stepped route, and a disclosure marker.
 * These coordinates replace the earlier mockup artwork; no external icon paths
 * are used here. Shared gear geometry keeps the panel and widget mask in sync.
 */
const STUDIO_ICON_PATHS: Record<StudioSettingsIconName, string> = {
  settings:
    'M10 2H14V5L16 6L18 4L20 6L18 8L19 10H22V14H19L18 16L20 18L18 20L16 18L14 19V22H10V19L8 18L6 20L4 18L6 16L5 14H2V10H5L6 8L4 6L6 4L8 6L10 5Z M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6Z',
  layout: 'M4 4h16v4H4Z M4 10h7v4H4Z M13 10h7v4h-7Z M4 16h16v4H4Z',
  filter: 'M4 4h16l-6 8v7l-4 2v-9L4 4Z M7 8h10',
  branch: 'M3 10h4v4H3Z M17 3h4v4h-4Z M17 17h4v4h-4Z M7 12h5 M12 5v14 M12 5h5 M12 19h5',
  compare: 'M3 4h7v16H3Z M14 4h7v16h-7Z M3 9h7 M14 15h7',
  path: 'M2 17h4v4H2Z M18 3h4v4h-4Z M6 19h5v-7h9V7',
  chevron: 'M5 8l7 8 7-8',
};

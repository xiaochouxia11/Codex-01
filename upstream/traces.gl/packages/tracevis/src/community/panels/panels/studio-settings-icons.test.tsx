/** @jsxImportSource preact */

import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getStudioSettingsTriggerIcon, StudioSettingsIcon } from './studio-settings-icons';

import type { StudioSettingsIconName, StudioSettingsIconProps } from './studio-settings-icons';

const ICON_NAMES: StudioSettingsIconName[] = [
  'settings',
  'layout',
  'filter',
  'branch',
  'compare',
  'path',
  'chevron',
];

let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  render(null, root);
  root.remove();
});

describe('StudioSettingsIcon', () => {
  it('renders seven distinct, single-path icons in the same decorative coordinate system', () => {
    const paths = new Set<string>();
    for (const name of ICON_NAMES) {
      const svg = renderIcon({ name });
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.getAttribute('stroke-width')).toBe('1.8');
      expect(svg.getAttribute('stroke-linecap')).toBe('round');
      expect(svg.getAttribute('stroke-linejoin')).toBe('round');
      expect(svg.children).toHaveLength(1);
      expect(svg.querySelectorAll('path')).toHaveLength(1);
      const path = svg.querySelector('path')!.getAttribute('d')!;
      expect(path).toMatch(/^[Mm]/);
      expect(path).not.toMatch(/NaN|Infinity|undefined/);
      paths.add(path);
    }
    expect(paths.size).toBe(ICON_NAMES.length);
  });

  it('uses currentColor for the filled gear and unfilled line icons', () => {
    const gear = renderIcon({ name: 'settings' });
    expect(presentationAttribute(gear, 'fill')).toBe('currentColor');
    expect(presentationAttribute(gear, 'fill-rule')).toBe('evenodd');
    expect(presentationAttribute(gear, 'stroke') ?? 'none').toBe('none');

    for (const name of ICON_NAMES.filter((value) => value !== 'settings')) {
      const svg = renderIcon({ name });
      expect(presentationAttribute(svg, 'fill')).toBe('none');
      expect(presentationAttribute(svg, 'stroke')).toBe('currentColor');
    }
  });

  it('preserves default size, custom size and caller-owned style overrides', () => {
    const defaultIcon = renderIcon({ name: 'settings' });
    expect(defaultIcon.style.width).toBe('18px');
    expect(defaultIcon.style.height).toBe('18px');

    const sizedIcon = renderIcon({ name: 'layout', size: 27 });
    expect(sizedIcon.style.width).toBe('27px');
    expect(sizedIcon.style.height).toBe('27px');

    const style = Object.freeze({ width: '31px', color: 'var(--test-icon-color)', opacity: 0.4 });
    const styledIcon = renderIcon({ name: 'settings', size: 27, style });
    expect(styledIcon.style.width).toBe('31px');
    expect(styledIcon.style.height).toBe('27px');
    expect(styledIcon.style.color).toBe('var(--test-icon-color)');
    expect(styledIcon.style.opacity).toBe('0.4');
  });

  it.each(['unknown', '', '__proto__', 'constructor'])(
    'falls back to the settings gear for runtime name %j',
    (name) => {
      const expectedPath = renderIcon({ name: 'settings' })
        .querySelector('path')!
        .getAttribute('d');
      const svg = renderIcon({ name: name as StudioSettingsIconName });
      expect(svg.querySelector('path')?.getAttribute('d')).toBe(expectedPath);
      expect(presentationAttribute(svg, 'fill')).toBe('currentColor');
      expect(presentationAttribute(svg, 'fill-rule')).toBe('evenodd');
    },
  );

  it('uses exactly the rendered gear geometry in a stable, self-contained trigger SVG', () => {
    const gear = renderIcon({ name: 'settings' });
    const uri = getStudioSettingsTriggerIcon();
    expect(getStudioSettingsTriggerIcon()).toBe(uri);
    const svg = parseTriggerSvg(uri);

    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(svg.getAttribute('viewBox')).toBe(gear.getAttribute('viewBox'));
    expect(svg.querySelectorAll('path')).toHaveLength(1);
    expect(svg.querySelector('path')?.getAttribute('d')).toBe(
      gear.querySelector('path')?.getAttribute('d'),
    );
    expect(presentationAttribute(svg, 'fill-rule')).toBe('evenodd');
    expect(svg.querySelector('image, use, script, foreignObject, style, link')).toBeNull();
    for (const element of [svg, ...svg.querySelectorAll('*')]) {
      for (const attribute of element.attributes) {
        expect(attribute.name).not.toMatch(/href$/i);
        expect(attribute.value).not.toMatch(/url\s*\(/i);
      }
    }
  });
});

/** Renders one icon without importing any panel or widget implementation. */
function renderIcon(props: StudioSettingsIconProps): SVGSVGElement {
  render(<StudioSettingsIcon {...props} />, root);
  const svg = root.querySelector('svg');
  expect(svg).not.toBeNull();
  return svg!;
}

/** Reads a path presentation attribute, including inheritance from its SVG container. */
function presentationAttribute(svg: SVGSVGElement, name: string): string | null {
  return svg.querySelector('path')?.getAttribute(name) ?? svg.getAttribute(name);
}

/** Decodes the self-contained data URL without fetching or consulting external styles. */
function parseTriggerSvg(uri: string): SVGSVGElement {
  const separator = uri.indexOf(',');
  const metadata = uri.slice(0, separator);
  expect(metadata).toMatch(/^data:image\/svg\+xml(?:;[^,]*)?$/);
  const payload = uri.slice(separator + 1);
  const source = metadata.endsWith(';base64') ? atob(payload) : decodeURIComponent(payload);
  const document = new DOMParser().parseFromString(source, 'image/svg+xml');
  expect(document.querySelector('parsererror')).toBeNull();
  const svg = document.querySelector('svg');
  expect(svg).not.toBeNull();
  return svg!;
}

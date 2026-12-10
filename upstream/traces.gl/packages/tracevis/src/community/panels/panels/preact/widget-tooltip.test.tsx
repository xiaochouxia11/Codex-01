/** @jsxImportSource preact */

import {
  IconButton as CommunityIconButton,
  makeTextIcon as communityMakeTextIcon,
  WidgetTooltip as CommunityWidgetTooltip,
} from '@deck.gl-community/panels';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  IconButton as PublicIconButton,
  makeTextIcon as publicMakeTextIcon,
  WidgetTooltip as PublicWidgetTooltip,
} from '../../index';
import { IconButton, makeTextIcon } from './icon-button';
import { WidgetTooltip } from './widget-tooltip';

/**
 * Renders one tooltip into a disposable DOM root.
 */
function renderTooltip() {
  const root = document.createElement('div');
  document.body.appendChild(root);

  render(
    <WidgetTooltip label="Example tooltip">
      <button type="button">Trigger</button>
    </WidgetTooltip>,
    root,
  );

  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('WidgetTooltip', () => {
  it('shares released controls across public and compatibility imports', () => {
    expect(WidgetTooltip).toBe(CommunityWidgetTooltip);
    expect(PublicWidgetTooltip).toBe(CommunityWidgetTooltip);
    expect(IconButton).toBe(CommunityIconButton);
    expect(PublicIconButton).toBe(CommunityIconButton);
    expect(makeTextIcon).toBe(communityMakeTextIcon);
    expect(publicMakeTextIcon).toBe(communityMakeTextIcon);
  });

  it('preserves button accessibility and prevents clicks reaching the canvas host', () => {
    const root = document.createElement('div');
    const onHostClick = vi.fn();
    const onClick = vi.fn();
    document.body.append(root);
    root.addEventListener('click', onHostClick);
    render(<IconButton icon={makeTextIcon('?')} ariaLabel="Show help" onClick={onClick} />, root);

    const button = root.querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('Show help');
    button?.click();

    expect(onClick).toHaveBeenCalledOnce();
    expect(onHostClick).not.toHaveBeenCalled();
    render(null, root);
  });

  it('uses keyboard-visible focus instead of persistent focus-within', () => {
    const root = renderTooltip();
    const css = root.querySelector('style')?.textContent ?? '';

    expect(css).toContain(':has(:focus-visible)');
    expect(css).not.toContain(':focus-within');
  });
});

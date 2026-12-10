/** @jsxImportSource preact */

import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AccordeonPanel, CustomPanel } from './panel-containers';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('panel containers', () => {
  it('renders accordion composition panels with expandable child content', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const panel = new AccordeonPanel({
      panels: {
        first: { id: 'first', title: 'First', content: <div>First content</div> },
        second: { id: 'second', title: 'Second', content: <div>Second content</div> },
      },
    });

    render(panel.content, root);

    const firstTrigger = root.querySelector('button') as HTMLButtonElement;
    firstTrigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await Promise.resolve();

    expect(root.textContent).toContain('First content');
  });

  it('supports default expanded panels with accessible expansion state', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const panel = new AccordeonPanel({
      panels: {
        first: { id: 'first', title: 'First', content: <div>First content</div> },
        second: { id: 'second', title: 'Second', content: <div>Second content</div> },
      },
      defaultExpandedPanelIds: ['second'],
    });

    render(panel.content, root);

    const triggers = root.querySelectorAll<HTMLButtonElement>('button');
    expect(triggers[0]?.getAttribute('aria-expanded')).toBe('false');
    expect(triggers[1]?.getAttribute('aria-expanded')).toBe('true');
    expect(triggers[1]?.getAttribute('aria-controls')).toBe('second-accordeon-content');
    expect(root.textContent).toContain('Second content');
  });

  it('mounts and disposes custom panel DOM content', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const cleanup = vi.fn();
    const panel = new CustomPanel({
      id: 'custom',
      title: 'Custom',
      onRenderHTML(element) {
        element.textContent = 'Custom body';
        return cleanup;
      },
    });

    render(panel.content, root);
    await Promise.resolve();
    expect(root.textContent).toContain('Custom body');

    render(null, root);
    await Promise.resolve();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

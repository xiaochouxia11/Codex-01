/** @jsxImportSource preact */

import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PanelMultiSelect, PanelSelect } from './panel-select';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('PanelSelect', () => {
  it('renders a rounded themed menu with lighter option text', async () => {
    const onChange = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);

    render(
      <PanelSelect
        ariaLabel="Color"
        value="processes"
        options={[
          { label: 'Process Id', value: 'processes' },
          { label: 'Span Status', value: 'span-status' },
        ]}
        onChange={onChange}
      />,
      root,
    );

    (root.querySelector('button[aria-label="Color"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const menu = document.body.querySelector('[role="listbox"]') as HTMLElement;
    const option = Array.from(document.body.querySelectorAll('[role="option"]')).find(
      (candidate) => candidate.textContent === 'Span Status',
    ) as HTMLButtonElement;

    expect(menu.style.borderRadius).toBe('13px');
    expect(option.style.fontWeight).toBe('430');

    option.click();
    await Promise.resolve();

    expect(onChange).toHaveBeenCalledWith('span-status');
  });

  it('supports arrow-key navigation and Enter selection in the body-portaled menu', async () => {
    const onChange = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);

    render(
      <PanelSelect
        ariaLabel="Color"
        value="processes"
        options={[
          { label: 'Process Id', value: 'processes' },
          { label: 'Span Status', value: 'span-status' },
          { label: 'Latency', value: 'latency' },
        ]}
        onChange={onChange}
      />,
      root,
    );

    const button = root.querySelector('button[aria-label="Color"]') as HTMLButtonElement;
    button.click();
    await Promise.resolve();
    button.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    await Promise.resolve();
    button.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    await Promise.resolve();

    expect(onChange).toHaveBeenCalledWith('span-status');
  });

  it('renders optional descriptions only inside the open menu', async () => {
    const onChange = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);

    render(
      <PanelSelect
        ariaLabel="Color"
        value="processes"
        options={[
          { label: 'Process Id', value: 'processes' },
          {
            label: 'Span Status',
            value: 'span-status',
            description: 'Color spans by success ratio.',
          },
        ]}
        onChange={onChange}
      />,
      root,
    );

    expect(root.textContent).not.toContain('Color spans by success ratio.');

    (root.querySelector('button[aria-label="Color"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const option = Array.from(document.body.querySelectorAll('[role="option"]')).find((candidate) =>
      candidate.textContent?.includes('Span Status'),
    ) as HTMLButtonElement;
    const description = Array.from(option.querySelectorAll('span')).find(
      (candidate) => candidate.textContent === 'Color spans by success ratio.',
    ) as HTMLElement;

    expect(description).toBeTruthy();
    expect(description.style.opacity).toBe('0.84');

    option.click();
    await Promise.resolve();

    expect(onChange).toHaveBeenCalledWith('span-status');
    expect(root.textContent).not.toContain('Color spans by success ratio.');
  });

  it('renders optional multi-select descriptions inside the open menu', async () => {
    const onChange = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);

    render(
      <PanelMultiSelect
        ariaLabel="Streams"
        value={[]}
        options={[
          { label: 'worker-1', value: 'worker-1' },
          {
            label: 'worker-2',
            value: 'worker-2',
            description: 'Only include the second worker stream.',
          },
        ]}
        onChange={onChange}
      />,
      root,
    );

    expect(root.textContent).not.toContain('Only include the second worker stream.');

    (root.querySelector('button[aria-label="Streams"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const option = Array.from(document.body.querySelectorAll('[role="option"]')).find((candidate) =>
      candidate.textContent?.includes('worker-2'),
    ) as HTMLButtonElement;

    expect(option.textContent).toContain('Only include the second worker stream.');

    option.click();
    await Promise.resolve();

    expect(onChange).toHaveBeenCalledWith(['worker-2']);
    expect(root.textContent).not.toContain('Only include the second worker stream.');
  });
});

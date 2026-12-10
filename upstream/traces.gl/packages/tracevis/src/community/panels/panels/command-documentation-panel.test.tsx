import { CommandDocumentationPanel as CommunityCommandDocumentationPanel } from '@deck.gl-community/panels';
import { isValidElement, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CommandManager } from '../lib/commands/command-manager';
import { CommandDocumentationPanel } from './command-documentation-panel';

import type { Panel, PanelTheme } from './panel-containers';

let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  render(null, root);
  root.remove();
});

describe('CommandDocumentationPanel upstream adapter', () => {
  it.each<PanelTheme>(['inherit', 'light', 'dark', 'invert'])(
    'preserves the legacy panel shape and %s theme with the actual upstream content',
    (theme) => {
      const manager = new CommandManager();
      const upstream = new CommunityCommandDocumentationPanel({ manager, theme });
      const panel: Panel = new CommandDocumentationPanel({ manager, theme });

      expect(Object.keys(panel).sort()).toEqual(['content', 'id', 'theme', 'title']);
      expect(panel).toMatchObject({ id: 'command-documentation', title: 'Commands', theme });
      expect(isValidElement(upstream.content)).toBe(true);
      if (!isValidElement(upstream.content)) throw new Error('Expected upstream panel content.');
      expect(panel.content.type).toBe(upstream.content.type);
      expect(panel.content.props).toEqual(upstream.content.props);
      expect(panel.content.props.manager).toBe(manager);
    },
  );

  it('does not read the registry or mount content until the panel is rendered', () => {
    const manager = new CommandManager();
    const listCommands = vi.spyOn(manager, 'listCommands');
    const listAutomation = vi.spyOn(manager, 'listAutomationSupport');
    const panel = new CommandDocumentationPanel({ manager });

    expect(panel.theme).toBe('inherit');
    expect(listCommands).not.toHaveBeenCalled();
    expect(listAutomation).not.toHaveBeenCalled();
    expect(root.childElementCount).toBe(0);

    render(panel.content, root);
    expect(root.textContent).toContain('No commands registered.');
    expect(listCommands).toHaveBeenCalled();
  });

  it('keeps grouped command metadata and automation documentation without executing commands', () => {
    const manager = new CommandManager();
    const execute = vi.fn();
    for (const exposure of ['user', 'automation'] as const) {
      manager.registerCommand({
        id: `example.inspect.${exposure}`,
        label: 'Inspect selection',
        description: 'Show the current selection.',
        exposure,
        do: execute,
      });
    }
    manager.registerCommand({ id: 'example.reset', do: execute });
    const uninstall = manager.installAutomation(
      'exampleViewer',
      {},
      {
        id: 'example.automation',
        label: 'Example automation',
        requestType: 'example:command',
        responseType: 'example:result',
        target: {},
      },
    );

    try {
      render(new CommandDocumentationPanel({ manager }).content, root);

      const rows = root.querySelectorAll('tbody tr');
      expect(rows).toHaveLength(2);
      expect(rows[0].textContent).toContain('example.inspect.user');
      expect(rows[0].textContent).toContain('example.inspect.automation');
      expect(rows[0].querySelectorAll('td')[1].textContent).toBe('✅');
      expect(rows[0].querySelectorAll('td')[2].textContent).toBe('✅');
      expect(root.textContent).toContain('Example automation');
      expect(root.textContent).toContain('example:command');
      expect(root.textContent).toContain('example:result');
      expect(root.textContent).toContain(
        "exampleViewer.commands.execute('example.inspect.automation')",
      );
      expect(execute).not.toHaveBeenCalled();
    } finally {
      uninstall();
    }
  });
});

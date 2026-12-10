import { CommandDocumentationPanel as CommunityCommandDocumentationPanel } from '@deck.gl-community/panels';
import { isValidElement } from 'preact';

import type { CommandManager } from '../lib/commands/command-manager';
import type { Panel, PanelTheme } from './panel-containers';
import type { JSX } from 'preact';

/** Props used to construct a command documentation panel. */
export type CommandDocumentationPanelProps = {
  /** Command manager whose registered command metadata is rendered. */
  manager: CommandManager;
  /** Optional panel theme override. */
  theme?: PanelTheme;
};

/** Keeps the legacy panel shape while the published component owns rendering. */
export class CommandDocumentationPanel implements Panel {
  /** Stable id used by tab containers. */
  id = 'command-documentation';
  /** Visible tab title. */
  title = 'Commands';
  /** Optional panel theme override. */
  theme?: PanelTheme;
  /** Renderable panel body supplied by the published component. */
  content: JSX.Element;

  /** Creates the panel without mounting it or reading the command registry. */
  constructor({ manager, theme = 'inherit' }: CommandDocumentationPanelProps) {
    const panel = new CommunityCommandDocumentationPanel({ manager, theme });
    if (!isValidElement(panel.content)) {
      throw new Error('Command documentation must provide a renderable panel element.');
    }
    this.theme = theme;
    this.content = panel.content;
  }
}

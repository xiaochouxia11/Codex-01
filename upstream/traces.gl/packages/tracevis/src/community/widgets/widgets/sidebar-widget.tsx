// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import { PanelSidebar } from '../../panels';

import type { PanelSidebarProps } from '../../panels';

/**
 * Props for {@link SidebarPanelWidget}.
 *
 * This is the deck.gl wrapper surface for {@link PanelSidebarProps}.
 */
export type SidebarPanelWidgetProps = PanelSidebarProps;

/**
 * deck.gl widget wrapper for `PanelSidebar`.
 */
export class SidebarPanelWidget extends PanelSidebar {
  className = 'deck-widget-sidebar';

  /**
   * Creates a sidebar panel widget.
   */
  constructor(props: Partial<SidebarPanelWidgetProps> = {}) {
    super(props);
  }

  override setProps(props: Partial<SidebarPanelWidgetProps>): void {
    super.setProps(props);
  }
}

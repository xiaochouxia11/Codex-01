import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CommandDocumentationPanel,
  commandManager,
  DocumentationLinksPanel,
  KeyboardShortcutsPanel,
} from '../../panels';
import { ModalWidget } from './modal-widget';

import type { KeyboardShortcut } from '../../panels';

type Handler = (event: { srcEvent: KeyboardEvent }) => void;

class FakeEventManager {
  handlers = new Map<string, Handler>();

  /**
   * Registers one keyboard handler.
   */
  on(event: string, handler: Handler) {
    this.handlers.set(event, handler);
  }

  /**
   * Unregisters one keyboard handler.
   */
  off(event: string, handler: Handler) {
    const existing = this.handlers.get(event);
    if (existing === handler) {
      this.handlers.delete(event);
    }
  }

  /**
   * Emits one fake keyboard event.
   */
  emit(event: string, srcEvent: KeyboardEvent) {
    const handler = this.handlers.get(event);
    handler?.({ srcEvent });
  }
}

/**
 * Renders a modal widget into a detached DOM node for tests.
 */
function renderModalWidget(options?: {
  commandId?: string;
  dialogPlacement?: 'center' | 'left';
  draggable?: boolean;
  dragHandleSelector?: string;
  eventManager?: FakeEventManager;
  hideCloseButton?: boolean;
  presentation?: 'modal' | 'floating';
  shortcuts?: KeyboardShortcut[];
}) {
  const placementContainer = document.createElement('div');
  const root = document.createElement('div');
  const canvas = document.createElement('canvas');
  placementContainer.appendChild(root);
  document.body.append(canvas, placementContainer);

  const openShortcuts: KeyboardShortcut[] = [
    {
      key: '/',
      commandKey: true,
      name: 'Show Help',
      description: 'Show help.',
    },
  ];
  const widget = new ModalWidget({
    commandId: options?.commandId,
    dialogPlacement: options?.dialogPlacement,
    draggable: options?.draggable,
    dragHandleSelector: options?.dragHandleSelector,
    hideCloseButton: options?.hideCloseButton,
    presentation: options?.presentation,
    title: 'Help',
    triggerLabel: 'Help',
    openShortcuts,
    shortcuts: options?.shortcuts,
    container: {
      kind: 'tabs',
      props: {
        panels: [
          new KeyboardShortcutsPanel({
            keyboardShortcuts: [
              ...openShortcuts,
              {
                key: '',
                name: 'Trackpad pan',
                description: 'Pan with the trackpad.',
                displayInputs: [
                  {
                    kind: 'trackpad',
                    label: 'two-finger swipe',
                    icon: 'trackpad-pan',
                  },
                ],
              },
            ],
          }),
          new CommandDocumentationPanel({ manager: commandManager }),
          new DocumentationLinksPanel({
            links: [
              {
                id: 'docs',
                title: 'Docs',
                href: 'https://example.com/docs',
                description: 'Open docs.',
                badge: 'Docs',
              },
              {
                kind: 'spacer',
                id: 'spacer',
              },
              {
                id: 'status',
                title: 'Status',
                href: 'https://example.com/status',
              },
            ],
          }),
        ],
      },
    },
  });

  if (options?.eventManager) {
    (widget as { deck?: { eventManager: FakeEventManager; canvas: HTMLCanvasElement } }).deck = {
      eventManager: options.eventManager,
      canvas,
    };
  } else {
    (widget as { deck?: { canvas: HTMLCanvasElement } }).deck = {
      canvas,
    };
  }

  widget.onRenderHTML(root);
  widget.onAdd();

  return {
    root,
    canvas,
    widget,
    cleanup() {
      widget.onRemove();
      placementContainer.remove();
      canvas.remove();
      root.remove();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('ModalWidget', () => {
  it('can render as a floating panel without a blocking backdrop', async () => {
    const { root, cleanup } = renderModalWidget({ presentation: 'floating' });

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const backdrop = document.body.querySelector(
      '.deck-widget-modal-portal > button[aria-label="Close Help"]',
    );
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(backdrop).toBeFalsy();
    expect(dialog).toBeTruthy();
    expect(dialog?.style.pointerEvents).toBe('auto');
    expect(dialog?.style.background).toBe('transparent');
    expect(dialog?.style.border).toContain('none');
    expect(dialog?.style.maxWidth).toBe('calc(100vw - 48px)');
    expect(dialog?.parentElement?.style.pointerEvents).toBe('none');

    cleanup();
  });

  it('uses standard active widget chrome while open', async () => {
    const { root, cleanup } = renderModalWidget({ presentation: 'floating' });

    const trigger = root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement;
    expect(root.querySelector('.deck-widget-button-active')).toBeNull();

    trigger.click();
    await Promise.resolve();

    expect(root.querySelector('.deck-widget-button-active')).toBeTruthy();

    cleanup();
  });

  it('routes commands to the mounted widget when another instance shares the command id', async () => {
    const { root, cleanup } = renderModalWidget({
      commandId: 'test.shared-settings-command',
      presentation: 'floating',
    });
    new ModalWidget({
      commandId: 'test.shared-settings-command',
      title: 'Detached Help',
      triggerLabel: 'Detached Help',
    });

    commandManager.executeCommand('test.shared-settings-command');
    await Promise.resolve();

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog?.getAttribute('aria-label')).toBe('Help');
    expect(root.querySelector('button[aria-label="Close Help"]')).toBeTruthy();

    cleanup();
  });

  it('can place an open floating dialog toward the left edge', async () => {
    const { root, cleanup } = renderModalWidget({
      dialogPlacement: 'left',
      presentation: 'floating',
    });

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog?.parentElement?.style.justifyContent).toBe('flex-start');
    expect(dialog?.parentElement?.style.padding).toBe('24px');

    cleanup();
  });

  it('lets custom floating content own the close control', async () => {
    const { root, cleanup } = renderModalWidget({
      hideCloseButton: true,
      presentation: 'floating',
    });

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog).toBeTruthy();
    expect(document.body.querySelector('button[aria-label="Close"]')).toBeNull();

    const customCloseButton = document.createElement('button');
    customCloseButton.setAttribute('data-modal-widget-close', 'true');
    dialog?.appendChild(customCloseButton);
    customCloseButton.click();
    await Promise.resolve();

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    cleanup();
  });

  it('keeps blocking modal chrome and backdrop behavior by default', async () => {
    const { root, cleanup } = renderModalWidget();

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const backdrop = document.body.querySelector(
      '.deck-widget-modal-portal > button[aria-label="Close Help"]',
    ) as HTMLElement | null;
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    const dialogStyle = dialog?.getAttribute('style') ?? '';
    expect(backdrop).toBeTruthy();
    expect(dialog?.style.maxWidth).toBe('min(88vw, 620px)');
    expect(dialog?.style.overflow).toBe('hidden');
    expect(dialogStyle).toContain('box-shadow: var(--menu-shadow');

    cleanup();
  });

  it('moves a floating dialog when dragging its header', async () => {
    const { root, cleanup } = renderModalWidget({
      draggable: true,
      presentation: 'floating',
    });

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    const header = document.body.querySelector('[data-modal-widget-header="true"]') as HTMLElement;
    header.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 20 }),
    );
    document.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, clientX: 34, clientY: 52 }),
    );
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await Promise.resolve();

    expect(dialog.parentElement?.style.transform).toBe('translate(24px, 32px)');
    cleanup();
  });

  it('resets floating dialog drag position after closing', async () => {
    const { root, cleanup } = renderModalWidget({
      draggable: true,
      presentation: 'floating',
    });

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    const header = document.body.querySelector('[data-modal-widget-header="true"]') as HTMLElement;
    header.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 20 }),
    );
    document.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, clientX: 74, clientY: 92 }),
    );
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await Promise.resolve();
    expect(dialog.parentElement?.style.transform).toBe('translate(64px, 72px)');

    (root.querySelector('button[aria-label="Close Help"]') as HTMLButtonElement).click();
    await Promise.resolve();
    await Promise.resolve();

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const reopenedDialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(reopenedDialog.parentElement?.style.transform).toBe('');
    cleanup();
  });

  it('keeps trigger pointer events from bubbling into the deck surface', async () => {
    const { root, cleanup } = renderModalWidget({ presentation: 'floating' });
    const handlePointerDown = vi.fn();
    const handleClick = vi.fn();
    root.parentElement?.addEventListener('pointerdown', handlePointerDown);
    root.parentElement?.addEventListener('click', handleClick);

    const trigger = root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement;
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    trigger.click();
    await Promise.resolve();

    expect(handlePointerDown).not.toHaveBeenCalled();
    expect(handleClick).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
    cleanup();
  });

  it('renders tabbed panel content and documentation links', async () => {
    const uninstallAutomation = commandManager.installAutomation(
      'tracevis',
      { version: 1 },
      {
        id: 'test.tracevis',
        label: 'traces.gl browser automation',
        description: 'Installs the browser automation facade.',
        requestType: 'tracevis:command',
        responseType: 'tracevis:result',
        target: window as unknown as Record<string, unknown>,
      },
    );
    const unregisterCommand = commandManager.registerCommand({
      id: 'test.help.command',
      label: 'Test help command',
      description: 'Shown in the command documentation panel.',
      do: () => undefined,
    });
    const unregisterAutomationCommand = commandManager.registerCommand({
      id: 'test.help.automation',
      label: 'Test automation command',
      exposure: 'automation',
      do: () => undefined,
    });
    const unregisterAllCommand = commandManager.registerCommand({
      id: 'test.help.all',
      label: 'Test shared command',
      exposure: 'all',
      do: () => undefined,
    });
    const unregisterNoDescriptionCommand = commandManager.registerCommand({
      id: 'test.help.no-description',
      do: () => undefined,
    });
    const unregisterDuplicateUserCommand = commandManager.registerCommand({
      id: 'test.help.duplicate-user',
      label: 'Duplicated action',
      description: 'One action with aliases.',
      do: () => undefined,
    });
    const unregisterDuplicateAutomationCommand = commandManager.registerCommand({
      id: 'test.help.duplicate-automation',
      label: 'Duplicated action',
      description: 'One action with aliases.',
      exposure: 'automation',
      do: () => undefined,
    });
    const { root, cleanup } = renderModalWidget();

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Help');
    expect(dialog?.textContent).toContain('two-finger swipe');

    const docsTab = Array.from(document.body.querySelectorAll('button')).find(
      (button) => button.textContent === 'Docs',
    ) as HTMLButtonElement | undefined;
    expect(docsTab).toBeTruthy();
    docsTab?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await Promise.resolve();

    expect(dialog?.textContent).toContain('Docs');
    const docsLink = document.body.querySelector('a[href="https://example.com/docs"]') as
      HTMLAnchorElement | undefined;
    const statusLink = document.body.querySelector('a[href="https://example.com/status"]') as
      HTMLAnchorElement | undefined;
    expect(docsLink).toBeTruthy();
    expect(statusLink).toBeTruthy();
    expect(docsLink?.style.borderLeft).not.toEqual(statusLink?.style.borderLeft);

    const commandsTab = Array.from(document.body.querySelectorAll('button')).find(
      (button) => button.textContent === 'Commands',
    ) as HTMLButtonElement | undefined;
    expect(commandsTab).toBeTruthy();
    commandsTab?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await Promise.resolve();

    expect(dialog?.textContent).toContain('test.help.command');
    expect(dialog?.textContent).toContain('Test help command');
    expect(dialog?.textContent).toContain('User');
    expect(dialog?.textContent).toContain('Automation');
    expect(dialog?.textContent).not.toContain('Args');
    expect(dialog?.textContent).not.toContain('Enabled');
    expect(getCommandAvailabilityCells('test.help.command')).toEqual(['✅', '❌']);
    expect(getCommandAvailabilityCells('test.help.automation')).toEqual(['❌', '✅']);
    expect(getCommandAvailabilityCells('test.help.all')).toEqual(['✅', '✅']);
    expect(getCommandRowText('test.help.command')).toMatch(
      /Test help command.*Shown in the command documentation panel.*test\.help\.command/s,
    );
    expect(getCommandRowText('test.help.no-description')).toBe('test.help.no-description✅❌');
    expect(getCommandRowText('test.help.duplicate-user')).toMatch(
      /Duplicated action.*One action with aliases.*test\.help\.duplicate-user.*test\.help\.duplicate-automation.*✅.*✅/s,
    );
    expect(getCommandRowIndex('test.help.duplicate-user')).toBe(
      getCommandRowIndex('test.help.duplicate-automation'),
    );
    expect(getCommandRowIndex('test.help.automation')).toBeGreaterThan(
      getCommandRowIndex('test.help.command'),
    );
    expect(getCommandRowIndex('test.help.automation')).toBeGreaterThan(
      getCommandRowIndex('test.help.all'),
    );
    expect(dialog?.textContent).toContain('Installed automation');
    expect(dialog?.textContent).toContain('globalThis.tracevis');
    expect(dialog?.textContent).toContain('tracevis:command');
    expect(dialog?.textContent).toContain('tracevis:result');
    expect(dialog?.textContent).toContain('globalThis.tracevis.commands.execute(');

    cleanup();
    unregisterCommand();
    unregisterAutomationCommand();
    unregisterAllCommand();
    unregisterNoDescriptionCommand();
    unregisterDuplicateUserCommand();
    unregisterDuplicateAutomationCommand();
    uninstallAutomation();
  });

  it('opens from configured keyboard shortcuts and cleans up listeners', async () => {
    const eventManager = new FakeEventManager();
    const { root, cleanup } = renderModalWidget({
      commandId: 'test.help.toggle',
      eventManager,
    });

    expect(root.querySelector('button')?.getAttribute('aria-label')).toBe('Open Help');
    expect(root.querySelector('button')?.hasAttribute('title')).toBe(false);
    expect(root.querySelector('[role="tooltip"]')?.textContent).toContain('Open Help');
    expect(root.querySelector('[role="tooltip"]')?.textContent).toContain('/');

    eventManager.emit('keydown', new KeyboardEvent('keydown', { key: '/', ctrlKey: true }));
    await Promise.resolve();

    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
    cleanup();
    expect(eventManager.handlers.has('keydown')).toBe(false);
  });

  it('routes external commands through the configured command id', async () => {
    const { root, cleanup } = renderModalWidget({ commandId: 'test.modal.trigger' });

    commandManager.executeCommand('test.modal.trigger');
    await Promise.resolve();

    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();

    (root.querySelector('button[aria-label="Close Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    expect(document.body.querySelector('[role="dialog"]')).toBeFalsy();
    cleanup();
  });

  it('closes when clicking outside the dialog', async () => {
    const { root, cleanup } = renderModalWidget();

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const backdrop = document.body.querySelector(
      '.deck-widget-modal-portal button[aria-label="Close Help"]',
    ) as HTMLButtonElement | null;
    backdrop?.click();
    await Promise.resolve();

    expect(document.body.querySelector('[role="dialog"]')).toBeFalsy();
    cleanup();
  });

  it('renders the modal above other widget surfaces', async () => {
    const { root, cleanup } = renderModalWidget();

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const backdrop = document.body.querySelector(
      '.deck-widget-modal-portal button[aria-label="Close Help"]',
    ) as HTMLButtonElement | null;
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    const portalRoot = document.body.querySelector(
      '.deck-widget-modal-portal',
    ) as HTMLElement | null;

    expect(root.parentElement?.style.zIndex).toBe('2100');
    expect(portalRoot).toBeTruthy();
    expect(backdrop?.style.zIndex).toBe('2101');
    expect(dialog?.parentElement?.style.zIndex).toBe('2102');

    cleanup();
  });

  it('restores keyboard focus to the deck canvas after closing', async () => {
    const { root, canvas, cleanup } = renderModalWidget();

    canvas.tabIndex = -1;

    (root.querySelector('button[aria-label="Open Help"]') as HTMLButtonElement).click();
    await Promise.resolve();

    const backdrop = document.body.querySelector(
      '.deck-widget-modal-portal button[aria-label="Close Help"]',
    ) as HTMLButtonElement | null;
    backdrop?.click();
    await Promise.resolve();

    expect(canvas.tabIndex).toBe(0);
    expect(document.activeElement).toBe(canvas);

    cleanup();
  });
  it('registers non-modal shortcuts without overriding their handlers', async () => {
    const eventManager = new FakeEventManager();
    const onKeyPress = vi.fn();
    const { cleanup } = renderModalWidget({
      eventManager,
      shortcuts: [
        {
          key: 'a',
          name: 'Pan left',
          description: 'Pan left.',
          onKeyPress,
        },
      ],
    });

    eventManager.emit('keydown', new KeyboardEvent('keydown', { key: 'a' }));
    await Promise.resolve();

    expect(onKeyPress).toHaveBeenCalledOnce();
    expect(document.body.querySelector('[role="dialog"]')).toBeFalsy();
    cleanup();
  });
});

function getCommandAvailabilityCells(commandId: string): string[] {
  const row = getCommandRow(commandId);
  return Array.from(row?.querySelectorAll('td') ?? [])
    .slice(1, 3)
    .map((cell) => cell.textContent ?? '');
}

function getCommandRowText(commandId: string): string {
  return getCommandRow(commandId)?.textContent ?? '';
}

function getCommandRowIndex(commandId: string): number {
  return Array.from(document.body.querySelectorAll('tr')).findIndex((candidate) =>
    candidate.textContent?.includes(commandId),
  );
}

function getCommandRow(commandId: string): HTMLTableRowElement | undefined {
  const row = Array.from(document.body.querySelectorAll('tr')).find((candidate) =>
    candidate.textContent?.includes(commandId),
  );
  return row as HTMLTableRowElement | undefined;
}

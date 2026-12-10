import {
  commandManager as communityCommandManager,
  KeyboardShortcutsManager as CommunityKeyboardShortcutsManager,
  KeyboardShortcutsManagerDocument as CommunityKeyboardShortcutsManagerDocument,
} from '@deck.gl-community/panels';
import { EventManager } from 'mjolnir.js';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
  KeyboardShortcutsManager as PublicKeyboardShortcutsManager,
  KeyboardShortcutsManagerDocument as PublicKeyboardShortcutsManagerDocument,
} from '../../index';
import { commandManager } from '../commands/command-manager';
import {
  DEFAULT_SHORTCUTS,
  findShortcutMatchingKeyEvent,
  formatKey,
  isShortcutMatchingKeyEvent,
} from './keyboard-shortcuts';
import {
  KeyboardShortcutsManager,
  KeyboardShortcutsManagerDocument,
} from './keyboard-shortcuts-manager';

import type { KeyboardShortcut } from './keyboard-shortcuts';

type Handler = (event: { srcEvent: KeyboardEvent }) => void;

class FakeEventManager {
  handlers = new Map<string, Handler>();

  on(event: string, handler: Handler) {
    this.handlers.set(event, handler);
  }

  off(event: string, handler: Handler) {
    const existing = this.handlers.get(event);
    if (existing === handler) {
      this.handlers.delete(event);
    }
  }

  emit(event: string, srcEvent: KeyboardEvent) {
    const handler = this.handlers.get(event);
    handler?.({ srcEvent });
  }
}

describe('keyboard shortcuts', () => {
  it('shares shortcut classes, key labels, and command dispatch with released panels', () => {
    expect(KeyboardShortcutsManager).toBe(CommunityKeyboardShortcutsManager);
    expect(KeyboardShortcutsManager.prototype).toBe(CommunityKeyboardShortcutsManager.prototype);
    expect(PublicKeyboardShortcutsManager).toBe(CommunityKeyboardShortcutsManager);
    expect(KeyboardShortcutsManagerDocument).toBe(CommunityKeyboardShortcutsManagerDocument);
    expect(PublicKeyboardShortcutsManagerDocument).toBe(CommunityKeyboardShortcutsManagerDocument);

    const commandId = 'test.shared-import-shortcut';
    const execute = vi.fn();
    const unregister = communityCommandManager.registerCommand({ id: commandId, do: execute });
    const shortcuts: KeyboardShortcut[] = [
      { key: 'k', commandId, name: 'Shared shortcut', description: 'Runs a shared command.' },
    ];
    const root = document.createElement('div');
    document.body.append(root);
    const eventManager = new EventManager(root);
    const manager = new KeyboardShortcutsManager(eventManager, shortcuts);
    const documentManager = new KeyboardShortcutsManagerDocument(shortcuts);
    expectTypeOf(manager.eventManager).toEqualTypeOf<EventManager>();
    expectTypeOf<ConstructorParameters<typeof KeyboardShortcutsManager>>().toEqualTypeOf<
      [EventManager, KeyboardShortcut[]]
    >();
    expectTypeOf(manager).toExtend<CommunityKeyboardShortcutsManager>();
    expect(manager.eventManager).toBe(eventManager);
    expect(manager.eventManager.getElement()).toBe(root);
    manager.start();
    documentManager.start();
    try {
      expect(CommunityKeyboardShortcutsManager.getKeyHTML(commandId)).toBe('K');
      expect(PublicKeyboardShortcutsManager.getKeyHTML(commandId)).toBe('K');
      eventManager.emit({
        type: 'keydown',
        srcEvent: new KeyboardEvent('keydown', { key: 'k' }),
        target: root,
      });
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }));
      expect(execute).toHaveBeenCalledTimes(2);
      manager.stop();
      documentManager.stop();
      eventManager.emit({
        type: 'keydown',
        srcEvent: new KeyboardEvent('keydown', { key: 'k' }),
        target: root,
      });
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }));
      expect(execute).toHaveBeenCalledTimes(2);
    } finally {
      manager.stop();
      documentManager.stop();
      manager.eventManager.destroy();
      root.remove();
      unregister();
    }
  });

  it('formats common keys for display', () => {
    expect(formatKey('a')).toBe('A');
    expect(formatKey('ArrowLeft')).toBe('←');
    expect(formatKey('Numpad1')).toBe('Num 1');
  });

  it('matches shortcuts against key events', () => {
    const shortcut: KeyboardShortcut = {
      key: 'k',
      commandKey: true,
      name: 'Test',
      description: 'Test shortcut',
    };

    const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true });
    expect(isShortcutMatchingKeyEvent(event, shortcut)).toBe(true);
  });

  it('does not match plain shortcuts when extra modifiers are pressed', () => {
    const shortcut: KeyboardShortcut = {
      key: 'r',
      name: 'Refresh trace view',
      description: 'Refreshes the trace view.',
    };

    expect(
      isShortcutMatchingKeyEvent(
        new KeyboardEvent('keydown', { key: 'r', metaKey: true }),
        shortcut,
      ),
    ).toBe(false);
    expect(
      isShortcutMatchingKeyEvent(
        new KeyboardEvent('keydown', { key: 'r', ctrlKey: true }),
        shortcut,
      ),
    ).toBe(false);
  });

  it('finds a matching shortcut in a list', () => {
    const event = new KeyboardEvent('keydown', { key: '/', ctrlKey: true });
    const match = findShortcutMatchingKeyEvent(event, DEFAULT_SHORTCUTS);
    expect(match?.key).toBe('/');
  });

  it('prefers the most specific matching shortcut when keys overlap', () => {
    const shortcuts: KeyboardShortcut[] = [
      {
        key: 'c',
        shiftKey: true,
        name: 'Next color scheme',
        description: 'Cycle to the next color scheme.',
      },
      {
        key: 'c',
        commandKey: true,
        shiftKey: true,
        name: 'Previous color scheme',
        description: 'Cycle to the previous color scheme.',
      },
    ];

    const event = new KeyboardEvent('keydown', {
      key: 'C',
      ctrlKey: true,
      shiftKey: true,
    });
    const match = findShortcutMatchingKeyEvent(event, shortcuts);

    expect(match?.name).toBe('Previous color scheme');
  });

  it('ignores paired-display metadata when matching shortcuts', () => {
    const shortcut: KeyboardShortcut = {
      key: 'k',
      commandKey: true,
      name: 'Test',
      description: 'Test shortcut',
      displayPair: {
        id: 'test-pair',
        position: 'primary',
        description: 'Test pair',
      },
    };

    const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true });
    expect(isShortcutMatchingKeyEvent(event, shortcut)).toBe(true);
  });

  it('invokes shortcut handlers via the manager', () => {
    const onKeyPress = vi.fn();
    const shortcut: KeyboardShortcut = {
      key: 'g',
      commandKey: true,
      name: 'Go',
      description: 'Go',
      onKeyPress,
    };

    const eventManager = new FakeEventManager();
    const manager = new KeyboardShortcutsManager(eventManager as any, [shortcut]);
    manager.start();

    eventManager.emit('keydown', new KeyboardEvent('keydown', { key: 'g', ctrlKey: true }));
    expect(onKeyPress).toHaveBeenCalledTimes(1);

    manager.stop();
    eventManager.emit('keydown', new KeyboardEvent('keydown', { key: 'g', ctrlKey: true }));
    expect(onKeyPress).toHaveBeenCalledTimes(1);
  });

  it('only prevents default when the shortcut opts in', () => {
    const onKeyPress = vi.fn();
    const preventDefault = vi.fn();
    const shortcut: KeyboardShortcut = {
      key: 'g',
      commandKey: true,
      name: 'Go',
      description: 'Go',
      preventDefault: true,
      onKeyPress,
    };

    const eventManager = new FakeEventManager();
    const manager = new KeyboardShortcutsManager(eventManager as any, [shortcut]);
    manager.start();

    const event = new KeyboardEvent('keydown', { key: 'g', ctrlKey: true });
    Object.defineProperty(event, 'preventDefault', {
      value: preventDefault,
      configurable: true,
    });

    eventManager.emit('keydown', event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onKeyPress).toHaveBeenCalledTimes(1);
  });

  it('does not prevent default when the shortcut flag is unset', () => {
    const onKeyPress = vi.fn();
    const preventDefault = vi.fn();
    const shortcut: KeyboardShortcut = {
      key: 'g',
      commandKey: true,
      name: 'Go',
      description: 'Go',
      onKeyPress,
    };

    const eventManager = new FakeEventManager();
    const manager = new KeyboardShortcutsManager(eventManager as any, [shortcut]);
    manager.start();

    const event = new KeyboardEvent('keydown', { key: 'g', ctrlKey: true });
    Object.defineProperty(event, 'preventDefault', {
      value: preventDefault,
      configurable: true,
    });

    eventManager.emit('keydown', event);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(onKeyPress).toHaveBeenCalledTimes(1);
  });

  it('honors runtime shortcut guards before preventing default', () => {
    const onKeyPress = vi.fn();
    const preventDefault = vi.fn();
    const shortcut: KeyboardShortcut = {
      key: 'g',
      commandKey: true,
      name: 'Go',
      description: 'Go',
      preventDefault: true,
      shouldHandle: () => false,
      onKeyPress,
    };

    const eventManager = new FakeEventManager();
    const manager = new KeyboardShortcutsManager(eventManager as any, [shortcut]);
    manager.start();

    const event = new KeyboardEvent('keydown', { key: 'g', ctrlKey: true });
    Object.defineProperty(event, 'preventDefault', {
      value: preventDefault,
      configurable: true,
    });

    eventManager.emit('keydown', event);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(onKeyPress).not.toHaveBeenCalled();
  });

  it('executes command ids through the shared command manager', () => {
    const handleDo = vi.fn();
    const onKeyPress = vi.fn();
    commandManager.registerCommand({
      id: 'test.shortcut-command',
      do: handleDo,
    });
    const shortcut: KeyboardShortcut = {
      key: 'g',
      commandKey: true,
      commandId: 'test.shortcut-command',
      name: 'Go',
      description: 'Go',
      onKeyPress,
    };

    const eventManager = new FakeEventManager();
    const manager = new KeyboardShortcutsManager(eventManager as any, [shortcut]);
    manager.start();

    eventManager.emit('keydown', new KeyboardEvent('keydown', { key: 'g', ctrlKey: true }));

    expect(handleDo).toHaveBeenCalledTimes(1);
    expect(onKeyPress).not.toHaveBeenCalled();
    expect(manager.getKeyHTML('test.shortcut-command')).toBe('Ctrl+G');
  });

  it('applies the prevent-default flag in the document manager too', () => {
    const onKeyPress = vi.fn();
    const preventDefault = vi.fn();
    const shortcut: KeyboardShortcut = {
      key: 'g',
      commandKey: true,
      name: 'Go',
      description: 'Go',
      preventDefault: true,
      onKeyPress,
    };

    const manager = new KeyboardShortcutsManagerDocument([shortcut]);
    manager.start();

    const event = new KeyboardEvent('keydown', { key: 'g', ctrlKey: true });
    Object.defineProperty(event, 'preventDefault', {
      value: preventDefault,
      configurable: true,
    });
    document.dispatchEvent(event);

    manager.stop();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onKeyPress).toHaveBeenCalledTimes(1);
  });
});

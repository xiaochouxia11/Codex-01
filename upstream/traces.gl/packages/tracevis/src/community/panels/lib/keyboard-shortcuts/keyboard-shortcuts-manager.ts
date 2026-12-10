import { KeyboardShortcutsManager as CommunityKeyboardShortcutsManager } from '@deck.gl-community/panels';

import type { KeyboardShortcut } from './keyboard-shortcuts';
import type { EventManager } from 'mjolnir.js';

export { KeyboardShortcutsManagerDocument } from '@deck.gl-community/panels';

/** Published shortcut manager retaining the existing full mjolnir event-manager surface. */
export interface KeyboardShortcutsManager extends CommunityKeyboardShortcutsManager {
  /** The caller-owned mjolnir event manager supplied to the constructor. */
  eventManager: EventManager;
}

/**
 * The released constructor stores its event-manager argument unchanged. This type-only facade
 * preserves the existing mjolnir constructor/property contract without creating another class
 * or another static shortcut registry.
 */
export const KeyboardShortcutsManager =
  CommunityKeyboardShortcutsManager as KeyboardShortcutsManagerConstructor;

/** Released static methods paired with the existing mjolnir constructor contract. */
type KeyboardShortcutsManagerConstructor = Omit<
  typeof CommunityKeyboardShortcutsManager,
  'prototype'
> & {
  /** Creates a shortcut manager that retains the supplied mjolnir event manager. */
  new (eventManager: EventManager, shortcuts: KeyboardShortcut[]): KeyboardShortcutsManager;
  /** Prototype shared with the published shortcut-manager class. */
  readonly prototype: KeyboardShortcutsManager;
};

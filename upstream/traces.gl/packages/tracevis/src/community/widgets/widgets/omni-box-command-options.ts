import { toastManager } from '../../panels';

import type { CommandManager } from '../../panels';
import type { OmniBoxOption } from './omni-box-widget';

export const DEFAULT_COMMAND_SEARCH_PREFIX = '>';

/** Returns whether an omnibox query should use command suggestions. */
export function isCommandQuery(
  query: string,
  commandManager: CommandManager | undefined,
  prefix: string,
): boolean {
  return Boolean(commandManager && prefix && query.startsWith(prefix));
}

/** Returns whether one option is an internally generated command option. */
export function isCommandOption(option: OmniBoxOption): boolean {
  return getCommandOptionId(option) !== null;
}

/** Builds command options for enabled commands that can execute without arguments. */
export function getCommandOptions(
  commandManager: CommandManager,
  query: string,
  prefix: string,
): ReadonlyArray<OmniBoxOption> {
  const searchText = getCommandSearchText(query, prefix);
  return commandManager
    .listCommands({ exposure: 'user' })
    .filter(
      (descriptor) =>
        !descriptor.acceptsArgs &&
        descriptor.isEnabled &&
        commandMatchesSearchText(descriptor, searchText),
    )
    .map((descriptor) => ({
      id: `command:${descriptor.id}`,
      label: descriptor.label ?? descriptor.id,
      value: `${prefix}${descriptor.id}`,
      description: descriptor.description,
      data: {
        kind: COMMAND_OPTION_KIND,
        commandId: descriptor.id,
      } satisfies CommandOmniBoxOptionData,
    }));
}

/** Executes a command option and reports whether the option was handled. */
export function executeCommandOption(
  option: OmniBoxOption,
  commandManager: CommandManager | undefined,
): boolean {
  const commandId = getCommandOptionId(option);
  if (!commandId || !commandManager) {
    return false;
  }
  const result = commandManager.executeCommand(commandId);
  void toastCommandExecution(commandId, getCommandOptionLabel(option), result);
  return true;
}

const COMMAND_OPTION_KIND = 'command';

type CommandOmniBoxOptionData = {
  /** Distinguishes command options from caller-provided search options. */
  kind: 'command';
  /** Registered command id to execute when the option is selected. */
  commandId: string;
};

/** Returns the command search text after the configured command prefix. */
function getCommandSearchText(query: string, prefix: string): string {
  return query.slice(prefix.length).trim().toLocaleLowerCase();
}

/** Gets the command id attached to one command option. */
function getCommandOptionId(option: OmniBoxOption): string | null {
  const data = option.data as Partial<CommandOmniBoxOptionData> | undefined;
  return data?.kind === COMMAND_OPTION_KIND && typeof data.commandId === 'string'
    ? data.commandId
    : null;
}

/** Returns the user-facing label for one command option. */
function getCommandOptionLabel(option: OmniBoxOption): string {
  return option.label || getCommandOptionId(option) || 'Command';
}

/** Returns whether a command descriptor matches the current command search text. */
function commandMatchesSearchText(
  descriptor: { id: string; label?: string; description?: string },
  searchText: string,
): boolean {
  if (!searchText) {
    return true;
  }

  return [descriptor.id, descriptor.label, descriptor.description].some((value) =>
    value?.toLocaleLowerCase().includes(searchText),
  );
}

/** Toasts the final result of an omnibox command execution. */
async function toastCommandExecution(
  commandId: string,
  commandLabel: string,
  result: unknown,
): Promise<void> {
  const toastKey = `omnibox-command:${commandId}`;
  try {
    const awaitedResult = await result;
    if (awaitedResult instanceof Error) {
      toastManager.toast({
        type: 'error',
        title: 'Command failed',
        message: `${commandLabel}: ${awaitedResult.message}`,
        key: toastKey,
      });
      console.error(`Failed to execute omnibox command: ${commandId}`, awaitedResult);
      return;
    }

    toastManager.toast({
      type: 'info',
      title: 'Command succeeded',
      message: commandLabel,
      key: toastKey,
    });
  } catch (error) {
    const commandError =
      error instanceof Error ? error : new Error(String(error), { cause: error });
    toastManager.toast({
      type: 'error',
      title: 'Command failed',
      message: `${commandLabel}: ${commandError.message}`,
      key: toastKey,
    });
    console.error(`Failed to execute omnibox command: ${commandId}`, commandError);
  }
}

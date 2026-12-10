# CommandManager

`CommandManager` is the shared command registry used by keyboard shortcuts, widgets, and host
applications. It lets UI code register a stable command id once and lets shortcut, button, browser
automation, or postMessage surfaces execute that same id without duplicating action logic.

It lives in:

- `src/community/panels/lib/commands/command-manager.ts`

## Key Exports

- `CommandManager`
- `commandManager`
- `CommandDefinition`
- `CommandDescriptor`
- `CommandAutomationSupport`
- `CommandState`
- `InstallCommandAutomationOptions`

## Registration

`registerCommand(command)` registers or replaces one command and returns an unregister callback.
Existing callers may ignore the return value. The unregister callback only removes the exact
implementation that created it, so a stale cleanup callback will not remove a newer replacement.

```ts
const unregister = commandManager.registerCommand({
  id: 'trace.toggleOverview',
  label: 'Toggle trace overview',
  description: 'Shows or hides the trace overview minimap.',
  exposure: 'all',
  do: () => setVisSettings({ showOverview: !showOverview }),
});

unregister();
```

## Execution APIs

- `executeCommand(id, state)` invokes `do` and returns the handler result or an `Error`.
- `undoCommand(id, state)` invokes `undo` and returns the handler result or an `Error`.
- `executeCommandAsync(id, state, options)` awaits `do` and returns the handler result or an
  `Error`; automation and host integrations should use this method.

Missing commands, invalid args, disabled commands, commands with the wrong async exposure, and
thrown handler errors are returned as `Error` values. Validation failures wrap parser-specific
details in `error.cause`.

## Metadata And Exposure

Commands can provide `label`, `description`, `argsSchema`, `isEnabled`, and `exposure`. Exposure
defaults to `user`, which is appropriate for in-product UI such as command palettes and keyboard
shortcuts. Use `exposure: 'automation'` for commands that external automation may execute but
user-facing command lists should hide, such as low-level pan and zoom actions. Use `exposure: 'all'`
for commands that should be available to both user-facing UI and automation.

Use `listCommands({ exposure })` and `getCommand(id)` for safe metadata. These APIs return
descriptors only; they do not expose handlers or registration.

When an exposure filter is provided, `all` commands are included in both the `user` and `automation`
results:

```ts
commandManager.listCommands({ exposure: 'user' }); // user + all commands
commandManager.listCommands({ exposure: 'automation' }); // automation + all commands
```

## Automation Installation

Automation surfaces should expose a facade around `CommandManager`, not the raw mutable manager
instance. Hosts install that facade through `installAutomation(globalName, value, options)`.
`installAutomation` sets `globalThis[globalName]` by default, records the installed automation
surface for command documentation panels, and returns a cleanup callback that removes both the global
and the support metadata when they still match the installed values.

```ts
const facade = {
  version: 1,
  commands: {
    list: () => commandManager.listCommands({ exposure: 'automation' }),
    execute: (commandId: string, args?: CommandState) =>
      commandManager.executeCommandAsync(commandId, args, { exposure: 'automation' }),
  },
  getSnapshot,
};

const uninstallAutomation = commandManager.installAutomation('tracevis', facade, {
  id: 'tracevis.viewer',
  label: 'traces.gl browser automation',
  description: 'Installs the globalThis.tracevis facade.',
  requestType: 'tracevis:command',
  responseType: 'tracevis:result',
});

uninstallAutomation();
```

Use `listAutomationSupport()` for installed automation metadata. The command documentation panel uses
that list, so it only describes automation support that the application actually installed.

A safe facade should allow only listing automation commands and executing commands through:

```ts
commandManager.executeCommandAsync(commandId, args, { exposure: 'automation' });
```

Do not expose `registerCommand`, arbitrary store mutation, raw selectors, or eval-style hooks.

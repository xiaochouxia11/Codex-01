# OmniBoxWidget

`OmniBoxWidget` is a deck.gl HTML widget that renders a one-line omnibox input with an autocomplete dropdown.

It is exported from `src/community/widgets/index.ts`.

## Import

```ts
import { OmniBoxWidget } from 'traces.gl/widgets';

import type { CommandManager } from 'traces.gl/panels';
import type {
  OmniBoxOption,
  OmniBoxOptionProvider,
  OmniBoxRenderOptionArgs,
} from 'traces.gl/widgets';
```

## Behavior

- Renders a floating search input centered near the top of the deck canvas.
- Keeps its search input and results above trace dividers, status bars, and inspector overlays.
- Starts open by default; callers can pass `defaultOpen: false` to start with the compact anchor button instead.
- Supports sync or async option providers.
- Caps the dropdown to 4 visible rows and makes it scrollable beyond that.
- Previews search results on hover, arrow keys, or the built-in `<` and `>` navigation controls without selecting them.
- Shows a hover/focus clear button while the input contains text.
- `Escape` cancels preview navigation and closes an open results dropdown before closing the input row.
- Callers can keep results open after a click by setting `closeOnSelect: false`.
- Can remember selected queries and expose them from the filled down-arrow history affordance.
- Can render an optional `/` anchor button while closed.
- Can enter command mode with `>` when a `CommandManager` is provided.
- Opens and focuses from the keyboard shortcut path used by the owning view.
- Closes on blur after a short delay so option clicks can still land.
- In command mode, lists enabled commands that do not accept arguments and executes them directly.
- Uses the shared `toastManager` to report command success and failure.

## Types

```ts
export type OmniBoxOption = {
  id: string;
  label: string;
  value?: string;
  description?: string;
  data?: unknown;
};

export type OmniBoxOptionProvider =
  | ((query: string) => Promise<ReadonlyArray<OmniBoxOption>>)
  | ((query: string) => ReadonlyArray<OmniBoxOption>);

export type OmniBoxRenderOptionArgs = {
  option: OmniBoxOption;
  index: number;
  isActive: boolean;
  query: string;
};
```

## Props

```ts
type OmniBoxWidgetProps = WidgetProps & {
  placement?: WidgetPlacement;
  placeholder?: string;
  minQueryLength?: number;
  searchDebounceMs?: number;
  searchRefreshKey?: unknown;
  defaultOpen?: boolean;
  closeOnSelect?: boolean;
  rememberQueries?: boolean;
  maxRememberedQueryCount?: number;
  queryHistoryStorageKey?: string;
  showAnchorButton?: boolean;
  topOffsetPx?: number;
  commandManager?: CommandManager;
  commandSearchPrefix?: string;
  getOptions?: OmniBoxOptionProvider;
  renderOption?: (args: OmniBoxRenderOptionArgs) => ComponentChildren;
  onSelectOption?: (option: OmniBoxOption) => void;
  onActiveOptionChange?: (option: OmniBoxOption | null) => void;
  onCancelNavigation?: () => void;
  onNavigateOption?: (option: OmniBoxOption) => void;
  onQueryChange?: (query: string) => void;
  onResultsStateChange?: (state: OmniBoxResultsState) => void;
};
```

`searchRefreshKey` reruns a non-empty current query when the caller replaces its backing search data, while preserving the input text and focus state. This is useful when filters, layouts, or incrementally loaded data change beneath an active search.

## Command Mode

Pass a `CommandManager` to expose executable commands from the same omnibox. Typing `>` switches from caller-provided search results to command results. The command list is built from `commandManager.listCommands({ exposure: 'user' })` and includes only descriptors where `acceptsArgs === false` and `isEnabled === true`. Commands with `exposure: 'automation'` are hidden from the Omnibox; commands with `exposure: 'all'` appear in both user-facing command lists and automation surfaces.

Command text after `>` matches against the command id, label, and description. Selecting a command option calls `commandManager.executeCommand(commandId)`. Successful commands show an info toast; returned errors, thrown errors, and rejected promises show an error toast. Command selections do not call `onSelectOption` or `onNavigateOption`; those callbacks remain scoped to search results returned by `getOptions`. `onCancelNavigation` lets a search host restore the viewport that existed before a preview when the user presses `Escape`.

Use `commandSearchPrefix` to replace the default `>` prefix.

## Usage

```ts
type SpanSearchOptionData = {
  spanRef: SpanRef;
};

const widget = new OmniBoxWidget({
  placeholder: 'Search spans…',
  defaultOpen: true,
  showAnchorButton: true,
  closeOnSelect: false,
  rememberQueries: true,
  queryHistoryStorageKey: 'tracevis-block-search-history',
  minQueryLength: 1,
  commandManager,
  getOptions: (query) => searchBlocks(query),
  onSelectOption: (option) => zoomToSpanRef((option.data as SpanSearchOptionData).spanRef),
  onNavigateOption: (option) => zoomToSpanRef((option.data as SpanSearchOptionData).spanRef),
});
```

## Notes

This widget is intentionally generic. It does not know about trace spans or color schemes on its own; callers provide search options, selection behavior, and optional custom row rendering.

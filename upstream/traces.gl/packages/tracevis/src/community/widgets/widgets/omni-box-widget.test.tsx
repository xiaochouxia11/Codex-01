import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CommandManager, toastManager } from '../../panels';
import {
  OMNI_BOX_QUERY_ACTION_ATTRIBUTE,
  OMNI_BOX_QUERY_ACTION_EVENT,
  OmniBoxWidget,
} from './omni-box-widget';

import type { OmniBoxWidgetProps } from './omni-box-widget';

function renderWidget(props: OmniBoxWidgetProps = {}) {
  const root = document.createElement('div');
  document.body.appendChild(root);

  const widget = new OmniBoxWidget({
    defaultOpen: true,
    getOptions: () => [
      {
        id: 'alpha',
        label: 'Alpha span',
        description: 'First result',
      },
    ],
    ...props,
  });

  widget.onRenderHTML(root);

  return {
    root,
    widget,
    cleanup() {
      widget.onRemove();
      root.remove();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  toastManager.clear();
  document.body.innerHTML = '';
  window.localStorage.clear();
});

describe('OmniBoxWidget', () => {
  it('promotes and restores the deck placement stacking context', () => {
    const placementContainer = document.createElement('div');
    placementContainer.style.zIndex = '2';
    document.body.appendChild(placementContainer);
    const root = document.createElement('div');
    placementContainer.appendChild(root);
    const widget = new OmniBoxWidget();

    widget.onRenderHTML(root);

    expect(placementContainer.style.zIndex).toBe('40');
    expect(root.style.zIndex).toBe('40');

    widget.onRemove();

    expect(placementContainer.style.zIndex).toBe('2');
    placementContainer.remove();
  });

  it('restores the old placement container when the search widget is re-parented', () => {
    const oldContainer = document.createElement('div');
    oldContainer.style.zIndex = '2';
    const nextContainer = document.createElement('div');
    nextContainer.style.zIndex = '7';
    document.body.append(oldContainer, nextContainer);
    const root = document.createElement('div');
    oldContainer.appendChild(root);
    const widget = new OmniBoxWidget();

    widget.onRenderHTML(root);
    nextContainer.appendChild(root);
    widget.onRenderHTML(root);

    expect(oldContainer.style.zIndex).toBe('2');
    expect(nextContainer.style.zIndex).toBe('40');

    widget.onRemove();

    expect(nextContainer.style.zIndex).toBe('7');
    oldContainer.remove();
    nextContainer.remove();
  });

  it('restores its previous placement before re-parenting directly into the document body', () => {
    const placementContainer = document.createElement('div');
    placementContainer.style.zIndex = '2';
    document.body.appendChild(placementContainer);
    const root = document.createElement('div');
    placementContainer.appendChild(root);
    const widget = new OmniBoxWidget();

    widget.onRenderHTML(root);
    expect(placementContainer.style.zIndex).toBe('40');

    document.body.appendChild(root);
    widget.onRenderHTML(root);

    expect(placementContainer.style.zIndex).toBe('2');

    widget.onRemove();

    expect(placementContainer.style.zIndex).toBe('2');
    root.remove();
    placementContainer.remove();
  });

  it.each(['first', 'second'] as const)(
    'keeps a shared deck placement promoted when the %s omnibox is removed',
    (removedOwner) => {
      const placementContainer = document.createElement('div');
      placementContainer.style.zIndex = '2';
      document.body.appendChild(placementContainer);
      const firstRoot = document.createElement('div');
      const secondRoot = document.createElement('div');
      placementContainer.append(firstRoot, secondRoot);
      const firstWidget = new OmniBoxWidget({ id: 'first-omni-box' });
      const secondWidget = new OmniBoxWidget({ id: 'second-omni-box' });

      firstWidget.onRenderHTML(firstRoot);
      firstWidget.onRenderHTML(firstRoot);
      secondWidget.onRenderHTML(secondRoot);

      expect(placementContainer.style.zIndex).toBe('40');

      if (removedOwner === 'first') {
        firstWidget.onRemove();
      } else {
        secondWidget.onRemove();
      }

      expect(placementContainer.style.zIndex).toBe('40');

      if (removedOwner === 'first') {
        secondWidget.onRemove();
      } else {
        firstWidget.onRemove();
      }

      expect(placementContainer.style.zIndex).toBe('2');
      placementContainer.remove();
    },
  );

  it('uses an external anchor element to position the search bar', () => {
    const anchorElement = document.createElement('div');
    vi.spyOn(anchorElement, 'getBoundingClientRect').mockReturnValue({
      bottom: 72,
      height: 32,
      left: 120,
      right: 640,
      top: 40,
      width: 520,
      x: 120,
      y: 40,
      toJSON: () => ({}),
    });

    const { root, widget, cleanup } = renderWidget({ anchorElement });

    expect(root.style.left).toBe('380px');
    expect(root.style.top).toBe('40px');
    expect(root.style.width).toBe('520px');
    expect(root.style.zIndex).toBe('40');
    expect(root.querySelector('button[aria-label="Hide OmniBox"]')).toBeNull();

    const nextAnchorElement = document.createElement('div');
    vi.spyOn(nextAnchorElement, 'getBoundingClientRect').mockReturnValue({
      bottom: 112,
      height: 32,
      left: 40,
      right: 360,
      top: 80,
      width: 320,
      x: 40,
      y: 80,
      toJSON: () => ({}),
    });
    widget.setProps({ anchorElement: nextAnchorElement });

    expect(root.style.left).toBe('200px');
    expect(root.style.top).toBe('80px');
    expect(root.style.width).toBe('320px');

    cleanup();
  });

  it('promotes a non-empty search query through an opted-in anchor and clears it', async () => {
    const anchorElement = document.createElement('div');
    anchorElement.setAttribute(OMNI_BOX_QUERY_ACTION_ATTRIBUTE, 'add-custom-filter');
    const handleQueryAction = vi.fn();
    anchorElement.addEventListener(OMNI_BOX_QUERY_ACTION_EVENT, handleQueryAction);
    const { root, cleanup } = renderWidget({ anchorElement });
    const input = root.querySelector<HTMLInputElement>('input[aria-label="OmniBox"]')!;
    expect(root.querySelector('button[aria-label="Add search as filter"]')).toBeNull();

    await act(async () => {
      input.value = '  Important Span  ';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    const filterButton = root.querySelector<HTMLButtonElement>(
      'button[aria-label="Add search as filter"]',
    )!;
    expect(filterButton.disabled).toBe(false);

    await act(async () => {
      filterButton.click();
    });

    expect(handleQueryAction).toHaveBeenCalledTimes(1);
    expect((handleQueryAction.mock.calls[0]![0] as CustomEvent).detail).toEqual({
      action: 'add-custom-filter',
      query: 'Important Span',
    });
    expect(input.value).toBe('');
    cleanup();
  });

  it('keeps the query-action control hidden without an opted-in anchor', () => {
    const { root, cleanup } = renderWidget({ anchorElement: document.createElement('div') });

    expect(root.querySelector('button[aria-label="Add search as filter"]')).toBeNull();
    cleanup();
  });

  it('uses deck widget theme CSS variables for the control row and dropdown', async () => {
    const { root, cleanup } = renderWidget();

    const styles = root.querySelector('style');
    expect(styles?.textContent).toContain('--omni-box-row-background');
    expect(styles?.textContent).toContain('--omni-box-focus-ring');
    expect(styles?.textContent).toContain("[data-omni-box-controls='true']:focus-within");
    expect(styles?.textContent).toContain("[data-omni-box-search-icon='true']");
    expect(styles?.textContent).toContain('color: var(--button-text');
    expect(styles?.textContent).toContain('var(--button-icon-hover');
    expect(styles?.textContent).toContain('var(--button-icon-idle');
    expect(styles?.textContent).toContain('--omni-box-surface-background');
    expect(styles?.textContent).toContain(
      '--omni-box-option-hover-background: color-mix(in srgb, var(--menu-text, #18181a) 14%, var(--menu-background, #fff))',
    );
    expect(styles?.textContent).toContain(
      '--omni-box-dropdown-background: color-mix(in srgb, var(--menu-background, #fff) 65%, transparent)',
    );
    expect(styles?.textContent).toContain('var(--menu-background');
    expect(styles?.textContent).toContain(
      'backdrop-filter: var(--menu-backdrop-filter, blur(4px))',
    );
    expect(styles?.textContent).toContain(
      '-webkit-backdrop-filter: var(--menu-backdrop-filter, blur(4px))',
    );
    expect(styles?.textContent).toContain('var(--menu-shadow');
    expect(styles?.textContent).toContain('var(--omni-box-option-hover-background');

    const controls = root.querySelector('[data-omni-box-controls="true"]') as HTMLDivElement;
    expect(controls.getAttribute('style') || '').toContain('var(--button-shadow');

    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    expect(input.getAttribute('style') || '').toContain('var(--button-backdrop-filter');
    expect(input.getAttribute('style') || '').toContain('var(--button-inner-stroke');

    cleanup();
  });

  it('supports compact search-result rows', async () => {
    const { root, cleanup } = renderWidget({
      getOptions: () => [
        { id: 'alpha', label: 'Alpha span' },
        { id: 'beta', label: 'Beta span' },
      ],
    });
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'alpha';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    const optionsContainer = root.querySelector('[data-omni-box-options="true"]') as HTMLDivElement;
    const options = root.querySelectorAll<HTMLButtonElement>('button[role="option"]');
    expect(options[0]?.style.height).toBe('18px');
    expect(options[0]?.style.marginTop).toBe('0px');
    expect(options[1]?.style.marginTop).toBe('4px');
    expect(optionsContainer.style.maxHeight).toBe('92px');

    cleanup();
  });

  it('renders search-result descriptions with readable theme-aware contrast', async () => {
    const { root, cleanup } = renderWidget();
    const input = root.querySelector<HTMLInputElement>('input[aria-label="OmniBox"]')!;

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'alpha';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    const description = Array.from(
      root.querySelectorAll<HTMLSpanElement>('button[role="option"] span'),
    ).find((element) => element.textContent === 'First result');

    expect(description?.textContent).toBe('First result');
    expect(description?.style.opacity).toBe('0.85');
    cleanup();
  });

  it('applies caller-provided ordering to ordinary search results', async () => {
    const { root, cleanup } = renderWidget({
      getOptions: () => [
        { id: 'short', label: 'Short', data: { durationMs: 5 } },
        { id: 'long', label: 'Long', data: { durationMs: 125 } },
      ],
      sortOptions: (options) =>
        [...options].sort((left, right) => {
          const leftDurationMs = (left.data as { durationMs: number }).durationMs;
          const rightDurationMs = (right.data as { durationMs: number }).durationMs;
          return rightDurationMs - leftDurationMs;
        }),
    });
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'span';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    const options = root.querySelectorAll<HTMLButtonElement>('button[role="option"]');
    expect(options[0]?.textContent).toContain('Long');
    expect(options[1]?.textContent).toContain('Short');

    cleanup();
  });

  it('renders a magnifying glass at the start of the expanded control row', async () => {
    const { root, cleanup } = renderWidget({
      defaultOpen: true,
      placeholder: 'type to search',
      showAnchorButton: true,
    });
    await act(async () => {});

    const controls = root.querySelector('[data-omni-box-controls="true"]') as HTMLDivElement;
    const searchIcon = controls.querySelector('svg.lucide-search') as SVGSVGElement;
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;

    expect(searchIcon).not.toBeNull();
    expect(input.getAttribute('placeholder')).toBe('type to search');
    expect(
      searchIcon.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(root.querySelector('button[aria-label="Hide OmniBox"] svg.lucide-x')).not.toBeNull();
    expect(root.querySelector('button[aria-label="Previous match"]')).toBeNull();
    expect(root.querySelector('button[aria-label="Next match"]')).toBeNull();
    cleanup();
  });

  it('can render a magnifying-glass anchor button while the input is closed', () => {
    const { root, cleanup } = renderWidget({
      defaultOpen: false,
      showAnchorButton: true,
    });

    expect(root.style.pointerEvents).toBe('none');
    expect((root.firstElementChild as HTMLElement | null)?.style.pointerEvents).toBe('none');
    expect(root.querySelector('[data-omni-box-controls="true"]')).toBeNull();

    const anchor = root.querySelector('[data-omni-box-anchor="true"]') as HTMLDivElement;
    expect(anchor).not.toBeNull();
    expect(anchor.style.pointerEvents).toBe('auto');

    const anchorButton = root.querySelector(
      'button[aria-label="Open Search"]',
    ) as HTMLButtonElement;
    expect(anchorButton.querySelector('svg.lucide-search')).not.toBeNull();
    expect(anchorButton.getAttribute('title')).toBe('Open Search');
    expect(root.querySelector('input[aria-label="OmniBox"]')).toBeNull();

    cleanup();
  });

  it('does not render a close button when the anchor button is disabled', () => {
    const { root, cleanup } = renderWidget({
      showAnchorButton: false,
    });

    expect(root.querySelector('button[aria-label="Hide OmniBox"]')).toBeNull();

    cleanup();
  });

  it('can keep results open after selecting an option', async () => {
    const onSelectOption = vi.fn();
    const { root, cleanup } = renderWidget({
      closeOnSelect: false,
      minQueryLength: 0,
      getOptions: () => [
        {
          id: 'alpha',
          label: 'Alpha span',
          description: 'First result',
        },
        {
          id: 'beta',
          label: 'Beta span',
          description: 'Second result',
        },
      ],
      onSelectOption,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    const options = root.querySelectorAll('button[role="option"]');
    expect(options).toHaveLength(2);

    await act(async () => {
      (options[1] as HTMLButtonElement).click();
    });

    expect(onSelectOption).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'beta',
        label: 'Beta span',
      }),
    );
    expect(root.querySelector('[data-omni-box-dropdown="true"]')).not.toBeNull();
    expect(root.querySelectorAll('button[role="option"]')).toHaveLength(2);
    expect(input.value).toBe('');

    cleanup();
  });

  it('can preserve the query and restore deck focus after selecting an option', async () => {
    const onQueryChange = vi.fn();
    const onSelectOption = vi.fn();
    const { root, widget, cleanup } = renderWidget({
      queryAfterSelect: 'preserve',
      focusAfterSelect: 'deck',
      getOptions: () => [{ id: 'alpha', label: 'Alpha span' }],
      onQueryChange,
      onSelectOption,
    });
    const canvas = document.createElement('canvas');
    canvas.tabIndex = -1;
    document.body.appendChild(canvas);
    Object.defineProperty(widget, 'deck', { configurable: true, value: { canvas } });
    const input = root.querySelector<HTMLInputElement>('input[aria-label="OmniBox"]')!;

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'alpha';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      root.querySelector<HTMLButtonElement>('button[role="option"]')?.click();
    });

    expect(onSelectOption).toHaveBeenCalledWith(expect.objectContaining({ id: 'alpha' }));
    expect(input.value).toBe('alpha');
    expect(document.activeElement).toBe(canvas);
    expect(canvas.tabIndex).toBe(-1);
    expect(onQueryChange).toHaveBeenLastCalledWith('alpha');
    expect(root.querySelector('[data-omni-box-dropdown="true"]')).toBeNull();
    expect(
      root.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')?.style.opacity,
    ).toBe('1');

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await Promise.resolve();
    });
    expect(root.querySelector('[data-omni-box-dropdown="true"]')).not.toBeNull();

    cleanup();
    canvas.remove();
  });

  it('navigates to the previous and next search results', async () => {
    const onCancelNavigation = vi.fn();
    const onNavigateOption = vi.fn();
    const anchorElement = document.createElement('div');
    const { root, cleanup } = renderWidget({
      anchorElement,
      minQueryLength: 0,
      getOptions: () => [
        { id: 'alpha', label: 'Alpha span' },
        { id: 'beta', label: 'Beta span' },
      ],
      onCancelNavigation,
      onNavigateOption,
    });

    await act(async () => {});
    expect(anchorElement.hasAttribute('data-omni-box-active')).toBe(false);
    expect(root.querySelector('button[aria-label="Previous match"]')).toBeNull();
    expect(root.querySelector('button[aria-label="Next match"]')).toBeNull();
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    expect(anchorElement.getAttribute('data-omni-box-active')).toBe('true');

    const previousButton = root.querySelector(
      'button[aria-label="Previous match"]',
    ) as HTMLButtonElement;
    const nextButton = root.querySelector('button[aria-label="Next match"]') as HTMLButtonElement;
    expect(previousButton.disabled).toBe(false);
    expect(nextButton.disabled).toBe(false);
    expect(root.querySelector('button[role="option"][aria-selected="true"]')).toBeNull();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(onNavigateOption).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'alpha' }));

    await act(async () => {
      nextButton.click();
    });
    expect(onNavigateOption).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'beta' }));

    await act(async () => {
      previousButton.click();
    });
    expect(onNavigateOption).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'alpha' }));

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(onNavigateOption).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'beta' }));

    await act(async () => {
      input.blur();
      input.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      await new Promise((resolve) => window.setTimeout(resolve, 150));
    });
    expect(root.querySelector('button[aria-label="Previous match"]')).toBeNull();
    expect(root.querySelector('button[aria-label="Next match"]')).toBeNull();
    expect(anchorElement.hasAttribute('data-omni-box-active')).toBe(false);
    expect(onCancelNavigation).toHaveBeenCalledOnce();

    cleanup();
    expect(onCancelNavigation).toHaveBeenCalledOnce();
  });

  it('previews hovered search results without selecting or closing the dropdown', async () => {
    const onNavigateOption = vi.fn();
    const onSelectOption = vi.fn();
    const { root, cleanup } = renderWidget({
      minQueryLength: 0,
      getOptions: () => [
        { id: 'alpha', label: 'Alpha span' },
        { id: 'beta', label: 'Beta span' },
      ],
      onNavigateOption,
      onSelectOption,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    const options = root.querySelectorAll('button[role="option"]');
    expect(options).toHaveLength(2);
    await act(async () => {
      options[1]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });

    expect(onNavigateOption).toHaveBeenCalledOnce();
    expect(onNavigateOption).toHaveBeenCalledWith(expect.objectContaining({ id: 'beta' }));
    expect(onSelectOption).not.toHaveBeenCalled();
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('[data-omni-box-dropdown="true"]')).not.toBeNull();

    cleanup();
  });

  it.each(['clearing the query', 'hiding the widget', 'typing another query'] as const)(
    'cancels a search-result preview when %s',
    async (dismissal) => {
      const onCancelNavigation = vi.fn();
      const onNavigateOption = vi.fn();
      const { root, cleanup } = renderWidget({
        minQueryLength: 1,
        showAnchorButton: true,
        getOptions: () => [{ id: 'alpha', label: 'Alpha span' }],
        onCancelNavigation,
        onNavigateOption,
      });
      const input = root.querySelector<HTMLInputElement>('input[aria-label="OmniBox"]')!;

      await act(async () => {
        input.focus();
        input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        input.value = 'alpha';
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      });
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      });

      expect(onNavigateOption).toHaveBeenCalledOnce();

      await act(async () => {
        if (dismissal === 'clearing the query') {
          root.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')?.click();
        } else if (dismissal === 'hiding the widget') {
          root.querySelector<HTMLButtonElement>('button[aria-label="Hide OmniBox"]')?.click();
        } else {
          input.value = 'beta';
          input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        }
      });

      expect(onCancelNavigation).toHaveBeenCalledOnce();

      cleanup();
      expect(onCancelNavigation).toHaveBeenCalledOnce();
    },
  );

  it('restores an uncommitted search-result preview when the widget unmounts', async () => {
    const onCancelNavigation = vi.fn();
    const onNavigateOption = vi.fn();
    const { root, cleanup } = renderWidget({
      minQueryLength: 0,
      getOptions: () => [{ id: 'alpha', label: 'Alpha span' }],
      onCancelNavigation,
      onNavigateOption,
    });
    const input = root.querySelector<HTMLInputElement>('input[aria-label="OmniBox"]')!;

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    expect(onNavigateOption).toHaveBeenCalledOnce();

    cleanup();

    expect(onCancelNavigation).toHaveBeenCalledOnce();
  });

  it('keeps a preview active when its cancellation callback changes', async () => {
    const initialOnCancelNavigation = vi.fn();
    const nextOnCancelNavigation = vi.fn();
    const onNavigateOption = vi.fn();
    const { root, widget, cleanup } = renderWidget({
      minQueryLength: 0,
      getOptions: () => [{ id: 'alpha', label: 'Alpha span' }],
      onCancelNavigation: initialOnCancelNavigation,
      onNavigateOption,
    });
    const input = root.querySelector<HTMLInputElement>('input[aria-label="OmniBox"]')!;

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    expect(onNavigateOption).toHaveBeenCalledOnce();

    await act(async () => {
      widget.setProps({ onCancelNavigation: nextOnCancelNavigation });
      widget.onRenderHTML(root);
    });

    expect(initialOnCancelNavigation).not.toHaveBeenCalled();
    expect(nextOnCancelNavigation).not.toHaveBeenCalled();
    expect(root.querySelector('button[role="option"][aria-selected="true"]')).not.toBeNull();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(initialOnCancelNavigation).not.toHaveBeenCalled();
    expect(nextOnCancelNavigation).toHaveBeenCalledOnce();

    cleanup();

    expect(nextOnCancelNavigation).toHaveBeenCalledOnce();
  });

  it('commits an explicitly selected preview without cancelling its navigation', async () => {
    const onCancelNavigation = vi.fn();
    const onNavigateOption = vi.fn();
    const onSelectOption = vi.fn();
    const { root, cleanup } = renderWidget({
      minQueryLength: 0,
      getOptions: () => [{ id: 'alpha', label: 'Alpha span' }],
      onCancelNavigation,
      onNavigateOption,
      onSelectOption,
    });
    const input = root.querySelector<HTMLInputElement>('input[aria-label="OmniBox"]')!;

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    expect(onNavigateOption).toHaveBeenCalledOnce();
    expect(onSelectOption).toHaveBeenCalledWith(expect.objectContaining({ id: 'alpha' }));
    expect(onCancelNavigation).not.toHaveBeenCalled();

    cleanup();

    expect(onCancelNavigation).not.toHaveBeenCalled();
  });

  it('cancels temporary search navigation when Escape closes the dropdown', async () => {
    const onCancelNavigation = vi.fn();
    const onNavigateOption = vi.fn();
    const { root, cleanup } = renderWidget({
      minQueryLength: 0,
      getOptions: () => [{ id: 'alpha', label: 'Alpha span' }],
      onCancelNavigation,
      onNavigateOption,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    expect(onNavigateOption).toHaveBeenCalledOnce();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(onCancelNavigation).toHaveBeenCalledOnce();
    expect(root.querySelector('[data-omni-box-dropdown="true"]')).toBeNull();

    cleanup();
  });

  it('renders a caller-provided results summary above search options', async () => {
    const { root, cleanup } = renderWidget({
      minQueryLength: 0,
      getOptions: () => [
        {
          id: 'alpha',
          label: 'Alpha span',
        },
        {
          id: 'beta',
          label: 'Beta span',
        },
      ],
      renderResultsSummary: ({ activeOptionIndex, mode, options, query }) =>
        `${mode}:${query || '<empty>'}:${options.length}:${activeOptionIndex}`,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    const summary = root.querySelector('[data-omni-box-results-summary="true"]');
    const dropdown = root.querySelector('[data-omni-box-dropdown="true"]');
    const optionsContainer = root.querySelector('[data-omni-box-options="true"]');
    expect(summary?.textContent).toBe('search:<empty>:2:-1');
    expect(summary?.parentElement).toBe(dropdown);
    expect(optionsContainer?.parentElement).toBe(dropdown);
    expect(optionsContainer?.contains(summary)).toBe(false);

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(summary?.textContent).toBe('search:<empty>:2:0');

    cleanup();
  });

  it('reports settled open results and a closed state when the dropdown closes', async () => {
    const onResultsStateChange = vi.fn();
    const { root, cleanup } = renderWidget({
      minQueryLength: 0,
      getOptions: () => [
        {
          id: 'alpha',
          label: 'Alpha span',
        },
      ],
      onResultsStateChange,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(onResultsStateChange).toHaveBeenCalledWith(
      expect.objectContaining({
        isLoading: false,
        isOpen: true,
        mode: 'search',
        options: [expect.objectContaining({ id: 'alpha' })],
      }),
    );

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(onResultsStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: false,
      }),
    );

    cleanup();
    expect(onResultsStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: false,
        options: [],
      }),
    );
  });

  it('clears typed text with the hover clear affordance', async () => {
    const onResultsStateChange = vi.fn();
    const { root, widget, cleanup } = renderWidget({
      minQueryLength: 1,
      focusAfterClear: 'deck',
      onResultsStateChange,
    });
    const canvas = document.createElement('canvas');
    canvas.tabIndex = -1;
    document.body.appendChild(canvas);
    Object.defineProperty(widget, 'deck', { configurable: true, value: { canvas } });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'alpha';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    const clearButton = root.querySelector(
      'button[aria-label="Clear search"]',
    ) as HTMLButtonElement;
    expect(clearButton).not.toBeNull();
    expect(clearButton.getAttribute('data-omni-box-clear')).toBe('true');

    await act(async () => {
      clearButton.click();
    });

    expect(input.value).toBe('');
    expect(document.activeElement).toBe(canvas);
    expect(root.querySelector('button[aria-label="Clear search"]')).toBeNull();
    expect(onResultsStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: '', options: [] }),
    );
    cleanup();
    canvas.remove();
  });

  it('reruns a typed query when its search refresh key changes', async () => {
    const getOptions = vi.fn((query: string) => [{ id: query, label: query }]);
    const { root, widget, cleanup } = renderWidget({
      minQueryLength: 1,
      searchRefreshKey: 0,
      getOptions,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'alpha';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    expect(getOptions).toHaveBeenCalledOnce();

    await act(async () => {
      widget.setProps({ searchRefreshKey: 1 });
      widget.onRenderHTML(root);
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(input.value).toBe('alpha');
    expect(getOptions).toHaveBeenCalledTimes(2);
    expect(getOptions).toHaveBeenLastCalledWith('alpha');
    cleanup();
  });

  it('does not publish stale options while a new query is loading', async () => {
    const onResultsStateChange = vi.fn();
    const resolveOptionsByQuery = new Map<
      string,
      (options: ReadonlyArray<{ id: string; label: string }>) => void
    >();
    const { root, cleanup } = renderWidget({
      minQueryLength: 1,
      getOptions: (query) =>
        new Promise<ReadonlyArray<{ id: string; label: string }>>((resolve) => {
          resolveOptionsByQuery.set(query, resolve);
        }),
      onResultsStateChange,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'alpha';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      resolveOptionsByQuery.get('alpha')?.([{ id: 'alpha', label: 'Alpha span' }]);
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(onResultsStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'alpha',
        isLoading: false,
        options: [expect.objectContaining({ id: 'alpha' })],
      }),
    );
    const dropdown = root.querySelector('[data-omni-box-dropdown="true"]');
    expect(dropdown).not.toBeNull();

    onResultsStateChange.mockClear();
    await act(async () => {
      input.value = 'beta';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(onResultsStateChange).not.toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'beta',
        isLoading: false,
        options: [expect.objectContaining({ id: 'alpha' })],
      }),
    );
    expect(onResultsStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'beta',
        isLoading: true,
        options: [],
      }),
    );
    expect(root.querySelector('[data-omni-box-dropdown="true"]')).toBe(dropdown);
    const staleOption = root.querySelector<HTMLButtonElement>('button[role="option"]');
    expect(staleOption?.textContent).toContain('Alpha span');
    expect(staleOption?.disabled).toBe(true);

    cleanup();
  });

  it('debounces non-command searches and publishes loading state while typing', async () => {
    vi.useFakeTimers();
    const getOptions = vi.fn((query: string) => [{ id: query, label: query + ' span' }]);
    const onResultsStateChange = vi.fn();
    const { root, cleanup } = renderWidget({
      minQueryLength: 1,
      searchDebounceMs: 150,
      getOptions,
      onResultsStateChange,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'a';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      input.value = 'ab';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      input.value = 'abc';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });

    expect(getOptions).not.toHaveBeenCalled();
    expect(onResultsStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'abc',
        isLoading: true,
        options: [],
      }),
    );

    await act(async () => {
      vi.advanceTimersByTime(149);
    });
    expect(getOptions).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getOptions).toHaveBeenCalledOnce();
    expect(getOptions).toHaveBeenCalledWith('abc');
    expect(onResultsStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'abc',
        isLoading: false,
        options: [expect.objectContaining({ id: 'abc' })],
      }),
    );

    cleanup();
  });

  it.each([Number.NaN, -1, Number.POSITIVE_INFINITY])(
    'treats invalid debounce %s as immediate',
    async (searchDebounceMs) => {
      const getOptions = vi.fn(() => [{ id: 'alpha', label: 'Alpha span' }]);
      const { root, cleanup } = renderWidget({
        minQueryLength: 1,
        searchDebounceMs,
        getOptions,
      });

      await act(async () => {});
      const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
      await act(async () => {
        input.focus();
        input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
        input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        input.value = 'alpha';
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      });

      expect(getOptions).toHaveBeenCalledOnce();
      expect(getOptions).toHaveBeenCalledWith('alpha');

      cleanup();
    },
  );

  it('reschedules an escaped debounced search on refocus and cancels on unmount', async () => {
    vi.useFakeTimers();
    const getOptions = vi.fn((query: string) => [{ id: query, label: query + ' span' }]);
    const { root, cleanup } = renderWidget({
      minQueryLength: 1,
      searchDebounceMs: 150,
      getOptions,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'escape';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      vi.advanceTimersByTime(150);
    });

    expect(getOptions).not.toHaveBeenCalled();

    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getOptions).toHaveBeenCalledOnce();
    expect(getOptions).toHaveBeenCalledWith('escape');

    await act(async () => {
      input.value = 'unmount';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    cleanup();
    await act(async () => {
      vi.advanceTimersByTime(150);
    });

    expect(getOptions).toHaveBeenCalledOnce();
  });

  it('disables retained same-query options while a replacement provider is debouncing', async () => {
    vi.useFakeTimers();
    const onSelectOption = vi.fn();
    const initialGetOptions = vi.fn(() => [{ id: 'alpha', label: 'Old alpha' }]);
    const replacementGetOptions = vi.fn(() => [{ id: 'alpha', label: 'New alpha' }]);
    const { root, widget, cleanup } = renderWidget({
      minQueryLength: 1,
      getOptions: initialGetOptions,
      onSelectOption,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'alpha';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(root.querySelectorAll('button[role="option"]')).toHaveLength(1);

    await act(async () => {
      widget.setProps({
        getOptions: replacementGetOptions,
        searchDebounceMs: 150,
      });
      widget.onRenderHTML(root);
    });

    const staleOption = root.querySelector<HTMLButtonElement>('button[role="option"]');
    expect(staleOption?.textContent).toContain('Old alpha');
    expect(staleOption?.disabled).toBe(true);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      staleOption?.click();
    });
    expect(onSelectOption).not.toHaveBeenCalled();
    expect(replacementGetOptions).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(replacementGetOptions).toHaveBeenCalledWith('alpha');
    const replacementOption = root.querySelector<HTMLButtonElement>('button[role="option"]');
    expect(replacementOption?.textContent).toContain('New alpha');
    expect(replacementOption?.disabled).toBe(false);

    cleanup();
  });

  it('closes an open result dropdown before hiding the widget on Escape', async () => {
    const { root, cleanup } = renderWidget({
      minQueryLength: 0,
      showAnchorButton: true,
      getOptions: () => [
        {
          id: 'alpha',
          label: 'Alpha span',
          description: 'First result',
        },
      ],
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(root.querySelector('[data-omni-box-dropdown="true"]')).not.toBeNull();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(root.querySelector('[data-omni-box-dropdown="true"]')).toBeNull();
    expect(root.querySelector('[data-omni-box-controls="true"]')).not.toBeNull();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(root.querySelector('[data-omni-box-controls="true"]')).toBeNull();

    cleanup();
  });

  it('keeps an externally anchored search visible when Escape is pressed', async () => {
    const anchorElement = document.createElement('div');
    const { root, cleanup } = renderWidget({
      anchorElement,
      minQueryLength: 0,
      getOptions: () => [{ id: 'alpha', label: 'Alpha span' }],
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(root.querySelector('[data-omni-box-dropdown="true"]')).not.toBeNull();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(root.querySelector('[data-omni-box-dropdown="true"]')).toBeNull();
    expect(root.querySelector('[data-omni-box-controls="true"]')).not.toBeNull();
    expect(document.activeElement).not.toBe(input);

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(root.querySelector('[data-omni-box-controls="true"]')).not.toBeNull();

    cleanup();
  });

  it('can remember selected query strings and select them from recent searches', async () => {
    const { root, cleanup } = renderWidget({
      closeOnSelect: false,
      rememberQueries: true,
      queryHistoryStorageKey: 'omnibox-widget-test-history',
      getOptions: () => [
        {
          id: 'alpha',
          label: 'Alpha span',
          description: 'First result',
        },
      ],
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      input.value = 'alpha query';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    const firstResult = root.querySelector('button[role="option"]') as HTMLButtonElement;
    await act(async () => {
      firstResult.click();
    });

    expect(window.localStorage.getItem('omnibox-widget-test-history')).toBe('["alpha query"]');

    await act(async () => {
      input.value = '';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });

    const historyButton = root.querySelector(
      'button[aria-label="Recent searches"]',
    ) as HTMLButtonElement;
    expect(historyButton.querySelector('svg.lucide-history')).not.toBeNull();
    await act(async () => {
      historyButton.click();
    });

    const historyOption = root.querySelector('button[role="option"]') as HTMLButtonElement;
    expect(historyOption.textContent).toContain('alpha query');

    await act(async () => {
      historyOption.click();
    });

    expect(input.value).toBe('alpha query');

    cleanup();
  });

  it('delegates non-command queries to the caller option provider', async () => {
    const commandManager = new CommandManager();
    const getOptions = vi.fn(() => [
      {
        id: 'alpha',
        label: 'Alpha span',
      },
    ]);
    const { root, cleanup } = renderWidget({
      commandManager,
      minQueryLength: 0,
      getOptions,
    });
    await act(async () => {});

    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = 'alpha';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(getOptions).toHaveBeenCalledWith('alpha');
    expect(root.querySelector('button[role="option"]')?.textContent).toContain('Alpha span');

    cleanup();
  });

  it('lists enabled no-argument commands when the command prefix is typed', async () => {
    const commandManager = new CommandManager();
    commandManager.registerCommand({
      id: 'trace.toggleOverview',
      label: 'Toggle overview',
      description: 'Show or hide the overview panel',
      do: vi.fn(),
    });
    commandManager.registerCommand({
      id: 'trace.toggleSidePanel',
      label: 'Toggle side panel',
      exposure: 'all',
      do: vi.fn(),
    });
    commandManager.registerCommand({
      id: 'trace.panLeft',
      label: 'Pan left',
      exposure: 'automation',
      do: vi.fn(),
    });
    commandManager.registerCommand({
      id: 'trace.openSpan',
      label: 'Open span',
      argsSchema: {
        safeParse: () => ({ success: true, data: {} }),
      },
      do: vi.fn(),
    });
    commandManager.registerCommand({
      id: 'trace.disabled',
      label: 'Disabled command',
      isEnabled: () => false,
      do: vi.fn(),
    });
    const getOptions = vi.fn(() => []);
    const { root, cleanup } = renderWidget({
      commandManager,
      minQueryLength: 0,
      getOptions,
    });
    await act(async () => {});

    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = '>toggle';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    const optionText = Array.from(root.querySelectorAll('button[role="option"]')).map(
      (option) => option.textContent,
    );
    expect(getOptions).not.toHaveBeenCalledWith('>toggle');
    expect(optionText).toEqual([
      expect.stringContaining('Toggle overview'),
      expect.stringContaining('Toggle side panel'),
    ]);
    expect(optionText.join(' ')).not.toContain('Pan left');
    expect(optionText.join(' ')).not.toContain('Open span');
    expect(optionText.join(' ')).not.toContain('Disabled command');

    cleanup();
  });

  it('does not debounce command suggestions', async () => {
    const commandManager = new CommandManager();
    commandManager.registerCommand({
      id: 'trace.toggleOverview',
      label: 'Toggle overview',
      do: vi.fn(),
    });
    const getOptions = vi.fn(() => []);
    const { root, cleanup } = renderWidget({
      commandManager,
      minQueryLength: 1,
      searchDebounceMs: 150,
      getOptions,
    });

    await act(async () => {});
    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = '>toggle';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(getOptions).not.toHaveBeenCalled();
    expect(root.querySelector('button[role="option"]')?.textContent).toContain('Toggle overview');

    cleanup();
  });

  it('executes command options without calling caller search callbacks', async () => {
    const commandManager = new CommandManager();
    const doCommand = vi.fn();
    commandManager.registerCommand({
      id: 'trace.toggleSidePanel',
      label: 'Toggle side panel',
      do: doCommand,
    });
    const onSelectOption = vi.fn();
    const onNavigateOption = vi.fn();
    const { root, widget, cleanup } = renderWidget({
      commandManager,
      focusAfterSelect: 'deck',
      minQueryLength: 0,
      onSelectOption,
      onNavigateOption,
    });
    const canvas = document.createElement('canvas');
    canvas.tabIndex = -1;
    document.body.appendChild(canvas);
    Object.defineProperty(widget, 'deck', { configurable: true, value: { canvas } });
    await act(async () => {});

    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = '>';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    await act(async () => {
      root.querySelector<HTMLButtonElement>('button[role="option"]')?.click();
    });

    expect(doCommand).toHaveBeenCalledOnce();
    expect(onSelectOption).not.toHaveBeenCalled();
    expect(onNavigateOption).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(canvas);
    expect(canvas.tabIndex).toBe(-1);
    expect(toastManager.getToasts()).toEqual([
      expect.objectContaining({
        type: 'info',
        title: 'Command succeeded',
        message: 'Toggle side panel',
        key: 'omnibox-command:trace.toggleSidePanel',
      }),
    ]);

    cleanup();
    canvas.remove();
  });

  it('toasts command failures', async () => {
    const commandManager = new CommandManager();
    commandManager.registerCommand({
      id: 'trace.failCommand',
      label: 'Fail command',
      do: () => new Error('Unable to run command'),
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { root, cleanup } = renderWidget({
      commandManager,
      minQueryLength: 0,
    });
    await act(async () => {});

    const input = root.querySelector('input[aria-label="OmniBox"]') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.value = '>fail';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    await act(async () => {
      root.querySelector<HTMLButtonElement>('button[role="option"]')?.click();
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    expect(toastManager.getToasts()).toEqual([
      expect.objectContaining({
        type: 'error',
        title: 'Command failed',
        message: 'Fail command: Unable to run command',
        key: 'omnibox-command:trace.failCommand',
      }),
    ]);
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to execute omnibox command: trace.failCommand',
      expect.any(Error),
    );
    consoleError.mockRestore();

    cleanup();
  });
});

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTraceSavedTrackArrangement } from '../../../trace';
import { TraceTrackArrangementPresetSelect } from './trace-track-arrangement-preset-select';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const ARRANGEMENTS = [
  createTraceSavedTrackArrangement({
    id: 'all',
    label: 'All tracks',
    arrangement: { trackOrder: ['group', 'child'], hiddenTrackIds: [], collapsedTrackIds: [] },
  }),
  createTraceSavedTrackArrangement({
    id: 'collapsed',
    label: 'Collapsed groups',
    arrangement: {
      trackOrder: ['group', 'child'],
      hiddenTrackIds: [],
      collapsedTrackIds: ['group'],
    },
  }),
];

describe('TraceTrackArrangementPresetSelect', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('renders controlled saved arrangements and publishes the selected document', () => {
    const onApplyArrangement = vi.fn();
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => {
      root.render(
        <TraceTrackArrangementPresetSelect
          arrangements={ARRANGEMENTS}
          activeArrangementId="all"
          onApplyArrangement={onApplyArrangement}
        />,
      );
    });
    const select = container.querySelector<HTMLSelectElement>('select');

    expect(select?.value).toBe('all');
    act(() => {
      if (select) {
        select.value = 'collapsed';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    expect(onApplyArrangement).toHaveBeenCalledWith(ARRANGEMENTS[1]);

    act(() => root.unmount());
  });

  it('shows custom state when no saved arrangement is active', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => {
      root.render(
        <TraceTrackArrangementPresetSelect
          arrangements={ARRANGEMENTS}
          onApplyArrangement={() => undefined}
        />,
      );
    });

    expect(container.querySelector<HTMLSelectElement>('select')?.value).toBe('');
    expect(container.textContent).toContain('Custom arrangement');
    act(() => root.unmount());
  });
});

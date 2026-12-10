import { useCallback, useEffect, useMemo, useState } from 'react';

import { commandManager } from '../../../../../panels/lib/commands/command-manager';
import { TimeMeasureWidget } from '../../../../../widgets/widgets/time-measure-widget';
import { buildDeckLayersForTimeMeasure } from '../../../../layers/layers/deck-layers';

import type {
  TimeMeasureRange,
  TimeMeasureSelectionState,
} from '../../../../../widgets/widgets/time-measure-widget';
import type { WidgetPlacement } from '@deck.gl/core';

/** Creates the traces.gl time-measure widget, overlay layers, and active interaction mode state. */
export function useTimeMeasure(
  minTimeMs: number,
  onTimeRangeSelectionChange: (
    timeRange: {
      startTimeMs: number;
      endTimeMs: number;
    } | null,
  ) => void,
  placement?: WidgetPlacement,
  fontFamily?: string,
  enabled = true,
  boundaryColor?: readonly [number, number, number, number],
  labelColor?: readonly [number, number, number, number],
  labelBackgroundColor?: readonly [number, number, number, number],
) {
  const [timeMeasureSelection, setTimeMeasureSelection] = useState<TimeMeasureSelectionState>(
    () => ({
      phase: 'idle',
      cursorTimeMs: null,
      draftStartTimeMs: null,
      range: null,
      hoveredBoundary: null,
      adjustingBoundary: null,
    }),
  );
  const timeMeasureRange = timeMeasureSelection.range;
  const [interactionMode, setInteractionMode] = useState<null | 'measure-time'>(null);

  const handleTimeMeasureSelectionChange = useCallback((selection: TimeMeasureSelectionState) => {
    setTimeMeasureSelection(selection);
  }, []);

  const handleTimeMeasureRangeChange = useCallback(
    (range: TimeMeasureRange | null) => {
      setTimeMeasureSelection((previous) => ({
        ...previous,
        range,
        phase: range ? 'selected' : previous.phase,
      }));
      const adjustedTimeRange = range
        ? { startTimeMs: range.startTimeMs + minTimeMs, endTimeMs: range.endTimeMs + minTimeMs }
        : null;
      onTimeRangeSelectionChange(adjustedTimeRange);
    },
    [minTimeMs, onTimeRangeSelectionChange],
  );

  // Reset measurement coordinates when the trace origin or host callback changes.
  useEffect(() => {
    handleTimeMeasureRangeChange(null);
  }, [handleTimeMeasureRangeChange]);

  // Disabling default widgets ends measurement mode and clears its host-owned range.
  useEffect(() => {
    if (enabled) {
      return;
    }
    setInteractionMode(null);
    handleTimeMeasureRangeChange(null);
  }, [enabled, handleTimeMeasureRangeChange]);

  const handleTimeMeasureActivate = useCallback(() => {
    setInteractionMode('measure-time');
  }, []);

  const handleTimeMeasureDeactivate = useCallback(() => {
    setInteractionMode(null);
  }, []);

  const timeMeasureWidget = useMemo(() => {
    if (!enabled) {
      return null;
    }
    return new TimeMeasureWidget({
      viewId: null,
      eventViewId: ['main', 'header', 'legend'],
      projectionViewId: 'main',
      placement,
      onActivate: handleTimeMeasureActivate,
      onDeactivate: handleTimeMeasureDeactivate,
      onSelectionChange: handleTimeMeasureSelectionChange,
      onRangeChange: handleTimeMeasureRangeChange,
    });
  }, [
    enabled,
    handleTimeMeasureActivate,
    handleTimeMeasureDeactivate,
    handleTimeMeasureRangeChange,
    handleTimeMeasureSelectionChange,
    placement,
  ]);

  // Register the current widget command and unregister it when replaced or unmounted.
  useEffect(() => {
    if (!timeMeasureWidget) {
      return;
    }
    return commandManager.registerCommand({
      id: timeMeasureWidget.commandId,
      label: 'Measure time',
      description: 'Toggles the trace time-measure interaction mode.',
      do: () => TimeMeasureWidget.performAction({ widget: timeMeasureWidget }),
    });
  }, [timeMeasureWidget]);

  const timeMeasureLayers = useMemo(() => {
    if (!enabled) {
      return [];
    }
    return buildDeckLayersForTimeMeasure({
      timeMeasureRange,
      timeMeasureSelection,
      fontFamily,
      boundaryColor,
      previewBoundaryColor: boundaryColor,
      labelColor,
      labelBackgroundColor,
    });
  }, [
    enabled,
    fontFamily,
    boundaryColor,
    labelColor,
    labelBackgroundColor,
    timeMeasureRange,
    timeMeasureSelection,
  ]);

  return {
    timeMeasureLayers,
    timeMeasureWidget,
    interactionMode,
  };
}

import type { DragEvent, HTMLAttributes, KeyboardEvent } from 'react';

/** Controlled properties for an accessible trace-track drag handle. */
export type TraceTrackDragHandleProps = {
  /** Stable track identity transferred by browser drag events. */
  readonly trackId: string;
  /** Human-readable track name used in accessible interaction labels. */
  readonly trackLabel: string;
  /** Whether this track is unavailable for timeline reordering. */
  readonly disabled?: boolean;
  /** Moves this track one visible position toward the top of the timeline. */
  readonly onMoveUp: () => void;
  /** Moves this track one visible position toward the bottom of the timeline. */
  readonly onMoveDown: () => void;
  /** Publishes the active source track so hosts can display live drag feedback. */
  readonly onDragStateChange?: (trackId: string | null) => void;
};

/** Controlled properties for native trace-track drop targets. */
export type TraceTrackDropHandlerOptions = {
  /** Stable identity of the row that receives the dropped track. */
  readonly targetTrackId: string;
  /** Whether the target currently represents a reorderable timeline track. */
  readonly disabled?: boolean;
  /** Applies the source-to-target visual track move. */
  readonly onMove: (sourceTrackId: string, targetTrackId: string) => void;
  /** Publishes the hovered insertion target without reordering the underlying trace. */
  readonly onDropTargetChange?: (trackId: string | null) => void;
};

/** Browser drag payload shared by generic trace track handles and drop targets. */
const TRACE_TRACK_DRAG_DATA_TYPE = 'application/x-tracevis-track';

/** Accessible, dependency-free drag handle for one reorderable trace track. */
export function TraceTrackDragHandle({
  trackId,
  trackLabel,
  disabled = false,
  onMoveUp,
  onMoveDown,
  onDragStateChange,
}: TraceTrackDragHandleProps) {
  /** Transfers only one stable track identity into the native browser drag operation. */
  function handleDragStart(event: DragEvent<HTMLButtonElement>): void {
    if (disabled) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(TRACE_TRACK_DRAG_DATA_TYPE, trackId);
    event.dataTransfer.setData('text/plain', trackId);
    onDragStateChange?.(trackId);
  }

  /** Provides keyboard reordering without requiring a mouse or third-party drag manager. */
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      onMoveUp();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      onMoveDown();
    }
  }

  return (
    <button
      type="button"
      draggable={!disabled}
      disabled={disabled}
      aria-label={`Reorder ${trackLabel}; use the up and down arrow keys`}
      title="Drag to reorder, or focus and press the up or down arrow key"
      className="tracevis-track-manager__control inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-sm text-sm focus-visible:outline-none focus-visible:ring-2 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
      onDragStart={handleDragStart}
      onDragEnd={() => onDragStateChange?.(null)}
      onKeyDown={handleKeyDown}
    >
      <span aria-hidden="true">⠿</span>
    </button>
  );
}

/** Creates lightweight native drop handlers for any reorderable trace-track row. */
export function buildTraceTrackDropHandlers<TElement extends HTMLElement = HTMLElement>(
  params: TraceTrackDropHandlerOptions,
): Pick<HTMLAttributes<TElement>, 'onDragEnter' | 'onDragLeave' | 'onDragOver' | 'onDrop'> {
  if (params.disabled) {
    return {};
  }
  return {
    onDragEnter: (event) => {
      event.preventDefault();
      params.onDropTargetChange?.(params.targetTrackId);
    },
    onDragLeave: (event) => {
      if (
        event.relatedTarget instanceof Node &&
        event.currentTarget.contains(event.relatedTarget)
      ) {
        return;
      }
      params.onDropTargetChange?.(null);
    },
    onDragOver: (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      params.onDropTargetChange?.(params.targetTrackId);
    },
    onDrop: (event) => {
      event.preventDefault();
      params.onDropTargetChange?.(null);
      const sourceTrackId =
        event.dataTransfer.getData(TRACE_TRACK_DRAG_DATA_TYPE) ||
        event.dataTransfer.getData('text/plain');
      if (sourceTrackId && sourceTrackId !== params.targetTrackId) {
        params.onMove(sourceTrackId, params.targetTrackId);
      }
    },
  };
}

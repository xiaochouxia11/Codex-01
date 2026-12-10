import { useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, EyeIcon, EyeOffIcon, SearchIcon } from 'lucide-react';

import { canMoveTraceTrackSubtree, moveTraceTrackSubtree } from '../../../trace';
import { buildTraceTrackDropHandlers, TraceTrackDragHandle } from './trace-track-drag';

import type { TracePreparedTrackRow, TracePreparedTrackState } from '../../../trace';
import type { ReactNode } from 'react';

/** Controlled properties for the reusable, application-independent trace Track Manager. */
export type TraceTrackManagerProps = {
  /** Immutable, metadata-only rows and arrangement prepared by the trace engine or host. */
  readonly trackState: TracePreparedTrackState;
  /** Publishes a reordered stable-ID arrangement without changing canonical trace owners. */
  readonly onTrackOrderChange?: (trackIds: string[]) => void;
  /** Toggles one stable track identity in the host-owned visibility arrangement. */
  readonly onToggleTrackVisibility?: (trackId: string) => void;
  /** Toggles one group identity in the host-owned collapsed arrangement. */
  readonly onToggleTrackCollapse?: (trackId: string) => void;
  /** Changes visibility for every track when the host supports optional bulk actions. */
  readonly onSetAllTracksVisible?: (isVisible: boolean) => void;
  /** Optional host-owned content replacing the default metadata-only track label. */
  readonly renderTrackLabel?: (track: TracePreparedTrackRow) => ReactNode;
  /** Optional application-specific actions appended to an individual prepared row. */
  readonly renderTrackActions?: (track: TracePreparedTrackRow) => ReactNode;
  /** Accessible heading and list name for this generic track-management surface. */
  readonly title?: string;
  /** Accessible placeholder for the local presentation-only track search. */
  readonly searchPlaceholder?: string;
  /** Whether the host is still loading the metadata represented by this track state. */
  readonly isLoading?: boolean;
  /** Optional message shown while no track metadata has loaded yet. */
  readonly loadingContent?: ReactNode;
  /** Optional message shown when there are no available tracks. */
  readonly emptyContent?: ReactNode;
  /** Optional message shown when the local search matches no available tracks. */
  readonly noResultsContent?: ReactNode;
  /** Optional host-owned class name appended to the generic manager container. */
  readonly className?: string;
};

/** Renders accessible search, stable-ID ordering, and visibility for engine-prepared tracks. */
export function TraceTrackManager({
  trackState,
  onTrackOrderChange,
  onToggleTrackVisibility,
  onToggleTrackCollapse,
  onSetAllTracksVisible,
  renderTrackLabel,
  renderTrackActions,
  title = 'Tracks',
  searchPlaceholder = 'Search tracks',
  isLoading = false,
  loadingContent = 'Loading tracks…',
  emptyContent = 'No tracks available.',
  noResultsContent = 'No matching tracks.',
  className,
}: TraceTrackManagerProps) {
  const [searchText, setSearchText] = useState('');
  const [draggedTrackId, setDraggedTrackId] = useState<string | null>(null);
  const [dropTargetTrackId, setDropTargetTrackId] = useState<string | null>(null);
  const normalizedSearchText = searchText.trim().toLocaleLowerCase();
  const presentedRows = trackState.rows.filter((track) => {
    if (track.isSuppressedByAncestor || (!track.isVisible && !track.isHidden)) {
      return false;
    }
    return (
      normalizedSearchText.length === 0 ||
      track.label.toLocaleLowerCase().includes(normalizedSearchText) ||
      track.id.toLocaleLowerCase().includes(normalizedSearchText) ||
      track.type.toLocaleLowerCase().includes(normalizedSearchText)
    );
  });
  const filteredSiblingNeighborsById =
    normalizedSearchText.length === 0 ? null : buildFilteredSiblingNeighbors(presentedRows);
  const draggedTrackIndex =
    draggedTrackId == null ? -1 : trackState.arrangement.trackOrder.indexOf(draggedTrackId);
  const draggedTrack =
    draggedTrackId == null
      ? undefined
      : trackState.rows.find((track) => track.id === draggedTrackId);

  /** Publishes a controlled hierarchy order while preserving fixed parent relationships. */
  function moveTrack(sourceTrackId: string, targetTrackId: string): void {
    if (!canMoveTraceTrackSubtree(trackState.tracks, sourceTrackId, targetTrackId)) {
      return;
    }
    onTrackOrderChange?.(
      moveTraceTrackSubtree(
        trackState.tracks,
        trackState.arrangement.trackOrder,
        sourceTrackId,
        targetTrackId,
      ),
    );
  }

  /** Clears transient insertion feedback after a native track drag finishes. */
  function handleDragStateChange(trackId: string | null): void {
    setDraggedTrackId(trackId);
    if (trackId === null) {
      setDropTargetTrackId(null);
    }
  }

  if (trackState.rows.length === 0) {
    return (
      <div className={className} role="status">
        {isLoading ? loadingContent : emptyContent}
      </div>
    );
  }

  return (
    <section
      aria-label={title}
      className={
        className
          ? `tracevis-track-manager space-y-2 ${className}`
          : 'tracevis-track-manager space-y-2'
      }
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h3 className="truncate text-xs font-semibold">{title}</h3>
        {onSetAllTracksVisible ? (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => onSetAllTracksVisible(true)}
              className="tracevis-track-manager__control rounded-sm px-1.5 py-0.5 text-xs focus-visible:outline-none focus-visible:ring-2"
            >
              Show all
            </button>
            <button
              type="button"
              onClick={() => onSetAllTracksVisible(false)}
              className="tracevis-track-manager__control rounded-sm px-1.5 py-0.5 text-xs focus-visible:outline-none focus-visible:ring-2"
            >
              Hide all
            </button>
          </div>
        ) : null}
      </div>
      <label className="relative block">
        <span className="sr-only">{searchPlaceholder}</span>
        <SearchIcon
          aria-hidden="true"
          className="tracevis-track-manager__muted pointer-events-none absolute left-2 top-2 h-3.5 w-3.5"
        />
        <input
          type="search"
          aria-label={searchPlaceholder}
          placeholder={searchPlaceholder}
          value={searchText}
          onChange={(event) => setSearchText(event.currentTarget.value)}
          className="tracevis-track-manager__input h-8 w-full rounded-md border pl-7 pr-2 text-xs focus-visible:outline-none focus-visible:ring-2"
        />
      </label>
      <div className="tracevis-track-manager__muted text-xs" role="status">
        {presentedRows.length.toLocaleString()} of {trackState.rows.length.toLocaleString()}{' '}
        {trackState.rows.length === 1 ? 'track' : 'tracks'}
      </div>
      {presentedRows.length === 0 ? (
        <div className="tracevis-track-manager__muted text-xs" role="status">
          {noResultsContent}
        </div>
      ) : (
        <ul aria-label={`${title} track list`} className="space-y-1">
          {presentedRows.map((track) => {
            const filteredSiblingNeighbors = filteredSiblingNeighborsById?.get(track.id);
            const previousSiblingId =
              filteredSiblingNeighborsById === null
                ? track.previousSiblingId
                : filteredSiblingNeighbors?.previousId;
            const nextSiblingId =
              filteredSiblingNeighborsById === null
                ? track.nextSiblingId
                : filteredSiblingNeighbors?.nextId;
            const isReorderable =
              onTrackOrderChange != null &&
              (previousSiblingId !== undefined || nextSiblingId !== undefined);
            const isDragSource = draggedTrackId === track.id;
            const isCompatibleDropTarget =
              draggedTrack != null && (draggedTrack.parentId ?? null) === (track.parentId ?? null);
            const isDropTarget =
              draggedTrackId !== null &&
              !isDragSource &&
              isCompatibleDropTarget &&
              dropTargetTrackId === track.id;
            const dropPosition = isDropTarget
              ? draggedTrackIndex < trackState.arrangement.trackOrder.indexOf(track.id)
                ? 'after'
                : 'before'
              : undefined;
            return (
              <li
                key={track.id}
                data-track-id={track.id}
                data-track-depth={track.depth}
                data-drag-state={isDragSource ? 'source' : isDropTarget ? 'target' : undefined}
                data-drop-position={dropPosition}
                className={`tracevis-track-manager__row flex min-w-0 items-center gap-1 rounded-sm border px-1 py-0.5 transition-[background-color,border-color,opacity] duration-150 ${
                  isDragSource
                    ? 'opacity-45'
                    : isDropTarget
                      ? dropPosition === 'before'
                        ? 'border-t-2'
                        : 'border-b-2'
                      : track.isHidden
                        ? 'opacity-55'
                        : ''
                }`}
                {...buildTraceTrackDropHandlers<HTMLLIElement>({
                  targetTrackId: track.id,
                  disabled:
                    !isReorderable ||
                    isDragSource ||
                    (draggedTrackId !== null && !isCompatibleDropTarget),
                  onMove: moveTrack,
                  onDropTargetChange: setDropTargetTrackId,
                })}
              >
                <TraceTrackDragHandle
                  trackId={track.id}
                  trackLabel={track.label}
                  disabled={!isReorderable}
                  onDragStateChange={handleDragStateChange}
                  onMoveUp={() => {
                    if (previousSiblingId) {
                      moveTrack(track.id, previousSiblingId);
                    }
                  }}
                  onMoveDown={() => {
                    if (nextSiblingId) {
                      moveTrack(track.id, nextSiblingId);
                    }
                  }}
                />
                <span
                  className={`min-w-0 flex-1 truncate text-xs ${
                    track.kind === 'group' ? 'font-semibold' : ''
                  } ${track.isHidden ? 'line-through' : ''}`}
                  style={
                    track.depth > 0 ? { paddingInlineStart: `${track.depth * 0.75}rem` } : undefined
                  }
                  title={track.label}
                >
                  {renderTrackLabel ? renderTrackLabel(track) : track.label}
                </span>
                {renderTrackActions?.(track)}
                {onToggleTrackCollapse && track.kind === 'group' && track.childCount > 0 ? (
                  <button
                    type="button"
                    aria-label={`${track.isCollapsed ? 'Expand' : 'Collapse'} ${track.label}`}
                    aria-expanded={!track.isCollapsed}
                    onClick={() => onToggleTrackCollapse(track.id)}
                    className="tracevis-track-manager__control inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2"
                  >
                    {track.isCollapsed ? (
                      <ChevronRightIcon aria-hidden="true" className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDownIcon aria-hidden="true" className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : null}
                {onToggleTrackVisibility ? (
                  <button
                    type="button"
                    aria-label={`${track.isHidden ? 'Show' : 'Hide'} ${track.label}`}
                    aria-pressed={!track.isHidden}
                    onClick={() => onToggleTrackVisibility(track.id)}
                    className="tracevis-track-manager__control inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2"
                  >
                    {track.isHidden ? (
                      <EyeOffIcon aria-hidden="true" className="h-3.5 w-3.5" />
                    ) : (
                      <EyeIcon aria-hidden="true" className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Builds search-local sibling neighbors while omitting filtered-out tracks. */
function buildFilteredSiblingNeighbors(
  presentedRows: readonly TracePreparedTrackRow[],
): ReadonlyMap<string, { readonly previousId?: string; readonly nextId?: string }> {
  const siblingIdsByParentId = new Map<string | null, string[]>();
  for (const track of presentedRows) {
    const parentId = track.parentId ?? null;
    const siblingIds = siblingIdsByParentId.get(parentId);
    if (siblingIds) {
      siblingIds.push(track.id);
    } else {
      siblingIdsByParentId.set(parentId, [track.id]);
    }
  }
  const siblingNeighborsById = new Map<
    string,
    { readonly previousId?: string; readonly nextId?: string }
  >();
  for (const siblingIds of siblingIdsByParentId.values()) {
    for (const [siblingIndex, trackId] of siblingIds.entries()) {
      siblingNeighborsById.set(trackId, {
        previousId: siblingIds[siblingIndex - 1],
        nextId: siblingIds[siblingIndex + 1],
      });
    }
  }
  return siblingNeighborsById;
}

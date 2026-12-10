import type { TraceSavedTrackArrangementV1 } from '../../../trace';

/** Controlled properties for selecting host-defined portable track arrangements. */
export type TraceTrackArrangementPresetSelectProps = {
  /** Named arrangements available to the current trace-viewer host. */
  readonly arrangements: readonly TraceSavedTrackArrangementV1[];
  /** Stable identity of the arrangement that exactly matches current state, or null. */
  readonly activeArrangementId?: string | null;
  /** Publishes the complete selected arrangement document to the host. */
  readonly onApplyArrangement: (arrangement: TraceSavedTrackArrangementV1) => void;
  /** Accessible visible field label. */
  readonly label?: string;
  /** Label shown when current state no longer matches a named arrangement. */
  readonly customArrangementLabel?: string;
  /** Optional host-owned class name appended to the field container. */
  readonly className?: string;
};

/** Renders a themeable selector for host-owned presets or previously saved arrangements. */
export function TraceTrackArrangementPresetSelect({
  arrangements,
  activeArrangementId = null,
  onApplyArrangement,
  label = 'Arrangement',
  customArrangementLabel = 'Custom arrangement',
  className,
}: TraceTrackArrangementPresetSelectProps) {
  const selectedArrangement = arrangements.find(
    (arrangement) => arrangement.id === activeArrangementId,
  );
  return (
    <label className={className ? `block space-y-1 ${className}` : 'block space-y-1'}>
      <span className="tracevis-track-manager__muted block text-xs font-medium">{label}</span>
      <select
        aria-label={label}
        value={selectedArrangement?.id ?? ''}
        onChange={(event) => {
          const arrangement = arrangements.find(
            (candidate) => candidate.id === event.currentTarget.value,
          );
          if (arrangement) {
            onApplyArrangement(arrangement);
          }
        }}
        className="tracevis-track-manager__input h-8 w-full rounded-md border px-2 text-xs focus-visible:outline-none focus-visible:ring-2"
      >
        <option value="" disabled>
          {customArrangementLabel}
        </option>
        {arrangements.map((arrangement) => (
          <option key={arrangement.id} value={arrangement.id}>
            {arrangement.label}
          </option>
        ))}
      </select>
    </label>
  );
}

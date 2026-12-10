import { TraceLabels } from '../../../../trace';
import { PrettyTable } from '../components/pretty-table';
import { TraceOwnerHoverStats } from './trace-owner-hover-stats';

import type { TracePreparedOwnerHoverStats, TraceProcessInfo } from '../../../../trace';
import type { ReactNode } from 'react';

/** Generic process metadata and caller-prepared presentation for one process card. */
export type TraceProcessCardProps = {
  /** Stable trace process id for the selected rank/process. */
  processId: string;
  /** Numeric process rank when available from trace metadata. */
  rankNum: number;
  /** Display name for the selected rank/process. */
  processName?: string;
  /** Optional app-provided metadata for the selected trace process. */
  processInfo?: TraceProcessInfo;
  /** Optional caller-normalized node name, independent of fields in processInfo. */
  nodeName?: string;
  /** Optional caller-prepared badges or other compact metadata below the process heading. */
  headerMetadata?: ReactNode;
  /** Labels used to adapt rank/process/thread naming in the card. */
  labels?: TraceLabels;
  /** Optional engine-prepared lane, span, component, and longest-span statistics. */
  ownerHoverStats?: TracePreparedOwnerHoverStats;
  /** Optional callback invoked when the explicitly supplied node name is clicked. */
  onOpenNode?: (processId: string, processInfo?: TraceProcessInfo) => void;
};

/** Renders process metadata and optional engine-prepared legend hover statistics. */
export function TraceProcessCard({
  processId,
  rankNum,
  processName,
  processInfo,
  nodeName,
  headerMetadata,
  labels,
  ownerHoverStats,
  onOpenNode,
}: TraceProcessCardProps) {
  const processLabel = labels?.processLabel?.trim() || 'Process';
  const processLabelUpper = processLabel.toUpperCase();
  const displayRankName = processName?.trim() ? processName : processId;
  const showRankNameBadge = displayRankName !== String(rankNum);

  const infoEntries = Object.entries(processInfo ?? {})
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => [key, String(value)]);
  const rows = infoEntries.reduce<(string | number)[][]>((acc, entry, index) => {
    if (index % 2 === 0) {
      acc.push([...entry]);
    } else {
      acc[acc.length - 1].push(...entry);
    }
    return acc;
  }, []);
  if (rows.length > 0 && rows[rows.length - 1].length === 2) {
    rows[rows.length - 1].push('', '');
  }

  return (
    <div className="px-3 py-2 space-y-2 min-w-[400px] max-w-[500px] bg-muted-background text-foreground text-narrow">
      <div className="flex flex-wrap items-center gap-1 text-xs font-bold">
        <div>
          {processLabelUpper} {rankNum}
        </div>
        {showRankNameBadge && <span className="inline-block truncate">/ {displayRankName}</span>}
        {nodeName && (
          <div>
            / NODE{' '}
            {onOpenNode ? (
              <button
                type="button"
                className="font-bold underline underline-offset-2"
                onClick={() => onOpenNode(processId, processInfo)}
              >
                {nodeName}
              </button>
            ) : (
              nodeName
            )}
          </div>
        )}
      </div>
      {headerMetadata != null && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {headerMetadata}
        </div>
      )}
      {ownerHoverStats && <TraceOwnerHoverStats stats={ownerHoverStats} />}
      <PrettyTable rows={rows} />
    </div>
  );
}

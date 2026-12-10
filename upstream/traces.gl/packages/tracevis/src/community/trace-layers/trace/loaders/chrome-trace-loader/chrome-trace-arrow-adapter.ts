import { parseChromeTraceArrowSchemaMetadata } from './chrome-trace-arrow-parser';

import type {
  ChromeTraceEventArrowRecordBatch,
  ChromeTraceEventArrowTable,
} from './chrome-trace-arrow-schema';
import type { ChromeTraceEventPhase, ChromeTraceEventSchema } from './chrome-trace-schema';

/**
 * One Arrow-backed Chrome trace source item accepted by the streaming helpers.
 */
export type ChromeTraceArrowSourceItem =
  ChromeTraceEventArrowRecordBatch | ChromeTraceEventArrowTable;

/**
 * Decodes Arrow-backed Chrome trace rows back into logical event objects.
 */
export function decodeChromeTraceArrowSource(
  source: ChromeTraceArrowSourceItem,
): ChromeTraceEventSchema[] {
  const events: ChromeTraceEventSchema[] = [];
  const columns = {
    name: source.getChild('name'),
    ph: source.getChild('ph'),
    ts: source.getChild('ts'),
    pid: source.getChild('pid'),
    tid: source.getChild('tid'),
    cat: source.getChild('cat'),
    dur: source.getChild('dur'),
    tdur: source.getChild('tdur'),
    tts: source.getChild('tts'),
    id: source.getChild('id'),
    bind_id: source.getChild('bind_id'),
    scope: source.getChild('scope'),
    args: source.getChild('args'),
    extraJson: source.getChild('extraJson'),
  };

  for (let rowIndex = 0; rowIndex < source.numRows; rowIndex += 1) {
    const phase = getRequiredChromeTraceString(columns.ph?.get(rowIndex)) as ChromeTraceEventPhase;
    const extra = parseChromeTraceArrowJson(columns.extraJson?.get(rowIndex)) as
      Record<string, unknown> | undefined;
    const event: ChromeTraceEventSchema = {
      name: getRequiredChromeTraceString(columns.name?.get(rowIndex)),
      ph: phase,
      pid: restoreChromeTraceIdLike(
        getOptionalChromeTraceString(columns.pid?.get(rowIndex)),
        extra?.pid,
      ),
      tid: restoreChromeTraceIdLike(
        getOptionalChromeTraceString(columns.tid?.get(rowIndex)),
        extra?.tid,
      ),
    };

    assignOptionalChromeTraceNumber(
      event,
      'ts',
      getOptionalChromeTraceNumber(columns.ts?.get(rowIndex)),
    );
    assignOptionalChromeTraceString(
      event,
      'cat',
      getOptionalChromeTraceString(columns.cat?.get(rowIndex)),
    );
    assignOptionalChromeTraceNumber(
      event,
      'dur',
      getOptionalChromeTraceNumber(columns.dur?.get(rowIndex)),
    );
    assignOptionalChromeTraceNumber(
      event,
      'tdur',
      getOptionalChromeTraceNumber(columns.tdur?.get(rowIndex)),
    );
    assignOptionalChromeTraceNumber(
      event,
      'tts',
      getOptionalChromeTraceNumber(columns.tts?.get(rowIndex)),
    );

    const idValue = restoreOptionalChromeTraceIdLike(
      getOptionalChromeTraceString(columns.id?.get(rowIndex)),
      extra?.id,
    );
    if (idValue !== undefined) {
      event.id = idValue;
    }

    const bindIdValue = restoreOptionalChromeTraceIdLike(
      getOptionalChromeTraceString(columns.bind_id?.get(rowIndex)),
      extra?.bind_id,
    );
    if (bindIdValue !== undefined) {
      event.bind_id = bindIdValue;
    }

    const scopeValue = getOptionalChromeTraceString(columns.scope?.get(rowIndex));
    if (scopeValue) {
      if (phase === 'b' || phase === 'e' || phase === 'n') {
        event.s = scopeValue as 'g' | 'p' | 't';
      } else {
        event.scope = scopeValue as 'g' | 'p' | 't';
      }
    }

    const argsValue = parseChromeTraceArrowJson(columns.args?.get(rowIndex));
    if (argsValue != null) {
      event.args = argsValue as Record<string, unknown>;
    }

    if (extra) {
      Object.assign(event, extra);
    }

    events.push(event);
  }

  return events;
}

/**
 * Reads Chrome trace top-level metadata from one Arrow source item.
 */
export function readChromeTraceArrowSourceMetadata(source: ChromeTraceArrowSourceItem): {
  /** Optional top-level display time unit stored on the Arrow schema. */
  displayTimeUnit?: string;
  /** Optional top-level metadata object stored on the Arrow schema. */
  metadata?: Record<string, unknown>;
} {
  return parseChromeTraceArrowSchemaMetadata(source.schema.metadata);
}

/**
 * Reads one required string value from a decoded Arrow row.
 */
function getRequiredChromeTraceString(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Chrome trace Arrow rows are missing required string data.');
  }

  return value;
}

/**
 * Reads one optional string from a decoded Arrow row.
 */
function getOptionalChromeTraceString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Reads one optional number from a decoded Arrow row.
 */
function getOptionalChromeTraceNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

/**
 * Restores one required string-or-number id-like value from Arrow and passthrough JSON.
 */
function restoreChromeTraceIdLike(
  normalizedValue: string | undefined,
  extraValue: unknown,
): string | number {
  if (typeof extraValue === 'number' || typeof extraValue === 'string') {
    return extraValue;
  }

  if (normalizedValue == null) {
    throw new Error('Chrome trace Arrow rows must include pid/tid values.');
  }

  return normalizedValue;
}

/**
 * Restores one optional string-or-number id-like value from Arrow and passthrough JSON.
 */
function restoreOptionalChromeTraceIdLike(
  normalizedValue: string | undefined,
  extraValue: unknown,
): string | number | undefined {
  if (typeof extraValue === 'number' || typeof extraValue === 'string') {
    return extraValue;
  }

  return normalizedValue;
}

/**
 * Assigns one optional numeric field on the target event.
 */
function assignOptionalChromeTraceNumber(
  target: Record<string, unknown>,
  key: 'ts' | 'dur' | 'tdur' | 'tts',
  value: unknown,
): void {
  if (typeof value === 'number') {
    target[key] = value;
  }
}

/**
 * Assigns one optional string field on the target event.
 */
function assignOptionalChromeTraceString(
  target: Record<string, unknown>,
  key: 'cat',
  value: string | undefined,
): void {
  if (value != null) {
    target[key] = value;
  }
}

/**
 * Parses one optional JSON string stored in Arrow columns or schema metadata.
 */
function parseChromeTraceArrowJson(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : undefined;
}

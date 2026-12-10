const RAW_BIGINT_TOKEN_PREFIX = '__trace_graph_arrow_bigint__:';
const RAW_BIGINT_TOKEN_PATTERN = new RegExp(`^${RAW_BIGINT_TOKEN_PREFIX}(-?\\d+)$`);

/**
 * Serialize a trace-graph payload into JSON while preserving bigint values as tagged strings.
 */
export function serializeArrowTraceJson(value: unknown): string {
  return JSON.stringify(toJsonSafeValue(value));
}

/**
 * Deserialize a trace-graph payload written by {@link serializeArrowTraceJson}.
 */
export function deserializeArrowTraceJson<T>(value: string | null | undefined): T | undefined {
  if (!value) {
    return undefined;
  }
  return restoreJsonSafeValue(JSON.parse(value)) as T;
}

function toJsonSafeValue(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return `${RAW_BIGINT_TOKEN_PREFIX}${value.toString()}`;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => toJsonSafeValue(entry));
  }
  if (value instanceof Map) {
    const normalizedEntries: Record<string, unknown> = {};
    for (const [key, entryValue] of value.entries()) {
      setJsonSafeObjectProperty(normalizedEntries, String(key), toJsonSafeValue(entryValue));
    }
    return normalizedEntries;
  }
  if (value instanceof Set) {
    return Array.from(value, (entry) => toJsonSafeValue(entry));
  }
  if (ArrayBuffer.isView(value)) {
    if (value instanceof DataView) {
      return value;
    }
    return Array.from(value as unknown as Iterable<unknown>, (entry) => toJsonSafeValue(entry));
  }
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const normalizedProperties: Record<string, unknown> = {};
    const propertyKeys = Object.keys(source);
    for (const key of propertyKeys) {
      setJsonSafeObjectProperty(normalizedProperties, key, source[key]);
    }
    for (const key of propertyKeys) {
      normalizedProperties[key] = toJsonSafeValue(normalizedProperties[key]);
    }
    return normalizedProperties;
  }
  return value;
}

function restoreJsonSafeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    const bigintMatch = value.match(RAW_BIGINT_TOKEN_PATTERN);
    return bigintMatch ? BigInt(bigintMatch[1]!) : value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => restoreJsonSafeValue(entry));
  }
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const restoredProperties: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      setJsonSafeObjectProperty(restoredProperties, key, restoreJsonSafeValue(source[key]));
    }
    return restoredProperties;
  }
  return value;
}

/** Writes one own enumerable JSON property without invoking the inherited prototype setter. */
function setJsonSafeObjectProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
    return;
  }
  target[key] = value;
}

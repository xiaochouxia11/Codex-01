import type { ChromeTraceEventSchema, ChromeTraceFileSchema } from './chrome-trace-schema';

/**
 * Incremental tokenizer state for one streamed Chrome trace JSON file.
 */
export type ChromeTraceFileTokenizer = {
  /** Remaining undecoded text buffer. */
  buffer: string;
  /** Whether parsing has reached the `traceEvents` array payload. */
  insideTraceEventsArray: boolean;
  /** Whether parsing has already consumed the closing `traceEvents` array bracket. */
  finishedTraceEventsArray: boolean;
  /** Whether parsing is currently inside one JSON string literal. */
  insideString: boolean;
  /** Whether the previous character escaped the current one. */
  escapingCharacter: boolean;
  /** Current object nesting depth within the trace-events array. */
  objectDepth: number;
  /** Buffer index where the current event object started, when present. */
  objectStartIndex: number | null;
  /** Next unscanned index in the retained trace-event text buffer. */
  scanIndex: number;
  /** JSON grammar state between entries in the trace-events array. */
  traceEventsArrayState: 'value-or-end' | 'value' | 'comma-or-end';
  /** Optional top-level display time unit discovered from the buffered JSON. */
  displayTimeUnit?: string;
  /** Root container shape discovered from the first non-whitespace character. */
  rootContainer: 'unknown' | 'object' | 'array';
  /** Root-object depth retained while incrementally scanning metadata after `traceEvents`. */
  rootSuffixObjectDepth: number;
  /** Array depth retained while incrementally scanning metadata after `traceEvents`. */
  rootSuffixArrayDepth: number;
  /** Whether the root-suffix scanner is currently inside a JSON string. */
  rootSuffixInsideString: boolean;
  /** Whether the preceding suffix character escaped the current string character. */
  rootSuffixEscapingCharacter: boolean;
  /** Semantic role of the current suffix string token. */
  rootSuffixStringRole: 'root-key' | 'display-unit-value' | 'other';
  /** Bounded raw contents retained for a relevant suffix string token. */
  rootSuffixStringBuffer: string;
  /** Parsing state after recognizing a root `displayTimeUnit` key. */
  rootSuffixDisplayValueState: 'none' | 'colon' | 'value';
  /** Whether the next root-level string may be an object property key. */
  rootSuffixExpectingKey: boolean;
  /** Whether the complete root JSON array or object has been consumed. */
  rootJsonComplete: boolean;
  /** Whether non-whitespace content appeared after the complete root JSON value. */
  rootJsonInvalid: boolean;
};

/**
 * Creates one incremental tokenizer for a chunked Chrome trace JSON file.
 */
export function createChromeTraceFileTokenizer(
  displayTimeUnit: string | undefined,
): ChromeTraceFileTokenizer {
  return {
    buffer: '',
    insideTraceEventsArray: false,
    finishedTraceEventsArray: false,
    insideString: false,
    escapingCharacter: false,
    objectDepth: 0,
    objectStartIndex: null,
    scanIndex: 0,
    traceEventsArrayState: 'value-or-end',
    displayTimeUnit,
    rootContainer: 'unknown',
    rootSuffixObjectDepth: 1,
    rootSuffixArrayDepth: 0,
    rootSuffixInsideString: false,
    rootSuffixEscapingCharacter: false,
    rootSuffixStringRole: 'other',
    rootSuffixStringBuffer: '',
    rootSuffixDisplayValueState: 'none',
    rootSuffixExpectingKey: false,
    rootJsonComplete: false,
    rootJsonInvalid: false,
  };
}

/**
 * Appends one text or binary chunk into the tokenizer and returns any complete parsed events.
 */
export function appendChromeTraceFileChunk(
  tokenizer: ChromeTraceFileTokenizer,
  chunk: string | Uint8Array | ArrayBuffer,
): ChromeTraceEventSchema[] {
  tokenizer.buffer += decodeChromeTraceChunk(chunk);
  if (tokenizer.finishedTraceEventsArray) {
    scanChromeTraceRootSuffix(tokenizer);
    return [];
  }
  maybeExtractChromeTraceDisplayTimeUnit(tokenizer);
  const events = extractChromeTraceEventsFromTokenizer(tokenizer);
  if (tokenizer.finishedTraceEventsArray) {
    scanChromeTraceRootSuffix(tokenizer);
  }
  return events;
}

/**
 * Attempts to parse one complete Chrome trace JSON string without throwing on partial input.
 */
export function tryParseChromeTraceFileText(text: string): ChromeTraceFileSchema | null {
  try {
    const parsed = JSON.parse(text) as ChromeTraceFileSchema;
    return Array.isArray(parsed?.traceEvents) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Decodes one streamed chunk into UTF-8 text.
 */
function decodeChromeTraceChunk(chunk: string | Uint8Array | ArrayBuffer): string {
  if (typeof chunk === 'string') {
    return chunk;
  }
  if (chunk instanceof Uint8Array) {
    return new TextDecoder().decode(chunk);
  }
  return new TextDecoder().decode(new Uint8Array(chunk));
}

/**
 * Extracts the optional top-level display time unit from the buffered JSON prefix.
 */
function maybeExtractChromeTraceDisplayTimeUnit(tokenizer: ChromeTraceFileTokenizer): void {
  if (
    tokenizer.displayTimeUnit ||
    tokenizer.rootContainer === 'array' ||
    tokenizer.insideTraceEventsArray ||
    tokenizer.finishedTraceEventsArray
  ) {
    return;
  }
  const valueIndex = findRootObjectPropertyValueIndex(tokenizer.buffer, 'displayTimeUnit');
  if (valueIndex < 0 || tokenizer.buffer[valueIndex] !== '"') {
    return;
  }
  const valueEndIndex = findJsonStringEnd(tokenizer.buffer, valueIndex);
  if (valueEndIndex < 0) {
    return;
  }
  try {
    const value = JSON.parse(tokenizer.buffer.slice(valueIndex, valueEndIndex + 1)) as unknown;
    if (typeof value === 'string') {
      tokenizer.displayTimeUnit = value;
    }
  } catch {
    // Partial or malformed values remain unavailable until normal payload validation.
  }
}

const MAX_ROOT_METADATA_TOKEN_LENGTH = 64;

/** Scans and releases post-`traceEvents` metadata while retaining only bounded parser state. */
function scanChromeTraceRootSuffix(tokenizer: ChromeTraceFileTokenizer): void {
  if (tokenizer.rootContainer === 'array') {
    tokenizer.rootJsonComplete = true;
  }
  for (const character of tokenizer.buffer) {
    if (tokenizer.rootJsonComplete) {
      if (!/\s/.test(character)) {
        tokenizer.rootJsonInvalid = true;
      }
      continue;
    }
    if (tokenizer.rootSuffixInsideString) {
      scanChromeTraceRootSuffixStringCharacter(tokenizer, character);
      continue;
    }

    if (/\s/.test(character)) {
      continue;
    }
    if (character === '"') {
      tokenizer.rootSuffixInsideString = true;
      tokenizer.rootSuffixStringBuffer = '';
      if (
        tokenizer.rootSuffixObjectDepth === 1 &&
        tokenizer.rootSuffixArrayDepth === 0 &&
        tokenizer.rootSuffixExpectingKey
      ) {
        tokenizer.rootSuffixStringRole = 'root-key';
        tokenizer.rootSuffixExpectingKey = false;
      } else if (
        tokenizer.rootSuffixObjectDepth === 1 &&
        tokenizer.rootSuffixArrayDepth === 0 &&
        tokenizer.rootSuffixDisplayValueState === 'value'
      ) {
        tokenizer.rootSuffixStringRole = 'display-unit-value';
        tokenizer.rootSuffixDisplayValueState = 'none';
      } else {
        tokenizer.rootSuffixStringRole = 'other';
        if (tokenizer.rootSuffixDisplayValueState === 'value') {
          tokenizer.rootSuffixDisplayValueState = 'none';
        }
      }
      continue;
    }
    if (tokenizer.rootSuffixDisplayValueState === 'colon') {
      tokenizer.rootSuffixDisplayValueState = character === ':' ? 'value' : 'none';
      continue;
    }
    if (tokenizer.rootSuffixDisplayValueState === 'value') {
      tokenizer.rootSuffixDisplayValueState = 'none';
    }
    if (character === '{') {
      tokenizer.rootSuffixObjectDepth += 1;
    } else if (character === '}') {
      tokenizer.rootSuffixObjectDepth -= 1;
      if (tokenizer.rootSuffixObjectDepth === 0) {
        tokenizer.rootJsonComplete = tokenizer.rootSuffixArrayDepth === 0;
        tokenizer.rootJsonInvalid ||= !tokenizer.rootJsonComplete;
      } else if (tokenizer.rootSuffixObjectDepth < 0) {
        tokenizer.rootJsonInvalid = true;
      }
    } else if (character === '[') {
      tokenizer.rootSuffixArrayDepth += 1;
    } else if (character === ']') {
      tokenizer.rootSuffixArrayDepth -= 1;
      if (tokenizer.rootSuffixArrayDepth < 0) {
        tokenizer.rootJsonInvalid = true;
      }
    } else if (
      character === ',' &&
      tokenizer.rootSuffixObjectDepth === 1 &&
      tokenizer.rootSuffixArrayDepth === 0
    ) {
      tokenizer.rootSuffixExpectingKey = true;
    }
  }
  tokenizer.buffer = '';
  tokenizer.scanIndex = 0;
}

/** Advances one string token in the incremental root-suffix scanner. */
function scanChromeTraceRootSuffixStringCharacter(
  tokenizer: ChromeTraceFileTokenizer,
  character: string,
): void {
  if (tokenizer.rootSuffixEscapingCharacter) {
    appendRootSuffixStringCharacter(tokenizer, character);
    tokenizer.rootSuffixEscapingCharacter = false;
    return;
  }
  if (character === '\\') {
    appendRootSuffixStringCharacter(tokenizer, character);
    tokenizer.rootSuffixEscapingCharacter = true;
    return;
  }
  if (character !== '"') {
    appendRootSuffixStringCharacter(tokenizer, character);
    return;
  }

  tokenizer.rootSuffixInsideString = false;
  if (tokenizer.rootSuffixStringRole === 'root-key') {
    const key = parseBufferedJsonString(tokenizer.rootSuffixStringBuffer);
    tokenizer.rootSuffixDisplayValueState = key === 'displayTimeUnit' ? 'colon' : 'none';
  } else if (tokenizer.rootSuffixStringRole === 'display-unit-value') {
    const value = parseBufferedJsonString(tokenizer.rootSuffixStringBuffer);
    if (value !== null) {
      tokenizer.displayTimeUnit = value;
    }
  }
  tokenizer.rootSuffixStringRole = 'other';
  tokenizer.rootSuffixStringBuffer = '';
}

/** Retains a relevant raw JSON string token up to the metadata-token safety bound. */
function appendRootSuffixStringCharacter(
  tokenizer: ChromeTraceFileTokenizer,
  character: string,
): void {
  if (tokenizer.rootSuffixStringRole === 'other') {
    return;
  }
  if (tokenizer.rootSuffixStringBuffer.length >= MAX_ROOT_METADATA_TOKEN_LENGTH) {
    tokenizer.rootSuffixStringRole = 'other';
    tokenizer.rootSuffixStringBuffer = '';
    return;
  }
  tokenizer.rootSuffixStringBuffer += character;
}

/** Decodes one bounded JSON string body retained by the suffix scanner. */
function parseBufferedJsonString(value: string): string | null {
  try {
    const parsed = JSON.parse(`"${value}"`) as unknown;
    return typeof parsed === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Extracts complete event objects from the tokenizer buffer while preserving any partial tail.
 */
function extractChromeTraceEventsFromTokenizer(
  tokenizer: ChromeTraceFileTokenizer,
): ChromeTraceEventSchema[] {
  const parsedEvents: ChromeTraceEventSchema[] = [];

  if (tokenizer.finishedTraceEventsArray) {
    tokenizer.buffer = '';
    tokenizer.scanIndex = 0;
    return parsedEvents;
  }
  if (!tokenizer.insideTraceEventsArray) {
    if (tokenizer.rootContainer === 'unknown') {
      const rootIndex = tokenizer.buffer.search(/\S/);
      if (rootIndex < 0) {
        return parsedEvents;
      }
      const rootCharacter = tokenizer.buffer[rootIndex];
      if (rootCharacter === '[') {
        tokenizer.rootContainer = 'array';
        tokenizer.buffer = tokenizer.buffer.slice(rootIndex + 1);
        tokenizer.insideTraceEventsArray = true;
        tokenizer.scanIndex = 0;
        tokenizer.traceEventsArrayState = 'value-or-end';
      } else if (rootCharacter === '{') {
        tokenizer.rootContainer = 'object';
      } else {
        return parsedEvents;
      }
    }

    if (tokenizer.insideTraceEventsArray) {
      return extractChromeTraceEventsFromTokenizer(tokenizer);
    }
    const traceEventsArrayIndex = findRootObjectPropertyValueIndex(tokenizer.buffer, 'traceEvents');
    if (traceEventsArrayIndex < 0) {
      return parsedEvents;
    }
    if (tokenizer.buffer[traceEventsArrayIndex] !== '[') {
      return parsedEvents;
    }
    tokenizer.buffer = tokenizer.buffer.slice(traceEventsArrayIndex + 1);
    tokenizer.insideTraceEventsArray = true;
    tokenizer.scanIndex = 0;
    tokenizer.traceEventsArrayState = 'value-or-end';
  }

  let trimIndex = 0;
  for (let index = tokenizer.scanIndex; index < tokenizer.buffer.length; index += 1) {
    tokenizer.scanIndex = index + 1;
    const character = tokenizer.buffer[index];

    if (tokenizer.insideString) {
      if (tokenizer.escapingCharacter) {
        tokenizer.escapingCharacter = false;
      } else if (character === '\\') {
        tokenizer.escapingCharacter = true;
      } else if (character === '"') {
        tokenizer.insideString = false;
      }
      continue;
    }

    if (character === '"') {
      tokenizer.insideString = true;
      continue;
    }

    if (tokenizer.objectStartIndex == null) {
      if (/\s/.test(character)) {
        continue;
      }
      if (character === '{') {
        if (tokenizer.traceEventsArrayState === 'comma-or-end') {
          throw new Error('Chrome trace traceEvents entries must be separated by commas.');
        }
        tokenizer.objectStartIndex = index;
        tokenizer.objectDepth = 1;
      } else if (character === ',') {
        if (tokenizer.traceEventsArrayState !== 'comma-or-end') {
          throw new Error('Chrome trace traceEvents contains an unexpected comma.');
        }
        tokenizer.traceEventsArrayState = 'value';
      } else if (character === ']') {
        if (tokenizer.traceEventsArrayState === 'value') {
          throw new Error('Chrome trace traceEvents cannot end after a comma.');
        }
        tokenizer.finishedTraceEventsArray = true;
        trimIndex = index + 1;
        break;
      } else {
        throw new Error('Chrome trace traceEvents entries must be JSON objects.');
      }
      continue;
    }

    if (character === '{') {
      tokenizer.objectDepth += 1;
      continue;
    }
    if (character !== '}') {
      continue;
    }

    tokenizer.objectDepth -= 1;
    if (tokenizer.objectDepth !== 0) {
      continue;
    }

    const eventJson = tokenizer.buffer.slice(tokenizer.objectStartIndex, index + 1);
    parsedEvents.push(JSON.parse(eventJson) as ChromeTraceEventSchema);
    trimIndex = index + 1;
    tokenizer.objectStartIndex = null;
    tokenizer.traceEventsArrayState = 'comma-or-end';
  }

  if (tokenizer.objectStartIndex != null) {
    const objectStartIndex = tokenizer.objectStartIndex;
    tokenizer.buffer = tokenizer.buffer.slice(objectStartIndex);
    tokenizer.scanIndex -= objectStartIndex;
    tokenizer.objectStartIndex = 0;
    return parsedEvents;
  }

  tokenizer.buffer = tokenizer.buffer.slice(trimIndex);
  tokenizer.scanIndex -= trimIndex;
  return parsedEvents;
}

/** Finds one property value that belongs directly to the root JSON object. */
function findRootObjectPropertyValueIndex(
  text: string,
  propertyName: string,
  initialObjectDepth = 0,
): number {
  let objectDepth = initialObjectDepth;
  let arrayDepth = 0;
  let insideString = false;
  let escapingCharacter = false;
  let rootStringStartIndex: number | null = null;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (insideString) {
      if (escapingCharacter) {
        escapingCharacter = false;
      } else if (character === '\\') {
        escapingCharacter = true;
      } else if (character === '"') {
        insideString = false;
        if (rootStringStartIndex !== null) {
          const key = parseJsonString(text, rootStringStartIndex, index);
          const valueIndex = key === propertyName ? findPropertyValueIndex(text, index + 1) : -1;
          if (valueIndex >= 0) {
            return valueIndex;
          }
          rootStringStartIndex = null;
        }
      }
      continue;
    }

    if (character === '"') {
      insideString = true;
      if (objectDepth === 1 && arrayDepth === 0 && isRootPropertyBoundary(text, index)) {
        rootStringStartIndex = index;
      }
      continue;
    }
    if (character === '{') {
      objectDepth += 1;
    } else if (character === '}') {
      objectDepth -= 1;
    } else if (character === '[') {
      arrayDepth += 1;
    } else if (character === ']') {
      arrayDepth -= 1;
    }
  }
  return -1;
}

/** Returns whether a root-level string begins in an object-key position. */
function isRootPropertyBoundary(text: string, stringStartIndex: number): boolean {
  for (let index = stringStartIndex - 1; index >= 0; index -= 1) {
    const character = text[index];
    if (/\s/.test(character)) {
      continue;
    }
    return character === '{' || character === ',';
  }
  return false;
}

/** Parses one complete JSON string token without propagating malformed-prefix errors. */
function parseJsonString(text: string, startIndex: number, endIndex: number): string | null {
  try {
    const value = JSON.parse(text.slice(startIndex, endIndex + 1)) as unknown;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Finds the non-whitespace value after a completed root property name. */
function findPropertyValueIndex(text: string, keyEndIndex: number): number {
  let index = keyEndIndex;
  while (index < text.length && /\s/.test(text[index]!)) {
    index += 1;
  }
  if (text[index] !== ':') {
    return -1;
  }
  index += 1;
  while (index < text.length && /\s/.test(text[index]!)) {
    index += 1;
  }
  return index < text.length ? index : -1;
}

/** Finds the closing quote for a JSON string starting at the supplied quote. */
function findJsonStringEnd(text: string, startIndex: number): number {
  let escapingCharacter = false;
  for (let index = startIndex + 1; index < text.length; index += 1) {
    const character = text[index];
    if (escapingCharacter) {
      escapingCharacter = false;
    } else if (character === '\\') {
      escapingCharacter = true;
    } else if (character === '"') {
      return index;
    }
  }
  return -1;
}

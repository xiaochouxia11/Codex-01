import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TRACE_GRAPH_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const IMPORT_SOURCE_PATTERN = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"]([^'"]+)['"]/g;
const FORBIDDEN_TRACE_GRAPH_IMPORTS = [
  /(?:^|\/)trace-layout(?:\/|$)/,
  /(?:^|\/)trace-view-state(?:\/|$)/,
  /^(?:react|react-dom)(?:\/|$)/,
  /(?:^|\/)react(?:\/|$)/,
  /^@deck\.gl(?:\/|$)/,
  /(?:^|\/)(?:layers|deck-layers)(?:\/|$)/,
] as const;

/** Returns graph production sources recursively while excluding tests and test fixtures. */
function listTraceGraphSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    if (/(?:^|[.-])(?:test|tests|spec|fixture|fixtures)(?:[.-]|$)/.test(entry)) {
      return [];
    }

    const path = join(directory, entry);
    const stats = statSync(path);
    if (stats.isDirectory()) {
      return listTraceGraphSourceFiles(path);
    }
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

describe('trace graph import boundary', () => {
  it('keeps graph production sources independent from layout, view state, React, and deck', () => {
    const violations = listTraceGraphSourceFiles(TRACE_GRAPH_DIRECTORY).flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      return Array.from(source.matchAll(IMPORT_SOURCE_PATTERN)).flatMap((match) => {
        const importSource = match[1];
        if (
          !importSource ||
          !FORBIDDEN_TRACE_GRAPH_IMPORTS.some((pattern) => pattern.test(importSource))
        ) {
          return [];
        }
        return [`${relative(TRACE_GRAPH_DIRECTORY, path)}: ${importSource}`];
      });
    });

    expect(violations).toEqual([]);
  });
});

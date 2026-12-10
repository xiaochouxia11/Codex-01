import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('packaged inspector styling', () => {
  it('ships base inspector styles through the public stylesheet without test-selector coupling', () => {
    const sourceDir = dirname(fileURLToPath(import.meta.url));
    const entry = readFileSync(join(sourceDir, 'styles.css'), 'utf8');
    const inspector = readFileSync(join(sourceDir, 'inspector.css'), 'utf8');
    expect(entry).toContain("@import './inspector.css'");
    for (const selector of [
      '.inspector-timing-grid',
      '.inspector-evidence-card',
      '.inspector-dependency-summary',
      "[data-tracevis-component='trace-span-data-table']",
    ]) {
      expect(inspector).toContain(selector);
    }
    // The shared badge owns these styles; a table override silently removes activity colors.
    expect(inspector).not.toContain(
      "[data-tracevis-component='inspector-dependency-table'] td .group {",
    );
    expect(inspector).not.toContain('data-testid');
    expect(inspector).not.toContain('aria-label');
    expect(inspector).toContain("[data-tracevis-component='trace-span-card-section-scroller']");
  });
});

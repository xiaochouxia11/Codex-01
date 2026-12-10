/** @jsxImportSource preact */

import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';

import { SqlSchemaDocumentationPanel } from './sql-schema-documentation-panel';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('SqlSchemaDocumentationPanel', () => {
  it('renders typed table documentation, nullability notes, and an example query', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const panel = new SqlSchemaDocumentationPanel({
      tables: [
        {
          name: 'blocks',
          description: 'Trace blocks available to SQL.',
          availability: 'When SQL is enabled.',
          columns: [
            {
              name: 'run_id',
              type: 'VARCHAR',
              nullable: false,
              description: 'Source run identifier.',
            },
            {
              name: 'is_forward',
              type: 'BOOLEAN',
              nullable: true,
              description: 'Known direction when derivable.',
            },
          ],
          notes: ['Null means unknown.'],
          exampleQuery: 'SELECT run_id FROM blocks;',
        },
      ],
    });

    render(panel.content, root);

    const text = root.textContent ?? '';
    expect(panel.id).toBe('sql-schema-documentation');
    expect(panel.title).toBe('SQL schema');
    expect(text).toContain('blocks');
    expect(text).toContain('run_id');
    expect(text).toContain('is_forward');
    expect(text).toContain('Null means unknown.');
    expect(text).toContain('SELECT run_id FROM blocks;');
  });
});

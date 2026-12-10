import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  collectSourceProvenancePaths,
  validateSourceProvenance,
  verifySourceProvenanceFingerprints,
} from './check-source-provenance.mjs';

const path = 'infovis-layers/helper.ts';
const secondPath = 'panels/helper.ts';
const thirdPath = 'widgets/helper.ts';
const source = 'https://github.com/example/project/blob/' + 'a'.repeat(40) + '/src/helper.ts';
const recordedRow = `| \`${path}\` | import | [Source](${source}) | MIT / retained notice | Public-root re-export only. | recorded |`;
const groupedRecordedRow = recordedRow.replace(`\`${path}\``, `\`${path}\`, \`${secondPath}\``);
const adapterRow = recordedRow
  .replace('| import |', '| adapter |')
  .replace('Public-root re-export only.', 'Thin compatibility wrapper preserving the legacy API.');
const pendingRow =
  '| `widgets/widget.tsx` | unresolved | — | Unconfirmed | Owner must identify the source and local changes. | pending |';

test('reports recorded mappings and pending origins separately, without equating either to approval', () => {
  assert.deepEqual(
    validateSourceProvenance(recordedRow + '\n' + pendingRow, [path, 'widgets/widget.tsx']),
    {
      total: 2,
      recorded: 1,
      pending: 1,
    },
  );
});

test('counts each explicit grouped import path independently of the number of rows', () => {
  assert.deepEqual(
    validateSourceProvenance(groupedRecordedRow + '\n' + pendingRow, [
      secondPath,
      path,
      'widgets/widget.tsx',
    ]),
    { total: 3, recorded: 2, pending: 1 },
  );
  const spacedGroup = recordedRow.replace(
    `\`${path}\``,
    `\`${path}\` ,\t\`${secondPath}\`,\`${thirdPath}\``,
  );
  assert.deepEqual(validateSourceProvenance(spacedGroup, [path, secondPath, thirdPath]), {
    total: 3,
    recorded: 3,
    pending: 0,
  });
});

test('records a single-path adapter with a pinned source and explicit compatibility changes', () => {
  assert.deepEqual(validateSourceProvenance(adapterRow, [path]), {
    total: 1,
    recorded: 1,
    pending: 0,
  });
});

test('requires pinned source, license, and change evidence for recorded adapters', () => {
  assert.throws(
    () => validateSourceProvenance(adapterRow.replace('a'.repeat(40), 'main'), [path]),
    /commit-pinned/,
  );
  for (const row of [
    adapterRow.replace(`[Source](${source})`, '—'),
    adapterRow.replace('MIT / retained notice', 'Unconfirmed'),
    adapterRow.replace('MIT / retained notice', '—'),
  ]) {
    assert.throws(() => validateSourceProvenance(row, [path]), /Recorded evidence/);
  }
  assert.throws(
    () =>
      validateSourceProvenance(
        adapterRow.replace('Thin compatibility wrapper preserving the legacy API.', '—'),
        [path],
      ),
    /Describe/,
  );
});

test('rejects multiple paths in adapter rows', () => {
  assert.throws(
    () =>
      validateSourceProvenance(
        adapterRow.replace(`\`${path}\``, `\`${path}\`, \`${secondPath}\``),
        [path, secondPath],
      ),
    /Grouped source inventory paths must be recorded imports/,
  );
});

test('permits multiple paths only for recorded import rows', () => {
  for (const classification of [
    'adapted',
    'public-baseline',
    'project-authored',
    'public-counterpart',
    'unresolved',
  ]) {
    assert.throws(
      () =>
        validateSourceProvenance(
          groupedRecordedRow.replace('| import |', `| ${classification} |`),
          [path, secondPath],
        ),
      /Grouped source inventory paths must be recorded imports/,
    );
  }
  assert.throws(
    () =>
      validateSourceProvenance(groupedRecordedRow.replace('| recorded |', '| pending |'), [
        path,
        secondPath,
      ]),
    /Grouped source inventory paths must be recorded imports/,
  );
});

test('rejects duplicate paths within groups and across grouped or individual rows', () => {
  const overlappingGroup = recordedRow.replace(
    `\`${path}\``,
    `\`${secondPath}\`, \`${thirdPath}\``,
  );
  for (const markdown of [
    groupedRecordedRow.replace(secondPath, path),
    groupedRecordedRow + '\n' + recordedRow,
    recordedRow + '\n' + groupedRecordedRow,
    groupedRecordedRow + '\n' + overlappingGroup,
  ]) {
    assert.throws(
      () => validateSourceProvenance(markdown, [path, secondPath, thirdPath]),
      /Duplicate source inventory path/,
    );
  }
});

test('checks missing and unexpected paths after expanding import groups', () => {
  assert.throws(
    () => validateSourceProvenance(groupedRecordedRow, [path, secondPath, thirdPath]),
    /Missing: widgets\/helper\.ts\. Unexpected: none/,
  );
  assert.throws(
    () => validateSourceProvenance(groupedRecordedRow, [path]),
    /Missing: none\. Unexpected: panels\/helper\.ts/,
  );
  assert.throws(
    () =>
      validateSourceProvenance(groupedRecordedRow.replace(secondPath, 'panels/*.ts'), [
        path,
        secondPath,
      ]),
    /Missing: panels\/helper\.ts\. Unexpected: panels\/\*\.ts/,
  );
});

test('rejects malformed path lists instead of ignoring them as prose', () => {
  for (const pathCell of [
    `\`${path}\` \`${secondPath}\``,
    `\`${path}\`; \`${secondPath}\``,
    `\`${path}\` and \`${secondPath}\``,
    `\`${path}\`,`,
    `\`${path}\`,, \`${secondPath}\``,
    `, \`${path}\``,
    `\`${path}\`, ${secondPath}`,
    `${path}, \`${secondPath}\``,
    `\`${path}\` trailing text`,
    `leading text \`${path}\``,
    path,
    `\`${path}`,
    '``',
  ]) {
    assert.throws(
      () => validateSourceProvenance(recordedRow.replace(`\`${path}\``, pathCell), []),
      /explicit backticked paths separated by commas/,
    );
  }
});

test('rejects row suffixes and missing closing delimiters instead of discarding them', () => {
  for (const row of [recordedRow, groupedRecordedRow]) {
    for (const malformed of [row + ' trailing text', row + ' extra column |', row.slice(0, -1)]) {
      assert.throws(() => validateSourceProvenance(malformed, []), /six nonempty columns/);
    }
  }
});

test('validates canonical paths beyond the first member of an import group', () => {
  for (const invalid of [
    '../helper.ts',
    '/helper.ts',
    'panels/../helper.ts',
    'panels/./helper.ts',
    'panels//helper.ts',
    'panels\\helper.ts',
    'helper.ts',
  ]) {
    assert.throws(
      () =>
        validateSourceProvenance(groupedRecordedRow.replace(secondPath, invalid), [path, invalid]),
      /Invalid source inventory path/,
    );
  }
});

test('retains pinned-source, license, and difference requirements for grouped imports', () => {
  assert.throws(
    () =>
      validateSourceProvenance(groupedRecordedRow.replace('a'.repeat(40), 'main'), [
        path,
        secondPath,
      ]),
    /commit-pinned/,
  );
  for (const row of [
    groupedRecordedRow.replace(`[Source](${source})`, '—'),
    groupedRecordedRow.replace('MIT / retained notice', 'Unconfirmed'),
  ]) {
    assert.throws(() => validateSourceProvenance(row, [path, secondPath]), /Recorded evidence/);
  }
  assert.throws(
    () =>
      validateSourceProvenance(groupedRecordedRow.replace('Public-root re-export only.', '—'), [
        path,
        secondPath,
      ]),
    /Describe/,
  );
});

test('permits pinned public counterparts while preserving the unresolved origin state', () => {
  const row = recordedRow
    .replace('| import |', '| public-counterpart |')
    .replace('| recorded |', '| pending |');
  assert.deepEqual(validateSourceProvenance(row, [path]), { total: 1, recorded: 0, pending: 1 });
  assert.throws(
    () => validateSourceProvenance(row.replace('| pending |', '| recorded |'), [path]),
    /Recorded evidence/,
  );
});

test('supports directly recorded project authorship without inventing an upstream URL', () => {
  const row = recordedRow
    .replace('| import |', '| project-authored |')
    .replace(`[Source](${source})`, '—');
  assert.deepEqual(validateSourceProvenance(row, [path]), { total: 1, recorded: 1, pending: 0 });
});

test('records a matching public source baseline without asserting historical copying direction', () => {
  const row = recordedRow.replace('| import |', '| public-baseline |');
  assert.deepEqual(validateSourceProvenance(row, [path]), { total: 1, recorded: 1, pending: 0 });
  assert.throws(
    () => validateSourceProvenance(row.replace(`[Source](${source})`, '—'), [path]),
    /Recorded evidence/,
  );
});

test('records documented baseline differences without claiming exact bytes or relaxing source guards', async () => {
  const row = recordedRow
    .replace('| import |', '| public-baseline |')
    .replace(
      'Public-root re-export only.',
      'Local comments and import paths differ from the pinned public baseline; historical copying direction is not asserted.',
    );
  assert.deepEqual(validateSourceProvenance(row, [path]), { total: 1, recorded: 1, pending: 0 });
  assert.equal(await verifySourceProvenanceFingerprints(row), 0);

  for (const unresolved of [
    row.replace('| public-baseline |', '| unresolved |'),
    row.replace(`[Source](${source})`, '—'),
    row.replace('MIT / retained notice', 'Origin unconfirmed'),
  ]) {
    assert.throws(() => validateSourceProvenance(unresolved, [path]), /Recorded evidence/);
  }
});

test('full-source fingerprints cover comments and types as well as emitted code', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'traces-gl-source-fingerprint-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'packages/tracevis/src/community', path);
  await mkdir(join(target, '..'), { recursive: true });
  const content = '/** Public helper. */\nexport const helper: number = 1;\n';
  const digest = createHash('sha256').update(content).digest('hex');
  const row = recordedRow
    .replace('| import |', '| public-baseline |')
    .replace('Public-root re-export only.', 'Full-source SHA-256: `' + digest + '`.');
  await writeFile(target, content);
  assert.equal(await verifySourceProvenanceFingerprints(row, root), 1);

  for (const changed of [
    content.replace('Public helper.', 'Different documentation.'),
    content.replace(': number', ': unknown'),
    content.replace('= 1', '= 2'),
    content + '\n',
  ]) {
    await writeFile(target, changed);
    await assert.rejects(verifySourceProvenanceFingerprints(row, root), /repeat the full-source/);
  }
  await writeFile(target, content);
  for (const invalid of [
    row.replace(digest, 'invalid'),
    row.replace(digest, 'a'.repeat(63)),
    row.replace(
      'Full-source SHA-256:',
      'Full-source SHA-256: `' + digest + '`. Full-source SHA-256:',
    ),
    row.replace('| public-baseline |', '| adapted |'),
    row.replace('| public-baseline |', '| adapter |'),
    row.replace('| recorded |', '| pending |'),
    row + '\n' + row,
  ]) {
    await assert.rejects(
      verifySourceProvenanceFingerprints(invalid, root),
      /comparison fingerprint/,
    );
  }
  await assert.rejects(
    verifySourceProvenanceFingerprints(row.replace(path, '../helper.ts'), root),
    /Invalid source inventory path/,
  );
});

test('fingerprints are opt-in and do not turn pending source questions into recorded evidence', async () => {
  assert.equal(await verifySourceProvenanceFingerprints(recordedRow + '\n' + pendingRow), 0);
});

test('the audit coverage summary accounts for every detailed inventory path', async () => {
  const markdown = await readFile(
    new URL('../third-party/SOURCE_PROVENANCE.md', import.meta.url),
    'utf8',
  );
  const summary = validateSourceProvenance(markdown, await collectSourceProvenancePaths());
  assert.ok(
    markdown.includes(
      `${summary.total} paths: ${summary.recorded} source relationships recorded; ${summary.pending} file-level records pending.`,
    ),
  );
  const families = [
    ['infovis-layers/', 'Visualization layers and helpers'],
    ['panels/', 'Panels'],
    ['widgets/', 'Widgets'],
    ['trace-layers/', 'Arrow helpers and loaders'],
  ];
  const rows = markdown
    .split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  for (const [prefix, label] of families) {
    const counts = { recorded: 0, pending: 0 };
    for (const row of rows) {
      if (!['recorded', 'pending'].includes(row[5])) continue;
      counts[row[5]] += [...row[0].matchAll(/`([^`]+)`/g)].filter((match) =>
        match[1].startsWith(prefix),
      ).length;
    }
    const reported = rows.find((row) => row[0] === label);
    assert.ok(reported, 'Missing summary family: ' + label);
    assert.deepEqual(
      reported.slice(1, 3),
      [String(counts.recorded), String(counts.pending)],
      label,
    );
  }
});

test('rejects duplicate, missing and removed source paths', () => {
  assert.throws(
    () => validateSourceProvenance(recordedRow + '\n' + recordedRow, [path]),
    /Duplicate/,
  );
  assert.throws(() => validateSourceProvenance('', [path]), /Missing: infovis-layers\/helper.ts/);
  assert.throws(
    () => validateSourceProvenance(recordedRow, []),
    /Unexpected: infovis-layers\/helper.ts/,
  );
});

test('requires explicit source classification and evidence states', () => {
  assert.throws(
    () => validateSourceProvenance(recordedRow.replace('| import |', '| approved |'), [path]),
    /Unknown/,
  );
  assert.throws(
    () => validateSourceProvenance(recordedRow.replace('| recorded |', '| cleared |'), [path]),
    /Unknown/,
  );
});

test('rejects floating, incomplete and non-file public references', () => {
  for (const invalid of [
    source.replace('a'.repeat(40), 'main'),
    source.replace('/blob/', '/tree/'),
    'https://example.org/source',
  ]) {
    assert.throws(
      () => validateSourceProvenance(recordedRow.replace(source, invalid), [path]),
      /commit-pinned/,
    );
  }
  assert.throws(
    () => validateSourceProvenance(recordedRow.replace(`[Source](${source})`, source), [path]),
    /commit-pinned/,
  );
});

test('cannot mark unknown origin, missing source or unconfirmed license as recorded', () => {
  for (const row of [
    recordedRow.replace('| import |', '| unresolved |'),
    recordedRow.replace(`[Source](${source})`, '—'),
    recordedRow.replace('MIT / retained notice', 'Unconfirmed'),
    ...['—', '-', 'N/A', 'none', 'Not established per file'].map((license) =>
      recordedRow.replace('MIT / retained notice', license),
    ),
  ]) {
    assert.throws(() => validateSourceProvenance(row, [path]), /Recorded evidence/);
  }
});

test('requires complete readable rows and a local-change description', () => {
  for (const row of [
    recordedRow.replace('| MIT / retained notice', '|'),
    recordedRow.replace('MIT / retained notice', ''),
  ]) {
    assert.throws(() => validateSourceProvenance(row, [path]), /six nonempty/);
  }
  assert.throws(
    () => validateSourceProvenance(recordedRow.replace('Public-root re-export only.', '—'), [path]),
    /Describe/,
  );
});

test('rejects traversal, absolute and noncanonical local paths', () => {
  for (const invalid of [
    '../helper.ts',
    '/helper.ts',
    'infovis-layers/../helper.ts',
    'infovis-layers//helper.ts',
    'infovis-layers\\helper.ts',
  ]) {
    assert.throws(
      () => validateSourceProvenance(recordedRow.replace(path, invalid), [invalid]),
      /Invalid source/,
    );
  }
});

test('covers supporting files and attributed source beyond the main inventory directories', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'traces-gl-source-inventory-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    'infovis-layers/helper.ts': 'export const helper = true;',
    'infovis-layers/helper.test.ts': 'test();',
    'infovis-layers/view.ts.disabled': 'disabled;',
    'infovis-layers/docs/helper.md': '# Helper',
    'panels/example.html': '<html></html>',
    'widgets/widget.tsx': 'export const Widget = () => null;',
    'trace-layers/arrow-utils/index.ts': 'export {};',
    'trace-layers/loaders/external.ts': '// Copyright (c) Example contributors\nexport {};',
    'trace-layers/loaders/fork.ts': '// Forked from an upstream helper.\nexport {};',
    'trace-layers/loaders/triple.ts': '/// Adapted from an upstream helper.\nexport {};',
    'trace-layers/loaders/copyright.ts': '/** Copyright (c) Example contributors */\nexport {};',
    'trace-layers/loaders/arrow-table-transport.test.ts': 'test();',
    'trace-layers/own.ts':
      '/** Keyword labels copied from the selected span. */\nexport const own = true;',
  };
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, 'packages/tracevis/src/community', relative);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content);
  }
  assert.deepEqual(
    await collectSourceProvenancePaths(root),
    Object.keys(files)
      .filter((file) => file !== 'trace-layers/own.ts')
      .sort(),
  );
});

test('requires inventory rows for the header-free Perfetto pair without including its whole directory', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'traces-gl-source-perfetto-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = 'trace-layers/trace/loaders/perfetto-trace-loader/';
  const reviewed = [directory + 'perfetto-trace.test.ts', directory + 'perfetto-trace.ts'];
  for (const relative of [...reviewed, directory + 'other.ts', directory + 'README.md']) {
    const target = join(root, 'packages/tracevis/src/community', relative);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, 'export {};\n');
  }

  const expectedPaths = await collectSourceProvenancePaths(root);
  assert.deepEqual(expectedPaths, reviewed);
  const rows = reviewed.map((relative) => pendingRow.replace('widgets/widget.tsx', relative));
  assert.deepEqual(validateSourceProvenance(rows.join('\n'), expectedPaths), {
    total: 2,
    recorded: 0,
    pending: 2,
  });
  for (const [index, relative] of reviewed.entries()) {
    assert.throws(
      () =>
        validateSourceProvenance(
          rows.filter((_, rowIndex) => rowIndex !== index).join('\n'),
          expectedPaths,
        ),
      {
        message: 'Source inventory coverage mismatch. Missing: ' + relative + '. Unexpected: none',
      },
    );
  }
});

test('does not silently accept a symbolic-link source tree', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'traces-gl-source-link-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'packages/tracevis/src/community');
  await mkdir(directory, { recursive: true });
  await symlink(root, join(directory, 'infovis-layers'));
  await assert.rejects(collectSourceProvenancePaths(root), /does not follow/);
});

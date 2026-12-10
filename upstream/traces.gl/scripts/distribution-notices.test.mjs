import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import {
  readDistributionNotices,
  verifyDistributionNotices,
  writeDistributionNotices,
} from './distribution-notices.mjs';

test('stages every canonical notice and license byte with navigable relative links', async (t) => {
  const fixture = await createFixture(t);
  const actual = await readDistributionNotices(fixture.sourceRoot);
  assert.deepEqual([...actual.keys()].sort(), [...fixture.files.keys()].sort());
  for (const [path, bytes] of fixture.files) {
    assert.deepEqual(actual.get(path), bytes, path);
  }

  await writeDistributionNotices(fixture.destination, fixture.sourceRoot);
  await assertFileBytes(fixture.destination, fixture.files);
  await verifyDistributionNotices(fixture.destination, fixture.sourceRoot);
  await assert.rejects(readFile(join(fixture.destination, 'package-lock.json')), {
    code: 'ENOENT',
  });

  const notices = await readFile(join(fixture.destination, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  const provenance = await readFile(
    join(fixture.destination, 'apps/demo/fixtures/PROVENANCE.md'),
    'utf8',
  );
  assert.match(notices, /\]\(apps\/demo\/fixtures\/PROVENANCE\.md\)/);
  assert.match(provenance, /\]\(\.\.\/\.\.\/\.\.\/THIRD_PARTY_NOTICES\.md\)/);
});

test('restaging removes obsolete artifact files and remains repeatable', async (t) => {
  const fixture = await createFixture(t);
  await writeDistributionNotices(fixture.destination, fixture.sourceRoot);
  await writeFile(join(fixture.destination, 'obsolete-license.txt'), 'old notice');

  await writeDistributionNotices(fixture.destination, fixture.sourceRoot);
  await verifyDistributionNotices(fixture.destination, fixture.sourceRoot);
  await writeDistributionNotices(fixture.destination, fixture.sourceRoot);
  await verifyDistributionNotices(fixture.destination, fixture.sourceRoot);
});

for (const mutation of ['missing', 'stale', 'unexpected', 'symlink']) {
  test(`rejects ${mutation} files in a staged notice artifact`, async (t) => {
    const fixture = await createFixture(t);
    await writeDistributionNotices(fixture.destination, fixture.sourceRoot);
    const artifactLicense = join(fixture.destination, 'third-party/licenses/react-LICENSE.txt');
    if (mutation === 'missing') {
      await rm(artifactLicense);
    } else if (mutation === 'stale') {
      await writeFile(artifactLicense, 'outdated license bytes');
    } else if (mutation === 'unexpected') {
      await writeFile(join(fixture.destination, 'third-party/unexpected.txt'), 'extra');
    } else {
      await rm(artifactLicense);
      await symlink(
        join(fixture.sourceRoot, 'third-party/licenses/react-LICENSE.txt'),
        artifactLicense,
      );
    }

    await assert.rejects(
      verifyDistributionNotices(fixture.destination, fixture.sourceRoot),
      /Missing or unexpected|Stale distribution notice|only regular files/i,
    );
  });
}

for (const mismatch of ['checksum', 'package version', 'manifest version']) {
  test(`rejects a source ${mismatch} mismatch before replacing the previous artifact`, async (t) => {
    const fixture = await createFixture(t);
    await writeDistributionNotices(fixture.destination, fixture.sourceRoot);
    const sentinel = join(fixture.destination, 'previous-artifact.txt');
    await writeFile(sentinel, 'preserve until validated');

    if (mismatch === 'checksum') {
      await writeFile(
        join(fixture.sourceRoot, 'third-party/licenses/react-LICENSE.txt'),
        'changed license with old checksum',
      );
    } else if (mismatch === 'package version') {
      fixture.lock.packages['packages/viewer/node_modules/@deck.gl/widgets'].version = '9.4.1';
      await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
    } else {
      fixture.manifest.version = 2;
      await writeFixtureJson(fixture, 'third-party/license-sources.json', fixture.manifest);
    }

    await assert.rejects(
      writeDistributionNotices(fixture.destination, fixture.sourceRoot),
      /checksum mismatch|locked version|Unsupported notice manifest/i,
    );
    await assertFileBytes(fixture.destination, fixture.files);
    assert.equal(await readFile(sentinel, 'utf8'), 'preserve until validated');
  });
}

test('checks every root and nested copy of a covered package and ignores workspace links', async (t) => {
  const fixture = await createFixture(t);
  fixture.lock.packages['apps/website/node_modules/@deck.gl/widgets'] = {
    version: '9.4.0',
  };
  fixture.lock.packages['node_modules/@deck.gl/widgets'] = {
    link: true,
    resolved: 'packages/local-widget',
  };
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await readDistributionNotices(fixture.sourceRoot);

  fixture.lock.packages['apps/website/node_modules/@deck.gl/widgets'].version = '9.3.0';
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /locked version of @deck\.gl\/widgets/,
  );

  delete fixture.lock.packages['apps/website/node_modules/@deck.gl/widgets'];
  delete fixture.lock.packages['packages/viewer/node_modules/@deck.gl/widgets'];
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /locked version of @deck\.gl\/widgets/,
  );
});

test('requires an exact declared version set when packages share a retained license', async (t) => {
  const fixture = await createFixture(t);
  const entry = fixture.manifest.entries.find((item) => item.packages['@deck.gl/widgets']);
  entry.packages['@deck.gl/widgets'] = ['9.4.0', '9.3.0'];
  fixture.lock.packages['apps/website/node_modules/@deck.gl/widgets'] = { version: '9.3.0' };
  await writeFixtureJson(fixture, 'third-party/license-sources.json', fixture.manifest);
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await readDistributionNotices(fixture.sourceRoot);

  for (const versions of [[], ['9.4.0'], ['9.4.0', '9.3.0', '9.2.0'], ['9.4.0', '9.4.0']]) {
    entry.packages['@deck.gl/widgets'] = versions;
    await writeFixtureJson(fixture, 'third-party/license-sources.json', fixture.manifest);
    await assert.rejects(
      readDistributionNotices(fixture.sourceRoot),
      /locked version of @deck\.gl\/widgets/,
    );
  }
});

for (const path of [
  'node_modules/widget-alias',
  'apps/demo/node_modules/parent/node_modules/@scope/widget-alias',
]) {
  test(`uses the canonical package name for notice coverage at ${path}`, async (t) => {
    const fixture = await createFixture(t);
    delete fixture.lock.packages['packages/viewer/node_modules/@deck.gl/widgets'];
    fixture.lock.packages[path] = { name: '@deck.gl/widgets', version: '9.4.0' };
    await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
    await readDistributionNotices(fixture.sourceRoot);
  });
}

test('validates all canonical versions across ordinary, aliased, and dev-only copies', async (t) => {
  const fixture = await createFixture(t);
  const entry = fixture.manifest.entries.find((item) => item.packages['@deck.gl/widgets']);
  fixture.lock.packages['node_modules/widget-alias'] = {
    name: '@deck.gl/widgets',
    version: '9.3.0',
  };
  fixture.lock.packages['apps/website/node_modules/@scope/widget-alias'] = {
    name: '@deck.gl/widgets',
    version: '9.2.0',
    dev: true,
  };
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /locked version of @deck\.gl\/widgets/,
  );

  entry.packages['@deck.gl/widgets'] = ['9.4.0', '9.3.0', '9.2.0'];
  await writeFixtureJson(fixture, 'third-party/license-sources.json', fixture.manifest);
  await readDistributionNotices(fixture.sourceRoot);

  entry.packages['@deck.gl/widgets'] = ['9.4.0', '9.3.0'];
  await writeFixtureJson(fixture, 'third-party/license-sources.json', fixture.manifest);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /locked version of @deck\.gl\/widgets/,
  );
});

test('rejects notice records keyed only to an installation alias', async (t) => {
  const fixture = await createFixture(t);
  const entry = fixture.manifest.entries.find((item) => item.packages['@deck.gl/widgets']);
  entry.packages = { 'widget-alias': '9.4.0' };
  delete fixture.lock.packages['packages/viewer/node_modules/@deck.gl/widgets'];
  fixture.lock.packages['node_modules/widget-alias'] = {
    name: '@deck.gl/widgets',
    version: '9.4.0',
  };
  await writeFixtureJson(fixture, 'third-party/license-sources.json', fixture.manifest);
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /locked version of widget-alias/,
  );
});

test('does not let a covered installation name hide an uncovered canonical package', async (t) => {
  const fixture = await createFixture(t);
  fixture.lock.packages['node_modules/react'] = {
    name: '@scope/alternative-react',
    version: '19.0.0',
  };
  fixture.lock.packages['apps/website/node_modules/react'] = {
    version: '19.0.0',
    dev: true,
  };
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /Missing retained notices for runtime dependencies: @scope\/alternative-react@19\.0\.0/,
  );
});

test('excludes named workspace sources and links from canonical version evidence', async (t) => {
  const fixture = await createFixture(t);
  delete fixture.lock.packages['packages/viewer/node_modules/@deck.gl/widgets'];
  for (const path of ['', 'packages/local-widget', 'tools/not_node_modules/widget-alias']) {
    fixture.lock.packages[path] = { name: '@deck.gl/widgets', version: '9.4.0' };
  }
  fixture.lock.packages['node_modules/widget-alias'] = {
    name: '@deck.gl/widgets',
    version: '9.4.0',
    link: true,
    resolved: 'packages/local-widget',
  };
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /locked version of @deck\.gl\/widgets/,
  );
});

test('reports canonical names for unversioned runtime aliases', async (t) => {
  const fixture = await createFixture(t);
  fixture.lock.packages['node_modules/runtime-alias'] = { name: '@scope/unversioned-runtime' };
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /Missing version for runtime package @scope\/unversioned-runtime/,
  );
});

for (const [path, entry] of [
  ['node_modules/uncovered-runtime', { version: '1.0.0' }],
  ['apps/demo/node_modules/@scope/uncovered-runtime', { version: '2.0.0', optional: true }],
  ['node_modules/parent/node_modules/uncovered-runtime', { version: '3.0.0', devOptional: true }],
]) {
  test(`rejects missing runtime notice coverage for ${path}`, async (t) => {
    const fixture = await createFixture(t);
    await writeDistributionNotices(fixture.destination, fixture.sourceRoot);
    fixture.lock.packages[path] = entry;
    await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);

    await assert.rejects(
      writeDistributionNotices(fixture.destination, fixture.sourceRoot),
      /Missing retained notices for runtime dependencies: .*uncovered-runtime@/,
    );
    await assertFileBytes(fixture.destination, fixture.files);
  });
}

test('does not mistake workspace links or dev-only tools for locked runtime dependencies', async (t) => {
  const fixture = await createFixture(t);
  fixture.lock.packages['node_modules/workspace-package'] = {
    link: true,
    resolved: 'packages/workspace-package',
  };
  fixture.lock.packages['node_modules/dev-only-tool'] = { version: '1.0.0', dev: true };
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await readDistributionNotices(fixture.sourceRoot);
});

test('does not let a dev-only copy hide an uncovered nested runtime dependency', async (t) => {
  const fixture = await createFixture(t);
  fixture.lock.packages['node_modules/uncovered-runtime'] = { version: '1.0.0', dev: true };
  fixture.lock.packages['node_modules/parent/node_modules/uncovered-runtime'] = {
    version: '2.0.0',
  };
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /Missing retained notices for runtime dependencies: uncovered-runtime@2\.0\.0/,
  );
});

test('rejects a runtime package without a usable version', async (t) => {
  const fixture = await createFixture(t);
  fixture.lock.packages['node_modules/unversioned-runtime'] = {};
  await writeFixtureJson(fixture, 'package-lock.json', fixture.lock);
  await assert.rejects(
    readDistributionNotices(fixture.sourceRoot),
    /Missing version for runtime package unversioned-runtime/,
  );
});

for (const target of ['missing.md', '../outside.md', '%2e%2e/outside.md', '/LICENSE']) {
  test(`rejects the invalid artifact-relative Markdown target ${target}`, async (t) => {
    const fixture = await createFixture(t);
    await writeFile(join(fixture.sourceRoot, 'THIRD_PARTY_NOTICES.md'), `[Invalid](${target})\n`);
    await assert.rejects(
      readDistributionNotices(fixture.sourceRoot),
      /does not resolve inside the artifact/,
    );
  });
}

test('rejects source and ancestor destinations without modifying canonical files', async (t) => {
  const fixture = await createFixture(t);
  for (const destination of [fixture.sourceRoot, join(fixture.temporaryRoot, 'notices')]) {
    await assert.rejects(
      writeDistributionNotices(destination, fixture.sourceRoot),
      /destination|source repository/i,
    );
    await assertFileBytes(fixture.sourceRoot, fixture.files);
  }
});

test('restricts staging to a dedicated notices directory', async (t) => {
  const fixture = await createFixture(t);
  const destination = join(fixture.temporaryRoot, 'artifacts', 'other-output');
  await mkdir(destination, { recursive: true });
  const sentinel = join(destination, 'keep.txt');
  await writeFile(sentinel, 'unrelated artifact');

  await assert.rejects(
    writeDistributionNotices(destination, fixture.sourceRoot),
    /destination|notices/i,
  );
  assert.equal(await readFile(sentinel, 'utf8'), 'unrelated artifact');
});

test('rejects a destination whose symlink ancestor resolves to the source repository', async (t) => {
  const fixture = await createFixture(t);
  const alias = join(fixture.temporaryRoot, 'source-alias');
  await symlink(dirname(fixture.sourceRoot), alias, 'dir');

  await assert.rejects(
    writeDistributionNotices(join(alias, 'notices'), fixture.sourceRoot),
    /destination|source repository|symbolic|symlink/i,
  );
  await assertFileBytes(fixture.sourceRoot, fixture.files);
});

test('refuses to stage into a root symlink without replacing it or changing its target', async (t) => {
  const fixture = await createFixture(t);
  const target = join(fixture.temporaryRoot, 'existing-output');
  await mkdir(target, { recursive: true });
  await mkdir(dirname(fixture.destination), { recursive: true });
  const original = Buffer.from('Keep the unrelated target unchanged.\r\n');
  await writeFile(join(target, 'keep.txt'), original);
  await symlink(target, fixture.destination, 'dir');

  await assert.rejects(
    writeDistributionNotices(fixture.destination, fixture.sourceRoot),
    /symbolic link/i,
  );
  assert.equal((await lstat(fixture.destination)).isSymbolicLink(), true);
  assert.deepEqual(await readdir(target), ['keep.txt']);
  assert.deepEqual(await readFile(join(target, 'keep.txt')), original);
});

test('rejects a root symlink even when it points to a complete notice bundle', async (t) => {
  const fixture = await createFixture(t);
  await writeDistributionNotices(fixture.destination, fixture.sourceRoot);
  await verifyDistributionNotices(fixture.destination, fixture.sourceRoot);
  const alias = join(fixture.temporaryRoot, 'linked-artifact', 'notices');
  await mkdir(dirname(alias), { recursive: true });
  await symlink(fixture.destination, alias, 'dir');

  await assert.rejects(verifyDistributionNotices(alias, fixture.sourceRoot), /symbolic link/i);
  assert.equal((await lstat(alias)).isSymbolicLink(), true);
  await assertFileBytes(fixture.destination, fixture.files);
});

/**
 * Creates a self-contained source tree with every retained-license family and no real repo writes.
 *
 * @param {import('node:test').TestContext} t Owning test, responsible for temporary tree cleanup.
 * @returns {Promise<object>} Paths, exact source bytes, and editable fixture metadata.
 */
async function createFixture(t) {
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'traces-gl-notices-test-'));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  const sourceRoot = join(temporaryRoot, 'notices', 'repository', 'notices');
  const destination = join(temporaryRoot, 'artifacts', 'notices');
  const licenseSources = [
    {
      packages: { '@deck.gl/widgets': '9.4.0' },
      files: {
        'deck-gl-widgets-LICENSE.txt': 'Synthetic deck.gl license\r\nCopyright © fixture\r\n',
      },
    },
    {
      packages: { react: '19.0.0', 'react-dom': '19.0.0' },
      files: { 'react-LICENSE.txt': 'Synthetic React MIT license\nLast line without newline' },
    },
    {
      packages: { 'apache-arrow': '17.0.0' },
      files: {
        'apache-arrow-LICENSE.txt': 'Synthetic Apache License 2.0\n\nTerms\n',
        'apache-arrow-NOTICE.txt': 'Synthetic Arrow NOTICE\r\nAttribution\n',
      },
    },
    {
      packages: { '@duckdb/duckdb-wasm': '1.32.0' },
      files: { 'duckdb-wasm-LICENSE.txt': 'Synthetic DuckDB MIT license\nCopyright fixture\n' },
    },
  ];
  const files = new Map([
    ['LICENSE', Buffer.from('Synthetic project MIT license\r\nCopyright © fixture\r\n')],
    [
      'THIRD_PARTY_NOTICES.md',
      Buffer.from(
        '# Notices\n[Project license](LICENSE)\n[Inventory](THIRD_PARTY_DEPENDENCIES.md#inventory)\n' +
          '[Fixtures](apps/demo/fixtures/PROVENANCE.md)\n[Retained licenses](third-party/README.md)\n',
      ),
    ],
    [
      'THIRD_PARTY_DEPENDENCIES.md',
      Buffer.from('# Inventory\n[Notices](THIRD_PARTY_NOTICES.md?raw=1#notices)\n'),
    ],
    [
      'apps/demo/fixtures/PROVENANCE.md',
      Buffer.from('# Fixtures\n[Notices](../../../THIRD_PARTY_NOTICES.md)\n'),
    ],
    [
      'third-party/README.md',
      Buffer.from(
        '# Retained licenses\n[Notices](../THIRD_PARTY_NOTICES.md)\n' +
          '[Arrow notice](licenses/apache-arrow-NOTICE.txt)\n[Manifest](license-sources.json)\n' +
          '[External license reference](https://example.org/license)\n[Local heading](#retained-licenses)\n',
      ),
    ],
  ]);
  files.set(
    'third-party/SOURCE_PROVENANCE.md',
    Buffer.from('# Source inventory\n[Retained licenses](README.md)\n'),
  );
  const manifest = {
    version: 1,
    entries: licenseSources.map((entry) => ({
      packages: entry.packages,
      files: Object.entries(entry.files).map(([name, text]) => {
        const path = 'third-party/licenses/' + name;
        const bytes = Buffer.from(text);
        files.set(path, bytes);
        return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
      }),
    })),
  };
  files.set(
    'third-party/license-sources.json',
    Buffer.from(JSON.stringify(manifest, null, 2) + '\n'),
  );
  const lock = {
    packages: {
      '': { name: 'fixture-workspace' },
      'packages/viewer/node_modules/@deck.gl/widgets': { version: '9.4.0' },
      'node_modules/react': { version: '19.0.0' },
      'apps/demo/node_modules/react-dom': { version: '19.0.0' },
      'apps/demo/node_modules/apache-arrow': { version: '17.0.0' },
      'packages/viewer/node_modules/example/node_modules/@duckdb/duckdb-wasm': {
        version: '1.32.0',
      },
    },
  };
  for (const [path, bytes] of files) {
    const target = join(sourceRoot, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  const fixture = { temporaryRoot, sourceRoot, destination, files, manifest, lock };
  await writeFixtureJson(fixture, 'package-lock.json', lock);
  return fixture;
}

/**
 * Asserts the complete expected file set retains its exact bytes in one temporary tree.
 *
 * @param {string} directory Root of the temporary source or staged artifact.
 * @param {Map<string, Buffer>} files Expected paths and bytes.
 */
async function assertFileBytes(directory, files) {
  for (const [path, expected] of files) {
    assert.deepEqual(await readFile(join(directory, path)), expected, path);
  }
}

/**
 * Rewrites only a test-owned metadata file to exercise validation failures.
 *
 * @param {{sourceRoot: string}} fixture Test-owned source root.
 * @param {string} path Repository-relative metadata path.
 * @param {object} value New test metadata.
 */
async function writeFixtureJson(fixture, path, value) {
  await writeFile(join(fixture.sourceRoot, path), JSON.stringify(value, null, 2) + '\n');
}

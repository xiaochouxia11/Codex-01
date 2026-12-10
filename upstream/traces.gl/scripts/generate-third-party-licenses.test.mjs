import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildInventory } from './generate-third-party-licenses.mjs';

test('includes root, workspace-local, and deeply nested external dependencies', () => {
  const inventory = buildInventory(
    {
      packages: {
        'node_modules/@deck.gl/core': { version: '9.4.0', license: 'MIT' },
        'apps/demo/node_modules/@deck.gl/widgets': { version: '9.4.0', license: 'MIT' },
        'packages/tracevis/node_modules/@deck.gl/react': { version: '9.4.0', license: 'MIT' },
        'packages/tracevis/node_modules/example/node_modules/@luma.gl/core': {
          version: '9.4.0',
          license: 'MIT',
        },
      },
    },
    {},
  );

  assert.deepEqual(
    inventory.rows.map(({ name }) => name),
    ['@deck.gl/core', '@deck.gl/react', '@deck.gl/widgets', '@luma.gl/core'],
  );
  assert.equal(inventory.runtimeCount, 4);
  assert.equal(inventory.developmentCount, 0);
  assert.deepEqual(inventory.licenseCounts, [['MIT', 4]]);
});

test('excludes workspace entries, links, and paths without a node_modules segment', () => {
  const inventory = buildInventory(
    {
      packages: {
        '': { name: 'workspace-root' },
        'apps/demo': { name: 'workspace-demo' },
        'packages/tracevis': { name: 'workspace-library' },
        'tools/not_node_modules/example': { name: 'not-an-installed-package' },
        'node_modules/traces.gl': {
          name: 'workspace-library',
          link: true,
          resolved: 'packages/tracevis',
        },
        'apps/demo/node_modules/traces.gl': { link: true, resolved: 'packages/tracevis' },
        'node_modules/external': { version: '1.0.0', license: 'MIT' },
      },
    },
    {},
  );

  assert.deepEqual(inventory.rows, [
    { name: 'external', version: '1.0.0', license: 'MIT', usage: 'runtime' },
  ]);
});

test('deduplicates package versions across workspaces with runtime usage taking precedence', () => {
  const entries = [
    ['node_modules/example', { version: '1.0.0', license: 'MIT', dev: true }],
    ['apps/demo/node_modules/example', { version: '1.0.0', license: 'MIT' }],
    ['packages/tracevis/node_modules/example', { version: '2.0.0', license: 'MIT', dev: true }],
  ];

  for (const orderedEntries of [entries, [...entries].reverse()]) {
    const inventory = buildInventory({ packages: Object.fromEntries(orderedEntries) }, {});
    assert.deepEqual(inventory.rows, [
      { name: 'example', version: '1.0.0', license: 'MIT', usage: 'runtime' },
      { name: 'example', version: '2.0.0', license: 'MIT', usage: 'development' },
    ]);
    assert.equal(inventory.runtimeCount, 1);
    assert.equal(inventory.developmentCount, 1);
    assert.deepEqual(inventory.licenseCounts, [['MIT', 2]]);
  }
});

for (const name of ['canonical-package', '@scope/canonical-package']) {
  test(`deduplicates root, scoped, and nested aliases by canonical name ${name}`, () => {
    const entries = [
      ['node_modules/package-alias', { name, version: '1.0.0', license: 'MIT', dev: true }],
      ['apps/demo/node_modules/@aliases/package-alias', { name, version: '1.0.0', license: 'MIT' }],
      ['node_modules/' + name, { version: '1.0.0', license: 'MIT', dev: true }],
      [
        'packages/tracevis/node_modules/parent/node_modules/nested-alias',
        { name, version: '2.0.0', license: 'MIT', dev: true },
      ],
    ];

    for (const orderedEntries of [entries, [...entries].reverse()]) {
      const inventory = buildInventory({ packages: Object.fromEntries(orderedEntries) }, {});
      assert.deepEqual(inventory.rows, [
        { name, version: '1.0.0', license: 'MIT', usage: 'runtime' },
        { name, version: '2.0.0', license: 'MIT', usage: 'development' },
      ]);
      assert.equal(inventory.runtimeCount, 1);
      assert.equal(inventory.developmentCount, 1);
      assert.deepEqual(inventory.licenseCounts, [['MIT', 2]]);
    }
  });
}

test('resolves aliased package licenses only through canonical, integrity-pinned overrides', () => {
  const lockfile = {
    packages: {
      'node_modules/package-alias': {
        name: '@scope/canonical-package',
        version: '1.0.0',
        integrity: 'sha512-fixture',
      },
      'apps/demo/node_modules/parent/node_modules/nested-alias': {
        name: '@scope/canonical-package',
        version: '1.0.0',
        integrity: 'sha512-fixture',
      },
    },
  };
  const override = {
    license: 'MIT',
    integrity: 'sha512-fixture',
    evidence: 'Synthetic package license evidence.',
  };
  const identity = '@scope/canonical-package@1.0.0';
  const inventory = buildInventory(lockfile, { [identity]: override });
  assert.deepEqual(inventory.rows, [
    { name: '@scope/canonical-package', version: '1.0.0', license: 'MIT', usage: 'runtime' },
  ]);
  assert.equal(inventory.overrideCount, 1);

  assert.throws(
    () => buildInventory(lockfile, { 'package-alias@1.0.0': override }),
    /Missing license metadata for @scope\/canonical-package@1\.0\.0/,
  );
  assert.throws(
    () =>
      buildInventory(lockfile, {
        [identity]: { ...override, integrity: 'sha512-changed' },
      }),
    /License override integrity mismatch for @scope\/canonical-package@1\.0\.0/,
  );
  assert.throws(
    () =>
      buildInventory(lockfile, {
        [identity]: override,
        'package-alias@1.0.0': override,
      }),
    /Unused license overrides: package-alias@1\.0\.0/,
  );
});

test('rejects conflicting licenses for aliases of the same canonical package version', () => {
  assert.throws(
    () =>
      buildInventory(
        {
          packages: {
            'node_modules/canonical-package': { version: '1.0.0', license: 'MIT' },
            'apps/demo/node_modules/package-alias': {
              name: 'canonical-package',
              version: '1.0.0',
              license: 'Apache-2.0',
            },
          },
        },
        {},
      ),
    /Conflicting licenses for canonical-package@1\.0\.0/,
  );
});

test('checks license evidence for nested dependencies instead of silently omitting them', () => {
  assert.throws(
    () =>
      buildInventory({ packages: { 'apps/demo/node_modules/example': { version: '1.0.0' } } }, {}),
    /Missing license metadata for example@1\.0\.0/,
  );
  assert.throws(
    () =>
      buildInventory(
        {
          packages: {
            'node_modules/example': { version: '1.0.0', license: 'MIT' },
            'apps/demo/node_modules/example': { version: '1.0.0', license: 'Apache-2.0' },
          },
        },
        {},
      ),
    /Conflicting licenses for example@1\.0\.0/,
  );
});

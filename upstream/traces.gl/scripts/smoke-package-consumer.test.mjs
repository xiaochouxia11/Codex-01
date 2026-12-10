import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

import {
  assertNoPackedTestArtifacts,
  createPackageConsumerNpmEnvironment,
} from './smoke-package-consumer.mjs';

const execFileAsync = promisify(execFile);
const publicRegistry = 'https://registry.npmjs.org/';
const configuredRegistry = 'https://registry.example.test/npm/';

test('allows production files and reusable test stubs in the package', () => {
  assert.doesNotThrow(() =>
    assertNoPackedTestArtifacts([
      { path: 'README.md' },
      { path: 'dist/trace.js' },
      { path: 'dist/trace.d.ts' },
      { path: 'dist/test-stubs/synthetic-arrow-trace.js' },
      { path: 'dist/trace.benchmark.js' },
    ]),
  );
});

test('rejects test and benchmark artifacts in the package', () => {
  for (const path of [
    'dist/trace.test.js',
    'dist/trace.test.d.ts',
    'dist/trace.spec.cjs',
    'dist/trace.bench.mjs',
    'dist/trace.bench.d.mts',
    'dist/trace.bench.js.map',
    'dist/trace.bench.d.ts.map',
    'dist/trace.bench.tsx',
  ]) {
    assert.throws(
      () => assertNoPackedTestArtifacts([{ path }]),
      /tarball excludes test and benchmark artifacts/,
      path,
    );
  }
});

test('requires a valid packed-file inventory', () => {
  assert.throws(() => assertNoPackedTestArtifacts(undefined), /reports its file inventory/);
  assert.throws(() => assertNoPackedTestArtifacts([{}]), /file inventory contains paths/);
});

test('uses public npm when no registry is configured', async (t) => {
  const { environment, registry } = await readNpmRegistry(t);
  assert.equal(registry, publicRegistry);
  assert.equal(Object.keys(environment).some(isRegistryKey), false);
});

for (const key of ['npm_config_registry', 'NPM_CONFIG_REGISTRY', 'NpM_CoNfIg_ReGiStRy']) {
  test(`honors the inherited ${key} registry`, async (t) => {
    const { environment, registry } = await readNpmRegistry(t, { [key]: configuredRegistry });
    assert.equal(registry, configuredRegistry);
    assert.deepEqual(
      Object.entries(environment).filter(([name]) => isRegistryKey(name)),
      [[key, configuredRegistry]],
    );
  });
}

test('honors the configured npm user registry', async (t) => {
  const { registry } = await readNpmRegistry(t, {}, `registry=${configuredRegistry}\n`);
  assert.equal(registry, configuredRegistry);
});

test('leaves empty registry values for npm to ignore', async (t) => {
  const { environment, registry } = await readNpmRegistry(t, { NPM_CONFIG_REGISTRY: '' });
  assert.equal(registry, publicRegistry);
  assert.equal(environment.NPM_CONFIG_REGISTRY, '');
  assert.equal(environment.npm_config_registry, undefined);
});

test('does not introduce a precedence rule for conflicting registry aliases', () => {
  const parent = {
    NPM_CONFIG_REGISTRY: 'https://first.example.test/npm/',
    npm_config_registry: 'https://second.example.test/npm/',
  };
  const environment = createPackageConsumerNpmEnvironment(parent);

  // npm and operating systems handle case-insensitive aliases differently. Preserve the caller's
  // configuration without adding another value; callers should not set conflicting aliases.
  assert.deepEqual(
    Object.entries(environment).filter(([name]) => isRegistryKey(name)),
    Object.entries(parent),
  );
});

test('copies the environment and preserves the temporary consumer lockfile policy', () => {
  const parent = { EXAMPLE_SETTING: 'kept', npm_config_package_lock: 'true' };
  const environment = createPackageConsumerNpmEnvironment(parent);

  assert.notEqual(environment, parent);
  assert.deepEqual(parent, { EXAMPLE_SETTING: 'kept', npm_config_package_lock: 'true' });
  assert.deepEqual(environment, { EXAMPLE_SETTING: 'kept', npm_config_package_lock: 'false' });
});

/**
 * Reads npm's effective registry without installing packages or accessing the network.
 *
 * @param {import('node:test').TestContext} t Current test context.
 * @param {NodeJS.ProcessEnv} registryEnvironment Registry variables to add to the isolated environment.
 * @param {string} userConfig Contents of the isolated npm user configuration.
 * @returns {Promise<{ environment: NodeJS.ProcessEnv, registry: string }>} Child environment and npm result.
 */
async function readNpmRegistry(t, registryEnvironment = {}, userConfig = '') {
  const directory = await mkdtemp(join(tmpdir(), 'traces-gl-package-registry-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const userConfigPath = join(directory, 'user.npmrc');
  const globalConfigPath = join(directory, 'global.npmrc');
  await writeFile(userConfigPath, userConfig);
  await writeFile(globalConfigPath, '');

  const parent = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !isRegistryKey(name)),
  );
  Object.assign(parent, registryEnvironment);
  const environment = createPackageConsumerNpmEnvironment(parent);
  const { stdout } = await execFileAsync(
    'npm',
    [
      'config',
      'get',
      'registry',
      `--userconfig=${userConfigPath}`,
      `--globalconfig=${globalConfigPath}`,
      '--offline',
      '--no-update-notifier',
    ],
    { cwd: directory, env: environment },
  );
  return { environment, registry: stdout.trim() };
}

/**
 * Identifies npm's case-insensitive registry environment option.
 *
 * @param {string} name Environment variable name.
 * @returns {boolean} Whether the name configures npm's registry.
 */
function isRegistryKey(name) {
  return /^npm_config_registry$/i.test(name);
}

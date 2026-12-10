import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePaths = [
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'THIRD_PARTY_DEPENDENCIES.md',
  'apps/demo/fixtures/PROVENANCE.md',
  'third-party/README.md',
  'third-party/license-sources.json',
  'third-party/SOURCE_PROVENANCE.md',
];

/**
 * Reads the canonical notice bundle, verifying retained license hashes and package versions.
 *
 * @param {string} sourceRoot Repository containing canonical notice files.
 * @returns {Promise<Map<string, Buffer>>} Exact bytes keyed by repository-relative path.
 */
export async function readDistributionNotices(sourceRoot = repositoryRoot) {
  const files = new Map();
  for (const path of sourcePaths) {
    files.set(path, await readFile(resolve(sourceRoot, path)));
  }
  const manifest = JSON.parse(files.get('third-party/license-sources.json').toString('utf8'));
  const lock = JSON.parse(await readFile(resolve(sourceRoot, 'package-lock.json'), 'utf8'));
  if (manifest.version !== 1 || !Array.isArray(manifest.entries) || !lock.packages) {
    throw new Error('Unsupported notice manifest or missing lockfile packages.');
  }
  for (const entry of manifest.entries) {
    assertPackageVersions(entry.packages, lock.packages);
    if (!Array.isArray(entry.files) || entry.files.length === 0) {
      throw new Error('Each retained-license entry must name its source files.');
    }
    for (const file of entry.files) {
      if (
        typeof file.path !== 'string' ||
        !/^third-party\/licenses\/[\w.-]+$/.test(file.path) ||
        files.has(file.path)
      ) {
        throw new Error('Invalid or repeated retained-license path.');
      }
      const content = await readFile(resolve(sourceRoot, file.path));
      if (createHash('sha256').update(content).digest('hex') !== file.sha256) {
        throw new Error('Retained license checksum mismatch: ' + file.path);
      }
      files.set(file.path, content);
    }
  }
  assertRuntimeNoticeCoverage(manifest.entries, lock.packages);
  assertLocalLinks(files);
  return files;
}

/**
 * Stages an exact notice bundle in a dedicated generated directory, removing obsolete copies.
 *
 * @param {string} destination Generated directory, never a source directory or its ancestor.
 * @param {string} sourceRoot Repository containing canonical notice files.
 * @returns {Promise<void>} Resolves after all canonical bytes have been written.
 */
export async function writeDistributionNotices(destination, sourceRoot = repositoryRoot) {
  const files = await readDistributionNotices(sourceRoot);
  const destinationInfo = await lstat(destination).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (destinationInfo?.isSymbolicLink()) {
    throw new Error('The notice destination must not be a symbolic link.');
  }
  const realDestination = await resolvePlannedPath(resolve(destination));
  const sourceFromDestination = relative(realDestination, await realpath(sourceRoot));
  if (
    basename(resolve(destination)) !== 'notices' ||
    !sourceFromDestination ||
    (sourceFromDestination !== '..' &&
      !sourceFromDestination.startsWith('../') &&
      !sourceFromDestination.startsWith('..\\') &&
      !isAbsolute(sourceFromDestination))
  ) {
    throw new Error(
      'Use a generated notices directory that does not contain the source repository.',
    );
  }
  // The CLI only supplies the dedicated, generated notices directories listed below.
  await rm(realDestination, { recursive: true, force: true });
  for (const [path, content] of files) {
    const output = resolve(realDestination, path);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, content);
  }
}

/**
 * Verifies the actual artifact has every current notice byte and no stale extra files.
 *
 * @param {string} destination Notice directory inside the package or built website.
 * @param {string} sourceRoot Repository containing canonical notice files.
 * @returns {Promise<void>} Resolves only for an exact, current notice bundle.
 */
export async function verifyDistributionNotices(destination, sourceRoot = repositoryRoot) {
  const expected = await readDistributionNotices(sourceRoot);
  const actualPaths = await collectFiles(destination);
  if (JSON.stringify(actualPaths.sort()) !== JSON.stringify([...expected.keys()].sort())) {
    throw new Error('Missing or unexpected distribution notices in ' + destination);
  }
  for (const [path, content] of expected) {
    if (!content.equals(await readFile(resolve(destination, path)))) {
      throw new Error('Stale distribution notice: ' + path + '. Rebuild the artifact.');
    }
  }
}

/**
 * Rejects stale source-version claims when the locked dependencies change.
 *
 * @param {Record<string, string | string[]>} expected Exact versions covered by retained license evidence.
 * @param {Record<string, {name?: string, version?: string, link?: boolean}>} packages Lockfile package entries.
 */
function assertPackageVersions(expected, packages) {
  if (!expected || typeof expected !== 'object' || Object.keys(expected).length === 0) {
    throw new Error('Retained licenses must identify their covered packages.');
  }
  for (const [name, version] of Object.entries(expected)) {
    const versions = Array.isArray(version) ? version : [version];
    const matches = Object.entries(packages).filter(
      ([path, entry]) => getLockfilePackageName(path, entry) === name,
    );
    const actualVersions = new Set(matches.map(([, entry]) => entry.version));
    if (
      versions.length === 0 ||
      versions.some((value) => typeof value !== 'string' || !value) ||
      new Set(versions).size !== versions.length ||
      actualVersions.size !== versions.length ||
      versions.some((value) => !actualVersions.has(value))
    ) {
      throw new Error('Review retained license evidence for the locked version of ' + name);
    }
  }
}

/**
 * Requires a retained-text record for every locked runtime package version.
 *
 * This is a minimum coverage check, not a bundled-code inventory: website code
 * marked as development-only and components embedded in workers/Wasm still need
 * separate review. Workspace links are first-party sources, not npm packages.
 *
 * @param {Array<{packages: Record<string, string | string[]>}>} entries Retained notice records.
 * @param {Record<string, {name?: string, version?: string, link?: boolean, dev?: boolean}>} packages Locked packages.
 */
function assertRuntimeNoticeCoverage(entries, packages) {
  const covered = new Set();
  for (const entry of entries) {
    for (const [name, version] of Object.entries(entry.packages)) {
      for (const value of Array.isArray(version) ? version : [version]) {
        covered.add(name + '@' + value);
      }
    }
  }
  const missing = new Set();
  for (const [path, entry] of Object.entries(packages)) {
    if (entry.dev) continue;
    const name = getLockfilePackageName(path, entry);
    if (name === null) continue;
    if (typeof entry.version !== 'string' || !entry.version) {
      throw new Error('Missing version for runtime package ' + name);
    }
    const identity = name + '@' + entry.version;
    if (!covered.has(identity)) missing.add(identity);
  }
  if (missing.size > 0) {
    throw new Error(
      'Missing retained notices for runtime dependencies: ' + [...missing].sort().join(', '),
    );
  }
}

/**
 * Resolves a canonical npm package name, excluding workspace sources and links.
 *
 * @param {string} path Lockfile installation path, possibly using an npm alias.
 * @param {{name?: string, link?: boolean}} entry Locked package metadata.
 * @returns {string | null} Canonical package name, or null for non-package entries.
 */
function getLockfilePackageName(path, entry) {
  if (entry.link || !/(?:^|\/)node_modules\//.test(path)) return null;
  return entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
}

/**
 * Keeps repository-relative Markdown links navigable inside both distribution artifacts.
 *
 * @param {Map<string, Buffer>} files Canonical files mirrored into the artifact.
 */
function assertLocalLinks(files) {
  for (const [path, content] of files) {
    if (!path.endsWith('.md')) continue;
    for (const match of content.toString('utf8').matchAll(/\[[^\]]*\]\(([^\s)]+)\)/g)) {
      const target = match[1];
      if (/^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith('#')) continue;
      const targetPath = decodeURIComponent(target.split(/[?#]/)[0]);
      const resolved = posix.normalize(posix.join(posix.dirname(path), targetPath));
      if (posix.isAbsolute(targetPath) || !files.has(resolved)) {
        throw new Error(
          'Notice link does not resolve inside the artifact: ' + path + ' -> ' + target,
        );
      }
    }
  }
}

/**
 * Lists generated files without following links out of the notice bundle.
 *
 * @param {string} directory Artifact directory to inspect.
 * @param {string} prefix Relative directory prefix.
 * @returns {Promise<string[]>} Relative regular-file paths.
 */
async function collectFiles(directory, prefix = '') {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error('Distribution notices must use a real directory, not a symbolic link.');
  }
  const paths = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) {
      paths.push(...(await collectFiles(resolve(directory, entry.name), path + '/')));
    } else if (entry.isFile()) {
      paths.push(path);
    } else {
      throw new Error('Distribution notices must contain only regular files: ' + path);
    }
  }
  return paths;
}

/**
 * Resolves existing ancestors even when a generated destination has not been created yet.
 *
 * @param {string} path Absolute destination path.
 * @returns {Promise<string>} Canonical path without an unresolved symbolic-link ancestor.
 */
async function resolvePlannedPath(path) {
  try {
    return await realpath(path);
  } catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error;
    return resolve(await resolvePlannedPath(dirname(path)), basename(path));
  }
}

/** Runs the build/pack checks for the explicitly owned generated directories. */
async function main() {
  const [mode, target, ...extra] = process.argv.slice(2);
  const checkSource = mode === '--check' && target === 'source';
  const destinations = {
    package: 'packages/tracevis/dist/notices',
    website: 'apps/website/static/notices',
    'website-build': 'apps/website/build/notices',
  };
  if (
    !['--write', '--check'].includes(mode) ||
    (!Object.hasOwn(destinations, target) && !checkSource) ||
    extra.length ||
    (mode === '--write' && target === 'website-build')
  ) {
    throw new Error(
      'Usage: distribution-notices.mjs --write package|website OR --check source|package|website|website-build',
    );
  }
  execFileSync(
    process.execPath,
    [resolve(repositoryRoot, 'scripts/generate-third-party-licenses.mjs'), '--check'],
    { stdio: 'pipe' },
  );
  execFileSync(process.execPath, [resolve(repositoryRoot, 'scripts/check-source-provenance.mjs')], {
    stdio: 'pipe',
  });
  if (checkSource) {
    await readDistributionNotices();
    process.stderr.write('Verified canonical notices and locked runtime coverage\n');
    return;
  }
  const destination = resolve(repositoryRoot, destinations[target]);
  if (mode === '--write') {
    await writeDistributionNotices(destination);
  } else {
    await verifyDistributionNotices(destination);
  }
  // Keep npm pack --json output machine-readable when this runs as a prepack hook.
  process.stderr.write(
    (mode === '--write' ? 'Staged ' : 'Verified ') + destinations[target] + '\n',
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

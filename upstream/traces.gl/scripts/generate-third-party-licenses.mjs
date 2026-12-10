import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOCKFILE_PATH = resolve(REPOSITORY_ROOT, 'package-lock.json');
const OVERRIDES_PATH = resolve(REPOSITORY_ROOT, 'scripts/third-party-license-overrides.json');
const OUTPUT_PATH = resolve(REPOSITORY_ROOT, 'THIRD_PARTY_DEPENDENCIES.md');
const CODE = String.fromCharCode(96);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

/**
 * Builds one stable package/version inventory from npm lockfile package entries.
 *
 * @param {{ packages?: Record<string, object> }} lockfile Parsed npm lockfile.
 * @param {Record<string, object>} overrides Exact legacy-license overrides.
 * @returns {{
 *   rows: Array<{ name: string, version: string, license: string, usage: string }>,
 *   runtimeCount: number,
 *   developmentCount: number,
 *   licenseCounts: Array<[string, number]>,
 *   overrideCount: number
 * }} Deduplicated, sorted inventory and summary counts.
 */
export function buildInventory(lockfile, overrides) {
  if (!lockfile.packages || typeof lockfile.packages !== 'object') {
    throw new Error('package-lock.json does not contain a packages map.');
  }

  const rowsByIdentity = new Map();
  const usedOverrideKeys = new Set();

  for (const [packagePath, packageEntry] of Object.entries(lockfile.packages)) {
    if (!/(?:^|\/)node_modules\//.test(packagePath) || packageEntry.link) {
      continue;
    }

    const name = packageEntry.name ?? getPackageName(packagePath);
    const version = packageEntry.version;
    if (!version) {
      throw new Error('Missing version for lockfile package ' + packagePath + '.');
    }

    const identity = name + '@' + version;
    const license = resolveLicense(identity, packageEntry, overrides, usedOverrideKeys);
    const usage = packageEntry.dev ? 'development' : 'runtime';
    const existingRow = rowsByIdentity.get(identity);

    if (existingRow) {
      if (existingRow.license !== license) {
        throw new Error('Conflicting licenses for ' + identity + '.');
      }
      if (usage === 'runtime') {
        existingRow.usage = usage;
      }
      continue;
    }

    rowsByIdentity.set(identity, { name, version, license, usage });
  }

  const unusedOverrideKeys = Object.keys(overrides).filter((key) => !usedOverrideKeys.has(key));
  if (unusedOverrideKeys.length > 0) {
    throw new Error('Unused license overrides: ' + unusedOverrideKeys.join(', ') + '.');
  }

  const rows = [...rowsByIdentity.values()].sort(compareRows);
  const licenseCounts = new Map();
  for (const row of rows) {
    licenseCounts.set(row.license, (licenseCounts.get(row.license) ?? 0) + 1);
  }

  return {
    rows,
    runtimeCount: rows.filter((row) => row.usage === 'runtime').length,
    developmentCount: rows.filter((row) => row.usage === 'development').length,
    licenseCounts: [...licenseCounts.entries()].sort(compareLicenseCounts),
    overrideCount: usedOverrideKeys.size,
  };
}

/** Generates or checks the lockfile-derived third-party dependency-license inventory. */
async function main() {
  const mode = parseMode(process.argv.slice(2));
  const lockfileText = await readFile(LOCKFILE_PATH, 'utf8');
  const lockfile = JSON.parse(lockfileText);
  const overrides = JSON.parse(await readFile(OVERRIDES_PATH, 'utf8'));
  const inventory = buildInventory(lockfile, overrides);
  const output = renderInventory(inventory, sha256(lockfileText));

  if (mode === 'write') {
    await writeFile(OUTPUT_PATH, output);
    process.stdout.write('Wrote ' + relativePath(OUTPUT_PATH) + '\n');
    return;
  }

  const currentOutput = await readFile(OUTPUT_PATH, 'utf8').catch(() => '');
  if (currentOutput !== output) {
    throw new Error(
      relativePath(OUTPUT_PATH) + ' is stale. Run npm run licenses:generate and commit the result.',
    );
  }
  process.stdout.write('Verified ' + relativePath(OUTPUT_PATH) + '\n');
}

/**
 * Parses the supported CLI mode.
 *
 * @param {string[]} args CLI arguments.
 * @returns {'check' | 'write'} Selected mode.
 */
function parseMode(args) {
  if (args.length !== 1 || !['--check', '--write'].includes(args[0])) {
    throw new Error('Usage: node scripts/generate-third-party-licenses.mjs --check|--write');
  }
  return args[0].slice(2);
}

/**
 * Resolves one package license from lockfile metadata or an integrity-pinned override.
 *
 * @param {string} identity Package identity in name-at-version form.
 * @param {{ license?: string, integrity?: string }} packageEntry Lockfile package entry.
 * @param {Record<string, { license?: string, integrity?: string, evidence?: string }>} overrides Exact legacy-license overrides.
 * @param {Set<string>} usedOverrideKeys Mutable set receiving used override identities.
 * @returns {string} SPDX license identifier or expression.
 */
function resolveLicense(identity, packageEntry, overrides, usedOverrideKeys) {
  if (typeof packageEntry.license === 'string' && packageEntry.license.trim()) {
    const license = packageEntry.license.trim();
    assertResolvedLicense(identity, license);
    return license;
  }

  const override = overrides[identity];
  if (!override) {
    throw new Error('Missing license metadata for ' + identity + '.');
  }
  if (!packageEntry.integrity || packageEntry.integrity !== override.integrity) {
    throw new Error('License override integrity mismatch for ' + identity + '.');
  }
  if (!override.license || !override.evidence) {
    throw new Error('Incomplete license override for ' + identity + '.');
  }

  usedOverrideKeys.add(identity);
  assertResolvedLicense(identity, override.license);
  return override.license;
}

/**
 * Rejects unresolved package license labels before they enter the checked-in inventory.
 *
 * @param {string} identity Package identity in name-at-version form.
 * @param {string} license Candidate license identifier or expression.
 */
function assertResolvedLicense(identity, license) {
  if (/^(UNKNOWN|UNLICENSED|SEE LICENSE IN)/i.test(license)) {
    throw new Error('Unresolved license metadata for ' + identity + ': ' + license + '.');
  }
}

/**
 * Extracts the package name from a lockfile package path.
 *
 * @param {string} packagePath Lockfile path containing a root or nested node_modules segment.
 * @returns {string} Scoped or unscoped npm package name.
 */
function getPackageName(packagePath) {
  const marker = 'node_modules/';
  const markerIndex = packagePath.lastIndexOf(marker);
  return packagePath.slice(markerIndex + marker.length);
}

/**
 * Renders the checked-in Markdown inventory.
 *
 * @param {{
 *   rows: Array<{ name: string, version: string, license: string, usage: string }>,
 *   runtimeCount: number,
 *   developmentCount: number,
 *   licenseCounts: Array<[string, number]>,
 *   overrideCount: number
 * }} inventory Parsed dependency inventory.
 * @param {string} lockfileHash SHA-256 of the exact source lockfile bytes.
 * @returns {string} Stable Markdown content.
 */
function renderInventory(inventory, lockfileHash) {
  const summaryRows = inventory.licenseCounts
    .map(([license, count]) => '| ' + code(license) + ' | ' + count + ' |')
    .join('\n');
  const packageRows = inventory.rows
    .map(
      (row) =>
        '| ' +
        code(row.name) +
        ' | ' +
        code(row.version) +
        ' | ' +
        code(row.license) +
        ' | ' +
        row.usage +
        ' |',
    )
    .join('\n');

  return [
    '# Third-party dependency licenses',
    '',
    '<!-- Generated by scripts/generate-third-party-licenses.mjs. Do not edit by hand. -->',
    '',
    'This inventory is generated from the exact ' +
      code('package-lock.json') +
      ' committed in this repository.',
    'It covers every external package/version recorded in the lockfile, including runtime and',
    "development/build dependencies, and excludes local workspace links. The lockfile's published",
    'license metadata is used directly; ' +
      inventory.overrideCount +
      ' legacy packages without a modern',
    code('license') +
      ' field use integrity-pinned evidence in ' +
      code('scripts/third-party-license-overrides.json') +
      '.',
    '',
    '- Lockfile SHA-256: ' + code(lockfileHash),
    '- Unique external package versions: ' + inventory.rows.length,
    '- Runtime package versions: ' + inventory.runtimeCount,
    '- Development/build-only package versions: ' + inventory.developmentCount,
    '',
    'Regenerate with ' +
      code('npm run licenses:generate') +
      '. Verify with ' +
      code('npm run licenses:check') +
      '.',
    'Any missing license metadata, changed override integrity, stale override, or stale generated file',
    'fails verification so dependency changes cannot silently bypass review.',
    'This inventory reports package metadata; it is not a legal compatibility determination.',
    '',
    '## License summary',
    '',
    '| License | Packages |',
    '| --- | ---: |',
    summaryRows,
    '',
    '## Package inventory',
    '',
    '| Package | Version | License | Usage |',
    '| --- | --- | --- | --- |',
    packageRows,
    '',
  ].join('\n');
}

/**
 * Wraps generated text in Markdown code ticks.
 *
 * @param {string} value Text to render as code.
 * @returns {string} Markdown code span.
 */
function code(value) {
  return CODE + escapeTableCell(value) + CODE;
}

/**
 * Computes a lowercase SHA-256 digest.
 *
 * @param {string} value UTF-8 text to hash.
 * @returns {string} Lowercase hexadecimal digest.
 */
function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Escapes Markdown table separators in generated cells.
 *
 * @param {string} value Table cell value.
 * @returns {string} Escaped table cell value.
 */
function escapeTableCell(value) {
  return value.replaceAll('|', '\\|');
}

/**
 * Compares inventory rows by package name, version, then usage.
 *
 * @param {{ name: string, version: string, usage: string }} left Left row.
 * @param {{ name: string, version: string, usage: string }} right Right row.
 * @returns {number} Sort comparison result.
 */
function compareRows(left, right) {
  return (
    left.name.localeCompare(right.name) ||
    left.version.localeCompare(right.version) ||
    left.usage.localeCompare(right.usage)
  );
}

/**
 * Compares license summary rows by descending count and then license text.
 *
 * @param {[string, number]} left Left summary row.
 * @param {[string, number]} right Right summary row.
 * @returns {number} Sort comparison result.
 */
function compareLicenseCounts(left, right) {
  return right[1] - left[1] || left[0].localeCompare(right[0]);
}

/**
 * Returns a repository-relative path for human-readable diagnostics.
 *
 * @param {string} absolutePath Absolute repository file path.
 * @returns {string} Repository-relative path.
 */
function relativePath(absolutePath) {
  return absolutePath.slice(REPOSITORY_ROOT.length + 1);
}

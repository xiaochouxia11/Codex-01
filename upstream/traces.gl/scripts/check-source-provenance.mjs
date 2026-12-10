import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDirectory = 'packages/tracevis/src/community';
const inventoryPath = 'third-party/SOURCE_PROVENANCE.md';
const inventoryDirectories = ['infovis-layers', 'panels', 'widgets', 'trace-layers/arrow-utils'];
const classifications = new Set([
  'import',
  'adapter',
  'adapted',
  'public-baseline',
  'project-authored',
  'public-counterpart',
  'unresolved',
]);
const additionalReviewedFiles = new Set([
  'trace-layers/loaders/arrow-table-transport.test.ts',
  'trace-layers/loaders/request-utils/request-scheduler.test.ts',
  'trace-layers/trace/loaders/perfetto-trace-loader/perfetto-trace.ts',
  'trace-layers/trace/loaders/perfetto-trace-loader/perfetto-trace.test.ts',
]);
const evidenceStates = new Set(['recorded', 'pending']);
const pinnedSource = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[a-f\d]{40}\/.+$/;
const attributionHeader =
  /^\s*(?:\/{2,}|\/\*+|\*+)\s*(?:SPDX-License-Identifier:|Copyright\s|(?:Adapted|Ported|Copied|Forked|Derived) from|Based on)/im;

/**
 * Validates the human-maintained, six-column source ledger, including recorded import groups.
 * A recorded source mapping is evidence, never a legal or publication approval.
 *
 * @param {string} markdown Canonical source-provenance document.
 * @param {string[]} expectedPaths Files requiring an explicit inventory path.
 * @returns {{total: number, recorded: number, pending: number}} Per-file evidence counts.
 */
export function validateSourceProvenance(markdown, expectedPaths) {
  const rows = new Map();
  for (const line of markdown.split('\n')) {
    const row = line.trim();
    if (!row.startsWith('|')) continue;
    const cells = row
      .split('|')
      .slice(1)
      .map((cell) => cell.trim());
    // Recognize malformed inventory rows too, rather than silently ignoring bad path markup.
    if (!cells[0].includes('`') && !classifications.has(cells[1])) continue;
    if (
      !row.endsWith('|') ||
      cells.pop() !== '' ||
      cells.length !== 6 ||
      cells.some((cell) => !cell)
    ) {
      throw new Error('Source inventory rows must have six nonempty columns.');
    }
    const [pathCell, classification, source, license, changes, state] = cells;
    const paths = parseSourceInventoryPaths(pathCell);
    const pathLabel = paths.join(', ');
    if (!classifications.has(classification) || !evidenceStates.has(state)) {
      throw new Error('Unknown source classification or evidence state: ' + pathLabel);
    }
    if (paths.length > 1 && (classification !== 'import' || state !== 'recorded')) {
      throw new Error('Grouped source inventory paths must be recorded imports: ' + pathLabel);
    }
    const references = [...source.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]);
    if (
      (source !== '—' && references.length === 0) ||
      references.some((reference) => !pinnedSource.test(reference))
    ) {
      throw new Error('Public source evidence must use a commit-pinned file URL: ' + pathLabel);
    }
    if (
      state === 'recorded' &&
      (!['import', 'adapter', 'adapted', 'public-baseline', 'project-authored'].includes(
        classification,
      ) ||
        (references.length === 0 && classification !== 'project-authored') ||
        /unconfirmed|unknown|pending|not established/i.test(license) ||
        /^(?:—|-|n\/a|none)$/i.test(license))
    ) {
      throw new Error('Recorded evidence needs an identified source and license: ' + pathLabel);
    }
    if (changes === '—' || changes === '-') {
      throw new Error('Describe the differences or remaining origin question: ' + pathLabel);
    }
    for (const path of paths) {
      if (rows.has(path)) throw new Error('Duplicate source inventory path: ' + path);
      rows.set(path, state);
    }
  }
  const expected = new Set(expectedPaths);
  const missing = expectedPaths.filter((path) => !rows.has(path));
  const extra = [...rows.keys()].filter((path) => !expected.has(path));
  if (missing.length || extra.length) {
    throw new Error(
      'Source inventory coverage mismatch. Missing: ' +
        (missing.join(', ') || 'none') +
        '. Unexpected: ' +
        (extra.join(', ') || 'none'),
    );
  }
  const pending = [...rows.values()].filter((state) => state === 'pending').length;
  return { total: rows.size, recorded: rows.size - pending, pending };
}

/**
 * Lists the entire copied/shared-helper area, including tests, docs and disabled files,
 * plus explicitly reviewed files and attribution headers elsewhere in the community source tree.
 * This is a coverage guard, not a detector for unattributed copies.
 *
 * @param {string} sourceRoot Repository whose source inventory is being checked.
 * @returns {Promise<string[]>} Sorted paths relative to the community source directory.
 */
export async function collectSourceProvenancePaths(sourceRoot = repositoryRoot) {
  const root = resolve(sourceRoot, sourceDirectory);
  const paths = await collectFiles(root);
  const included = [];
  for (const path of paths) {
    if (
      inventoryDirectories.some((directory) => path.startsWith(directory + '/')) ||
      additionalReviewedFiles.has(path)
    ) {
      included.push(path);
    } else if (/\.[cm]?[jt]sx?$/.test(path)) {
      const source = await readFile(resolve(root, path), 'utf8');
      if (attributionHeader.test(source.slice(0, 8192))) included.push(path);
    }
  }
  return included.sort();
}

/**
 * Checks the exact local bytes covered by full-source public-baseline comparisons.
 * This offline freshness check does not fetch upstream files or establish authorship.
 *
 * @param {string} markdown Canonical source-provenance document.
 * @param {string} sourceRoot Repository containing the reviewed source files.
 * @returns {Promise<number>} Number of current full-source comparison fingerprints.
 */
export async function verifySourceProvenanceFingerprints(markdown, sourceRoot = repositoryRoot) {
  const reviewedPaths = new Set();
  for (const line of markdown.split('\n')) {
    if (!line.trim().startsWith('|') || !line.includes('Full-source SHA-256:')) continue;
    const cells = line
      .trim()
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    const paths = parseSourceInventoryPaths(cells[0]);
    validateSourceProvenance(line, paths);
    const fingerprints = [...cells[4].matchAll(/Full-source SHA-256: `([a-f\d]{64})`/g)];
    if (
      paths.length !== 1 ||
      cells[1] !== 'public-baseline' ||
      cells[5] !== 'recorded' ||
      cells[4].split('Full-source SHA-256:').length !== 2 ||
      fingerprints.length !== 1 ||
      reviewedPaths.has(paths[0])
    ) {
      throw new Error('Invalid full-source comparison fingerprint: ' + paths.join(', '));
    }
    const content = await readFile(resolve(sourceRoot, sourceDirectory, paths[0]));
    if (createHash('sha256').update(content).digest('hex') !== fingerprints[0][1]) {
      throw new Error('Source changed; repeat the full-source comparison for ' + paths[0]);
    }
    reviewedPaths.add(paths[0]);
  }
  return reviewedPaths.size;
}

/**
 * Parses only explicit backticked paths separated by commas and validates each canonical path.
 *
 * @param {string} pathCell Complete first cell of one inventory row.
 * @returns {string[]} Individual paths in their declared order.
 */
function parseSourceInventoryPaths(pathCell) {
  if (!/^`[^`\r\n]+`(?:[ \t]*,[ \t]*`[^`\r\n]+`)*$/.test(pathCell)) {
    throw new Error(
      'Source inventory paths must be explicit backticked paths separated by commas.',
    );
  }
  const paths = [...pathCell.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  for (const path of paths) {
    if (
      posix.isAbsolute(path) ||
      path.includes('\\') ||
      path.split('/').includes('..') ||
      posix.normalize(path) !== path ||
      !path.includes('/')
    ) {
      throw new Error('Invalid source inventory path: ' + path);
    }
  }
  return paths;
}

/**
 * Lists repository source files without following symbolic links.
 *
 * @param {string} directory Source directory to inspect.
 * @param {string} prefix Relative path from the owning source directory.
 * @returns {Promise<string[]>} Source paths, including noncompiled supporting material.
 */
async function collectFiles(directory, prefix = '') {
  const paths = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) {
      paths.push(...(await collectFiles(resolve(directory, entry.name), path + '/')));
    } else if (entry.isFile()) {
      paths.push(path);
    } else {
      throw new Error('Source inventory does not follow special files or links: ' + path);
    }
  }
  return paths;
}

/** Runs the coverage check without claiming that pending source evidence is approved. */
async function main() {
  if (process.argv.length > 2) throw new Error('Usage: node scripts/check-source-provenance.mjs');
  const markdown = await readFile(resolve(repositoryRoot, inventoryPath), 'utf8');
  const summary = validateSourceProvenance(markdown, await collectSourceProvenancePaths());
  const fingerprints = await verifySourceProvenanceFingerprints(markdown);
  process.stdout.write(
    `Source inventory: ${summary.total} paths; ${summary.recorded} source mappings recorded; ` +
      `${summary.pending} file-level records pending. This is not release clearance.\n`,
  );
  process.stdout.write(`Verified ${fingerprints} full-source comparison fingerprints.\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const websiteDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDirectory = path.join(websiteDirectory, 'build');
const siteUrl = (process.env.TRACEVIS_SITE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const baseUrl = normalizeBaseUrl(process.env.TRACEVIS_BASE_URL ?? '/');

if (baseUrl === '/') {
  console.log('LLM links use the root site path; no normalization required.');
  process.exit(0);
}

const duplicatedPrefix = `${siteUrl}${baseUrl.slice(0, -1)}${baseUrl}`;
const canonicalPrefix = `${siteUrl}${baseUrl}`;
const outputFiles = [path.join(buildDirectory, 'llms.txt'), ...findFiles(buildDirectory, '.md')];
let changedFileCount = 0;

for (const filePath of outputFiles) {
  const source = readFileSync(filePath, 'utf8');
  const normalized = source.replaceAll(duplicatedPrefix, canonicalPrefix);
  if (normalized !== source) {
    writeFileSync(filePath, normalized);
    changedFileCount += 1;
  }
}

console.log(`Normalized deployment-base links in ${changedFileCount} generated LLM files.`);

function normalizeBaseUrl(value) {
  const normalized = `/${value.split('/').filter(Boolean).join('/')}/`;
  return normalized === '//' ? '/' : normalized;
}

function findFiles(directory, extension) {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return findFiles(entryPath, extension);
    }
    return entry.isFile() && entryPath.endsWith(extension) ? [entryPath] : [];
  });
}

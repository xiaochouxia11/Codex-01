import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const websiteDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDirectory = path.join(websiteDirectory, 'build');
const llmsPath = path.join(buildDirectory, 'llms.txt');
const llmsFullPath = path.join(buildDirectory, 'llms-full.txt');

if (!existsSync(llmsPath)) {
  fail('missing llms.txt');
}
if (existsSync(llmsFullPath)) {
  fail('llms-full.txt must stay disabled');
}

const llms = readFileSync(llmsPath, 'utf8');
if (!llms.startsWith('# traces.gl\n')) {
  fail('unexpected llms.txt title');
}

for (const route of [
  'docs/getting-started.md',
  'docs/ai-agents.md',
  'docs/webmcp.md',
  'reference/modules/trace-layers/react/embedded-viewer.md',
  'reference/modules/trace-layers/trace/developer-guide/trace-loading.md',
]) {
  if (!llms.includes(route)) {
    fail(`llms.txt is missing ${route}`);
  }
}

const markdownFiles = findFiles(buildDirectory, '.md');
if (markdownFiles.length < 60) {
  fail(`only ${markdownFiles.length} Markdown pages were generated`);
}

const siteUrl = (process.env.TRACEVIS_SITE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const baseUrl = normalizeBaseUrl(process.env.TRACEVIS_BASE_URL ?? '/');
if (baseUrl !== '/') {
  const duplicatedPrefix = `${siteUrl}${baseUrl.slice(0, -1)}${baseUrl}`;
  for (const filePath of [llmsPath, ...markdownFiles]) {
    if (readFileSync(filePath, 'utf8').includes(duplicatedPrefix)) {
      fail(`${path.relative(buildDirectory, filePath)} contains a duplicated deployment base path`);
    }
  }
}

for (const route of ['docs/getting-started.md', 'docs/ai-agents.md', 'docs/webmcp.md']) {
  const filePath = path.join(buildDirectory, route);
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    fail(`missing ${route}`);
  }
  if (readFileSync(filePath, 'utf8').trim().length < 200) {
    fail(`${route} contains too little extracted content`);
  }
}

console.log(`Validated llms.txt and ${markdownFiles.length} generated Markdown pages.`);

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

function normalizeBaseUrl(value) {
  const normalized = `/${value.split('/').filter(Boolean).join('/')}/`;
  return normalized === '//' ? '/' : normalized;
}

function fail(message) {
  throw new Error(`LLM documentation check failed: ${message}`);
}

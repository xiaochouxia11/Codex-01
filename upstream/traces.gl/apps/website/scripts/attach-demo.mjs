import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const demoIndex = fileURLToPath(new URL('../../demo/dist/index.html', import.meta.url));
const demoLive = fileURLToPath(new URL('../../demo/dist/live.html', import.meta.url));
const demoAssets = fileURLToPath(new URL('../../demo/dist/assets/', import.meta.url));
const demoViewerPage = fileURLToPath(new URL('../build/demo/viewer.html', import.meta.url));
const demoLivePage = fileURLToPath(new URL('../build/demo/live.html', import.meta.url));
const demoViewerAssets = fileURLToPath(new URL('../build/demo/viewer-assets/', import.meta.url));

await mkdir(demoViewerAssets, { recursive: true });
await copyFile(demoIndex, demoViewerPage);
await copyFile(demoLive, demoLivePage);
await cp(demoAssets, demoViewerAssets, { recursive: true });

const demoHtml = await readFile(demoViewerPage, 'utf8');
await writeFile(demoViewerPage, demoHtml.replaceAll('./assets/', './viewer-assets/'));

const liveHtml = await readFile(demoLivePage, 'utf8');
await writeFile(demoLivePage, liveHtml.replaceAll('./assets/', './viewer-assets/'));

console.log(`Attached the traces.gl viewer at ${demoViewerPage}`);
console.log(`Attached the live traces.gl example at ${demoLivePage}`);

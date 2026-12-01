// Copies the traveller web app (../app) into www/ for the native builds,
// points it at the live API and bundles the Capacitor plugin wrappers.
//   APP_API_BASE=https://your-api.example.com/api npm run build:web
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_API, shouldCopy, checkApiBase, injectHtml } from './web.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '..', '..', 'app');
const OUT = join(here, '..', 'www');

const apiBase = checkApiBase(process.env.APP_API_BASE || DEFAULT_API);
if (!process.env.APP_API_BASE) console.warn(`APP_API_BASE not set; using ${DEFAULT_API}. Make sure that server runs the travel-platform code.`);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(SRC, OUT, { recursive: true, filter: src => shouldCopy(relative(SRC, src)) || relative(SRC, src) === '' });

for (const page of ['index.html', 'privacy.html']) {
  const file = join(OUT, page);
  writeFileSync(file, injectHtml(readFileSync(file, 'utf8'), apiBase, { plugins: page === 'index.html' }));
}

const { build } = await import('esbuild');
await build({ entryPoints: [join(here, 'native-plugins.js')], bundle: true, format: 'iife', minify: true, outfile: join(OUT, 'js', 'native-plugins.js') });

if (!existsSync(join(OUT, 'js', 'native-plugins.js'))) throw new Error('plugin bundle missing');
console.log(`www/ ready, API ${apiBase}`);

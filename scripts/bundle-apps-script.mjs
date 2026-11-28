import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const webDir = path.join(rootDir, 'web_app');
const docsDir = path.join(rootDir, 'docs');

// 1. Sync web_app/ -> docs/ for GitHub Pages hosting
fs.mkdirSync(docsDir, { recursive: true });
for (const entry of fs.readdirSync(webDir)) {
  fs.copyFileSync(path.join(webDir, entry), path.join(docsDir, entry));
}
fs.writeFileSync(path.join(docsDir, '.nojekyll'), '', 'utf8');

// 2. Bundle self-contained google_apps_script/Index.html
const css = fs.readFileSync(path.join(webDir, 'styles.css'), 'utf8');
let html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');

html = html
  .replace('<link rel="manifest" href="./manifest.webmanifest" />', '')
  .replace('<link rel="icon" type="image/svg+xml" href="./icon.svg" />', '')
  .replace('<img src="./icon.svg" alt="CDK Issue Monitor logo" class="brand-mark" />', '')
  .replace('<link rel="stylesheet" href="./styles.css" />', `<style>\n${css}\n</style>`)
  .replace('<script src="./app.js" type="module"></script>', `<script>\n${js}\n</script>`);

fs.writeFileSync(path.join(rootDir, 'google_apps_script/Index.html'), html, 'utf8');
console.log('Synced docs/ for GitHub Pages and bundled google_apps_script/Index.html.');

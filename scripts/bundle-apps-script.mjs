import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const css = fs.readFileSync(path.join(rootDir, 'web_app/styles.css'), 'utf8');
let html = fs.readFileSync(path.join(rootDir, 'web_app/index.html'), 'utf8');
let js = fs.readFileSync(path.join(rootDir, 'web_app/app.js'), 'utf8');

const gasBridge = `
// Google Apps Script transparent fetch adapter (when running on script.google.com)
const __isAppsScript = typeof google !== 'undefined' && google.script && google.script.run;
function callGas_(fnName, ...args) {
  return new Promise((resolve, reject) => {
    google.script.run
      .withSuccessHandler(resolve)
      .withFailureHandler((err) => reject(new Error(err?.message || String(err))))
      [fnName](...args);
  });
}

async function apiJson(url, options = {}) {
  if (__isAppsScript) {
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    if (url === '/api/auth/status' || url === '/api/auth/google-sso' || url === '/api/sync') {
      return callGas_('gasSyncAll');
    }
    if (url === '/api/issues' && method === 'POST') {
      return callGas_('gasCreateIssue', body);
    }
    const statusMatch = url.match(/^\\/api\\/issues\\/([^/]+)\\/status$/);
    if (statusMatch) {
      return callGas_('gasUpdateIssueStatus', decodeURIComponent(statusMatch[1]), body.status);
    }
    const notesMatch = url.match(/^\\/api\\/issues\\/([^/]+)\\/notes$/);
    if (notesMatch) {
      return callGas_('gasAddIssueNote', decodeURIComponent(notesMatch[1]), body.text);
    }
  }
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || data.reason || \`Request failed (\${res.status})\`);
  }
  return data;
}
`;

// Replace standalone apiJson & status fetch in app.js with dual-mode adapter
js = js.replace(
  /async function apiJson\(url, options = \{\}\) \{[\s\S]*?\n\}/,
  gasBridge.trim()
);
js = js.replace(
  "const statusData = await fetch('/api/auth/status').then((r) => r.json());",
  "const statusData = await apiJson('/api/auth/status');"
);

html = html
  .replace('<link rel="manifest" href="/manifest.webmanifest" />', '')
  .replace('<link rel="icon" type="image/svg+xml" href="/icon.svg" />', '')
  .replace('<img src="/icon.svg" alt="CDK Issue Monitor logo" class="brand-mark" />', '')
  .replace('<link rel="stylesheet" href="/styles.css" />', `<style>\n${css}\n</style>`)
  .replace('<script src="/app.js" type="module"></script>', `<script>\n${js}\n</script>`);

fs.writeFileSync(path.join(rootDir, 'google_apps_script/Index.html'), html, 'utf8');
console.log('Generated google_apps_script/Index.html successfully.');

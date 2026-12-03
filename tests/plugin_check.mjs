import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

for (const jsonRel of ['plugin.json', 'sidecars/panel/sidecar.json']) {
  JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, jsonRel), 'utf8'));
  console.log('[PASS] JSON valid:', jsonRel);
}

for (const jsRel of [
  'install.mjs',
  'lib/asar_patcher.cjs',
  'lib/main_patch.cjs',
  'lib/patch_manager.cjs',
  'lib/copy_image_runtime.js',
  'sidecars/panel/server.mjs',
  'sidecars/panel/app.js',
]) {
  execFileSync(process.execPath, ['--check', path.join(PLUGIN_DIR, jsRel)], { stdio: 'pipe' });
  console.log('[PASS] syntax --check:', jsRel);
}

const serverProc = spawn(process.execPath, [path.join(PLUGIN_DIR, 'sidecars/panel/server.mjs')], {
  env: { ...process.env, AGY_COPY_IMG_PORT: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let baseUrl = '';
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Sidecar startup timeout')), 8000);
  serverProc.stdout.on('data', (chunk) => {
    const m = chunk.toString('utf8').match(/http:\/\/127\.0\.0\.1:\d+/);
    if (m) {
      clearTimeout(timer);
      baseUrl = m[0];
      resolve();
    }
  });
  serverProc.stderr.on('data', (c) => process.stderr.write(c));
  serverProc.on('exit', (code) => {
    clearTimeout(timer);
    if (!baseUrl) reject(new Error('Server exited early: ' + code));
  });
});

try {
  const statusResp = await fetch(`${baseUrl}/api/status`);
  const statusJson = await statusResp.json();
  assert.equal(statusJson.ok, true);
  assert.equal(typeof statusJson.patch.found, 'boolean');
  console.log('[PASS] GET /api/status');

  const pageResp = await fetch(`${baseUrl}/`);
  assert.equal(pageResp.status, 200);
  const html = await pageResp.text();
  assert(html.includes('回答转图片'));
  console.log('[PASS] GET /');

  const prefsResp = await fetch(`${baseUrl}/api/preferences`);
  const prefsJson = await prefsResp.json();
  assert.equal(prefsJson.ok, true);
  console.log('[PASS] GET /api/preferences');
} finally {
  try { serverProc.kill('SIGKILL'); } catch {}
}

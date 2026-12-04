import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';

const require = createRequire(import.meta.url);
const { inspectPatchStatus, applyPatch } = require('../../lib/patch_manager.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_PNG_BASE64_CHARS = 42 * 1024 * 1024;

function resolveDataDir() {
  const envDir = process.env.PLUGIN_DATA || process.env.ANTIGRAVITY_PLUGIN_DATA;
  const dir = envDir && envDir.trim()
    ? path.resolve(envDir.trim())
    : path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'antigravity-copy-image');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const DATA_DIR = resolveDataDir();
const PREFS_FILE = path.join(DATA_DIR, 'preferences.json');
const DEFAULT_PREFS = {
  theme: 'auto',
  showHeader: true,
  showFooter: true,
  keepInlineEnabled: false,
};

function readPreferences() {
  try {
    if (!fs.existsSync(PREFS_FILE)) return { ...DEFAULT_PREFS };
    const raw = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8'));
    return {
      theme: ['auto', 'dark', 'light', 'clean'].includes(raw.theme) ? raw.theme : 'auto',
      showHeader: raw.showHeader !== false,
      showFooter: raw.showFooter !== false,
      keepInlineEnabled: raw.keepInlineEnabled === true,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function writePreferences(next) {
  const cur = readPreferences();
  const merged = {
    theme: ['auto', 'dark', 'light', 'clean'].includes(next?.theme) ? next.theme : cur.theme,
    showHeader: typeof next?.showHeader === 'boolean' ? next.showHeader : cur.showHeader,
    showFooter: typeof next?.showFooter === 'boolean' ? next.showFooter : cur.showFooter,
    keepInlineEnabled: typeof next?.keepInlineEnabled === 'boolean' ? next.keepInlineEnabled : cur.keepInlineEnabled,
  };
  fs.writeFileSync(PREFS_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

let autoReinstalledNotice = false;
function maybeAutoReinstallInline() {
  try {
    const prefs = readPreferences();
    if (!prefs.keepInlineEnabled) return;
    const st = inspectPatchStatus();
    if (st.found && (!st.installed || !st.upToDate)) {
      applyPatch({ restore: false });
      autoReinstalledNotice = true;
      console.log(`[antigravity-copy-image] auto-restored inline patch for v${st.appVersion || 'unknown'}`);
    }
  } catch (err) {
    console.warn('[antigravity-copy-image] auto-restore inline skipped:', err && err.message ? err.message : err);
  }
}

function validatePngBase64(b64) {
  if (typeof b64 !== 'string' || !b64 || b64.length > MAX_PNG_BASE64_CHARS) {
    throw new Error('图片数据无效或超过大小限制');
  }
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 16 || buf.subarray(0, 4).toString('hex') !== '89504e47') {
    throw new Error('仅支持合法的 PNG 图片数据');
  }
  return buf;
}

function execFileAsync(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr?.trim() || err.message));
      } else {
        resolve(stdout);
      }
    });
  });
}

async function writePngToSystemClipboard(pngBuf) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ci-clip-'));
  const tmpPng = path.join(tmpDir, 'card.png');
  fs.writeFileSync(tmpPng, pngBuf);

  try {
    if (process.platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms,System.Drawing;',
        `$bytes = [System.IO.File]::ReadAllBytes('${tmpPng.replace(/'/g, "''")}');`,
        '$ms = New-Object System.IO.MemoryStream(,$bytes);',
        '$img = [System.Drawing.Image]::FromStream($ms);',
        '$bmp = New-Object System.Drawing.Bitmap($img);',
        '[System.Windows.Forms.Clipboard]::SetImage($bmp);',
        '$bmp.Dispose(); $img.Dispose(); $ms.Dispose();',
      ].join(' ');
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript]);
      return { ok: true };
    }
    if (process.platform === 'darwin') {
      await execFileAsync('osascript', [
        '-e',
        `set the clipboard to (read (POSIX file "${tmpPng.replace(/"/g, '\\"')}") as «class PNGf»)`,
      ]);
      return { ok: true };
    }
    await execFileAsync('xclip', ['-selection', 'clipboard', '-t', 'image/png', '-i', tmpPng]);
    return { ok: true };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

function savePngToDownloads(pngBuf, rawFilename) {
  const downloads = path.join(os.homedir(), 'Downloads');
  fs.mkdirSync(downloads, { recursive: true });
  const safeBase = (typeof rawFilename === 'string' && rawFilename.trim()
    ? rawFilename.trim().replace(/[\\/:*?"<>|]/g, '_')
    : `antigravity-card-${Date.now()}.png`
  ).replace(/\.png$/i, '');
  let target = path.join(downloads, `${safeBase}.png`);
  let counter = 1;
  while (fs.existsSync(target) && counter < 100) {
    target = path.join(downloads, `${safeBase}-${counter++}.png`);
  }
  fs.writeFileSync(target, pngBuf);
  return { ok: true, filePath: target };
}

async function loadSidecarSdk() {
  const candidates = [
    path.join(os.homedir(), '.gemini', 'config', 'node_modules', 'sidecar_sdk', 'index.mjs'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return import(pathToFileURL(c).href);
    }
  }
  try {
    return await import('sidecar_sdk');
  } catch {
    return null;
  }
}

function readStaticFile(name) {
  return fs.readFileSync(path.join(__dirname, name), 'utf8');
}

function registerHandlers(registerPage, registerApi) {
  registerPage('/', () => ({
    body: readStaticFile('index.html'),
    contentType: 'text/html; charset=utf-8',
    headers: { 'Cache-Control': 'no-store' },
  }));
  registerPage('/styles.css', () => ({
    body: readStaticFile('styles.css'),
    contentType: 'text/css; charset=utf-8',
    headers: { 'Cache-Control': 'no-store' },
  }));
  registerPage('/app.js', () => ({
    body: readStaticFile('app.js'),
    contentType: 'application/javascript; charset=utf-8',
    headers: { 'Cache-Control': 'no-store' },
  }));

  registerApi('/api/status', () => ({
    ok: true,
    patch: inspectPatchStatus(),
    preferences: readPreferences(),
    autoReinstalledNotice,
  }), 'GET');

  registerApi('/api/preferences', () => ({
    ok: true,
    preferences: readPreferences(),
  }), 'GET');

  registerApi('/api/preferences', (data) => ({
    ok: true,
    preferences: writePreferences(data),
  }), 'POST');

  registerApi('/api/patch', (data) => {
    const action = data?.action === 'restore' ? 'restore' : 'install';
    const res = applyPatch({ restore: action === 'restore' });
    writePreferences({ keepInlineEnabled: action === 'install' });
    autoReinstalledNotice = false;
    return res;
  }, 'POST');

  registerApi('/api/clipboard', async (data) => {
    const buf = validatePngBase64(data?.base64);
    return writePngToSystemClipboard(buf);
  }, 'POST');

  registerApi('/api/save', (data) => {
    const buf = validatePngBase64(data?.base64);
    return savePngToDownloads(buf, data?.filename);
  }, 'POST');
}

async function main() {
  const hasSidecarEnv = Boolean(
    process.env.ANTIGRAVITY_SIDECAR_WEB_PORT &&
    process.env.ANTIGRAVITY_LS_ADDRESS &&
    process.env.ANTIGRAVITY_CSRF_TOKEN
  );

  if (hasSidecarEnv) {
    const sdk = await loadSidecarSdk();
    if (!sdk || !sdk.SidecarApp) {
      throw new Error('Cannot load sidecar_sdk');
    }
    const { SidecarApp, Response } = sdk;
    const app = new SidecarApp();
    registerHandlers(
      (route, fn) => app.page(route, () => {
        const res = fn();
        return new Response(res.body, { contentType: res.contentType, headers: res.headers });
      }),
      (route, fn, method) => app.api(route, fn, method)
    );
    await app.run();
    setTimeout(maybeAutoReinstallInline, 1200);
    for (const sig of ['SIGINT', 'SIGTERM']) {
      process.once(sig, () => {
        void app.close().finally(() => process.exit(0));
      });
    }
    return;
  }

  // Standalone fallback server (for testing outside Antigravity host)
  const pages = new Map();
  const apis = new Map();
  registerHandlers(
    (route, fn) => pages.set(route, fn),
    (route, fn, method = 'POST') => {
      if (!apis.has(route)) apis.set(route, new Map());
      apis.get(route).set(method.toUpperCase(), fn);
    }
  );
  pages.set('/preload.js', () => ({
    body: '// Standalone preview',
    contentType: 'application/javascript; charset=utf-8',
  }));

  const port = Number(process.env.AGY_COPY_IMG_PORT || 0);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && pages.has(url.pathname)) {
      const out = pages.get(url.pathname)();
      res.writeHead(200, { 'Content-Type': out.contentType, ...(out.headers || {}) });
      res.end(out.body);
      return;
    }
    if (apis.has(url.pathname) && apis.get(url.pathname).has(req.method)) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      try {
        const data = rawBody ? JSON.parse(rawBody) : {};
        const out = await apis.get(url.pathname).get(req.method)(data);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }));
      }
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`[antigravity-copy-image] standalone listening on http://127.0.0.1:${server.address().port}`);
  });
}

main().catch((err) => {
  console.error('[antigravity-copy-image] startup failed:', err);
  process.exit(1);
});

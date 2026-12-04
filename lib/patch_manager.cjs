'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { readAsarLayout, patchAsarArchive, validateAsarCandidate } = require('./asar_patcher.cjs');
const {
  patchIpcHandlers,
  unpatchIpcHandlers,
  patchUtilsJs,
  unpatchUtilsJs,
  patchPreloadJs,
  unpatchPreloadJs,
} = require('./main_patch.cjs');

const ALLOWED_TARGETS = new Set([
  'dist/ipcHandlers.js',
  'dist/utils.js',
  'dist/preload.js',
]);

function withNoAsar(fn) {
  const prev = process.noAsar;
  process.noAsar = true;
  try {
    return fn();
  } finally {
    process.noAsar = prev;
  }
}

function findAntigravityAsar(customPath) {
  return withNoAsar(() => {
    if (customPath) {
      const resolved = path.resolve(customPath);
      if (resolved.endsWith('.asar') && fs.existsSync(resolved)) return resolved;
      const sub = path.join(resolved, 'resources', 'app.asar');
      if (fs.existsSync(sub)) return sub;
      throw new Error(`未在指定路径找到 app.asar: ${customPath}`);
    }

    const candidates = [];
    if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
      candidates.push(path.join(process.resourcesPath, 'app.asar'));
    }
    if (typeof process.execPath === 'string' && /antigravity/i.test(process.execPath)) {
      candidates.push(path.join(path.dirname(process.execPath), 'resources', 'app.asar'));
    }
    if (process.platform === 'win32') {
      const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
      const progX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
      candidates.push(
        path.join(localApp, 'Programs', 'Antigravity', 'resources', 'app.asar'),
        path.join(localApp, 'Programs', 'antigravity', 'resources', 'app.asar'),
        path.join(progFiles, 'Antigravity', 'resources', 'app.asar'),
        path.join(progX86, 'Antigravity', 'resources', 'app.asar')
      );
    } else if (process.platform === 'darwin') {
      candidates.push(
        '/Applications/Antigravity.app/Contents/Resources/app.asar',
        path.join(os.homedir(), 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app.asar')
      );
    } else {
      candidates.push(
        '/opt/Antigravity/resources/app.asar',
        '/usr/lib/antigravity/resources/app.asar',
        path.join(os.homedir(), '.local', 'share', 'Antigravity', 'resources', 'app.asar')
      );
    }

    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  });
}

function getRuntimePath() {
  return path.join(__dirname, 'copy_image_runtime.js');
}

function getRuntimeHash() {
  return crypto.createHash('sha256').update(fs.readFileSync(getRuntimePath())).digest('hex').slice(0, 12);
}

function inspectPatchStatus(customPath) {
  return withNoAsar(() => {
    const asarPath = findAntigravityAsar(customPath);
    if (!asarPath) {
      return {
        found: false,
        asarPath: null,
        installed: false,
        upToDate: false,
        hasBackup: false,
        appVersion: null,
        error: '未找到本机 Antigravity 客户端 app.asar',
      };
    }

    const backupPath = path.join(path.dirname(asarPath), 'app.asar.bak');
    const layout = readAsarLayout(asarPath);

    let appVersion = null;
    try {
      const pkgEntry = layout.files.get('package.json');
      if (pkgEntry && pkgEntry.body) {
        appVersion = JSON.parse(pkgEntry.body.toString('utf8')).version || null;
      }
    } catch (_) {}

    const hasIpc = layout.files.get('dist/ipcHandlers.js')?.body?.toString('utf8').includes('AGY COPY IMAGE IPC START') || false;
    const hasUtils = layout.files.get('dist/utils.js')?.body?.toString('utf8').includes('AGY COPY IMAGE SIDECAR START') || false;
    const preloadTxt = layout.files.get('dist/preload.js')?.body?.toString('utf8') || '';
    const hasPreload = preloadTxt.includes('AGY COPY IMAGE START');

    const installed = hasIpc && hasUtils && hasPreload;
    let upToDate = false;
    if (installed) {
      const expectedRuntime = fs.readFileSync(getRuntimePath(), 'utf8');
      upToDate = preloadTxt.includes(expectedRuntime);
    }

    return {
      found: true,
      asarPath,
      appVersion,
      installed,
      upToDate,
      partial: (hasIpc || hasUtils || hasPreload) && !installed,
      hasBackup: fs.existsSync(backupPath),
      runtimeHash: getRuntimeHash(),
    };
  });
}

function syntaxCheckBuffer(name, buf) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ci-chk-'));
  const tmpFile = path.join(tmpDir, path.basename(name));
  try {
    fs.writeFileSync(tmpFile, buf);
    execFileSync(process.execPath, ['--check', tmpFile], {
      stdio: 'pipe',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ASAR: '1' },
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function safeReplaceFile(srcTemp, destPath) {
  try {
    fs.renameSync(srcTemp, destPath);
  } catch (err) {
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
      fs.copyFileSync(srcTemp, destPath);
      try {
        fs.unlinkSync(srcTemp);
      } catch (_) {}
      return;
    }
    throw err;
  }
}

function applyPatch({ restore = false, customPath = '' } = {}) {
  return withNoAsar(() => {
    const asarPath = findAntigravityAsar(customPath);
    if (!asarPath) {
      throw new Error('未能定位 Antigravity 客户端 app.asar');
    }

    const resDir = path.dirname(asarPath);
    const backupPath = path.join(resDir, 'app.asar.bak');
    const tmpAsarPath = path.join(resDir, `app.asar.copyimg.${process.pid}.tmp`);

    if (!fs.existsSync(backupPath)) {
      fs.copyFileSync(asarPath, backupPath);
    }

    const runtimeSrc = fs.readFileSync(getRuntimePath(), 'utf8');
    const modifiers = restore
      ? new Map([
          ['dist/ipcHandlers.js', unpatchIpcHandlers],
          ['dist/utils.js', unpatchUtilsJs],
          ['dist/preload.js', unpatchPreloadJs],
        ])
      : new Map([
          ['dist/ipcHandlers.js', patchIpcHandlers],
          ['dist/utils.js', patchUtilsJs],
          ['dist/preload.js', (src) => patchPreloadJs(src, runtimeSrc)],
        ]);

    try {
      const modifiedFiles = patchAsarArchive(asarPath, tmpAsarPath, modifiers);
      for (const [relPath, buf] of modifiedFiles.entries()) {
        syntaxCheckBuffer(relPath, buf);
      }
      validateAsarCandidate(asarPath, tmpAsarPath, ALLOWED_TARGETS);
      safeReplaceFile(tmpAsarPath, asarPath);
      return {
        ok: true,
        action: restore ? 'restore' : 'install',
        status: inspectPatchStatus(asarPath),
        requiresRestart: true,
      };
    } catch (err) {
      try {
        if (fs.existsSync(tmpAsarPath)) fs.unlinkSync(tmpAsarPath);
      } catch (_) {}
      throw err;
    }
  });
}

module.exports = {
  findAntigravityAsar,
  inspectPatchStatus,
  applyPatch,
};

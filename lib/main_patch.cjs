'use strict';

const IPC_START = '/* --- AGY COPY IMAGE IPC START --- */';
const IPC_END = '/* --- AGY COPY IMAGE IPC END --- */';

const SIDECAR_START = '/* --- AGY COPY IMAGE SIDECAR START --- */';
const SIDECAR_END = '/* --- AGY COPY IMAGE SIDECAR END --- */';

const PRELOAD_START = '/* --- AGY COPY IMAGE START --- */';
const PRELOAD_END = '/* --- AGY COPY IMAGE END --- */';

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripMarkedBlock(content, startMark, endMark) {
  const re = new RegExp(
    `[ \\t]*${escapeRegExp(startMark)}[\\s\\S]*?${escapeRegExp(endMark)}[ \\t]*\\r?\\n?`,
    'g'
  );
  return content.replace(re, '');
}

function patchIpcHandlers(src) {
  const cleaned = stripMarkedBlock(src, IPC_START, IPC_END);
  const anchor = '(0, wcvIpcHandlers_1.registerWcvIpcHandlers)(undefined, undefined, storageManager);';
  const idx = cleaned.indexOf(anchor);
  if (idx === -1) {
    throw new Error('Could not find registerWcvIpcHandlers anchor in dist/ipcHandlers.js');
  }

  const block = `${IPC_START}
    localOnly('agy-copy-image:write', async (_event, payload) => {
        const b64 = payload && typeof payload.base64 === 'string' ? payload.base64 : '';
        if (!b64 || b64.length > 56 * 1024 * 1024) {
            return { ok: false, error: 'Invalid PNG payload size' };
        }
        try {
            const buf = Buffer.from(b64, 'base64');
            const img = electron_1.nativeImage.createFromBuffer(buf);
            if (!img || img.isEmpty()) {
                return { ok: false, error: 'Decoded image is empty' };
            }
            electron_1.clipboard.writeImage(img);
            return { ok: true };
        } catch (err) {
            return { ok: false, error: err && err.message ? err.message : String(err) };
        }
    });
    localOnly('agy-copy-image:save', async (event, payload) => {
        const b64 = payload && typeof payload.base64 === 'string' ? payload.base64 : '';
        const defaultName = payload && typeof payload.filename === 'string' && payload.filename
            ? payload.filename.replace(/[\\\\/:*?"<>|]/g, '_')
            : 'antigravity-response.png';
        if (!b64 || b64.length > 56 * 1024 * 1024) {
            return { ok: false, error: 'Invalid PNG payload size' };
        }
        try {
            const fsMod = require('fs');
            const pathMod = require('path');
            const win = electron_1.BrowserWindow.fromWebContents(event?.sender) || undefined;
            const downloadsDir = electron_1.app.getPath('downloads');
            const res = await electron_1.dialog.showSaveDialog(win, {
                title: '保存回答为图片',
                defaultPath: pathMod.join(downloadsDir, defaultName),
                filters: [{ name: 'PNG Image', extensions: ['png'] }],
            });
            if (res.canceled || !res.filePath) {
                return { ok: false, canceled: true };
            }
            fsMod.writeFileSync(res.filePath, Buffer.from(b64, 'base64'));
            return { ok: true, filePath: res.filePath };
        } catch (err) {
            return { ok: false, error: err && err.message ? err.message : String(err) };
        }
    });
    localOnly('agy-copy-image:diag', async (_event, payload) => {
        try {
            const fsMod = require('fs');
            const pathMod = require('path');
            const osMod = require('os');
            const diagDir = pathMod.join(osMod.homedir(), '.gemini', 'antigravity', 'plugin_data', 'antigravity-copy-image');
            fsMod.mkdirSync(diagDir, { recursive: true });
            const line = JSON.stringify({ ts: new Date().toISOString(), ...(payload || {}) }) + '\\n';
            fsMod.appendFileSync(pathMod.join(diagDir, 'diag.log'), line, 'utf8');
            return { ok: true };
        } catch (_err) {
            return { ok: false };
        }
    });
    ${IPC_END}`;

  return `${cleaned.slice(0, idx)}${block}\n    ${cleaned.slice(idx)}`;
}

function unpatchIpcHandlers(src) {
  return stripMarkedBlock(src, IPC_START, IPC_END);
}

function patchUtilsJs(src) {
  const cleaned = stripMarkedBlock(src, SIDECAR_START, SIDECAR_END);
  const anchor = "hubContents.on('will-navigate', guardExternalNavigation);";
  const idx = cleaned.indexOf(anchor);
  if (idx === -1) {
    throw new Error('Could not find will-navigate anchor in dist/utils.js');
  }

  const hookJs = `${SIDECAR_START}
    const getCopyImgSidecarScript = () => {
        const preloadFile = typeof path_1 !== 'undefined' && path_1 && path_1.default
            ? path_1.default.join(__dirname, 'preload.js')
            : require('path').join(__dirname, 'preload.js');
        const cacheKey = '__agCopyImgSidecarScript:' + preloadFile;
        if (typeof globalThis[cacheKey] === 'string') {
            return globalThis[cacheKey];
        }
        try {
            const fsMod = typeof fs !== 'undefined' && fs && typeof fs.readFileSync === 'function' ? fs : require('fs');
            const preloadSrc = fsMod.readFileSync(preloadFile, 'utf8');
            const sIdx = preloadSrc.indexOf(${JSON.stringify(PRELOAD_START)});
            const eIdx = sIdx !== -1 ? preloadSrc.indexOf(${JSON.stringify(PRELOAD_END)}, sIdx + ${PRELOAD_START.length}) : -1;
            if (sIdx !== -1 && eIdx !== -1 && sIdx < eIdx) {
                const extracted = preloadSrc.slice(sIdx, eIdx + ${PRELOAD_END.length});
                globalThis[cacheKey] = extracted;
                return extracted;
            }
        } catch (_err) {}
        return '';
    };
    const resolveCopyImgSubframe = (event, frameProcessId, frameRoutingId) => {
        if (event && event.frame) return event.frame;
        if (typeof frameProcessId === 'number' && typeof frameRoutingId === 'number') {
            return electron_1.webFrameMain?.fromId?.(frameProcessId, frameRoutingId) ?? null;
        }
        return null;
    };
    const isCopyImgSidecarUrl = (targetUrl) => {
        try {
            const target = new URL(targetUrl);
            if (target.origin === location.origin) return true;
            const iframes = document.querySelectorAll('iframe[data-testid="sidecar-iframe"], iframe');
            for (const el of iframes) {
                const raw = el.getAttribute('src') || el.src || '';
                if (!raw) continue;
                const u = new URL(raw, location.href);
                if (u.origin !== target.origin) continue;
                const isSidecar = el.getAttribute('data-testid') === 'sidecar-iframe' || u.protocol === 'plugin:';
                if (!isSidecar) continue;
                const baseDir = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
                if (u.origin !== location.origin || target.pathname === u.pathname || target.pathname.startsWith(baseDir)) {
                    return true;
                }
            }
        } catch (_e) {}
        return false;
    };
    const injectCopyImgSidecar = (frame) => {
        try {
            const winDestroyed = typeof win !== 'undefined' && win && win.isDestroyed?.();
            if (!frame || frame.isDestroyed?.() || winDestroyed || hubContents.isDestroyed?.()) return;
            const mainFrame = hubContents.mainFrame;
            if (!mainFrame || frame === mainFrame || frame.parent !== mainFrame) return;
            const frameUrl = String(frame.url || '');
            if (!/^(?:https?|plugin):\\/\\//i.test(frameUrl)) return;
            const frameOrigin = String(frame.origin || '');
            if (!frameOrigin || frameOrigin === 'null') return;
            const script = getCopyImgSidecarScript();
            if (!script) return;
            const checkExpr = '(' + isCopyImgSidecarUrl.toString() + ')(' + JSON.stringify(frameUrl) + ')';
            Promise.resolve(mainFrame.executeJavaScript(checkExpr))
                .then((isSidecar) => {
                    if (!isSidecar) return;
                    const winDestroyedLater = typeof win !== 'undefined' && win && win.isDestroyed?.();
                    if (frame.isDestroyed?.() || winDestroyedLater || hubContents.isDestroyed?.()) return;
                    return frame.executeJavaScript(script);
                })
                .catch(() => {});
        } catch (_err) {}
    };
    const onCopyImgFrameNavigate = (event, _url, _code, _status, isMainFrame, frameProcessId, frameRoutingId) => {
        if (isMainFrame) return;
        injectCopyImgSidecar(resolveCopyImgSubframe(event, frameProcessId, frameRoutingId));
    };
    const onCopyImgFrameFinishLoad = (event, isMainFrame, frameProcessId, frameRoutingId) => {
        if (isMainFrame) return;
        injectCopyImgSidecar(resolveCopyImgSubframe(event, frameProcessId, frameRoutingId));
    };
    hubContents.on('did-frame-navigate', onCopyImgFrameNavigate);
    hubContents.on('did-frame-finish-load', onCopyImgFrameFinishLoad);
    if (typeof win !== 'undefined' && win && typeof win.on === 'function') {
        win.on('closed', () => {
            hubContents.off?.('did-frame-navigate', onCopyImgFrameNavigate);
            hubContents.off?.('did-frame-finish-load', onCopyImgFrameFinishLoad);
        });
    }
    ${SIDECAR_END}`;

  return `${cleaned.slice(0, idx)}${hookJs}\n    ${cleaned.slice(idx)}`;
}

function unpatchUtilsJs(src) {
  return stripMarkedBlock(src, SIDECAR_START, SIDECAR_END);
}

function patchPreloadJs(src, runtimeSource) {
  const cleaned = stripMarkedBlock(src, PRELOAD_START, PRELOAD_END);
  const sep = cleaned.endsWith('\n') ? '' : '\n';
  return `${cleaned}${sep}${PRELOAD_START}\n;${runtimeSource}\n${PRELOAD_END}\n`;
}

function unpatchPreloadJs(src) {
  return stripMarkedBlock(src, PRELOAD_START, PRELOAD_END);
}

module.exports = {
  PRELOAD_START,
  PRELOAD_END,
  patchIpcHandlers,
  unpatchIpcHandlers,
  patchUtilsJs,
  unpatchUtilsJs,
  patchPreloadJs,
  unpatchPreloadJs,
};

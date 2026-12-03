(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (location.protocol === 'plugin:') return;
  if (window.__agCopyImageRuntimeLoaded) return;
  window.__agCopyImageRuntimeLoaded = true;

  const BTN_ATTR = 'data-agy-copy-img-btn';
  const FLOATING_ATTR = 'data-agy-copy-img-floating';
  const HOST_BOUND_ATTR = 'data-agy-copy-img-bound';
  const STYLE_ID = 'agy-copy-img-injected-style';
  const MENU_ID = 'agy-copy-img-context-menu';
  const TOAST_ID = 'agy-copy-img-toast';
  const THEME_STORAGE_KEY = 'agy_copy_img_theme_v1';
  const BRIDGE_REQ_TYPE = '__agyCopyImgBridgeReq';
  const BRIDGE_RES_TYPE = '__agyCopyImgBridgeRes';

  const ipc = (typeof electron_1 !== 'undefined' && electron_1 && electron_1.ipcRenderer)
    ? electron_1.ipcRenderer
    : null;

  const fontDataCache = new Map();
  let cachedCssBundle = null;
  let cachedSheetSig = '';
  let toastTimer = null;
  let activeMenuCloser = null;

  // =========================================================================
  // 1. Top-window IPC Bridge for Sidecar iframes
  // =========================================================================
  if (ipc && window.top === window.self) {
    window.addEventListener('message', async (ev) => {
      const msg = ev && ev.data;
      if (!msg || msg.type !== BRIDGE_REQ_TYPE || typeof msg.id !== 'string') return;
      // Verify the sender belongs to a known iframe inside this document
      let allowedSource = false;
      const iframes = document.querySelectorAll('iframe');
      for (const fr of iframes) {
        if (fr.contentWindow === ev.source) {
          allowedSource = true;
          break;
        }
      }
      if (!allowedSource) return;

      let result = { ok: false, error: 'Unsupported action' };
      try {
        if (msg.action === 'write' && typeof msg.base64 === 'string') {
          result = await ipc.invoke('agy-copy-image:write', { base64: msg.base64 });
        } else if (msg.action === 'save' && typeof msg.base64 === 'string') {
          result = await ipc.invoke('agy-copy-image:save', {
            base64: msg.base64,
            filename: msg.filename || 'antigravity-response.png',
          });
        } else if (msg.action === 'diag' && msg.payload && typeof msg.payload === 'object') {
          result = await ipc.invoke('agy-copy-image:diag', msg.payload);
        }
      } catch (err) {
        result = { ok: false, error: err && err.message ? err.message : String(err) };
      }
      try {
        ev.source.postMessage({ type: BRIDGE_RES_TYPE, id: msg.id, result }, '*');
      } catch (_) {}
    });
  }

  function invokeMainBridge(action, payload) {
    if (ipc) {
      const channel =
        action === 'save'
          ? 'agy-copy-image:save'
          : action === 'diag'
            ? 'agy-copy-image:diag'
            : 'agy-copy-image:write';
      return ipc.invoke(channel, payload);
    }
    if (window.top && window.top !== window.self) {
      return new Promise((resolve) => {
        const id = 'agy_ci_' + Math.random().toString(36).slice(2) + '_' + Date.now();
        const timer = setTimeout(() => {
          window.removeEventListener('message', onReply);
          resolve({ ok: false, error: 'Bridge timeout' });
        }, 8000);
        function onReply(ev) {
          const d = ev && ev.data;
          if (!d || d.type !== BRIDGE_RES_TYPE || d.id !== id) return;
          clearTimeout(timer);
          window.removeEventListener('message', onReply);
          resolve(d.result || { ok: false, error: 'Empty bridge response' });
        }
        window.addEventListener('message', onReply);
        window.top.postMessage({
          type: BRIDGE_REQ_TYPE,
          id,
          action,
          base64: payload?.base64,
          filename: payload?.filename,
          payload: action === 'diag' ? payload : undefined,
        }, '*');
      });
    }
    return Promise.resolve({ ok: false, error: 'No Electron IPC bridge' });
  }

  // =========================================================================
  // 2. Theme & UI Helpers (Zero innerHTML — Trusted Types safe)
  // =========================================================================
  function getSavedTheme() {
    try {
      const v = localStorage.getItem(THEME_STORAGE_KEY);
      if (v === 'auto' || v === 'dark' || v === 'light' || v === 'clean') return v;
    } catch (_) {}
    return 'auto';
  }

  function setSavedTheme(theme) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (_) {}
  }

  function parseRgbColor(str) {
    if (!str || typeof str !== 'string') return null;
    const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
    return null;
  }

  function isPageDark() {
    try {
      const root = document.documentElement;
      const body = document.body;
      if (root.classList.contains('dark') || body?.classList.contains('dark')) return true;
      if (root.getAttribute('data-theme') === 'dark') return true;
      const bg = getComputedStyle(body || root).backgroundColor;
      const rgb = parseRgbColor(bg);
      if (rgb) {
        const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
        return lum < 0.5;
      }
    } catch (_) {}
    return true;
  }

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function buildCameraIconSvg(size = 15) {
    const svg = createSvgEl('svg', {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.9',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
    svg.appendChild(createSvgEl('rect', { x: 3, y: 3, width: 18, height: 18, rx: 3, ry: 3 }));
    svg.appendChild(createSvgEl('circle', { cx: 8.5, cy: 8.5, r: 1.5 }));
    svg.appendChild(createSvgEl('path', { d: 'M21 15l-5-5L5 21' }));
    return svg;
  }

  function buildCheckIconSvg(size = 15) {
    const svg = createSvgEl('svg', {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.3',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
    svg.appendChild(createSvgEl('path', { d: 'M20 6L9 17l-5-5' }));
    return svg;
  }

  function buildSpinnerIconSvg(size = 15) {
    const svg = createSvgEl('svg', {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
      class: 'agy-copy-img-spin',
    });
    svg.appendChild(createSvgEl('path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' }));
    return svg;
  }

  function setButtonIcon(btn, iconNode) {
    while (btn.firstChild) btn.removeChild(btn.firstChild);
    btn.appendChild(iconNode);
  }

  function showToast(message, isError = false) {
    const existing = document.getElementById(TOAST_ID);
    if (existing) existing.remove();
    if (toastTimer) clearTimeout(toastTimer);

    const toast = document.createElement('div');
    toast.id = TOAST_ID;
    toast.className = isError ? 'agy-copy-img-toast agy-copy-img-toast-err' : 'agy-copy-img-toast';
    toast.textContent = message;
    (document.body || document.documentElement).appendChild(toast);

    toastTimer = setTimeout(() => {
      toast.classList.add('agy-copy-img-toast-hide');
      setTimeout(() => toast.remove(), 220);
    }, 2400);
  }

  function ensureStyles(rootContainer) {
    const target = rootContainer || document.head || document.documentElement;
    if (!target) return;
    const existing = rootContainer && typeof rootContainer.querySelector === 'function'
      ? rootContainer.querySelector(`#${STYLE_ID}`)
      : document.getElementById(STYLE_ID);
    if (existing) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      @keyframes agyCopyImgSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      .agy-copy-img-spin {
        animation: agyCopyImgSpin 0.8s linear infinite;
      }
      [${BTN_ATTR}] {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 26px;
        height: 26px;
        min-width: 26px;
        min-height: 26px;
        padding: 4px;
        border-radius: 6px;
        border: none;
        background: transparent;
        color: inherit;
        opacity: 0.78;
        cursor: pointer;
        transition: opacity 0.15s ease, background-color 0.15s ease, color 0.15s ease, transform 0.12s ease;
        vertical-align: middle;
        flex-shrink: 0;
      }
      [${BTN_ATTR}]:hover {
        opacity: 1;
        background-color: rgba(128, 128, 128, 0.2);
      }
      [${BTN_ATTR}]:active {
        transform: scale(0.92);
      }
      [${BTN_ATTR}][data-state="busy"] {
        opacity: 0.95;
        cursor: wait;
      }
      [${BTN_ATTR}][data-state="done"] {
        opacity: 1;
        color: #10b981;
      }
      [${FLOATING_ATTR}] {
        position: relative;
      }
      [${FLOATING_ATTR}] > [${BTN_ATTR}][data-floating="1"] {
        position: absolute;
        top: 6px;
        right: 6px;
        z-index: 20;
        background-color: rgba(128, 128, 128, 0.14);
        backdrop-filter: blur(6px);
        opacity: 0.62;
      }
      [${FLOATING_ATTR}]:hover > [${BTN_ATTR}][data-floating="1"],
      [${FLOATING_ATTR}] > [${BTN_ATTR}][data-floating="1"]:focus-visible,
      [${FLOATING_ATTR}] > [${BTN_ATTR}][data-floating="1"][data-state="busy"],
      [${FLOATING_ATTR}] > [${BTN_ATTR}][data-floating="1"][data-state="done"] {
        opacity: 1;
      }
      #${TOAST_ID} {
        position: fixed;
        right: 20px;
        bottom: 24px;
        z-index: 2147483647;
        padding: 9px 15px;
        border-radius: 10px;
        font-size: 13px;
        font-weight: 500;
        line-height: 1.4;
        color: #f8fafc;
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(148, 163, 184, 0.28);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
        backdrop-filter: blur(10px);
        pointer-events: none;
        transition: opacity 0.2s ease, transform 0.2s ease;
      }
      #${TOAST_ID}.agy-copy-img-toast-err {
        background: rgba(127, 29, 29, 0.95);
        border-color: rgba(248, 113, 113, 0.45);
      }
      #${TOAST_ID}.agy-copy-img-toast-hide {
        opacity: 0;
        transform: translateY(6px);
      }
      #${MENU_ID} {
        position: fixed;
        z-index: 2147483647;
        min-width: 210px;
        padding: 6px;
        border-radius: 10px;
        background: #1e222b;
        color: #e2e8f0;
        border: 1px solid rgba(148, 163, 184, 0.25);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
        font-family: system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
        font-size: 12.5px;
        user-select: none;
      }
      #${MENU_ID}.agy-menu-light {
        background: #ffffff;
        color: #1e293b;
        border-color: rgba(15, 23, 42, 0.14);
        box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
      }
      #${MENU_ID} .agy-menu-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        width: 100%;
        padding: 7px 10px;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: inherit;
        text-align: left;
        cursor: pointer;
        font-size: 12.5px;
      }
      #${MENU_ID} .agy-menu-item:hover {
        background: rgba(99, 102, 241, 0.16);
      }
      #${MENU_ID} .agy-menu-sep {
        height: 1px;
        margin: 5px 4px;
        background: rgba(148, 163, 184, 0.2);
      }
      #${MENU_ID} .agy-menu-label {
        padding: 4px 10px 2px;
        font-size: 11px;
        opacity: 0.6;
      }
    `;
    target.appendChild(style);
  }

  // =========================================================================
  // 3. CSS & Asset Serialization Engine (Zero Tainted Canvas)
  // =========================================================================
  async function fetchAsDataUrl(url) {
    if (!url || url.startsWith('data:')) return url;
    if (fontDataCache.has(url)) return fontDataCache.get(url);
    try {
      const abs = new URL(url, location.href);
      // Only fetch same-origin, blob, or local resources to keep Canvas clean
      if (
        abs.protocol !== 'blob:' &&
        abs.protocol !== 'data:' &&
        abs.origin !== location.origin
      ) {
        fontDataCache.set(url, null);
        return null;
      }
      const res = await fetch(abs.href);
      if (!res.ok) {
        fontDataCache.set(url, null);
        return null;
      }
      const blob = await res.blob();
      const dataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
      fontDataCache.set(url, dataUrl);
      return dataUrl;
    } catch (_) {
      fontDataCache.set(url, null);
      return null;
    }
  }

  async function inlineCssUrls(cssText) {
    const matches = Array.from(cssText.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi));
    if (!matches.length) return cssText;
    let out = cssText;
    for (const m of matches) {
      const rawUrl = m[2].trim();
      if (!rawUrl || rawUrl.startsWith('data:') || rawUrl.startsWith('#')) continue;
      const dataUrl = await fetchAsDataUrl(rawUrl);
      if (dataUrl) {
        out = out.split(m[0]).join(`url("${dataUrl}")`);
      } else {
        // Strip external url() to guarantee zero tainted-canvas SecurityError
        return null;
      }
    }
    return out;
  }

  async function collectDocumentStyles() {
    const sheets = Array.from(document.styleSheets || []);
    const sig = sheets.map((s) => `${s.href || 'inline'}:${(() => { try { return s.cssRules?.length || 0; } catch (_) { return -1; } })()}`).join('|');
    if (cachedCssBundle && cachedSheetSig === sig) {
      return cachedCssBundle;
    }

    const parts = [];
    for (const sheet of sheets) {
      let rules;
      try {
        rules = sheet.cssRules;
      } catch (_) {
        continue;
      }
      if (!rules) continue;

      for (const rule of rules) {
        try {
          const text = rule.cssText || '';
          if (!text) continue;
          if (/^@font-face\b/i.test(text)) {
            const inlined = await inlineCssUrls(text);
            if (inlined) parts.push(inlined);
            continue;
          }
          if (/url\(/i.test(text)) {
            const safe = text.replace(/url\(\s*(['"]?)(?!data:|#)[^'")]+?\1\s*\)/gi, 'none');
            parts.push(safe);
          } else {
            parts.push(text);
          }
        } catch (_) {}
      }
    }

    cachedSheetSig = sig;
    cachedCssBundle = parts.join('\n');
    return cachedCssBundle;
  }

  function extractRootCssVariables() {
    const vars = [];
    const seen = new Set();
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      try {
        const cs = getComputedStyle(el);
        for (let i = 0; i < cs.length; i++) {
          const prop = cs[i];
          if (prop && prop.startsWith('--') && !seen.has(prop)) {
            seen.add(prop);
            const val = cs.getPropertyValue(prop);
            if (val && !/url\(/i.test(val)) {
              vars.push(`${prop}:${val}`);
            }
          }
        }
      } catch (_) {}
    }
    return vars.join(';');
  }

  function rasterizeImgViaCanvas(imgEl) {
    try {
      if (!imgEl.complete || !imgEl.naturalWidth || !imgEl.naturalHeight) return null;
      const c = document.createElement('canvas');
      c.width = imgEl.naturalWidth;
      c.height = imgEl.naturalHeight;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(imgEl, 0, 0);
      return c.toDataURL('image/png');
    } catch (_) {
      return null;
    }
  }

  async function sanitizeClonedAssets(origRoot, cloneRoot) {
    // 1. Convert <canvas> elements to <img>
    const origCanvases = Array.from(origRoot.querySelectorAll('canvas'));
    const cloneCanvases = Array.from(cloneRoot.querySelectorAll('canvas'));
    for (let i = 0; i < cloneCanvases.length; i++) {
      const cClone = cloneCanvases[i];
      const cOrig = origCanvases[i];
      let dataUrl = null;
      try {
        if (cOrig) dataUrl = cOrig.toDataURL('image/png');
      } catch (_) {}
      if (dataUrl) {
        const img = document.createElement('img');
        img.src = dataUrl;
        img.className = cClone.className;
        img.setAttribute('style', cClone.getAttribute('style') || '');
        if (cOrig) {
          const rect = cOrig.getBoundingClientRect();
          if (rect.width > 0) img.style.width = `${rect.width}px`;
          if (rect.height > 0) img.style.height = `${rect.height}px`;
        }
        cClone.replaceWith(img);
      } else {
        cClone.remove();
      }
    }

    // 2. Inline <img> elements safely to data: URIs
    const origImgs = Array.from(origRoot.querySelectorAll('img'));
    const cloneImgs = Array.from(cloneRoot.querySelectorAll('img'));
    for (let i = 0; i < cloneImgs.length; i++) {
      const imgClone = cloneImgs[i];
      const imgOrig = origImgs[i];
      imgClone.removeAttribute('srcset');
      imgClone.removeAttribute('loading');
      const src = imgClone.getAttribute('src') || '';
      if (src.startsWith('data:')) continue;
      let dataUrl = imgOrig ? rasterizeImgViaCanvas(imgOrig) : null;
      if (!dataUrl && src) {
        dataUrl = await fetchAsDataUrl(src);
      }
      if (dataUrl) {
        imgClone.setAttribute('src', dataUrl);
      } else {
        imgClone.remove();
      }
    }

    // 3. Preserve rendered sizes & computed colors on inline <svg>
    const origSvgs = Array.from(origRoot.querySelectorAll('svg'));
    const cloneSvgs = Array.from(cloneRoot.querySelectorAll('svg'));
    for (let i = 0; i < cloneSvgs.length; i++) {
      const sClone = cloneSvgs[i];
      const sOrig = origSvgs[i];
      if (!sOrig) continue;
      try {
        const rect = sOrig.getBoundingClientRect();
        if (rect.width > 0 && !sClone.getAttribute('width')) {
          sClone.setAttribute('width', String(Math.round(rect.width)));
        }
        if (rect.height > 0 && !sClone.getAttribute('height')) {
          sClone.setAttribute('height', String(Math.round(rect.height)));
        }
        const cs = getComputedStyle(sOrig);
        if (cs.color) sClone.style.color = cs.color;
      } catch (_) {}
      // Strip external <use href> that could taint canvas
      for (const useEl of sClone.querySelectorAll('use')) {
        const href = useEl.getAttribute('href') || useEl.getAttribute('xlink:href') || '';
        if (href && !href.startsWith('#')) {
          useEl.remove();
        }
      }
    }
  }

  function matchButtonLabels(btn, pattern) {
    const candidates = [
      btn.getAttribute('aria-label'),
      btn.getAttribute('title'),
      btn.getAttribute('data-tooltip'),
      btn.textContent,
    ];
    for (const raw of candidates) {
      if (!raw) continue;
      const cleaned = raw.replace(/\s*\([^)]*\)\s*$/g, '').trim();
      if (cleaned && pattern.test(cleaned)) return true;
    }
    return false;
  }

  const NATIVE_COPY_BTN_RE = /^(copy(\s+(response|message|reply))?|复制(回复|回答|内容)?)$/i;
  const CHROME_BTN_RE = /^(copy(\s+(response|message|reply|code))?|复制(回复|回答|内容|代码)?|good\s*response|bad\s*response|like|dislike|thumbs\s*(up|down)|retry|regenerate|赞|踩)$/i;

  function stripInteractiveChromeFromClone(cloneRoot) {
    // Remove injected copy-image buttons & menus, thinking/worked-for collapsibles, and toolbars
    for (const el of cloneRoot.querySelectorAll(
      `[${BTN_ATTR}], #${MENU_ID}, [data-testid="thinking-collapsible-trigger"], [data-testid="worked-for-collapsible"], [data-testid="step-plan-chip"], [data-testid="cascade-system-message-toolbar"]`
    )) {
      el.remove();
    }
    // Remove action button toolbars (Copy response, thumbs up/down, copy code, etc.)
    const buttons = Array.from(cloneRoot.querySelectorAll('button'));
    for (const btn of buttons) {
      if (btn.closest('[data-testid="thinking-collapsible-trigger"]')) continue;
      if (matchButtonLabels(btn, CHROME_BTN_RE)) {
        const parent = btn.parentElement;
        btn.remove();
        // If the parent was just an action bar with no remaining text or visible widgets, remove it cleanly
        if (parent && parent !== cloneRoot && !parent.textContent.trim() && parent.querySelectorAll('button, svg, img, pre, code').length === 0) {
          parent.remove();
        }
      }
    }
    // Expand scrollable containers / code blocks so nothing is clipped
    for (const pre of cloneRoot.querySelectorAll('pre')) {
      pre.style.overflow = 'visible';
      pre.style.maxHeight = 'none';
      pre.style.whiteSpace = 'pre-wrap';
      pre.style.wordBreak = 'break-word';
    }
    for (const code of cloneRoot.querySelectorAll('pre code')) {
      code.style.whiteSpace = 'pre-wrap';
      code.style.wordBreak = 'break-word';
    }
  }

  // =========================================================================
  // 4. Card Builder & Offscreen SVG -> Canvas -> PNG Pipeline
  // =========================================================================
  function resolveCardPalette(themeSetting) {
    const dark = themeSetting === 'dark' || (themeSetting === 'auto' && isPageDark());
    if (themeSetting === 'clean') {
      const pageDark = isPageDark();
      return {
        isClean: true,
        dark: pageDark,
        outerBg: pageDark ? '#14171f' : '#ffffff',
        cardBg: pageDark ? '#14171f' : '#ffffff',
        cardBorder: 'none',
        cardShadow: 'none',
        textColor: pageDark ? '#e6edf3' : '#1f2328',
        mutedColor: pageDark ? '#8b949e' : '#656d76',
        dividerColor: pageDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
        userBg: pageDark ? 'rgba(99, 102, 241, 0.14)' : '#f1f5f9',
        userBorder: pageDark ? 'rgba(129, 140, 248, 0.25)' : '#e2e8f0',
      };
    }
    if (dark) {
      return {
        isClean: false,
        dark: true,
        outerBg: 'linear-gradient(135deg, #1b2234 0%, #141824 50%, #1f1b2e 100%)',
        cardBg: '#11151d',
        cardBorder: '1px solid rgba(148, 163, 184, 0.2)',
        cardShadow: '0 18px 48px rgba(0, 0, 0, 0.45)',
        textColor: '#e6edf3',
        mutedColor: '#94a3b8',
        dividerColor: 'rgba(148, 163, 184, 0.14)',
        userBg: 'rgba(99, 102, 241, 0.13)',
        userBorder: '1px solid rgba(129, 140, 248, 0.28)',
      };
    }
    return {
      isClean: false,
      dark: false,
      outerBg: 'linear-gradient(135deg, #e0e7ff 0%, #ede9fe 52%, #dbeafe 100%)',
      cardBg: '#ffffff',
      cardBorder: '1px solid rgba(15, 23, 42, 0.1)',
      cardShadow: '0 18px 44px rgba(15, 23, 42, 0.12)',
      textColor: '#1e293b',
      mutedColor: '#64748b',
      dividerColor: 'rgba(15, 23, 42, 0.08)',
      userBg: '#f8fafc',
      userBorder: '1px solid rgba(15, 23, 42, 0.08)',
    };
  }

  function formatTimestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function uint8ToBase64(u8) {
    const CHUNK = 0x8000;
    const parts = [];
    for (let i = 0; i < u8.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK)));
    }
    return btoa(parts.join(''));
  }

  function buildBrandSparkSvg(color) {
    const svg = createSvgEl('svg', {
      width: 14,
      height: 14,
      viewBox: '0 0 24 24',
      fill: color,
    });
    svg.appendChild(createSvgEl('path', {
      d: 'M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z',
    }));
    return svg;
  }

  async function renderNodesToPng(options) {
    const { responseEl, userEl, includeUserPrompt, themeSetting } = options;
    const palette = resolveCardPalette(themeSetting);
    const cssBundle = await collectDocumentStyles();
    const rootVars = extractRootCssVariables();

    const respRect = responseEl.getBoundingClientRect();
    const contentWidth = Math.max(520, Math.min(820, Math.round(respRect.width || 680)));
    const outerPad = palette.isClean ? 20 : 28;
    const cardPadX = palette.isClean ? 20 : 28;
    const cardPadY = palette.isClean ? 18 : 24;
    const cardWidth = contentWidth + cardPadX * 2;
    const totalWidth = cardWidth + outerPad * 2;

    // Build XHTML wrapper for both offscreen measurement and SVG <foreignObject>
    const pageDark = isPageDark();
    const themeAligned = palette.dark === pageDark;
    const xhtmlRoot = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    const htmlClass = document.documentElement.className || '';
    const bodyClass = document.body?.className || '';
    let combinedClass = [htmlClass, bodyClass].filter(Boolean).join(' ');
    if (!themeAligned) {
      combinedClass = combinedClass
        .split(/\s+/)
        .filter((c) => c && c !== 'dark' && c !== 'light')
        .concat(palette.dark ? ['dark'] : ['light'])
        .join(' ');
    }
    if (combinedClass) xhtmlRoot.setAttribute('class', combinedClass);
    const dataTheme = themeAligned
      ? document.documentElement.getAttribute('data-theme')
      : (palette.dark ? 'dark' : 'light');
    if (dataTheme) xhtmlRoot.setAttribute('data-theme', dataTheme);

    const bodyStyle = getComputedStyle(document.body || document.documentElement);
    const fontFamily = bodyStyle.fontFamily || "system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";
    const fontSize = bodyStyle.fontSize || '14px';
    const overrideVars = themeAligned
      ? ''
      : (palette.dark
        ? ';--background:#11151d;--foreground:#e6edf3;--muted:#1e293b;--muted-foreground:#94a3b8;--border:rgba(148,163,184,0.2);--card:#161b22;--card-foreground:#e6edf3;'
        : ';--background:#ffffff;--foreground:#1e293b;--muted:#f1f5f9;--muted-foreground:#64748b;--border:rgba(15,23,42,0.12);--card:#ffffff;--card-foreground:#1e293b;');
    xhtmlRoot.setAttribute(
      'style',
      `${rootVars}${overrideVars};box-sizing:border-box;width:${totalWidth}px;margin:0;padding:${outerPad}px;background:${palette.outerBg};font-family:${fontFamily};font-size:${fontSize};color:${palette.textColor};-webkit-font-smoothing:antialiased;`
    );

    const card = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    card.setAttribute(
      'style',
      `box-sizing:border-box;width:${cardWidth}px;background:${palette.cardBg};border:${palette.cardBorder};border-radius:${palette.isClean ? 8 : 16}px;box-shadow:${palette.cardShadow};overflow:hidden;`
    );

    // Header
    if (!palette.isClean) {
      const header = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      header.setAttribute(
        'style',
        `display:flex;align-items:center;justify-content:space-between;padding:14px ${cardPadX}px;border-bottom:1px solid ${palette.dividerColor};`
      );

      const leftBrand = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      leftBrand.setAttribute('style', 'display:flex;align-items:center;gap:8px;');
      const dots = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      dots.setAttribute('style', 'display:flex;align-items:center;gap:5px;margin-right:4px;');
      for (const c of ['#ff5f56', '#ffbd2e', '#27c93f']) {
        const dot = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
        dot.setAttribute('style', `display:inline-block;width:9px;height:9px;border-radius:50%;background:${c};`);
        dots.appendChild(dot);
      }
      leftBrand.appendChild(dots);
      leftBrand.appendChild(buildBrandSparkSvg(palette.dark ? '#818cf8' : '#4f46e5'));
      const brandTitle = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      brandTitle.setAttribute('style', `font-size:12.5px;font-weight:600;color:${palette.textColor};letter-spacing:0.2px;`);
      brandTitle.textContent = 'Antigravity';
      leftBrand.appendChild(brandTitle);

      const rightTime = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      rightTime.setAttribute('style', `font-size:11.5px;color:${palette.mutedColor};`);
      rightTime.textContent = formatTimestamp();

      header.appendChild(leftBrand);
      header.appendChild(rightTime);
      card.appendChild(header);
    }

    // Body container
    const bodyWrap = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    bodyWrap.setAttribute(
      'style',
      `box-sizing:border-box;padding:${cardPadY}px ${cardPadX}px;color:${palette.textColor};line-height:1.65;word-break:break-word;`
    );

    if (includeUserPrompt && userEl) {
      const userClone = userEl.cloneNode(true);
      stripInteractiveChromeFromClone(userClone);
      await sanitizeClonedAssets(userEl, userClone);
      const userBox = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      userBox.setAttribute(
        'style',
        `box-sizing:border-box;margin-bottom:18px;padding:12px 16px;border-radius:10px;background:${palette.userBg};border:${palette.userBorder};`
      );
      const userTag = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      userTag.setAttribute('style', `font-size:11px;font-weight:600;color:${palette.mutedColor};margin-bottom:4px;`);
      userTag.textContent = '提问';
      userBox.appendChild(userTag);
      userBox.appendChild(userClone);
      bodyWrap.appendChild(userBox);
    }

    const respNodesToRender = [];
    if (responseEl.getAttribute?.('data-testid') === 'agent-response') {
      const explicitTexts = Array.from(responseEl.querySelectorAll('[data-testid="planner-response-text"]'))
        .filter((el) => !isInsideCodeOrThinking(el) && ((el.textContent || '').trim().length > 0 || el.querySelector('pre, img, svg, table')));
      if (explicitTexts.length > 0) {
        respNodesToRender.push(...explicitTexts);
      } else {
        respNodesToRender.push(responseEl);
      }
    } else {
      respNodesToRender.push(responseEl);
    }
    for (let idx = 0; idx < respNodesToRender.length; idx++) {
      const srcNode = respNodesToRender[idx];
      const respClone = srcNode.cloneNode(true);
      stripInteractiveChromeFromClone(respClone);
      await sanitizeClonedAssets(srcNode, respClone);
      respClone.style.width = '100%';
      respClone.style.maxWidth = '100%';
      respClone.style.margin = idx > 0 ? '14px 0 0 0' : '0';
      bodyWrap.appendChild(respClone);
    }
    card.appendChild(bodyWrap);

    if (!palette.isClean) {
      const footer = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      footer.setAttribute(
        'style',
        `display:flex;align-items:center;justify-content:space-between;padding:10px ${cardPadX}px;border-top:1px solid ${palette.dividerColor};font-size:11px;color:${palette.mutedColor};`
      );
      const fLeft = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      fLeft.textContent = 'Generated by Google Antigravity';
      const fRight = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      fRight.textContent = 'AI Response Card';
      footer.appendChild(fLeft);
      footer.appendChild(fRight);
      card.appendChild(footer);
    }

    xhtmlRoot.appendChild(card);

    // Measure actual layout height in real DOM (with injected stylesheets active)
    const measurer = document.createElement('div');
    measurer.setAttribute(
      'style',
      `position:fixed;left:-100000px;top:0;width:${totalWidth}px;visibility:hidden;pointer-events:none;z-index:-1;`
    );
    measurer.appendChild(xhtmlRoot);
    (document.body || document.documentElement).appendChild(measurer);
    // Allow micro-layout settle
    await new Promise((r) => requestAnimationFrame(r));
    const measuredRect = xhtmlRoot.getBoundingClientRect();
    const totalHeight = Math.max(120, Math.ceil(measuredRect.height));
    measurer.remove();

    // Build SVG document with embedded styles + foreignObject
    const svg = createSvgEl('svg', {
      xmlns: 'http://www.w3.org/2000/svg',
      width: totalWidth,
      height: totalHeight,
      viewBox: `0 0 ${totalWidth} ${totalHeight}`,
    });

    const defsStyle = createSvgEl('style');
    const overrideCss = `
      *, *::before, *::after { box-sizing: border-box; }
      ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
      pre, code { max-height: none !important; }
      pre { overflow: visible !important; white-space: pre-wrap !important; word-break: break-word !important; }
    `;
    defsStyle.textContent = `${cssBundle}\n${overrideCss}`;
    svg.appendChild(defsStyle);

    const fo = createSvgEl('foreignObject', {
      x: 0,
      y: 0,
      width: totalWidth,
      height: totalHeight,
    });
    fo.appendChild(xhtmlRoot);
    svg.appendChild(fo);

    const svgStr = new XMLSerializer().serializeToString(svg);
    const svgBytes = new TextEncoder().encode(svgStr);
    const svgDataUrl = `data:image/svg+xml;base64,${uint8ToBase64(svgBytes)}`;

    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('SVG 渲染失败'));
      image.src = svgDataUrl;
    });

    // Guard Chromium max canvas texture height (keep within ~15000px)
    const dpr = Math.max(0.75, Math.min(2, Math.floor((15000 / totalHeight) * 10) / 10));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(totalWidth * dpr);
    canvas.height = Math.round(totalHeight * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.scale(dpr, dpr);
    ctx.drawImage(img, 0, 0, totalWidth, totalHeight);

    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('PNG 编码失败'));
      }, 'image/png');
    });

    const arrBuf = await pngBlob.arrayBuffer();
    const pngBase64 = uint8ToBase64(new Uint8Array(arrBuf));
    return { pngBlob, pngBase64, width: totalWidth, height: totalHeight };
  }

  // =========================================================================
  // 5. Clipboard & File Export
  // =========================================================================
  async function writePngToClipboard(pngBlob, pngBase64) {
    const ipcRes = await invokeMainBridge('write', { base64: pngBase64 });
    if (ipcRes && ipcRes.ok) return true;

    if (navigator.clipboard && typeof ClipboardItem === 'function') {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      return true;
    }
    throw new Error((ipcRes && ipcRes.error) || '剪贴板写入失败');
  }

  async function savePngFile(pngBlob, pngBase64) {
    const fname = `antigravity-${formatTimestamp().replace(/[: ]/g, '-')}.png`;
    const ipcRes = await invokeMainBridge('save', { base64: pngBase64, filename: fname });
    if (ipcRes && ipcRes.ok) {
      return ipcRes.filePath || fname;
    }
    if (ipcRes && ipcRes.canceled) {
      return null;
    }
    // Web fallback download
    const url = URL.createObjectURL(pngBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return fname;
  }

  // =========================================================================
  // 6. DOM Target Resolution & Button Injection
  // =========================================================================
  const FEEDBACK_BTN_RE = /^(good\s*response|bad\s*response|thumbs\s*(up|down)|有帮助|无帮助|赞|踩)$/i;

  function isInsideCodeOrThinking(el) {
    return Boolean(
      el.closest('pre, code, [data-testid="thinking-collapsible-trigger"], [data-testid="user-input-step"], [data-testid="agent-input-box"]')
    );
  }

  function findPrecedingUserPrompt(responseEl) {
    const anchor = responseEl.closest?.('[data-testid="agent-response"]') || responseEl;
    const allUsers = Array.from(document.querySelectorAll('[data-testid="user-input-step"], [data-quotable="true"]'));
    let nearest = null;
    for (const u of allUsers) {
      if (u.closest('[data-testid="agent-response"], [data-testid="agent-input-box"]')) continue;
      const pos = u.compareDocumentPosition(anchor);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
        nearest = u.closest('[data-testid="user-input-step"]') || u;
      }
    }
    return nearest;
  }

  function resolveCaptureRootFromButton(_btn, anchorEl) {
    return anchorEl;
  }

  function closeContextMenu() {
    if (activeMenuCloser) {
      activeMenuCloser();
      activeMenuCloser = null;
    }
    const m = document.getElementById(MENU_ID);
    if (m) m.remove();
  }

  function openContextMenu(anchorBtn, responseEl) {
    closeContextMenu();
    const dark = isPageDark();
    const menu = document.createElement('div');
    menu.id = MENU_ID;
    if (!dark) menu.className = 'agy-menu-light';

    const addItem = (text, badge, onClick) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'agy-menu-item';
      const spanText = document.createElement('span');
      spanText.textContent = text;
      item.appendChild(spanText);
      if (badge) {
        const spanBadge = document.createElement('span');
        spanBadge.style.opacity = '0.65';
        spanBadge.style.fontSize = '11px';
        spanBadge.textContent = badge;
        item.appendChild(spanBadge);
      }
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        closeContextMenu();
        onClick();
      });
      menu.appendChild(item);
    };

    const addSep = () => {
      const sep = document.createElement('div');
      sep.className = 'agy-menu-sep';
      menu.appendChild(sep);
    };

    const addLabel = (txt) => {
      const lbl = document.createElement('div');
      lbl.className = 'agy-menu-label';
      lbl.textContent = txt;
      menu.appendChild(lbl);
    };

    addItem('复制本条回答为图片', '点击按钮默认', () => {
      triggerCapture(anchorBtn, responseEl, { includeUserPrompt: false, saveFile: false });
    });
    const userEl = findPrecedingUserPrompt(responseEl);
    if (userEl) {
      addItem('复制「提问 + 回答」卡片', '', () => {
        triggerCapture(anchorBtn, responseEl, { includeUserPrompt: true, saveFile: false });
      });
    }
    addItem('保存为 PNG 文件...', 'Shift+点击', () => {
      triggerCapture(anchorBtn, responseEl, { includeUserPrompt: false, saveFile: true });
    });

    addSep();
    addLabel('卡片外观风格');
    const curTheme = getSavedTheme();
    const themes = [
      ['auto', '跟随界面主题'],
      ['dark', '极夜深色卡片'],
      ['light', '清爽浅色卡片'],
      ['clean', '纯净无边框'],
    ];
    for (const [id, label] of themes) {
      addItem(label, curTheme === id ? '✓ 当前' : '', () => {
        setSavedTheme(id);
        showToast(`已切换外观：${label}`);
      });
    }

    document.body.appendChild(menu);
    const bRect = anchorBtn.getBoundingClientRect();
    const mRect = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - mRect.width - 8, bRect.right - mRect.width));
    const top = bRect.top - mRect.height - 8 > 8 ? bRect.top - mRect.height - 8 : Math.min(window.innerHeight - mRect.height - 8, bRect.bottom + 6);
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;

    const onDocDown = (e) => {
      if (!menu.contains(e.target) && e.target !== anchorBtn) closeContextMenu();
    };
    const onEsc = (e) => {
      if (e.key === 'Escape') closeContextMenu();
    };
    setTimeout(() => {
      document.addEventListener('mousedown', onDocDown, true);
      document.addEventListener('keydown', onEsc, true);
    }, 0);
    activeMenuCloser = () => {
      document.removeEventListener('mousedown', onDocDown, true);
      document.removeEventListener('keydown', onEsc, true);
    };
  }

  async function triggerCapture(btn, responseEl, opts = {}) {
    if (!responseEl || !responseEl.isConnected) {
      showToast('未找到回答内容区域', true);
      return;
    }
    if (btn.getAttribute('data-state') === 'busy') return;

    btn.setAttribute('data-state', 'busy');
    setButtonIcon(btn, buildSpinnerIconSvg(15));

    try {
      const targetRoot = resolveCaptureRootFromButton(btn, responseEl);
      const userEl = opts.includeUserPrompt ? findPrecedingUserPrompt(targetRoot) : null;
      const { pngBlob, pngBase64 } = await renderNodesToPng({
        responseEl: targetRoot,
        userEl,
        includeUserPrompt: Boolean(opts.includeUserPrompt),
        themeSetting: getSavedTheme(),
      });

      if (opts.saveFile) {
        const saved = await savePngFile(pngBlob, pngBase64);
        if (saved) {
          btn.setAttribute('data-state', 'done');
          setButtonIcon(btn, buildCheckIconSvg(15));
          showToast('已保存回答图片');
        } else {
          btn.removeAttribute('data-state');
          setButtonIcon(btn, buildCameraIconSvg(15));
        }
      } else {
        await writePngToClipboard(pngBlob, pngBase64);
        btn.setAttribute('data-state', 'done');
        setButtonIcon(btn, buildCheckIconSvg(15));
        showToast(opts.includeUserPrompt ? '已复制「提问+回答」图片到剪贴板' : '已复制回答图片到剪贴板');
      }
    } catch (err) {
      btn.removeAttribute('data-state');
      setButtonIcon(btn, buildCameraIconSvg(15));
      showToast(`生成图片失败：${err && err.message ? err.message : err}`, true);
      return;
    }

    setTimeout(() => {
      if (btn.isConnected && btn.getAttribute('data-state') === 'done') {
        btn.removeAttribute('data-state');
        setButtonIcon(btn, buildCameraIconSvg(15));
      }
    }, 1800);
  }

  function createCopyImageButton(responseEl, isFloating) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute(BTN_ATTR, '1');
    if (isFloating) btn.setAttribute('data-floating', '1');
    btn.setAttribute('aria-label', '复制回答为图片');
    btn.setAttribute('title', '复制回答为图片（Shift+点击保存文件，右键更多选项）');
    setButtonIcon(btn, buildCameraIconSvg(15));

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey) {
        openContextMenu(btn, responseEl);
        return;
      }
      triggerCapture(btn, responseEl, {
        includeUserPrompt: false,
        saveFile: e.shiftKey,
      });
    });

    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openContextMenu(btn, responseEl);
    });

    return btn;
  }

  const observedRoots = new WeakSet();
  let lastDiagSig = '';
  let rootObserver = null;

  function collectAllRoots() {
    const roots = [document];
    const queue = [document.documentElement || document.body].filter(Boolean);
    const seen = new Set();
    while (queue.length) {
      const node = queue.shift();
      if (!node || seen.has(node)) continue;
      seen.add(node);
      if (node.shadowRoot && !roots.includes(node.shadowRoot)) {
        roots.push(node.shadowRoot);
        queue.push(node.shadowRoot);
      }
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT);
      let cur;
      while ((cur = walker.nextNode())) {
        if (cur.shadowRoot && !roots.includes(cur.shadowRoot)) {
          roots.push(cur.shadowRoot);
          queue.push(cur.shadowRoot);
        }
      }
    }
    return roots;
  }

  function findAgentResponseFromFeedbackBtn(feedbackBtn) {
    const explicit = feedbackBtn.closest?.('[data-testid="agent-response"]');
    if (explicit) return explicit;
    let cur = feedbackBtn.parentElement;
    for (let depth = 0; depth < 15 && cur && cur !== document.body && cur !== document.documentElement; depth++) {
      const candidates = Array.from(
        cur.querySelectorAll('[data-testid="agent-response"], [data-testid="planner-response-text"]')
      );
      let nearest = null;
      for (const c of candidates) {
        if (c.contains(feedbackBtn)) continue;
        const pos = c.compareDocumentPosition(feedbackBtn);
        if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
          nearest = c;
        }
      }
      if (nearest) return nearest;
      // Fallback: if this turn container holds non-trivial prose/code blocks before the feedback toolbar
      if (!cur.querySelector('[data-testid="user-input-step"], [data-testid="user-message"], [data-testid="agent-input-box"]')) {
        for (let i = cur.children.length - 1; i >= 0; i--) {
          const ch = cur.children[i];
          if (ch.contains(feedbackBtn)) continue;
          const pos = ch.compareDocumentPosition(feedbackBtn);
          if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
          if ((ch.textContent || '').trim().length >= 8 || ch.querySelector('pre, code, table, p, ul, ol')) {
            return ch;
          }
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function findToolbarAroundFeedbackBtn(feedbackBtn) {
    let bar = feedbackBtn.parentElement;
    for (let d = 0; d < 4 && bar && bar !== document.body; d++) {
      const siblings = Array.from(bar.querySelectorAll('button')).filter(
        (b) => !b.hasAttribute(BTN_ATTR) && !b.closest('pre, code')
      );
      const copyBtn = siblings.find((b) => matchButtonLabels(b, NATIVE_COPY_BTN_RE));
      if (copyBtn) {
        return { bar, anchorBtn: copyBtn, insertAfter: true };
      }
      bar = bar.parentElement;
    }
    return feedbackBtn.parentElement
      ? { bar: feedbackBtn.parentElement, anchorBtn: feedbackBtn, insertAfter: false }
      : null;
  }

  function describeElementBrief(el) {
    if (!el || el.nodeType !== 1) return '';
    const tid = el.getAttribute('data-testid');
    const cls = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 3).join('.') : '';
    return `${el.tagName.toLowerCase()}${tid ? `[${tid}]` : ''}${cls ? `.${cls}` : ''}`;
  }

  function emitDiagSnapshot(roots) {
    try {
      if (localStorage.getItem('agy_copy_img_debug') !== '1') return;
      const testIds = [];
      const btnLabels = [];
      let mountedInline = 0;
      let mountedFloating = 0;
      let agentRespCount = 0;
      let respTextCount = 0;
      let feedbackBtnCount = 0;
      let sampleChain = [];
      let sampleRespChildren = [];
      for (const r of roots) {
        for (const b of r.querySelectorAll(`[${BTN_ATTR}]`)) {
          if (b.getAttribute('data-floating') === '1') mountedFloating++;
          else mountedInline++;
        }
        const ars = r.querySelectorAll('[data-testid="agent-response"]');
        agentRespCount += ars.length;
        if (sampleRespChildren.length === 0 && ars.length > 0) {
          sampleRespChildren = Array.from(ars[ars.length - 1].children).map(describeElementBrief).slice(0, 10);
        }
        respTextCount += r.querySelectorAll('[data-testid="planner-response-text"]').length;
        for (const el of r.querySelectorAll('[data-testid]')) {
          const id = el.getAttribute('data-testid');
          if (id && !testIds.includes(id) && testIds.length < 40) testIds.push(id);
        }
        for (const b of r.querySelectorAll('button')) {
          if (b.hasAttribute(BTN_ATTR)) continue;
          if (matchButtonLabels(b, FEEDBACK_BTN_RE)) {
            feedbackBtnCount++;
            if (sampleChain.length === 0) {
              let p = b;
              for (let k = 0; k < 6 && p && p !== document.body; k++) {
                sampleChain.push(describeElementBrief(p));
                p = p.parentElement;
              }
            }
          }
          const lbl = [b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-tooltip')].filter(Boolean).join('|');
          if (lbl && !btnLabels.includes(lbl) && btnLabels.length < 30) btnLabels.push(lbl);
        }
      }
      const sig = `${location.href}|${roots.length}|${agentRespCount}|${respTextCount}|${feedbackBtnCount}|${mountedInline}|${mountedFloating}`;
      if (sig === lastDiagSig) return;
      lastDiagSig = sig;
      void invokeMainBridge('diag', {
        url: location.href,
        isTop: window.top === window.self,
        readyState: document.readyState,
        agentRespCount,
        respTextCount,
        feedbackBtnCount,
        mountedInline,
        mountedFloating,
        sampleChain,
        sampleRespChildren,
        testIds,
        btnLabels,
      }).catch(() => {});
    } catch (_) {}
  }

  function scanAndMountButtons() {
    ensureStyles(document.head || document.documentElement);
    const roots = collectAllRoots();
    for (const root of roots) {
      if (root !== document) {
        ensureStyles(root);
      }
      if (rootObserver && root !== document && !observedRoots.has(root)) {
        try {
          rootObserver.observe(root, { childList: true, subtree: true });
          observedRoots.add(root);
        } catch (_) {}
      }

      // 1. Primary path: locate every AI response toolbar via exclusive Good/Bad response buttons
      for (const btn of root.querySelectorAll('button')) {
        if (btn.hasAttribute(BTN_ATTR) || btn.closest('pre, code')) continue;
        if (!matchButtonLabels(btn, FEEDBACK_BTN_RE)) continue;
        const toolbarInfo = findToolbarAroundFeedbackBtn(btn);
        if (!toolbarInfo || !toolbarInfo.bar) continue;
        if (toolbarInfo.bar.querySelector(`[${BTN_ATTR}]`)) continue;

        const targetResp = findAgentResponseFromFeedbackBtn(btn);
        if (!targetResp) continue;

        // Clean any old floating button inside targetResp now that the toolbar exists
        for (const oldFloat of targetResp.querySelectorAll(`[${BTN_ATTR}][data-floating="1"]`)) {
          const host = oldFloat.parentElement;
          oldFloat.remove();
          if (host) host.removeAttribute(FLOATING_ATTR);
        }

        const imgBtn = createCopyImageButton(targetResp, false);
        if (toolbarInfo.insertAfter) {
          toolbarInfo.anchorBtn.after(imgBtn);
        } else {
          toolbarInfo.anchorBtn.before(imgBtn);
        }
        targetResp.setAttribute(HOST_BOUND_ATTR, '1');
      }
    }
    emitDiagSnapshot(roots);
  }

  function startObserver() {
    const target = document.body || document.documentElement;
    if (!target) return;

    if (!rootObserver) {
      let scheduled = false;
      const scheduleScan = () => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          scanAndMountButtons();
        });
      };
      rootObserver = new MutationObserver(scheduleScan);
    }

    if (!observedRoots.has(target)) {
      try {
        rootObserver.observe(target, { childList: true, subtree: true });
        observedRoots.add(target);
      } catch (_) {}
    }

    scanAndMountButtons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver);
  } else {
    startObserver();
  }
  window.addEventListener('load', startObserver);
  for (const delay of [150, 500, 1200, 3000]) {
    setTimeout(startObserver, delay);
  }
  setInterval(startObserver, 2500);
})();

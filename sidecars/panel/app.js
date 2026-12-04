(() => {
  'use strict';

  const SAMPLE_MD = `## Antigravity 回答长图卡片

支持将任意回答或 Markdown 文本渲染为 **2x Retina 高清长图**，保留结构化排版与代码块：

- 标题、加粗、行内 \`code\` 与有序/无序列表
- 多行代码块与表格自动换行，不截断、无滚动条
- 4 种外观风格：跟随界面 / 极夜深色 / 清爽浅色 / 纯净无框

\`\`\`javascript
function copyResponseAsImage(cardNode) {
  return renderRetinaPng(cardNode, { scale: 2 });
}
\`\`\`

| 快捷方式 | 说明 |
| --- | --- |
| 左键点击 🖼️ | 一键写入系统剪贴板 |
| Shift + 点击 | 另存为 PNG 文件 |`;

  const host = window.sidecar;
  const apiFetch = (url, opts) => (host && typeof host.fetch === 'function' ? host.fetch(url, opts) : fetch(url, opts));

  const $ = (id) => document.getElementById(id);
  let currentPrefs = { theme: 'auto', showHeader: true, showFooter: true };
  let toastTimer = null;

  function showToast(msg, isErr = false) {
    const el = $('toast');
    el.textContent = msg;
    el.className = isErr ? 'toast err' : 'toast';
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2600);
  }

  function isPageDark() {
    try {
      const bg = getComputedStyle(document.body || document.documentElement).backgroundColor;
      const m = bg.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
      if (m) {
        const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
        return lum < 0.5;
      }
    } catch {}
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function resolvePalette(theme) {
    const dark = theme === 'dark' || (theme === 'auto' && isPageDark());
    if (theme === 'clean') {
      const pd = isPageDark();
      return {
        isClean: true,
        dark: pd,
        outerBg: pd ? '#14171f' : '#ffffff',
        cardBg: pd ? '#14171f' : '#ffffff',
        cardBorder: 'none',
        cardShadow: 'none',
        textColor: pd ? '#e6edf3' : '#1f2328',
        mutedColor: pd ? '#8b949e' : '#64748b',
        dividerColor: pd ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
        codeBg: pd ? '#0b0e14' : '#f6f8fa',
        codeText: pd ? '#a5f3fc' : '#0f172a',
        inlineBg: pd ? 'rgba(148,163,184,0.16)' : 'rgba(15,23,42,0.07)',
      };
    }
    if (dark) {
      return {
        isClean: false,
        dark: true,
        outerBg: 'linear-gradient(135deg, #1b2234 0%, #141824 50%, #1f1b2e 100%)',
        cardBg: '#11151d',
        cardBorder: '1px solid rgba(148, 163, 184, 0.22)',
        cardShadow: '0 16px 40px rgba(0, 0, 0, 0.42)',
        textColor: '#e6edf3',
        mutedColor: '#94a3b8',
        dividerColor: 'rgba(148, 163, 184, 0.16)',
        codeBg: '#090c12',
        codeText: '#a5f3fc',
        inlineBg: 'rgba(148, 163, 184, 0.16)',
      };
    }
    return {
      isClean: false,
      dark: false,
      outerBg: 'linear-gradient(135deg, #e0e7ff 0%, #ede9fe 52%, #dbeafe 100%)',
      cardBg: '#ffffff',
      cardBorder: '1px solid rgba(15, 23, 42, 0.1)',
      cardShadow: '0 16px 38px rgba(15, 23, 42, 0.12)',
      textColor: '#1e293b',
      mutedColor: '#64748b',
      dividerColor: 'rgba(15, 23, 42, 0.08)',
      codeBg: '#f1f5f9',
      codeText: '#0f172a',
      inlineBg: 'rgba(99, 102, 241, 0.1)',
    };
  }

  function appendInlineNodes(parent, text, pal) {
    const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`)/g;
    let last = 0;
    let m;
    while ((m = tokenRe.exec(text)) !== null) {
      if (m.index > last) {
        parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      }
      const tok = m[0];
      if (tok.startsWith('**')) {
        const strong = document.createElementNS('http://www.w3.org/1999/xhtml', 'strong');
        strong.textContent = tok.slice(2, -2);
        parent.appendChild(strong);
      } else if (tok.startsWith('`')) {
        const code = document.createElementNS('http://www.w3.org/1999/xhtml', 'code');
        code.setAttribute(
          'style',
          `padding:1px 5px;border-radius:4px;background:${pal.inlineBg};font-family:Consolas,monospace;font-size:0.9em;`
        );
        code.textContent = tok.slice(1, -1);
        parent.appendChild(code);
      }
      last = tokenRe.lastIndex;
    }
    if (last < text.length) {
      parent.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  function renderMarkdownToDom(mdText, pal) {
    const root = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    const lines = String(mdText || '').replace(/\r\n/g, '\n').split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      // Code block
      if (line.trim().startsWith('```')) {
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        i++;
        const pre = document.createElementNS('http://www.w3.org/1999/xhtml', 'pre');
        pre.setAttribute(
          'style',
          `margin:10px 0;padding:12px 14px;border-radius:9px;background:${pal.codeBg};border:1px solid ${pal.dividerColor};font-family:Consolas,monospace;font-size:12px;line-height:1.55;color:${pal.codeText};white-space:pre-wrap;word-break:break-word;overflow:visible;`
        );
        const code = document.createElementNS('http://www.w3.org/1999/xhtml', 'code');
        code.textContent = codeLines.join('\n');
        pre.appendChild(code);
        root.appendChild(pre);
        continue;
      }
      // Heading
      const hm = line.match(/^(#{1,3})\s+(.+)$/);
      if (hm) {
        const lvl = hm[1].length;
        const h = document.createElementNS('http://www.w3.org/1999/xhtml', `h${lvl}`);
        const sizes = { 1: '19px', 2: '16.5px', 3: '14.5px' };
        h.setAttribute('style', `margin:10px 0 8px;font-size:${sizes[lvl]};font-weight:700;line-height:1.35;color:${pal.dark ? '#93c5fd' : '#3730a3'};`);
        appendInlineNodes(h, hm[2], pal);
        root.appendChild(h);
        i++;
        continue;
      }
      // Table
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
        const parseCells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseCells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(parseCells(lines[i]));
          i++;
        }
        const table = document.createElementNS('http://www.w3.org/1999/xhtml', 'table');
        table.setAttribute('style', 'width:100%;border-collapse:collapse;margin:10px 0;font-size:12.5px;');
        const thead = document.createElementNS('http://www.w3.org/1999/xhtml', 'thead');
        const htr = document.createElementNS('http://www.w3.org/1999/xhtml', 'tr');
        for (const hText of headers) {
          const th = document.createElementNS('http://www.w3.org/1999/xhtml', 'th');
          th.setAttribute('style', `border:1px solid ${pal.dividerColor};padding:6px 10px;text-align:left;background:${pal.inlineBg};font-weight:600;`);
          appendInlineNodes(th, hText, pal);
          htr.appendChild(th);
        }
        thead.appendChild(htr);
        table.appendChild(thead);
        const tbody = document.createElementNS('http://www.w3.org/1999/xhtml', 'tbody');
        for (const row of rows) {
          const tr = document.createElementNS('http://www.w3.org/1999/xhtml', 'tr');
          for (let c = 0; c < headers.length; c++) {
            const td = document.createElementNS('http://www.w3.org/1999/xhtml', 'td');
            td.setAttribute('style', `border:1px solid ${pal.dividerColor};padding:6px 10px;text-align:left;`);
            appendInlineNodes(td, row[c] || '', pal);
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        root.appendChild(table);
        continue;
      }
      // Unordered list
      if (/^\s*[-*]\s+/.test(line)) {
        const ul = document.createElementNS('http://www.w3.org/1999/xhtml', 'ul');
        ul.setAttribute('style', 'margin:6px 0 10px;padding-left:20px;');
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          const li = document.createElementNS('http://www.w3.org/1999/xhtml', 'li');
          li.setAttribute('style', 'margin:3px 0;');
          appendInlineNodes(li, lines[i].replace(/^\s*[-*]\s+/, ''), pal);
          ul.appendChild(li);
          i++;
        }
        root.appendChild(ul);
        continue;
      }
      // Blockquote
      if (line.trim().startsWith('>')) {
        const bq = document.createElementNS('http://www.w3.org/1999/xhtml', 'blockquote');
        bq.setAttribute('style', `margin:8px 0;padding:6px 12px;border-left:3px solid #6366f1;background:${pal.inlineBg};border-radius:0 6px 6px 0;`);
        appendInlineNodes(bq, line.replace(/^\s*>\s?/, ''), pal);
        root.appendChild(bq);
        i++;
        continue;
      }
      // Paragraph
      const p = document.createElementNS('http://www.w3.org/1999/xhtml', 'p');
      p.setAttribute('style', 'margin:6px 0;line-height:1.65;');
      appendInlineNodes(p, line, pal);
      root.appendChild(p);
      i++;
    }
    return root;
  }

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    return el;
  }

  function formatTimestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function buildCardElement(mdText, themeSetting, widthPx = 560) {
    const pal = resolvePalette(themeSetting);
    const outerPad = pal.isClean ? 16 : 24;
    const cardPad = pal.isClean ? 18 : 22;
    const cardW = widthPx;
    const totalW = cardW + outerPad * 2;

    const xhtmlRoot = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    xhtmlRoot.setAttribute(
      'style',
      `box-sizing:border-box;width:${totalW}px;margin:0 auto;padding:${outerPad}px;background:${pal.outerBg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;font-size:13.5px;color:${pal.textColor};-webkit-font-smoothing:antialiased;`
    );

    const card = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    card.setAttribute(
      'style',
      `box-sizing:border-box;width:${cardW}px;background:${pal.cardBg};border:${pal.cardBorder};border-radius:${pal.isClean ? 8 : 14}px;box-shadow:${pal.cardShadow};overflow:hidden;`
    );

    if (!pal.isClean) {
      const header = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      header.setAttribute('style', `display:flex;align-items:center;justify-content:space-between;padding:12px ${cardPad}px;border-bottom:1px solid ${pal.dividerColor};`);
      const left = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      left.setAttribute('style', 'display:flex;align-items:center;gap:7px;');
      for (const c of ['#ff5f56', '#ffbd2e', '#27c93f']) {
        const dot = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
        dot.setAttribute('style', `display:inline-block;width:8px;height:8px;border-radius:50%;background:${c};`);
        left.appendChild(dot);
      }
      const title = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      title.setAttribute('style', `margin-left:4px;font-size:12px;font-weight:600;color:${pal.textColor};`);
      title.textContent = 'Antigravity';
      left.appendChild(title);
      const time = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      time.setAttribute('style', `font-size:11px;color:${pal.mutedColor};`);
      time.textContent = formatTimestamp();
      header.appendChild(left);
      header.appendChild(time);
      card.appendChild(header);
    }

    const body = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    body.setAttribute('style', `padding:${cardPad}px;color:${pal.textColor};word-break:break-word;`);
    body.appendChild(renderMarkdownToDom(mdText, pal));
    card.appendChild(body);

    if (!pal.isClean) {
      const footer = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      footer.setAttribute('style', `display:flex;align-items:center;justify-content:space-between;padding:9px ${cardPad}px;border-top:1px solid ${pal.dividerColor};font-size:11px;color:${pal.mutedColor};`);
      const fl = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      fl.textContent = 'Generated by Google Antigravity';
      const fr = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      fr.textContent = 'AI Response Card';
      footer.appendChild(fl);
      footer.appendChild(fr);
      card.appendChild(footer);
    }

    xhtmlRoot.appendChild(card);
    return { xhtmlRoot, totalWidth: totalW };
  }

  function updatePreview() {
    const mount = $('preview-mount');
    const md = $('md-input').value || SAMPLE_MD;
    while (mount.firstChild) mount.removeChild(mount.firstChild);
    const { xhtmlRoot } = buildCardElement(md, currentPrefs.theme, 520);
    mount.appendChild(xhtmlRoot);
  }

  function uint8ToBase64(u8) {
    const CHUNK = 0x8000;
    const parts = [];
    for (let i = 0; i < u8.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK)));
    }
    return btoa(parts.join(''));
  }

  async function renderCardPngBase64() {
    const md = $('md-input').value || SAMPLE_MD;
    const { xhtmlRoot, totalWidth } = buildCardElement(md, currentPrefs.theme, 660);

    const measurer = document.createElement('div');
    measurer.setAttribute('style', `position:fixed;left:-100000px;top:0;width:${totalWidth}px;visibility:hidden;pointer-events:none;`);
    measurer.appendChild(xhtmlRoot);
    document.body.appendChild(measurer);
    await new Promise((r) => requestAnimationFrame(r));
    const totalHeight = Math.max(120, Math.ceil(xhtmlRoot.getBoundingClientRect().height));
    measurer.remove();

    const svg = createSvgEl('svg', {
      xmlns: 'http://www.w3.org/2000/svg',
      width: totalWidth,
      height: totalHeight,
      viewBox: `0 0 ${totalWidth} ${totalHeight}`,
    });
    const style = createSvgEl('style');
    style.textContent = '*, *::before, *::after { box-sizing: border-box; }';
    svg.appendChild(style);
    const fo = createSvgEl('foreignObject', { x: 0, y: 0, width: totalWidth, height: totalHeight });
    fo.appendChild(xhtmlRoot);
    svg.appendChild(fo);

    const svgStr = new XMLSerializer().serializeToString(svg);
    const svgB64 = uint8ToBase64(new TextEncoder().encode(svgStr));
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('SVG 渲染失败'));
      image.src = `data:image/svg+xml;base64,${svgB64}`;
    });

    const dpr = Math.max(0.75, Math.min(2, Math.floor((15000 / totalHeight) * 10) / 10));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(totalWidth * dpr);
    canvas.height = Math.round(totalHeight * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.drawImage(img, 0, 0, totalWidth, totalHeight);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png');
    });
    const arrBuf = await blob.arrayBuffer();
    return uint8ToBase64(new Uint8Array(arrBuf));
  }

  function syncThemePills() {
    for (const pill of document.querySelectorAll('#theme-pills .pill')) {
      pill.classList.toggle('active', pill.dataset.theme === currentPrefs.theme);
    }
  }

  async function loadStatus() {
    try {
      const res = await apiFetch('/api/status', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (data.preferences) {
        currentPrefs = data.preferences;
        syncThemePills();
        updatePreview();
      }
      const p = data.patch || {};
      const badge = $('patch-badge');
      const notice = $('patch-notice');
      if (!p.found) {
        badge.textContent = '未检测到客户端';
        badge.className = 'status-badge warn';
      } else if (p.installed && p.upToDate) {
        badge.textContent = '已启用（最新版）';
        badge.className = 'status-badge ok';
      } else if (p.installed) {
        badge.textContent = '已启用（有可用更新）';
        badge.className = 'status-badge warn';
      } else {
        badge.textContent = '未安装快捷按钮';
        badge.className = 'status-badge warn';
      }
      if (data.autoReinstalledNotice && notice) {
        notice.hidden = false;
        notice.textContent = `检测到 Antigravity 已升级至 v${p.appVersion || ''}，插件已自动为你重新注入主界面快捷按钮！完全退出并重启 Antigravity 即可恢复显示。`;
      }
      $('meta-version').textContent = p.appVersion || '—';
      $('meta-state').textContent = p.installed ? (p.upToDate ? '已注入且同步' : '已注入（版本较旧）') : '未注入';
      $('meta-backup').textContent = p.hasBackup ? '已保留 app.asar.bak' : '安装时自动创建';
      $('meta-path').textContent = p.asarPath || p.error || '—';
    } catch (err) {
      const badge = $('patch-badge');
      if (badge) {
        badge.textContent = '状态检测异常';
        badge.className = 'status-badge warn';
      }
      $('meta-path').textContent = err?.message || String(err);
      showToast('状态获取失败：' + (err?.message || err), true);
    }
  }

  async function mutatePatch(action) {
    const installBtn = $('btn-install-patch');
    const restoreBtn = $('btn-restore-patch');
    const notice = $('patch-notice');
    installBtn.disabled = true;
    restoreBtn.disabled = true;
    try {
      const res = await apiFetch('/api/patch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || '操作失败');
      }
      notice.hidden = false;
      notice.textContent = action === 'restore'
        ? '已无损卸载主界面快捷按钮（保留原客户端及其他补丁）。完全退出并重启 Antigravity 后生效。'
        : '主界面快捷按钮注入成功！完全退出并重启 Antigravity 即可在回答底部工具栏看到 🖼️ 按钮。';
      showToast(action === 'restore' ? '已完成卸载' : '已完成注入');
      await loadStatus();
    } catch (err) {
      notice.hidden = false;
      notice.textContent = '操作失败：' + (err?.message || err);
      showToast('操作失败：' + (err?.message || err), true);
    } finally {
      installBtn.disabled = false;
      restoreBtn.disabled = false;
    }
  }

  // Event bindings
  for (const tab of document.querySelectorAll('.tab-btn')) {
    tab.addEventListener('click', () => {
      const name = tab.dataset.tab;
      for (const b of document.querySelectorAll('.tab-btn')) {
        b.classList.toggle('active', b.dataset.tab === name);
      }
      $('view-studio').hidden = name !== 'studio';
      $('view-patch').hidden = name !== 'patch';
    });
  }

  $('md-input').value = SAMPLE_MD;
  $('md-input').addEventListener('input', updatePreview);

  $('btn-sample').addEventListener('click', () => {
    $('md-input').value = SAMPLE_MD;
    updatePreview();
  });

  $('btn-paste').addEventListener('click', async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (txt) {
        $('md-input').value = txt;
        updatePreview();
        showToast('已粘贴剪贴板内容');
      } else {
        showToast('剪贴板中没有文本', true);
      }
    } catch {
      showToast('请直接在输入框内按 Ctrl+V 粘贴', true);
    }
  });

  for (const pill of document.querySelectorAll('#theme-pills .pill')) {
    pill.addEventListener('click', async () => {
      currentPrefs.theme = pill.dataset.theme;
      syncThemePills();
      updatePreview();
      try {
        await apiFetch('/api/preferences', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ theme: currentPrefs.theme }),
        });
      } catch {}
    });
  }

  $('btn-copy-img').addEventListener('click', async () => {
    const btn = $('btn-copy-img');
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = '生成中...';
    try {
      const base64 = await renderCardPngBase64();
      const res = await apiFetch('/api/clipboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64 }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || '剪贴板写入失败');
      showToast('已复制到系统剪贴板（可直接 Ctrl+V）');
    } catch (err) {
      showToast('复制失败：' + (err?.message || err), true);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  $('btn-save-img').addEventListener('click', async () => {
    const btn = $('btn-save-img');
    btn.disabled = true;
    try {
      const base64 = await renderCardPngBase64();
      const fname = `antigravity-card-${formatTimestamp().replace(/[: ]/g, '-')}.png`;
      const res = await apiFetch('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64, filename: fname }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || '保存失败');
      showToast('已保存至下载目录：' + (data.filePath || fname));
    } catch (err) {
      showToast('保存失败：' + (err?.message || err), true);
    } finally {
      btn.disabled = false;
    }
  });

  $('btn-install-patch').addEventListener('click', () => mutatePatch('install'));
  $('btn-restore-patch').addEventListener('click', () => mutatePatch('restore'));
  $('btn-refresh-status').addEventListener('click', loadStatus);

  syncThemePills();
  updatePreview();
  loadStatus();
})();

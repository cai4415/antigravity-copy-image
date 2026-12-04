import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_NAME = 'antigravity-copy-image';
const TARGET_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_NAME);

const args = process.argv.slice(2);
const isUninstall = args.includes('--uninstall') || args.includes('--restore');
const withInline = args.includes('--with-inline') || args.includes('--inline');

function copyPluginTree(src, dest) {
  if (path.resolve(src) === path.resolve(dest)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'tests') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyPluginTree(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function updateInlinePreference(keepInlineEnabled) {
  try {
    const dir = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', PLUGIN_NAME);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'preferences.json');
    let cur = { theme: 'auto', showHeader: true, showFooter: true };
    if (fs.existsSync(file)) {
      cur = { ...cur, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    }
    cur.keepInlineEnabled = Boolean(keepInlineEnabled);
    fs.writeFileSync(file, JSON.stringify(cur, null, 2), 'utf8');
  } catch (_) {}
}

if (isUninstall) {
  updateInlinePreference(false);
  const pmPath = path.join(fs.existsSync(TARGET_DIR) ? TARGET_DIR : __dirname, 'lib', 'patch_manager.cjs');
  if (fs.existsSync(pmPath)) {
    try {
      const pm = require(pmPath);
      const st = pm.inspectPatchStatus();
      if (st.installed || st.partial) {
        pm.applyPatch({ restore: true });
        console.log('[卸载] 已无损移除主界面快捷按钮注入。');
      }
    } catch (err) {
      console.warn('[警告] 清理主界面注入时出现提示：', err.message);
    }
  }
  if (fs.existsSync(TARGET_DIR) && path.resolve(__dirname) !== path.resolve(TARGET_DIR)) {
    fs.rmSync(TARGET_DIR, { recursive: true, force: true });
    console.log(`[卸载] 已移除插件目录: ${TARGET_DIR}`);
  }
  console.log('\n✅ 卸载完成，完全退出并重启 Antigravity 后生效。');
  process.exit(0);
}

copyPluginTree(__dirname, TARGET_DIR);
console.log(`[安装] 插件已部署至: ${TARGET_DIR}`);

if (withInline) {
  updateInlinePreference(true);
  const pm = require(path.join(TARGET_DIR, 'lib', 'patch_manager.cjs'));
  const res = pm.applyPatch({ restore: false });
  console.log(`[注入] 已为主界面回答工具栏启用快捷按钮 (v${res.status.appVersion || 'unknown'})`);
} else {
  console.log('[提示] 如需同时在主界面每条 AI 回答底部嵌入 🖼️ 快捷按钮，请：');
  console.log('       1) 重启 Antigravity 后打开左侧栏「回答转图片」面板 ->「主界面按钮」一键开启；');
  console.log('       2) 或直接运行: node install.mjs --with-inline');
}
console.log('\n✅ 安装完成！完全退出并重新打开 Antigravity 即可使用。');

# 回答转图片 (`antigravity-copy-image`)

将 **Google Antigravity** 的 AI 回答一键渲染为 **2x Retina 高清长图卡片** 并写入系统剪贴板的原生插件（适配 Antigravity v2.35+ / v2.37.0+，支持 Windows / macOS / Linux）。

## 核心特性

### 1. 主界面回答栏一键复制（🖼️ 快捷按钮）
在每条 AI 回答底部的原生 **`Copy` / 👍 / 👎** 工具栏中无缝嵌入一个图片复制按钮：
- **左键点击**：自动提取本条 AI 回答（支持标题、列表、表格、代码块自动换行、数学公式与内联 SVG 图表，自动剔除折叠思考条与按钮栏），离屏渲染为 **2x Retina 高清长图卡片**并直接写入系统剪贴板（按 `Ctrl+V` / `Cmd+V` 即可粘贴）。
- **`Shift + 点击`**：弹出系统文件保存框，另存为 `.png`。
- **右键点击 / `Alt + 点击`**：打开快捷菜单，支持：
  - 复制本条回答为图片
  - **复制「提问 + 回答」完整对话卡片**
  - 保存为 PNG 文件
  - **切换卡片外观风格**：跟随界面主题 / 极夜深色 / 清爽浅色 / 纯净无边框

### 2. Sidecar 伴生面板（长图工坊 + 快捷按钮管理）
点击 Antigravity 左侧栏中的 **「回答转图片」** 插件图标即可打开侧边栏面板：
- **长图工坊（免修改客户端也可直接用）**：直接粘贴任意回答文本或 Markdown，即时预览卡片排版、切换 4 种外观风格并一键写入系统剪贴板或保存到 `Downloads` 目录。
- **主界面按钮管理**：实时检测客户端 `app.asar` 注入状态，支持**一键安装 / 更新**与**无损卸载**（客户端自动升级后点一下即可恢复，无需重找脚本）。

---

## 安装方式

### 一键克隆安装

```bash
git clone https://github.com/cai4415/antigravity-copy-image.git ~/.gemini/config/plugins/antigravity-copy-image
```

- **仅使用 Sidecar 伴生面板**：克隆后重启 Antigravity 即可在左侧栏看到 **「回答转图片」** 插件；打开面板中的 **「主界面按钮」** 标签页可随时一键启用主界面快捷按钮。
- **克隆后顺带开启主界面快捷按钮**：

```bash
cd ~/.gemini/config/plugins/antigravity-copy-image
node install.mjs --with-inline
```

> Windows 用户也可用 PowerShell 直接克隆到 `%USERPROFILE%\.gemini\config\plugins\antigravity-copy-image`：
> ```powershell
> git clone https://github.com/cai4415/antigravity-copy-image.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-copy-image"
> node "$env:USERPROFILE\.gemini\config\plugins\antigravity-copy-image\install.mjs" --with-inline
> ```

安装完成后，**完全退出并重新打开 Antigravity** 即可生效。

---

## 卸载与还原

- **仅卸载主界面快捷按钮**：打开插件面板 ->「主界面按钮」-> 点击 **卸载快捷按钮**，或执行 `node install.mjs --uninstall`。
- 注入过程采用带标记块的增量修改并自动保留官方原版备份 `app.asar.bak`，与中文汉化等其他扩展互不冲突，可随时无损还原。

---

## 本地自检

```bash
node tests/plugin_check.mjs
```

## 开源协议

[MIT License](./LICENSE)

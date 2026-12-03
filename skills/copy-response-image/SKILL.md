---
name: copy-response-image
description: Manage and use the Antigravity "回答转图片" plugin (antigravity-copy-image): open the sidecar studio panel to convert responses/Markdown into Retina PNG cards, or install/update/uninstall the inline 🖼️ button in the main chat response toolbar.
---

# 回答转图片 (`antigravity-copy-image`)

当用户希望把回答导出为图片、管理主界面回答底部的图片复制按钮、或打开「回答转图片」卡片工坊面板时，按以下指引操作：

1. **侧边栏长图工坊（免重启、即时可用）**：
   - 用户可以直接点击左侧边栏 Plugins 列表中的 **「回答转图片」** 图标（或右侧伴生面板 `+` 菜单），在面板里粘贴任意回答或 Markdown，选择卡片主题（跟随界面 / 极夜深色 / 清爽浅色 / 纯净无框）并一键复制到剪贴板或保存 PNG。
   - 若已启用 `ui-plugin-navigation` 技能，也可为用户展示快捷打开面板的交互胶囊。

2. **命令行管理主界面快捷按钮**（与侧边栏「主界面按钮」标签页一致）：
   - 检查状态：`node -e "console.log(JSON.stringify(require(require('path').join(require('os').homedir(),'.gemini/config/plugins/antigravity-copy-image/lib/patch_manager.cjs')).inspectPatchStatus(), null, 2))"`
   - 安装/重新注入：`node -e "console.log(JSON.stringify(require(require('path').join(require('os').homedir(),'.gemini/config/plugins/antigravity-copy-image/lib/patch_manager.cjs')).applyPatch({ restore: false }), null, 2))"`
   - 无损卸载：`node -e "console.log(JSON.stringify(require(require('path').join(require('os').homedir(),'.gemini/config/plugins/antigravity-copy-image/lib/patch_manager.cjs')).applyPatch({ restore: true }), null, 2))"`

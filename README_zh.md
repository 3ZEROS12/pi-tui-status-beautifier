# pi-tui-status-beautifier

统一规范 Pi 扩展状态栏徽章格式，并提供可选的 Pi 1.10+ 双行统计页脚与窄屏分级折叠。

[![npm version](https://img.shields.io/npm/v/pi-tui-status-beautifier?color=blue)](https://www.npmjs.com/package/pi-tui-status-beautifier)
[![Tests](https://img.shields.io/badge/Tests-24%2F24%20Pass-brightgreen)](extensions/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

[English](./README.md) | **简体中文**

## 解决什么问题

不同 Pi 扩展输出的状态文本五花八门（长包名前缀、括号、ANSI 转义或颜文字），在分屏终端下很容易撑爆换行。`pi-tui-status-beautifier` 会规范化扩展名（如 `pi-anchor` → `anchor`、`pi-control-chrome` → `chrome`），同时完整保留有意义的提示文本（例如 `"error: port 3000 in use"` 或 `"tsserver ready"`）。

- **默认不接管原生页脚（`status-only`）**：只美化扩展状态徽章，不侵入 Pi 原生底部栏。
- **按需启用双行增强页脚（`/beautify footer`）**：完整对齐 Pi 1.7–1.10 统计（`~/...` 路径缩写、会话名、`↑↓RW`、最新一轮 `CH%`、费用与 `(sub)`、上下文占比与多提供商标识），第二行支持窄屏贪心折叠并在任务运行时以 300ms 定时器驱动真实旋转动画。

## 效果示例

![pi-tui-status-beautifier presets](assets/hero-en.svg)

```text
美化前: [anchor: ⌖ 3]  [toolflow: 3 chained]  [pi-lingual: zh ⇄ en]  [subagent: working]
美化后: anchor · ⌖ (3)  toolflow · ⌬ (3 chained)  lingual · ⇄ (zh ⇄ en)  subagent · ◐ (working)
```

内置 4 套字体安全的清晰预设：`claude`（默认）、`stream`、`nord`、`glow`，外加可编辑 JSON 的 `custom` 与彻底还原的 `off`。

## 安装与日常命令

```bash
pi install npm:pi-tui-status-beautifier
```

`/beautify` 支持参数 Tab 自动补全：

```text
/beautify                  # 交互式选择主题预设与生效范围
/beautify info             # 查看当前风格、页脚模式与配置文件路径
/beautify nord             # 切换预设（保持当前页脚模式不变）
/beautify footer           # 开关双行统计页脚（status-only <-> full-footer）
/beautify stream full      # 切换为 stream 并启用双行页脚
/beautify custom           # 启用已有自定义样式，或打开 JSON 编辑器配置
/beautify custom edit      # 直接调用多行编辑器修改自定义 JSON 样式
/beautify off              # 还原 Pi 原生状态栏与页脚，并清理配置项
```

加上 `--local`（例如 `/beautify claude --local`）可显式写入当前项目的 `./.pi/settings.json`，默认只写入 `~/.pi/agent/settings.json`。

## 配置与核心机制

配置保存在 `~/.pi/agent/settings.json`（或项目显式启用时的 `./.pi/settings.json`）的 `"beautifier"` 字段下：

```json
{
  "beautifier": {
    "style": "claude",
    "fullFooter": false
  }
}
```

- **统一分级与贪心折叠**：报错、警告与运行中状态（含 `paused`/`offline`/`stopped` 与 `[1/3]`）统一保持高优先级，窄屏下在 `width - 2` 内优先保留高优先级徽章，并尽可能多塞入精简后的空闲徽章后再折叠为 `(+N idle)`。
- **旧版预设兼容**：旧配置文件中保存的 `linear`、`minimal`、`powerline`、`glass`、`tokyo`、`matrix`、`openai`、`gemini` 会在读取时自动映射到当前预设。
- **无残留还原**：执行 `/beautify off`（或 `default`）会同时从项目和全局 `settings.json` 移除 `"beautifier"` 键并恢复原始状态文案。
- **生态图标兼容**：保留 `⌖`（`pi-anchor`）、`⌬`（`toolflow`）与 `⇄`（`pi-lingual`）。

```bash
npm run check   # 运行 tsc --noEmit + eslint + 24 项 Vitest 测试
```

MIT © [Jason](https://github.com/3ZEROS12)

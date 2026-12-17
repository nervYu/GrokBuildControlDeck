# Grok Build Deck

这是给 Grok Build 用的 MCP 插件，版本 0.2.3。它把当前窗口的会话、模式、模型和状态送到本机，按键与旋钮在 Ulanzi D200X / D200H 上。这个分支只有插件。

## 开始使用

把下面这一句贴到 Grok Build 的对话框里发送。Grok Build 会按这句话把 MCP 服务装好，不用手写配置文件：

请从 https://gitee.com/nervyu/controlDeck 的 release/0.2.3 分支安装并启用 Grok Build Deck。插件在该分支的 cursor-plugin 目录里，用它自带的 mcp.json 启动 ccdeck-bridge。不要另外再加一个 MCP，也不要自己填写端口。

装好后，打开要控制的 Grok Build 窗口。同时开着多个窗口时，按键跟随最前面的那一个。

## 目录

- `cursor-plugin/mcp.json` 启动桥。
- `cursor-plugin/hooks/hooks.json` 接收会话状态。
- `cursor-plugin/scripts/bridge.mjs` 是桥本身（自动适配 Windows 与 macOS）。

支持 Windows 与 macOS（macOS 需在系统设置 → 隐私与安全性 → 辅助功能中允许 Ulanzi Studio）。

## How to use

Paste the sentence below into Grok Build's chat and send it. Grok Build installs the MCP service from this sentence. You don't write a config file by hand:

Please install and enable Grok Build Deck from the release/0.2.3 branch of https://gitee.com/nervyu/controlDeck. The plugin is in that branch's cursor-plugin directory. Start ccdeck-bridge with the mcp.json that comes with it. Do not add another MCP, and do not fill in a port.

After it is installed, open the Grok Build window you want to control. When several windows are open, the keys follow the one in front.

## Layout

- `cursor-plugin/mcp.json` starts the bridge.
- `cursor-plugin/hooks/hooks.json` receives session state.
- `cursor-plugin/scripts/bridge.mjs` is the bridge (auto-adapts to Windows and macOS).

Supports both Windows and macOS (on macOS, grant Ulanzi Studio Accessibility permission in System Settings).

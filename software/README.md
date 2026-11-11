# Software

上游钉在 [`UPSTREAM.json`](UPSTREAM.json) 指向的 [NuPhyLab-next](NuPhyLab-next) 提交。Air75 和 Kick75 的写入路径没有改。

Ccon 自己的门禁、键位计划和 MCP 在 [`ccon/`](ccon)：

- `npm test`：没有核对通过时，键位计划不能生成，也不会发出 HID 帧
- `npm run probe`：只读取本机已经出现的 NuPhy VID/PID，不向键盘发报文

四个 MCP 工具是 `ccon_status`、`ccon_react`、`ccon_say`、`ccon_light`。`ccon_say` 只留在本机。

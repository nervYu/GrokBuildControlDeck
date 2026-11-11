# Cursor Coding Pad（Ccon）

独立附件型小键盘（形态接近数字小键盘 / 计算器），摆在主键盘左侧或右侧。  
用时伸手按一下即可；通过 **本地 Companion + MCP** 与 Cursor / 其他 IDE 通信，把 Agent 状态打到 LCD，并用闪光 / 亮灯 / 变色表达。

## 两大部分

| 部分 | 目录 | 做什么 |
|---|---|---|
| **硬件** | `hardware/` | 键、旋钮、LCD、RGB；HID 输出宏；接收状态包上屏播灯 |
| **软件** | `software/` | 本地 Companion（类 OpenPets）+ MCP Server，供 Agent 调用 |

架构说明见 [`docs/architecture.md`](docs/architecture.md)。

## 当前硬件：NuPhy Air100 V3 右侧键位

动作放在左上旋钮、Home / End / PgUp / PgDn 和下面的小数字键盘。`Fn+Num` 在数字层和 Code 层之间锁存切换。主键盘和 F 区保持原样。  
键位说明：[`docs/air100-numpad.md`](docs/air100-numpad.md)

早期自研小键盘草图仍留在 `docs/layout-v2.md`，不再作为当前方案。

## MCP 首版工具（草案）

- `ccon_status` — 在线与否、当前状态  
- `ccon_react` — 语义状态（thinking / working / success / error …）  
- `ccon_say` — 短文本  
- `ccon_light` — 只点亮右侧这一组键

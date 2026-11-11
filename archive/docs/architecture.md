# Ccon 系统架构

Ccon = **硬件小键盘** + **本地配套软件**（形态接近 OpenPets：桌面常驻 + MCP 供 Agent 调用）。

## 总览

```text
┌─────────────────────┐
│  Cursor / 其他 IDE  │
│  Agent 通过 MCP 调用 │
└──────────┬──────────┘
           │ MCP (stdio / 本地 HTTP)
           ▼
┌─────────────────────┐
│  Ccon Companion     │  ← 本地服务（类似 OpenPets）
│  - 设备连接与协议    │
│  - 状态机 / 主题灯效 │
│  - MCP Server 暴露   │
└──────────┬──────────┘
           │ USB Serial / HID 厂商通道 / BLE
           ▼
┌─────────────────────┐
│  Ccon Pad（硬件）    │
│  键·旋钮·LCD·RGB灯  │
└─────────────────────┘
```

两条数据方向要分开想：

| 方向 | 用途 | 通道 |
|---|---|---|
| **Pad → PC** | 按键 / 旋钮触发快捷键与宏 | HID Keyboard（可先不靠 MCP） |
| **PC/Agent → Pad** | 实时状态上屏、闪光、变色 | Companion 协议（经 MCP 进来） |

## 1. 硬件（`hardware/`）

职责：输入设备 + 状态显示器。

- 11 键 + 2 编码器 + LCD +（建议）每键或区域 RGB
- MCU 跑固件：扫键、旋钮、画屏、播灯效
- 对上只认 Companion 下发的紧凑状态包，不直接懂 MCP

最小状态模型（固件侧）：

```text
mode:    idle | thinking | working | editing | waiting | success | error
message: ≤ 2～3 行短文本（上 LCD）
accent:  RGB 色 / 灯效 id（呼吸、闪、常亮）
layer:   当前键层名（可选）
```

## 2. 软件（`software/`）— Companion + MCP

职责：像 OpenPets 一样，给 Agent 一组**安全、短、语义化**的工具；自己再翻译成硬件指令。

建议 MCP 工具（首版，对齐 OpenPets 风格）：

| 工具 | 作用 |
|---|---|
| `ccon_status` | 设备是否在线、当前 mode / 固件版本 |
| `ccon_react` | 设语义状态：`idle/thinking/working/editing/running/waiting/success/error` |
| `ccon_say` | LCD 短文案（限长，禁 secrets/路径堆砌） |
| `ccon_light` | 灯效：颜色、闪烁、区域（整机 / 键区 / 旋钮环） |

Companion 内部：

1. 启动本地 MCP Server，供 Cursor 配置  
2. 维护与 Pad 的连接（插拔重连）  
3. 把 `react/say/light` 映射成串口帧，驱动 LCD + RGB  
4. （可选）托盘 UI：手动测灯、看连接状态  

## 3. 与 OpenPets 的关系

| | OpenPets | Ccon |
|---|---|---|
| 表现载体 | 桌面宠物 | 实体小键盘（屏 + 灯 + 键） |
| Agent 入口 | MCP | MCP（同样本地） |
| 语义 | reaction + say | react + say + light |
| 额外能力 | — | HID 宏输入、物理旋钮 |

可以并存：Agent 一边 `openpets_react`，一边 `ccon_react`；也可以只接 Ccon。

## 4. 分阶段落地

1. **硬件能当普通宏键盘用**（HID only）  
2. **Companion 串口点亮 LCD/RGB**（本地测试命令）  
3. **挂上 MCP**（Cursor 里 `ccon_react` / `ccon_say`）  
4. **键位配置与主题**（软件里改映射，下发到机）

## 5. 仓库目录（目标）

```text
260809_Ccon/
  docs/           设计与协议
  hardware/       固件、外壳、原理图
  software/       Companion + MCP Server
  assets/         草图与视觉参考
```

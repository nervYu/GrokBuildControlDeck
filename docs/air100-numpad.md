# Air100 V3 右侧键位

硬件是 NuPhy Air100 V3 ANSI。主键盘和 F 区保持原功能。Cursor 动作只放在右侧这一组：左上旋钮、Home / End / PgUp / PgDn，以及下面的小数字键盘。

几何以手绘为准，不按标准全尺寸数字键盘想象：

- 旋钮在 Home 左边，可以旋转，也可以按下。
- `+` 和 Enter 是右侧两颗高键。
- 底行是 `0` 和 `Del`。`0` 对齐在 `2` 下面，`Del` 对齐在 `3` 下面，`1` 下面是空的。

## 两层

键盘里存两层。`Fn+Num` 锁存切换，两层都保留这个组合。它不发给系统的 Num Lock。`Num` 灯亮表示 Code 层，灭表示数字层。不随 Cursor 是否在前台自动切换。

官方 Function Lock 只交换 F 区的媒体键和功能键，不用它当 Code 层。

### 数字层

普通小键盘，直接发出小键盘键码，不依赖 Windows 的 Num Lock。

- `0`–`9`、`/`、`*`、`-`、`+`、Enter：数字和运算符
- Home、End、PgUp、PgDn：跳转
- `Del`：删除
- 旋钮：滚动。按下不确认模型或思考维度

### Code 层

```text
[旋钮]     Home        End         PgUp         PgDn
旋转+按下   见决策灯     见决策灯      见决策灯      见决策灯

Num        /           *           -
Fn+Num 指示  Mode        臂：选用模型  Cancel

7          8           9           +
Edit       Chat        Agent       Accept

4          5           6           +
选区进 Chat  Palette     Terminal    Accept

1          2           3           Enter
Quick Open Format      臂：思考维度  Send

           0           Del         Enter
           逐词接受     保持删除      Send
```

`*` 把旋钮交给选用模型，`3` 把旋钮交给思考维度。然后旋转调整，按下旋钮确认。这个确认不发送消息，也不回答 Yes / No。

没有提问时，Home、End、PgUp、PgDn 仍是跳转。提问出现时，程序才临时把对应的键改成决策，并点亮；问题结束、程序启动和一键恢复时写回跳转。`Del` 在 Code 层也保持删除。

| 键 | Code 层动作 |
|---|---|
| Fn+Num | 锁存切换数字层 / Code 层 |
| 旋钮旋转 | 调整当前臂选的模型或思考维度 |
| 旋钮按下 | 确认当前臂选，不是发送，也不是 Yes |
| / | Mode |
| * | 把旋钮交给选用模型 |
| - | Cancel |
| 7 | Inline Edit |
| 8 | Chat |
| 9 | Agent |
| + | 接受代码改动 |
| 4 | 选区丢进 Chat |
| 5 | Command Palette |
| 6 | Terminal |
| 1 | Quick Open |
| 2 | Format |
| 3 | 把旋钮交给思考维度 |
| Enter | 发送 |
| 0 | 逐词 Accept |
| Del | 删除 |
| Home / End / PgUp / PgDn | 默认跳转；仅提问时临时改为决策 |

## 决策灯

只打在右侧这组键上，主键盘灯不动。

平时状态色：白空闲、蓝思考、绿完成、橙等待、红报错。

选择题只点亮正在问的那一对。绿色是同意，红色是拒绝。

| 提问 | 绿 | 红 |
|---|---|---|
| Yes / No | Home | End |
| 换模式 Skip / Switch | PgUp = Switch | PgDn = Skip |

两组同时出现时四颗键一起亮。左一对是 Yes / No，右一对是 Switch / Skip。

## Windows 快捷键

以下是 Cursor 在 Windows 上的默认快捷键。只在 Cursor 处于前台时使用。

| Code 层动作 | 快捷键 | 状态 |
|---|---|---|
| Mode | Ctrl+. | 已核对为 Mode 菜单 |
| Inline Edit | Ctrl+K | 已核对 |
| Chat | Ctrl+L | 已核对为打开侧栏 / Chat |
| Agent | Ctrl+I | 已核对为打开侧栏 / Agent |
| 选区丢进 Chat | Ctrl+Shift+L | 已核对 |
| Command Palette | Ctrl+Shift+P | 已核对 |
| Quick Open | Ctrl+P | 已核对 |
| Terminal | Ctrl+` | 已核对 |
| Format | Shift+Alt+F | 已核对为格式化文档 |
| 逐词 Accept | Ctrl+Right | 已核对为接受下一个词 |
| Cancel | Esc，对话里另有 Ctrl+Shift+Backspace | 场景不同，写入前再按焦点确认 |
| 接受代码改动 | 无单独全局快捷键 | 待核对。内联建议的接受是 Tab，不能当成全局 Accept |
| 发送 | 输入框聚焦时为 Enter | 无单独全局快捷键 |
| 选用模型 | Ctrl+/ 会循环模型 | 与旋钮流程不同，臂选和确认方式待核对 |
| 思考维度 | 无已知全局快捷键 | 待核对 |
| Yes | 无已知全局快捷键 | 待核对 |
| No | 无已知全局快捷键 | 待核对 |
| Skip | 无已知全局快捷键 | 待核对 |
| Switch | 无已知全局快捷键 | 待核对 |

Yes / No / Skip / Switch 在核对到稳定键码之前，不写入全局快捷键。

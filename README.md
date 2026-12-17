# Grok Build Deck (`v0.2.3`)

A physical hardware control deck for **Grok Build** (Cursor) built for **Ulanzi D200X** and **Ulanzi D200H**, supporting both **Windows** and **macOS**.

Grok Build Deck pairs a lightweight local MCP bridge (`cursor-plugin/`) with the Ulanzi Studio Deck plugin so your hardware keys reflect live AI coding session states, modes, and models in real time—while sending actions only to your active Grok Build window.

![Grok Build Deck on Ulanzi D200X](assets/hero-deck.jpg)

---

## Highlights

- **Live Session Awareness**: Five dedicated session keys display the latest chats in the active window and update their icons automatically as tasks move through **Thinking**, **Working**, **Done**, **Error**, and **Idle**.
- **Focused Window Control**: When multiple Grok Build windows are open, keys automatically follow the frontmost window. Press **Switch Window** to jump to the next one—shortcuts never leak to unrelated background apps.
- **Mode & Action Keys**: Stay in sync with **Agent**, **Ask**, **Plan**, **Debug**, and **Multitask** modes, and trigger **Accept**, **Reject / Stop**, **New Chat**, **Voice**, **Build**, **Terminal**, **Command Palette**, **Switch Model**, **Undo**, **Save**, **Find**, and **Toggle Comment** with a single tap.
- **Rotary Dials (D200X) & D200H Support**: Three dials on the D200X handle **Switch Chat**, **Switch Model**, and **Scroll Page**; D200H users can use the dedicated **Switch Model** key.
- **Cross-Platform (Windows & macOS)**: Automatically adapts to Windows 10+ and macOS 10.15+.

![D200X Key Map — 5 Session Keys, Control Keys, and 3 Rotary Dials](assets/key-map.jpg)

![Session Awareness — Live Status Icons and Frontmost Window Tracking](assets/session-awareness.jpg)

---

## Quick Start (One-Step Setup)

### 1. Set Up Your Ulanzi Deck

1. Open **Ulanzi Studio** (`v2.1.4+`) and install **Grok Build Deck** (prebuilt Windows and macOS `.ulanziPlugin` packages and full Ulanzi plugin source are also available on the [`cc-com-deck`](https://github.com/nervYu/GrokBuildControlDeck/tree/cc-com-deck) branch).
2. Drag the **Session keys** (`Task 1`–`Task 5`), **Mode**, **Switch Model**, **Switch Window**, action keys, and (on D200X) the **3 dials** onto your D200X or D200H layout.

### 2. Install the MCP Bridge in Grok Build

Copy and paste the single sentence below into **Grok Build's chat** and send it. Grok Build will install and enable the `v0.2.3` MCP bridge directly from this GitHub repository—no manual config editing required:

```text
Please install and enable Grok Build Deck from the main branch of https://github.com/nervYu/GrokBuildControlDeck. The plugin is in that branch's cursor-plugin directory. Start ccdeck-bridge with the mcp.json that comes with it. Do not add another MCP, and do not fill in a port.
```

### 3. Start Coding

Open the Grok Build window you want to control. The five session keys immediately reflect the active window's recent chats, and every shortcut is routed strictly to that window.

> **macOS Users**: Grant **Ulanzi Studio** Accessibility permission in **System Settings → Privacy & Security → Accessibility** so keyboard shortcuts work reliably.

---

## Repository Layout (`v0.2.3`)

This branch is the clean `0.2.3` release entry point for installing the MCP bridge:

- `cursor-plugin/mcp.json` — Launches the local `ccdeck-bridge` MCP server.
- `cursor-plugin/hooks/hooks.json` — Receives live session lifecycle events from Grok Build.
- `cursor-plugin/scripts/bridge.mjs` — Local bridge daemon with automatic Windows and macOS platform adapters (`scripts/platform/win32.mjs`, `scripts/platform/darwin.mjs`).
- `assets/` — Product overview, key map, and session state visuals.

Looking for the Ulanzi Studio plugin source (`deck/`), icon scripts, or prebuilt `.ulanziPlugin` archives? See the [`cc-com-deck`](https://github.com/nervYu/GrokBuildControlDeck/tree/cc-com-deck) development branch.

---

## Platform Requirements

| Component | Requirement |
| --- | --- |
| Hardware | Ulanzi D200X (keys + 3 dials) or Ulanzi D200H (keys) |
| Host Software | Ulanzi Studio `2.1.4+` & Grok Build (Cursor) |
| Operating System | Windows 10+ or macOS 10.15+ (Accessibility permission required on macOS) |

---

## License

MIT License

export const WIN32_KEYS = Object.freeze({
  accept: "Ctrl+Enter",
  reject: "Ctrl+Shift+Backspace",
  newchat: "Ctrl+N",
  voice: "Ctrl+Shift+Space",
  build: "Ctrl+Enter",
  terminal: "Ctrl+`",
  palette: "Ctrl+Shift+P",
  mode: "Shift+Tab",
  undo: "Ctrl+Z",
  save: "Ctrl+S",
  find: "Ctrl+F",
  comment: "Ctrl+/",
  focusChat: "Ctrl+Y",
  prevLane: "Ctrl+[",
  nextLane: "Ctrl+]",
  modelCycle: "Ctrl+Shift+/",
  scrollUp: "PageUp",
  scrollDown: "PageDown",
  scrollNeedsFocus: true,
});

// Ulanzi JS Plugin Protocol V3.1.0 macOS shortcut modifier symbols:
// ⌘ (Command), ⇧ (Shift), ⌃ (Control), ⌥ (Option), separated by spaces.
export const DARWIN_KEYS = Object.freeze({
  accept: "⌘ Return",
  reject: "⌘ ⇧ Backspace",
  newchat: "⌘ N",
  voice: "⌘ ⇧ Space",
  build: "⌘ Return",
  terminal: "⌃ `",
  palette: "⌘ ⇧ P",
  mode: "⇧ Tab",
  undo: "⌘ Z",
  save: "⌘ S",
  find: "⌘ F",
  comment: "⌘ /",
  focusChat: "⌘ Y",
  prevLane: "⌘ [",
  nextLane: "⌘ ]",
  modelCycle: "⌘ ⇧ /",
  scrollUp: "SCROLL UP",
  scrollDown: "SCROLL DOWN",
  scrollNeedsFocus: false,
});

export function keysForPlatform(platform = process.platform) {
  return platform === "darwin" ? DARWIN_KEYS : WIN32_KEYS;
}

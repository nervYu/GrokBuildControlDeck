const KEYS = [
  ["Esc", 0x29],
  ["Tab", 0x2b],
  ["Enter", 0x28],
  ["Space", 0x2c],
  ["Delete", 0x4c],
  ["`", 0x35],
  [".", 0x37],
  ["/", 0x38],
  ["Right", 0x4f],
  ["Left", 0x50],
  ["Down", 0x51],
  ["Up", 0x52],
  ["音量加", 0xa9],
  ["音量减", 0xaa],
];

for (let index = 0; index < 26; index += 1) KEYS.push([String.fromCharCode(65 + index), 0x04 + index]);
for (let index = 1; index <= 12; index += 1) KEYS.push([`F${index}`, 0x3a + index - 1]);

const USAGE = new Map(KEYS.map(([label, usage]) => [usage, label]));

export const CHORD_KEYS = KEYS.map(([label, usage]) => ({ label, usage }));

export function encodeChord({ ctrl = false, shift = false, alt = false, key }) {
  const found = KEYS.find(([label]) => label === key);
  if (!found) {
    const error = new Error("请选择一个键。");
    error.code = "SHORTCUT_KEY";
    throw error;
  }
  const mask = (ctrl ? 0x01 : 0) | (shift ? 0x02 : 0) | (alt ? 0x04 : 0);
  return (mask << 8) | found[1];
}

export function describeChord(word) {
  if (word === 0) return "空";
  if (word === 1) return "跟随下层";
  if (!Number.isInteger(word) || word < 0 || word > 0xffff) return "自定义";
  const mask = (word >> 8) & 0xff;
  const usage = word & 0xff;
  if (mask & ~0x07) return "自定义";
  const name = USAGE.get(usage);
  if (!name) return "自定义";
  const parts = [];
  if (mask & 0x01) parts.push("Ctrl");
  if (mask & 0x02) parts.push("Shift");
  if (mask & 0x04) parts.push("Alt");
  parts.push(name);
  return parts.join("+");
}

export function parseChord(word) {
  if (!Number.isInteger(word) || word < 0 || word > 0xffff) return null;
  const mask = (word >> 8) & 0xff;
  const usage = word & 0xff;
  if (mask & ~0x07) return null;
  const name = USAGE.get(usage);
  if (!name) return null;
  return { ctrl: Boolean(mask & 0x01), shift: Boolean(mask & 0x02), alt: Boolean(mask & 0x04), key: name };
}

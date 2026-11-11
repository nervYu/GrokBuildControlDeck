export function vocabulary(layers) {
  const known = new Set();
  for (const words of Object.values(layers ?? {})) {
    if (!Array.isArray(words)) continue;
    for (const word of words) if (Number.isInteger(word)) known.add(word);
  }
  return known;
}

export function assertAssign({ backupLayers, indices, index, value }) {
  const allowed = new Set(Object.values(indices ?? {}).filter((item) => Number.isInteger(item)));
  if (!allowed.has(index)) {
    const error = new Error("只能改右侧这一组里已经对上的键。");
    error.code = "INDEX_NOT_IN_CLUSTER";
    throw error;
  }
  const present = Object.values(backupLayers ?? {}).some((words) => Array.isArray(words) && index < words.length);
  if (!present) {
    const error = new Error("备份里没有这个下标。");
    error.code = "INDEX_NOT_IN_BACKUP";
    throw error;
  }
  if (!vocabulary(backupLayers).has(value)) {
    const error = new Error("新键码必须来自这块键盘已经读到的键表。");
    error.code = "VALUE_NOT_IN_BACKUP";
    throw error;
  }
}

export const TG6 = 0x5266;
export const TO4 = 0x5204;

export function mods(ctrl, shift, alt, keycode) {
  const mask = (ctrl ? 0x01 : 0) | (shift ? 0x02 : 0) | (alt ? 0x04 : 0);
  return (mask << 8) | (keycode & 0xff);
}

const REPLACEABLE = {
  slash: [0x54],
  star: [0x55],
  minus: [0x56],
  1: [0x0113, 0x0138],
  2: [0x0609, 0x022b],
  3: [0x68],
  6: [0x0135],
};

export function codeChordReplaceable(name, live) {
  return live === 0 || live === 1 || (REPLACEABLE[name] ?? []).includes(live);
}

export const CODE_CHORDS = {
  slash: mods(true, false, false, 0x37),
  star: mods(true, false, false, 0x38),
  minus: 0x29,
  7: mods(true, false, false, 0x0e),
  8: mods(true, false, false, 0x0f),
  9: mods(true, false, false, 0x0c),
  4: mods(true, true, false, 0x0f),
  5: mods(true, true, false, 0x13),
  6: mods(true, false, true, 0x38),
  1: mods(false, true, false, 0x2b),
  2: mods(true, false, false, 0x38),
  0: mods(true, false, false, 0x4f),
  3: mods(true, true, false, 0x38),
};

export const KNOB_SLOTS = { left: 108, right: 109, press: 13 };

export function assertShortcut({ layer, index, indices }) {
  const allowed = new Set([KNOB_SLOTS.left, KNOB_SLOTS.right, KNOB_SLOTS.press, ...Object.values(indices ?? {}).filter((item) => Number.isInteger(item))]);
  if (layer !== 6 || !allowed.has(index)) {
    const error = new Error("快捷键只写在 Code 层的右侧键和旋钮上。");
    error.code = "SHORTCUT_REJECTED";
    throw error;
  }
}

export function assertCodeChord({ index, indices, layer, value }) {
  const match = Object.entries(CODE_CHORDS).find(([name, opcode]) => indices?.[name] === index && opcode === value);
  if (layer !== 6 || !match) {
    const error = new Error("指令只写在层 6 上已经核对过的那几颗键。");
    error.code = "CODE_CHORD_REJECTED";
    throw error;
  }
}

export function assertTestLatch({ index, numIndex, layer, value }) {
  const allowed = (layer === 5 && value === TG6) || (layer === 6 && value === TO4);
  if (index !== numIndex || !allowed) {
    const error = new Error("测试写入只允许层 5 的 Num 写成 TG(6)，或层 6 的 Num 写成 TO(4)。");
    error.code = "TEST_LATCH_REJECTED";
    throw error;
  }
}

export function assertRestore({ backupLayers, layer, index, value }) {
  if (backupLayers?.[layer]?.[index] !== value) {
    const error = new Error("恢复只能写回备份里的原码。");
    error.code = "RESTORE_MISMATCH";
    throw error;
  }
}

export function keyAddress(layer, index, keymapKeyCount) {
  if (!Number.isInteger(layer) || !Number.isInteger(index) || index < 0 || index >= keymapKeyCount) {
    const error = new Error("键位地址超出这块 Air100 的键表。");
    error.code = "INVALID_FRAME";
    throw error;
  }
  return layer * keymapKeyCount * 2 + index * 2;
}

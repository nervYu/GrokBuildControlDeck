import { CODE_ACTIONS, LAYER_TOGGLE, NAVIGATION_KEYS, RIGHT_CLUSTER } from "./layout.mjs";
import { assertWriteAllowed } from "./gate.mjs";

export function numberLayer() {
  return {
    layer: "number",
    toggle: LAYER_TOGGLE,
    knob: { rotate: "scroll", press: "scroll-click" },
    keys: {
      home: "Home", end: "End", pgup: "PgUp", pgdn: "PgDn",
      slash: "NumpadDivide", star: "NumpadMultiply", minus: "NumpadSubtract",
      plus: "NumpadAdd", enter: "NumpadEnter", del: "Delete",
      0: "Numpad0", 1: "Numpad1", 2: "Numpad2", 3: "Numpad3", 4: "Numpad4",
      5: "Numpad5", 6: "Numpad6", 7: "Numpad7", 8: "Numpad8", 9: "Numpad9",
    },
  };
}

export function codeLayerDefaults() {
  const keys = {};
  for (const name of RIGHT_CLUSTER) {
    if (name === "knob" || name === "num") continue;
    if (NAVIGATION_KEYS.includes(name)) keys[name] = { action: "navigation" };
    else if (CODE_ACTIONS[name]) keys[name] = { ...CODE_ACTIONS[name] };
  }
  return {
    layer: "code",
    toggle: LAYER_TOGGLE,
    knob: { rotate: "adjust-armed", press: "confirm-armed" },
    keys,
  };
}

export function planLayers(probe) {
  assertWriteAllowed(probe);
  const missing = RIGHT_CLUSTER.filter((name) => probe.indices[name] === undefined);
  if (missing.length) {
    const error = new Error(`写入已关闭：缺少下标 ${missing.join(",")}`);
    error.code = "WRITE_BLOCKED";
    throw error;
  }
  return {
    number: numberLayer(),
    code: codeLayerDefaults(),
    indices: probe.indices,
    layerToggle: probe.layerToggle,
  };
}

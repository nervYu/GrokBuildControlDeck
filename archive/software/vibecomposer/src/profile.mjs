export const AIR100_VENDOR = 0x19f5;
export const AIR100_PRODUCT = 0x102d;

export function assertAir100(device) {
  if (device?.vendorId !== AIR100_VENDOR || device?.productId !== AIR100_PRODUCT) {
    const error = new Error("这不是 Air100 V3。");
    error.code = "NOT_AIR100";
    throw error;
  }
}

export function inspectGeometry(geometry) {
  if (!Array.isArray(geometry) || geometry.length !== 8 || geometry[0] > 1 || geometry[1] !== 8 || geometry[2] !== 4 || geometry[3] !== 6) {
    return fail("GEOMETRY", "几何帧对不上 Air100。");
  }
  if (geometry[4] !== 18) return fail("GEOMETRY", "Air100 是 18 列，不能套用 Air75 或 Kick75 的列数。");
  const flagged = (geometry[5] & 0x80) !== 0;
  const extra = flagged ? geometry[5] & 0x7f : geometry[5];
  if (!flagged || extra !== 2) return fail("GEOMETRY", "旋钮附加键数不是 2。");
  const keymapKeyCount = 6 * 18 + extra;
  return {
    mode: geometry[0],
    columns: 18,
    extra,
    activeLayer: geometry[0] * 4,
    keymapKeyCount,
    layerBytes: keymapKeyCount * 2,
    modelId: "air100-v3",
  };
}

export function modelForKeyCount(count) {
  if (count === 110) return "air100-v3";
  return fail("NOT_AIR100", "这个键数不是 Air100。");
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

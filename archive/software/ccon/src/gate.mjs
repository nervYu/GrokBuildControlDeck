const UPSTREAM = new Set([0x1028, 0x1026, 0x1027]);

export function classifyProduct(vendorId, productId) {
  if (vendorId !== 0x19f5) return { family: "other", writeAllowed: false, reason: "VENDOR" };
  if (productId === 0x1028) return { family: "air75-v3", writeAllowed: false, reason: "UPSTREAM_MODEL" };
  if (productId === 0x1026 || productId === 0x1027) return { family: "kick75", writeAllowed: false, reason: "UPSTREAM_MODEL" };
  return { family: "unverified-nuphy", writeAllowed: false, reason: "GEOMETRY_NOT_VERIFIED" };
}

export function assertWriteAllowed(probe) {
  const productId = Number(probe?.productId);
  if (!probe || probe.writeAllowed !== true || probe.toggleVerified !== true || probe.geometryVerified !== true) {
    const error = new Error("写入已关闭：几何或 Fn+Num 锁存尚未在这台键盘上核对。");
    error.code = "WRITE_BLOCKED";
    throw error;
  }
  if (probe.modelId !== "air100-v3" || probe.vendorId !== 0x19f5 || UPSTREAM.has(productId)) {
    const error = new Error("写入已关闭：这不是已核对的 Air100 V3。");
    error.code = "WRITE_BLOCKED";
    throw error;
  }
  if (!probe.indices || !probe.layerToggle) {
    const error = new Error("写入已关闭：缺少矩阵下标或层切换键码。");
    error.code = "WRITE_BLOCKED";
    throw error;
  }
  return probe;
}

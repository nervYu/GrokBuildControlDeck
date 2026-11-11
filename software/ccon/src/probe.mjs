import { classifyProduct } from "./gate.mjs";

export function observeDevice(device) {
  const vendorId = Number(device.vendorId);
  const productId = Number(device.productId);
  const identity = classifyProduct(vendorId, productId);
  return {
    vendorId,
    productId,
    instanceId: device.instanceId ?? null,
    family: identity.family,
    modelId: null,
    geometryVerified: false,
    toggleVerified: false,
    writeAllowed: false,
    indices: null,
    layerToggle: null,
    keymapLength: null,
    reason: identity.reason,
  };
}

export function selectProbe(devices) {
  const nuphy = devices.filter((device) => Number(device.vendorId) === 0x19f5);
  if (nuphy.length === 0) {
    return { writeAllowed: false, toggleVerified: false, geometryVerified: false, reason: "NO_DEVICE", devices: [] };
  }
  const observations = nuphy.map(observeDevice);
  return {
    writeAllowed: false,
    toggleVerified: false,
    geometryVerified: false,
    reason: "READ_ONLY_HOST_OBSERVATION",
    devices: observations,
    productId: observations[0].productId,
    vendorId: 0x19f5,
  };
}

import HID from "node-hid";
import { decode, frame, identify } from "./s4.mjs";

export function listAir100() {
  return HID.devices().filter((device) => device.vendorId === 0x19f5 && device.productId === 0x102d && device.product === "Air100 V3");
}

export async function readIdentity() {
  const devices = listAir100().filter((device) => device.usage !== 6);
  const errors = [];
  for (const info of devices) {
    let device;
    try {
      device = new HID.HID(info.path);
    } catch (error) {
      errors.push({ interface: info.interface, error: error.message });
      continue;
    }
    try {
      const found = await exchange(device, frame(0xa1, 8));
      if (found) return { ...found, interface: info.interface, path: info.path, serialNumber: info.serialNumber };
    } catch (error) {
      errors.push({ interface: info.interface, error: error.message });
    } finally {
      device.close();
    }
  }
  const error = new Error("没有从 Air100 V3 读到固件标识。");
  error.code = "IDENTITY_UNREAD";
  error.errors = errors;
  throw error;
}

export async function readGeometry(identity) {
  const device = new HID.HID(identity.path);
  try {
    const raw = await readReport(device, frame(0xa0, 8, 0, identity.key), 0xa0);
    const geometry = decode(raw, 0xa0, 8, 0, identity.key);
    if (!geometry) {
      const error = new Error("几何回读的路由对不上。");
      error.code = "ROUTE_MISMATCH";
      throw error;
    }
    return geometry;
  } finally {
    device.close();
  }
}

function readReport(device, report, command) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      device.removeAllListeners("data");
      reject(new Error("HID_TIMEOUT"));
    }, 700);
    device.on("data", (chunk) => {
      const raw = chunk[0] === 0xaa ? chunk : chunk.subarray(1);
      if (raw[0] !== 0xaa || raw[1] !== command) return;
      clearTimeout(timer);
      device.removeAllListeners("data");
      resolve(raw);
    });
    device.write([0, ...report]);
  });
}

function exchange(device, report) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      device.removeAllListeners("data");
      reject(new Error("HID_TIMEOUT"));
    }, 700);
    device.on("data", (chunk) => {
      const raw = chunk[0] === 0xaa ? chunk : chunk.subarray(1);
      const found = identify(raw);
      if (!found) return;
      clearTimeout(timer);
      device.removeAllListeners("data");
      resolve(found);
    });
    try {
      device.write([0, ...report]);
    } catch (error) {
      clearTimeout(timer);
      reject(error);
    }
  });
}

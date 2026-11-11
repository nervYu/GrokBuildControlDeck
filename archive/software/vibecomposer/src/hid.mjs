import HID from "node-hid";
import { decode, frame, identify } from "./s4.mjs";

export function listAir100() {
  return HID.devices().filter((device) => device.vendorId === 0x19f5 && device.productId === 0x102d && device.interface === 3 && device.usage !== 6 && device.product === "Air100 V3");
}

export function openAir100() {
  const devices = listAir100();
  const errors = [];
  for (const info of devices) {
    let device;
    try {
      device = new HID.HID(info.path);
    } catch (error) {
      errors.push(error.message);
      continue;
    }
    let gone = false;
    let onGone = () => {};
    device.on("error", () => {
      if (gone) return;
      gone = true;
      onGone();
    });
    return {
      info,
      set onDisconnect(fn) {
        onGone = typeof fn === "function" ? fn : () => {};
      },
      async request(command, length, address, key, payload = [], handle = 0) {
        const report = frame(command, length, address, key, payload, handle);
        const raw = await readReport(device, report, command);
        return decode(raw, command, length, address, key, handle);
      },
      async identify() {
        const raw = await readReport(device, frame(0xa1, 8), 0xa1);
        const found = identify(raw);
        if (!found) {
          const error = new Error("没有从 Air100 V3 读到固件标识。");
          error.code = "IDENTITY_UNREAD";
          throw error;
        }
        return found;
      },
      close() {
        device.close();
      },
    };
  }
  const error = new Error(errors[0] ?? "接口 3 上没有 Air100 V3。");
  error.code = "DEVICE_NOT_FOUND";
  throw error;
}

function readReport(device, report, command) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      device.removeAllListeners("data");
      reject(Object.assign(new Error("键盘没有在时间内回应。"), { code: "HID_TIMEOUT" }));
    }, 1500);
    device.on("data", (chunk) => {
      const raw = chunk[0] === 0xaa ? chunk : chunk.subarray(1);
      if (raw[0] !== 0xaa || raw[1] !== command || raw.length < 64) return;
      clearTimeout(timer);
      device.removeAllListeners("data");
      resolve(raw);
    });
    try {
      device.write([0, ...report]);
    } catch (error) {
      clearTimeout(timer);
      device.removeAllListeners("data");
      reject(error);
    }
  });
}

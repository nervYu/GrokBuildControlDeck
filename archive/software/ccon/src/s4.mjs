const REPORT_SIZE = 64;
const READ_COMMANDS = new Set([0xa0, 0xa1, 0xb1, 0xb2, 0xd1, 0xd5]);

export function frame(command, length, address = 0, key = 0) {
  if (!READ_COMMANDS.has(command)) {
    const error = new Error("Windows 端目前只发送只读命令。");
    error.code = "WRITE_BLOCKED";
    throw error;
  }
  const bytes = new Uint8Array(REPORT_SIZE);
  bytes[0] = 0x55;
  bytes[1] = command;
  bytes[4] = length ^ key;
  bytes[5] = (address & 255) ^ key;
  bytes[6] = ((address >> 8) & 255) ^ key;
  bytes[7] = 0 ^ key;
  bytes[3] = checksum(bytes);
  return bytes;
}

export function checksum(bytes) {
  let sum = 0;
  for (let i = 4; i < bytes.length; i += 1) sum = (sum + bytes[i]) & 255;
  return sum;
}

export function identify(raw) {
  if (raw.length < 64 || raw[0] !== 0xaa || raw[1] !== 0xa1 || raw[2] !== 0) return null;
  if (raw[3] !== checksum(raw)) return null;
  const key = raw[11] ^ 0xaa;
  const info = decode(raw, 0xa1, 8, 0, key);
  if (!info || info[3] !== 0xaa) return null;
  return { key, info, firmware: firmwareVersion(info) };
}

export function decode(raw, command, length, address, key) {
  const route = [length & 255, address & 255, (address >> 8) & 255, 0];
  const rawRoute = [raw[4], raw[5], raw[6], raw[7]];
  const xored = rawRoute.map((value) => value ^ key);
  const matches = route.every((value, index) => value === rawRoute[index]) || route.every((value, index) => value === xored[index]);
  if (!matches) return null;
  return Array.from(raw.slice(8, 8 + length), (value) => value ^ key);
}

export function firmwareVersion(info) {
  if (info.length !== 8 || info[3] !== 0xaa) return "unknown";
  return `${info[2]}.${info[1]}.${info[0]}.${info[4] | (info[5] << 8)}`;
}

const REPORT_SIZE = 64;
const READ_COMMANDS = new Set([0xa0, 0xa1, 0xb1, 0xb2, 0xd1]);

export function frame(command, length, address = 0, key = 0, payload = [], handle = 0) {
  const writing = command === 0xb3;
  const stockRead = command === 0xd5 && length === 17 && address === 0 && payload.length === 0 && (handle === 0 || handle === 1);
  const stockWrite = command === 0xd6 && length === 17 && address === 0 && payload.length === 17 && (handle === 0 || handle === 1) && payload[0] >= 1 && payload[0] <= 21 && payload[1] <= 100 && payload[2] <= 4 && payload[4] <= 1;
  const colorRead = command === 0xd2 && length >= 3 && length <= 54 && address >= 0 && address + length <= 357 && payload.length === 0 && handle === 0;
  const colorWrite = command === 0xd8 && length >= 4 && length <= 52 && length % 4 === 0 && address === 0 && handle === 0 && payload.length === length && payload.every((value, index) => index % 4 !== 0 || (value >= 0 && value <= 98));
  if (!writing && !stockRead && !stockWrite && !colorRead && !colorWrite && !READ_COMMANDS.has(command)) {
    const error = new Error("灯效写入和未列出的命令都关闭着。");
    error.code = "WRITE_BLOCKED";
    throw error;
  }
  if (writing) {
    if (length !== 2 || payload.length !== 2 || address % 2 !== 0 || address < 0 || address > 0xffff) {
      const error = new Error("单键写入必须是偶数地址上的两个字节。");
      error.code = "INVALID_FRAME";
      throw error;
    }
  } else if (!stockWrite && !colorWrite && (payload.length !== 0 || length < 1 || length > 56)) {
    const error = new Error("只读命令不带负载。");
    error.code = "INVALID_FRAME";
    throw error;
  }
  const bytes = new Uint8Array(REPORT_SIZE);
  bytes[0] = 0x55;
  bytes[1] = command;
  bytes[4] = (length & 255) ^ (key & 255);
  bytes[5] = (address & 255) ^ (key & 255);
  bytes[6] = ((address >> 8) & 255) ^ (key & 255);
  bytes[7] = (handle & 255) ^ (key & 255);
  payload.forEach((value, index) => {
    bytes[8 + index] = (value & 255) ^ (key & 255);
  });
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

export function decode(raw, command, length, address, key, handle = 0) {
  const route = [length & 255, address & 255, (address >> 8) & 255, handle & 255];
  const rawRoute = [raw[4], raw[5], raw[6], raw[7]];
  const xored = rawRoute.map((value) => value ^ key);
  const matches = route.every((value, index) => value === rawRoute[index]) || route.every((value, index) => value === xored[index]);
  if (!matches) return null;
  return Array.from(raw.slice(8, 8 + length), (value) => value ^ key);
}

export function firmwareVersion(info) {
  if (!info || info.length !== 8 || info[3] !== 0xaa) return "unknown";
  return `${info[2]}.${info[1]}.${info[0]}.${info[4] | (info[5] << 8)}`;
}

export function wordsToBytes(words) {
  const bytes = [];
  for (const word of words) bytes.push((word >> 8) & 255, word & 255);
  return bytes;
}

export function bytesToWords(bytes) {
  const words = [];
  for (let i = 0; i < bytes.length; i += 2) words.push((bytes[i] << 8) | bytes[i + 1]);
  return words;
}

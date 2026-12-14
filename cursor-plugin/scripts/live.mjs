import { createHash } from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const tails = new WeakMap();

export function acceptKey(key) {
  return createHash("sha1").update(`${key}${GUID}`).digest("base64");
}

export function encodeText(text) {
  const payload = Buffer.from(String(text));
  let header;
  if (payload.length < 126) header = Buffer.from([0x81, payload.length]);
  else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  return Buffer.concat([header, payload]);
}

export function takeTexts(socket, chunk) {
  const pending = Buffer.concat([tails.get(socket) || Buffer.alloc(0), chunk]);
  const texts = [];
  let offset = 0;
  while (pending.length - offset >= 2) {
    const opcode = pending[offset] & 0x0f;
    const masked = (pending[offset + 1] & 0x80) !== 0;
    let length = pending[offset + 1] & 0x7f;
    let cursor = offset + 2;
    if (length === 126) {
      if (pending.length - cursor < 2) break;
      length = pending.readUInt16BE(cursor);
      cursor += 2;
    } else if (length === 127) {
      if (pending.length - cursor < 8) break;
      const wide = pending.readBigUInt64BE(cursor);
      if (wide > 1_000_000n) {
        offset = pending.length;
        break;
      }
      length = Number(wide);
      cursor += 8;
    }
    const maskAt = cursor;
    if (masked) cursor += 4;
    if (pending.length - cursor < length) break;
    let payload = pending.subarray(cursor, cursor + length);
    if (masked) {
      const mask = pending.subarray(maskAt, maskAt + 4);
      const copy = Buffer.from(payload);
      for (let index = 0; index < copy.length; index += 1) copy[index] ^= mask[index % 4];
      payload = copy;
    }
    offset = cursor + length;
    if (opcode === 0x8) {
      socket.end();
      continue;
    }
    if (opcode === 0x1) texts.push(payload.toString("utf8"));
  }
  tails.set(socket, pending.subarray(offset));
  return texts;
}

export function attachLive(server, snapshot, onCommand, onClientsChange) {
  const clients = new Set();

  function notifyCount() {
    onClientsChange?.(clients.size);
  }

  function send(socket, body) {
    if (socket.destroyed) return;
    socket.write(encodeText(JSON.stringify(body)));
  }

  server.on("upgrade", (req, socket) => {
    let pathname = "";
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      socket.destroy();
      return;
    }
    const key = req.headers["sec-websocket-key"];
    if (pathname !== "/live" || !key) {
      socket.destroy();
      return;
    }
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`,
    );
    clients.add(socket);
    notifyCount();
    send(socket, snapshot());
    socket.on("data", (chunk) => {
      for (const text of takeTexts(socket, chunk)) {
        try {
          onCommand(JSON.parse(text));
        } catch {
          /* 忽略半包之外的坏帧 */
        }
      }
    });
    const drop = () => {
      if (!clients.delete(socket)) return;
      notifyCount();
    };
    socket.on("close", drop);
    socket.on("end", drop);
    socket.on("error", drop);
  });

  return {
    publish(body) {
      for (const socket of clients) send(socket, body);
    },
    clientCount() {
      return clients.size;
    },
  };
}

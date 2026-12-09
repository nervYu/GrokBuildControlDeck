import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import gifenc from "gifenc";

const { applyPalette, quantize } = gifenc;
const here = dirname(fileURLToPath(import.meta.url));
const lzwEncode = (await import(pathToFileURL(join(here, "../node_modules/gifenc/src/lzwEncode.js")).href)).default;
const createStream = (await import(pathToFileURL(join(here, "../node_modules/gifenc/src/stream.js")).href)).default;

export const KEY_GIF = 196;
export const GIF_DELAY_MS = 80;
const COLOR_COUNT = 256;
const BYTE_LIMIT = 300 * 1024;

export function writeBudgetGif(file, frames, width, height, delay = GIF_DELAY_MS) {
  if (width > 299 || height > 299) throw new Error(`分辨率 ${width}×${height} 超过 299`);
  if (!frames.length) throw new Error("没有帧");
  const palette = buildPalette(frames);
  const indexed = frames.map((frame) => indexFrame(frame, palette));
  const blocks = deltaBlocks(indexed, width, height, delay);
  const bytes = encodeGif(width, height, palette, blocks);
  if (bytes.length > BYTE_LIMIT) throw new Error(`${file} 有 ${bytes.length} 字节，超过 300KB`);
  writeFileSync(file, bytes);
  const rects = blocks.filter((block) => block.width < width || block.height < height).length;
  console.log(
    `${file} ${width}×${height} ${blocks.length} 帧 ${(1000 / delay).toFixed(1)}fps ${bytes.length} 字节，差分 ${rects} 帧`,
  );
}

function buildPalette(frames) {
  const sample = [];
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i += 16) {
      if (frame[i + 3] < 128) continue;
      sample.push(frame[i], frame[i + 1], frame[i + 2], 255);
    }
  }
  if (sample.length < 16) throw new Error("画面没有可量化的颜色");
  const fitted = quantize(new Uint8Array(sample), COLOR_COUNT - 1).filter(
    (color) => !(color[0] > 250 && color[1] < 8 && color[2] > 250),
  );
  const palette = [[255, 0, 255], ...fitted.slice(0, COLOR_COUNT - 1)];
  const pad = palette[palette.length - 1];
  while (palette.length < COLOR_COUNT) palette.push(pad);
  return palette;
}

function indexFrame(frame, palette) {
  const flat = new Uint8Array(frame.length);
  for (let i = 0; i < frame.length; i += 4) {
    if (frame[i + 3] < 128) {
      flat[i] = 255;
      flat[i + 1] = 0;
      flat[i + 2] = 255;
    } else {
      flat[i] = frame[i];
      flat[i + 1] = frame[i + 1];
      flat[i + 2] = frame[i + 2];
    }
    flat[i + 3] = 255;
  }
  const index = applyPalette(flat, palette);
  for (let i = 0; i < index.length; i += 1) {
    if (index[i] !== 0) continue;
    const p = i * 4;
    if (flat[p] !== 255 || flat[p + 1] !== 0 || flat[p + 2] !== 255) {
      throw new Error("不透明像素被编进了透明色");
    }
  }
  return index;
}

function deltaBlocks(frames, width, height, delay) {
  const blocks = [];
  let previous = null;
  for (const frame of frames) {
    if (!previous) {
      blocks.push({ pixels: frame, left: 0, top: 0, width, height, delay });
    } else {
      const box = changedBox(previous, frame, width, height);
      if (!box) {
        blocks[blocks.length - 1].delay += delay;
      } else {
        blocks.push({
          pixels: crop(frame, width, box),
          left: box.minX,
          top: box.minY,
          width: box.maxX - box.minX + 1,
          height: box.maxY - box.minY + 1,
          delay,
        });
      }
    }
    previous = frame;
  }
  return blocks;
}

function changedBox(previous, next, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (previous[row + x] === next[row + x]) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { minX, minY, maxX, maxY };
}

function crop(frame, width, box) {
  const w = box.maxX - box.minX + 1;
  const h = box.maxY - box.minY + 1;
  const next = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const src = (box.minY + y) * width + box.minX;
    next.set(frame.subarray(src, src + w), y * w);
  }
  return next;
}

function encodeGif(width, height, palette, blocks) {
  const stream = createStream(64 * 1024);
  const accum = new Uint8Array(256);
  const htab = new Int32Array(5003);
  const codetab = new Int32Array(5003);
  stream.writeBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]));
  writeU16(stream, width);
  writeU16(stream, height);
  stream.writeByte(0x80 | (7 << 4) | 7);
  stream.writeByte(0);
  stream.writeByte(0);
  for (let i = 0; i < COLOR_COUNT; i += 1) {
    const color = palette[i];
    stream.writeByte(color[0]);
    stream.writeByte(color[1]);
    stream.writeByte(color[2]);
  }
  stream.writeBytes(new Uint8Array([0x21, 0xff, 0x0b]));
  stream.writeBytes(new Uint8Array([0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30]));
  stream.writeByte(3);
  stream.writeByte(1);
  writeU16(stream, 0);
  stream.writeByte(0);
  for (const block of blocks) {
    const centiseconds = Math.round(block.delay / 10);
    stream.writeBytes(new Uint8Array([0x21, 0xf9, 0x04]));
    stream.writeByte((1 << 2) | 1);
    writeU16(stream, centiseconds);
    stream.writeByte(0);
    stream.writeByte(0);
    stream.writeByte(0x2c);
    writeU16(stream, block.left);
    writeU16(stream, block.top);
    writeU16(stream, block.width);
    writeU16(stream, block.height);
    stream.writeByte(0);
    lzwEncode(block.width, block.height, block.pixels, 8, stream, accum, htab, codetab);
  }
  stream.writeByte(0x3b);
  return stream.bytes();
}

function writeU16(stream, value) {
  stream.writeByte(value & 0xff);
  stream.writeByte((value >> 8) & 0xff);
}

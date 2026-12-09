import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import { GIF_DELAY_MS, KEY_GIF, writeBudgetGif } from "./gif-budget.mjs";

const require = createRequire(import.meta.url);
const CanvasKitInit = require("canvaskit-wasm/full");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "resources", "tabler");
const lottieDir = join(root, "resources", "lottie");
const out = join(root, "resources");
const canvas = 144;
const iconSize = 72;
const listSize = 20;
const fontFile = "C:/Windows/Fonts/simhei.ttf";

const stills = [
  ["message.svg", "idle", "#9A9A9A"],
  ["wifi-off.svg", "offline", "#8A8A8A"],
  ["minus.svg", "empty", "#8A8A8A"],
  ["check.svg", "accept", "#F4F4F5"],
  ["player-stop.svg", "reject", "#F4F4F5"],
  ["plus.svg", "new", "#F4F4F5"],
  ["microphone.svg", "voice", "#F4F4F5"],
  ["hammer.svg", "build", "#F4F4F5"],
  ["terminal-2.svg", "terminal", "#F4F4F5"],
  ["command.svg", "palette", "#F4F4F5"],
  ["switch-horizontal.svg", "mode", "#F4F4F5"],
  ["infinity.svg", "mode-agent", "#3B82F6"],
  ["message.svg", "mode-ask", "#34D399"],
  ["list.svg", "mode-plan", "#F5A524"],
  ["bug.svg", "mode-debug", "#F87171"],
  ["git-fork.svg", "mode-multitask", "#A78BFA"],
  ["message.svg", "current", "#F4F4F5"],
  ["arrow-back-up.svg", "undo", "#F4F4F5"],
  ["device-floppy.svg", "save", "#F4F4F5"],
  ["search.svg", "find", "#F4F4F5"],
  ["message-2.svg", "comment", "#F4F4F5"],
  ["cpu.svg", "model", "#F4F4F5"],
  ["cpu.svg", "icon", "#3B82F6"],
  ["layout-sidebar.svg", "windows", "#F4F4F5"],
];

const pressNames = new Set([
  "accept",
  "reject",
  "new",
  "voice",
  "build",
  "terminal",
  "palette",
  "mode",
  "mode-agent",
  "mode-ask",
  "mode-plan",
  "mode-debug",
  "mode-multitask",
  "undo",
  "save",
  "find",
  "comment",
]);

const motions = [
  ["reasoning.json", "thinking", 3, true],
  ["code-generate.json", "working", 3, true],
  ["check.json", "complete", 3, false],
  ["cross.json", "error", 2, false],
];

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

function png(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), row + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function renderSvg(svg, width) {
  return new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    background: "rgba(0,0,0,0)",
    font: { fontFiles: [fontFile], loadSystemFonts: false, defaultFontFamily: "SimHei" },
  }).render();
}

function blit(dest, src, sw, sh, dx, dy, board = canvas) {
  for (let y = 0; y < sh; y += 1) {
    const yy = y + dy;
    if (yy < 0 || yy >= board) continue;
    for (let x = 0; x < sw; x += 1) {
      const xx = x + dx;
      if (xx < 0 || xx >= board) continue;
      const si = (y * sw + x) * 4;
      const alpha = src[si + 3] / 255;
      if (alpha === 0) continue;
      const di = (yy * board + xx) * 4;
      const keep = 1 - alpha;
      dest[di] = src[si] * alpha + dest[di] * keep;
      dest[di + 1] = src[si + 1] * alpha + dest[di + 1] * keep;
      dest[di + 2] = src[si + 2] * alpha + dest[di + 2] * keep;
      dest[di + 3] = alpha * 255 + dest[di + 3] * keep;
    }
  }
}

function inkBox(pixels, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] <= 16) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { minX, minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function placeIcon(pixels, width, height, board = canvas) {
  const frame = new Uint8Array(board * board * 4);
  blit(frame, pixels, width, height, Math.round((board - width) / 2), Math.round((board - height) / 2), board);
  return frame;
}

function fitOnto(pixels, width, height, size, target) {
  const frame = new Uint8Array(size * size * 4);
  const box = inkBox(pixels, width, height);
  if (!box) return frame;
  const scale = target / Math.max(box.width, box.height);
  const dw = Math.max(1, Math.round(box.width * scale));
  const dh = Math.max(1, Math.round(box.height * scale));
  const dx = Math.round((size - dw) / 2);
  const dy = Math.round((size - dh) / 2);
  for (let y = 0; y < dh; y += 1) {
    const sy = Math.min(box.height - 1, Math.floor(y / scale));
    for (let x = 0; x < dw; x += 1) {
      const sx = Math.min(box.width - 1, Math.floor(x / scale));
      const si = ((box.minY + sy) * width + (box.minX + sx)) * 4;
      const xx = dx + x;
      const yy = dy + y;
      if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
      const di = (yy * size + xx) * 4;
      frame[di] = pixels[si];
      frame[di + 1] = pixels[si + 1];
      frame[di + 2] = pixels[si + 2];
      frame[di + 3] = pixels[si + 3];
    }
  }
  return frame;
}

const ck = await CanvasKitInit();

function lottieFrames(file, step, board = canvas, glyph = iconSize) {
  const anim = ck.MakeAnimation(readFileSync(join(lottieDir, file), "utf8"));
  const count = Math.round(anim.duration() * anim.fps());
  const frames = [];
  const surface = ck.MakeSurface(glyph, glyph);
  for (let frame = 0; frame < count; frame += step) {
    const canvasNode = surface.getCanvas();
    canvasNode.clear(ck.TRANSPARENT);
    anim.seekFrame(frame);
    anim.render(canvasNode, ck.LTRBRect(0, 0, glyph, glyph));
    const image = surface.makeImageSnapshot();
    const pixels = image.readPixels(0, 0, {
      width: glyph,
      height: glyph,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    });
    image.delete();
    frames.push(placeIcon(pixels, glyph, glyph, board));
  }
  surface.delete();
  anim.delete();
  return frames;
}

function fade(frame, factor) {
  const next = new Uint8Array(frame);
  for (let index = 3; index < next.length; index += 4) next[index] = Math.round(next[index] * factor);
  return next;
}

function pressFrame(pixels, width, height) {
  const frame = new Uint8Array(canvas * canvas * 4);
  const disc = renderSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="104" height="104"><circle cx="52" cy="52" r="46" fill="#FFFFFF" fill-opacity="0.28"/></svg>`,
    104,
  );
  blit(frame, disc.pixels, disc.width, disc.height, Math.round((canvas - disc.width) / 2), Math.round((canvas - disc.height) / 2));
  blit(frame, pixels, width, height, Math.round((canvas - width) / 2), Math.round((canvas - height) / 2));
  return frame;
}

const listDir = join(out, "list");
mkdirSync(listDir, { recursive: true });

for (const [file, name, color] of stills) {
  const svg = readFileSync(join(source, file), "utf8").replaceAll("currentColor", color);
  const icon = renderSvg(svg, iconSize);
  writeFileSync(join(out, `${name}.png`), png(canvas, canvas, placeIcon(icon.pixels, icon.width, icon.height)));
  if (pressNames.has(name)) {
    writeFileSync(join(out, `${name}-on.png`), png(canvas, canvas, pressFrame(icon.pixels, icon.width, icon.height)));
  }
  const listed = renderSvg(svg, 64);
  writeFileSync(join(listDir, `${name}.png`), png(listSize, listSize, fitOnto(listed.pixels, listed.width, listed.height, listSize, 16)));
}

for (let number = 1; number <= 8; number += 1) {
  const face = renderSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
      <g transform="translate(18,40) scale(2.4)" fill="none" stroke="#F4F4F5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z"/>
        <path d="M9 4l0 16"/>
      </g>
      <text x="104" y="96" text-anchor="middle" font-family="SimHei" font-size="58" fill="#F4F4F5">${number}</text>
    </svg>`,
    canvas,
  );
  writeFileSync(join(out, `windows-${number}.png`), png(canvas, canvas, placeIcon(face.pixels, face.width, face.height)));
}

const project = renderSvg(
  `<svg xmlns="http://www.w3.org/2000/svg" width="288" height="144" viewBox="0 0 288 144"></svg>`,
  288,
);
writeFileSync(join(out, "project.png"), png(288, 144, project.pixels));

for (const [file, name, step, animate] of motions) {
  const frames = lottieFrames(file, step);
  writeFileSync(join(out, `${name}.png`), png(canvas, canvas, frames.at(-1)));
  if (!animate) continue;
  const glyph = Math.round((iconSize * KEY_GIF) / canvas);
  writeBudgetGif(join(out, `${name}.gif`), lottieFrames(file, step, KEY_GIF, glyph), KEY_GIF, KEY_GIF, GIF_DELAY_MS);
}


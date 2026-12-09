import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { KEY_GIF, writeBudgetGif } from "./gif-budget.mjs";

const require = createRequire(import.meta.url);
const CanvasKitInit = require("canvaskit-wasm/full");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "resources");
const canvas = 144;

function renderSvg(body, size) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 144 144">${body}</svg>`;
  const icon = new Resvg(svg, { fitTo: { mode: "width", value: size }, background: "rgba(0,0,0,0)" }).render();
  if (icon.width !== size || icon.height !== size) throw new Error(`画面尺寸不是 ${size}`);
  return icon.pixels;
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
  return { minX, minY, maxX, maxY };
}

const ck = await CanvasKitInit();

function readSurface(surface, width, height) {
  const image = surface.makeImageSnapshot();
  const pixels = image.readPixels(0, 0, {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  });
  image.delete();
  if (!pixels) throw new Error("读不出画面");
  return pixels;
}

function cursorFrames(size) {
  const img = ck.MakeImageFromEncoded(readFileSync(join(out, "plugin.png")));
  if (!img) throw new Error("plugin.png 解不出来");
  const probe = ck.MakeSurface(img.width(), img.height());
  probe.getCanvas().drawImage(img, 0, 0);
  const box = inkBox(readSurface(probe, img.width(), img.height()), img.width(), img.height());
  probe.delete();
  if (!box) throw new Error("plugin.png 是空的");

  const fit = size / canvas;
  const maxW = 116 * fit;
  const maxH = 116 * fit;
  const scale = Math.min(maxW / (box.maxX - box.minX + 1), maxH / (box.maxY - box.minY + 1));
  const dw = Math.round((box.maxX - box.minX + 1) * scale);
  const dh = Math.round((box.maxY - box.minY + 1) * scale);
  const dx = Math.round((size - dw) / 2);
  const dy = Math.round((size - dh) / 2 - 4 * fit);
  const src = ck.LTRBRect(box.minX, box.minY, box.maxX + 1, box.maxY + 1);
  const dest = ck.LTRBRect(dx, dy, dx + dw, dy + dh);
  const levels = [0.28, 0.4, 0.7, 1, 0.7, 0.4, 0.28, 0.28];

  const surface = ck.MakeSurface(size, size);
  const frames = [];
  for (const level of levels) {
    const node = surface.getCanvas();
    node.clear(ck.TRANSPARENT);
    node.drawImageRect(img, src, dest, null, false);
    const pixels = readSurface(surface, size, size);
    if (level < 0.999) {
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index + 3] < 16) continue;
        pixels[index] = Math.round(pixels[index] * level);
        pixels[index + 1] = Math.round(pixels[index + 1] * level);
        pixels[index + 2] = Math.round(pixels[index + 2] * level);
      }
    }
    frames.push(pixels);
  }
  surface.delete();
  img.delete();
  return frames;
}

function plugFrames(size) {
  const travel = [2, 18, 32, 40, 40, 24, 10, 2];
  return travel.map((px, frame) => {
    const flash = frame === 3 || frame === 4;
    const mouth = flash ? "#FFFFFF" : "#A1A1AA";
    const hole = flash ? "#FFFFFF" : "#E4E4E7";
    return renderSvg(`
      <rect x="104" y="32" width="32" height="80" rx="8" fill="#3F3F46" stroke="${flash ? "#FFFFFF" : "#D4D4D8"}" stroke-width="4"/>
      <rect x="96" y="52" width="16" height="40" rx="4" fill="#18181B" stroke="${mouth}" stroke-width="${flash ? 4 : 3}"/>
      <rect x="108" y="60" width="12" height="8" rx="2" fill="${hole}"/>
      <rect x="108" y="76" width="12" height="8" rx="2" fill="${hole}"/>
      <g transform="translate(${px} 0)">
        <rect x="26" y="60" width="18" height="8" rx="2" fill="#FACC15"/>
        <rect x="26" y="76" width="18" height="8" rx="2" fill="#FACC15"/>
        <rect x="0" y="48" width="30" height="48" rx="8" fill="#FACC15"/>
        <rect x="11" y="96" width="8" height="14" rx="3" fill="#EAB308"/>
      </g>
    `, size);
  });
}

function signalFrames(size) {
  const pulses = [
    null,
    { x: 50, w: 18, h: 8 },
    { x: 62, w: 14, h: 7 },
    { x: 72, w: 10, h: 5 },
    { x: 78, w: 4, h: 3 },
    null,
    null,
    null,
  ];
  return pulses.map((pulse, frame) => {
    const left = frame === 0 ? "#FDE68A" : "#F5A524";
    const bar = pulse
      ? `<rect x="${pulse.x}" y="${72 - pulse.h / 2}" width="${pulse.w}" height="${pulse.h}" rx="${pulse.h / 2}" fill="#F5A524"/>`
      : "";
    return renderSvg(`
      <circle cx="36" cy="72" r="8" fill="${left}"/>
      <circle cx="112" cy="72" r="8" fill="none" stroke="#52525B" stroke-width="3"/>
      ${bar}
    `, size);
  });
}

function portFrames(size) {
  const rings = [14, 24, 34, 44, 54, 0, 0, 0];
  const widths = [4.5, 3.4, 2.4, 1.6, 1, 0, 0, 0];
  return rings.map((radius, frame) => {
    const ring = radius
      ? `<circle cx="72" cy="72" r="${radius}" fill="none" stroke="#F87171" stroke-width="${widths[frame]}"/>`
      : "";
    return renderSvg(`
      ${ring}
      <circle cx="72" cy="72" r="6" fill="#F87171"/>
    `, size);
  });
}

writeBudgetGif(join(out, "fault-app.gif"), cursorFrames(KEY_GIF), KEY_GIF, KEY_GIF);
writeBudgetGif(join(out, "fault-plugin.gif"), plugFrames(KEY_GIF), KEY_GIF, KEY_GIF);
writeBudgetGif(join(out, "fault-bridge.gif"), signalFrames(KEY_GIF), KEY_GIF, KEY_GIF);
writeBudgetGif(join(out, "fault-port.gif"), portFrames(KEY_GIF), KEY_GIF, KEY_GIF);

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = resolve(here, "..");
export const PLUGIN_FOLDER = "com.ulanzi.grokbuilddeck.ulanziPlugin";
export const REPO_ROOT = resolve(PLUGIN_ROOT, "..", "..");
export const DEFAULT_OUTPUT = resolve(REPO_ROOT, `${PLUGIN_FOLDER}.zip`);

export function defaultOutputForTarget(target = "all") {
  if (target === "win") return resolve(REPO_ROOT, `${PLUGIN_FOLDER}-win.zip`);
  if (target === "mac") return resolve(REPO_ROOT, `${PLUGIN_FOLDER}-mac.zip`);
  return DEFAULT_OUTPUT;
}

const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function isIgnoredName(name) {
  return IGNORED_NAMES.has(name) || name.startsWith("._") || name === "__MACOSX";
}

function toPosix(path) {
  return path.split(/[\\/]+/).filter(Boolean).join("/");
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function walkFiles(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (isIgnoredName(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (entry.isFile()) {
      const rel = toPosix(relative(PLUGIN_ROOT, full));
      if (predicate(rel, entry.name)) out.push({ rel, full });
    }
  }
  return out;
}

export function collectRuntimeFiles(pluginRoot = PLUGIN_ROOT, target = "all") {
  const files = [];
  const rootWhitelist = ["manifest.json", "en.json", "zh_CN.json", "help.html", "NOTICE.md", "package.json"];
  for (const name of rootWhitelist) {
    const full = join(pluginRoot, name);
    if (!existsSync(full)) throw new Error(`缺少必需根目录文件: ${name}`);
    files.push({ rel: name, full });
  }

  walkFiles(join(pluginRoot, "layouts"), (rel) => rel.endsWith(".json"), files);
  walkFiles(join(pluginRoot, "property-inspector"), () => true, files);
  walkFiles(
    join(pluginRoot, "plugin"),
    (rel, name) => {
      if (name.endsWith(".test.mjs") || name.endsWith(".spec.mjs")) return false;
      if (target === "mac" && name.endsWith(".ps1")) return false;
      return true;
    },
    files,
  );
  walkFiles(
    join(pluginRoot, "resources"),
    (rel, name) => {
      if (name === "LICENSE") return true;
      if (/^project-[0-9a-f]+\.png$/i.test(name)) return false;
      return name.endsWith(".png") || name.endsWith(".gif");
    },
    files,
  );
  const wsDir = join(pluginRoot, "node_modules", "ws");
  if (!existsSync(wsDir)) throw new Error("缺少生产依赖 node_modules/ws，请先执行 npm ci --omit=dev 或 npm install");
  walkFiles(wsDir, () => true, files);

  const unique = new Map();
  for (const item of files) unique.set(item.rel, item.full);
  return [...unique.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([rel, full]) => ({ rel, full }));
}

function renderManifestForTarget(rawBuffer, target) {
  if (target === "all") return rawBuffer;
  const manifest = JSON.parse(rawBuffer.toString("utf8"));
  if (target === "win") {
    manifest.OS = [{ Platform: "windows", MinimumVersion: "10" }];
    manifest.ApplicationsToMonitor = { windows: ["Cursor.exe"] };
  } else if (target === "mac") {
    manifest.OS = [{ Platform: "mac", MinimumVersion: "10.15" }];
    manifest.ApplicationsToMonitor = { mac: ["com.todesktop.230313mzl4w4u92"] };
  } else {
    throw new Error(`不支持的打包目标: ${target}`);
  }
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function dosTimeDate(date = new Date("2026-01-01T00:00:00Z")) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const dosTime = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  return { dosTime, dosDate };
}

export function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { dosTime, dosDate } = dosTimeDate();
  const UTF8_FLAG = 0x0800;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const isDir = entry.isDir === true;
    const raw = isDir ? Buffer.alloc(0) : entry.data;
    const crc = isDir ? 0 : crc32(raw);
    const deflated = isDir ? Buffer.alloc(0) : deflateRawSync(raw, { level: 9 });
    const useDeflate = !isDir && deflated.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const body = useDeflate ? deflated : raw;
    const extAttrs = isDir ? (0o040755 << 16) | 0x10 : 0o100644 << 16;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(extAttrs >>> 0, 38);
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export function readZipEntries(buffer) {
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error("ZIP 缺少 End-of-Central-Directory");
  const total = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = [];
  let cursor = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error("ZIP Central Directory 签名损坏");
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compSize = buffer.readUInt32LE(cursor + 20);
    const rawSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? inflateRawSync(compressed) : compressed;
    if (data.length !== rawSize) throw new Error(`解压长度不匹配: ${name}`);
    if (!name.endsWith("/") && crc32(data) !== crc) throw new Error(`CRC32 校验失败: ${name}`);
    entries.push({ name, data, isDir: name.endsWith("/") });
  }
  return entries;
}

export function verifyZip(zipPath, { target = "all" } = {}) {
  const buf = readFileSync(zipPath);
  const entries = readZipEntries(buf);
  const prefix = `${PLUGIN_FOLDER}/`;
  const files = new Map();

  for (const entry of entries) {
    if (entry.name.includes("\\")) throw new Error(`ZIP 包含非法反斜杠路径: ${entry.name}`);
    if (entry.name.includes("__MACOSX") || entry.name.includes(".DS_Store") || /(^|\/)\._/.test(entry.name)) {
      throw new Error(`ZIP 包含 macOS 垃圾元数据: ${entry.name}`);
    }
    if (!entry.name.startsWith(prefix)) {
      throw new Error(`ZIP 顶层目录不规范（应以 ${prefix} 开头）: ${entry.name}`);
    }
    const rel = entry.name.slice(prefix.length);
    if (!entry.isDir) {
      if (rel.startsWith("scripts/") || rel.endsWith(".test.mjs")) {
        throw new Error(`ZIP 不应包含构建脚本或测试文件: ${rel}`);
      }
      if (rel.includes("canvaskit") || rel.includes("@resvg") || rel.includes("gifenc")) {
        throw new Error(`ZIP 不应包含开发依赖: ${rel}`);
      }
      if (/^resources\/project-[0-9a-f]+\.png$/i.test(rel)) {
        throw new Error(`ZIP 不应包含运行时临时图: ${rel}`);
      }
      if (target === "mac" && rel.endsWith(".ps1")) {
        throw new Error(`macOS 包不应包含 PowerShell 脚本: ${rel}`);
      }
      files.set(rel, entry.data);
    }
  }

  const readJsonEntry = (rel) => {
    const data = files.get(rel);
    if (!data) throw new Error(`ZIP 缺少必需文件: ${rel}`);
    return JSON.parse(data.toString("utf8"));
  };

  const manifest = readJsonEntry("manifest.json");
  const en = readJsonEntry("en.json");
  const zh = readJsonEntry("zh_CN.json");

  if (manifest.UUID.split(".").length !== 4) throw new Error(`插件 UUID 必须为 4 段: ${manifest.UUID}`);
  if (!manifest.Software?.MinVersion) throw new Error("manifest.json 缺少 Software.MinVersion");
  if (en.Actions.length !== manifest.Actions.length || zh.Actions.length !== manifest.Actions.length) {
    throw new Error("en.json / zh_CN.json 的 Actions 数量与 manifest.json 不一致");
  }

  const platforms = (manifest.OS || []).map((item) => item.Platform);
  if (target === "win" && (platforms.length !== 1 || platforms[0] !== "windows")) {
    throw new Error(`win 包 OS 声明异常: ${JSON.stringify(platforms)}`);
  }
  if (target === "mac" && (platforms.length !== 1 || platforms[0] !== "mac")) {
    throw new Error(`mac 包 OS 声明异常: ${JSON.stringify(platforms)}`);
  }

  const mustExist = [
    manifest.CodePath,
    manifest.Icon,
    manifest.CategoryIcon,
    "resources/fault-app.png",
    "resources/fault-plugin.png",
    "resources/fault-bridge.png",
    "resources/fault-port.png",
    "resources/thinking.gif",
    "resources/working.gif",
    "plugin/dial.mjs",
    "plugin/platform/index.mjs",
    "plugin/platform/keys.mjs",
    "plugin/platform/win32.mjs",
    "plugin/platform/darwin.mjs",
    "node_modules/ws/package.json",
  ];
  if (target !== "mac") mustExist.push("plugin/helper.ps1");

  const helpHtml = files.get("help.html")?.toString("utf8") || "";
  const appJs = files.get("plugin/app.js")?.toString("utf8") || "";
  const releaseTag = `release/${manifest.Version}`;
  for (const [label, text] of [
    ["manifest.Description", manifest.Description],
    ["manifest.Detail", manifest.Detail],
    ["en.Description", en.Description],
    ["en.Detail", en.Detail],
    ["zh_CN.Description", zh.Description],
    ["zh_CN.Detail", zh.Detail],
    ["help.html", helpHtml],
    ["plugin/app.js", appJs],
  ]) {
    if (String(text || "").includes("release/") && !String(text || "").includes(releaseTag)) {
      throw new Error(`${label} 的 release 版本与 manifest.Version (${manifest.Version}) 不一致`);
    }
  }
  for (const [label, doc] of [
    ["manifest.json", manifest],
    ["en.json", en],
    ["zh_CN.json", zh],
  ]) {
    if (String(doc.Description || "").length >= String(doc.Detail || "").length) {
      throw new Error(`${label} 的 Description(简述) 与 Detail(概述) 长度异常，请检查是否填反`);
    }
  }

  for (const action of manifest.Actions) {
    if (!action.UUID.startsWith(`${manifest.UUID}.`)) throw new Error(`Action UUID 前缀错误: ${action.UUID}`);
    mustExist.push(action.Icon, action.PropertyInspectorPath);
    if (!Array.isArray(action.States) || action.States.length < 1 || action.States.length > 2) {
      throw new Error(`Action States 必须为 1~2 项 (V3.1.0): ${action.UUID}`);
    }
    for (const state of action.States) {
      if (!String(state?.Name || "").trim()) throw new Error(`Action State 缺少 Name (V3.1.0): ${action.UUID}`);
      mustExist.push(state.Image);
    }
    const controllers = Array.isArray(action.Controllers) ? action.Controllers : ["Keypad"];
    const isKeypad = controllers.includes("Keypad");
    const isEncoder = controllers.includes("Encoder");
    if (isKeypad && Array.isArray(action.Devices) && action.Devices.length === 1 && action.Devices[0] === "D200X") {
      throw new Error(`Keypad Action 仍锁死仅 D200X，无法兼容 D200H: ${action.UUID}`);
    }
    if (isEncoder) {
      if (!action.Encoder || typeof action.Encoder !== "object" || !String(action.Encoder.layout || "").trim()) {
        throw new Error(`Encoder Action 缺少 Encoder.layout (V3.1.0): ${action.UUID}`);
      }
      if (!action.Encoder.layout.startsWith("$")) mustExist.push(action.Encoder.layout);
      if (Array.isArray(action.Devices) && action.Devices.length === 1 && action.Devices[0] === "D200X") {
        throw new Error(`Encoder Action 锁死仅 D200X 会触发宿主机拖拽兼容缺陷，请省略 Devices 或包含 D200: ${action.UUID}`);
      }
    }
  }

  for (const ref of mustExist) {
    const clean = toPosix(String(ref || "").replace(/^\.\//, ""));
    if (!files.has(clean)) throw new Error(`ZIP 缺少 manifest/运行时引用资源: ${clean}`);
  }

  const sizeBytes = statSync(zipPath).size;
  if (sizeBytes > 1024 * 1024) throw new Error(`ZIP 体积过大 (${sizeBytes} bytes > 1 MB)`);

  return {
    zipPath,
    target,
    fileCount: files.size,
    totalEntries: entries.length,
    sizeBytes,
    version: manifest.Version,
    actionCount: manifest.Actions.length,
    platforms,
  };
}

export function packPlugin(outputPath, pluginRoot = PLUGIN_ROOT, { target = "all" } = {}) {
  const dest = outputPath || defaultOutputForTarget(target);
  const runtimeFiles = collectRuntimeFiles(pluginRoot, target);
  const dirs = new Set([`${PLUGIN_FOLDER}/`]);
  for (const file of runtimeFiles) {
    const parts = file.rel.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(`${PLUGIN_FOLDER}/${parts.slice(0, i).join("/")}/`);
    }
  }
  const zipEntries = [
    ...[...dirs].sort((a, b) => a.localeCompare(b)).map((name) => ({ name, isDir: true })),
    ...runtimeFiles.map((file) => {
      const raw = readFileSync(file.full);
      const data = file.rel === "manifest.json" ? renderManifestForTarget(raw, target) : raw;
      return {
        name: `${PLUGIN_FOLDER}/${file.rel}`,
        isDir: false,
        data,
      };
    }),
  ];
  const zipBuf = buildZipBuffer(zipEntries);
  writeFileSync(dest, zipBuf);
  return verifyZip(dest, { target });
}

const isCli = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isCli) {
  const verifyOnly = process.argv.includes("--verify");
  const targetIdx = process.argv.indexOf("--target");
  const target = targetIdx >= 0 && process.argv[targetIdx + 1] ? process.argv[targetIdx + 1] : "all";
  const outIdx = process.argv.indexOf("--out");
  const outputPath = outIdx >= 0 && process.argv[outIdx + 1] ? resolve(process.argv[outIdx + 1]) : defaultOutputForTarget(target);
  const report = verifyOnly ? verifyZip(outputPath, { target }) : packPlugin(outputPath, PLUGIN_ROOT, { target });
  console.log(
    `[pack-ulanzi:${report.target}] OK v${report.version} | OS=${report.platforms.join("+")} | ${report.fileCount} files (${report.totalEntries} entries) | ${(report.sizeBytes / 1024).toFixed(1)} KB | ${report.actionCount} actions -> ${report.zipPath}`,
  );
}

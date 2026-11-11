import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(root, "../..");
const out = path.join(root, "dist", "VibeComposer");
const app = path.join(out, "software", "vibecomposer");

mkdirSync(app, { recursive: true });
cpSync(path.join(root, "src"), path.join(app, "src"), { recursive: true });
cpSync(path.join(root, "ui"), path.join(app, "ui"), { recursive: true });
cpSync(path.join(root, "package.json"), path.join(app, "package.json"));
cpSync(path.join(root, "node_modules", "node-hid"), path.join(app, "node_modules", "node-hid"), { recursive: true });
cpSync(process.execPath, path.join(app, "node.exe"));
cpSync(path.join(repo, "software", "ccon", "src"), path.join(out, "software", "ccon", "src"), { recursive: true });

const source = path.join(out, "launcher.cs");
writeFileSync(source, `using System;
using System.Diagnostics;
using System.IO;
class Program {
  static void Main() {
    var root = Path.Combine(AppContext.BaseDirectory, "software", "vibecomposer");
    Process.Start(new ProcessStartInfo {
      FileName = Path.Combine(root, "node.exe"),
      Arguments = "src\\\\main.mjs",
      WorkingDirectory = root,
      UseShellExecute = false
    });
  }
}
`);
const exe = path.join(out, "VibeComposer.exe");
const compile = spawnSync("powershell", ["-NoProfile", "-Command", `Add-Type -TypeDefinition (Get-Content -Raw -Path '${source.replaceAll("'", "''")}') -OutputAssembly '${exe.replaceAll("'", "''")}' -OutputType WindowsApplication`], { encoding: "utf8" });
if (compile.status !== 0) {
  console.error(compile.stdout);
  console.error(compile.stderr);
  process.exit(compile.status || 1);
}
console.log(exe);

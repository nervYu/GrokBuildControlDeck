import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const electron = require("electron");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn(electron, [root], { stdio: "inherit", cwd: root });
child.on("exit", (code) => process.exit(code ?? 0));

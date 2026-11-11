import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function saveRead(dir, snapshot) {
  await mkdir(dir, { recursive: true });
  const originalPath = path.join(dir, "original-keymap.json");
  let original;
  try {
    original = JSON.parse(await readFile(originalPath, "utf8"));
  } catch {
    original = snapshot;
    await writeFile(originalPath, `${JSON.stringify(snapshot, null, 2)}\n`);
  }
  await writeFile(path.join(dir, "last-read.json"), `${JSON.stringify(snapshot, null, 2)}\n`);
  const backupReady = original?.productId === snapshot.productId && original?.keymapKeyCount === snapshot.keymapKeyCount && Array.isArray(original?.layers?.b2?.[snapshot.activeLayer]);
  return { original, backupReady: Boolean(backupReady) };
}

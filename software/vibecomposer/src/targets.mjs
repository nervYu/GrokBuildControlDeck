import { CODE_ACTIONS, NAVIGATION_KEYS } from "../../ccon/src/layout.mjs";
import { CODE_CHORDS } from "./writer.mjs";

const KEEP = new Set([...NAVIGATION_KEYS, "del"]);

export function remainingTargets(indices) {
  const targets = [];
  for (const name of KEEP) {
    targets.push({ name, index: indices[name] ?? null, write: false, reason: "KEEP_NUMBER_CODE" });
  }
  for (const [name, action] of Object.entries(CODE_ACTIONS)) {
    if (KEEP.has(name)) continue;
    targets.push({
      name,
      index: indices[name] ?? null,
      write: false,
      value: CODE_CHORDS[name] ?? null,
      reason: CODE_CHORDS[name] ? "CODE_CHORD" : "CHORD_UNVERIFIED",
    });
  }
  return targets;
}

import { folderFromTitle } from "./shared/snapshot.mjs";

export function describeWindows(listed, cursorPid) {
  const pid = Number(cursorPid) || 0;
  const windows = [];
  for (const item of listed || []) {
    const hwnd = String(item?.hwnd || "");
    const rowPid = Number(item?.pid) || 0;
    const title = String(item?.title || "");
    const folder = folderFromTitle(title);
    if (!hwnd || !folder) continue;
    if (pid && rowPid !== pid) continue;
    windows.push({ hwnd, title, folder, active: Boolean(item?.foreground) });
  }
  if (!windows.length) return null;
  const focused = windows.find((item) => item.active);
  return { windows, folder: focused?.folder || "" };
}

export function orderWindows(previous, incoming) {
  const fresh = new Map((incoming || []).map((item) => [item.hwnd, item]));
  const ordered = [];
  for (const item of previous || []) {
    const found = fresh.get(item.hwnd);
    if (!found) continue;
    ordered.push(found);
    fresh.delete(item.hwnd);
  }
  for (const item of incoming || []) {
    if (!fresh.has(item.hwnd)) continue;
    ordered.push(item);
    fresh.delete(item.hwnd);
  }
  return ordered;
}

export function adoptWindows(previous, described) {
  if (!described?.windows?.length) return null;
  const windows = orderWindows(previous?.windows, described.windows.map((item) => ({ ...item })));
  let folder = described.folder;
  if (!windows.some((item) => item.active)) {
    const prev = (previous?.windows || []).find((item) => item.active);
    const keep = (prev && windows.find((item) => item.hwnd === prev.hwnd))
      || windows.find((item) => item.folder && item.folder === previous?.folder)
      || windows[0];
    for (const item of windows) item.active = item.hwnd === keep.hwnd;
    folder = keep.folder;
  }
  return { windows, folder };
}

export function sameWindows(previous, next) {
  if (String(previous?.folder || "") !== String(next?.folder || "")) return false;
  const left = previous?.windows || [];
  const right = next?.windows || [];
  if (left.length !== right.length) return false;
  return left.every((item, index) => (
    item.hwnd === right[index].hwnd
    && item.folder === right[index].folder
    && Boolean(item.active) === Boolean(right[index].active)
  ));
}

export function mergeBridgeView(local, body) {
  const incoming = Array.isArray(body?.windows) ? body.windows.filter((item) => item?.hwnd) : [];
  if (incoming.length) {
    const reported = typeof body?.folder === "string" ? body.folder.trim() : "";
    return { windows: incoming, folder: reported || String(local?.folder || "") };
  }
  return {
    windows: Array.isArray(local?.windows) ? local.windows : [],
    folder: String(local?.folder || ""),
  };
}

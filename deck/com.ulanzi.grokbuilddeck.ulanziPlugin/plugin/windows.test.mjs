import assert from "node:assert/strict";
import test from "node:test";
import { adoptWindows, describeWindows, mergeBridgeView, sameWindows } from "./windows.mjs";

const listed = [
  { hwnd: "1", pid: 10, title: "a.md - 260809_Ccon - Grok Build", foreground: false },
  { hwnd: "2", pid: 10, title: "Customize - 260624_AfterLife - Grok Build", foreground: true },
  { hwnd: "9", pid: 99, title: "b.md - Other - Grok Build", foreground: false },
];

test("同一进程里，前台那扇窗决定项目名和窗口号", () => {
  const described = describeWindows(listed, 10);
  const view = adoptWindows({ windows: [], folder: "" }, described);
  assert.equal(view.folder, "260624_AfterLife");
  assert.deepEqual(view.windows.map((item) => item.hwnd), ["1", "2"]);
  assert.equal(view.windows.find((item) => item.active).hwnd, "2");
});

test("前台不在 Cursor 上时，留在上一扇窗", () => {
  const described = describeWindows(listed.map((item) => ({ ...item, foreground: false })), 10);
  const previous = {
    folder: "260809_Ccon",
    windows: [
      { hwnd: "1", title: "a.md - 260809_Ccon - Grok Build", folder: "260809_Ccon", active: true },
      { hwnd: "2", title: "Customize - 260624_AfterLife - Grok Build", folder: "260624_AfterLife", active: false },
    ],
  };
  const view = adoptWindows(previous, described);
  assert.equal(view.folder, "260809_Ccon");
  assert.equal(view.windows.find((item) => item.active).hwnd, "1");
  assert.equal(sameWindows(previous, view), true);
});

test("前台换到另一扇窗时，窗口号留在原来的位置", () => {
  const previous = {
    folder: "260809_Ccon",
    windows: [
      { hwnd: "1", title: "a.md - 260809_Ccon - Grok Build", folder: "260809_Ccon", active: true },
      { hwnd: "2", title: "Customize - 260624_AfterLife - Grok Build", folder: "260624_AfterLife", active: false },
    ],
  };
  const flipped = [
    { hwnd: "2", pid: 10, title: "Customize - 260624_AfterLife - Grok Build", foreground: true },
    { hwnd: "1", pid: 10, title: "a.md - 260809_Ccon - Grok Build", foreground: false },
  ];
  const view = adoptWindows(previous, describeWindows(flipped, 10));
  assert.deepEqual(view.windows.map((item) => item.hwnd), ["1", "2"]);
  assert.equal(view.windows.findIndex((item) => item.active), 1);
});

test("桥没报窗口时，不把本地窗口列表清掉", () => {
  const local = {
    folder: "260809_Ccon",
    windows: [{ hwnd: "1", folder: "260809_Ccon", active: true }],
  };
  const kept = mergeBridgeView(local, { windows: [], folder: "" });
  assert.equal(kept.folder, "260809_Ccon");
  assert.equal(kept.windows.length, 1);
  const replaced = mergeBridgeView(local, {
    windows: [{ hwnd: "2", folder: "260624_AfterLife", active: true }],
    folder: "260624_AfterLife",
  });
  assert.equal(replaced.folder, "260624_AfterLife");
  assert.equal(replaced.windows[0].hwnd, "2");
});

import { spawn } from "node:child_process";

const SCRIPT = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class VibeForeground {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}
"@
$down = (([VibeForeground]::GetAsyncKeyState(16) -band 0x8000) -ne 0) -and (([VibeForeground]::GetAsyncKeyState(9) -band 0x8000) -ne 0)
$elapsed = 400
while ($true) {
  $name = ""
  try {
    $hwnd = [VibeForeground]::GetForegroundWindow()
    $procId = [uint32]0
    [void][VibeForeground]::GetWindowThreadProcessId($hwnd, [ref]$procId)
    if ($procId -gt 0) { $name = (Get-Process -Id $procId -ErrorAction Stop).ProcessName }
  } catch {}
  $shift = ([VibeForeground]::GetAsyncKeyState(16) -band 0x8000) -ne 0
  $tab = ([VibeForeground]::GetAsyncKeyState(9) -band 0x8000) -ne 0
  $pressed = $shift -and $tab
  if ($pressed -and -not $down -and $name -eq "Cursor") {
    [Console]::Out.WriteLine("shift-tab")
    [Console]::Out.Flush()
  }
  $down = $pressed
  $elapsed += 50
  if ($elapsed -ge 400) {
    $elapsed = 0
    [Console]::Out.WriteLine($name)
    [Console]::Out.Flush()
  }
  Start-Sleep -Milliseconds 50
}
`;

export function chordPress(wasDown, down, foreground) {
  return down === true && wasDown !== true && String(foreground ?? "").toLowerCase() === "cursor";
}

export function watchForeground(onName) {
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", SCRIPT], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) onName(line.trim());
  });
  return () => child.kill();
}

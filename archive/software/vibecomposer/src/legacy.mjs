import { execFileSync } from "node:child_process";

export function stopLegacyCcon() {
  if (process.platform !== "win32") return [];
  const script = `
$conns = Get-NetTCPConnection -LocalPort 3927 -State Listen -ErrorAction SilentlyContinue
$stopped = @()
foreach ($conn in $conns) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)"
  if ($proc.CommandLine -match 'ccon' -and $proc.CommandLine -match 'cli\\.mjs') {
    Stop-Process -Id $proc.ProcessId -Force
    $stopped += $proc.ProcessId
  }
}
$stopped -join ','
`;
  const output = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
  if (!output) return [];
  return output.split(",").map((item) => Number(item)).filter((item) => Number.isInteger(item));
}

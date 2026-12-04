param(
  [Parameter(Mandatory = $true)][int]$CursorPid
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class CcdeckFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@
$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$modeNames = @("Agent", "Ask", "Plan", "Debug", "Multitask", "Chat")
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$last = ""
$script:chipEl = $null
$script:modelEl = $null
$script:watchHwnd = [IntPtr]::Zero
$script:nextScan = [datetime]::MinValue

function Get-ForegroundHwnd {
  $hwnd = [CcdeckFg]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { return $null }
  $procId = [uint32]0
  [void][CcdeckFg]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  if ([int]$procId -ne $CursorPid) { return $null }
  return $hwnd
}

function Read-Cached {
  if (-not $script:chipEl -or -not $script:modelEl) { return $null }
  $rect = $script:chipEl.Current.BoundingRectangle
  if ($rect.Width -lt 1) { return $null }
  $mode = [string]$script:chipEl.Current.Name
  if ($modeNames -notcontains $mode) { return $null }
  $model = ([string]$script:modelEl.Current.Name).Trim()
  if (-not $model) { return $null }
  return @{ mode = $mode; model = $model }
}

function Test-Chip($el) {
  $name = [string]$el.Current.Name
  if ($modeNames -notcontains $name) { return $null }
  $rect = $el.Current.BoundingRectangle
  if ($rect.Width -lt 1 -or $rect.Width -gt 160 -or $rect.Height -gt 40) { return $null }
  $parent = $walker.GetParent($el)
  if (-not $parent) { return $null }
  $texts = @()
  $kid = $walker.GetFirstChild($parent)
  while ($kid) {
    if ($kid.Current.ControlType.ProgrammaticName -eq "ControlType.Text") { $texts += $kid }
    $kid = $walker.GetNextSibling($kid)
  }
  if ($texts.Count -ne 3) { return $null }
  if ([string]$texts[1].Current.Name -ne $name) { return $null }
  return @{ el = $texts[1]; rect = $texts[1].Current.BoundingRectangle }
}

function Find-Chip($hwnd) {
  $win = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if (-not $win) { return $null }
  $boxes = @()
  $chips = @()
  $stack = New-Object System.Collections.ArrayList
  $child = $walker.GetFirstChild($win)
  if ($child) { [void]$stack.Add($child) }
  while ($stack.Count -gt 0) {
    $node = $stack[$stack.Count - 1]
    $stack.RemoveAt($stack.Count - 1)
    $next = $walker.GetNextSibling($node)
    if ($next) { [void]$stack.Add($next) }
    $down = $walker.GetFirstChild($node)
    if ($down) { [void]$stack.Add($down) }
    $type = $node.Current.ControlType.ProgrammaticName
    if ($type -eq "ControlType.ComboBox") {
      $br = $node.Current.BoundingRectangle
      if ($br.Width -ge 1) { $boxes += @{ el = $node; rect = $br } }
    } elseif ($type -eq "ControlType.Text") {
      $hit = Test-Chip $node
      if ($hit) { $chips += $hit }
    }
  }
  $chosen = $null
  foreach ($chip in $chips) {
    $best = 99999
    $modelEl = $null
    foreach ($box in $boxes) {
      $br = $box.rect
      if ([Math]::Abs($br.Y - $chip.rect.Y) -gt 24) { continue }
      if ($br.X -lt $chip.rect.X) { continue }
      $dx = $br.X - $chip.rect.X
      if ($dx -ge $best -or $dx -gt 220) { continue }
      $best = $dx
      $modelEl = $box.el
    }
    if (-not $modelEl) { continue }
    if (-not $chosen -or $best -lt $chosen.distance) {
      $chosen = @{ chip = $chip.el; model = $modelEl; distance = $best }
    }
  }
  return $chosen
}

while ($true) {
  try {
    $hwnd = Get-ForegroundHwnd
    if ($hwnd) {
      $found = $null
      $same = $hwnd -eq $script:watchHwnd
      if (-not $same) { $script:nextScan = [datetime]::MinValue }
      if ($same) {
        try { $found = Read-Cached } catch { $found = $null }
      }
      if (-not $found -and [datetime]::UtcNow -ge $script:nextScan) {
        $picked = Find-Chip $hwnd
        if ($picked) {
          $script:chipEl = $picked.chip
          $script:modelEl = $picked.model
          $script:watchHwnd = $hwnd
          $script:nextScan = [datetime]::MinValue
          try { $found = Read-Cached } catch { $found = $null }
        } else {
          $script:chipEl = $null
          $script:modelEl = $null
          $script:watchHwnd = $hwnd
          $script:nextScan = [datetime]::UtcNow.AddSeconds(5)
        }
      }
      if ($found) {
        $line = "$($found.mode)`t$($found.model)"
        if ($line -ne $last) {
          $last = $line
          Write-Output $line
          [Console]::Out.Flush()
        }
      }
    }
  } catch {
    $script:chipEl = $null
    $script:modelEl = $null
    $script:watchHwnd = [IntPtr]::Zero
    $script:nextScan = [datetime]::UtcNow.AddSeconds(5)
  }
  Start-Sleep -Milliseconds 1000
}

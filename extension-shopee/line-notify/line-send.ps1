# ส่งข้อความเข้าแชท LINE (โปรแกรม LINE บนคอม) — เปิดแชทกลุ่มแยกเป็นหน้าต่างของมันเองค้างไว้ (ดับเบิลคลิกแชท)
# ใช้: powershell -ExecutionPolicy Bypass -File line-send.ps1 -Title "ชื่อกลุ่ม" -File msg.txt
param([Parameter(Mandatory)][string]$Title, [Parameter(Mandatory)][string]$File)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  public struct RECT { public int L, T, R, B; }
}
"@
$lineIds = @(Get-Process -Name LINE -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
if (-not $lineIds) { Write-Output 'ERR: ไม่ได้เปิดโปรแกรม LINE'; exit 2 }
$script:hit = [IntPtr]::Zero
[W]::EnumWindows({ param($h, $l)
  if (-not [W]::IsWindowVisible($h) -and -not [W]::IsIconic($h)) { return $true }
  $sb = New-Object System.Text.StringBuilder 256; [void][W]::GetWindowText($h, $sb, 256)
  $p = 0; [void][W]::GetWindowThreadProcessId($h, [ref]$p)
  if ($lineIds -contains [int]$p -and $sb.ToString().Trim() -eq $Title) { $script:hit = $h; return $false }
  return $true }, [IntPtr]::Zero) | Out-Null
if ($script:hit -eq [IntPtr]::Zero) { Write-Output "ERR: ไม่เจอหน้าต่างแชท '$Title' (ดับเบิลคลิกแชทกลุ่มใน LINE ให้เปิดเป็นหน้าต่างแยกค้างไว้)"; exit 3 }
$h = $script:hit
$msg = [IO.File]::ReadAllText($File, [Text.Encoding]::UTF8).Trim()
if (-not $msg) { exit 0 }
$prev = [W]::GetForegroundWindow()
if ([W]::IsIconic($h)) { [void][W]::ShowWindow($h, 9) }
[W]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [W]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)   # กด Alt หลอกให้ Windows ยอมสลับหน้าต่าง
[void][W]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 600
if ([W]::GetForegroundWindow() -ne $h) { Write-Output 'ERR: สลับไปหน้าต่าง LINE ไม่ได้ (จอล็อกอยู่?)'; exit 4 }
# คลิกช่องพิมพ์ (ด้านล่างของหน้าต่าง) แล้ววางข้อความ + Enter
$r = New-Object W+RECT; [void][W]::GetWindowRect($h, [ref]$r)
[void][W]::SetCursorPos([int](($r.L + $r.R) / 2), $r.B - 45)
[W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 300
$old = $null; try { $old = Get-Clipboard -Raw } catch {}
Set-Clipboard -Value $msg
[System.Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 400
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}'); Start-Sleep -Milliseconds 400
if ($old) { try { Set-Clipboard -Value $old } catch {} }
[void][W]::ShowWindow($h, 6)   # ย่อแชทกลับ (ยังเป็นหน้าต่างแยกอยู่)
if ($prev -ne [IntPtr]::Zero -and $prev -ne $h) { [void][W]::SetForegroundWindow($prev) }
Write-Output 'OK'

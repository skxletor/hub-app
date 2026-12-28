# Prints one line whenever the window in front changes: its app, title and place on the screen.
# It stops by itself if Hub closes. Started by blocker.js, only while a timer runs.
param([int]$HubId)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class HubFront {
    [StructLayout(LayoutKind.Sequential)] public struct Box { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr window, StringBuilder text, int max);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr window, int what, out Box box, int size);
    public static string Title(IntPtr window) { var t = new StringBuilder(1024); GetWindowTextW(window, t, 1024); return t.ToString(); }
    public static uint Owner(IntPtr window) { uint id; GetWindowThreadProcessId(window, out id); return id; }
    // 9 = where the window really is, in real pixels, without its shadow
    public static int[] Place(IntPtr window) { Box b; if (DwmGetWindowAttribute(window, 9, out b, 16) != 0) return new int[] { 0, 0, 0, 0 }; return new int[] { b.Left, b.Top, b.Right - b.Left, b.Bottom - b.Top }; }
}
'@
$last = ''
$turn = 0
while ($true) {
    $turn++
    if ($turn % 10 -eq 0 -and -not (Get-Process -Id $HubId -ErrorAction SilentlyContinue)) { exit }
    $window = [HubFront]::GetForegroundWindow()
    if ($window -ne [IntPtr]::Zero) {
        $id = [HubFront]::Owner($window)
        $app = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName
        $place = [HubFront]::Place($window)
        $now = ConvertTo-Json -Compress ([ordered]@{ app = [string]$app; id = [int]$id; title = [HubFront]::Title($window); x = $place[0]; y = $place[1]; width = $place[2]; height = $place[3] })
        if ($now -ne $last) { [Console]::Out.WriteLine($now); [Console]::Out.Flush(); $last = $now }
    }
    Start-Sleep -Milliseconds 400
}

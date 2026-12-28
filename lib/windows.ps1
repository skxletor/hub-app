# Prints one line whenever the open windows change: each one's app, title, place on
# the screen, and which is on top of which. It stops by itself if Hub closes.
# Started by blocker.js, only while a timer runs.
# Hub can ask it to close a window (like its X button), tuck it away, bring it back, pause its video, or mute its app, by leaving a note in the file $Orders.
param([int]$HubId, [string]$Orders)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
# Windows' built-in PowerShell only knows older C#, so keep this simple.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
// Windows' volume mixer. The empty V... lines are parts of it Hub doesn't use, which still have to be counted.
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MixerStart { }
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMixer { [PreserveSig] int EnumAudioEndpoints(int flow, int state, out ISpeakers all); }
[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISpeakers { [PreserveSig] int GetCount(out uint count); [PreserveSig] int Item(uint n, out ISpeaker one); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISpeaker { [PreserveSig] int Activate(ref Guid what, int how, IntPtr more, [MarshalAs(UnmanagedType.IUnknown)] out object got); }
[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISounds { [PreserveSig] int V1(); [PreserveSig] int V2(); [PreserveSig] int GetSessionEnumerator(out ISoundList all); }
[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISoundList { [PreserveSig] int GetCount(out int count); [PreserveSig] int GetSession(int n, [MarshalAs(UnmanagedType.IUnknown)] out object one); }
[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISound { [PreserveSig] int V1(); [PreserveSig] int V2(); [PreserveSig] int V3(); [PreserveSig] int V4(); [PreserveSig] int V5(); [PreserveSig] int V6(); [PreserveSig] int V7(); [PreserveSig] int V8(); [PreserveSig] int V9(); [PreserveSig] int V10(); [PreserveSig] int V11(); [PreserveSig] int GetProcessId(out uint process); }
[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IVolume { [PreserveSig] int V1(); [PreserveSig] int V2(); [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool on, ref Guid who); [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool on); }

public static class HubWindows {
    [StructLayout(LayoutKind.Sequential)] public struct Box { public int Left, Top, Right, Bottom; }
    public delegate bool Each(IntPtr window, IntPtr extra);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr extra);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr window, int what);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr window, StringBuilder text, int max);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int GetBox(IntPtr window, int what, out Box box, int size);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int GetNumber(IntPtr window, int what, out int value, int size);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int how);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr a, IntPtr b);
    public static void Close(long window) { PostMessageW(new IntPtr(window), 0x0010, IntPtr.Zero, IntPtr.Zero); }     // the same as clicking its X
    public static void Tuck(long window) { ShowWindowAsync(new IntPtr(window), 7); }      // minimized, without jumping to another window
    public static void Bring(long window) { ShowWindowAsync(new IntPtr(window), 9); }     // back how it was
    public static string TitleOf(long window) { StringBuilder t = new StringBuilder(1024); GetWindowTextW(new IntPtr(window), t, 1024); return t.ToString(); }
    static HashSet<string> muted = new HashSet<string>();       // apps Hub muted, so it knows which to turn back on
    static HashSet<string> leave = new HashSet<string>();       // apps that were already muted by you
    // Goes through everything that's in the volume mixer for one app, on every speaker and headset.
    static bool SetApp(string app, bool on, bool look) {
        bool was = false; Guid none = Guid.Empty; Guid sounds = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
        ISpeakers speakers; uint many;
        if (((IMixer)(new MixerStart())).EnumAudioEndpoints(0, 1, out speakers) != 0 || speakers.GetCount(out many) != 0) throw new Exception("no speakers");
        for (uint i = 0; i < many; i++) {
            ISpeaker speaker; object got; ISoundList list; int count;
            if (speakers.Item(i, out speaker) != 0 || speaker.Activate(ref sounds, 23, IntPtr.Zero, out got) != 0) continue;
            if (((ISounds)got).GetSessionEnumerator(out list) != 0 || list.GetCount(out count) != 0) continue;
            for (int n = 0; n < count; n++) {
                object one; uint id;
                if (list.GetSession(n, out one) != 0) continue;
                ((ISound)one).GetProcessId(out id);
                if (id == 0 || !String.Equals(App(id), app, StringComparison.OrdinalIgnoreCase)) continue;
                bool now; ((IVolume)one).GetMute(out now);
                if (now) was = true;
                if (!look && now != on) ((IVolume)one).SetMute(on, ref none);
            }
        }
        return was;
    }
    public static void Mute(long window) {
        uint id; GetWindowThreadProcessId(new IntPtr(window), out id);
        string app = App(id);
        if (app == "" || leave.Contains(app)) return;
        if (!muted.Contains(app)) { if (SetApp(app, true, true)) { leave.Add(app); return; } muted.Add(app); }
        SetApp(app, true, false);
    }
    // Turns the sound back on for every app Hub muted, or one by name.
    public static void Sound(string app) {
        if (app != "") muted.Add(app);
        foreach (string a in new List<string>(muted)) SetApp(a, false, false);
        muted.Clear(); leave.Clear();
    }
    static Dictionary<uint, string> names = new Dictionary<uint, string>();
    static int turns = 0;

    static string App(uint id) {
        string name;
        if (names.TryGetValue(id, out name)) return name;
        try { using (Process p = Process.GetProcessById((int)id)) { name = p.ProcessName; } } catch { name = ""; }
        names[id] = name;
        return name;
    }
    static void Text(StringBuilder to, string s) {
        to.Append('"');
        foreach (char c in s) {
            if (c == '"' || c == '\\') to.Append('\\').Append(c);
            else if (c < 32 || (c >= 0xD800 && c <= 0xDFFF)) to.Append("\\u").Append(((int)c).ToString("x4"));
            else to.Append(c);
        }
        to.Append('"');
    }
    // Every window you could see, from the top one down.
    public static string List() {
        if (++turns % 200 == 0) names.Clear();
        IntPtr front = GetForegroundWindow();
        StringBuilder all = new StringBuilder("[");
        int count = 0;
        EnumWindows(delegate(IntPtr w, IntPtr extra) {
            Box b; int cloaked;
            if (!IsWindowVisible(w) || IsIconic(w)) return true;
            if (GetNumber(w, 14, out cloaked, 4) == 0 && cloaked != 0) return true;     // on another desktop, or asleep
            if (GetBox(w, 9, out b, 16) != 0 || b.Right - b.Left < 2 || b.Bottom - b.Top < 2) return true;     // real pixels, without the shadow
            uint id; GetWindowThreadProcessId(w, out id);
            StringBuilder title = new StringBuilder(1024); GetWindowTextW(w, title, 1024);
            int style = GetWindowLongW(w, -20);
            // Click-through overlays, little tool windows, and ones that can't be clicked into aren't really "in the way".
            bool ghost = (style & (0x20 | 0x80 | 0x08000000)) != 0 || title.Length == 0;
            if (count++ > 0) all.Append(',');
            all.Append("{\"id\":").Append(w.ToInt64()).Append(",\"app\":"); Text(all, App(id));
            all.Append(",\"title\":"); Text(all, title.ToString());
            all.Append(",\"x\":").Append(b.Left).Append(",\"y\":").Append(b.Top).Append(",\"width\":").Append(b.Right - b.Left).Append(",\"height\":").Append(b.Bottom - b.Top);
            all.Append(",\"front\":").Append(w == front ? "true" : "false").Append(",\"ghost\":").Append(ghost ? "true" : "false").Append('}');
            return count < 200;
        }, IntPtr.Zero);
        return all.Append(']').ToString();
    }
}
'@
# Pausing uses the same list as Windows' own volume popup, so it can stop one video and
# leave music in another app alone. It pauses only what has the same name as the window.
$script:media = $null
$script:wait = $null
function Wait-For($work, $kind) {
    $task = $script:wait.MakeGenericMethod($kind).Invoke($null, @($work))
    if (-not $task.Wait(1500)) { throw 'Windows took too long' }
    $task.Result
}
function Stop-Video([long]$window) {
    if (-not $script:media) {
        Add-Type -AssemblyName System.Runtime.WindowsRuntime
        $script:wait = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
        $script:about = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
        $manager = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
        $script:media = Wait-For ($manager::RequestAsync()) $manager
    }
    $title = [HubWindows]::TitleOf($window) -replace '\s+', ' '
    foreach ($s in $script:media.GetSessions()) {
        if ("$($s.GetPlaybackInfo().PlaybackStatus)" -ne 'Playing') { continue }
        $name = ("$((Wait-For ($s.TryGetMediaPropertiesAsync()) $script:about).Title)" -replace '\s+', ' ').Trim()
        if ($name -and $title.IndexOf($name, [StringComparison]::OrdinalIgnoreCase) -ge 0) { [void](Wait-For ($s.TryPauseAsync()) ([bool])) }
    }
}
$told = $false
function Say-Problem([string]$what) { if (-not $script:told) { $script:told = $true; [Console]::Out.WriteLine((ConvertTo-Json -Compress @{ problem = $what })); [Console]::Out.Flush() } }
function Leave-Now {
    try { [HubWindows]::Sound('') } catch { }
    if ($Orders) { Remove-Item -LiteralPath ([IO.Path]::GetDirectoryName($Orders)) -Recurse -Force -ErrorAction SilentlyContinue }
    exit
}
$last = ''
$turn = 0
while ($true) {
    $turn++
    if ($turn % 20 -eq 0 -and -not (Get-Process -Id $HubId -ErrorAction SilentlyContinue)) { Leave-Now }
    if ($Orders -and [IO.File]::Exists($Orders)) {
        try {
            $lines = [IO.File]::ReadAllLines($Orders)
            [IO.File]::Delete($Orders)
            foreach ($line in $lines) {
                if ($line -match '^close (\d+)$') { [HubWindows]::Close([long]$Matches[1]) }
                elseif ($line -match '^tuck (\d+)$') { [HubWindows]::Tuck([long]$Matches[1]) }
                elseif ($line -match '^bring (\d+)$') { [HubWindows]::Bring([long]$Matches[1]) }
                elseif ($line -match '^pause (\d+)$') {
                    try { Stop-Video ([long]$Matches[1]) }
                    catch { Say-Problem "Couldn't pause a covered video: $($_.Exception.Message)" }
                }
                elseif ($line -match '^mute (\d+)$') { try { [HubWindows]::Mute([long]$Matches[1]) } catch { Say-Problem "Couldn't mute a covered site: $($_.Exception.Message)" } }
                elseif ($line -match '^sound ?([\w.-]*)$') { try { [HubWindows]::Sound($Matches[1]) } catch { Say-Problem "Couldn't turn the sound back on: $($_.Exception.Message)" } }
                elseif ($line -eq 'quit') { Leave-Now }
            }
        } catch { }     # Hub is still writing it, so look again next time
    }
    $now = [HubWindows]::List()
    if ($now -cne $last) { [Console]::Out.WriteLine($now); [Console]::Out.Flush(); $last = $now }
    Start-Sleep -Milliseconds 250
}

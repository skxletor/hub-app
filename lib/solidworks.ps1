# Asks SolidWorks to save STEP copies of parts and assemblies.
# It never touches a SolidWorks window you already have open: if there is one,
# it stops right away. A hidden SolidWorks with nothing open in it is fine to use.
# The original files are opened read-only and never saved.
param([Parameter(Mandatory = $true)][string]$JobFile)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
function Say([string]$text) { [Console]::Out.WriteLine(($text -replace '[\r\n]+', ' ')); [Console]::Out.Flush() }

# PowerShell normally looks up a program's list of commands before using any.
# SolidWorks doesn't hand that list over ("Element not found"), so every command
# fails. This small helper skips the list and calls each command by name instead.
# It keeps hold of SolidWorks itself, so PowerShell never touches it directly.
# (Written for the older C# that comes with Windows.)
Add-Type -TypeDefinition @'
using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;

public static class HubSolid {
    static object sw;
    public static string Why = "";
    public static int Code = 0;

    static object Use(object on, string name, BindingFlags how, object[] with, int answers) {
        ParameterModifier[] mods = null;
        if (answers > 0) {      // the last few blanks are ones SolidWorks writes in
            ParameterModifier m = new ParameterModifier(with.Length);
            for (int i = with.Length - answers; i < with.Length; i++) m[i] = true;
            mods = new ParameterModifier[] { m };
        }
        for (int tries = 0; ; tries++) {
            try { return on.GetType().InvokeMember(name, how, null, on, with, mods, null, null); }
            catch (Exception e) {
                Exception real = e is TargetInvocationException && e.InnerException != null ? e.InnerException : e;
                COMException c = real as COMException;
                // "Busy, call back later": the command wasn't run, so asking again is safe.
                bool busy = c != null && (c.ErrorCode == unchecked((int)0x80010001) || c.ErrorCode == unchecked((int)0x8001010A));
                if (!busy || tries >= 60) throw new Exception(name + ": " + real.Message);
                Thread.Sleep(1000);
            }
        }
    }
    static object Do(object on, string name, params object[] with) { return Use(on, name, BindingFlags.InvokeMethod, with, 0); }
    static object Get(object on, string name) { return Use(on, name, BindingFlags.GetProperty, new object[0], 0); }
    static void Set(object on, string name, object value) { Use(on, name, BindingFlags.SetProperty, new object[] { value }, 0); }
    static void Note(Exception e) { Why = (Why + " " + e.Message).Trim(); }

    public static void Start(Type kind) {
        if (kind == null) throw new Exception("SolidWorks isn't registered on this PC");
        sw = Activator.CreateInstance(kind);
    }
    public static int OpenFiles() { return Convert.ToInt32(Do(sw, "GetDocumentCount")); }
    public static void Hide() { Set(sw, "Visible", false); Set(sw, "UserControl", false); }
    public static void Keep() { Set(sw, "UserControl", true); }
    public static string Version() { return Convert.ToString(Do(sw, "RevisionNumber")); }
    public static bool Ready() { return Convert.ToBoolean(Get(sw, "StartupProcessCompleted")); }
    public static void Exit() { Do(sw, "ExitApp"); }
    public static void Release() { if (sw != null && Marshal.IsComObject(sw)) Marshal.FinalReleaseComObject(sw); sw = null; }

    static object Open(string file, int kind) {
        object doc = null;
        // Way 1: a form with the options filled in.
        try {
            object form = Do(sw, "GetOpenDocSpec", file);
            Set(form, "DocumentType", kind);
            Set(form, "ReadOnly", true);
            Set(form, "Silent", true);
            doc = Do(sw, "OpenDoc7", form);
            try { Code = Convert.ToInt32(Get(form, "Error")); } catch (Exception) { }
        } catch (Exception e) { Note(e); }
        if (doc != null) return doc;
        // Way 2: the older command. Options: 1 (no pop-ups) + 2 (read-only).
        try {
            object[] with = new object[] { file, kind, 3, "", 0, 0 };
            doc = Use(sw, "OpenDoc6", BindingFlags.InvokeMethod, with, 2);
            if (Convert.ToInt32(with[4]) != 0) Code = Convert.ToInt32(with[4]);
        } catch (Exception e) { Note(e); }
        return doc;
    }

    // Returns "" when the copy was made, or the step that went wrong.
    public static string Convert3D(string file, int kind, string copy) {
        Why = ""; Code = 0;
        object doc = Open(file, kind);
        if (doc == null) return "open";
        Why = ""; Code = 0;
        try {
            // Options: 1 (no pop-ups) + 2 (save a copy, leave the original alone).
            try { Code = Convert.ToInt32(Do(doc, "SaveAs3", copy, 0, 3)); } catch (Exception e) { Note(e); }
            if (!System.IO.File.Exists(copy)) {
                try {
                    object[] with = new object[] { copy, 0, 3, 0, 0 };
                    Use(doc, "SaveAs4", BindingFlags.InvokeMethod, with, 2);
                    if (Convert.ToInt32(with[3]) != 0) Code = Convert.ToInt32(with[3]);
                } catch (Exception e) { Note(e); }
            }
        } finally {
            try { Do(sw, "CloseDoc", Convert.ToString(Do(doc, "GetTitle"))); } catch (Exception) { }
            if (Marshal.IsComObject(doc)) Marshal.ReleaseComObject(doc);
        }
        return System.IO.File.Exists(copy) ? "" : "save";
    }
}
'@

$jobs = @(Get-Content -LiteralPath $JobFile -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ })
$running = @(Get-Process -Name SLDWORKS -ErrorAction SilentlyContinue)
foreach ($p in $running) { if ([long]$p.MainWindowHandle -ne 0) { Say 'BUSY'; exit 3 } }
$borrowed = $running.Count -gt 0
if ($borrowed) { Say 'BORROW' }
$mine = 0
$taken = $false

if (-not (Get-Command Find-SolidWorks -CommandType Function -ErrorAction SilentlyContinue)) {
    function Find-SolidWorks { [Type]::GetTypeFromProgID('SldWorks.Application') }
}
try { [HubSolid]::Start((Find-SolidWorks)) } catch { Say "NOSTART $($_.Exception.Message)"; exit 4 }
try {
    if ($borrowed) {
        # Somebody else's hidden SolidWorks: leave it alone if it has files open,
        # or if it won't say.
        try { $docs = [HubSolid]::OpenFiles() } catch { Say "STUCK $($_.Exception.Message)"; exit 3 }
        if ($docs -gt 0) { Say 'BUSY'; exit 3 }
    } else {
        $new = Get-Process -Name SLDWORKS -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($new) { $mine = $new.Id; Say "PID $mine" }
    }
    try { [HubSolid]::Hide() } catch { Say "NOTE $($_.Exception.Message)" }
    try { Say "INFO SolidWorks $([HubSolid]::Version())" } catch { Say "NOTE $($_.Exception.Message)" }
    for ($n = 0; $n -lt 180; $n++) {
        try { if ([HubSolid]::Ready()) { break } } catch { Say "NOTE $($_.Exception.Message)"; break }
        Start-Sleep -Seconds 1
    }
    for ($i = 0; $i -lt $jobs.Count; $i++) {
        $job = $jobs[$i]
        Say "START $i"
        try {
            # 1 = part, 2 = assembly
            $bad = [HubSolid]::Convert3D([string]$job.in, [int]$job.type, [string]$job.out)
            if ($bad) { Say "FAIL $i $bad $([HubSolid]::Code) $([HubSolid]::Why)" } else { Say "OK $i" }
        } catch { Say "FAIL $i error $($_.Exception.Message)" }
        # If that file crashed SolidWorks, stop here. Hub starts a new one for the rest.
        if ($mine -and -not (Get-Process -Id $mine -ErrorAction SilentlyContinue)) { $mine = 0; Say 'NOTE it closed by itself'; exit 5 }
    }
    if ($mine) {
        # Our files are all closed. If something is open in a window anyway, you
        # opened it while this was running, so leave SolidWorks to you.
        $now = Get-Process -Id $mine -ErrorAction SilentlyContinue
        if ($now -and [long]$now.MainWindowHandle -ne 0) {
            try { $taken = [HubSolid]::OpenFiles() -gt 0 } catch { }
            if ($taken) { Say 'TAKEN'; $mine = 0; try { [HubSolid]::Keep() } catch { } }
        }
    }
    Say 'DONE'
} finally {
    if (-not $borrowed -and -not $taken) { try { [HubSolid]::Exit() } catch { } }
    try { [HubSolid]::Release() } catch { }
    if ($mine) {
        # SolidWorks sometimes says goodbye but keeps running unseen. Don't leave it behind.
        for ($n = 0; $n -lt 20; $n++) {
            if (-not (Get-Process -Id $mine -ErrorAction SilentlyContinue)) { $mine = 0; break }
            Start-Sleep -Seconds 1
        }
        if ($mine) {
            $left = Get-Process -Id $mine -ErrorAction SilentlyContinue
            if ($left -and [long]$left.MainWindowHandle -eq 0) { Stop-Process -Id $mine -Force -ErrorAction SilentlyContinue }
        }
    }
}

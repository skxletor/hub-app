# Pretends to be SolidWorks, so the real script can be tested without it.
param([string]$JobFile)
$global:mode = $env:FAKE_SW
$env:FAKE_EXITED = ''; $env:FAKE_STARTED = ''
function global:Get-Process { param($Name, $Id, $ErrorAction)
    if ($Id) { if ($env:FAKE_STARTED -and ($global:mode -eq 'lingers' -or -not $env:FAKE_EXITED)) { [pscustomobject]@{ Id = $Id; MainWindowHandle = 0 } }; return }
    if ($global:mode -eq 'open') { [pscustomobject]@{ Id = 999999; MainWindowHandle = 1234 } }
    elseif ($global:mode -like 'ghost*' -or $env:FAKE_STARTED) { [pscustomobject]@{ Id = 999999; MainWindowHandle = 0 } } }
function global:Stop-Process { param($Id, [switch]$Force, $ErrorAction) [IO.File]::AppendAllText($env:FAKE_LOG, "stopped $Id`n") }
function global:Start-Sleep { param($Seconds) if ($Seconds -gt 5) { Microsoft.PowerShell.Utility\Start-Sleep $Seconds } }
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Threading; using System.Runtime.InteropServices;
public class FakeSpec { public string FileName { get; set; } public int DocumentType { get; set; } public bool ReadOnly { get; set; } public bool Silent { get; set; } public int Error { get; set; } }
public class FakeDoc {
    public string F;
    public string GetTitle() { return Path.GetFileName(F); }
    public int SaveAs3(string to, int v, int o) { if (o != 3) throw new Exception("options"); if (!F.Contains("nosave")) File.Copy(Environment.GetEnvironmentVariable("FAKE_STEP"), to); return 0; }
    public bool SaveAs4(string to, int v, int o, ref int e, ref int w) { e = 256; return false; }
}
public class FakeApp {
    static string M { get { return Environment.GetEnvironmentVariable("FAKE_SW") ?? ""; } }
    static void Log(string s) { File.AppendAllText(Environment.GetEnvironmentVariable("FAKE_LOG"), s + "\n"); }
    int calls = 0;
    public FakeApp() { if (M == "broken") throw new Exception("Class not registered"); Environment.SetEnvironmentVariable("FAKE_STARTED", "1"); if (M == "ghosthang") Thread.Sleep(60000); Visible = true; UserControl = true; }
    public bool Visible { get; set; } public bool UserControl { get; set; } public bool StartupProcessCompleted { get { return true; } }
    public int GetDocumentCount() { if (M == "ghostmute") throw new COMException("Element not found", unchecked((int)0x8002802B)); return M == "ghostdocs" ? 2 : 0; }
    public string RevisionNumber() { if (M == "busy" && calls++ < 2) throw new COMException("Call was rejected by callee", unchecked((int)0x80010001)); return "34.1.0"; }
    public void ExitApp() { Environment.SetEnvironmentVariable("FAKE_EXITED", "1"); Log("exit visible=" + Visible); }
    public void CloseDoc(string t) { Log("close " + t); }
    public FakeSpec GetOpenDocSpec(string f) { if (M == "oldway" || M == "noway") throw new COMException("Element not found", unchecked((int)0x8002802B)); return new FakeSpec { FileName = f }; }
    public FakeDoc OpenDoc7(FakeSpec s) { if (!s.ReadOnly || !s.Silent) throw new Exception("must be read-only and silent"); int e = 0; FakeDoc d = Really(s.FileName, s.DocumentType, 3, ref e); s.Error = e; return d; }
    public FakeDoc OpenDoc6(string f, int t, int o, string c, ref int e, ref int w) { if (M == "noway") throw new COMException("Type mismatch", unchecked((int)0x80020005)); return Really(f, t, o, ref e); }
    FakeDoc Really(string f, int t, int o, ref int e) {
        Log("open type=" + t + " options=" + o + " " + f);
        if (f.Contains("newer")) { e = 8192; return null; }
        if (f.Contains("broken")) { e = 1; return null; }
        if (f.Contains("hang.")) Thread.Sleep(60000);
        return new FakeDoc { F = f };
    }
}
'@
function global:Find-SolidWorks { [FakeApp] }
& $env:REAL_SCRIPT $JobFile
exit $LASTEXITCODE

# Asks SolidWorks to save STEP copies of parts and assemblies.
# It never touches a SolidWorks window you already have open: if one is running,
# it stops right away. The original files are opened read-only and never saved.
param([Parameter(Mandatory = $true)][string]$JobFile)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
function Say([string]$text) { [Console]::Out.WriteLine(($text -replace '[\r\n]+', ' ')); [Console]::Out.Flush() }

$jobs = @(Get-Content -LiteralPath $JobFile -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ })
if (Get-Process -Name SLDWORKS -ErrorAction SilentlyContinue) { Say 'BUSY'; exit 3 }

$sw = $null
try { $sw = New-Object -ComObject SldWorks.Application } catch { Say "NOSTART $($_.Exception.Message)"; exit 4 }
try {
    $mine = Get-Process -Name SLDWORKS -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($mine) { Say "PID $($mine.Id)" }
    try { $sw.Visible = $false; $sw.UserControl = $false } catch { }
    for ($n = 0; $n -lt 180; $n++) {
        try { if ($sw.StartupProcessCompleted) { break } } catch { }
        Start-Sleep -Seconds 1
    }
    for ($i = 0; $i -lt $jobs.Count; $i++) {
        $job = $jobs[$i]
        Say "START $i"
        try {
            [int]$err = 0; [int]$warn = 0
            # 1 = part, 2 = assembly. Options 1 (no pop-ups) + 2 (read-only).
            $doc = $sw.OpenDoc6([string]$job.in, [int]$job.type, 3, '', [ref]$err, [ref]$warn)
            if ($null -eq $doc) { Say "FAIL $i open $err"; continue }
            $why = ''
            # Options 1 (no pop-ups) + 2 (save a copy, leave the original alone).
            try { [void]$doc.SaveAs3([string]$job.out, 0, 3) } catch { $why = $_.Exception.Message }
            if (-not (Test-Path -LiteralPath $job.out)) {
                try { [void]$doc.SaveAs4([string]$job.out, 0, 3, [ref]$err, [ref]$warn) } catch { $why = $_.Exception.Message }
            }
            try { $sw.CloseDoc($doc.GetTitle()) } catch { }
            if (Test-Path -LiteralPath $job.out) { Say "OK $i" } else { Say "FAIL $i save $err $why" }
        } catch { Say "FAIL $i error $($_.Exception.Message)" }
    }
    Say 'DONE'
} finally {
    try { $sw.ExitApp() } catch { }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($sw) } catch { }
}

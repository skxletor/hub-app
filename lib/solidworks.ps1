# Asks SolidWorks to save STEP copies of parts and assemblies.
# It never touches a SolidWorks window you already have open: if there is one,
# it stops right away. A hidden SolidWorks with nothing open in it is fine to use. The original files are opened read-only and never saved.
param([Parameter(Mandatory = $true)][string]$JobFile)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
function Say([string]$text) { [Console]::Out.WriteLine(($text -replace '[\r\n]+', ' ')); [Console]::Out.Flush() }

$jobs = @(Get-Content -LiteralPath $JobFile -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ })
$running = @(Get-Process -Name SLDWORKS -ErrorAction SilentlyContinue)
foreach ($p in $running) { if ([long]$p.MainWindowHandle -ne 0) { Say 'BUSY'; exit 3 } }
$borrowed = $running.Count -gt 0
if ($borrowed) { Say 'BORROW' }
$mine = 0

$sw = $null
try { $sw = New-Object -ComObject SldWorks.Application } catch { Say "NOSTART $($_.Exception.Message)"; exit 4 }
try {
    if ($borrowed) {
        # Somebody else's hidden SolidWorks: leave it alone if it has files open.
        $docs = 0
        try { $docs = [int]$sw.GetDocumentCount() } catch { }
        if ($docs -gt 0) { Say 'BUSY'; exit 3 }
    } else {
        $new = Get-Process -Name SLDWORKS -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($new) { $mine = $new.Id; Say "PID $mine" }
    }
    try { $sw.Visible = $false; $sw.UserControl = $false } catch { }
    try { Say "INFO SolidWorks $($sw.RevisionNumber())" } catch { }
    for ($n = 0; $n -lt 180; $n++) {
        try { if ($sw.StartupProcessCompleted) { break } } catch { }
        Start-Sleep -Seconds 1
    }
    for ($i = 0; $i -lt $jobs.Count; $i++) {
        $job = $jobs[$i]
        Say "START $i"
        try {
            [int]$err = 0; [int]$warn = 0
            $doc = $null; $why = ''; $code = 0
            # Way 1: hand SolidWorks a form with the options filled in. This suits
            # PowerShell best, because nothing has to be passed back separately.
            try {
                $form = $sw.GetOpenDocSpec([string]$job.in)
                $form.DocumentType = [int]$job.type
                $form.ReadOnly = $true
                $form.Silent = $true
                $doc = $sw.OpenDoc7($form)
                try { $code = [int]$form.Error } catch { }
            } catch { $why = "way 1: $($_.Exception.Message)" }
            # Way 2: the older call. 1 = part, 2 = assembly. Options 1 (no pop-ups) + 2 (read-only).
            if ($null -eq $doc) {
                try {
                    $doc = $sw.OpenDoc6([string]$job.in, [int]$job.type, 3, '', [ref]$err, [ref]$warn)
                    if ($err) { $code = $err }
                } catch { $why = "$why way 2: $($_.Exception.Message)" }
            }
            if ($null -eq $doc) { Say "FAIL $i open $code $why"; continue }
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
    if (-not $borrowed) { try { $sw.ExitApp() } catch { } }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($sw) } catch { }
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

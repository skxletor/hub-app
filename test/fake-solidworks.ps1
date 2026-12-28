# Pretends to be SolidWorks, so the real script can be tested without it.
param([string]$JobFile)
$global:mode = $env:FAKE_SW
function global:Get-Process { param($Name, $ErrorAction) if ($global:mode -eq 'open' -or $global:started) { [pscustomobject]@{ Id = 999999 } } }
function global:New-Object {
    param([Parameter(Position = 0)]$TypeName, [Parameter(Position = 1)]$ArgumentList, [string]$ComObject)
    if (-not $ComObject) { return Microsoft.PowerShell.Utility\New-Object $TypeName -ArgumentList $ArgumentList }
    if ($global:mode -eq 'broken') { throw 'Class not registered' }
    $global:started = $true
    $app = [pscustomobject]@{ Visible = $true; UserControl = $true; StartupProcessCompleted = $true }
    $app | Add-Member ScriptMethod ExitApp { [IO.File]::AppendAllText($env:FAKE_LOG, "exit visible=$($this.Visible)`n") }
    $app | Add-Member ScriptMethod CloseDoc { param($t) [IO.File]::AppendAllText($env:FAKE_LOG, "close $t`n") }
    $app | Add-Member ScriptMethod OpenDoc6 {
        param($file, $type, $options, $config, $err, $warn)
        [IO.File]::AppendAllText($env:FAKE_LOG, "open type=$type options=$options $file`n")
        if ($file -match 'newer') { $err.Value = 8192; return $null }
        if ($file -match 'broken') { $err.Value = 1; return $null }
        if ($file -match 'hang') { Start-Sleep 60 }
        $doc = [pscustomobject]@{ File = $file }
        $doc | Add-Member ScriptMethod GetTitle { [IO.Path]::GetFileName($this.File) }
        $doc | Add-Member ScriptMethod SaveAs3 { param($to, $v, $o) if ($this.File -notmatch 'nosave') { Copy-Item -LiteralPath $env:FAKE_STEP $to }; 0 }
        $doc | Add-Member ScriptMethod SaveAs4 { param($to, $v, $o, $e, $w) $e.Value = 256; $false }
        return $doc
    }
    return $app
}
& $env:REAL_SCRIPT $JobFile
exit $LASTEXITCODE

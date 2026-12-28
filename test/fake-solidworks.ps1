# Pretends to be SolidWorks, so the real script can be tested without it.
param([string]$JobFile)
$global:mode = $env:FAKE_SW
$global:exited = $false
function global:Get-Process { param($Name, $Id, $ErrorAction)
    if ($Id) { if ($global:started -and ($global:mode -eq 'lingers' -or -not $global:exited)) { [pscustomobject]@{ Id = $Id; MainWindowHandle = 0 } }; return }
    if ($global:mode -eq 'open') { [pscustomobject]@{ Id = 999999; MainWindowHandle = 1234 } }
    elseif ($global:mode -like 'ghost*' -or $global:started) { [pscustomobject]@{ Id = 999999; MainWindowHandle = 0 } } }
function global:Stop-Process { param($Id, [switch]$Force, $ErrorAction) [IO.File]::AppendAllText($env:FAKE_LOG, "stopped $Id`n") }
function global:Start-Sleep { param($Seconds) if ($Seconds -gt 5) { Microsoft.PowerShell.Utility\Start-Sleep $Seconds } }
function global:New-Object {
    param([Parameter(Position = 0)]$TypeName, [Parameter(Position = 1)]$ArgumentList, [string]$ComObject)
    if (-not $ComObject) { return Microsoft.PowerShell.Utility\New-Object $TypeName -ArgumentList $ArgumentList }
    if ($global:mode -eq 'broken') { throw 'Class not registered' }
    $global:started = $true
    $app = [pscustomobject]@{ Visible = $true; UserControl = $true; StartupProcessCompleted = $true }
    if ($global:mode -eq 'ghosthang') { Microsoft.PowerShell.Utility\Start-Sleep 60 }
    $app | Add-Member ScriptMethod GetDocumentCount { if ($global:mode -eq 'ghostdocs') { 2 } else { 0 } }
    $app | Add-Member ScriptMethod ExitApp { $global:exited = $true; [IO.File]::AppendAllText($env:FAKE_LOG, "exit visible=$($this.Visible)`n") }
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

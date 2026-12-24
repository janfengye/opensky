# The release job checks real signatures. This fixture uses text files.
$ErrorActionPreference = "Stop"
$verify = Join-Path $PSScriptRoot '../scripts/verify-windows.ps1'
$fixture = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$native = 'resources\app.asar.unpacked\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node'
$koffi = Join-Path $fixture $native
$speech = 'resources\whisper\whisper-server.exe'

function Get-AuthenticodeSignature([string]$LiteralPath) {
  $kind = Get-Content -LiteralPath $LiteralPath
  $signer = [pscustomobject]@{ Subject = "Monstar Lab Pte Ltd" }
  if ($kind -eq 'Vendor') { $signer.Subject = "Microsoft Corporation" }
  $signer | Add-Member ScriptMethod GetNameInfo { $this.Subject }
  [pscustomobject]@{
    SignerCertificate = $signer
    TimeStamperCertificate = if ($kind -ne 'Untimed') { $signer }
    Status = if ($kind -eq 'Unsigned') { 'NotSigned' } else { 'Valid' }
    StatusMessage = $kind
  }
}

function Expect-Failure([string]$Pattern) {
  try {
    & $verify -Path $fixture
  } catch {
    if ($_.Exception.Message -notmatch $Pattern) { throw }
    return
  }
  throw "Verification unexpectedly passed for $Pattern"
}

# Run the launch check against the text fixture. Never start an executable.
function Test-Launch([string]$Scenario, [string]$Failure) {
  $profileLock = @{ File = $null; Path = $null; Waits = 0 }
  function Get-Process {}
  function Start-Sleep($Seconds, $Milliseconds) {
    if (!$Milliseconds -or !$profileLock.File) { return }
    if (++$profileLock.Waits -gt 20) { throw 'Profile cleanup never stopped retrying.' }
    if ($Scenario -eq 'BriefLock') { $profileLock.File.Dispose() }
  }
  function Start-Process($FilePath, $ArgumentList, [switch]$PassThru) {
    if ($Scenario -eq 'Denied') { throw 'Simulated launch failure' }
    if ($Scenario -in 'BriefLock', 'HeldLock') {
      if ($ArgumentList -notmatch '^--user-data-dir="(.+)"$') { throw 'Missing test profile.' }
      $profileLock.Path = $Matches[1]
      $network = [IO.Directory]::CreateDirectory((Join-Path $profileLock.Path 'Network'))
      $profileLock.File = [IO.File]::Open((Join-Path $network.FullName 'Trust Tokens'), 'Create', 'ReadWrite', 'None')
    }
    $mock = [pscustomobject]@{
      HasExited = $false
      MainWindowHandle = [IntPtr]1
      MainWindowTitle = if ($Scenario -eq 'NoWindow') { '' } else { 'Opensky' }
      Modules = @([pscustomobject]@{ FileName = if ($Scenario -eq 'WrongModule') { 'other' } else { $koffi } })
    }
    $mock | Add-Member ScriptMethod Refresh {}
    $mock | Add-Member ScriptMethod Kill { $this.HasExited = $true }
    $mock | Add-Member ScriptMethod WaitForExit { $this.HasExited }
    return $mock
  }
  function Get-WinEvent($ListLog, $FilterHashtable) {
    if ($ListLog) { return [pscustomobject]@{ IsEnabled = $Scenario -ne 'NoLog' } }
    if (3033 -notin $FilterHashtable.Id -or 3077 -notin $FilterHashtable.Id) { throw 'Incomplete filter' }
    if ($Scenario -eq 'Denied') {
      return [pscustomobject]@{ Id = 3033; Properties = @([pscustomobject]@{ Value = 'vk_swiftshader.dll' }) }
    }
    if ($Scenario -eq 'Block') { return [pscustomobject]@{ Id = 3077; Message = 'dxcompiler.dll' } }
    return [pscustomobject]@{ Id = 3077; Message = 'unrelated.exe' }
  }
  $savedTemp = $env:RUNNER_TEMP
  try {
    $env:RUNNER_TEMP = $fixture
    & (Join-Path $PSScriptRoot '../scripts/test-windows-launch.ps1') -Root $fixture
    if ($Scenario -eq 'BriefLock' -and ($profileLock.Waits -ne 1 -or (Test-Path -LiteralPath $profileLock.Path))) {
      throw 'Expected the temporary profile to be removed after the lock was released.'
    }
  } catch {
    if (!$Failure -or $_.Exception.Message -notmatch $Failure) { throw }
    return
  } finally {
    if ($profileLock.File) { $profileLock.File.Dispose() }
    $env:RUNNER_TEMP = $savedTemp
  }
  if ($Failure) { throw "Launch unexpectedly passed for $Scenario" }
}

try {
  [IO.Directory]::CreateDirectory((Split-Path $koffi)) | Out-Null
  [IO.Directory]::CreateDirectory((Join-Path $fixture (Split-Path $speech))) | Out-Null
  [IO.Directory]::CreateDirectory((Join-Path $fixture 'resources\llama')) | Out-Null
  [IO.Directory]::CreateDirectory((Join-Path $fixture 'resources\controls')) | Out-Null
  foreach ($name in 'Opensky.exe', 'dxcompiler.dll', 'ffmpeg.dll', 'Opensky_wer.dll',
                     'vk_swiftshader.dll', 'vulkan-1.dll', $speech,
                     'resources\whisper\whisper-server-compat.exe',
                     'resources\whisper\whisper-server-arm64.exe',
                     'resources\llama\llama-server.exe',
                     'resources\llama\llama-server-arm64.exe',
                     'resources\controls\opensky-controls.exe', $native) {
    Set-Content -LiteralPath (Join-Path $fixture $name) -Value 'Valid'
  }
  Set-Content -LiteralPath (Join-Path $fixture 'd3dcompiler_47.dll') -Value 'Vendor'
  & $verify -Path $fixture
  & $verify -Path (Join-Path $fixture 'Opensky.exe')
  Test-Launch 'Ready'
  if ($IsWindows) {
    Test-Launch 'BriefLock'
    Test-Launch 'HeldLock' 'Trust Tokens'
  }
  Test-Launch 'NoWindow' 'did not show setup'
  Test-Launch 'WrongModule' 'did not show setup'
  Test-Launch 'NoLog' 'logging is unavailable'
  Test-Launch 'Denied' 'event 3033'
  Test-Launch 'Block' 'event 3077'
  $nested = Join-Path $fixture 'resources\d3dcompiler_47.dll'
  Set-Content -LiteralPath $nested -Value 'Vendor'
  Expect-Failure 'Monstar Lab.*d3dcompiler_47'
  Remove-Item -LiteralPath $nested
  foreach ($name in $native, 'dxcompiler.dll', 'vk_swiftshader.dll') {
    $component = Join-Path $fixture $name
    foreach ($kind in 'Unsigned', 'Untimed', 'Vendor') {
      Set-Content -LiteralPath $component -Value $kind
      Expect-Failure ('Monstar Lab.*' + [regex]::Escape((Split-Path $name -Leaf)))
    }
    Set-Content -LiteralPath $component -Value 'Valid'
  }
  Remove-Item -LiteralPath (Join-Path $fixture $speech)
  Expect-Failure 'Missing Windows components.*whisper-server.exe'
  Set-Content -LiteralPath (Join-Path $fixture $speech) -Value 'Valid'
  $own = Join-Path $fixture 'resources\llama\llama-server-arm64.exe'
  Remove-Item -LiteralPath $own
  Expect-Failure 'Missing Windows components.*llama-server-arm64.exe'
  Set-Content -LiteralPath $own -Value 'Valid'
  Remove-Item -LiteralPath $koffi
  Expect-Failure 'Missing Windows components.*koffi.node'
} finally {
  if (Test-Path -LiteralPath $fixture) { Remove-Item -LiteralPath $fixture -Recurse -Force }
}

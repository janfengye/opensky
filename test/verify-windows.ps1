# The release job checks real signatures. This fixture uses text files.
$ErrorActionPreference = "Stop"
$verify = Join-Path $PSScriptRoot '../scripts/verify-windows.ps1'
$fixture = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$native = 'resources\app.asar.unpacked\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node'
$koffi = Join-Path $fixture $native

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

try {
  [IO.Directory]::CreateDirectory((Split-Path $koffi)) | Out-Null
  foreach ($name in 'Opensky.exe', 'dxcompiler.dll', 'ffmpeg.dll', 'Opensky_wer.dll',
                     'vk_swiftshader.dll', 'vulkan-1.dll', $native) {
    Set-Content -LiteralPath (Join-Path $fixture $name) -Value 'Valid'
  }
  Set-Content -LiteralPath (Join-Path $fixture 'd3dcompiler_47.dll') -Value 'Vendor'
  & $verify -Path $fixture
  & $verify -Path (Join-Path $fixture 'Opensky.exe')
  $nested = Join-Path $fixture 'resources\d3dcompiler_47.dll'
  Set-Content -LiteralPath $nested -Value 'Vendor'
  Expect-Failure 'Monstar Lab.*d3dcompiler_47'
  Remove-Item -LiteralPath $nested
  foreach ($kind in 'Unsigned', 'Untimed', 'Vendor') {
    Set-Content -LiteralPath $koffi -Value $kind
    Expect-Failure 'Monstar Lab.*koffi.node'
  }
  Remove-Item -LiteralPath $koffi
  Expect-Failure 'Missing Windows components.*koffi.node'
} finally {
  if (Test-Path -LiteralPath $fixture) { Remove-Item -LiteralPath $fixture -Recurse -Force }
}

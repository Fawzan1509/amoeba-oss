param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$AmoebaArgs
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# 1. Prefer packaged Windows desktop executable if built
$CandidateExes = @(
  (Join-Path $RootDir 'desktop\dist\win-unpacked\Amoeba OSS.exe'),
  (Join-Path $RootDir 'app\Amoeba.exe')
)

foreach ($ExePath in $CandidateExes) {
  if (Test-Path $ExePath) {
    if ($AmoebaArgs -and $AmoebaArgs.Count -gt 0) {
      Start-Process -FilePath $ExePath -ArgumentList $AmoebaArgs
    } else {
      Start-Process -FilePath $ExePath
    }
    exit 0
  }
}

# 2. Launch via local Electron desktop shell if installed and web bundle exists
$ElectronBin = Join-Path $RootDir 'desktop\node_modules\.bin\electron.cmd'
$BuiltIndex = Join-Path $RootDir 'dist\index.html'
if ((Test-Path $ElectronBin) -and (Test-Path $BuiltIndex)) {
  Push-Location (Join-Path $RootDir 'desktop')
  try {
    & $ElectronBin .
  } finally {
    Pop-Location
  }
  exit 0
}

# 3. Fallback: start the embedded local Brain + web server and open a standalone Windows app window
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js is required to run Amoeba OSS. Install Node.js 20+ from https://nodejs.org/ or run .\scripts\build-windows.ps1.'
}

$Port = if ($env:PORT) { $env:PORT } else { '3000' }
$AppUrl = "http://127.0.0.1:$Port"

if (-not (Test-Path (Join-Path $RootDir 'node_modules'))) {
  Write-Host 'Installing Amoeba OSS dependencies...'
  Push-Location $RootDir
  try {
    npm install
  } finally {
    Pop-Location
  }
}

$ServerCmd = if (Test-Path $BuiltIndex) { 'start' } else { 'dev' }
Write-Host "Starting Amoeba OSS Local Brain server on $AppUrl..."
$ServerProcess = Start-Process -FilePath 'npm.cmd' -ArgumentList @('run', $ServerCmd) -WorkingDirectory $RootDir -WindowStyle Hidden -PassThru

$Ready = $false
for ($i = 0; $i -lt 40; $i++) {
  try {
    $Resp = Invoke-RestMethod -Uri "$AppUrl/health" -TimeoutSec 1 -ErrorAction Stop
    if ($Resp.ok) {
      $Ready = $true
      break
    }
  } catch {
    Start-Sleep -Milliseconds 300
  }
}

if (-not $Ready) {
  Write-Warning "Server is still starting up. Opening $AppUrl..."
}

$BrowserCandidates = @(
  "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles(x86)\Google\Chrome\Application\chrome.exe"
)

$AppBrowser = $BrowserCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($AppBrowser) {
  Start-Process -FilePath $AppBrowser -ArgumentList @("--app=$AppUrl", '--window-size=1360,860')
} else {
  Start-Process $AppUrl
}

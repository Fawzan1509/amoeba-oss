$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js 20+ is required. Download it from https://nodejs.org/ and re-run this script.'
}

Push-Location $RootDir
try {
  Write-Host '1/4 Checking web dependencies...'
  if (-not (Test-Path (Join-Path $RootDir 'node_modules'))) {
    npm install
  }

  Write-Host '2/4 Verifying app icons and building web bundle...'
  if (-not (Test-Path (Join-Path $RootDir 'public\pwa-512x512.png'))) {
    node scripts/generate-icons.mjs
  }
  npm run build

  Write-Host '3/4 Installing Windows Electron desktop wrapper dependencies...'
  npm --prefix desktop install

  Write-Host '4/4 Packaging Amoeba OSS Windows Installer (NSIS) and Portable .exe...'
  npm --prefix desktop run build:win

  $OutDir = Join-Path $RootDir 'desktop\dist'
  Write-Host ''
  Write-Host "Build complete! Windows artifacts created in: $OutDir"
  Write-Host 'Run .\launch.ps1 or double-click the generated .exe installer.'
} finally {
  Pop-Location
}

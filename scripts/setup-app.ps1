param(
  [string]$InstallerPath = (Join-Path (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)) 'Amoeba-0.1.53-win32-x64-system-setup.exe')
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$ExtractedDir = Join-Path $RootDir '_extracted'
$AppDir = Join-Path $RootDir 'app'

if (-not (Test-Path $InstallerPath)) {
  throw "Installer not found at $InstallerPath. Pass -InstallerPath <path-to-Amoeba-setup.exe>."
}

if (-not (Get-Command innounp -ErrorAction SilentlyContinue)) {
  throw "innounp is required to extract Inno Setup 6.4+. Install with: winget install JurgenRathlev.innounp"
}

Write-Host "Extracting $InstallerPath..."
New-Item -ItemType Directory -Force -Path $ExtractedDir | Out-Null
& innounp -x -y "-d$ExtractedDir" $InstallerPath | Out-Null

$Src = Join-Path $ExtractedDir '{code_GetDestDir}'
if (-not (Test-Path $Src)) {
  throw "Expected extracted folder not found at $Src"
}

Write-Host "Assembling $AppDir..."
robocopy $Src $AppDir /E /MT:16 /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -gt 7) {
  throw "robocopy failed with exit code $LASTEXITCODE"
}

Rename-Item (Join-Path $AppDir '{code_GetExeBasename}') 'Amoeba.exe' -Force
Rename-Item (Join-Path $AppDir '{code_GetVisualElementsManifest}') 'Amoeba.VisualElementsManifest.xml' -Force
Rename-Item (Join-Path $AppDir 'bin\{code_GetBinDirApplicationCmdFilename}') 'amoeba.cmd' -Force
Rename-Item (Join-Path $AppDir 'bin\{code_GetBinDirApplicationFilename}') 'amoeba' -Force

Write-Host "Applying open-source runtime configuration..."
Set-Content -Path (Join-Path $AppDir 'resources\app\amoeba-runtime\config.json') -Value '{"brainUrl":"http://127.0.0.1:48621"}' -Encoding UTF8

Write-Host "Done! Run .\launch.ps1 to start Amoeba OSS."

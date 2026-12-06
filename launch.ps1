param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$AmoebaArgs
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ExePath = Join-Path $RootDir 'app\Amoeba.exe'

if (-not (Test-Path $ExePath)) {
  throw "Amoeba executable not found at $ExePath"
}

if ($AmoebaArgs -and $AmoebaArgs.Count -gt 0) {
  Start-Process -FilePath $ExePath -ArgumentList $AmoebaArgs
} else {
  Start-Process -FilePath $ExePath
}

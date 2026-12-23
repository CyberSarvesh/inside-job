# Runs the night crew until it ends normally. If the process dies, it is started again with the same
# run id, and the crew continues from its last checkpoint. Every start is written to the restart log.
param(
  [Parameter(Mandatory = $true)][string]$Run,
  [double]$Hours = 7
)
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
New-Item -ItemType Directory -Force "$root\state\$Run" | Out-Null
$record = "$root\state\$Run\restarts.log"
$giveUp = (Get-Date).AddHours($Hours + 1)
do {
  Add-Content $record "$((Get-Date).ToUniversalTime().ToString('o')) start"
  & node src/night.ts --run $Run --hours $Hours
  $code = $LASTEXITCODE
  Add-Content $record "$((Get-Date).ToUniversalTime().ToString('o')) exit $code"
  if ($code -ne 0) { Start-Sleep -Seconds 30 }
} while ($code -ne 0 -and (Get-Date) -lt $giveUp)
exit $code

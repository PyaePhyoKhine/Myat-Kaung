# Start Myat Kaung Accounting after the first setup.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not (Test-Path ".\server\.env") -or -not (Test-Path ".\server\node_modules") -or -not (Test-Path ".\web\node_modules")) {
  Write-Host "ပထမဆုံးအကြိမ် ဖြစ်နေသည်။ setup ကို ခေါ်ပါမည်။"
  npm run setup
  exit $LASTEXITCODE
}

Write-Host "API နှင့် Web ဖွင့်နေသည်။ ရပ်ရန် Ctrl+C နှိပ်ပါ။"
$api = Start-Process -FilePath "npm" -ArgumentList "run","dev","--prefix","server" -NoNewWindow -PassThru
$web = Start-Process -FilePath "npm" -ArgumentList "run","dev","--prefix","web" -NoNewWindow -PassThru
Write-Host "Web: http://localhost:5173"
try {
  Wait-Process -Id $api.Id, $web.Id
} finally {
  if (-not $api.HasExited) { Stop-Process -Id $api.Id -Force -ErrorAction SilentlyContinue }
  if (-not $web.HasExited) { Stop-Process -Id $web.Id -Force -ErrorAction SilentlyContinue }
}

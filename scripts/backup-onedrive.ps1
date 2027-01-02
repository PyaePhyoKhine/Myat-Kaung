# Daily off-laptop backup of the Myat-Kaung database and receipts into OneDrive.
# Place this file in the project's "scripts" folder. The password is read from server\.env
# at run time and is never written to the log or to OneDrive.
param(
    [string]$Destination = "",
    [string]$PgBin = "C:\Program Files\PostgreSQL\16\bin",
    [int]$Keep = 30
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$log = Join-Path $root "server\var\logs\onedrive-backup.log"

function Write-Log([string]$message) {
    $line = "{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $message
    Write-Host $line
    New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
    Add-Content -Path $log -Value $line
}

$part = $null
try {
    if (-not $Destination) {
        if (-not $env:OneDrive) { throw "OneDrive folder not found. Sign in to OneDrive first." }
        $Destination = Join-Path $env:OneDrive "MyatKaung-Backups"
    }

    $envLine = Get-Content (Join-Path $root "server\.env") |
        Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
    if (-not $envLine) { throw "DATABASE_URL not found in server\.env" }
    $url = [Uri](($envLine -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"', "'"))
    $user, $password = $url.UserInfo.Split(':', 2)
    $database = $url.AbsolutePath.TrimStart('/')

    $dbFolder = Join-Path $Destination "database"
    New-Item -ItemType Directory -Force $dbFolder | Out-Null

    # Same name format as the app, so the file can be restored from the app's backup page.
    $name = "backup_{0}.dump" -f (Get-Date).ToUniversalTime().ToString("yyyyMMdd'T'HHmmss'Z'")
    $target = Join-Path $dbFolder $name
    $part = "$target.part"

    $env:PGPASSWORD = [Uri]::UnescapeDataString($password)
    & (Join-Path $PgBin "pg_dump.exe") --format=custom --no-password -h $url.Host -p $url.Port `
        -U ([Uri]::UnescapeDataString($user)) -d $database --file $part
    if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE" }

    # A dump that cannot be listed is not kept.
    & (Join-Path $PgBin "pg_restore.exe") --list $part | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "The new dump is not readable" }
    Move-Item $part $target

    $receipts = Join-Path $root "server\var\receipts"
    if (Test-Path $receipts) {
        # Copies new files only. Nothing is ever removed from the OneDrive copy.
        robocopy $receipts (Join-Path $Destination "receipts") /E /R:2 /W:5 /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "Copying receipts failed (robocopy $LASTEXITCODE)" }
    }

    Get-ChildItem $dbFolder -Filter "backup_*.dump" | Sort-Object Name -Descending |
        Select-Object -Skip $Keep | Remove-Item

    Write-Log ("OK  {0}  {1:N0} KB" -f $name, ((Get-Item $target).Length / 1KB))
    exit 0
}
catch {
    if ($part -and (Test-Path $part)) { Remove-Item $part -Force }
    Write-Log "FAILED  $($_.Exception.Message)"
    exit 1
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

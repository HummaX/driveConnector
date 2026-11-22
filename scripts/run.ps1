# Windows Run Script for driveConnector
param(
    [string]$Mode = "local",
    [int]$Port = 8000,
    [switch]$NoReload
)

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

if ($Mode -eq "docker") {
    Write-Host "Starting driveConnector with Docker Compose..." -ForegroundColor Cyan
    docker compose up --build
} else {
    Write-Host "Starting driveConnector in native local mode on http://localhost:$Port..." -ForegroundColor Cyan
    $venvUvicorn = Join-Path $projectRoot ".venv\Scripts\uvicorn.exe"
    if (Test-Path $venvUvicorn) {
        $cmd = $venvUvicorn
    } else {
        $cmd = "uvicorn"
    }

    $args = @("backend.app:app", "--host", "0.0.0.0", "--port", "$Port")
    if (-not $NoReload) {
        $args += "--reload"
    }

    & $cmd $args
}

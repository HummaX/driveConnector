# Windows Automated Setup Script for driveConnector
$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "driveConnector Automated Setup (Windows)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Verify Python availability
$pythonCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCmd) {
    Write-Error "Python 3 is not found in PATH. Please install Python 3.10 or 3.11."
    exit 1
}
Write-Host "[1/5] Detected Python: $($pythonCmd.Source)" -ForegroundColor Green

# 2. Virtual Environment Creation
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

if (-not (Test-Path ".venv")) {
    Write-Host "[2/5] Creating Python virtual environment in .venv..." -ForegroundColor Yellow
    python -m venv .venv
} else {
    Write-Host "[2/5] Virtual environment already exists (.venv)" -ForegroundColor Green
}

$venvPython = Join-Path $projectRoot ".venv\Scripts\python.exe"
$venvPip = Join-Path $projectRoot ".venv\Scripts\pip.exe"

# 3. Dependency Installation
Write-Host "[3/5] Installing dependencies from backend/requirements.txt..." -ForegroundColor Yellow
& $venvPip install --upgrade pip --quiet
& $venvPip install -r "$projectRoot\backend\requirements.txt" --quiet
Write-Host "[3/5] Dependencies installed successfully." -ForegroundColor Green

# 4. Environment Configuration (.env)
if (-not (Test-Path "$projectRoot\.env")) {
    Write-Host "[4/5] Creating .env from .env.example..." -ForegroundColor Yellow
    Copy-Item "$projectRoot\.env.example" "$projectRoot\.env"
    Write-Host "[4/5] Created .env with default local configuration." -ForegroundColor Green
} else {
    Write-Host "[4/5] Existing .env file found; preserving settings." -ForegroundColor Green
}

# 5. Local Storage Scaffolding
Write-Host "[5/5] Scaffolding local storage directories..." -ForegroundColor Yellow
$dirs = @("storage\videos", "storage\metadata", "storage\config", "storage\temp")
foreach ($d in $dirs) {
    $fullPath = Join-Path $projectRoot $d
    if (-not (Test-Path $fullPath)) {
        New-Item -ItemType Directory -Force -Path $fullPath | Out-Null
    }
}
Write-Host "[5/5] Storage directories ready in ./storage" -ForegroundColor Green

Write-Host "`n==========================================================" -ForegroundColor Cyan
Write-Host "driveConnector setup complete!" -ForegroundColor Green
Write-Host "Run the test suite:  python run_tests.py" -ForegroundColor Cyan
Write-Host "Start the server:    .\scripts\run.ps1" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

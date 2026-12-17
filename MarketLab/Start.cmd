@echo off
setlocal
cd /d "%~dp0"
set "PYTHONDONTWRITEBYTECODE=1"
set "OPENBLAS_NUM_THREADS=4"
where.exe uv >nul 2>&1
if errorlevel 1 if exist "..\MarketAtlas.html" (
    echo uv unavailable. Opening the offline Market Atlas snapshot.
    start "" "%~dp0..\MarketAtlas.html"
    exit /b 0
)
where.exe pnpm >nul 2>&1
if not errorlevel 1 (
    if not exist "node_modules" (
        call pnpm install --frozen-lockfile || goto failed
    )
    call pnpm run build || goto failed
) else if not exist "dist\index.html" (
    echo pnpm is required to build the UI.
    goto failed
)
echo Market Atlas - http://127.0.0.1:8741/
echo Press Ctrl+C to stop the local server.
powershell -NoProfile -Command "$pids = @(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8741 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique); foreach ($p in $pids) { $proc = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $p) -ErrorAction SilentlyContinue; if ($proc -and $proc.CommandLine -match '-m\s+server\b' -and $proc.CommandLine -match '--port\s+8741\b') { Write-Host ('Stopping previous Market Atlas server (PID ' + $p + ')...'); Stop-Process -Id $p -Force -ErrorAction SilentlyContinue } }; for ($i = 0; $i -lt 20; $i++) { if (-not (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8741 -State Listen -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 150 }"
uv run --python 3.14 --with-requirements requirements.txt python -m server --port 8741 --open
if not errorlevel 1 exit /b 0
:failed
echo Could not start Market Atlas. Check the error above.
pause
exit /b 1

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
uv run --python 3.14 --with-requirements requirements.txt python -m server --port 8741 --open
if not errorlevel 1 exit /b 0
:failed
echo Could not start Market Atlas. Check the error above.
pause
exit /b 1

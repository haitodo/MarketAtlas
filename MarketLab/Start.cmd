@echo off
setlocal
cd /d "%~dp0"
set "PYTHONDONTWRITEBYTECODE=1"
set "OPENBLAS_NUM_THREADS=4"
set "PYTHONNOUSERSITE=1"
set "PYTHONUTF8=1"
set "PYTHONPATH="
echo Market Atlas - http://127.0.0.1:8741/
echo Press Ctrl+C to stop the local server.
if exist "portable\uv.exe" (
    if not exist "dist\index.html" (
        echo The bundled UI is missing. Extract the complete release again.
        goto failed
    )
    set "PYTHONPATH=%~dp0runtime"
    "portable\uv.exe" run --offline --no-config --no-project --no-python-downloads --python "%~dp0portable\python\python.exe" python -B -m server --open %*
) else (
    where.exe uv >nul 2>&1 || goto failed
    uv run --no-project --python 3.14.7 --with-requirements requirements.txt python -B -m server --open --prepare-ui %*
)
if not errorlevel 1 exit /b 0
:failed
echo Could not start Market Atlas. Check the error above.
if /i "%~1"=="--maintain" exit /b 1
pause
exit /b 1

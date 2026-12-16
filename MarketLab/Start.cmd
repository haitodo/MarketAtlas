@echo off
setlocal
cd /d "%~dp0"
set "PYTHONDONTWRITEBYTECODE=1"
set "PYTHONPATH=%~dp0runtime"
set "OPENBLAS_NUM_THREADS=4"
echo Market Atlas - http://127.0.0.1:8741/
echo Press Ctrl+C to stop the local server.
py -3.14 -m server --port 8741 --open
if errorlevel 1 (
 echo Could not start the server. Check Python 3.14 and port 8741.
 echo You can also open MarketAtlas.html directly in the parent folder.
 pause
)

@echo off
setlocal
call "%~dp0MarketLab\Start.cmd" %*
exit /b %errorlevel%

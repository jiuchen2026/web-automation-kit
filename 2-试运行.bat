@echo off
setlocal
cd /d "%~dp0"
echo === Test: list browser tabs ===
if exist "%~dp0runtime\node.exe" (
  "%~dp0runtime\node.exe" cdp.js tabs
) else (
  node cdp.js tabs
)
echo.
echo If a list of pages appeared above, the environment is ready.
echo If you got an error about port 9222, run "1-Æô¶¯ä¯ÀÀÆ÷.bat" first.
echo.
pause

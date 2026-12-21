@echo off
setlocal
cd /d "%~dp0"
rem run.bat - run any tool command with the bundled Node runtime
rem usage: run.bat cdp.js tabs
if exist "%~dp0runtime\node.exe" (
  "%~dp0runtime\node.exe" %*
) else (
  node %*
)

@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
echo === Step 1: Start browser with debug port 9222 ===
netstat -ano | findstr ":9222" | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo Debug port 9222 is already open - skip launching a new browser.
  goto :done
)

rem Find an installed Chromium browser: Edge, then Chrome, then Brave.
rem Step 1: App Paths in the registry (covers installs on any drive).
rem Step 2: common install paths below as a fallback.
set "BROWSER="
for %%N in (msedge.exe chrome.exe brave.exe) do (
  if not defined BROWSER (
    call :reg_path HKCU %%N
    if not defined BROWSER call :reg_path HKLM %%N
  )
)
if not defined BROWSER call :try_path "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
if not defined BROWSER call :try_path "C:/Program Files/Microsoft/Edge/Application/msedge.exe"
if not defined BROWSER call :try_path "C:/Program Files/Google/Chrome/Application/chrome.exe"
if not defined BROWSER call :try_path "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"
if not defined BROWSER call :try_path "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER call :try_path "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe"
if not defined BROWSER call :try_path "%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe"

if not defined BROWSER (
  echo [ERROR] No Chromium browser found ^(Edge / Chrome / Brave^).
  echo Install one of them, or edit this file to point to your browser's exe.
  goto :done
)

echo Browser: !BROWSER!
echo Profile: %~dp0edge-profile
start "" "!BROWSER!" --remote-debugging-port=9222 --user-data-dir="%~dp0edge-profile"
timeout /t 5 >nul
echo OK. A new browser window should be open.
echo Log in to your target site inside THAT window.
goto :done

:reg_path
rem %1 = HKCU or HKLM, %2 = exe name. Read the (Default) value under App Paths.
for /f "tokens=2,*" %%A in ('reg query "%1\Software\Microsoft\Windows\CurrentVersion\App Paths\%2" /ve 2^>nul ^| findstr /i "REG_SZ"') do (
  if not defined BROWSER if exist "%%B" set "BROWSER=%%B"
)
exit /b

:try_path
if not defined BROWSER if exist "%~1" set "BROWSER=%~1"
exit /b

:done
echo.
pause

@echo off
title Triangle
pushd "%~dp0"
if not exist "start.mjs" goto zipped
rem The installer puts a Node.js beside this folder, which is only for Triangle.
if exist "..\node\node.exe" set "PATH=%~dp0..\node;%PATH%"
node --version >nul 2>nul
if errorlevel 1 goto nonode

:start
node start.mjs
if "%errorlevel%"=="0" exit /b 0
if "%errorlevel%"=="20" goto offer
echo.
pause
exit /b 1

:zipped
echo.
echo   This file is still inside the zip. Right-click the zip, choose "Extract All...",
echo   and start Triangle from the new folder.
echo.
pause
exit /b 1

:nonode
echo.
echo   Triangle needs Node.js, which is not on this computer.

:offer
echo.
winget --version >nul 2>nul
if errorlevel 1 goto page
choice /c IDC /n /m "  Press I to install it now, D for its download page, or C to cancel. "
if "%errorlevel%"=="3" exit /b 1
if not "%errorlevel%"=="1" goto page
echo.
winget install --id OpenJS.NodeJS.LTS --exact --source winget
if not "%errorlevel%"=="0" goto page
rem This window still has the old list of folders with programs.
set "PATH=%ProgramFiles%\nodejs;%PATH%"
goto start

:page
start "" "https://nodejs.org/en/download"
echo   Install Node.js from the page that opens now. Then start Triangle again.
echo.
pause
exit /b 1

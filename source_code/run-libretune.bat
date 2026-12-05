@echo off
REM ===========================================================================
REM  LibreTune - Windows development launcher
REM
REM  Double-click this file (or run it from any directory) to build and open
REM  LibreTune in development mode with hot reload. The first run compiles the
REM  whole Rust workspace and takes several minutes; later runs start in
REM  seconds because only changed code is rebuilt.
REM
REM  Requirements (see ..\README.md / ..\CONTRIBUTING.md):
REM    - Node.js 20+
REM    - Rust stable (rustup) with the MSVC toolchain
REM    - Visual Studio Build Tools (C++ workload) + WebView2 runtime
REM ===========================================================================

setlocal
title LibreTune (dev)
cd /d "%~dp0"

echo.
echo  =========================================
echo   LibreTune - development launcher
echo  =========================================
echo.

REM --- Sanity check: is this actually the repo root? ------------------------
if not exist "crates\libretune-app\package.json" goto :wrong_dir

REM --- Prerequisites --------------------------------------------------------
where node >nul 2>nul
if errorlevel 1 goto :no_node

where npm >nul 2>nul
if errorlevel 1 goto :no_node

where cargo >nul 2>nul
if errorlevel 1 goto :no_cargo

REM --- Frontend dependencies (only once per checkout) ----------------------
if not exist "crates\libretune-app\node_modules" (
    echo  Installing JavaScript dependencies ^(first run only^)...
    echo.
    pushd "crates\libretune-app"
    call npm ci
    set "NPM_FAIL=%ERRORLEVEL%"
    popd
    if not "%NPM_FAIL%"=="0" goto :npm_install_failed
    echo.
)

REM --- Refuse to start a second instance on the same dev port --------------
netstat -ano | findstr /c:":1420 " | findstr /c:"LISTENING" >nul 2>nul
if not errorlevel 1 (
    echo  Port 1420 is already in use - LibreTune or another dev server
    echo  appears to be running already.
    echo.
    echo  Close that window, or inspect it with:
    echo      netstat -ano ^| findstr :1420
    echo.
    pause
    exit /b 1
)

echo  Starting LibreTune in development mode...
echo  Keep this window open while the app runs - closing it or pressing
echo  Ctrl+C stops the app.
echo.

pushd "crates\libretune-app"
call npm run tauri dev
set "EXITCODE=%ERRORLEVEL%"
popd

echo.
if not "%EXITCODE%"=="0" (
    echo  LibreTune exited with code %EXITCODE%.
    echo  Scroll up for the error. Common causes:
    echo    - Rust toolchain too old         ^(fix: rustup update stable^)
    echo    - Missing Visual Studio C++ build tools
    echo    - A compile error in the code you just changed
    echo.
    pause
)
exit /b %EXITCODE%

REM ===========================================================================
REM  Error paths
REM ===========================================================================

:wrong_dir
echo  ERROR: this script must stay in the repository root.
echo.
echo  Expected to find: crates\libretune-app\package.json
echo  Looked in:        %CD%
echo.
pause
exit /b 1

:no_node
echo  ERROR: Node.js / npm not found on PATH.
echo.
echo  Install Node.js 20 or newer from https://nodejs.org and reopen this window.
echo.
pause
exit /b 1

:no_cargo
echo  ERROR: Rust / cargo not found on PATH.
echo.
echo  Install Rust from https://rustup.rs  ^(default MSVC toolchain^), then
echo  reopen this window. If you just installed it, sign out and back in so
echo  PATH picks up .cargo\bin.
echo.
pause
exit /b 1

:npm_install_failed
echo  ERROR: 'npm ci' failed - frontend dependencies are missing.
echo.
echo  Try manually:
echo    cd crates\libretune-app
echo    npm install
echo.
pause
exit /b 1

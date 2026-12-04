@echo off
REM ===========================================================================
REM  LibreTune - "just run it" launcher (no dev server, no rebuild each time)
REM
REM  Runs a standalone build of the app: the frontend is embedded in the exe,
REM  so there is no Vite server, no cargo watcher, and no recompile on launch.
REM
REM  vs. run-libretune.bat, which is for *developing* (hot reload, rebuilds on
REM  change).
REM
REM  Usage:
REM    start-libretune.bat              Launch the release build (builds it
REM                                     once if it doesn't exist yet)
REM    start-libretune.bat rebuild      Force a release rebuild, then launch
REM    start-libretune.bat debug        Launch the debug-profile standalone
REM                                     build (much faster to compile, slower
REM                                     at runtime)
REM    start-libretune.bat debug rebuild  Rebuild the debug one
REM ===========================================================================

setlocal
title LibreTune
cd /d "%~dp0"

set "MODE=%~1"
set "FORCE=%~2"

if not exist "crates\libretune-app\package.json" goto :wrong_dir

if "%MODE%"=="" goto :mode_release
if /i "%MODE%"=="rebuild" goto :mode_rebuild
if /i "%MODE%"=="debug" goto :mode_debug
goto :usage

:mode_release
set "PROFILE=release"
set "BUILD_FLAGS="
set "EXE=%CD%\target\release\libretune-app.exe"
goto :check

:mode_rebuild
set "PROFILE=release"
set "BUILD_FLAGS="
set "EXE=%CD%\target\release\libretune-app.exe"
set "FORCE=rebuild"
goto :check

:mode_debug
set "PROFILE=debug"
set "BUILD_FLAGS=--debug"
set "EXE=%CD%\target\debug\libretune-app.exe"
goto :check

:check

REM --- Already built? Then this is instant. ---------------------------------
if exist "%EXE%" if /i not "%FORCE%"=="rebuild" goto :launch

REM --- First run (or forced): build once ------------------------------------
if not exist "crates\libretune-app\node_modules" (
    echo  Installing JavaScript dependencies ^(first run only^)...
    pushd "crates\libretune-app"
    call npm ci
    if errorlevel 1 goto :npm_failed
    popd
)

if /i "%PROFILE%"=="release" (
    echo.
    echo  No release build found - compiling one now.
    echo  This is a ONE-TIME step and takes a while ^(10-40 minutes^);
    echo  an optimized build of ~670 crates. Subsequent launches are instant.
    echo.
) else (
    echo.
    echo  Compiling the debug standalone build ^(a few minutes^)...
    echo.
)

pushd "crates\libretune-app"
call npx tauri build --no-bundle %BUILD_FLAGS%
set "BUILD_RESULT=%ERRORLEVEL%"
popd

if not "%BUILD_RESULT%"=="0" (
    echo.
    echo  Build failed - see the output above.
    echo  The development launcher ^(run-libretune.bat^) may still be usable.
    echo.
    pause
    exit /b %BUILD_RESULT%
)

if not exist "%EXE%" (
    echo.
    echo  Build reported success but "%EXE%" is missing.
    echo  Try: start-libretune.bat rebuild
    echo.
    pause
    exit /b 1
)

:launch
echo  Starting LibreTune ^(%PROFILE% build^)...
start "" "%EXE%"
exit /b 0

REM ===========================================================================
REM  Error paths
REM ===========================================================================

:wrong_dir
echo  ERROR: this script must stay in the repository root.
echo  Expected to find: crates\libretune-app\package.json
echo.
pause
exit /b 1

:usage
echo  Unknown option: %MODE%
echo.
echo  Usage:
echo    start-libretune.bat                 Launch the release build
echo    start-libretune.bat rebuild         Rebuild release, then launch
echo    start-libretune.bat debug           Launch the debug-profile build
echo    start-libretune.bat debug rebuild   Rebuild the debug build
echo.
pause
exit /b 1

:npm_failed
echo.
echo  ERROR: 'npm ci' failed. Run it manually in crates\libretune-app.
echo.
pause
exit /b 1

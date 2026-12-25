@echo off
setlocal enabledelayedexpansion

:: ========== config ==========
set "PORT=8787"
set "WORK_DIR=E:\AI\orca_workspaces\05_AI2Godot\05_WeixinGame\miniprogram\02_maze-hunter-m0_v1_1_wechat"
set "RELAY_SCRIPT=server\local-relay.js"
:: ============================

echo ========================================
echo  Maze Hunter V1.1 - Local Relay Launcher
echo ========================================

:: switch to working directory
cd /d "%WORK_DIR%" 2>nul
if errorlevel 1 (
    echo [FAIL] Working directory not found:
    echo         %WORK_DIR%
    pause
    exit /b 1
)

:: check node availability
where node >nul 2>&1
if errorlevel 1 (
    echo [FAIL] node.exe not found. Please install Node.js and add it to PATH.
    pause
    exit /b 1
)

:: check relay script exists
if not exist "%RELAY_SCRIPT%" (
    echo [FAIL] Not found: %RELAY_SCRIPT%
    pause
    exit /b 1
)

:: detect if port is already in use
netstat -ano | findstr ":%PORT% " >nul 2>&1
if errorlevel 1 (
    echo [Detect] Port %PORT% is free. Starting relay server...
    echo.
    node "%RELAY_SCRIPT%" %PORT%
    echo.
    echo [End] Relay server stopped.
) else (
    echo [Detect] Port %PORT% is already in use. Relay server may be running.
    echo [Suggestion] Stop the process occupying port 8787 first, then run this script again.
    echo.
    echo [Occupying process info:]
    netstat -ano | findstr ":%PORT% "
)

pause
exit /b 0

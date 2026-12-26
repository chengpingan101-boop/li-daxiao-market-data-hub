@echo off
setlocal EnableExtensions
chcp 936 >nul
title 李大霄投资战略第三版智能市场数据中枢 - 一键公网发布器

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "PUB_PS1=%ROOT%\data_hub_runtime\publish-public.ps1"

if not exist "%PUB_PS1%" (
    echo [ERROR] 未找到公网发布脚本: "%PUB_PS1%"
    pause
    exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%PUB_PS1%" -Port 8090
echo.
pause

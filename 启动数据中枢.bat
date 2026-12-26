@echo off
setlocal EnableExtensions
chcp 936 >nul
title 李大霄投资战略第三版智能市场数据中枢 - 双服务启动器

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "APP_PS1=%ROOT%\server\app-server.ps1"
set "DETECT_PS1=%ROOT%\data_hub_runtime\detect-web-port.ps1"
set "BACKEND_DIR=%ROOT%\data_hub_backend"
set "VENV_PY=%BACKEND_DIR%\.venv\Scripts\python.exe"
set "FALLBACK_PS1=%ROOT%\data_hub_runtime\hub-server.ps1"
set "TEST_MODE=0"
if /i "%~1"=="--test" set "TEST_MODE=1"

echo ============================================================================
echo   李大霄投资战略[第三版] 智能市场数据中枢 - 双服务隔离启动
echo   1. 主动态网站: 优先 8080，若被 Steam 等程序占用则自动顺延 8081/8082
echo   2. 数据中枢:   http://127.0.0.1:8090  [Python 3.14 + FastAPI + SQLite]
echo ============================================================================
echo.

if not exist "%APP_PS1%" goto :ERR_NO_APP

rem 1. 智能检测 8080 是否已被第三方程序占用（避免误连 Steam 导致 404）
set "WEB_ACTION=START"
set "WEB_PORT=8080"
if exist "%DETECT_PS1%" (
    for /f "tokens=1,2 delims=:" %%A in ('powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%DETECT_PS1%"') do (
        set "WEB_ACTION=%%A"
        set "WEB_PORT=%%B"
    )
)

if "%WEB_ACTION%"=="FAIL" goto :ERR_NO_PORT
if "%WEB_ACTION%"=="REUSE" goto :WEB_ALREADY_UP
if not "%WEB_PORT%"=="8080" echo [WARN] 检测到 8080 端口被其他程序占用[如 Steam]，自动切换至空闲端口 %WEB_PORT%！
echo [1/2] 正在启动主动态网站服务 [端口 %WEB_PORT%]...
start "LDX-Web-%WEB_PORT%" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%APP_PS1%" -Port %WEB_PORT% -NoBrowser
goto :STEP_HUB

:WEB_ALREADY_UP
echo [1/2] 主动态网站服务已在端口 %WEB_PORT% 运行中，直接复用。

:STEP_HUB
rem 2. 启动独立 8090 数据中枢服务
if exist "%VENV_PY%" goto :START_FASTAPI
if not exist "%FALLBACK_PS1%" goto :ERR_NO_HUB
echo [2/2] 未检测到 .venv，回退启动 PowerShell 兼容数据中枢 [8090]...
start "LDX-DataHub-PS-8090" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%FALLBACK_PS1%" -Port 8090 -NoBrowser
goto :WAIT_PORTS

:START_FASTAPI
echo [2/2] 检测到 Python 3.14 虚拟环境，正在启动 FastAPI + SQLite 数据中枢 [8090]...
start "LDX-DataHub-8090" /min /D "%BACKEND_DIR%" "%VENV_PY%" -m uvicorn app.main:app --host 127.0.0.1 --port 8090

:WAIT_PORTS
echo.
echo 正在等待服务完成端口监听 [约 3 秒]...
ping -n 4 127.0.0.1 >nul

echo.
echo 启动完成，可访问以下地址：
echo   - 原有大盘分析台[含无损升级层]：http://127.0.0.1:%WEB_PORT%/news.html
echo   - 11类数据采集与质量验证中心：  http://127.0.0.1:%WEB_PORT%/data-hub.html
echo   - API 接口管理中心：            http://127.0.0.1:%WEB_PORT%/api-manager.html
echo   - AI 智能分析中心[八段式]：     http://127.0.0.1:%WEB_PORT%/ai-analysis.html
echo   - 智能产业链追踪[六大产业]：    http://127.0.0.1:%WEB_PORT%/industry-chain.html
echo   - AI 接口发现工作台：           http://127.0.0.1:%WEB_PORT%/ai-engineer.html
echo   - FastAPI 交互式接口文档：      http://127.0.0.1:8090/docs
echo.

if "%TEST_MODE%"=="1" goto :END_OK
start "" "http://127.0.0.1:%WEB_PORT%/data-hub.html"
start "" "http://127.0.0.1:%WEB_PORT%/news.html"
pause

:END_OK
exit /b 0

:ERR_NO_APP
echo [ERROR] 未找到原动态网站脚本: "%APP_PS1%"
if "%TEST_MODE%"=="0" pause
exit /b 1

:ERR_NO_HUB
echo [ERROR] 未找到 8090 启动程序: "%VENV_PY%" 或 "%FALLBACK_PS1%"
if "%TEST_MODE%"=="0" pause
exit /b 1

:ERR_NO_PORT
echo [ERROR] 8080-8083 端口全部被占用，请关闭占用程序后重试。
if "%TEST_MODE%"=="0" pause
exit /b 1

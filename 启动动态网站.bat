@echo off
chcp 65001 >nul
title 《李大霄投资战略（第三版）》全栈动态网站 + 内置央媒实时桥接 (127.0.0.1:8080)
echo =================================================================
echo  正在启动《李大霄投资战略（第三版）》全栈动态网站...
echo  - 网站主页: http://127.0.0.1:8080/
echo  - 实时大盘: http://127.0.0.1:8080/news.html
echo  - 已内置「人民日报财经 + 央视新闻财经 + 腾讯行情 + 7x24快讯」实时桥接
echo  - 服务端 JSON 数据库自动持久化（无需 Python/Node，无需管理员权限）
echo =================================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server\app-server.ps1" -Port 8080 -OpenPath "/"
pause

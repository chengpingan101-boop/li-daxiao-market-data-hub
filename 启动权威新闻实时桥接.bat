@echo off
chcp 65001 >nul
title 李氏动态网站 - 人民日报与央视新闻实时大盘分析台 (已合并至 8080 统一服务)
echo =================================================================
echo  权威新闻实时桥接已完全集成到主动态网站服务 (127.0.0.1:8080)！
echo  正在启动统一服务并直达「每日大盘实时消息分析台」...
echo =================================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server\app-server.ps1" -Port 8080 -OpenPath "/news.html"
pause

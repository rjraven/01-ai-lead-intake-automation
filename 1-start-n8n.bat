@echo off
title n8n - KEEP THIS WINDOW OPEN
cd /d "%~dp0"
set GENERIC_TIMEZONE=Asia/Manila
echo Starting n8n... When you see "Editor is now accessible", open http://localhost:5678
echo KEEP THIS WINDOW OPEN. Closing it turns n8n off.
echo.
call npx --yes n8n@2.50.9 start
pause

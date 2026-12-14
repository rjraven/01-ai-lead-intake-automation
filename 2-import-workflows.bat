@echo off
title Import workflows into n8n
cd /d "%~dp0"
if not exist .env (
  copy .env.example .env >nul
  echo I created your .env file. Fill it in, save it, then double-click this file again.
  notepad .env
  pause
  exit /b
)
echo Loading the workflows and your OpenRouter key into n8n. n8n should already be running.
echo This takes about a minute.
echo.
node scripts\import-workflows.js %*
pause

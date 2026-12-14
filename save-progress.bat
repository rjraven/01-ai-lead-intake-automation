@echo off
title Save progress (git commit)
cd /d "%~dp0"
git status --short
echo.
set /p MSG=Type a short note about what you finished, then press Enter: 
if "%MSG%"=="" set MSG=Update project
git add -A
git commit -m "%MSG%"
echo.
git log --oneline -3
pause

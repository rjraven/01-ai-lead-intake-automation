@echo off
title Export workflows from n8n
cd /d "%~dp0"
echo Saving your n8n workflows into n8n\workflows\ (personal info removed)...
node scripts\export-workflows.js
pause

@echo off
title Run tests
cd /d "%~dp0"
echo === Python tests (csv_cleanup.py) ===
python -m unittest discover python -v
echo.
echo === n8n validation node tests ===
node tests\test-validate-ai.js
echo.
echo === Demo page sync tests ===
node tests\test-demo-page-sync.js
pause

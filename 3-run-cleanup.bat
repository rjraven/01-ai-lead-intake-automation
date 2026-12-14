@echo off
title CSV cleanup
cd /d "%~dp0"
echo Cleaning data\messy_leads.csv ...
echo.
python python\csv_cleanup.py %*
echo.
echo Open data\cleaned_leads.csv to see the result.
pause

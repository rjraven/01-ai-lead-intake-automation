@echo off
title Send test leads
cd /d "%~dp0"
node scripts\send-test-leads.js %*
pause

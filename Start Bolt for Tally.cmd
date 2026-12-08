@echo off
rem Double-click to start Bolt for Tally on http://localhost:8080
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" %*
pause

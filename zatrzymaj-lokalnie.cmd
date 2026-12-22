@echo off
rem Menadzer Terenow - zatrzymanie aplikacji i lokalnej bazy (dwuklik).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uruchom-lokalnie.ps1" -Stop
echo.
pause

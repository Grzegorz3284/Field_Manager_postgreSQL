@echo off
rem Menadzer Terenow - uruchomienie na tym komputerze (dwuklik).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uruchom-lokalnie.ps1" %*
echo.
pause

@echo off
rem Menadzer Terenow - instalacja/aktualizacja na Raspberry Pi (dwuklik lub z wiersza polecen).
rem Parametry przekazuje dalej, np.: aktualizuj-rpi.cmd -SkipBuild
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0aktualizuj-rpi.ps1" %*
echo.
pause

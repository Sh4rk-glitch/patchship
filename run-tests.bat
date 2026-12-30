@echo off
title PatchShip Tests
cd /d "%~dp0"
"C:\Program Files\nodejs\node.exe" --test test\*.test.js
pause

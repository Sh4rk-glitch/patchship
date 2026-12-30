@echo off
title PatchShip Dashboard
cd /d "%~dp0"
echo Starting PatchShip at http://127.0.0.1:4321 ...
"C:\Program Files\nodejs\node.exe" src\server\server.js
pause

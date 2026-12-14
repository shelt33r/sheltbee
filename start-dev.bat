@echo off
cd /d "%~dp0"
start "SheltBee Dev" powershell -NoExit -Command "$env:PATH = \"$env:USERPROFILE\.cargo\bin;$env:PATH\"; npm run tauri dev"

@echo off
REM Ntando Till - Windows till setup: desktop shortcut + auto-start, kiosk window.
set "URL=%~1"
if "%URL%"=="" set "URL=https://til-pos-4zky.onrender.com"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%CHROME%" (echo Chrome or Edge not found. Install Chrome first. & pause & exit /b 1)
set "PS=powershell -NoProfile -Command"
%PS% "$s=(New-Object -COM WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Ntando Till.lnk'); $s.TargetPath='%CHROME%'; $s.Arguments='--kiosk-printing --app=%URL% --start-maximized'; $s.Save()"
%PS% "$s=(New-Object -COM WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Ntando Till.lnk'); $s.TargetPath='%CHROME%'; $s.Arguments='--kiosk --kiosk-printing --app=%URL%'; $s.Save()"
echo Done. Desktop shortcut created and Ntando Till will start in kiosk mode at login.
echo Receipts print silently to the Windows DEFAULT printer (set your 80mm thermal printer as default,
echo and in its driver settings enable 'open cash drawer' on print).
echo To exit kiosk mode press Alt+F4.
pause

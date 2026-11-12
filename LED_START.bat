@echo off
setlocal
title tueftelPark - LED Matrix starten

:: Startet alles fuer den Kurs LED Matrix:
::   1. Nano-Klone in der Arduino IDE als "Arduino Nano" erkennen (statt "Unknown")
::   2. Arduino IDE mit der ersten Uebung 01_Bild oeffnen
::   3. Den LED Matrix Editor im Browser oeffnen

set "DIR=%~dp0"
set "SKETCH=%DIR%00_Uebungen\01_Bild\01_Bild.ino"
set "EDITOR=%DIR%matrix_editor_v3\index.html"
set "NANO_LOKAL=%USERPROFILE%\Documents\TueftelPark Skripte\NanoErkennung.bat"
set "NANO_URL=https://raw.githubusercontent.com/tueftelPark/Skripte/main/NanoErkennung.bat"
set "NANO_TEMP=%TEMP%\NanoErkennung.bat"

:: --- 1. Nano-Erkennung ---
:: Bewusst VOR dem Start der IDE: sie liest die Board-Zuordnung nur beim Start.
:: Zuerst die Kopie aus SETUP verwenden, sonst die aktuelle Version von GitHub.
if exist "%NANO_LOKAL%" (
    call "%NANO_LOKAL%"
) else (
    if exist "%NANO_TEMP%" del "%NANO_TEMP%"
    set "NANO_GELADEN="
    curl -fsSL -o "%NANO_TEMP%" "%NANO_URL%" >nul 2>&1 && set "NANO_GELADEN=1"
    if defined NANO_GELADEN (
        call "%NANO_TEMP%"
        del "%NANO_TEMP%"
    ) else (
        if exist "%NANO_TEMP%" del "%NANO_TEMP%"
        echo [WARNUNG] Nano-Erkennung nicht gefunden ^(kein Internet?^).
        echo           Falls oben "Unknown" steht: anklicken und "Arduino Nano" waehlen.
        echo.
    )
)

:: --- 2. Arduino IDE mit der Uebung 01_Bild ---
:: Arduino IDE suchen (IDE 2.x und 1.x, Benutzer- und Systeminstallation)
set "IDE="
if exist "%LOCALAPPDATA%\Programs\Arduino IDE\Arduino IDE.exe" set "IDE=%LOCALAPPDATA%\Programs\Arduino IDE\Arduino IDE.exe"
if not defined IDE if exist "%ProgramFiles%\Arduino IDE\Arduino IDE.exe" set "IDE=%ProgramFiles%\Arduino IDE\Arduino IDE.exe"
if not defined IDE if exist "%ProgramFiles%\Arduino\arduino.exe" set "IDE=%ProgramFiles%\Arduino\arduino.exe"
if not defined IDE if exist "%ProgramFiles(x86)%\Arduino\arduino.exe" set "IDE=%ProgramFiles(x86)%\Arduino\arduino.exe"

set "FEHLER="
if not exist "%SKETCH%" (
    echo [FEHLER] Uebung nicht gefunden: %SKETCH%
    set "FEHLER=1"
) else if defined IDE (
    echo Starte Arduino IDE mit der Uebung 01_Bild ...
    REM Ueber WMI starten: die IDE laeuft so unabhaengig vom Konsolenfenster
    powershell -NoProfile -Command "$q=[char]34; $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$q+$env:IDE+$q+' '+$q+$env:SKETCH+$q}; if ($r.ReturnValue -ne 0) { exit 1 }" >nul 2>&1 || start "" "%IDE%" "%SKETCH%"
) else (
    echo [FEHLER] Arduino IDE nicht gefunden. Bitte der Kursleitung Bescheid geben.
    set "FEHLER=1"
)

:: --- 3. LED Matrix Editor im Browser ---
if exist "%EDITOR%" (
    echo Oeffne den LED Matrix Editor im Browser ...
    explorer.exe "%EDITOR%"
) else (
    echo [FEHLER] Editor nicht gefunden: %EDITOR%
    set "FEHLER=1"
)

if defined FEHLER pause
exit

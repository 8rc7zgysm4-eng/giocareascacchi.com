@echo off
title CHESS
setlocal

rem Avvia il gioco degli scacchi da desktop.
set "PROJECT_DIR=%~dp0"
set "PROJECT_DIR=%PROJECT_DIR:~0,-1%"
set "WORKSPACE_DIR=%PROJECT_DIR%\.."
set "VENV_PYTHON=%PROJECT_DIR%\.venv\Scripts\python.exe"

cd /d "%WORKSPACE_DIR%"

if not exist "%VENV_PYTHON%" (
    echo Creazione ambiente Python dedicato...
    where py >nul 2>nul
    if not errorlevel 1 (
        py -3 -m venv "%PROJECT_DIR%\.venv"
    ) else (
        python -m venv "%PROJECT_DIR%\.venv"
    )
    if errorlevel 1 (
        echo Impossibile creare l'ambiente Python.
        pause
        exit /b 1
    )
)

"%VENV_PYTHON%" -c "import flask, flask_socketio, chess" >nul 2>nul
if errorlevel 1 (
    echo Installazione dipendenze in corso...
    "%VENV_PYTHON%" -m pip install --upgrade pip
    "%VENV_PYTHON%" -m pip install -r "%PROJECT_DIR%\requirements_scacchi.txt"
    if errorlevel 1 (
        echo Installazione delle dipendenze fallita.
        pause
        exit /b 1
    )
)

start "" cmd /c "timeout /t 2 /nobreak >nul && start "" "http://127.0.0.1:5000"
"%VENV_PYTHON%" -m scacchi.chess_app

if errorlevel 1 (
    echo.
    echo Il server degli scacchi si e' interrotto.
    pause
)
endlocal


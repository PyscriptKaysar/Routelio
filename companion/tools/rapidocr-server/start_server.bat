@echo off
REM Start RapidOCR Server for Routelio with OpenVINO
echo Starting RapidOCR server with OpenVINO...
cd /d "%~dp0"
call .venv\Scripts\activate

python app.py

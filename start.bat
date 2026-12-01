@echo off
title Smart Healthcare Platform - Hopital Mahmoud El Matri
echo ======================================================================
echo  Demarrage de la Plateforme Smart Healthcare (Microservices SOA)
echo  Hopital Universitaire Mahmoud El Matri - Ariana, Grand Tunis
echo ======================================================================
echo.
echo Verification des modules Node.js...
if not exist node_modules (
    echo Installation des dependances...
    call npm install
)
echo Lancement des microservices et de l'API Gateway...
start "" http://localhost:8080/
node start_all.js
pause

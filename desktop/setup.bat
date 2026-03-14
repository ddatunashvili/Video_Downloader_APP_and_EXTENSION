@echo off
echo ================================================
echo  StreamCatch - Setup
echo ================================================
echo.
echo Checking Node.js...
node --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Node.js not found!
    echo Please install Node.js from https://nodejs.org
    pause
    exit /b 1
)
echo Node.js found: OK
echo.
echo Installing dependencies...
npm install
if errorlevel 1 (
    echo ERROR: npm install failed
    pause
    exit /b 1
)
echo.
echo ================================================
echo  Setup complete! Run start.bat to launch.
echo ================================================
pause

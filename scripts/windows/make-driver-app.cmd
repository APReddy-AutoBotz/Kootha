@echo off
setlocal EnableDelayedExpansion
title Kootha driver app
rem Copy this file to E:\kootha\output and double-click it there.
rem It makes the Kootha Driver app for real phones, signed with your own key.
rem The passwords are typed into Java's own tools. They are never saved or logged.

set "ROOT=E:\kootha"
rem Used only until this branch is part of main.
set "TRYBRANCH=claude/driver-app-sleep"
set "KEYDIR=%USERPROFILE%\KoothaKey"
set "KEYFILE=%KEYDIR%\kootha-driver.jks"
set "LOG=%ROOT%\output\make-driver-app.log"
cd /d "%ROOT%" || goto :nofolder
echo Kootha driver app %DATE% %TIME% > "%LOG%"

set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
set "ADB=%ANDROID_HOME%\platform-tools\adb.exe"
set "KJAVA="
for /d %%J in ("C:\Program Files\Microsoft\jdk-21*" "C:\Program Files\Eclipse Adoptium\jdk-21*" "C:\Program Files\Java\jdk-21*") do if exist "%%~J\bin\javac.exe" set "KJAVA=%%~J"
if not defined KJAVA (
  echo Java 21 was not found. >> "%LOG%"
  goto :failed
)
set "JAVA_HOME=%KJAVA%"
set "TOOLS="
for /f "delims=" %%T in ('dir /b /ad /on "%ANDROID_HOME%\build-tools"') do if exist "%ANDROID_HOME%\build-tools\%%T\apksigner.bat" set "TOOLS=%ANDROID_HOME%\build-tools\%%T"
if not defined TOOLS (
  echo The Android signing tool was not found. >> "%LOG%"
  goto :failed
)

echo [1/6] Your signing key
if exist "%KEYFILE%" goto :keyok
echo.
echo This makes the key that proves the app comes from you. It is made only once.
echo Choose a password of at least 6 letters and write it down on paper.
echo If the key or its password is lost, drivers must remove the app and install it again.
echo Nothing appears on the screen while you type the password. That is normal.
echo.
if not exist "%KEYDIR%" mkdir "%KEYDIR%"
"%JAVA_HOME%\bin\keytool.exe" -genkeypair -keystore "%KEYFILE%" -alias kootha -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Kootha"
if not exist "%KEYFILE%" (
  echo The key was not made. >> "%LOG%"
  goto :failed
)
echo.
echo The key is in %KEYDIR%. Copy that folder to a USB drive today.
echo.
:keyok

echo [2/6] Getting the latest code...
rem Making the Android project adds a line to this file. Put it back first.
if exist "%ROOT%\output\driver-package-before.json" (
  copy /y "%ROOT%\output\driver-package-before.json" "apps\driver\package.json" >nul
  del "%ROOT%\output\driver-package-before.json"
)
rem A new icon or opening screen in the assets folder is kept and goes into the app.
git diff --quiet HEAD -- . ":(exclude)apps/driver/assets" >> "%LOG%" 2>&1
if errorlevel 1 (
  echo There are unsaved code changes. Nothing was changed. >> "%LOG%"
  git status --short --untracked-files=no >> "%LOG%" 2>&1
  goto :failed
)
rem The check above found no real change, so this only repairs line endings.
git checkout HEAD -- apps/driver/package.json >> "%LOG%" 2>&1 || goto :failed
git fetch origin >> "%LOG%" 2>&1 || goto :failed
set "FROM=origin/main"
git rev-parse --verify --quiet "origin/%TRYBRANCH%" >nul 2>&1
if not errorlevel 1 (
  git merge-base --is-ancestor "origin/%TRYBRANCH%" origin/main
  if errorlevel 1 set "FROM=origin/%TRYBRANCH%"
)
git switch --detach "%FROM%" >> "%LOG%" 2>&1 || goto :failed
echo From %FROM% >> "%LOG%"
git log --oneline -1 >> "%LOG%" 2>&1

echo [3/6] Checking packages...
set "NODE_ENV="
set "CI=1"
set "EXPO_NO_TELEMETRY=1"
set "SENTRY_DISABLE_AUTO_UPLOAD=true"
set "EXPO_NO_METRO_WORKSPACE_ROOT=1"
call pnpm install --frozen-lockfile >> "%LOG%" 2>&1 || goto :failed
if exist "apps\driver\android\gradlew.bat" (
  pushd apps\driver\android
  call gradlew.bat --stop >> "%LOG%" 2>&1
  popd
)
copy /y "apps\driver\package.json" "%ROOT%\output\driver-package-before.json" >nul
call pnpm --filter @kootha/driver exec expo prebuild --platform android --no-install --clean >> "%LOG%" 2>&1 || goto :failed

copy /y "%ROOT%\output\driver-package-before.json" "apps\driver\package.json" >nul
del "%ROOT%\output\driver-package-before.json"

echo [4/6] Building the app. This can take 20 minutes or more. Please leave the window open...
set "NODE_ENV=production"
cd /d "%ROOT%\apps\driver\android" || goto :failed
call gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a,armeabi-v7a >> "%LOG%" 2>&1 || goto :failed
cd /d "%ROOT%"

echo [5/6] Signing the app. Type your key password when it asks...
set "OUT=%ROOT%\output\Kootha-Driver.apk"
call "%TOOLS%\apksigner.bat" sign --ks "%KEYFILE%" --ks-key-alias kootha --out "%OUT%" "%ROOT%\apps\driver\android\app\build\outputs\apk\release\app-release.apk"
if errorlevel 1 (
  echo Signing failed. The password may be wrong. >> "%LOG%"
  goto :failed
)
call "%TOOLS%\apksigner.bat" verify --print-certs "%OUT%" >> "%LOG%" 2>&1 || goto :failed

echo [6/6] Looking for a phone...
"%ADB%" get-state >> "%LOG%" 2>&1
if errorlevel 1 (
  echo No phone is connected. The app file is ready: %OUT%
  goto :done
)
"%ADB%" install -r "%OUT%" > "%TEMP%\kootha-install.txt" 2>&1
type "%TEMP%\kootha-install.txt" >> "%LOG%"
findstr /c:"INSTALL_FAILED_UPDATE_INCOMPATIBLE" "%TEMP%\kootha-install.txt" >nul
if not errorlevel 1 (
  echo.
  echo The phone still has the older test app, which was signed with a test key.
  echo Remove Kootha Driver from the phone once, then run this file again.
  goto :done
)
findstr /b /c:"Success" "%TEMP%\kootha-install.txt" >nul
if errorlevel 1 goto :failed
"%ADB%" shell am start -n com.kootha.driver/.MainActivity >> "%LOG%" 2>&1
echo The new app is on the phone.
:done
echo RESULT OK >> "%LOG%"
echo.
echo Done. App file: %OUT%
pause
exit /b 0

:nofolder
echo %ROOT% was not found.
pause
exit /b 1

:failed
echo RESULT FAILED >> "%LOG%"
echo.
echo It stopped before finishing. Tell Claude: "driver app failed". Claude can read the log.
pause
exit /b 1

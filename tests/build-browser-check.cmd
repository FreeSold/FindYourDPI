@echo off
setlocal
pushd "%~dp0"
"%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /platform:x64 /out:BrowserMouse.exe /reference:System.Windows.Forms.dll,System.Drawing.dll BrowserMouse.cs
set "result=%errorlevel%"
popd
exit /b %result%

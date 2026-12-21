@echo off
setlocal
pushd "%~dp0..\windows"
"%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /platform:x64 /codepage:65001 /out:WindowsInput.exe /main:WindowsInput /reference:Microsoft.Web.WebView2.Core.dll,Microsoft.Web.WebView2.WinForms.dll,System.Windows.Forms.dll,System.Drawing.dll AngleLab.cs ..\tests\WindowsInput.cs
set "result=%errorlevel%"
popd
exit /b %result%

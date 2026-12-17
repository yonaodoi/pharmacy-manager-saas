Option Explicit
Dim fso, shell, root, nodeExe, runtimeDir, launcher, url, healthUrl, running, i, healthBody
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://127.0.0.1:4174/"
healthUrl = "http://127.0.0.1:4174/api/health"
nodeExe = "node.exe"
runtimeDir = fso.BuildPath(root, "runtime")
If fso.FileExists(fso.BuildPath(runtimeDir, "node.exe")) Then
  nodeExe = fso.BuildPath(runtimeDir, "node.exe")
  shell.Environment("Process")("PATH") = runtimeDir & ";" & shell.Environment("Process")("PATH")
End If
' Use the installed Node.js directly when it is in the usual place (works even before PATH is refreshed).
If nodeExe = "node.exe" And fso.FileExists(shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe") Then nodeExe = shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
launcher = fso.BuildPath(root, "scripts\start-server.mjs")
running = False

Function IsServerReady()
  On Error Resume Next
  Dim http
  Set http = CreateObject("WinHttp.WinHttpRequest.5.1")
  http.SetTimeouts 300, 300, 700, 700
  http.Open "GET", healthUrl, False
  http.Send
  healthBody = Replace(LCase(http.ResponseText), " ", "")
  IsServerReady = (Err.Number = 0 And http.Status = 200 And InStr(healthBody, """ok"":true") > 0 And InStr(healthBody, """storage"":""central-local-json""") > 0)
  Err.Clear
  On Error GoTo 0
End Function

If IsServerReady() Then
  running = True
Else
  shell.Run Chr(34) & nodeExe & Chr(34) & " " & Chr(34) & launcher & Chr(34), 0, False
  For i = 1 To 120
    WScript.Sleep 500
    If IsServerReady() Then
      running = True
      Exit For
    End If
  Next
End If

If running Then
  shell.Run url, 1, False
Else
  MsgBox "The Pharmacy Manager server did not become ready after 60 seconds." & vbCrLf & vbCrLf & _
    "The sign-in screen will not open until the local server is available." & vbCrLf & _
    "Check port 4174 and this server log:" & vbCrLf & _
    fso.BuildPath(root, "pharmacy-manager-server.log"), vbExclamation, "Pharmacy Manager server not ready"
End If

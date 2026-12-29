param(
  [Parameter(Mandatory)][int]$ProcessId,
  [Parameter(Mandatory)][string]$Target,
  [switch]$Cancel
)
$ErrorActionPreference = 'Stop'
$folder = Get-Item -LiteralPath $Target
$lab = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../.lab')).Path
if ($folder.Parent.FullName -ne $lab -or $folder.Name -notmatch '^picker-[a-zA-Z0-9]{6}$' -or
    $folder.LinkType -or $folder.Parent.LinkType) {
  throw 'Only the disposable test folder is allowed'
}
$client = Get-Process -Id $ProcessId
if ($client.ProcessName -ne 'electron') { throw "Unexpected client process $($client.ProcessName)" }
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class EditorPicker {
  delegate bool WindowProc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowProc proc, IntPtr data);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint msg, IntPtr wp, string text, uint flags, uint timeout, out IntPtr status);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint msg, IntPtr wp, StringBuilder text, uint flags, uint timeout, out IntPtr status);
  public static bool SetFolder(IntPtr dialog,string folder){
    IntPtr field=GetDlgItem(dialog,1152),status;
    if(field==IntPtr.Zero)return false;
    var name=new StringBuilder(64);
    GetClassName(field,name,64);
    if(name.ToString()!="Edit")return false;
    if(SendMessageTimeout(field,12,IntPtr.Zero,folder,2,2000,out status)==IntPtr.Zero)return false;
    var check=new StringBuilder(1024);
    if(SendMessageTimeout(field,13,new IntPtr(check.Capacity),check,2,2000,out status)==IntPtr.Zero)return false;
    return folder==check.ToString();
  }
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int process);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint cmd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  public static string Classes;
  public static IntPtr Find(int process) {
    IntPtr dialog=IntPtr.Zero;
    Classes="";
    EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
      int id,owner;
      GetWindowThreadProcessId(hwnd,out id);
      GetWindowThreadProcessId(GetWindow(hwnd,4),out owner);
      if(id!=process && owner!=process)return true;
      var name=new StringBuilder(128);
      GetClassName(hwnd,name,128);
      Classes+=name.ToString()+" ";
      if(name.ToString()=="#32770" && GetDlgItem(hwnd,1)!=IntPtr.Zero && GetDlgItem(hwnd,2)!=IntPtr.Zero && GetDlgItem(hwnd,1152)!=IntPtr.Zero)dialog=hwnd;
      return true;
    },IntPtr.Zero);
    return dialog;
  }
}
'@
$timer = [Diagnostics.Stopwatch]::StartNew()
do {
  $hwnd = [EditorPicker]::Find($ProcessId)
  if ($hwnd -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 100
} while ($timer.Elapsed.TotalSeconds -lt 6 -and -not $client.HasExited)
if ($hwnd -eq [IntPtr]::Zero) { throw "No Windows folder dialog. Client windows: $([EditorPicker]::Classes)" }
Start-Sleep -Milliseconds 200
function Select-DialogButton([int]$Button) {
  $buttonHwnd = [EditorPicker]::GetDlgItem($hwnd,$Button)
  if ($buttonHwnd -eq [IntPtr]::Zero) { throw 'Missing dialog button' }
  if (-not [EditorPicker]::PostMessage($hwnd,273,[IntPtr]$Button,$buttonHwnd)) { throw 'Cannot select dialog button' }
}
function Test-CurrentFolder {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $element = [System.Windows.Automation.AutomationElement]
  $dialog = $element::FromHandle($hwnd)
  $id = [System.Windows.Automation.PropertyCondition]::new($element::AutomationIdProperty,'1001')
  $bar = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants,$id)
  return $bar -and $bar.Current.ClassName -eq 'ToolbarWindow32' -and $bar.Current.Name.EndsWith($folder.FullName)
}
function Wait-PickerClose([bool]$Navigating=$false) {
  for ($i=0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 100
    if (-not [EditorPicker]::IsWindow($hwnd)) { return }
    # Some Windows versions navigate first. Only confirm again after verifying the address bar.
    if ($Navigating -and $i -ge 6 -and $i % 4 -eq 2 -and (Test-CurrentFolder)) {
      Select-DialogButton 1
      $Navigating = $false
    }
  }
  throw 'Folder picker did not close'
}
try {
  if ($Cancel) {
    Select-DialogButton 2
    Wait-PickerClose
    Write-Output 'Windows folder dialog cancelled'
    return
  }
  $navigating = -not (Test-CurrentFolder)
  if ($navigating) {
    if (-not [EditorPicker]::SetFolder($hwnd,$folder.FullName)) { throw 'Folder path did not match the isolated target' }
    Start-Sleep -Milliseconds 160
  }
  Select-DialogButton 1
  Wait-PickerClose $navigating
  Write-Output 'Windows folder dialog confirmed'
} catch {
  if ([EditorPicker]::IsWindow($hwnd)) { Select-DialogButton 2 }
  throw
}

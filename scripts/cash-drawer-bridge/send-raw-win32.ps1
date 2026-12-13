param(
  [Parameter(Mandatory = $true)]
  [string]$PrinterName,
  [string]$PayloadFile = '',
  [string]$PayloadBase64 = ''
)

$ErrorActionPreference = 'Stop'

$code = @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOW {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }

  [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

  [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern int StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);

  [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static int SendBytes(string printerName, byte[] bytes) {
    IntPtr hPrinter = IntPtr.Zero;
    IntPtr unmanagedPtr = IntPtr.Zero;
    bool docStarted = false;
    bool pageStarted = false;
    try {
      if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero) || hPrinter == IntPtr.Zero) {
        throw new Win32Exception(Marshal.GetLastWin32Error());
      }
      var docInfo = new DOCINFOW {
        pDocName = "FnB POS Raw ESC/POS",
        pDataType = "RAW"
      };
      if (StartDocPrinter(hPrinter, 1, docInfo) <= 0) {
        throw new Win32Exception(Marshal.GetLastWin32Error());
      }
      docStarted = true;
      if (!StartPagePrinter(hPrinter)) {
        throw new Win32Exception(Marshal.GetLastWin32Error());
      }
      pageStarted = true;
      unmanagedPtr = Marshal.AllocCoTaskMem(bytes.Length);
      Marshal.Copy(bytes, 0, unmanagedPtr, bytes.Length);
      int written = 0;
      if (!WritePrinter(hPrinter, unmanagedPtr, bytes.Length, out written)) {
        throw new Win32Exception(Marshal.GetLastWin32Error());
      }
      return written;
    } finally {
      if (unmanagedPtr != IntPtr.Zero) Marshal.FreeCoTaskMem(unmanagedPtr);
      if (pageStarted && hPrinter != IntPtr.Zero) EndPagePrinter(hPrinter);
      if (docStarted && hPrinter != IntPtr.Zero) EndDocPrinter(hPrinter);
      if (hPrinter != IntPtr.Zero) ClosePrinter(hPrinter);
    }
  }
}
"@

try {
  if ([string]::IsNullOrWhiteSpace($PayloadFile) -and [string]::IsNullOrWhiteSpace($PayloadBase64)) {
    throw "Either PayloadFile or PayloadBase64 is required."
  }
  Add-Type -TypeDefinition $code -Language CSharp | Out-Null
  if (-not [string]::IsNullOrWhiteSpace($PayloadFile)) {
    $bytes = [System.IO.File]::ReadAllBytes($PayloadFile)
  } else {
    $bytes = [Convert]::FromBase64String($PayloadBase64)
  }
  if ($bytes.Length -eq 0) {
    throw "Payload is empty."
  }
  $written = [RawPrinterHelper]::SendBytes($PrinterName, $bytes)
  Write-Output $written
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}

param([string]$Title='提醒', [string]$Text='', [string]$Sound='', [int]$Volume=-1, [switch]$Silent)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$played = 'none'
try {
  if ($Silent) {
    $played = 'silent'
  } elseif ($Sound -and (Test-Path $Sound)) {
    $vol = 50; if ($Volume -ge 0 -and $Volume -le 100) { $vol = $Volume }
    try {
      $w = New-Object -ComObject WMPlayer.OCX
      $w.settings.volume = $vol
      $w.settings.mute = $false
      $w.URL = (Resolve-Path $Sound).Path
      Start-Sleep -Milliseconds 1500
      $w.close()
      $played = 'wav@' + $vol
    } catch {
      $p = New-Object System.Media.SoundPlayer $Sound
      $p.Play(); $played = 'wav-sysvol'
    }
  } else {
    [System.Media.SystemSounds]::Exclamation.Play(); $played = 'system'
  }
} catch { $played = 'fail:' + $_.Exception.Message }

# 气泡：优先 WinRT Toast（Win10/11 系统通知，右下角弹出+进通知中心，可靠显示）。
# WinRT 不可用（老系统）退回 NotifyIcon 气泡。
$shown = 'no'
$toastOk = $false
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
  $safeTitle = [System.Security.SecurityElement]::Escape($Title)
  $safeText = [System.Security.SecurityElement]::Escape($Text)
  # 静音模式必须同时把 toast 自身的 audio 关掉：-Silent 只跳过下面的 SystemSounds，
  # 而 Windows 的 toast 会按 <audio src=...> 自己发声（2026-12-22 修）。
  $audioTag = '<audio silent="true"/>'
  if (-not $Silent) { $audioTag = '<audio src="ms-winsoundevent:Notification.Default"/>' }
  $xmlText = "<toast><visual><binding template=`"ToastGeneric`"><text>$safeTitle</text><text>$safeText</text></binding></visual>$audioTag</toast>"
  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
  $xml.LoadXml($xmlText)
  $toast = New-Object Windows.UI.Notifications.ToastNotification($xml)
  # appId 用 PowerShell 的（有开始菜单身份，通知中心能归组）
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe').Show($toast)
  $toastOk = $true
  $shown = 'toast'
} catch { }

if (-not $toastOk) {
  try {
    $n = New-Object System.Windows.Forms.NotifyIcon
    $n.Icon = [System.Drawing.SystemIcons]::Information
    $n.Visible = $true
    $n.ShowBalloonTip(8000, $Title, $Text, [System.Windows.Forms.ToolTipIcon]::Info)
    Start-Sleep -Milliseconds 1200
    $n.Visible = $false
    $n.Dispose()
    $shown = 'balloon'
  } catch { $shown = 'fail:' + $_.Exception.Message }
}
Write-Output ("sound=" + $played + ";notify=" + $shown + ";at=" + (Get-Date -Format 'HH:mm:ss'))

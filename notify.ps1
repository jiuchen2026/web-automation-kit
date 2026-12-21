param([string]$Title='提醒', [string]$Text='', [string]$Sound='', [int]$Volume=-1, [switch]$Silent)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$played = 'none'
try {
  if ($Silent) {
    $played = 'silent'
  } elseif ($Sound -and (Test-Path $Sound)) {
    # 指定了 wav 文件：用 WMP 播放才能独立调音量（不改系统总音量）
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
      # WMP 不可用就退回普通播放（音量跟系统）
      $p = New-Object System.Media.SoundPlayer $Sound
      $p.Play(); $played = 'wav-sysvol'
    }
  } else {
    [System.Media.SystemSounds]::Exclamation.Play(); $played = 'system'
  }
} catch { $played = 'fail:' + $_.Exception.Message }
$shown = 'no'
try {
  $n = New-Object System.Windows.Forms.NotifyIcon
  $n.Icon = [System.Drawing.SystemIcons]::Information
  $n.Visible = $true
  $n.ShowBalloonTip(8000, $Title, $Text, [System.Windows.Forms.ToolTipIcon]::Info)
  Start-Sleep -Milliseconds 1200
  $n.Visible = $false
  $n.Dispose()
  $shown = 'yes'
} catch { $shown = 'fail:' + $_.Exception.Message }
Write-Output ("sound=" + $played + ";balloon=" + $shown + ";at=" + (Get-Date -Format 'HH:mm:ss'))

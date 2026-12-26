# 一键公网发布脚本（统一 8090 端口 + 真实数据预热 + 零下载秒级 HTTPS 公网隧道）
param(
  [int]$Port = 8090,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $ScriptDir
$BackendDir = Join-Path $Root 'data_hub_backend'
$VenvPy = Join-Path $BackendDir '.venv\Scripts\python.exe'
$BinDir = Join-Path $ScriptDir 'bin'
$CfExe = Join-Path $BinDir 'cloudflared.exe'
$UrlFile = Join-Path $ScriptDir 'public_url.txt'
$LogFile = Join-Path $ScriptDir 'tunnel.log'

if (-not (Test-Path $VenvPy)) {
  Write-Host "[ERROR] 未找到 Python 虚拟环境：$VenvPy" -ForegroundColor Red
  exit 1
}

function Test-HubUp {
  try {
    $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/hub/api/health")
    $req.Proxy = $null; $req.Timeout = 2000
    $resp = $req.GetResponse(); $code = [int]$resp.StatusCode; $resp.Close()
    return ($code -eq 200)
  } catch { return $false }
}

if (-not (Test-HubUp)) {
  Write-Host "[1/4] 正在启动统一网站与数据中枢服务 (http://127.0.0.1:$Port)..." -ForegroundColor Cyan
  Start-Process -FilePath $VenvPy -ArgumentList @('-m','uvicorn','app.main:app','--host','127.0.0.1','--port',"$Port") -WorkingDirectory $BackendDir -WindowStyle Minimized
  for ($i = 0; $i -lt 20; $i++) {
    if (Test-HubUp) { break }
    Start-Sleep -Milliseconds 500
  }
} else {
  Write-Host "[1/4] 统一 8090 服务已在运行中。" -ForegroundColor Green
}

if (-not (Test-HubUp)) {
  Write-Host "[ERROR] 8090 服务启动失败，请检查端口占用。" -ForegroundColor Red
  exit 1
}

Write-Host "[2/4] 正在预热采集真实行情（含北证50）、财经新闻、官方政策与六大产业数据..." -ForegroundColor Cyan
foreach ($cat in @('A_market','B_capital','C_news','D_policy','F_industry','G_global')) {
  try {
    $body = (@{ category = $cat; force = $true } | ConvertTo-Json -Compress)
    $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/hub/api/collector/run")
    $req.Proxy = $null; $req.Method = 'POST'; $req.ContentType = 'application/json; charset=utf-8'; $req.Timeout = 25000
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
    $req.ContentLength = $bytes.Length
    $st = $req.GetRequestStream(); $st.Write($bytes, 0, $bytes.Length); $st.Close()
    $resp = $req.GetResponse(); $resp.Close()
  } catch {}
}
try {
  $body = (@{ topic = '今日市场全景复盘'; sector_key = '' } | ConvertTo-Json -Compress)
  $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/hub/api/ai-analysis/generate")
  $req.Proxy = $null; $req.Method = 'POST'; $req.ContentType = 'application/json; charset=utf-8'; $req.Timeout = 15000
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
  $req.ContentLength = $bytes.Length
  $st = $req.GetRequestStream(); $st.Write($bytes, 0, $bytes.Length); $st.Close()
  $resp = $req.GetResponse(); $resp.Close()
} catch {}

# 3. 建立公网 HTTPS 隧道（优先本机已安装的 cloudflared；否则使用系统内置 OpenSSH 零下载秒连 localhost.run）
Remove-Item $LogFile,$UrlFile -Force -ErrorAction SilentlyContinue
$publicUrl = ''

$cfCmd = Get-Command cloudflared -ErrorAction SilentlyContinue
$useCf = $false
if ($cfCmd) {
  $CfExe = $cfCmd.Source; $useCf = $true
} elseif (Test-Path 'C:\Program Files (x86)\cloudflared\cloudflared.exe') {
  $CfExe = 'C:\Program Files (x86)\cloudflared\cloudflared.exe'; $useCf = $true
} elseif (Test-Path 'C:\Program Files\cloudflared\cloudflared.exe') {
  $CfExe = 'C:\Program Files\cloudflared\cloudflared.exe'; $useCf = $true
} elseif ((Test-Path $CfExe) -and ((Get-Item $CfExe).Length -gt 20000000)) {
  $useCf = $true
}

if ($useCf) {
  Write-Host "[3/4] 使用 Cloudflare Tunnel 建立公网 HTTPS 隧道..." -ForegroundColor Cyan
  Get-Process -Name cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Process -FilePath $CfExe -ArgumentList @('tunnel','--no-autoupdate','--url',"http://127.0.0.1:$Port",'--logfile',"$LogFile") -WindowStyle Minimized
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $LogFile) {
      $txt = Get-Content -Path $LogFile -Raw -ErrorAction SilentlyContinue
      if ($txt -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $publicUrl = $Matches[0]; break }
    }
  }
} else {
  Write-Host "[3/4] 使用 Windows 内置 OpenSSH 建立零下载公网 HTTPS 隧道 (localhost.run)..." -ForegroundColor Cyan
  $sshExe = 'C:\Windows\System32\OpenSSH\ssh.exe'
  Start-Process -FilePath $sshExe -ArgumentList @('-o','StrictHostKeyChecking=no','-o','ServerAliveInterval=30','-R',"80:127.0.0.1:$Port",'nokey@localhost.run') -RedirectStandardOutput $LogFile -WindowStyle Minimized
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $LogFile) {
      $txt = Get-Content -Path $LogFile -Raw -ErrorAction SilentlyContinue
      if ($txt -match 'https://[a-z0-9.-]+\.lhr\.life') { $publicUrl = $Matches[0]; break }
    }
  }
}

if ($publicUrl) {
  [System.IO.File]::WriteAllText($UrlFile, $publicUrl, [System.Text.Encoding]::UTF8)
  Write-Host ""
  Write-Host "============================================================================" -ForegroundColor Green
  Write-Host "  网站已成功公开！任何人都可以在手机或电脑浏览器输入以下公网 HTTPS 网址观看：" -ForegroundColor Green
  Write-Host ""
  Write-Host "  网站主页:            $publicUrl/" -ForegroundColor Yellow
  Write-Host "  11类数据中心:        $publicUrl/data-hub.html" -ForegroundColor Yellow
  Write-Host "  每日大盘实时分析台:  $publicUrl/news.html" -ForegroundColor Yellow
  Write-Host "  AI 智能分析中心:     $publicUrl/ai-analysis.html" -ForegroundColor Yellow
  Write-Host "  六大重点产业链追踪:  $publicUrl/industry-chain.html" -ForegroundColor Yellow
  Write-Host "  本地直连地址:        http://127.0.0.1:$Port/data-hub.html" -ForegroundColor Cyan
  Write-Host "============================================================================" -ForegroundColor Green
  Write-Host "  安全保护已开启：公网访客为只读浏览模式，无法篡改白名单或读取服务端密钥。" -ForegroundColor Gray
  if (-not $NoBrowser) {
    Start-Process "$publicUrl/data-hub.html"
  }
} else {
  Write-Host "[WARN] 未能获取到公网隧道网址，请查看日志：$LogFile" -ForegroundColor Yellow
  Write-Host "本地统一地址现已可用：http://127.0.0.1:$Port/data-hub.html" -ForegroundColor Cyan
}

# 检测原动态网站可用端口：
# 1. 优先复用已经在运行的李氏动态网站服务 (ldx-v3-dynamic-web)
# 2. 若 8080 被第三方程序（如 Steam 调试端口）占用，则自动顺延至首个空闲端口 (8081/8082/8083)
param(
  [int[]]$CandidatePorts = @(8080, 8081, 8082, 8083)
)

$ProgressPreference = 'SilentlyContinue'

function Test-IsOurWebServer([int]$p) {
  try {
    $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$p/api/status")
    $req.Proxy = $null
    $req.Timeout = 1000
    $resp = $req.GetResponse()
    $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
    $body = $sr.ReadToEnd()
    $sr.Close(); $resp.Close()
    return ($body -match 'ldx-v3-dynamic-web')
  } catch {
    return $false
  }
}

function Test-PortFree([int]$p) {
  $tcp = $null
  try {
    $tcp = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
    $tcp.Start()
    return $true
  } catch {
    return $false
  } finally {
    if ($tcp) { try { $tcp.Stop() } catch {} }
  }
}

# 第一轮：优先检查是否已有本项目的动态网站在运行
foreach ($p in $CandidatePorts) {
  if (Test-IsOurWebServer $p) {
    Write-Output "REUSE:$p"
    exit 0
  }
}

# 第二轮：寻找首个未被第三方占用的空闲端口
foreach ($p in $CandidatePorts) {
  if (Test-PortFree $p) {
    Write-Output "START:$p"
    exit 0
  }
}

Write-Output "FAIL:0"
exit 1

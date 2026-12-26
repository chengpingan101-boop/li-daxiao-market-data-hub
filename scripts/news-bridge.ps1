# 《李大霄投资战略（第三版）》权威财经新闻本地实时桥接服务（Windows PowerShell 原生，无需 Python/Node）
# 功能：实时抓取 人民网/人民日报财经 (finance.people.com.cn) 与 央视网/央视财经 (news.cctv.com) 最新财经新闻，
#       在 http://127.0.0.1:8788/api/news 提供标准 UTF-8 JSON（允许本地 news.html 跨域直连）。

param(
  [int]$Port = 8788
)

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Get-DecodedHtml {
  param([string]$Url)
  $wc = New-Object System.Net.WebClient
  $wc.Headers.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
  $bytes = $wc.DownloadData($Url)
  $asciiHead = [System.Text.Encoding]::ASCII.GetString($bytes, 0, [Math]::Min($bytes.Length, 1600)).ToLower()
  if ($asciiHead -match 'charset\s*=\s*["'']?(gb2312|gbk|gb18030)') {
    return [System.Text.Encoding]::GetEncoding("GB18030").GetString($bytes)
  }
  return [System.Text.Encoding]::UTF8.GetString($bytes)
}

function Strip-Html {
  param([string]$Text)
  if (-not $Text) { return "" }
  $t = [regex]::Replace($Text, '<[^>]+>', '')
  $t = [System.Net.WebUtility]::HtmlDecode($t)
  return ($t -replace '\s+', ' ').Trim()
}

function Fetch-PeoplesDailyFinance {
  $items = @()
  $seen = @{}
  $urls = @(
    "http://finance.people.com.cn/GB/70846/index.html",
    "http://finance.people.com.cn/"
  )

  foreach ($pageUrl in $urls) {
    try {
      $html = Get-DecodedHtml -Url $pageUrl
      # 匹配人民网标准新闻条目链接：/n1/YYYY/MMDD/cXXXX-XXXXXX.html
      $pattern = '<a[^>]+href=["'']((?:https?://finance\.people\.com\.cn)?/n1/\d{4}/\d{4}/[^"'']+\.html)["''][^>]*>(.*?)</a>'
      $matches = [regex]::Matches($html, $pattern, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Singleline)

      foreach ($m in $matches) {
        $href = $m.Groups[1].Value.Trim()
        if ($href.StartsWith("/")) { $href = "http://finance.people.com.cn$href" }
        $title = Strip-Html $m.Groups[2].Value
        if ($title.Length -lt 8 -or $seen.ContainsKey($href)) { continue }
        $seen[$href] = $true

        $dateStr = (Get-Date).ToString("MM-dd")
        if ($href -match '/n1/(\d{4})/(\d{2})(\d{2})/') {
          $dateStr = "$($Matches[2])-$($Matches[3])"
        }

        $items += [PSCustomObject]@{
          id       = "people_" + [Math]::Abs($href.GetHashCode())
          channel  = "people"
          source   = "人民日报 · 人民网财经"
          time     = $dateStr
          title    = $title
          summary  = "来源：人民网财经频道（finance.people.com.cn）实时抓取"
          url      = $href
        }
        if ($items.Count -ge 16) { break }
      }
    } catch {
      Write-Host "[人民网抓取警告] $pageUrl : $($_.Exception.Message)" -ForegroundColor Yellow
    }
    if ($items.Count -ge 16) { break }
  }
  return $items
}

function Fetch-CctvFinance {
  $items = @()
  $endpoints = @(
    @{ url = "https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/economy_zixun_1.jsonp"; cb = "economy_zixun" },
    @{ url = "https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/economy_1.jsonp"; cb = "economy" }
  )

  foreach ($ep in $endpoints) {
    try {
      $raw = Get-DecodedHtml -Url $ep.url
      $prefix = "$($ep.cb)("
      $startIdx = $raw.IndexOf($prefix)
      if ($startIdx -ge 0) {
        $jsonText = $raw.Substring($startIdx + $prefix.Length).Trim()
        if ($jsonText.EndsWith(");")) { $jsonText = $jsonText.Substring(0, $jsonText.Length - 2) }
        elseif ($jsonText.EndsWith(")")) { $jsonText = $jsonText.Substring(0, $jsonText.Length - 1) }

        $parsed = $jsonText | ConvertFrom-Json
        $list = $parsed.data.list
        if ($list) {
          foreach ($it in $list) {
            $title = Strip-Html $it.title
            if ($title.Length -lt 6) { continue }
            $brief = Strip-Html $it.brief
            $tStr = ""
            if ($it.focus_date) {
              $fd = [string]$it.focus_date
              if ($fd.Length -ge 16) { $tStr = $fd.Substring(11, 5) } else { $tStr = $fd }
            } else {
              $tStr = (Get-Date).ToString("HH:mm")
            }

            $items += [PSCustomObject]@{
              id      = "cctv_" + [string]$it.id
              channel = "cctv"
              source  = "央视新闻 · 央视网财经"
              time    = $tStr
              title   = $title
              summary = $(if ($brief) { $brief } else { "来源：央视网经济频道（jingji.cctv.com）实时抓取" })
              url     = [string]$it.url
            }
            if ($items.Count -ge 16) { break }
          }
        }
      }
    } catch {
      Write-Host "[央视财经抓取警告] $($ep.url) : $($_.Exception.Message)" -ForegroundColor Yellow
    }
    if ($items.Count -ge 16) { break }
  }
  return $items
}

$script:CacheJson = $null
$script:CacheAt = [DateTime]::MinValue

$prefixUrl = "http://127.0.0.1:$Port/"
$tcp = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)

try {
  $tcp.Start()
} catch {
  Write-Host "启动监听失败，请检查端口 $Port 是否被占用：$($_.Exception.Message)" -ForegroundColor Red
  exit 1
}

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " 李氏每日大盘分析台 · 人民日报 & 央视新闻 实时桥接服务已启动" -ForegroundColor Green
Write-Host " 监听地址: $prefixUrl" -ForegroundColor Cyan
Write-Host " 请打开 news.html 即可自动接入人民网与央视财经实时新闻流！" -ForegroundColor Yellow
Write-Host " 按 Ctrl+C 停止服务。" -ForegroundColor Gray
Write-Host "============================================================" -ForegroundColor Cyan

try {
  while ($true) {
    $client = $tcp.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $stream.ReadTimeout = 3000
      $buf = New-Object byte[] 4096
      $n = $stream.Read($buf, 0, $buf.Length)
      if ($n -le 0) { continue }
      $reqText = [System.Text.Encoding]::ASCII.GetString($buf, 0, $n)
      $firstLine = ($reqText -split "`r`n")[0]
      $parts = $firstLine.Split(" ")
      if ($parts.Length -lt 2) { continue }

      $method = $parts[0].ToUpper()
      $rawTarget = $parts[1]
      $qIdx = $rawTarget.IndexOf("?")
      $path = if ($qIdx -ge 0) { $rawTarget.Substring(0, $qIdx).ToLower() } else { $rawTarget.ToLower() }
      $query = if ($qIdx -ge 0) { $rawTarget.Substring($qIdx + 1) } else { "" }

      if ($method -eq "OPTIONS") {
        $h = "HTTP/1.1 204 No Content`r`nAccess-Control-Allow-Origin: *`r`nAccess-Control-Allow-Methods: GET, OPTIONS`r`nConnection: close`r`n`r`n"
        $hb = [System.Text.Encoding]::ASCII.GetBytes($h)
        $stream.Write($hb, 0, $hb.Length)
        continue
      }

      $status = "200 OK"
      $forceRefresh = ($query -match "force=1")
      if ($path -eq "/api/health") {
        $payload = '{"ok":true,"service":"ldx-official-news-bridge"}'
      } elseif ($path -eq "/api/news") {
        $now = Get-Date
        if (-not $forceRefresh -and $script:CacheJson -and (($now - $script:CacheAt).TotalSeconds -lt 45)) {
          $payload = $script:CacheJson
        } else {
          Write-Host "[$($now.ToString('HH:mm:ss'))] 正在拉取人民网财经与央视网财经最新新闻..." -ForegroundColor White
          $people = @(Fetch-PeoplesDailyFinance)
          $cctv = @(Fetch-CctvFinance)
          Write-Host "  -> 人民网财经: $($people.Count) 条 | 央视财经: $($cctv.Count) 条" -ForegroundColor Green
          $obj = [PSCustomObject]@{
            ok        = $true
            updatedAt = $now.ToString("yyyy-MM-dd HH:mm:ss")
            people    = $people
            cctv      = $cctv
          }
          $payload = $obj | ConvertTo-Json -Depth 6 -Compress
          $script:CacheJson = $payload
          $script:CacheAt = $now
        }
      } else {
        $status = "404 Not Found"
        $payload = '{"ok":false,"error":"Not Found"}'
      }

      $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
      $hdr = "HTTP/1.1 $status`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: $($bodyBytes.Length)`r`nAccess-Control-Allow-Origin: *`r`nConnection: close`r`n`r`n"
      $hdrBytes = [System.Text.Encoding]::ASCII.GetBytes($hdr)
      $stream.Write($hdrBytes, 0, $hdrBytes.Length)
      $stream.Write($bodyBytes, 0, $bodyBytes.Length)
      $stream.Flush()
    } catch {} finally {
      $client.Close()
    }
  }
} finally {
  $tcp.Stop()
}

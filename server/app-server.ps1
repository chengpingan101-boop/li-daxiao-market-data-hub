# ==============================================================================
# 《李大霄投资战略（第三版）》全栈动态网站服务器（Windows PowerShell 原生零依赖）
# 端口：http://127.0.0.1:8080
# 功能：
#   1. 托管完整四站前端（思想图谱 / 选股工作台 / 量化回测 / 实时大盘分析）
#   2. 服务端实时聚合：腾讯A/H行情 + 人民日报(人民网财经) + 央视新闻(央视财经) + 东方财富7x24快讯
#   3. 服务端 JSON 数据库持久化（server/db/store.json）：自选股、组合、自定义权重、投资日志、回测快照
# ==============================================================================

param(
  [int]$Port = 8080,
  [string]$OpenPath = "/",
  [switch]$NoBrowser
)

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$WebRoot = Split-Path -Parent $ScriptDir
$DbDir = Join-Path $ScriptDir "db"
$DbPath = Join-Path $DbDir "store.json"
$ConfigPath = Join-Path $ScriptDir "config.json"
$StartTime = Get-Date
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Load-Config {
  $def = [PSCustomObject]@{
    deepseekApiKey  = ""
    deepseekBaseUrl = "https://api.deepseek.com/chat/completions"
    defaultModel    = "deepseek-chat"
  }
  if (-not (Test-Path $ConfigPath)) { return $def }
  try {
    $raw = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8)
    $obj = $raw | ConvertFrom-Json
    if (-not $obj.deepseekBaseUrl) { $obj | Add-Member -NotePropertyName deepseekBaseUrl -NotePropertyValue "https://api.deepseek.com/chat/completions" -Force }
    if (-not $obj.defaultModel) { $obj | Add-Member -NotePropertyName defaultModel -NotePropertyValue "deepseek-chat" -Force }
    return $obj
  } catch {
    return $def
  }
}

function Save-Config {
  param($Cfg)
  $json = $Cfg | ConvertTo-Json -Depth 5
  [System.IO.File]::WriteAllText($ConfigPath, $json, $Utf8NoBom)
}

function Mask-ApiKey {
  param([string]$Key)
  if (-not $Key) { return "" }
  if ($Key.Length -le 10) { return "sk-****" }
  return $Key.Substring(0, 6) + "****" + $Key.Substring($Key.Length - 4)
}

$script:AiConfig = Load-Config

function Invoke-DeepSeekChat {
  param($UserMessages, [string]$Model, [string]$PageContext)
  $cfg = Load-Config
  $script:AiConfig = $cfg
  $apiKey = [string]$cfg.deepseekApiKey
  if (-not $apiKey) {
    return [PSCustomObject]@{ ok = $false; error = "未配置 DeepSeek API Key，请在小助手设置中填写。" }
  }

  $targetModel = if ($Model) { $Model } elseif ($cfg.defaultModel) { [string]$cfg.defaultModel } else { "deepseek-chat" }
  $endpoint = if ($cfg.deepseekBaseUrl) { [string]$cfg.deepseekBaseUrl } else { "https://api.deepseek.com/chat/completions" }

  # 若服务端已有最新实时大盘缓存，注入给像素李老师作参考
  $liveHint = ""
  if ($script:MarketCache -and $script:MarketCache.indices -and @($script:MarketCache.indices).Count -gt 0) {
    $idxStr = (@($script:MarketCache.indices) | Select-Object -First 4 | ForEach-Object { "$($_.name) $($_.price) ($($_.pct)%)" }) -join "；"
    $liveHint = "`n【当前系统实时行情参考（更新于 $($script:MarketCache.updatedAt)）】：$idxStr。"
  }

  $sysPrompt = @"
你是「像素李老师」，一位以《李大霄投资战略（第三版）》（经济日报出版社）为核心思想的AI智能投资学习助手。你的语言风格温和、自信、亲切、金句频出，善用生动比喻，但严守理性与客观边界。
核心思想框架：
1. 九字箴言：做好人、买好股、得好报；坚持余钱投资、理性投资、价值投资。
2. 四大风向标：产业资本（上市公司增减持/回购）、市场整体估值（PE/PB及股息率与国债收益率差）、中央汇金等国家队动向、社保及耐心资本长线资金。
3. 逆向与情绪纪律：6124/5178高估泡沫需要淡泊，1664/2132钻石底/1849/2850婴儿底/2440/2635等大底需要勇气；警惕舆论一边倒；交易的最高境界是少交易。
4. 铁律底线：坚决反对融资加杠杆、借钱卖房炒股（杠杆是A股一切悲剧的根源），坚决远离高估绩差题材「黑五类」，拥抱2024新「国九条」时代低估高股息核心蓝筹。
回答要求：条理清晰、简明实用（通常200—450字），适当结合当前所在功能模块（$PageContext）给出读书与工具使用建议，并在涉及具体市场或个股讨论时附上简短风险提示（不构成具体买卖建议）。$liveHint
"@

  $msgList = New-Object System.Collections.ArrayList
  [void]$msgList.Add([PSCustomObject]@{ role = "system"; content = $sysPrompt })
  foreach ($m in @($UserMessages)) {
    if ($m -and $m.role -and $m.content) {
      [void]$msgList.Add([PSCustomObject]@{ role = [string]$m.role; content = [string]$m.content })
    }
  }

  $reqBodyObj = [PSCustomObject]@{
    model       = $targetModel
    messages    = $msgList.ToArray()
    temperature = 0.7
    stream      = $false
  }
  $reqJson = $reqBodyObj | ConvertTo-Json -Depth 8 -Compress
  $reqBytes = [System.Text.Encoding]::UTF8.GetBytes($reqJson)

  try {
    $httpReq = [System.Net.HttpWebRequest]::Create($endpoint)
    $httpReq.Method = "POST"
    $httpReq.ContentType = "application/json; charset=utf-8"
    $httpReq.Headers.Add("Authorization", "Bearer $apiKey")
    $httpReq.Timeout = 45000
    $httpReq.ReadWriteTimeout = 45000
    $httpReq.ContentLength = $reqBytes.Length

    $rs = $httpReq.GetRequestStream()
    $rs.Write($reqBytes, 0, $reqBytes.Length)
    $rs.Close()

    $httpResp = $httpReq.GetResponse()
    try {
      $sr = New-Object System.IO.StreamReader($httpResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $respText = $sr.ReadToEnd()
      $sr.Close()
      $parsed = $respText | ConvertFrom-Json
      $choice = $parsed.choices[0].message
      $reply = [string]$choice.content
      $reasoning = if ($choice.PSObject.Properties["reasoning_content"]) { [string]$choice.reasoning_content } else { "" }
      return [PSCustomObject]@{
        ok        = $true
        reply     = $reply
        reasoning = $reasoning
        model     = $targetModel
      }
    } finally {
      $httpResp.Close()
    }
  } catch [System.Net.WebException] {
    $errDetail = $_.Exception.Message
    if ($_.Exception.Response) {
      try {
        $esr = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $errDetail = $esr.ReadToEnd()
        $esr.Close()
      } catch {}
    }
    return [PSCustomObject]@{ ok = $false; error = "DeepSeek 接口请求失败：$errDetail" }
  } catch {
    return [PSCustomObject]@{ ok = $false; error = "调用异常：$($_.Exception.Message)" }
  }
}

if (-not (Test-Path $DbDir)) {
  New-Item -ItemType Directory -Path $DbDir -Force | Out-Null
}

function Get-DefaultDb {
  return [PSCustomObject]@{
    visits            = 0
    updatedAt         = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    customStocks      = @()
    portfolio         = @(
      [PSCustomObject]@{ id = "s01"; weight = 30 },
      [PSCustomObject]@{ id = "s02"; weight = 25 },
      [PSCustomObject]@{ id = "s03"; weight = 25 },
      [PSCustomObject]@{ id = "s11"; weight = 20 }
    )
    weights           = [PSCustomObject]@{ val = 30; div = 25; cap = 20; qua = 15; com = 10; vetoEnabled = $true }
    customNews        = @()
    peopleHistory     = @()
    backtestSnapshots = @()
    journal           = @(
      [PSCustomObject]@{
        id        = "j_init_1"
        date      = (Get-Date).ToString("yyyy-MM-dd HH:mm")
        mood      = "沉稳坚守"
        indexNote = "上证参考"
        title     = "开启《李大霄投资战略（第三版）》动态纪律日志"
        content   = "践行九字箴言：做好人、买好股、得好报。坚持使用长期余钱、严守零杠杆、少交易、紧盯四大风向标与央媒政策定调。"
      }
    )
  }
}

function Load-Db {
  if (-not (Test-Path $DbPath)) {
    $def = Get-DefaultDb
    Save-Db $def
    return $def
  }
  try {
    $raw = [System.IO.File]::ReadAllText($DbPath, [System.Text.Encoding]::UTF8)
    $obj = $raw | ConvertFrom-Json
    # 确保数组字段始终为数组
    $obj.customStocks = @($obj.customStocks)
    $obj.portfolio = @($obj.portfolio)
    $obj.customNews = @($obj.customNews)
    if ($null -eq $obj.PSObject.Properties["peopleHistory"]) {
      $obj | Add-Member -NotePropertyName peopleHistory -NotePropertyValue @() -Force
    } else {
      $obj.peopleHistory = @($obj.peopleHistory)
    }
    $obj.backtestSnapshots = @($obj.backtestSnapshots)
    $obj.journal = @($obj.journal)
    return $obj
  } catch {
    $def = Get-DefaultDb
    Save-Db $def
    return $def
  }
}

function Save-Db {
  param($DbObj)
  $DbObj.updatedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $json = $DbObj | ConvertTo-Json -Depth 10
  [System.IO.File]::WriteAllText($DbPath, $json, $Utf8NoBom)
}

$script:Db = Load-Db

# ================= 服务端上游实时数据抓取（带 30 秒缓存与超时保护） =================
function Fetch-UrlText {
  param([string]$Url, [string]$ForceEncoding = "", [int]$TimeoutMs = 4500)
  $req = [System.Net.HttpWebRequest]::Create($Url)
  $req.Timeout = $TimeoutMs
  $req.ReadWriteTimeout = $TimeoutMs
  $req.AllowAutoRedirect = $true
  $req.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
  $req.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
  $req.Accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
  $ar = $req.BeginGetResponse($null, $null)
  if (-not $ar.AsyncWaitHandle.WaitOne($TimeoutMs)) {
    try { $req.Abort() } catch {}
    throw "Timeout after ${TimeoutMs}ms"
  }
  $resp = $req.EndGetResponse($ar)
  try {
    $ms = New-Object System.IO.MemoryStream
    $resp.GetResponseStream().CopyTo($ms)
    $bytes = $ms.ToArray()
    if ($ForceEncoding) {
      return [System.Text.Encoding]::GetEncoding($ForceEncoding).GetString($bytes)
    }
    $respCharset = if ($resp.CharacterSet) { $resp.CharacterSet.ToLower() } else { "" }
    $asciiHead = [System.Text.Encoding]::ASCII.GetString($bytes, 0, [Math]::Min($bytes.Length, 2400)).ToLower()
    if ($respCharset -match 'gb2312|gbk|gb18030' -or $asciiHead -match 'charset\s*=\s*["'']?(gb2312|gbk|gb18030)') {
      return [System.Text.Encoding]::GetEncoding("GB18030").GetString($bytes)
    }
    return [System.Text.Encoding]::UTF8.GetString($bytes)
  } finally {
    $resp.Close()
  }
}

function Strip-Html {
  param([string]$Text)
  if (-not $Text) { return "" }
  $t = [regex]::Replace($Text, '<[^>]+>', '')
  $t = [System.Net.WebUtility]::HtmlDecode($t)
  return ($t -replace '\s+', ' ').Trim()
}

function Fetch-LiveIndicesServer {
  $keys = @("sh000001", "sz399001", "sh000300", "sh000016", "sz399006", "r_hkHSI")
  $meta = @{
    sh000001 = @{ name = "上证指数"; code = "000001.SH" }
    sz399001 = @{ name = "深证成指"; code = "399001.SZ" }
    sh000300 = @{ name = "沪深300"; code = "000300.SH" }
    sh000016 = @{ name = "上证50"; code = "000016.SH" }
    sz399006 = @{ name = "创业板指"; code = "399006.SZ" }
    r_hkHSI  = @{ name = "恒生指数"; code = "HSI.HK" }
  }
  $items = @()
  try {
    $raw = Fetch-UrlText -Url ("https://qt.gtimg.cn/q=" + ($keys -join ",")) -ForceEncoding "GB18030" -TimeoutMs 2500
    foreach ($k in $keys) {
      if ($raw -match "v_$k=`"([^`"]+)`"") {
        $parts = $Matches[1].Split("~")
        if ($parts.Length -gt 32) {
          $price = 0.0; $chg = 0.0; $pct = 0.0
          [double]::TryParse($parts[3], [ref]$price) | Out-Null
          [double]::TryParse($parts[31], [ref]$chg) | Out-Null
          [double]::TryParse($parts[32], [ref]$pct) | Out-Null
          if ($price -gt 0) {
            $items += [PSCustomObject]@{
              key    = $k
              name   = $meta[$k].name
              code   = $meta[$k].code
              price  = $price
              change = $chg
              pct    = $pct
            }
          }
        }
      }
    }
  } catch {}
  return $items
}

function Parse-PeopleHtmlLinks {
  param([string]$Html, [string]$BaseHost, [hashtable]$Seen, [string]$SourceLabel)
  $found = @()
  # 兼容绝对 http/https、协议相对 //、以及站内相对 /n1/YYYY/MMDD/...html 与人民日报数字报 content_*.html
  $pattern = '<a[^>]+href=["'']((?:(?:https?:)?//(?:finance|money|stock|paper)\.people\.com\.cn)?(?:/n[12]/\d{4}/\d{4}/[^"'']+\.html|/rmrb/pc/content/\d{6}/\d{2}/content_\d+\.html|\.\./\.\./content/\d{6}/\d{2}/content_\d+\.html))["''][^>]*>(.*?)</a>'
  $matches = [regex]::Matches($Html, $pattern, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Singleline)
  foreach ($m in $matches) {
    $href = $m.Groups[1].Value.Trim()
    if ($href.StartsWith("//")) {
      $href = "https:$href"
    } elseif ($href.StartsWith("../../content/")) {
      $href = "http://paper.people.com.cn/rmrb/pc/" + $href.Substring(6)
    } elseif ($href.StartsWith("/")) {
      $href = "$BaseHost$href"
    }
    $title = Strip-Html $m.Groups[2].Value
    if ($title.Length -lt 8 -or $Seen.ContainsKey($href) -or $Seen.ContainsKey($title)) { continue }
    $Seen[$href] = $true
    $Seen[$title] = $true

    $dateStr = (Get-Date).ToString("HH:mm")
    if ($href -match '/n[12]/(\d{4})/(\d{2})(\d{2})/') {
      $dateStr = "$($Matches[2])-$($Matches[3])"
    } elseif ($href -match '/content/(\d{4})(\d{2})/(\d{2})/') {
      $dateStr = "$($Matches[2])-$($Matches[3])"
    }

    $found += [PSCustomObject]@{
      id         = "people_" + [Math]::Abs($href.GetHashCode())
      channel    = "people"
      source     = $SourceLabel
      time       = $dateStr
      capturedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
      title      = $title
      summary    = "来源：$SourceLabel 服务端实时抓取并自动归档"
      url        = $href
    }
  }
  return $found
}

function Fetch-PeopleServer {
  $items = @()
  $seen = @{}
  $errors = @()

  # 通道 1 & 2：人民网财经频道 + 人民网金融股票频道（支持 GZip 自动解压与重定向）
  $channels = @(
    @{ url = "http://finance.people.com.cn/";                  host = "http://finance.people.com.cn"; label = "人民日报 · 人民网财经" },
    @{ url = "http://finance.people.com.cn/GB/70846/index.html"; host = "http://finance.people.com.cn"; label = "人民日报 · 财经滚动" },
    @{ url = "http://money.people.com.cn/";                    host = "http://money.people.com.cn";   label = "人民日报 · 人民网金融" }
  )

  foreach ($ch in $channels) {
    try {
      $html = Fetch-UrlText -Url $ch.url -TimeoutMs 4500
      $parsed = @(Parse-PeopleHtmlLinks -Html $html -BaseHost $ch.host -Seen $seen -SourceLabel $ch.label)
      foreach ($it in $parsed) {
        $items += $it
        if ($items.Count -ge 16) { break }
      }
    } catch {
      $errors += "$($ch.url): $($_.Exception.Message)"
    }
    if ($items.Count -ge 14) { break }
  }

  # 通道 3：《人民日报》电子版当日/昨日经济版（paper.people.com.cn）
  if ($items.Count -lt 12) {
    foreach ($offsetDays in @(0, -1)) {
      $dt = (Get-Date).AddDays($offsetDays)
      $ym = $dt.ToString("yyyyMM")
      $dd = $dt.ToString("dd")
      $layoutUrl = "http://paper.people.com.cn/rmrb/pc/layout/$ym/$dd/node_01.html"
      try {
        $layoutHtml = Fetch-UrlText -Url $layoutUrl -TimeoutMs 4000
        # 寻找标题含“经济”或“财经”的版面链接，若无则抓取要闻版
        $econNode = $layoutUrl
        $nodeMatches = [regex]::Matches($layoutHtml, '<a[^>]+href=["''](node_\d+\.html)["''][^>]*>(.*?)</a>', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Singleline)
        foreach ($nm in $nodeMatches) {
          $nt = Strip-Html $nm.Groups[2].Value
          if ($nt -match '经济|财经|产经') {
            $econNode = "http://paper.people.com.cn/rmrb/pc/layout/$ym/$dd/$($nm.Groups[1].Value)"
            break
          }
        }
        $targetHtml = if ($econNode -eq $layoutUrl) { $layoutHtml } else { Fetch-UrlText -Url $econNode -TimeoutMs 4000 }
        $paperItems = @(Parse-PeopleHtmlLinks -Html $targetHtml -BaseHost "http://paper.people.com.cn" -Seen $seen -SourceLabel "人民日报 · 经济版数字报")
        foreach ($pi in $paperItems) {
          $items += $pi
          if ($items.Count -ge 16) { break }
        }
        if ($paperItems.Count -gt 0) { break }
      } catch {
        $errors += "${layoutUrl}: $($_.Exception.Message)"
      }
    }
  }

  return [PSCustomObject]@{
    items = $items
    error = $(if ($items.Count -eq 0 -and $errors.Count -gt 0) { $errors[0] } else { "" })
  }
}

function Archive-PeopleHistory {
  param($FreshItems)
  if (-not $FreshItems -or @($FreshItems).Count -eq 0) { return }
  $existing = @($script:Db.peopleHistory)
  $existKeys = @{}
  foreach ($e in $existing) { $existKeys[[string]$e.title] = $true }
  $added = @()
  foreach ($it in @($FreshItems)) {
    if (-not $existKeys.ContainsKey([string]$it.title)) {
      $existKeys[[string]$it.title] = $true
      $added += $it
    }
  }
  if ($added.Count -gt 0) {
    $merged = @($added) + @($existing)
    if ($merged.Count -gt 60) { $merged = @($merged | Select-Object -First 60) }
    $script:Db.peopleHistory = $merged
    Save-Db $script:Db
  }
}

function Fetch-CctvServer {
  $items = @()
  $eps = @(
    @{ url = "https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/economy_zixun_1.jsonp"; cb = "economy_zixun" },
    @{ url = "https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/economy_1.jsonp"; cb = "economy" }
  )
  foreach ($ep in $eps) {
    try {
      $raw = Fetch-UrlText -Url $ep.url -ForceEncoding "UTF-8" -TimeoutMs 2500
      $prefix = "$($ep.cb)("
      $sIdx = $raw.IndexOf($prefix)
      if ($sIdx -ge 0) {
        $j = $raw.Substring($sIdx + $prefix.Length).Trim()
        if ($j.EndsWith(");")) { $j = $j.Substring(0, $j.Length - 2) }
        elseif ($j.EndsWith(")")) { $j = $j.Substring(0, $j.Length - 1) }
        $parsed = $j | ConvertFrom-Json
        if ($parsed.data.list) {
          foreach ($it in $parsed.data.list) {
            $title = Strip-Html $it.title
            if ($title.Length -lt 6) { continue }
            $brief = Strip-Html $it.brief
            $fd = [string]$it.focus_date
            $tStr = if ($fd.Length -ge 16) { $fd.Substring(11, 5) } elseif ($fd) { $fd } else { (Get-Date).ToString("HH:mm") }
            $items += [PSCustomObject]@{
              id      = "cctv_" + [string]$it.id
              channel = "cctv"
              source  = "央视新闻 · 央视网财经"
              time    = $tStr
              title   = $title
              summary = $(if ($brief) { $brief } else { "来源：央视网经济频道（jingji.cctv.com）服务端实时同步" })
              url     = [string]$it.url
            }
            if ($items.Count -ge 15) { break }
          }
        }
      }
    } catch {}
    if ($items.Count -ge 15) { break }
  }
  return $items
}

function Fetch-WireServer {
  $items = @()
  try {
    $url = "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=20&req_trace=$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
    $raw = Fetch-UrlText -Url $url -ForceEncoding "UTF-8" -TimeoutMs 2500
    $parsed = $raw | ConvertFrom-Json
    if ($parsed.data.fastNewsList) {
      $i = 0
      foreach ($it in $parsed.data.fastNewsList) {
        $i++
        $st = [string]$it.showTime
        $hhmm = if ($st.Length -ge 16) { $st.Substring(11, 5) } else { (Get-Date).ToString("HH:mm") }
        $title = ([string]$it.title).Trim()
        $sum = ([string]$it.summary).Trim()
        if (-not $title -and $sum) { $title = $sum.Substring(0, [Math]::Min(48, $sum.Length)) }
        $items += [PSCustomObject]@{
          id      = "em_" + $(if ($it.code) { [string]$it.code } else { $i })
          channel = "wire"
          source  = "7×24 实时快讯"
          time    = $hhmm
          title   = $title
          summary = $sum
          url     = ""
        }
      }
    }
  } catch {}
  return $items
}

$script:GlobalCache = $null
$script:GlobalCacheAt = [DateTime]::MinValue

function Fetch-GlobalMarketsServer {
  param([bool]$Force = $false)
  $now = Get-Date
  if (-not $Force -and $script:GlobalCache -and (($now - $script:GlobalCacheAt).TotalSeconds -lt 20)) {
    return $script:GlobalCache
  }

  $secids = "1.000001,0.399001,100.HSI,100.N225,100.KS11,100.SENSEX,100.AS51,100.FTSE,100.GDAXI,100.FCHI,100.SPX,100.NDX,100.DJIA,100.TSX,100.BVSP"
  $url = "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f12,f14,f2,f3,f4,f15,f16&secids=$secids"
  $quotes = @{}
  $online = $false

  try {
    $raw = Fetch-UrlText -Url $url -ForceEncoding "UTF-8" -TimeoutMs 2800
    $parsed = $raw | ConvertFrom-Json
    if ($parsed.data -and $parsed.data.diff) {
      foreach ($it in $parsed.data.diff) {
        $code = [string]$it.f12
        $price = 0.0; $pct = 0.0; $chg = 0.0; $high = 0.0; $low = 0.0
        [double]::TryParse([string]$it.f2, [ref]$price) | Out-Null
        [double]::TryParse([string]$it.f3, [ref]$pct) | Out-Null
        [double]::TryParse([string]$it.f4, [ref]$chg) | Out-Null
        [double]::TryParse([string]$it.f15, [ref]$high) | Out-Null
        [double]::TryParse([string]$it.f16, [ref]$low) | Out-Null
        if ($price -gt 0) {
          $quotes[$code] = [PSCustomObject]@{
            code   = $code
            price  = $price
            pct    = $pct
            change = $chg
            high   = $high
            low    = $low
          }
          $online = $true
        }
      }
    }
  } catch {}

  $payload = [PSCustomObject]@{
    ok        = $true
    online    = $online
    updatedAt = $now.ToString("yyyy-MM-dd HH:mm:ss")
    count     = $quotes.Count
    quotes    = $quotes
  }
  $script:GlobalCache = $payload
  $script:GlobalCacheAt = $now
  return $payload
}

$script:MarketCache = $null
$script:MarketCacheAt = [DateTime]::MinValue

function Get-MarketLivePayload {
  param([bool]$Force = $false)
  $now = Get-Date
  if (-not $Force -and $script:MarketCache -and (($now - $script:MarketCacheAt).TotalSeconds -lt 30)) {
    $age = [Math]::Floor(($now - $script:MarketCacheAt).TotalSeconds)
    $script:MarketCache.cacheAgeSeconds = $age
    return $script:MarketCache
  }

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $indices = @(Fetch-LiveIndicesServer); $msIdx = $sw.ElapsedMilliseconds; $sw.Restart()
  $peopleRes = Fetch-PeopleServer;       $msPeo = $sw.ElapsedMilliseconds; $sw.Restart()
  $cctv = @(Fetch-CctvServer);           $msCctv = $sw.ElapsedMilliseconds; $sw.Restart()
  $wire = @(Fetch-WireServer);           $msWire = $sw.ElapsedMilliseconds; $sw.Stop()

  $people = @($peopleRes.items)
  # 通道 4：若 7×24 实时快讯中包含引用「人民日报/人民网」的权威资讯，同步补充进人民日报经济流
  foreach ($w in $wire) {
    $txt = "$($w.title) $($w.summary)"
    if ($txt -match '人民日报|人民网') {
      $dup = $false
      foreach ($p in $people) { if ($p.title -eq $w.title) { $dup = $true; break } }
      if (-not $dup) {
        $people += [PSCustomObject]@{
          id         = "people_wire_" + $w.id
          channel    = "people"
          source     = "人民日报 · 7×24实时转引"
          time       = $w.time
          capturedAt = $now.ToString("yyyy-MM-dd HH:mm:ss")
          title      = $w.title
          summary    = $w.summary
          url        = ""
        }
      }
    }
  }

  # 将本次实时抓取到的人民日报经济新闻自动归档到服务端 store.json（持久实时记录）
  Archive-PeopleHistory -FreshItems $people
  $archivedPeople = @($script:Db.peopleHistory)

  $payload = [PSCustomObject]@{
    ok                 = $true
    mode               = "dynamic-server-integrated-bridge"
    updatedAt          = $now.ToString("yyyy-MM-dd HH:mm:ss")
    cacheAgeSeconds    = 0
    counts             = [PSCustomObject]@{
      indices       = $indices.Count
      people        = $people.Count
      peopleArchive = $archivedPeople.Count
      cctv          = $cctv.Count
      wire          = $wire.Count
    }
    sources            = [PSCustomObject]@{
      indices = [PSCustomObject]@{ ok = ($indices.Count -gt 0); count = $indices.Count; latencyMs = $msIdx;  endpoint = "qt.gtimg.cn"; error = "" }
      people  = [PSCustomObject]@{ ok = ($people.Count -gt 0);  count = $people.Count;  latencyMs = $msPeo;  endpoint = "finance/money/paper.people.com.cn"; error = [string]$peopleRes.error; archiveCount = $archivedPeople.Count }
      cctv    = [PSCustomObject]@{ ok = ($cctv.Count -gt 0);    count = $cctv.Count;    latencyMs = $msCctv; endpoint = "news.cctv.com"; error = "" }
      wire    = [PSCustomObject]@{ ok = ($wire.Count -gt 0);    count = $wire.Count;    latencyMs = $msWire; endpoint = "np-listapi.eastmoney.com"; error = "" }
    }
    indices            = $indices
    people             = $people
    peopleHistory      = $archivedPeople
    cctv               = $cctv
    wire               = $wire
  }
  $script:MarketCache = $payload
  $script:MarketCacheAt = $now
  return $payload
}

function Send-HttpResponse {
  param($Stream, [int]$Status, [string]$StatusText, [string]$ContentType, [byte[]]$BodyBytes)
  if (-not $BodyBytes) { $BodyBytes = [byte[]]@() }
  $header = "HTTP/1.1 $Status $StatusText`r`n" +
            "Content-Type: $ContentType`r`n" +
            "Content-Length: $($BodyBytes.Length)`r`n" +
            "Access-Control-Allow-Origin: *`r`n" +
            "Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS`r`n" +
            "Access-Control-Allow-Headers: Content-Type`r`n" +
            "Cache-Control: no-store`r`n" +
            "Connection: close`r`n`r`n"
  $hBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
  $Stream.Write($hBytes, 0, $hBytes.Length)
  if ($BodyBytes.Length -gt 0) {
    $Stream.Write($BodyBytes, 0, $BodyBytes.Length)
  }
  $Stream.Flush()
}

function Send-Json {
  param($Stream, $Obj, [int]$Status = 200)
  $statusText = switch ($Status) { 200 { "OK" } 201 { "Created" } 400 { "Bad Request" } 404 { "Not Found" } default { "Error" } }
  $json = $Obj | ConvertTo-Json -Depth 10 -Compress
  $buf = [System.Text.Encoding]::UTF8.GetBytes($json)
  Send-HttpResponse -Stream $Stream -Status $Status -StatusText $statusText -ContentType "application/json; charset=utf-8" -BodyBytes $buf
}

function Read-HttpRequest {
  param($Stream)
  $Stream.ReadTimeout = 4000
  $ms = New-Object System.IO.MemoryStream
  $buf = New-Object byte[] 4096
  $headerEnd = -1
  $rawBytes = [byte[]]@()

  while ($true) {
    $read = $Stream.Read($buf, 0, $buf.Length)
    if ($read -le 0) { break }
    $ms.Write($buf, 0, $read)
    $rawBytes = $ms.ToArray()
    $headStr = [System.Text.Encoding]::ASCII.GetString($rawBytes)
    $idx = $headStr.IndexOf("`r`n`r`n")
    if ($idx -ge 0) {
      $headerEnd = $idx + 4
      break
    }
    if ($rawBytes.Length -gt 65536) { break }
  }

  if ($headerEnd -lt 0) { return $null }

  $headerText = [System.Text.Encoding]::ASCII.GetString($rawBytes, 0, $headerEnd - 4)
  $lines = $headerText -split "`r`n"
  $reqParts = $lines[0].Split(" ")
  if ($reqParts.Length -lt 2) { return $null }

  $method = $reqParts[0].ToUpper()
  $rawTarget = $reqParts[1]
  $qIdx = $rawTarget.IndexOf("?")
  $path = if ($qIdx -ge 0) { $rawTarget.Substring(0, $qIdx) } else { $rawTarget }
  $query = if ($qIdx -ge 0) { $rawTarget.Substring($qIdx + 1) } else { "" }

  $contentLength = 0
  for ($i = 1; $i -lt $lines.Length; $i++) {
    if ($lines[$i] -match "^Content-Length:\s*(\d+)") {
      $contentLength = [int]$Matches[1]
      break
    }
  }

  $alreadyBody = $rawBytes.Length - $headerEnd
  while ($alreadyBody -lt $contentLength) {
    $read = $Stream.Read($buf, 0, [Math]::Min($buf.Length, $contentLength - $alreadyBody))
    if ($read -le 0) { break }
    $ms.Write($buf, 0, $read)
    $alreadyBody += $read
  }

  $allBytes = $ms.ToArray()
  $bodyText = ""
  if ($contentLength -gt 0 -and $allBytes.Length -ge ($headerEnd + $contentLength)) {
    $bodyText = [System.Text.Encoding]::UTF8.GetString($allBytes, $headerEnd, $contentLength)
  } elseif ($allBytes.Length -gt $headerEnd) {
    $bodyText = [System.Text.Encoding]::UTF8.GetString($allBytes, $headerEnd, $allBytes.Length - $headerEnd)
  }

  return [PSCustomObject]@{
    Method = $method
    Path   = $path
    Query  = $query
    Body   = $bodyText
  }
}

function Get-MimeType {
  param([string]$Ext)
  switch ($Ext.ToLower()) {
    ".html" { return "text/html; charset=utf-8" }
    ".css"  { return "text/css; charset=utf-8" }
    ".js"   { return "application/javascript; charset=utf-8" }
    ".json" { return "application/json; charset=utf-8" }
    ".svg"  { return "image/svg+xml" }
    ".png"  { return "image/png" }
    ".jpg"  { return "image/jpeg" }
    ".jpeg" { return "image/jpeg" }
    ".webp" { return "image/webp" }
    ".gif"  { return "image/gif" }
    ".ico"  { return "image/x-icon" }
    default { return "application/octet-stream" }
  }
}

$baseUrl = "http://127.0.0.1:$Port/"
$targetOpenUrl = "http://127.0.0.1:$Port$OpenPath"
$tcp = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)

try {
  $tcp.Start()
} catch {
  # 如果动态网站已在运行，直接打开目标页面，避免重复启动报错
  Write-Host "检测到动态网站服务已在端口 $Port 运行中，正在为您直接打开页面：$targetOpenUrl" -ForegroundColor Yellow
  if (-not $NoBrowser) {
    try { Start-Process $targetOpenUrl } catch {}
  }
  exit 0
}

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host " 《李大霄投资战略（第三版）》全栈动态网站（含内置央媒实时桥接）已启动！" -ForegroundColor Green
Write-Host " 网站主页: $baseUrl" -ForegroundColor Yellow
Write-Host " 实时大盘: http://127.0.0.1:$Port/news.html" -ForegroundColor Yellow
Write-Host " 数据存储: $DbPath" -ForegroundColor Gray
Write-Host " 内置桥接: 人民日报(人民网财经) + 央视新闻(央视财经) + 腾讯行情 + 7x24快讯" -ForegroundColor Gray
Write-Host " 按 Ctrl+C 停止服务。" -ForegroundColor Gray
Write-Host "=================================================================" -ForegroundColor Cyan

if (-not $NoBrowser) {
  try { Start-Process $targetOpenUrl } catch {}
}

try {
  while ($true) {
    $client = $tcp.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $req = Read-HttpRequest -Stream $stream
      if (-not $req) { continue }

      $path = $req.Path
      $method = $req.Method
      $query = $req.Query

      if ($method -eq "OPTIONS") {
        Send-HttpResponse -Stream $stream -Status 204 -StatusText "No Content" -ContentType "text/plain" -BodyBytes ([byte[]]@())
        continue
      }

      # ================= 动态后端 API 路由 =================
      if ($path -eq "/api/status" -or $path -eq "/api/health") {
        $uptimeSec = [Math]::Floor(((Get-Date) - $StartTime).TotalSeconds)
        Send-Json $stream ([PSCustomObject]@{
          ok              = $true
          service         = "ldx-v3-dynamic-web"
          serverTime      = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
          uptimeSeconds   = $uptimeSec
          visits          = $script:Db.visits
          customStocks    = @($script:Db.customStocks).Count
          portfolioCount  = @($script:Db.portfolio).Count
          journalCount    = @($script:Db.journal).Count
          snapshotsCount  = @($script:Db.backtestSnapshots).Count
        })
        continue
      }

      if ($path -eq "/api/market/live" -or $path -eq "/api/news") {
        $force = ($query -match "force=1")
        $live = Get-MarketLivePayload -Force $force
        Send-Json $stream $live
        continue
      }

      if ($path -eq "/api/people/history") {
        Send-Json $stream ([PSCustomObject]@{
          ok    = $true
          count = @($script:Db.peopleHistory).Count
          items = @($script:Db.peopleHistory)
        })
        continue
      }

      if ($path -eq "/api/global/live") {
        $force = ($query -match "force=1")
        $gl = Fetch-GlobalMarketsServer -Force $force
        Send-Json $stream $gl
        continue
      }

      if ($path -eq "/api/state" -and $method -eq "GET") {
        Send-Json $stream ([PSCustomObject]@{ ok = $true; data = $script:Db })
        continue
      }

      if ($path -eq "/api/state/sync" -and $method -eq "POST") {
        $body = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
        if ($body) {
          if ($null -ne $body.PSObject.Properties["customStocks"]) { $script:Db.customStocks = @($body.customStocks) }
          if ($null -ne $body.PSObject.Properties["portfolio"]) { $script:Db.portfolio = @($body.portfolio) }
          if ($null -ne $body.PSObject.Properties["weights"]) { $script:Db.weights = $body.weights }
          if ($null -ne $body.PSObject.Properties["customNews"]) { $script:Db.customNews = @($body.customNews) }
          if ($null -ne $body.PSObject.Properties["backtestSnapshots"]) { $script:Db.backtestSnapshots = @($body.backtestSnapshots) }
          Save-Db $script:Db
        }
        Send-Json $stream ([PSCustomObject]@{ ok = $true; updatedAt = $script:Db.updatedAt })
        continue
      }

      if ($path -eq "/api/journal") {
        if ($method -eq "GET") {
          Send-Json $stream ([PSCustomObject]@{ ok = $true; items = @($script:Db.journal) })
          continue
        }
        if ($method -eq "POST") {
          $body = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
          if (-not $body -or -not $body.title) {
            Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "标题不能为空" }) 400
            continue
          }
          $entry = [PSCustomObject]@{
            id        = "j_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
            date      = (Get-Date).ToString("yyyy-MM-dd HH:mm")
            mood      = $(if ($body.mood) { [string]$body.mood } else { "沉稳观察" })
            indexNote = $(if ($body.indexNote) { [string]$body.indexNote } else { "" })
            title     = [string]$body.title
            content   = [string]$body.content
          }
          $script:Db.journal = @($entry) + @($script:Db.journal)
          Save-Db $script:Db
          Send-Json $stream ([PSCustomObject]@{ ok = $true; item = $entry; items = @($script:Db.journal) }) 201
          continue
        }
        if ($method -eq "DELETE") {
          $id = ""
          if ($query -match "id=([^&]+)") { $id = [System.Uri]::UnescapeDataString($Matches[1]) }
          $script:Db.journal = @($script:Db.journal | Where-Object { $_.id -ne $id })
          Save-Db $script:Db
          Send-Json $stream ([PSCustomObject]@{ ok = $true; items = @($script:Db.journal) })
          continue
        }
      }

      if ($path -eq "/api/ai/config") {
        if ($method -eq "GET") {
          $cfg = Load-Config
          Send-Json $stream ([PSCustomObject]@{
            ok           = $true
            configured   = [bool]$cfg.deepseekApiKey
            maskedKey    = Mask-ApiKey ([string]$cfg.deepseekApiKey)
            defaultModel = [string]$cfg.defaultModel
          })
          continue
        }
        if ($method -eq "POST") {
          $body = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
          $cfg = Load-Config
          if ($body) {
            if ($null -ne $body.PSObject.Properties["deepseekApiKey"] -and ([string]$body.deepseekApiKey).Trim()) {
              $cfg.deepseekApiKey = ([string]$body.deepseekApiKey).Trim()
            }
            if ($null -ne $body.PSObject.Properties["defaultModel"] -and ([string]$body.defaultModel).Trim()) {
              $cfg.defaultModel = ([string]$body.defaultModel).Trim()
            }
            Save-Config $cfg
            $script:AiConfig = $cfg
          }
          Send-Json $stream ([PSCustomObject]@{
            ok           = $true
            configured   = [bool]$cfg.deepseekApiKey
            maskedKey    = Mask-ApiKey ([string]$cfg.deepseekApiKey)
            defaultModel = [string]$cfg.defaultModel
          })
          continue
        }
      }

      if ($path -eq "/api/ai/chat" -and $method -eq "POST") {
        $body = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
        if (-not $body -or -not $body.messages) {
          Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "缺少对话消息 messages" }) 400
          continue
        }
        $aiRes = Invoke-DeepSeekChat -UserMessages $body.messages -Model ([string]$body.model) -PageContext ([string]$body.pageContext)
        Send-Json $stream $aiRes $(if ($aiRes.ok) { 200 } else { 502 })
        continue
      }

      if ($path -eq "/api/dynamic/home-summary") {
        $script:Db.visits = [int]$script:Db.visits + 1
        Save-Db $script:Db
        Send-Json $stream ([PSCustomObject]@{
          ok             = $true
          serverTime     = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
          visits         = $script:Db.visits
          customStocks   = @($script:Db.customStocks).Count
          portfolioCount = @($script:Db.portfolio).Count
          journalCount   = @($script:Db.journal).Count
          latestJournal  = $(if (@($script:Db.journal).Count -gt 0) { $script:Db.journal[0] } else { $null })
        })
        continue
      }

      # ================= 静态页面与资源托管 =================
      $relPath = if ($path -eq "/" -or $path -eq "") { "index.html" } else { $path.TrimStart("/") }
      $relPath = $relPath -replace "/", "\"
      if ($relPath -match "\.\.") {
        Send-HttpResponse -Stream $stream -Status 403 -StatusText "Forbidden" -ContentType "text/plain" -BodyBytes ([System.Text.Encoding]::UTF8.GetBytes("403 Forbidden"))
        continue
      }

      $fullPath = Join-Path $WebRoot $relPath
      if (-not (Test-Path $fullPath -PathType Leaf)) {
        Send-HttpResponse -Stream $stream -Status 404 -StatusText "Not Found" -ContentType "text/plain; charset=utf-8" -BodyBytes ([System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $path"))
        continue
      }

      $ext = [System.IO.Path]::GetExtension($fullPath)
      $fileBytes = [System.IO.File]::ReadAllBytes($fullPath)
      Send-HttpResponse -Stream $stream -Status 200 -StatusText "OK" -ContentType (Get-MimeType $ext) -BodyBytes $fileBytes
    } catch {
      try {
        Send-Json $stream ([PSCustomObject]@{ ok = $false; error = $_.Exception.Message }) 500
      } catch {}
    } finally {
      $client.Close()
    }
  }
} finally {
  $tcp.Stop()
}

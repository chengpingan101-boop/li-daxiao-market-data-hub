# ==============================================================================
# 李氏智能市场数据中枢 · 独立数据基础设施运行时 (Windows PowerShell 原生 · 端口 8090)
# 架构说明：
#   - 完全独立于原有 8080 端口服务与 server/db/store.json，绝不覆盖原项目配置与数据
#   - 实现与 data_hub_backend (Python FastAPI) 一致的 REST API 契约
#   - 内置：SSRF/白名单防护、敏感凭证脱敏、审计日志、API 接口管理、Reverse API Engineer 适配、
#           五大类合规数据采集（绝不伪造实时行情）、六阶段数据质量验证中心
# ==============================================================================

param(
  [int]$Port = 8090,
  [switch]$NoBrowser
)

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$WebRoot = Split-Path -Parent $ScriptDir
$DbDir = Join-Path $ScriptDir "db"
$DbPath = Join-Path $DbDir "hub-store.json"
$StartTime = Get-Date
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if (-not (Test-Path $DbDir)) { New-Item -ItemType Directory -Path $DbDir -Force | Out-Null }

# ================= 初始化独立中枢数据库（12 个合规公开数据源 + 白名单） =================
function Get-DefaultHubDb {
  $now = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  return [PSCustomObject]@{
    updatedAt = $now
    whitelist = @(
      [PSCustomObject]@{ domain = "qt.gtimg.cn";             organization = "腾讯财经公开行情";   credibility = "third_party_public"; usagePolicy = "公开指数只读，限频 <=30次/分"; enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "push2.eastmoney.com";     organization = "东方财富公开行情";   credibility = "third_party_public"; usagePolicy = "公开指数备用源，限频 <=30次/分"; enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "np-listapi.eastmoney.com";organization = "东方财富7x24快讯";   credibility = "third_party_public"; usagePolicy = "公开财经快讯只读聚合";         enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "finance.people.com.cn";   organization = "人民日报·人民网财经"; credibility = "official";          usagePolicy = "官方公开财经频道只读监测";     enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "money.people.com.cn";     organization = "人民网金融频道";     credibility = "official";          usagePolicy = "官方公开金融频道只读监测";     enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "paper.people.com.cn";     organization = "人民日报数字报";     credibility = "official";          usagePolicy = "官方电子报经济版只读索引";     enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "news.cctv.com";           organization = "央视新闻·央视网财经"; credibility = "official";          usagePolicy = "中央广播电视总台公开财经接口"; enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "www.gov.cn";              organization = "中国政府网(国务院)"; credibility = "official";          usagePolicy = "国务院公开政策文件只读监测";   enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "www.csrc.gov.cn";         organization = "中国证监会";         credibility = "official";          usagePolicy = "证监会公开监管政策只读监测";   enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "www.ndrc.gov.cn";         organization = "国家发改委";         credibility = "official";          usagePolicy = "发改委公开宏观政策只读监测";   enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "www.miit.gov.cn";         organization = "工业和信息化部";     credibility = "official";          usagePolicy = "工信部产业与科技政策监测";     enabled = $true; createdAt = $now },
      [PSCustomObject]@{ domain = "www.cninfo.com.cn";       organization = "巨潮资讯网(法定信披)"; credibility = "official";        usagePolicy = "上市公司公开法定公告只读查询"; enabled = $true; createdAt = $now }
    )
    endpoints = @(
      [PSCustomObject]@{
        id = "ep_mkt_tencent"; name = "腾讯财经核心指数（含科创50）"; category = "market"; sourceOrg = "腾讯财经"; credibility = "third_party_public";
        url = "https://qt.gtimg.cn/q=sh000001,sz399001,sh000300,sz399006,sh000688,r_hkHSI"; method = "GET";
        purpose = "采集上证/深证/沪深300/创业板指/科创50/恒生指数实时行情"; format = "text/gbk"; rateLimitRpm = 30;
        fallbackId = "ep_mkt_eastmoney"; status = "active"; health = "unknown"; version = "v1.1.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.1.0"; date = $now; note = "新增科创50(sh000688)指标采集" })
      },
      [PSCustomObject]@{
        id = "ep_mkt_eastmoney"; name = "东方财富核心指数备用源"; category = "market"; sourceOrg = "东方财富"; credibility = "third_party_public";
        url = "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f12,f14,f2,f3,f4&secids=1.000001,0.399001,1.000300,0.399006,1.000688,100.HSI"; method = "GET";
        purpose = "主行情源故障时的自动/手动备用指数源（含科创50）"; format = "json"; rateLimitRpm = 30;
        fallbackId = ""; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册公开备用行情接口" })
      },
      [PSCustomObject]@{
        id = "ep_news_people"; name = "人民日报·人民网财经频道"; category = "news"; sourceOrg = "人民日报社"; credibility = "official";
        url = "http://finance.people.com.cn/"; method = "GET";
        purpose = "采集官方权威财经新闻与宏观经济评论"; format = "html"; rateLimitRpm = 12;
        fallbackId = "ep_news_cctv"; status = "active"; health = "unknown"; version = "v1.1.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.1.0"; date = $now; note = "启用 GZip 自动解压与多子频道链接识别" })
      },
      [PSCustomObject]@{
        id = "ep_news_cctv"; name = "央视新闻·央视网财经接口"; category = "news"; sourceOrg = "中央广播电视总台"; credibility = "official";
        url = "https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/economy_zixun_1.jsonp"; method = "GET";
        purpose = "采集央视网经济频道权威财经资讯"; format = "jsonp"; rateLimitRpm = 20;
        fallbackId = "ep_news_em724"; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册央视财经 JSONP 接口" })
      },
      [PSCustomObject]@{
        id = "ep_news_em724"; name = "东方财富7x24全球财经快讯"; category = "news"; sourceOrg = "东方财富"; credibility = "third_party_public";
        url = "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&pageSize=20"; method = "GET";
        purpose = "采集国内/国际重要财经与市场突发快讯"; format = "json"; rateLimitRpm = 20;
        fallbackId = ""; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册7x24公开快讯源" })
      },
      [PSCustomObject]@{
        id = "ep_pol_gov"; name = "中国政府网·国务院最新政策"; category = "policy"; sourceOrg = "国务院"; credibility = "official";
        url = "https://www.gov.cn/zhengce/zuixin/"; method = "GET";
        purpose = "监测国务院公开政策文件与宏观经济部署"; format = "html"; rateLimitRpm = 6;
        fallbackId = "ep_news_people"; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册国务院公开政策页" })
      },
      [PSCustomObject]@{
        id = "ep_pol_csrc"; name = "中国证监会·政策发布"; category = "policy"; sourceOrg = "中国证监会"; credibility = "official";
        url = "http://www.csrc.gov.cn/"; method = "GET";
        purpose = "监测资本市场监管政策、新国九条配套规则与公告"; format = "html"; rateLimitRpm = 6;
        fallbackId = "ep_news_people"; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册证监会公开政策监测" })
      },
      [PSCustomObject]@{
        id = "ep_pol_ndrc"; name = "国家发改委·新闻与政策"; category = "policy"; sourceOrg = "国家发改委"; credibility = "official";
        url = "https://www.ndrc.gov.cn/xwdt/xwfb/"; method = "GET";
        purpose = "监测宏观投资、重大项目与产业规划政策"; format = "html"; rateLimitRpm = 6;
        fallbackId = "ep_pol_gov"; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册国家发改委政策源" })
      },
      [PSCustomObject]@{
        id = "ep_pol_miit"; name = "工业和信息化部·产业政策"; category = "policy"; sourceOrg = "工业和信息化部"; credibility = "official";
        url = "https://www.miit.gov.cn/xwdt/gxdt/"; method = "GET";
        purpose = "监测人工智能、半导体、机器人、卫星互联网、光通信、新能源产业政策"; format = "html"; rateLimitRpm = 6;
        fallbackId = "ep_pol_gov"; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册工信部产业政策源" })
      },
      [PSCustomObject]@{
        id = "ep_ann_cninfo"; name = "巨潮资讯网·上市公司法定公告"; category = "announcement"; sourceOrg = "巨潮资讯网(法定信披)"; credibility = "official";
        url = "http://www.cninfo.com.cn/new/disclosure"; method = "GET";
        purpose = "采集业绩预告、订单合同、重大资产重组、股东及公司治理公开公告"; format = "html/json"; rateLimitRpm = 10;
        fallbackId = "ep_news_em724"; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册法定信披平台公告源" })
      },
      [PSCustomObject]@{
        id = "ep_ind_focus"; name = "六大重点科技行业聚合分类器"; category = "industry"; sourceOrg = "官方政策+快讯行业归类"; credibility = "third_party_public";
        url = "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&pageSize=30"; method = "GET";
        purpose = "基于公开政策与快讯自动归类 AI / 半导体 / 机器人 / 卫星互联网 / 光通信 / 新能源动态"; format = "json"; rateLimitRpm = 15;
        fallbackId = "ep_pol_miit"; status = "active"; health = "unknown"; version = "v1.0.0";
        totalReq = 0; successReq = 0; lastLatencyMs = $null; lastUpdatedAt = $null; lastSuccessAt = $null; lastError = "";
        versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $now; note = "初始注册六大重点行业关键词归类器" })
      }
    )
    requestLogs       = @()
    discoveryTasks    = @()
    collectedItems    = @()
    validationReports = @()
    auditLogs         = @(
      [PSCustomObject]@{ id = "aud_init"; time = $now; actor = "system"; action = "hub_initialized"; target = "data_hub"; detail = "独立数据中枢初始化完成（11个合规数据源，12个白名单域名，未改动原项目）" }
    )
  }
}

function Load-HubDb {
  if (-not (Test-Path $DbPath)) {
    $d = Get-DefaultHubDb
    Save-HubDb $d
    return $d
  }
  try {
    $raw = [System.IO.File]::ReadAllText($DbPath, [System.Text.Encoding]::UTF8)
    $o = $raw | ConvertFrom-Json
    $o.whitelist = @($o.whitelist)
    $o.endpoints = @($o.endpoints)
    $o.requestLogs = @($o.requestLogs)
    $o.discoveryTasks = @($o.discoveryTasks)
    $o.collectedItems = @($o.collectedItems)
    $o.validationReports = @($o.validationReports)
    $o.auditLogs = @($o.auditLogs)
    return $o
  } catch {
    $d = Get-DefaultHubDb
    Save-HubDb $d
    return $d
  }
}

function Save-HubDb {
  param($DbObj)
  $DbObj.updatedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $json = $DbObj | ConvertTo-Json -Depth 12
  [System.IO.File]::WriteAllText($DbPath, $json, $Utf8NoBom)
}

$script:Hub = Load-HubDb

function Add-AuditLog {
  param([string]$Action, [string]$Target, [string]$Detail, [string]$Actor = "operator")
  $entry = [PSCustomObject]@{
    id     = "aud_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    time   = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    actor  = $Actor
    action = $Action
    target = $Target
    detail = $Detail
  }
  $script:Hub.auditLogs = @($entry) + @($script:Hub.auditLogs | Select-Object -First 199)
}

# ================= 安全模块：SSRF 拦截 + 域名白名单 + 敏感脱敏 + 限流 =================
function Test-IsPrivateIp {
  param([string]$IpStr)
  try {
    $ip = [System.Net.IPAddress]::Parse($IpStr)
    if ([System.Net.IPAddress]::IsLoopback($ip)) { return $true }
    $bytes = $ip.GetAddressBytes()
    if ($bytes.Length -eq 4) {
      $b0 = $bytes[0]; $b1 = $bytes[1]
      if ($b0 -eq 10) { return $true }
      if ($b0 -eq 127) { return $true }
      if ($b0 -eq 0) { return $true }
      if ($b0 -eq 169 -and $b1 -eq 254) { return $true } # 云元数据 169.254.169.254
      if ($b0 -eq 172 -and $b1 -ge 16 -and $b1 -le 31) { return $true }
      if ($b0 -eq 192 -and $b1 -eq 168) { return $true }
      if ($b0 -eq 100 -and $b1 -ge 64 -and $b1 -le 127) { return $true }
    } else {
      $s = $ip.ToString().ToLower()
      if ($s.StartsWith("fe80:") -or $s.StartsWith("fc") -or $s.StartsWith("fd") -or $s -eq "::1") { return $true }
    }
    return $false
  } catch {
    return $false
  }
}

function Test-SafeTargetUrl {
  param([string]$Url)
  if (-not $Url -or -not $Url.Trim()) { return [PSCustomObject]@{ ok = $false; domain = ""; reason = "URL 不能为空" } }
  try {
    $uri = [System.Uri]$Url.Trim()
  } catch {
    return [PSCustomObject]@{ ok = $false; domain = ""; reason = "URL 格式不合法" }
  }
  if ($uri.Scheme -ne "http" -and $uri.Scheme -ne "https") {
    return [PSCustomObject]@{ ok = $false; domain = $uri.Host; reason = "SSRF 安全拦截：仅允许 http/https 协议，拒绝 $($uri.Scheme)" }
  }
  $hostName = $uri.Host.ToLower().TrimEnd(".")
  if ($hostName -eq "localhost" -or $hostName.EndsWith(".local") -or $hostName.EndsWith(".internal")) {
    return [PSCustomObject]@{ ok = $false; domain = $hostName; reason = "SSRF 安全拦截：禁止访问本地或内网域名 ($hostName)" }
  }
  if (Test-IsPrivateIp $hostName) {
    return [PSCustomObject]@{ ok = $false; domain = $hostName; reason = "SSRF 安全拦截：禁止访问私有/回环/元数据 IP ($hostName)" }
  }

  $allowed = @($script:Hub.whitelist | Where-Object { $_.enabled -ne $false } | ForEach-Object { $_.domain.ToLower().TrimEnd(".") })
  $matched = $false
  foreach ($d in $allowed) {
    if ($hostName -eq $d -or $hostName.EndsWith("." + $d)) { $matched = $true; break }
  }
  if (-not $matched) {
    return [PSCustomObject]@{ ok = $false; domain = $hostName; reason = "域名白名单拦截：$hostName 未经授权，请先在白名单审批后再操作" }
  }

  # DNS 解析二级 SSRF 防护（防止 DNS 重绑定到内网）
  try {
    $addrs = [System.Net.Dns]::GetHostAddresses($hostName)
    foreach ($a in $addrs) {
      if (Test-IsPrivateIp $a.ToString()) {
        return [PSCustomObject]@{ ok = $false; domain = $hostName; reason = "SSRF DNS 防护拦截：$hostName 解析到内网地址 $($a.ToString())" }
      }
    }
  } catch {}

  return [PSCustomObject]@{ ok = $true; domain = $hostName; reason = "OK" }
}

function Redact-SensitiveUrl {
  param([string]$Text)
  $found = @()
  $clean = [regex]::Replace($Text, '(?i)(api[_-]?key|token|secret|password|cookie|session|auth)=([^&\s]+)', {
    param($m)
    $found += $m.Groups[1].Value
    return "$($m.Groups[1].Value)=[REDACTED]"
  })
  return [PSCustomObject]@{ clean = $clean; redacted = @($found | Select-Object -Unique) }
}

function Get-Sha256Short {
  param([string]$Text)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hashBytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Text))
    return ([System.BitConverter]::ToString($hashBytes) -replace "-", "").Substring(0, 24).ToLower()
  } finally {
    $sha.Dispose()
  }
}

function Strip-Html {
  param([string]$Text)
  if (-not $Text) { return "" }
  $t = [regex]::Replace($Text, '<[^>]+>', '')
  $t = [System.Net.WebUtility]::HtmlDecode($t)
  return ($t -replace '\s+', ' ').Trim()
}

function Invoke-SafeHttpGet {
  param([string]$Url, [string]$ForceEncoding = "", [int]$TimeoutMs = 4500)
  $check = Test-SafeTargetUrl $Url
  if (-not $check.ok) {
    return [PSCustomObject]@{ ok = $false; httpStatus = 403; latencyMs = 0; body = ""; contentType = ""; headers = @{}; error = $check.reason }
  }
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Timeout = $TimeoutMs
    $req.ReadWriteTimeout = $TimeoutMs
    $req.AllowAutoRedirect = $true
    $req.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
    $req.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LDX-MarketDataHub/1.0"
    $ar = $req.BeginGetResponse($null, $null)
    if (-not $ar.AsyncWaitHandle.WaitOne($TimeoutMs)) {
      try { $req.Abort() } catch {}
      $sw.Stop()
      return [PSCustomObject]@{ ok = $false; httpStatus = 408; latencyMs = [int]$sw.ElapsedMilliseconds; body = ""; contentType = ""; headers = @{}; error = "请求超时 (${TimeoutMs}ms)" }
    }
    $resp = $req.EndGetResponse($ar)
    try {
      $ms = New-Object System.IO.MemoryStream
      $resp.GetResponseStream().CopyTo($ms)
      $bytes = $ms.ToArray()
      $ctype = [string]$resp.ContentType
      $text = ""
      if ($ForceEncoding) {
        $text = [System.Text.Encoding]::GetEncoding($ForceEncoding).GetString($bytes)
      } else {
        $cset = if ($resp.CharacterSet) { $resp.CharacterSet.ToLower() } else { "" }
        $head = [System.Text.Encoding]::ASCII.GetString($bytes, 0, [Math]::Min($bytes.Length, 2200)).ToLower()
        if ($cset -match 'gb2312|gbk|gb18030' -or $head -match 'charset\s*=\s*["'']?(gb2312|gbk|gb18030)') {
          $text = [System.Text.Encoding]::GetEncoding("GB18030").GetString($bytes)
        } else {
          $text = [System.Text.Encoding]::UTF8.GetString($bytes)
        }
      }
      $safeHeaders = @{}
      foreach ($hk in $resp.Headers.AllKeys) {
        if ($hk -match '(?i)cookie|authorization|token|secret') { $safeHeaders[$hk] = "[REDACTED]" }
        else { $safeHeaders[$hk] = [string]$resp.Headers[$hk] }
      }
      $sw.Stop()
      return [PSCustomObject]@{ ok = $true; httpStatus = [int]$resp.StatusCode; latencyMs = [int]$sw.ElapsedMilliseconds; body = $text; contentType = $ctype; headers = $safeHeaders; error = "" }
    } finally {
      $resp.Close()
    }
  } catch {
    $sw.Stop()
    return [PSCustomObject]@{ ok = $false; httpStatus = 0; latencyMs = [int]$sw.ElapsedMilliseconds; body = ""; contentType = ""; headers = @{}; error = $_.Exception.Message }
  }
}

# ================= 6 阶段数据质量验证中心 =================
function Invoke-ValidateBatch {
  param($Items, [string]$Category)
  $now = Get-Date
  $staleHours = switch ($Category) { "market" { 6 } "news" { 48 } "policy" { 720 } "announcement" { 360 } default { 168 } }
  $validCreds = @("official", "authorized", "third_party_public", "unverified")

  $seenHashes = @{}
  foreach ($ex in @($script:Hub.collectedItems)) {
    if ($ex.contentHash) { $seenHashes[[string]$ex.contentHash] = $true }
  }

  $validated = @()
  $passed = 0; $dups = 0; $stales = 0; $anoms = 0; $incomps = 0
  $details = @()

  foreach ($it in @($Items)) {
    $notes = @()
    $score = 100
    $title = ([string]$it.title).Trim()
    $src = ([string]$it.sourceName).Trim()
    $url = ([string]$it.originalUrl).Trim()
    $cred = ([string]$it.credibility).Trim()

    if ($validCreds -notcontains $cred) { $cred = "unverified"; $notes += "可信度未定义，已降级为 unverified"; $score -= 20 }
    if (-not $src) { $notes += "缺少来源名称"; $score -= 20 }

    $isStale = $false; $hasAnom = $false
    if (-not $it.publishedAt) {
      $notes += "缺少发布时间"; $score -= 10
    } else {
      try {
        $pubDt = [DateTime]::Parse([string]$it.publishedAt)
        if ($pubDt -gt $now.AddMinutes(20)) { $hasAnom = $true; $notes += "未来时间戳异常"; $score -= 25 }
        elseif (($now - $pubDt).TotalHours -gt $staleHours) { $isStale = $true; $notes += "超过时效阈值(${staleHours}h)"; $score -= 15 }
      } catch {
        $notes += "发布时间格式非标准"; $score -= 5
      }
    }

    $hash = Get-Sha256Short "$Category|$($title.ToLower())|$($url.ToLower())"
    $isDup = $seenHashes.ContainsKey($hash)
    if ($isDup) { $dups++; $notes += "检测到重复内容(SHA-256碰撞)" } else { $seenHashes[$hash] = $true }

    $incomp = ($title.Length -lt 2)
    if ($incomp) { $incomps++; $notes += "标题缺失或过短"; $score -= 40 }

    if ($Category -eq "market" -and $it.payload) {
      $px = [double]$it.payload.price
      $pct = [double]$it.payload.pct
      if ($px -le 0) { $hasAnom = $true; $notes += "点位<=0异常"; $score -= 40 }
      if ([Math]::Abs($pct) -gt 25) { $hasAnom = $true; $notes += "涨跌幅越界($pct%)"; $score -= 25 }
    }

    if ($isStale) { $stales++ }
    if ($hasAnom) { $anoms++ }
    $score = [Math]::Max(0, [Math]::Min(100, $score))
    $okPass = (-not $isDup) -and (-not $incomp) -and ($score -ge 50)
    if ($okPass) { $passed++ } else { $details += [PSCustomObject]@{ title = $title; score = $score; notes = $notes } }

    $validated += [PSCustomObject]@{
      id              = if ($it.id) { [string]$it.id } else { "item_" + $hash.Substring(0, 12) }
      contentHash     = $hash
      category        = $Category
      subTag          = [string]$it.subTag
      endpointId      = [string]$it.endpointId
      sourceName      = $src
      credibility     = $cred
      title           = $title
      summary         = [string]$it.summary
      originalUrl     = $url
      publishedAt     = [string]$it.publishedAt
      collectedAt     = $now.ToString("yyyy-MM-dd HH:mm:ss")
      payload         = $it.payload
      isStale         = $isStale
      isDuplicate     = $isDup
      hasAnomaly      = $hasAnom
      qualityScore    = $score
      validationNotes = $notes
      passed          = $okPass
    }
  }

  $report = [PSCustomObject]@{
    runId           = "val_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    time            = $now.ToString("yyyy-MM-dd HH:mm:ss")
    category        = $Category
    totalChecked    = @($Items).Count
    passedCount     = $passed
    duplicateCount  = $dups
    staleCount      = $stales
    anomalyCount    = $anoms
    incompleteCount = $incomps
    details         = @($details | Select-Object -First 15)
  }
  $script:Hub.validationReports = @($report) + @($script:Hub.validationReports | Select-Object -First 49)
  return [PSCustomObject]@{ items = $validated; report = $report }
}

# ================= 接口测试与五分类真实采集 =================
function Record-EndpointCall {
  param($Ep, [string]$Trigger, [bool]$Success, [int]$HttpStatus, [int]$LatencyMs, [int]$ItemsCount, [string]$ErrorMsg)
  $nowStr = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $Ep.totalReq = [int]$Ep.totalReq + 1
  if ($Success) {
    $Ep.successReq = [int]$Ep.successReq + 1
    $Ep.lastSuccessAt = $nowStr
    $Ep.lastError = ""
    $Ep.health = if ($LatencyMs -gt 3200) { "degraded" } else { "healthy" }
  } else {
    $Ep.lastError = $ErrorMsg
    $Ep.health = "failed"
  }
  $Ep.lastLatencyMs = $LatencyMs
  $Ep.lastUpdatedAt = $nowStr

  $log = [PSCustomObject]@{
    id            = "log_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    endpointId    = $Ep.id
    endpointName  = $Ep.name
    triggerType   = $Trigger
    httpStatus    = $HttpStatus
    success       = $Success
    latencyMs     = $LatencyMs
    itemsReturned = $ItemsCount
    error         = $ErrorMsg
    requestedAt   = $nowStr
  }
  $script:Hub.requestLogs = @($log) + @($script:Hub.requestLogs | Select-Object -First 199)
  return $log
}

function Parse-CollectedByEndpoint {
  param($Ep, [string]$Body)
  $nowStr = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $out = @()

  if ($Ep.id -eq "ep_mkt_tencent") {
    $meta = @{
      sh000001 = @{ name = "上证指数"; code = "000001.SH" }
      sz399001 = @{ name = "深证成指"; code = "399001.SZ" }
      sh000300 = @{ name = "沪深300";  code = "000300.SH" }
      sz399006 = @{ name = "创业板指"; code = "399006.SZ" }
      sh000688 = @{ name = "科创50";   code = "000688.SH" }
      r_hkHSI  = @{ name = "恒生指数"; code = "HSI.HK" }
    }
    foreach ($k in $meta.Keys) {
      if ($Body -match "v_$k=`"([^`"]+)`"") {
        $p = $Matches[1].Split("~")
        if ($p.Length -gt 32) {
          $px = 0.0; $chg = 0.0; $pct = 0.0
          [double]::TryParse($p[3], [ref]$px) | Out-Null
          [double]::TryParse($p[31], [ref]$chg) | Out-Null
          [double]::TryParse($p[32], [ref]$pct) | Out-Null
          if ($px -gt 0) {
            $out += [PSCustomObject]@{
              id = "mkt_$k"; subTag = $meta[$k].code; endpointId = $Ep.id; sourceName = $Ep.sourceOrg; credibility = $Ep.credibility;
              title = "$($meta[$k].name) ($($meta[$k].code))";
              summary = "最新点位 $px | 涨跌 $chg ($pct%) | 公开源可能存在 3-15 秒延迟";
              originalUrl = "https://gu.qq.com/$k"; publishedAt = $nowStr;
              payload = [PSCustomObject]@{ code = $meta[$k].code; name = $meta[$k].name; price = $px; change = $chg; pct = $pct; delayNote = "免费公开源，延迟约 3-15 秒" }
            }
          }
        }
      }
    }
  } elseif ($Ep.id -eq "ep_mkt_eastmoney") {
    try {
      $parsed = $Body | ConvertFrom-Json
      foreach ($it in @($parsed.data.diff)) {
        $px = [double]$it.f2; $pct = [double]$it.f3; $chg = [double]$it.f4
        if ($px -gt 0) {
          $out += [PSCustomObject]@{
            id = "mkt_em_$($it.f12)"; subTag = [string]$it.f12; endpointId = $Ep.id; sourceName = $Ep.sourceOrg; credibility = $Ep.credibility;
            title = "$($it.f14) ($($it.f12))";
            summary = "最新点位 $px | 涨跌 $chg ($pct%) | 备用行情源";
            originalUrl = "https://quote.eastmoney.com/"; publishedAt = $nowStr;
            payload = [PSCustomObject]@{ code = [string]$it.f12; name = [string]$it.f14; price = $px; change = $chg; pct = $pct; delayNote = "备用公开源" }
          }
        }
      }
    } catch {}
  } elseif ($Ep.id -eq "ep_news_cctv") {
    $idx = $Body.IndexOf("economy_zixun(")
    if ($idx -ge 0) {
      $j = $Body.Substring($idx + 14).Trim()
      if ($j.EndsWith(");")) { $j = $j.Substring(0, $j.Length - 2) } elseif ($j.EndsWith(")")) { $j = $j.Substring(0, $j.Length - 1) }
      try {
        $p = $j | ConvertFrom-Json
        foreach ($it in @($p.data.list | Select-Object -First 12)) {
          $t = Strip-Html $it.title
          if ($t.Length -lt 6) { continue }
          $out += [PSCustomObject]@{
            subTag = "央媒财经"; endpointId = $Ep.id; sourceName = $Ep.sourceOrg; credibility = $Ep.credibility;
            title = $t; summary = (Strip-Html $it.brief); originalUrl = [string]$it.url; publishedAt = $(if ($it.focus_date) { [string]$it.focus_date } else { $nowStr }); payload = $null
          }
        }
      } catch {}
    }
  } elseif ($Ep.id -eq "ep_news_em724" -or $Ep.id -eq "ep_ind_focus") {
    $indMap = @{
      "人工智能"   = '人工智能|AI|大模型|算力|智算'
      "半导体"     = '半导体|芯片|集成电路|光刻|晶圆'
      "机器人"     = '机器人|人形机器人|具身智能'
      "卫星互联网" = '卫星互联网|低轨卫星|商业航天|星网'
      "光通信"     = '光通信|光模块|CPO|光纤|硅光'
      "新能源"     = '新能源|光伏|储能|锂电|风电|固态电池'
    }
    try {
      $p = $Body | ConvertFrom-Json
      foreach ($it in @($p.data.fastNewsList | Select-Object -First 20)) {
        $t = ([string]$it.title).Trim(); $s = ([string]$it.summary).Trim()
        if (-not $t -and $s) { $t = $s.Substring(0, [Math]::Min(48, $s.Length)) }
        if ($t.Length -lt 5) { continue }
        $sub = "综合快讯"
        if ($Ep.id -eq "ep_ind_focus") {
          $matchedInd = $null
          foreach ($ik in $indMap.Keys) {
            if ("$t $s" -match $indMap[$ik]) { $matchedInd = $ik; break }
          }
          if (-not $matchedInd) { continue }
          $sub = $matchedInd
        }
        $out += [PSCustomObject]@{
          subTag = $sub; endpointId = $Ep.id; sourceName = $Ep.sourceOrg; credibility = $Ep.credibility;
          title = $t; summary = $s; originalUrl = "https://kuaixun.eastmoney.com/"; publishedAt = $(if ($it.showTime) { [string]$it.showTime } else { $nowStr }); payload = $null
        }
      }
    } catch {}
  } else {
    # 通用官方 HTML 公开页面链接解析（人民网、国务院、证监会、发改委、工信部、巨潮资讯）
    $uri = [System.Uri]$Ep.url
    $base = "$($uri.Scheme)://$($uri.Host)"
    $seen = @{}
    $ms = [regex]::Matches($Body, '<a[^>]+href=["'']([^"'']+\.(?:html|htm|shtml))["''][^>]*>(.*?)</a>', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Singleline)
    foreach ($m in $ms) {
      $href = $m.Groups[1].Value.Trim()
      $t = Strip-Html $m.Groups[2].Value
      if ($t.Length -lt 10 -or $t.Length -gt 90 -or $seen.ContainsKey($t)) { continue }
      if ($href.StartsWith("//")) { $href = "https:$href" }
      elseif ($href.StartsWith("/")) { $href = "$base$href" }
      elseif (-not $href.StartsWith("http")) { $href = "$base/$href" }
      $seen[$t] = $true
      $out += [PSCustomObject]@{
        subTag = $Ep.sourceOrg; endpointId = $Ep.id; sourceName = $Ep.sourceOrg; credibility = $Ep.credibility;
        title = $t; summary = "官方公开频道采集（$($Ep.sourceOrg)）"; originalUrl = $href; publishedAt = $nowStr; payload = $null
      }
      if ($out.Count -ge 10) { break }
    }
  }
  return $out
}

function Invoke-TestOrCollectEndpoint {
  param($Ep, [string]$Trigger = "manual", [bool]$StoreCollected = $false)
  if ($Ep.status -eq "paused") {
    return [PSCustomObject]@{ ok = $false; error = "该接口已处于暂停状态"; log = $null; items = @() }
  }
  $enc = if ($Ep.format -eq "text/gbk") { "GB18030" } else { "" }
  $resp = Invoke-SafeHttpGet -Url $Ep.url -ForceEncoding $enc -TimeoutMs 4500
  $items = @()
  if ($resp.ok) {
    $items = @(Parse-CollectedByEndpoint -Ep $Ep -Body $resp.body)
  }
  $log = Record-EndpointCall -Ep $Ep -Trigger $Trigger -Success $resp.ok -HttpStatus $resp.httpStatus -LatencyMs $resp.latencyMs -ItemsCount $items.Count -ErrorMsg $resp.error

  $valReport = $null
  if ($StoreCollected -and $resp.ok -and $items.Count -gt 0) {
    $vr = Invoke-ValidateBatch -Items $items -Category $Ep.category
    $valReport = $vr.report
    $passedItems = @($vr.items | Where-Object { $_.passed })
    if ($passedItems.Count -gt 0) {
      $script:Hub.collectedItems = @($passedItems) + @($script:Hub.collectedItems | Select-Object -First 240)
    }
  }
  Save-HubDb $script:Hub
  return [PSCustomObject]@{ ok = $resp.ok; httpStatus = $resp.httpStatus; latencyMs = $resp.latencyMs; itemsCount = $items.Count; error = $resp.error; log = $log; validationReport = $valReport; sampleItems = @($items | Select-Object -First 5) }
}

# ================= Reverse API Engineer 环境检测 & 接口自动发现引擎 =================
function Get-RaeEnvStatus {
  $cmds = @("reverse-api-engineer", "agy", "python", "python3", "node", "uv", "psql", "docker")
  $found = @{}
  foreach ($c in $cmds) {
    $g = Get-Command $c -ErrorAction SilentlyContinue
    # 过滤掉 WindowsApps 空壳 python.exe 占位符
    if ($g -and $g.Source -notlike "*WindowsApps*") { $found[$c] = $g.Source } else { $found[$c] = $null }
  }
  return [PSCustomObject]@{
    raeInstalled   = [bool]$found["reverse-api-engineer"]
    raePath        = $found["reverse-api-engineer"]
    agyInstalled   = [bool]$found["agy"]
    agyPath        = $found["agy"]
    pythonReal     = [bool]($found["python"] -or $found["python3"])
    nodeInstalled  = [bool]$found["node"]
    uvInstalled    = [bool]$found["uv"]
    psqlInstalled  = [bool]$found["psql"]
    dockerInstalled= [bool]$found["docker"]
    readyForRaeCli = [bool]($found["reverse-api-engineer"] -and $found["node"])
    autoExecuteGenerated = $false
    installHint    = "需安装 Python 3.11+ 与 Node.js 20.19+ 后运行: uv tool install reverse-api-engineer && agy login"
  }
}

function Build-ClientCodeDraft {
  param([string]$TargetUrl, [string]$Method, [string]$DataType, [string]$Lang)
  $nowIso = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  if ($Lang -eq "typescript") {
    return "// [待人工审核] 自动生成的 TypeScript 客户端（禁止未经审核自动执行）`n// 来源：$TargetUrl | 类型：$DataType | 时间：$nowIso`nexport async function fetchAuthorizedData(timeoutMs = 8000): Promise<string> {`n  const ctrl = new AbortController();`n  const t = setTimeout(() => ctrl.abort(), timeoutMs);`n  try {`n    const res = await fetch(`"$TargetUrl`", { method: `"$Method`", signal: ctrl.signal });`n    if (!res.ok) throw new Error(`"HTTP `" + res.status);`n    return await res.text();`n  } finally { clearTimeout(t); }`n}"
  }
  if ($Lang -eq "javascript") {
    return "// [待人工审核] 自动生成的 JavaScript 客户端（需人工测试与审核通过后上线）`n// 来源：$TargetUrl | 类型：$DataType | 时间：$nowIso`nexport async function fetchAuthorizedData() {`n  const res = await fetch(`"$TargetUrl`", { method: `"$Method`" });`n  if (!res.ok) throw new Error(`"HTTP `" + res.status);`n  return await res.text();`n}"
  }
  return "# [待人工审核] 自动生成的 Python API 客户端（严禁未经审核自动执行）`n# 来源：$TargetUrl | 数据类型：$DataType | 生成时间：$nowIso`nimport httpx`n`ndef fetch_authorized_data(timeout: float = 8.0) -> dict:`n    with httpx.Client(timeout=timeout, follow_redirects=True) as client:`n        resp = client.request(`"$Method`", `"$TargetUrl`", headers={`"Accept`": `"application/json, text/plain, */*`"})`n        resp.raise_for_status()`n        ctype = resp.headers.get(`"content-type`", `"`")`n        return {`"status`": resp.status_code, `"content_type`": ctype, `"data`": resp.json() if `"json`" in ctype.lower() else resp.text[:3000]}"
}

function Invoke-RunDiscoveryTask {
  param([string]$TargetUrl, [string]$DataType, [string]$Lang = "python", [string]$Category = "news")
  $nowStr = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $check = Test-SafeTargetUrl $TargetUrl
  if (-not $check.ok) {
    Add-AuditLog -Action "discovery_blocked" -Target $TargetUrl -Detail $check.reason
    Save-HubDb $script:Hub
    return [PSCustomObject]@{ ok = $false; error = $check.reason }
  }

  $red = Redact-SensitiveUrl $TargetUrl
  $cleanUrl = $red.clean
  $env = Get-RaeEnvStatus
  $logs = @(
    "[$nowStr] 1. 安全校验通过：目标域名 $($check.domain) 位于授权白名单，无 SSRF 风险。",
    "[$nowStr] 2. 敏感字段脱敏检查完成：$(if ($red.redacted.Count -gt 0) { '已自动屏蔽 ' + ($red.redacted -join ', ') } else { 'URL 无敏感凭证参数' })。"
  )

  $engineMode = "safe_inspector"
  if ($env.readyForRaeCli) {
    $engineMode = "rae_cli_ready"
    $logs += "[$nowStr] 3. 检测到本机已安装 Reverse API Engineer CLI ($($env.raePath))，支持 Antigravity CLI (sdk=agy) 模式。"
  } else {
    $logs += "[$nowStr] 3. 本机尚未安装 Python 3.11+ / Node 20.19+ / reverse-api-engineer CLI；已切换为内置合规公开端点探查模式（完整 RAE CLI 命令已同步生成）。"
  }

  $resp = Invoke-SafeHttpGet -Url $cleanUrl -TimeoutMs 4500
  $discovered = @()
  $redactedAll = @($red.redacted)

  if ($resp.ok) {
    $fmt = if ($resp.contentType -match 'json') { "json" } elseif ($resp.contentType -match 'xml|rss') { "rss/xml" } else { "html" }
    $discovered += [PSCustomObject]@{
      url         = $cleanUrl
      method      = "GET"
      httpStatus  = $resp.httpStatus
      format      = $fmt
      contentType = $resp.contentType
      latencyMs   = $resp.latencyMs
      note        = "主目标公开入口"
    }
    # 扫描公开页面内嵌的同白名单 JSON/JSONP/RSS 端点
    $subMatches = [regex]::Matches($resp.body.Substring(0, [Math]::Min($resp.body.Length, 32000)), 'https?://[^\s"''<>]+(?:\.json|\.jsonp|\.xml|/api/[^\s"''<>]+)')
    foreach ($sm in $subMatches) {
      $cand = $sm.Value
      $cCheck = Test-SafeTargetUrl $cand
      if ($cCheck.ok -and -not ($discovered | Where-Object { $_.url -eq $cand })) {
        $discovered += [PSCustomObject]@{ url = $cand; method = "GET"; httpStatus = $null; format = "json/xml"; contentType = ""; latencyMs = $null; note = "公开源码引用候选接口" }
      }
      if ($discovered.Count -ge 6) { break }
    }
    $logs += "[$nowStr] 4. 探查完成：HTTP $($resp.httpStatus) ($($resp.latencyMs)ms)，识别公开候选接口 $($discovered.Count) 个。"
  } else {
    $logs += "[$nowStr] 4. 实时探查返回故障：$($resp.error)（严禁伪造接口响应，仍保留审阅态模板与 RAE 命令供联网后重试）。"
    $discovered += [PSCustomObject]@{ url = $cleanUrl; method = "GET"; httpStatus = $resp.httpStatus; format = "unknown"; contentType = ""; latencyMs = $resp.latencyMs; note = "探查失败：$($resp.error)" }
  }

  $firstUrl = $discovered[0].url
  $clientCode = Build-ClientCodeDraft -TargetUrl $firstUrl -Method "GET" -DataType $DataType -Lang $Lang
  $raeCmd = "reverse-api-engineer `"Analyze authorized public $DataType endpoint on $cleanUrl without bypassing auth`" --output-dir ./generated_clients_staging"
  $docMd = "# 自动发现接口文档（待人工审核）`n- 原始来源：$cleanUrl`n- 目标数据类型：$DataType`n- 识别时间：$nowStr`n- 识别方式：$engineMode`n- 候选接口数：$($discovered.Count)`n- RAE CLI 等价命令：$raeCmd`n- 安全红线：未执行生成代码；须人工测试并点击「审核通过」后才可加入正式 API 管理中心。"

  $task = [PSCustomObject]@{
    id                 = "disc_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    targetUrl          = $cleanUrl
    targetDomain       = $check.domain
    dataType           = $DataType
    category           = $Category
    targetLanguage     = $Lang
    engineMode         = $engineMode
    status             = "pending_review"
    executionLogs      = $logs
    discoveredApis     = $discovered
    sensitiveRedacted  = $redactedAll
    generatedClient    = $clientCode
    generatedDocMd     = $docMd
    raeCliCommand      = $raeCmd
    testPassed         = $false
    testResult         = $null
    reviewStatus       = "pending"
    reviewedBy         = ""
    reviewedAt         = ""
    reviewNote         = ""
    promotedEndpointId = ""
    createdAt          = $nowStr
  }

  $script:Hub.discoveryTasks = @($task) + @($script:Hub.discoveryTasks | Select-Object -First 49)
  Add-AuditLog -Action "discovery_created" -Target $task.id -Detail "域名=$($check.domain), 类型=$DataType, 语言=$Lang"
  Save-HubDb $script:Hub
  return [PSCustomObject]@{ ok = $true; task = $task }
}

# ================= HTTP/1.1 TCP 用户态服务器 (127.0.0.1:8090) =================
function Send-Http {
  param($Stream, [int]$Status, [string]$StatusText, [string]$ContentType, [byte[]]$BodyBytes)
  if (-not $BodyBytes) { $BodyBytes = [byte[]]@() }
  $h = "HTTP/1.1 $Status $StatusText`r`nContent-Type: $ContentType`r`nContent-Length: $($BodyBytes.Length)`r`nAccess-Control-Allow-Origin: *`r`nAccess-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
  $hb = [System.Text.Encoding]::ASCII.GetBytes($h)
  $Stream.Write($hb, 0, $hb.Length)
  if ($BodyBytes.Length -gt 0) { $Stream.Write($BodyBytes, 0, $BodyBytes.Length) }
  $Stream.Flush()
}

function Send-Json {
  param($Stream, $Obj, [int]$Status = 200)
  $st = switch ($Status) { 200 { "OK" } 201 { "Created" } 400 { "Bad Request" } 403 { "Forbidden" } 404 { "Not Found" } 429 { "Too Many Requests" } default { "Error" } }
  $json = $Obj | ConvertTo-Json -Depth 12 -Compress
  Send-Http -Stream $Stream -Status $Status -StatusText $st -ContentType "application/json; charset=utf-8" -BodyBytes ([System.Text.Encoding]::UTF8.GetBytes($json))
}

function Read-HttpReq {
  param($Stream)
  $Stream.ReadTimeout = 4000
  $ms = New-Object System.IO.MemoryStream
  $buf = New-Object byte[] 4096
  $hEnd = -1; $raw = [byte[]]@()
  while ($true) {
    $r = $Stream.Read($buf, 0, $buf.Length)
    if ($r -le 0) { break }
    $ms.Write($buf, 0, $r)
    $raw = $ms.ToArray()
    $idx = [System.Text.Encoding]::ASCII.GetString($raw).IndexOf("`r`n`r`n")
    if ($idx -ge 0) { $hEnd = $idx + 4; break }
    if ($raw.Length -gt 65536) { break }
  }
  if ($hEnd -lt 0) { return $null }
  $hText = [System.Text.Encoding]::ASCII.GetString($raw, 0, $hEnd - 4)
  $lines = $hText -split "`r`n"
  $parts = $lines[0].Split(" ")
  if ($parts.Length -lt 2) { return $null }
  $method = $parts[0].ToUpper()
  $rawT = $parts[1]
  $qIdx = $rawT.IndexOf("?")
  $path = if ($qIdx -ge 0) { $rawT.Substring(0, $qIdx) } else { $rawT }
  $query = if ($qIdx -ge 0) { $rawT.Substring($qIdx + 1) } else { "" }
  $cl = 0
  foreach ($ln in $lines) { if ($ln -match "^Content-Length:\s*(\d+)") { $cl = [int]$Matches[1]; break } }
  $got = $raw.Length - $hEnd
  while ($got -lt $cl) {
    $r = $Stream.Read($buf, 0, [Math]::Min($buf.Length, $cl - $got))
    if ($r -le 0) { break }
    $ms.Write($buf, 0, $r); $got += $r
  }
  $all = $ms.ToArray()
  $body = if ($cl -gt 0 -and $all.Length -ge ($hEnd + $cl)) { [System.Text.Encoding]::UTF8.GetString($all, $hEnd, $cl) } elseif ($all.Length -gt $hEnd) { [System.Text.Encoding]::UTF8.GetString($all, $hEnd, $all.Length - $hEnd) } else { "" }
  return [PSCustomObject]@{ Method = $method; Path = $path; Query = $query; Body = $body }
}

$script:RateBuckets = @{}
function Test-RateLimit {
  param([string]$Key = "local", [int]$MaxPerMin = 120)
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if (-not $script:RateBuckets.ContainsKey($Key)) { $script:RateBuckets[$Key] = New-Object System.Collections.ArrayList }
  $arr = $script:RateBuckets[$Key]
  while ($arr.Count -gt 0 -and ($now - $arr[0]) -gt 60) { $arr.RemoveAt(0) }
  if ($arr.Count -ge $MaxPerMin) { return $false }
  [void]$arr.Add($now)
  return $true
}

$tcp = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
try { $tcp.Start() } catch {
  Write-Host "数据中枢已在端口 $Port 运行中。" -ForegroundColor Yellow
  exit 0
}

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host " 李氏智能市场数据中枢 (Data Hub API) 已启动：http://127.0.0.1:$Port" -ForegroundColor Green
Write-Host " 独立数据库：$DbPath（不改动原有 8080 与 store.json）" -ForegroundColor Gray
Write-Host "=================================================================" -ForegroundColor Cyan

try {
  while ($true) {
    $client = $tcp.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $req = Read-HttpReq -Stream $stream
      if (-not $req) { continue }
      $path = $req.Path; $method = $req.Method; $query = $req.Query

      if ($method -eq "OPTIONS") { Send-Http $stream 204 "No Content" "text/plain" ([byte[]]@()); continue }
      if (-not (Test-RateLimit "hub" 180)) { Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "请求频率超限 (429)" }) 429; continue }

      if ($path -eq "/hub/api/health") {
        Send-Json $stream ([PSCustomObject]@{
          ok             = $true
          service        = "ldx-market-data-hub-runtime"
          port           = $Port
          serverTime     = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
          uptimeSeconds  = [Math]::Floor(((Get-Date) - $StartTime).TotalSeconds)
          endpointsCount = @($script:Hub.endpoints).Count
          collectedCount = @($script:Hub.collectedItems).Count
          tasksCount     = @($script:Hub.discoveryTasks).Count
          raeEnv         = Get-RaeEnvStatus
        })
        continue
      }

      if ($path -eq "/hub/api/env/check") {
        Send-Json $stream ([PSCustomObject]@{ ok = $true; env = Get-RaeEnvStatus })
        continue
      }

      # 域名白名单管理
      if ($path -eq "/hub/api/whitelist") {
        if ($method -eq "GET") {
          Send-Json $stream ([PSCustomObject]@{ ok = $true; items = @($script:Hub.whitelist) })
          continue
        }
        if ($method -eq "POST") {
          $b = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
          if (-not $b -or -not $b.domain) { Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "缺少域名 domain" }) 400; continue }
          $dom = ([string]$b.domain).ToLower().Trim() -replace '^https?://', '' -replace '/.*$', ''
          if ($dom -eq "localhost" -or (Test-IsPrivateIp $dom)) {
            Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "安全拦截：禁止将本地或内网 IP 加入白名单" }) 403
            continue
          }
          if (-not ($script:Hub.whitelist | Where-Object { $_.domain -eq $dom })) {
            $script:Hub.whitelist = @([PSCustomObject]@{
              domain       = $dom
              organization = $(if ($b.organization) { [string]$b.organization } else { $dom })
              credibility  = $(if ($b.credibility) { [string]$b.credibility } else { "authorized" })
              usagePolicy  = $(if ($b.usagePolicy) { [string]$b.usagePolicy } else { "人工授权公开只读访问" })
              enabled      = $true
              createdAt    = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
            }) + @($script:Hub.whitelist)
            Add-AuditLog -Action "whitelist_add" -Target $dom -Detail "新增授权白名单域名"
            Save-HubDb $script:Hub
          }
          Send-Json $stream ([PSCustomObject]@{ ok = $true; items = @($script:Hub.whitelist) }) 201
          continue
        }
      }

      # API 管理中心路由
      if ($path -eq "/hub/api/endpoints" -and $method -eq "GET") {
        Send-Json $stream ([PSCustomObject]@{ ok = $true; items = @($script:Hub.endpoints) })
        continue
      }

      if ($path -eq "/hub/api/endpoints/test" -and $method -eq "POST") {
        $b = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
        $ep = $script:Hub.endpoints | Where-Object { $_.id -eq [string]$b.id } | Select-Object -First 1
        if (-not $ep) { Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "接口不存在" }) 404; continue }
        $res = Invoke-TestOrCollectEndpoint -Ep $ep -Trigger "manual_test" -StoreCollected $true
        Add-AuditLog -Action "endpoint_test" -Target $ep.id -Detail "ok=$($res.ok) status=$($res.httpStatus) latency=$($res.latencyMs)ms"
        Save-HubDb $script:Hub
        Send-Json $stream ([PSCustomObject]@{ ok = $true; result = $res; endpoint = $ep })
        continue
      }

      if ($path -eq "/hub/api/endpoints/toggle" -and $method -eq "POST") {
        $b = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
        $ep = $script:Hub.endpoints | Where-Object { $_.id -eq [string]$b.id } | Select-Object -First 1
        if (-not $ep) { Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "接口不存在" }) 404; continue }
        $ep.status = if ($ep.status -eq "paused") { "active" } else { "paused" }
        if ($ep.status -eq "paused") { $ep.health = "paused" }
        Add-AuditLog -Action "endpoint_toggle" -Target $ep.id -Detail "状态切换为 $($ep.status)"
        Save-HubDb $script:Hub
        Send-Json $stream ([PSCustomObject]@{ ok = $true; endpoint = $ep })
        continue
      }

      if ($path -eq "/hub/api/endpoints/fallback" -and $method -eq "POST") {
        $b = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
        $ep = $script:Hub.endpoints | Where-Object { $_.id -eq [string]$b.id } | Select-Object -First 1
        if (-not $ep) { Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "接口不存在" }) 404; continue }
        $fbVal = if ($null -ne $b.fallbackId) { [string]$b.fallbackId } elseif ($null -ne $b.fallbackEndpointId) { [string]$b.fallbackEndpointId } else { "" }
        $ep.fallbackId = $fbVal
        $newVer = "v1." + (@($ep.versions).Count + 1) + ".0"
        $ep.version = $newVer
        $ep.versions = @([PSCustomObject]@{ version = $newVer; date = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss"); note = "更新备用源为 $(if ($ep.fallbackId) { $ep.fallbackId } else { '无' })" }) + @($ep.versions)
        Add-AuditLog -Action "endpoint_fallback_update" -Target $ep.id -Detail "fallbackId=$($ep.fallbackId), version=$newVer"
        Save-HubDb $script:Hub
        Send-Json $stream ([PSCustomObject]@{ ok = $true; endpoint = $ep })
        continue
      }

      # 数据采集中心路由
      if ($path -eq "/hub/api/collector/run" -and $method -eq "POST") {
        $b = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
        $cat = if ($b -and $b.category) { [string]$b.category } else { "all" }
        $targets = @($script:Hub.endpoints | Where-Object { $_.status -eq "active" -and ($cat -eq "all" -or $_.category -eq $cat) })
        $runSummary = @()
        foreach ($ep in $targets) {
          $r = Invoke-TestOrCollectEndpoint -Ep $ep -Trigger "collector_run" -StoreCollected $true
          $usedFallback = $false
          if (-not $r.ok -and $ep.fallbackId) {
            $fb = $script:Hub.endpoints | Where-Object { $_.id -eq $ep.fallbackId -and $_.status -eq "active" } | Select-Object -First 1
            if ($fb) {
              $rFb = Invoke-TestOrCollectEndpoint -Ep $fb -Trigger "fallback" -StoreCollected $true
              if ($rFb.ok) { $usedFallback = $true; $r = $rFb }
            }
          }
          $runSummary += [PSCustomObject]@{
            endpointId   = $ep.id
            name         = $ep.name
            category     = $ep.category
            ok           = $r.ok
            usedFallback = $usedFallback
            itemsCount   = $r.itemsCount
            latencyMs    = $r.latencyMs
            error        = $r.error
          }
        }
        Add-AuditLog -Action "collector_run" -Target $cat -Detail "触发采集 $($targets.Count) 个数据源"
        Save-HubDb $script:Hub
        Send-Json $stream ([PSCustomObject]@{ ok = $true; category = $cat; results = $runSummary; totalStored = @($script:Hub.collectedItems).Count })
        continue
      }

      if ($path -eq "/hub/api/data/feed" -and $method -eq "GET") {
        $cat = "all"
        if ($query -match "category=([^&]+)") { $cat = [System.Uri]::UnescapeDataString($Matches[1]) }
        $items = @($script:Hub.collectedItems | Where-Object { $cat -eq "all" -or $_.category -eq $cat } | Select-Object -First 80)
        $failedEps = @($script:Hub.endpoints | Where-Object { $_.health -eq "failed" -and ($cat -eq "all" -or $_.category -eq $cat) } | ForEach-Object { [PSCustomObject]@{ id = $_.id; name = $_.name; error = $_.lastError; lastUpdatedAt = $_.lastUpdatedAt } })
        Send-Json $stream ([PSCustomObject]@{
          ok              = $true
          category        = $cat
          updatedAt       = $script:Hub.updatedAt
          items           = $items
          failedEndpoints = $failedEps
          latestReports   = @($script:Hub.validationReports | Select-Object -First 10)
        })
        continue
      }

      if ($path -eq "/hub/api/validator/reports" -and $method -eq "GET") {
        Send-Json $stream ([PSCustomObject]@{ ok = $true; items = @($script:Hub.validationReports) })
        continue
      }

      # AI 接口工程师 (Reverse API Engineer) 路由
      if ($path -eq "/hub/api/discovery/tasks") {
        if ($method -eq "GET") {
          Send-Json $stream ([PSCustomObject]@{ ok = $true; items = @($script:Hub.discoveryTasks) })
          continue
        }
        if ($method -eq "POST") {
          $b = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
          $inUrl  = if ($b -and $b.targetUrl) { [string]$b.targetUrl } elseif ($b -and $b.target_url) { [string]$b.target_url } else { "" }
          $inType = if ($b -and $b.dataType) { [string]$b.dataType } elseif ($b -and $b.data_type) { [string]$b.data_type } else { "" }
          if (-not $inUrl -or -not $inType) {
            Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "请填写公开网站 URL 和目标数据类型" }) 400
            continue
          }
          $lang = if ($b.targetLanguage) { [string]$b.targetLanguage } elseif ($b.target_language) { [string]$b.target_language } else { "python" }
          $cat = if ($b.category) { [string]$b.category } else { "news" }
          $res = Invoke-RunDiscoveryTask -TargetUrl $inUrl -DataType $inType -Lang $lang -Category $cat
          Send-Json $stream $res $(if ($res.ok) { 201 } else { 403 })
          continue
        }
      }

      if ($path -eq "/hub/api/discovery/test" -and $method -eq "POST") {
        $b = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
        $task = $script:Hub.discoveryTasks | Where-Object { $_.id -eq [string]$b.taskId } | Select-Object -First 1
        if (-not $task) { Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "任务不存在" }) 404; continue }
        $tUrl = if ($b.endpointUrl) { [string]$b.endpointUrl } else { [string]$task.targetUrl }
        $resp = Invoke-SafeHttpGet -Url $tUrl -TimeoutMs 4500
        $task.testPassed = [bool]$resp.ok
        $task.testResult = [PSCustomObject]@{
          testedAt    = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
          url         = $tUrl
          ok          = $resp.ok
          httpStatus  = $resp.httpStatus
          latencyMs   = $resp.latencyMs
          contentType = $resp.contentType
          sample      = if ($resp.body) { $resp.body.Substring(0, [Math]::Min(300, $resp.body.Length)) } else { "" }
          error       = $resp.error
        }
        $task.executionLogs = @($task.executionLogs) + @("[$(Get-Date -Format 'HH:mm:ss')] 人工触发接口测试：ok=$($resp.ok), HTTP=$($resp.httpStatus), $($resp.latencyMs)ms")
        Add-AuditLog -Action "discovery_test" -Target $task.id -Detail "url=$tUrl, ok=$($resp.ok)"
        Save-HubDb $script:Hub
        Send-Json $stream ([PSCustomObject]@{ ok = $true; task = $task })
        continue
      }

      if ($path -eq "/hub/api/discovery/review" -and $method -eq "POST") {
        $b = if ($req.Body.Trim()) { $req.Body | ConvertFrom-Json } else { $null }
        $tid = if ($b -and $b.taskId) { [string]$b.taskId } elseif ($b -and $b.id) { [string]$b.id } else { "" }
        $task = $script:Hub.discoveryTasks | Where-Object { $_.id -eq $tid } | Select-Object -First 1
        if (-not $task) { Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "任务不存在" }) 404; continue }
        $decision = [string]$b.decision
        $reviewer = if ($b.reviewer) { [string]$b.reviewer } else { "admin" }
        $note = if ($b.reviewNote) { [string]$b.reviewNote } else { [string]$b.note }

        if ($decision -eq "approved" -and -not $task.testPassed) {
          Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "安全规则拦截：必须先通过接口测试 (testPassed=true) 才允许人工审核上线！" }) 400
          continue
        }

        $nowStr = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
        $task.reviewStatus = $decision
        $task.status = $decision
        $task.reviewedBy = $reviewer
        $task.reviewedAt = $nowStr
        $task.reviewNote = $note

        $promoted = $null
        if ($decision -eq "approved") {
          $newEpId = "ep_custom_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
          $wlMatch = $script:Hub.whitelist | Where-Object { $task.targetDomain -eq $_.domain -or $task.targetDomain.EndsWith("." + $_.domain) } | Select-Object -First 1
          $cred = if ($wlMatch) { $wlMatch.credibility } else { "authorized" }
          $promoted = [PSCustomObject]@{
            id = $newEpId; name = "$($task.dataType) ($($task.targetDomain))"; category = $task.category;
            sourceOrg = if ($wlMatch) { $wlMatch.organization } else { $task.targetDomain }; credibility = $cred;
            url = $task.targetUrl; method = "GET"; purpose = "经 AI 接口工程师发现并通过人工审核上线：$($task.dataType)";
            format = "auto"; rateLimitRpm = 15; fallbackId = ""; status = "active"; health = "healthy"; version = "v1.0.0";
            totalReq = 1; successReq = 1; lastLatencyMs = if ($task.testResult) { $task.testResult.latencyMs } else { 0 };
            lastUpdatedAt = $nowStr; lastSuccessAt = $nowStr; lastError = "";
            versions = @([PSCustomObject]@{ version = "v1.0.0"; date = $nowStr; note = "由审核人 $reviewer 批准上线（任务 $($task.id)）" })
          }
          $script:Hub.endpoints = @($promoted) + @($script:Hub.endpoints)
          $task.promotedEndpointId = $newEpId
        }

        Add-AuditLog -Action "discovery_$decision" -Target $task.id -Detail "reviewer=$reviewer, promoted=$($task.promotedEndpointId), note=$note" -Actor $reviewer
        Save-HubDb $script:Hub
        Send-Json $stream ([PSCustomObject]@{ ok = $true; task = $task; promotedEndpoint = $promoted })
        continue
      }

      if ($path -eq "/hub/api/logs" -and $method -eq "GET") {
        Send-Json $stream ([PSCustomObject]@{ ok = $true; requestLogs = @($script:Hub.requestLogs); auditLogs = @($script:Hub.auditLogs) })
        continue
      }

      Send-Json $stream ([PSCustomObject]@{ ok = $false; error = "Not Found: $path" }) 404
    } catch {
      try { Send-Json $stream ([PSCustomObject]@{ ok = $false; error = $_.Exception.Message }) 500 } catch {}
    } finally {
      $client.Close()
    }
  }
} finally {
  $tcp.Stop()
}

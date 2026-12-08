# Bolt for Tally: local server.
# Serves the site from .\site and forwards POST /tally to TallyPrime on this
# computer. Tally's own HTTP server sends no CORS headers, so a browser page
# can't read its replies directly; this server is the go-between.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File server.ps1 [-Port 8080]
#
# The page says which Tally port to use in the X-Tally-Port header (default
# 9000). Only 127.0.0.1 is ever contacted, and the server only listens on
# localhost, so nothing here is reachable from the network.
param(
  [int]$Port = 8080,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot 'site'
$types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'
  '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon'; '.woff2' = 'font/woff2'
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch {
  Write-Host "Could not start on port $Port ($($_.Exception.Message)). Is it already running? Try -Port 8081." -ForegroundColor Red
  exit 1
}
$url = "http://localhost:$Port/"
Write-Host "Bolt for Tally is running at $url  (Ctrl+C to stop)" -ForegroundColor Green
if (-not $NoBrowser) { Start-Process $url }

function Send-Bytes($res, [int]$status, [string]$type, [byte[]]$bytes) {
  $res.StatusCode = $status
  $res.ContentType = $type
  $res.Headers.Add('Cache-Control', 'no-store')
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
  $res.OutputStream.Close()
}
function Send-Text($res, [int]$status, [string]$text) {
  Send-Bytes $res $status 'text/plain; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($text))
}

function Invoke-Tally($req, $res) {
  $tp = 9000
  $h = $req.Headers['X-Tally-Port']
  if ($h) { $tp = [int]$h }
  if ($tp -lt 1024 -or $tp -gt 65535) { Send-Text $res 400 'Tally port must be 1024-65535.'; return }
  $ms = New-Object IO.MemoryStream
  $req.InputStream.CopyTo($ms)
  $body = $ms.ToArray()
  try {
    $t = [Net.HttpWebRequest]::Create("http://127.0.0.1:$tp/")
    $t.Method = 'POST'
    $t.Proxy = $null                       # a system proxy would swallow localhost calls
    $t.ContentType = 'text/xml;charset=utf-8'
    $t.Timeout = 600000; $t.ReadWriteTimeout = 600000
    $t.ContentLength = $body.Length
    $s = $t.GetRequestStream(); $s.Write($body, 0, $body.Length); $s.Close()
    $r = $t.GetResponse()
    $out = New-Object IO.MemoryStream
    $r.GetResponseStream().CopyTo($out)
    $r.Close()
    Send-Bytes $res 200 'text/xml; charset=utf-8' $out.ToArray()
  } catch {
    Send-Text $res 502 "Could not reach Tally on port $tp. Open TallyPrime with a company loaded, and check F1 > Settings > Connectivity (TallyPrime acts as Server, port $tp)."
  }
}

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request; $res = $ctx.Response
    try {
      $path = [Uri]::UnescapeDataString($req.Url.AbsolutePath)
      if ($path -eq '/tally') {
        if ($req.HttpMethod -ne 'POST') { Send-Text $res 405 'POST only'; continue }
        Invoke-Tally $req $res
        continue
      }
      if ($path -eq '/' -or $path -eq '') { $path = '/index.html' }
      $file = [IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))
      if (-not $file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $file -PathType Leaf)) {
        Send-Text $res 404 'Not found'; continue
      }
      $ext = [IO.Path]::GetExtension($file).ToLower()
      $type = $types[$ext]; if (-not $type) { $type = 'application/octet-stream' }
      Send-Bytes $res 200 $type ([IO.File]::ReadAllBytes($file))
    } catch {
      try { Send-Text $res 500 $_.Exception.Message } catch {}
    }
  }
} finally {
  $listener.Stop()
}

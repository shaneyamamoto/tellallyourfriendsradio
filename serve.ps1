# Minimal static file server for local preview: powershell -File serve.ps1 [port]
param([int]$Port = 8765)
$root = $PSScriptRoot
$types = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.css'='text/css; charset=utf-8'; '.json'='application/json'; '.svg'='image/svg+xml'; '.png'='image/png' }
$l = New-Object System.Net.HttpListener
$l.Prefixes.Add("http://localhost:$Port/")
$l.Start()
Write-Host "Serving $root at http://localhost:$Port/"

# While this is running, scan for new sets once a day: checked at the start and whenever the page is opened.
# Results show up the next time the page is loaded. Details go to scan.log.
$lastTry = [DateTime]::MinValue
function Start-DailyScan {
  if (([DateTime]::UtcNow - $script:lastTry).TotalHours -lt 1) { return }
  $found = Join-Path $root 'found.js'
  if ((Test-Path $found) -and [IO.File]::ReadAllText($found) -match 'FOUND_AT = "([^"]+)"') {
    if (([DateTimeOffset]::UtcNow - [DateTimeOffset]::Parse($Matches[1])).TotalHours -lt 24) { return }
  }
  $script:lastTry = [DateTime]::UtcNow
  Write-Host 'Scanning for new sets'
  $cmd = "& '$((Join-Path $root 'scan.ps1').Replace("'", "''"))' *> '$((Join-Path $root 'scan.log').Replace("'", "''"))'"
  Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmd)))
}
Start-DailyScan

while ($l.IsListening) {
  $ctx = $l.GetContext()
  if (-not $ctx.Request.IsLocal) { $ctx.Response.StatusCode = 403; $ctx.Response.Close(); continue } # this computer only
  $ctx.Response.Headers.Add('X-Content-Type-Options', 'nosniff')
  $p = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
  if ($p -eq '') { $p = 'index.html' }
  if ($p -eq 'index.html') { Start-DailyScan }
  $f = [IO.Path]::GetFullPath((Join-Path $root $p))
  # Only the site's own files: not the scripts, settings or logs next to them
  if ((Split-Path $f) -eq $root -and $types[[IO.Path]::GetExtension($f)] -and $f -notlike '*.json' -and (Test-Path $f -PathType Leaf)) {
    $b = [IO.File]::ReadAllBytes($f)
    $ext = [IO.Path]::GetExtension($f)
    $ctx.Response.ContentType = $(if ($types[$ext]) { $types[$ext] } else { 'application/octet-stream' })
    $ctx.Response.OutputStream.Write($b, 0, $b.Length)
  } else { $ctx.Response.StatusCode = 404 }
  $ctx.Response.Close()
}

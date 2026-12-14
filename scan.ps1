# Looks for new sets and adds them to found.js. Settings are in scan-config.json.
# Runs in Windows PowerShell 5.1 and PowerShell 7. Keep this file plain ASCII.
#
# Sources (no accounts or keys needed):
#   YouTube and SoundCloud  switched off: their terms don't allow reading their feeds with a script. See README.md
#   Mixcloud                a search for each DJ in sets.js, keeping uploads by the DJ or by the listed uploaders
#                           (NTSRadio is left out on purpose: its shows don't play on other sites)
# sets.js is only read, never changed. An entry in found.js stays until you put its link under "ignore".
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$inv = [Globalization.CultureInfo]::InvariantCulture
$utf8 = New-Object Text.UTF8Encoding $false
$foundFile = Join-Path $PSScriptRoot 'found.js'
$cfg = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'scan-config.json')) | ConvertFrom-Json
$today = [DateTime]::UtcNow.ToString('yyyy-MM-dd', $inv)
$script:worked = 0; $script:failed = 0

function Get-Text($url) {
  for ($try = 1; ; $try++) {
    try {
      $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 30
      return [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
    } catch { if ($try -ge 3) { throw }; Start-Sleep -Seconds (2 * $try) }
  }
}
function Invoke-Source($name, [scriptblock]$do) {
  try { & $do; $script:worked++ } catch { $script:failed++; Write-Host "  could not read ${name}: $($_.Exception.Message)" }
}
# The same set always gives the same key, however its link is written
function Get-Key($url) {
  if ($url -match '(?:[?&]v=|youtu\.be/|/live/|/embed/)([\w-]{11})') { return 'yt:' + $Matches[1] }
  if ($url -match '(soundcloud|mixcloud)\.com/([^?#]+)') { return ($Matches[1] + ':' + $Matches[2].Trim('/')).ToLowerInvariant() }
  return $url
}
function Get-NameKey($name) { ($name.ToLowerInvariant() -replace '[^\p{L}\p{N}]+', ' ').Trim() }
function Get-Day($value) { ([DateTimeOffset]::Parse([string]$value, $inv)).UtcDateTime.ToString('yyyy-MM-dd', $inv) }

# ---------- what the library already has ----------
$known = @{}   # name key -> the spelling used in the library
$have = New-Object 'Collections.Generic.HashSet[string]'
$js = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'sets.js'))
$curated = New-Object 'Collections.Generic.List[string]'
foreach ($m in [regex]::Matches($js, '"?djs"?\s*:\s*\[([^\]]*)\]')) {
  foreach ($n in [regex]::Matches($m.Groups[1].Value, '"((?:[^"\\]|\\.)*)"')) {
    $name = $n.Groups[1].Value; $k = Get-NameKey $name
    if ($k -and -not $known.ContainsKey($k)) { $known[$k] = $name; $curated.Add($name) }
  }
}
foreach ($m in [regex]::Matches($js, '"?url"?\s*:\s*"([^"]+)"')) { [void]$have.Add((Get-Key $m.Groups[1].Value)) }
$ignored = New-Object 'Collections.Generic.HashSet[string]'
foreach ($u in $cfg.ignore) { [void]$ignored.Add((Get-Key $u)) }

$all = New-Object 'Collections.Generic.List[object]'
if (Test-Path $foundFile) {
  $m = [regex]::Match([IO.File]::ReadAllText($foundFile), '(?s)window\.FOUND = (\[.*\]);')
  if (-not $m.Success) { throw 'found.js is not in the expected format. Fix or delete it, then scan again.' }
  $old = ConvertFrom-Json $m.Groups[1].Value
  foreach ($s in $old) {
    $key = Get-Key $s.url
    if ($ignored.Contains($key) -or -not $have.Add($key)) { continue }   # dropped, or since moved to sets.js
    $all.Add($s)
    foreach ($d in $s.djs) { $k = Get-NameKey $d; if ($k -and -not $known.ContainsKey($k)) { $known[$k] = $d } }
  }
}
$before = $all.Count
# popular.js is only read: its sets aren't added twice, and its spellings are used
$popularFile = Join-Path $PSScriptRoot 'popular.js'
if (Test-Path $popularFile) {
  $m = [regex]::Match([IO.File]::ReadAllText($popularFile), '(?s)window\.POPULAR = (\[.*\]);')
  if (-not $m.Success) { throw 'popular.js is not in the expected format.' }
  foreach ($s in (ConvertFrom-Json $m.Groups[1].Value)) {
    [void]$have.Add((Get-Key $s.url))
    foreach ($d in $s.djs) { $k = Get-NameKey $d; if ($k -and -not $known.ContainsKey($k)) { $known[$k] = $d } }
  }
}

# ---------- adding a set ----------
function Split-Names($text, $andMeansB2b) {
  $t = ($text -replace '\s*\([^)]*\)', '' -replace ':?\s*part \d+$', '').Trim()
  if ($known.ContainsKey((Get-NameKey $t))) { return , @($known[(Get-NameKey $t)]) }
  $parts = @($t -split '\s+b2b\s+')
  if ($andMeansB2b) { $parts = @($parts | ForEach-Object { $_ -split '\s+(?:&|and)\s+|\s*,\s*(?:&|and)?\s*' }) }
  $parts = @($parts | ForEach-Object { $_.Trim() } | Where-Object { $_ } | ForEach-Object { $k = Get-NameKey $_; if ($k -and $known.ContainsKey($k)) { $known[$k] } else { $_ } })
  return , $parts
}
# 'ok', 'blocked' (exists, but won't play on other sites) or 'gone'
function Test-Embed($url) {
  $e = [Uri]::EscapeDataString($url)
  $check = if ($url -match 'youtube') { "https://www.youtube.com/oembed?format=json&url=$e" } elseif ($url -match 'soundcloud') { "https://soundcloud.com/oembed?format=json&url=$e" } else { return 'ok' }
  try { [void](Invoke-WebRequest -Uri $check -UseBasicParsing -TimeoutSec 20); return 'ok' }
  catch {
    $code = 0; try { $code = [int]$_.Exception.Response.StatusCode } catch {}
    if ($code -in 401, 403) { return 'blocked' }
    if ($code -in 400, 404) { return 'gone' }
    return 'ok'
  }
}
function Add-Set($djs, $title, $url, $date, $where) {
  $key = Get-Key $url
  if ($ignored.Contains($key) -or $have.Contains($key) -or -not $djs.Count) { return }
  $isKnown = @($djs | Where-Object { $known.ContainsKey((Get-NameKey $_)) }).Count -gt 0
  if (-not $isKnown) {
    if (-not $cfg.addNewDjs) { return }
    if ([DateTime]::ParseExact($date, 'yyyy-MM-dd', $inv) -lt [DateTime]::UtcNow.AddDays(-$cfg.newDjMaxAgeDays)) { return }
  }
  $embed = Test-Embed $url
  if ($embed -eq 'gone') { return }
  [void]$have.Add($key)
  $s = [ordered]@{ title = $title; djs = @($djs); url = $url; date = $date }
  if ($where) { $s.where = $where }
  if ($embed -eq 'blocked') { $s.embed = $false }
  $s.found = $today
  $all.Add([pscustomobject]$s)
  Write-Host "  + $($djs -join ' b2b ') - $title"
}

# ---------- reading titles ----------
# Each channel names its sets its own way. A title that doesn't fit the pattern is skipped rather than guessed at.
function Read-Title($style, $title, $published) {
  $title = ($title -replace '\s+', ' ').Trim()
  switch ($style) {
    'boilerroom' {   # Artist | Boiler Room: City      Artist (Live) | Boiler Room City: Event
      if ($title -notmatch '^(.+?) \| (Boiler Room\b.*)$') { return }
      $who = $Matches[1]; $event = $Matches[2]; $where = ''
      if ($event -match '^Boiler Room: ([^:|]+)$' -or $event -match '^Boiler Room ([^:|]+):') { $where = $Matches[1].Trim() }
      if ($who -match '\blive\b') { $event += ' (live)' }
      return @{ djs = (Split-Names $who $false); title = $event; where = $where; date = $published }
    }
    'lotradio' {     # Artist @TheLotRadio 12-14-2026
      if ($title -notmatch '^(.+?) ?@ ?TheLotRadio (\d\d)-(\d\d)-(\d{4})$') { return }
      $who = $Matches[1]; $date = "$($Matches[4])-$($Matches[2])-$($Matches[3])"
      if ($who -match '\b(presents|takeover|showcase|w/|with|feat\.?)(\s|$)') { return }
      return @{ djs = (Split-Names $who $true); title = 'The Lot Radio'; where = 'New York'; date = $date }
    }
    'cercle' {       # Artist for Cercle at Place      Artist live at Place, for Cercle
      if ($title -notmatch '^([^@#]+?) (?:live |DJ set )?((?:for Cercle|at|in) .+)$' -or $title -notmatch 'Cercle') { return }
      $title -match '^([^@#]+?) (?:live |DJ set )?((?:for Cercle|at|in) .+)$' | Out-Null
      $who = $Matches[1]; $rest = $Matches[2] -replace '^for ', ''
      return @{ djs = (Split-Names $who $false); title = $rest.Substring(0, 1).ToUpper() + $rest.Substring(1); where = ''; date = $published }
    }
  }
}

# ---------- the scan ----------
foreach ($c in $cfg.youtube) {
  Write-Host "YouTube: $($c.name)"
  Invoke-Source $c.name {
    [xml]$x = Get-Text "https://www.youtube.com/feeds/videos.xml?channel_id=$($c.id)"
    foreach ($e in $x.feed.entry) {
      if ($e.link.href -match '/shorts/') { continue }
      $t = Read-Title $c.style $e.title (Get-Day $e.published)
      if ($t) { Add-Set $t.djs $t.title "https://www.youtube.com/watch?v=$($e.videoId)" $t.date $t.where }
    }
  }
}
foreach ($c in $cfg.soundcloud) {
  Write-Host "SoundCloud: $($c.name)"
  Invoke-Source $c.name {
    [xml]$x = Get-Text "https://feeds.soundcloud.com/users/soundcloud:users:$($c.id)/sounds.rss"
    foreach ($i in $x.rss.channel.item) {
      $t = Read-Title $c.style ([string]$i.title) (Get-Day $i.pubDate)
      if ($t) { Add-Set $t.djs $t.title $i.link $t.date $t.where }
    }
  }
}
# Only the DJs in sets.js: a lesser-known name the scan picked up could match a different person on Mixcloud
Write-Host 'Mixcloud'
foreach ($dj in $curated) {
  Invoke-Source "Mixcloud ($dj)" {
    $res = ConvertFrom-Json (Get-Text "https://api.mixcloud.com/search/?type=cloudcast&limit=100&q=$([Uri]::EscapeDataString($dj))")
    $me = Get-NameKey $dj
    foreach ($r in $res.data) {
      $up = $cfg.mixcloud -contains $r.user.username
      $own = (Get-NameKey ($r.user.name -replace '\(?official\)?', '')) -eq $me
      if ((-not $up -and -not $own) -or $r.audio_length -lt 1200) { continue }
      if ($own -and -not $up -and -not $cfg.artistUploads) { continue }
      # The name has to be in the title: an artist's own channel is often full of guest mixes by other people
      $title = ($r.name -replace '\s+', ' ').Trim()
      if (" $(Get-NameKey $title) " -notlike "* $me *") { continue }
      Add-Set @($dj) $title $r.url (Get-Day $r.created_time) ''
    }
    Start-Sleep -Milliseconds 300
  }
}

# ---------- save ----------
if (-not $script:worked) { throw 'No source could be reached, so nothing was changed.' }
$lines = $all | Sort-Object @{ e = { $_.found }; Descending = $true }, @{ e = { $_.date }; Descending = $true }, url | ForEach-Object { '  ' + (ConvertTo-Json $_ -Compress -Depth 4) }
$out = "// Written by scan.ps1 and replaced on every scan. To remove a set for good, add its link to `"ignore`" in scan-config.json.`n" +
  "window.FOUND_AT = `"$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ', $inv))`";`nwindow.FOUND = [`n" + (@($lines) -join ",`n") + "`n];`n"
$tmp = "$foundFile.tmp"
[IO.File]::WriteAllText($tmp, $out, $utf8)
Move-Item $tmp $foundFile -Force
Write-Host "Done: $($all.Count - $before) new, $($all.Count) found in total, $($script:failed) sources failed."

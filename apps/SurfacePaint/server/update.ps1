# SurfacePaint updater (run by Update.bat). Downloads the latest release and replaces the app's own files. Never
# touched: Projects, Exports, Library\Custom Imports, settings.json, ui_state.json. The Presets library is only
# replaced when the release's Presets changed.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'app\dist'
$defaultRepo = 'LuaProgrammer/SurfacePaint'

function Done($msg) { Write-Host ''; Write-Host $msg; Write-Host ''; Read-Host 'Press Enter to close' | Out-Null; exit }
function ReadJson($p) { if (Test-Path $p) { try { return Get-Content $p -Raw | ConvertFrom-Json } catch { } } return $null }

Write-Host 'SurfacePaint update' -ForegroundColor Cyan
$local = ReadJson (Join-Path $dist 'version.json')
$localManifest = ReadJson (Join-Path $dist 'manifest.json')
$repo = if ($local -and $local.repo) { $local.repo } else { $defaultRepo }
$have = if ($local) { [int]$local.build } else { 0 }

try {
  $rel = Invoke-RestMethod -UseBasicParsing -Headers @{ 'User-Agent' = 'SurfacePaint-updater' } "https://api.github.com/repos/$repo/releases/latest"
} catch {
  Done "Could not reach the releases of $repo ($($_.Exception.Message)). Check the internet connection (and that the repository is public)."
}
$latest = [int]($rel.tag_name -replace '\D', '')
if ($have -ge $latest) { Done "You already have the latest SurfacePaint (build $have)." }
Write-Host "Build $have -> build $latest"
$asset = @{}; foreach ($x in $rel.assets) { $asset[$x.name] = $x.browser_download_url }
if (-not $asset['SurfacePaint-update.zip'] -or -not $asset['manifest.json']) { Done 'This release has no update package. Download SurfacePaint.zip from the release page instead.' }

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("sp-update-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $tmp | Out-Null
try {
  # (a release asset comes as a plain download, so it is saved and read rather than parsed by Invoke-RestMethod)
  Invoke-WebRequest -UseBasicParsing $asset['manifest.json'] -OutFile (Join-Path $tmp 'manifest.json')
  $manifest = Get-Content (Join-Path $tmp 'manifest.json') -Raw | ConvertFrom-Json
  Write-Host 'Downloading the update...'
  Invoke-WebRequest -UseBasicParsing $asset['SurfacePaint-update.zip'] -OutFile (Join-Path $tmp 'u.zip')
  $presets = $manifest.presets -and ((-not $localManifest) -or ($localManifest.presets -ne $manifest.presets))
  if ($presets -and $asset['SurfacePaint.zip']) {
    Write-Host 'The Presets library changed too: downloading the full package (this one is big)...'
    Invoke-WebRequest -UseBasicParsing $asset['SurfacePaint.zip'] -OutFile (Join-Path $tmp 'f.zip')
  } else { $presets = $false }

  # the program must be closed to be replaced
  $warned = $false
  while (Get-Process -Name 'SurfacePaint' -ErrorAction SilentlyContinue) {
    if (-not $warned) { Write-Host ''; Write-Host 'Close SurfacePaint to finish the update (save your work first). Waiting...' -ForegroundColor Yellow; $warned = $true }
    Start-Sleep -Seconds 1
  }

  Write-Host 'Installing...'
  Expand-Archive (Join-Path $tmp 'u.zip') (Join-Path $tmp 'u') -Force
  # /IS /IT: copy even files that look the same; exit codes 8 and up are failures
  robocopy (Join-Path $tmp 'u\SurfacePaint') $root /E /IS /IT /R:3 /W:1 /NJH /NJS /NFL /NDL /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Could not copy the new files (robocopy $LASTEXITCODE). Is a file still open?" }
  if ($presets) {
    Expand-Archive (Join-Path $tmp 'f.zip') (Join-Path $tmp 'f') -Force
    $src = Join-Path $tmp 'f\SurfacePaint\Library\Presets'; $dst = Join-Path $root 'Library\Presets'
    robocopy $src $dst /MIR /NJH /NJS /NFL /NDL /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Could not update the Presets library (robocopy $LASTEXITCODE)." }
  }
  # files the old version had and the new one does not
  if ($localManifest -and $localManifest.files) {
    $new = @{}; foreach ($p in $manifest.files.PSObject.Properties) { $new[$p.Name] = 1 }
    foreach ($p in $localManifest.files.PSObject.Properties) {
      if (-not $new.ContainsKey($p.Name)) { $f = Join-Path $root ($p.Name -replace '/', '\'); if (Test-Path $f -PathType Leaf) { Remove-Item $f -Force } }
    }
  }
} catch {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  Done "The update failed: $($_.Exception.Message)`nNothing you made was touched. Try again, or download SurfacePaint.zip from https://github.com/$repo/releases/latest"
}
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Write-Host ''
Write-Host "SurfacePaint is up to date (build $latest)." -ForegroundColor Green
$exe = Join-Path $root 'SurfacePaint.exe'
if (Test-Path $exe) { Start-Process $exe -WorkingDirectory $root }
Start-Sleep -Seconds 2

<#
Builds the offline package for a shop:  release\GameHub\

    .\build-release.ps1            build the folder
    .\build-release.ps1 -Zip       also make release\GameHub-<date>.zip
    .\build-release.ps1 -RunTests  run the backend + frontend tests first

The first build downloads portable Python and the libraries once into
.release-cache\ ; later builds work offline. Your own db.sqlite3 and .env are
never copied: the shop starts with an empty system.
#>
param([switch]$Zip, [switch]$RunTests)

$ErrorActionPreference = 'Stop'
$Root     = $PSScriptRoot
$Backend  = Join-Path $Root 'gamehub-backend'
$Frontend = Join-Path $Root 'gamehub-react'
$Deploy   = Join-Path $Root 'deploy'
$Cache    = Join-Path $Root '.release-cache'
$Out      = Join-Path $Root 'release\GameHub'
$VenvPy   = Join-Path $Backend 'venv\Scripts\python.exe'
$Reqs     = Join-Path $Backend 'requirements.txt'

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Check-Exit($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" } }
function Copy-Tree($from, $to, [string[]]$extra) {
    robocopy $from $to /E /NFL /NDL /NJH /NJS /NP @extra | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Copying $from failed (robocopy $LASTEXITCODE)" }
    $global:LASTEXITCODE = 0
}
function Write-Crlf($text, $path, $encoding) {
    $text = ($text -replace "`r`n", "`n") -replace "`n", "`r`n"
    [IO.File]::WriteAllText($path, $text, $encoding)
}

$pyVersion = & $VenvPy -c "import platform; print(platform.python_version())"
Check-Exit 'Reading the Python version'
$parts = $pyVersion.Split('.')
$pyShort = "$($parts[0])$($parts[1])"   # e.g. 314
$pyMinor = "$($parts[0]).$($parts[1])"  # e.g. 3.14
Write-Host "Python $pyVersion"

if ($RunTests) {
    Step 'Running backend tests'
    Push-Location $Backend; & $VenvPy manage.py test; $code = $LASTEXITCODE; Pop-Location
    if ($code -ne 0) { throw 'Backend tests failed' }
    Step 'Running frontend tests'
    Push-Location $Frontend; npm test; $code = $LASTEXITCODE; Pop-Location
    if ($code -ne 0) { throw 'Frontend tests failed' }
}

Step 'Portable Python'
New-Item -ItemType Directory -Force $Cache | Out-Null
$embedZip = Join-Path $Cache "python-$pyVersion-embed-amd64.zip"
if (-not (Test-Path $embedZip)) {
    $url = "https://www.python.org/ftp/python/$pyVersion/python-$pyVersion-embed-amd64.zip"
    Write-Host "Downloading $url"
    Invoke-WebRequest $url -OutFile "$embedZip.part" -UseBasicParsing
    Move-Item "$embedZip.part" $embedZip
} else { Write-Host 'Using cached copy.' }

Step 'Libraries (wheels)'
$wheels = Join-Path $Cache "wheels-cp$pyShort"
$platformArgs = @('--only-binary=:all:', '--platform', 'win_amd64', '--python-version', $pyMinor, '--implementation', 'cp')
$ErrorActionPreference = 'Continue'  # PowerShell 5.1 treats redirected stderr as an error
& $VenvPy -m pip download -r $Reqs -d $wheels --no-index --find-links $wheels @platformArgs --quiet 2>$null
$ErrorActionPreference = 'Stop'
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Downloading missing libraries...'
    & $VenvPy -m pip download -r $Reqs -d $wheels @platformArgs --quiet
    Check-Exit 'Downloading libraries'
} else { Write-Host 'All libraries cached.' }

Step 'Building the frontend'
Push-Location $Frontend
try {
    if (-not (Test-Path 'node_modules')) { npm ci; Check-Exit 'npm ci' }
    Remove-Item Env:VITE_API_URL -ErrorAction SilentlyContinue  # built app must use /api
    npm run build; Check-Exit 'npm run build'
} finally { Pop-Location }

Step "Assembling $Out"
if (Test-Path $Out) { Remove-Item $Out -Recurse -Force }
New-Item -ItemType Directory -Force $Out | Out-Null

Expand-Archive $embedZip -DestinationPath (Join-Path $Out 'python')
$pth = Get-ChildItem (Join-Path $Out "python\python$pyShort._pth")
[IO.File]::WriteAllLines($pth.FullName, @(
    "python$pyShort.zip", '.', 'Lib\site-packages', '..\app\backend', 'import site'
))

$sitePackages = Join-Path $Out 'python\Lib\site-packages'
& $VenvPy -m pip install -r $Reqs --target $sitePackages --no-index --find-links $wheels @platformArgs --quiet --disable-pip-version-check
Check-Exit 'Installing libraries into the package'

Copy-Tree $Backend (Join-Path $Out 'app\backend') @(
    '/XD', 'venv', 'backups', '__pycache__', 'tests', 'scripts',
    '/XF', 'db.sqlite3', '*.sqlite3', '.env', '.env.example', '*.pyc', 'schema.yml', '.gitignore', 'README.md'
)
Copy-Tree (Join-Path $Frontend 'dist') (Join-Path $Out 'app\frontend') @()
Copy-Item (Join-Path $Deploy 'gamehub.py') (Join-Path $Out 'app\gamehub.py')

$ascii = New-Object Text.ASCIIEncoding
foreach ($bat in Get-ChildItem $Deploy -Filter *.bat) {
    Write-Crlf ([IO.File]::ReadAllText($bat.FullName)) (Join-Path $Out $bat.Name) $ascii
}
# Instructions (Arabic): UTF-8 with BOM so Notepad shows the Arabic correctly.
foreach ($txt in Get-ChildItem $Deploy -Filter *.txt) {
    Write-Crlf ([IO.File]::ReadAllText($txt.FullName)) (Join-Path $Out $txt.Name) (New-Object Text.UTF8Encoding $true)
}

$ErrorActionPreference = 'Continue'
$commit = (git -C $Root rev-parse --short HEAD 2>$null)
$dirty = if (git -C $Root status --porcelain 2>$null) { ' (with uncommitted changes)' } else { '' }
$ErrorActionPreference = 'Stop'
Write-Crlf "GameHub Management`nBuilt: $(Get-Date -Format 'yyyy-MM-dd HH:mm')`nCommit: $commit$dirty`n" (Join-Path $Out 'VERSION.txt') $ascii

Step 'Checking the package'
$py = Join-Path $Out 'python\python.exe'
& $py -c "import django, rest_framework, waitress, whitenoise, openpyxl, sqlite3; print('libraries ok')"
Check-Exit 'Library check'
$env:DEBUG = 'True'; $env:GAMEHUB_DB_PATH = Join-Path $env:TEMP 'gamehub-build-check.sqlite3'
try {
    & $py (Join-Path $Out 'app\backend\manage.py') check
    Check-Exit 'Django check'
} finally {
    Remove-Item Env:DEBUG, Env:GAMEHUB_DB_PATH -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $env:TEMP 'gamehub-build-check.sqlite3') -ErrorAction SilentlyContinue
}

$sizeMb = [math]::Round(((Get-ChildItem $Out -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
if ($Zip) {
    Step 'Zipping'
    $zipPath = Join-Path $Root "release\GameHub-$(Get-Date -Format 'yyyy-MM-dd').zip"
    if (Test-Path $zipPath) { Remove-Item $zipPath }
    Compress-Archive -Path $Out -DestinationPath $zipPath
    Write-Host "Zip: $zipPath"
}

Write-Host "`nPackage ready: $Out ($sizeMb MB)" -ForegroundColor Green
Write-Host 'Copy the GameHub folder to a USB stick. At the shop: run install.bat as administrator.'

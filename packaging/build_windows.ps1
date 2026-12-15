# Build dist\Fundus-Setup-<version>.exe on Windows (needs uv, Node.js 22.13+ and Inno Setup 6).
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

function Run([string]$exe, [string[]]$arguments) {
    & $exe @arguments
    if ($LASTEXITCODE -ne 0) { throw "$exe $($arguments -join ' ') failed with exit code $LASTEXITCODE" }
}

$nodeVersion = [version]((node --version).TrimStart("v"))
if ($nodeVersion -lt [version]"22.13") { throw "Node.js 22.13 or newer is required (found $nodeVersion)" }

Run uv @("sync", "--frozen")
Run uv @("run", "python", "scripts/fetch_models.py")
Run uv @("run", "python", "scripts/make_icon.py")
Push-Location frontend
Run npm @("ci")
Run npm @("run", "build")
Pop-Location
Run uv @("run", "python", "scripts/third_party_notices.py")
Run uv @("run", "pyinstaller", "--noconfirm", "--clean", "--distpath", "dist", "--workpath", "build", "packaging/fundus.spec")

# Microsoft's WebView2 bootstrapper (redistributable); the installer runs it only if WebView2 is missing.
$bootstrapper = "packaging\windows\MicrosoftEdgeWebview2Setup.exe"
if (-not (Test-Path $bootstrapper)) {
    Invoke-WebRequest "https://go.microsoft.com/fwlink/p/?LinkId=2124703" -OutFile $bootstrapper
}
# The installer runs this file silently on users' machines: bundle it only with a valid Microsoft signature.
$signature = Get-AuthenticodeSignature $bootstrapper
if ($signature.Status -ne "Valid" -or $signature.SignerCertificate.Subject -notmatch "O=Microsoft Corporation") {
    Remove-Item $bootstrapper
    throw "WebView2 bootstrapper signature check failed: $($signature.Status) $($signature.SignerCertificate.Subject)"
}

$version = (uv run python -c "import fundus; print(fundus.__version__)").Trim()
$iscc = Join-Path ${env:ProgramFiles(x86)} "Inno Setup 6\ISCC.exe"
if (-not (Test-Path $iscc)) { throw "Inno Setup 6 not found at $iscc" }
Run $iscc @("/DAppVersion=$version", "packaging\windows\fundus.iss")
Get-ChildItem dist\Fundus-Setup-*.exe

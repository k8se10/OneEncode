# Builds the Windows installer: the OneEncode desktop app (Electron) with the
# dashboard, MediaMTX and ffmpeg inside, so the target PC needs nothing else.
#
# Licensing, per CLAUDE.md §6:
#   - Electron and MediaMTX are MIT-licensed; their license files are included.
#   - ffmpeg is a GPL build (--enable-gpl, needed for libx264/libx265, the
#     universal CPU fallback). Redistributable as long as the license notice
#     ships with it and the source stays public: ffmpeg-LICENSE.txt, written
#     below, covers both.
#
# Run from the project root: pwsh -File scripts/package-win.ps1
# Optional: -FfmpegPath <path to a real ffmpeg.exe> to override auto-detection.
param(
    [string]$FfmpegPath = ""
)
$ErrorActionPreference = "Stop"

function Assert-Ok($step) {
    if ($LASTEXITCODE -ne 0) { throw "$step failed (exit $LASTEXITCODE)" }
}

if (-not (Test-Path "tools/mediamtx/mediamtx.exe")) {
    throw "tools/mediamtx/mediamtx.exe not found -- download it first (see docs/GETTING_STARTED.md); it gets bundled into the installer."
}

Write-Host "1/3 Type-checking, building the dashboard and the app..."
npm run build
Assert-Ok "Type check"
npm run app:build
Assert-Ok "App build"

Write-Host "2/3 Locating and staging ffmpeg..."
$ffmpegDir = "dist-pkg/ffmpeg"
New-Item -ItemType Directory -Force -Path $ffmpegDir | Out-Null
if (-not $FfmpegPath) {
    # Chocolatey installs ffmpeg.exe as a tiny .NET shim on PATH -- the real
    # ~100MB binary lives under its lib folder. Prefer that; only fall back
    # to whatever `ffmpeg` resolves to on PATH if it's actually a real
    # binary (size-sanity-checked, since a shim is a few hundred KB).
    $chocoFfmpeg = Get-ChildItem -Path "C:\ProgramData\chocolatey\lib\ffmpeg\tools" -Recurse -Filter "ffmpeg.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($chocoFfmpeg) {
        $FfmpegPath = $chocoFfmpeg.FullName
    } else {
        $cmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
        if ($cmd -and (Get-Item $cmd.Source).Length -gt 10MB) {
            $FfmpegPath = $cmd.Source
        }
    }
}
if (-not $FfmpegPath -or -not (Test-Path $FfmpegPath)) {
    throw "Could not locate a real ffmpeg.exe to bundle (only found a small PATH shim, or nothing at all). Pass -FfmpegPath '<full path to a real ffmpeg.exe>' explicitly."
}
$ffmpegVersion = & $FfmpegPath -version 2>&1 | Select-Object -First 1
Write-Host "  Bundling: $FfmpegPath"
Write-Host "  $ffmpegVersion"
Copy-Item -Path $FfmpegPath -Destination "$ffmpegDir/ffmpeg.exe" -Force
@"
FFmpeg -- bundled with this OneEncode release
==============================================

This build: $ffmpegVersion
Built with: --enable-gpl (plus libx264/libx265 among other GPL-triggering
components) -- see the full configure line via `ffmpeg.exe -version` in
this same folder.

License: GNU General Public License, version 3 (GPLv3), because this
specific build was compiled with --enable-gpl. Full license text:
https://www.gnu.org/licenses/gpl-3.0.txt

Source availability (a GPL requirement): FFmpeg's own complete source is
always publicly available at https://ffmpeg.org/download.html. Windows
builds matching this configuration are published, with their exact build
scripts, by gyan.dev: https://www.gyan.dev/ffmpeg/builds/ -- no source is
re-bundled with this release since it's already public at both of
those locations under the same license.

Copyright (c) 2000-2025 the FFmpeg developers.

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.
This bundling is not an endorsement by or affiliation with the FFmpeg
project.
"@ | Set-Content -Path "$ffmpegDir/ffmpeg-LICENSE.txt"

# ffprobe comes with the same ffmpeg build; yt-dlp uses both.
$ffprobePath = Join-Path (Split-Path $FfmpegPath) "ffprobe.exe"
if (-not (Test-Path $ffprobePath)) { throw "No ffprobe.exe beside ffmpeg at $ffprobePath." }
Copy-Item -Path $ffprobePath -Destination "$ffmpegDir/ffprobe.exe" -Force

# The downloader: the latest official release each build, as YouTube changes often.
$ytdlpDir = "tools/yt-dlp"
New-Item -ItemType Directory -Force -Path $ytdlpDir | Out-Null
$release = Invoke-RestMethod "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest" -Headers @{ "User-Agent" = "oneencode-build" }
$base = "https://github.com/yt-dlp/yt-dlp/releases/download/$($release.tag_name)"
Invoke-WebRequest "$base/yt-dlp.exe" -OutFile "$ytdlpDir/yt-dlp.exe"
$sums = (Invoke-WebRequest "$base/SHA2-256SUMS").Content
if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
$expected = ($sums -split "`n" | Where-Object { $_ -match "\syt-dlp\.exe\s*$" }) -split "\s+" | Select-Object -First 1
$actual = (Get-FileHash "$ytdlpDir/yt-dlp.exe" -Algorithm SHA256).Hash
if (-not $expected -or $actual -ne $expected) {
    Remove-Item "$ytdlpDir/yt-dlp.exe"
    throw "yt-dlp.exe doesn't match its published checksum."
}
$source = "https://raw.githubusercontent.com/yt-dlp/yt-dlp/$($release.tag_name)"
Invoke-WebRequest "$source/THIRD_PARTY_LICENSES.txt" -OutFile "$ytdlpDir/THIRD_PARTY_LICENSES.txt"
@"
yt-dlp $($release.tag_name), unmodified, from https://github.com/yt-dlp/yt-dlp

yt-dlp itself is released into the public domain (Unlicense). Its released
Windows executable includes GPLv3+ components, so that file is distributed
under the GPL version 3 (text: ffmpeg-GPL-3.0.txt in the app folder). Source:
https://github.com/yt-dlp/yt-dlp/tree/$($release.tag_name)
The licences of what it bundles are in THIRD_PARTY_LICENSES.txt beside this file.
"@ | Set-Content -Path "$ytdlpDir/LICENSE.txt"
Write-Host "  yt-dlp $($release.tag_name), checksum verified"

# The licences the bundle has to carry.
$gpl = Join-Path (Split-Path (Split-Path $FfmpegPath)) 'LICENSE'
if (-not (Test-Path $gpl)) { throw "No licence file beside ffmpeg at $gpl; a GPL build can't ship without it." }
Copy-Item -Path $gpl -Destination "$ffmpegDir/ffmpeg-GPL-3.0.txt" -Force
node scripts/third-party-notices.mjs "$ffmpegDir/THIRD-PARTY-NOTICES.txt"
Assert-Ok "Third-party notices"

Write-Host "3/3 Building the installer..."
npx electron-builder --win --publish never
Assert-Ok "electron-builder"

# Check the bundle actually holds everything the app looks for at runtime.
$files = "dist-release/win-unpacked/resources/app-files"
$required = "ffmpeg.exe", "ffprobe.exe", "tools/yt-dlp/yt-dlp.exe", "tools/yt-dlp/LICENSE.txt", "ffmpeg-LICENSE.txt", "ffmpeg-GPL-3.0.txt", "THIRD-PARTY-NOTICES.txt", "LICENSE", "tools/mediamtx/mediamtx.exe", "tools/mediamtx/LICENSE",
    "web/dist/index.html", "web/dist/player.html", "config/mediamtx.yml", "config/platformProfiles.yaml", "config/legs.default.yaml"
$missing = $required | Where-Object { -not (Test-Path "$files/$_") }
if ($missing) { throw "The installer is missing: $($missing -join ', ')" }

Write-Host ""
Write-Host "Done: dist-release/OneEncode-Setup-*.exe"

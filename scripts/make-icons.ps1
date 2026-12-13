# Cuts the "1E" mark out of assets/logo-source.png (the wordmark underneath is
# unreadable at icon sizes) and writes the app, tray and browser-tab icons.
# Run from the project root: pwsh -File scripts/make-icons.ps1
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$source = [System.Drawing.Image]::FromFile((Resolve-Path "assets/logo-source.png"))
$crop = [System.Drawing.Rectangle]::new(200, 65, 880, 880)

function Get-PngBytes([int]$size) {
    $bitmap = [System.Drawing.Bitmap]::new($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bitmap)
    $g.InterpolationMode = "HighQualityBicubic"
    $g.PixelOffsetMode = "HighQuality"
    $g.DrawImage($source, [System.Drawing.Rectangle]::new(0, 0, $size, $size), $crop, "Pixel")
    $g.Dispose()
    $stream = [System.IO.MemoryStream]::new()
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
    , $stream.ToArray()
}

[System.IO.File]::WriteAllBytes("$PWD/assets/icon.png", (Get-PngBytes 512))
[System.IO.File]::WriteAllBytes("$PWD/web/public/favicon.png", (Get-PngBytes 64))

# An .ico is a small directory followed by one PNG per size.
$sizes = 16, 24, 32, 48, 64, 128, 256
$images = $sizes | ForEach-Object { , (Get-PngBytes $_) }
$ico = [System.IO.MemoryStream]::new()
$writer = [System.IO.BinaryWriter]::new($ico)
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $dimension = [byte]($sizes[$i] % 256) # 256 is written as 0
    $writer.Write($dimension); $writer.Write($dimension); $writer.Write([byte]0); $writer.Write([byte]0)
    $writer.Write([uint16]1); $writer.Write([uint16]32)
    $writer.Write([uint32]$images[$i].Length); $writer.Write([uint32]$offset)
    $offset += $images[$i].Length
}
foreach ($image in $images) { $writer.Write([byte[]]$image) }
[System.IO.File]::WriteAllBytes("$PWD/assets/icon.ico", $ico.ToArray())
$source.Dispose()
Write-Host "Wrote assets/icon.ico, assets/icon.png, web/public/favicon.png"

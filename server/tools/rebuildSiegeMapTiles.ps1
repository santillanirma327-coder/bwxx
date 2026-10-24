# Derive a coherent fallback from BWXX's real siege minimap; these are not recovered original high-resolution tiles.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$projectRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$assetRoot = Join-Path $projectRoot 'client\resource\assets'
$manifest = Get-Content -LiteralPath (Join-Path $projectRoot 'client\resource\1_01.92_version.json') -Raw | ConvertFrom-Json
$entries = @($manifest.PSObject.Properties | Where-Object { $_.Name -match '^map/Objects/gcz/\d{5}\.jpg$' })
if ($entries.Count -ne 255) { throw 'Expected the original 17 by 15 siege tile manifest' }
foreach ($entry in $entries) {
    if ([string]$entry.Value -notmatch '^[0-9a-f]{1,8}$') { throw 'Invalid asset hash' }
    $target = Join-Path $assetRoot ([string]$entry.Value + '.jpg')
    if (Test-Path -LiteralPath $target) { throw "Refusing to overwrite existing asset: $target" }
}
$sourceHash = $manifest.'unpack/hgminimap/gcz.jpg'
$source = [System.Drawing.Image]::FromFile((Join-Path $assetRoot ($sourceHash + '.jpg')))
$canvas = New-Object System.Drawing.Bitmap 2176,1920
$graphics = [System.Drawing.Graphics]::FromImage($canvas)
try {
    $graphics.Clear([System.Drawing.Color]::White)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.DrawImage($source, 0, 0, 2101, 1900)
    foreach ($entry in $entries) {
        $index = [int]([System.IO.Path]::GetFileNameWithoutExtension($entry.Name)) - 1
        $region = New-Object System.Drawing.Rectangle ([int](($index % 17) * 128)),([int]([Math]::Floor($index / 17) * 128)),128,128
        $tile = $canvas.Clone($region, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try { $tile.Save((Join-Path $assetRoot ([string]$entry.Value + '.jpg')), [System.Drawing.Imaging.ImageFormat]::Jpeg) }
        finally { $tile.Dispose() }
    }
    Write-Output 'Generated 255 coherent fallback tiles from the original BWXX siege minimap (200 x 177).'
}
finally { $graphics.Dispose(); $canvas.Dispose(); $source.Dispose() }

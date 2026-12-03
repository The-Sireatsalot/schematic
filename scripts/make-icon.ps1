Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'desktop\build'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$size = 256
$bmp = New-Object System.Drawing.Bitmap $size, $size
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.Clear([System.Drawing.Color]::Transparent)

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

function New-TopRoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddLine($x + $w, $y + $h, $x, $y + $h)
    $p.CloseFigure()
    return $p
}

function Brush([string]$hex) {
    return New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($hex))
}

function Pen([string]$hex, [float]$width) {
    $p = New-Object System.Drawing.Pen ([System.Drawing.ColorTranslator]::FromHtml($hex)), $width
    $p.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $p.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    return $p
}

# Rounded dark tile.
$tile = New-RoundedPath 4 4 248 248 52
$tileBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point 0, 0),
    (New-Object System.Drawing.Point 256, 256),
    [System.Drawing.ColorTranslator]::FromHtml('#151b22'),
    [System.Drawing.ColorTranslator]::FromHtml('#090b0e')
)
$g.FillPath($tileBrush, $tile)
$tilePen = Pen '#38414c' 2
$g.DrawPath($tilePen, $tile)

# Faint grid, kept subtle so the icon reads at 16px.
$gridPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(24, 255, 255, 255)), 1
for ($i = 32; $i -lt 248; $i += 28) {
    $g.DrawLine($gridPen, 20, $i, 236, $i)
    $g.DrawLine($gridPen, $i, 20, $i, 236)
}

# Wires behind the nodes.
$whitePen = Pen '#e8e9eb' 5
$orangePen = Pen '#f0a03a' 5
$g.DrawBezier($whitePen, 121, 85, 146, 85, 159, 85, 176, 85)
$g.DrawBezier($orangePen, 222, 118, 232, 174, 150, 188, 108, 188)

$arrowBrush = Brush '#e8e9eb'
$g.FillPolygon($arrowBrush, [System.Drawing.Point[]]@(
    (New-Object System.Drawing.Point 174, 78),
    (New-Object System.Drawing.Point 188, 85),
    (New-Object System.Drawing.Point 174, 92)
))
$orangeArrow = Brush '#f0a03a'
$g.FillPolygon($orangeArrow, [System.Drawing.Point[]]@(
    (New-Object System.Drawing.Point 111, 179),
    (New-Object System.Drawing.Point 111, 197),
    (New-Object System.Drawing.Point 99, 188)
))

function Draw-Node([float]$x, [float]$y, [string]$header, [string]$body, [string]$pinA, [string]$pinB) {
    $shadow = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(90, 0, 0, 0))
    $shadowPath = New-RoundedPath ($x + 2) ($y + 5) 86 58 7
    $g.FillPath($shadow, $shadowPath)
    $bodyPath = New-RoundedPath $x $y 86 58 7
    $g.FillPath((Brush $body), $bodyPath)
    $headerPath = New-TopRoundedPath $x $y 86 19 7
    $g.FillPath((Brush $header), $headerPath)
    $outline = Pen '#090b0e' 2
    $g.DrawPath($outline, $bodyPath)
    $a = Brush $pinA
    $b = Brush $pinB
    $g.FillEllipse($a, ($x - 5), ($y + 31), 10, 10)
    $g.FillEllipse($b, ($x + 81), ($y + 31), 10, 10)
}

Draw-Node 35 56 '#a13a38' '#171b20' '#e8e9eb' '#c7ccd4'
Draw-Node 136 56 '#3a8057' '#171b20' '#3fa08a' '#3fa08a'
Draw-Node 68 160 '#3474a8' '#171b20' '#e8e9eb' '#cf54ad'

$pngPath = Join-Path $outDir 'icon.png'
$bmp.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)

$g.Dispose()
$bmp.Dispose()

# Modern ICO: a single 256px PNG-compressed image.
$png = [System.IO.File]::ReadAllBytes($pngPath)
$icoPath = Join-Path $outDir 'icon.ico'
$stream = [System.IO.File]::Create($icoPath)
$writer = New-Object System.IO.BinaryWriter($stream)
$writer.Write([UInt16]0)
$writer.Write([UInt16]1)
$writer.Write([UInt16]1)
$writer.Write([byte]0)
$writer.Write([byte]0)
$writer.Write([byte]0)
$writer.Write([byte]0)
$writer.Write([UInt16]1)
$writer.Write([UInt16]32)
$writer.Write([UInt32]$png.Length)
$writer.Write([UInt32]22)
$writer.Write($png)
$writer.Flush()
$writer.Close()
$stream.Close()

Write-Output "icon.png + icon.ico written"

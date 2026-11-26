param(
    [Parameter(Mandatory = $true)][string]$InputPath,
    [Parameter(Mandatory = $true)][string]$OutputPdfPath,
    [string]$BookmarksOutPath = ""
)

$ErrorActionPreference = "Stop"

function Write-Utf8NoBom([string]$Path, [string]$Text) {
    $enc = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function Find-LibreOffice {
    $candidates = @(
        "C:\Program Files\LibreOffice\program\soffice.exe",
        "C:\Program Files (x86)\LibreOffice\program\soffice.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    return $null
}

$fullIn = [System.IO.Path]::GetFullPath($InputPath)
$fullOut = [System.IO.Path]::GetFullPath($OutputPdfPath)
$ext = [System.IO.Path]::GetExtension($fullIn).ToLowerInvariant()
$outDir = [System.IO.Path]::GetDirectoryName($fullOut)
if (-not (Test-Path $outDir)) {
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}

$bookmarks = @()
$converted = $false
$engine = ""
$lastError = ""

# 1) Try Microsoft Word COM for Word documents (preserves Vietnamese fonts, tables, Heading bookmarks)
if ($ext -in @(".docx", ".doc", ".rtf", ".odt")) {
    $word = $null
    $doc = $null
    try {
        $wordType = [Type]::GetTypeFromProgID("Word.Application")
        if ($null -ne $wordType) {
            $word = New-Object -ComObject Word.Application
            $word.Visible = $false
            $word.DisplayAlerts = 0 # wdAlertsNone
            try { $word.Options.ConfirmConversions = $false } catch {}

            # Open(FileName, ConfirmConversions, ReadOnly, AddToRecentFiles)
            $doc = $word.Documents.Open($fullIn, $false, $true, $false)

            # ExportAsFixedFormat:
            # OutputFileName, ExportFormat (17=wdExportFormatPDF), OpenAfterExport ($false),
            # OptimizeFor (0=wdExportOptimizeForPrint), Range (0=wdExportAllDocument),
            # From (1), To (1), Item (0=wdExportDocumentContent), IncludeDocProps ($true),
            # KeepIRM ($true), CreateBookmarks (1=wdExportCreateHeadingBookmarks)
            $doc.ExportAsFixedFormat(
                $fullOut,
                17,
                $false,
                0,
                0,
                1,
                1,
                0,
                $true,
                $true,
                1
            )
            $converted = (Test-Path $fullOut)
            $engine = "word-com"
        }
    }
    catch {
        $lastError = $_.Exception.Message
    }
    finally {
        if ($null -ne $doc) {
            try { $doc.Close($false) } catch {}
            try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) } catch {}
        }
        if ($null -ne $word) {
            try { $word.Quit($false) } catch {}
            try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) } catch {}
        }
        [GC]::Collect()
        [GC]::WaitForPendingFinalizers()
    }
}

# 2) Try Microsoft PowerPoint COM for slides (preserves 16:9/4:3 design & extracts slide titles as bookmarks)
if (-not $converted -and $ext -in @(".pptx", ".ppt", ".ppsx", ".odp")) {
    $ppt = $null
    $pres = $null
    try {
        $pptType = [Type]::GetTypeFromProgID("PowerPoint.Application")
        if ($null -ne $pptType) {
            $ppt = New-Object -ComObject PowerPoint.Application
            try { $ppt.DisplayAlerts = 1 } catch {} # ppAlertsNone

            # Open(FileName, ReadOnly=-1/msoTrue, Untitled=0/msoFalse, WithWindow=0/msoFalse)
            $pres = $ppt.Presentations.Open($fullIn, -1, 0, 0)

            # Extract slide titles for automatic FlipZ bookmarks
            try {
                $slideIdx = 0
                foreach ($slide in $pres.Slides) {
                    $slideIdx++
                    $titleText = ""
                    try {
                        if ($slide.Shapes.HasTitle -eq -1) {
                            $titleText = ($slide.Shapes.Title.TextFrame.TextRange.Text -replace "[\r\n\t]+", " ").Trim()
                        }
                    } catch {}
                    if (-not $titleText) {
                        # Fallback: first short text box on the slide
                        try {
                            foreach ($sh in $slide.Shapes) {
                                if ($sh.HasTextFrame -eq -1 -and $sh.TextFrame.HasText -eq -1) {
                                    $cand = ($sh.TextFrame.TextRange.Text -replace "[\r\n\t]+", " ").Trim()
                                    if ($cand.Length -ge 2) {
                                        $titleText = $cand
                                        break
                                    }
                                }
                            }
                        } catch {}
                    }
                    if ($titleText) {
                        if ($titleText.Length -gt 34) { $titleText = $titleText.Substring(0, 32).Trim() + "..." }
                        $bookmarks += @{ page = $slideIdx; label = $titleText }
                    }
                }
            } catch {}

            # SaveAs PDF (32 = ppSaveAsPDF)
            $pres.SaveAs($fullOut, 32)
            $converted = (Test-Path $fullOut)
            $engine = "powerpoint-com"
        }
    }
    catch {
        $lastError = $_.Exception.Message
    }
    finally {
        if ($null -ne $pres) {
            try { $pres.Close() } catch {}
            try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) } catch {}
        }
        if ($null -ne $ppt) {
            try { $ppt.Quit() } catch {}
            try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) } catch {}
        }
        [GC]::Collect()
        [GC]::WaitForPendingFinalizers()
    }
}

# 3) Fallback: LibreOffice headless if installed
if (-not $converted) {
    $soffice = Find-LibreOffice
    if ($null -ne $soffice) {
        try {
            $tmpOut = Join-Path $outDir ("lo_" + [Guid]::NewGuid().ToString("N"))
            New-Item -ItemType Directory -Force -Path $tmpOut | Out-Null
            $proc = Start-Process -FilePath $soffice -ArgumentList @("--headless", "--convert-to", "pdf", "--outdir", "`"$tmpOut`"", "`"$fullIn`"") -Wait -PassThru -WindowStyle Hidden
            $pdfFound = Get-ChildItem -Path $tmpOut -Filter "*.pdf" | Select-Object -First 1
            if ($null -ne $pdfFound) {
                Move-Item -Force -Path $pdfFound.FullName -Destination $fullOut
                $converted = $true
                $engine = "libreoffice"
            }
            Remove-Item -Recurse -Force -Path $tmpOut -ErrorAction SilentlyContinue
        }
        catch {
            $lastError = $_.Exception.Message
        }
    }
}

if (-not $converted) {
    $msg = if ($lastError) { $lastError } else { "Khong tim thay Microsoft Office (Word/PowerPoint) hoac LibreOffice de chuyen doi file $ext." }
    [Console]::Error.WriteLine($msg)
    exit 1
}

if ($BookmarksOutPath) {
    $json = ConvertTo-Json -InputObject @($bookmarks) -Compress -Depth 4
    Write-Utf8NoBom -Path $BookmarksOutPath -Text $json
}

Write-Output $engine
exit 0

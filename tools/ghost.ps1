param(
    [string]$Candidates,
    [string]$Result,
    [string]$Prompt = '',
    [string]$Hints
)

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Prompt = $Prompt + ' '

$list = @()
if ($Candidates -and (Test-Path -LiteralPath $Candidates)) {
    $list = @(Get-Content -LiteralPath $Candidates -Encoding UTF8 | Where-Object { $_ } | Sort-Object -Unique)
}

# Dicas opcionais: arquivo com linhas no formato  chave=descricao
# Quando o texto digitado for exatamente uma chave, a descricao aparece em
# cinza na linha de baixo e some assim que o texto mudar.
$hintMap = @{}
if ($Hints -and (Test-Path -LiteralPath $Hints)) {
    foreach ($line in (Get-Content -LiteralPath $Hints -Encoding UTF8)) {
        $i = $line.IndexOf('=')
        if ($i -gt 0) { $hintMap[$line.Substring(0, $i).Trim()] = $line.Substring($i + 1).Trim() }
    }
}
$hasHints = $hintMap.Count -gt 0
$lastHint = 0

function Get-Ghost([string]$t) {
    if (-not $t) { return '' }
    $m = $list | Where-Object {
        $_.StartsWith($t, [StringComparison]::OrdinalIgnoreCase) -and $_.Length -gt $t.Length
    } | Select-Object -First 1
    if ($m) { return $m.Substring($t.Length) }
    return ''
}

$buf  = ''
$top  = [Console]::CursorTop
$last = 0

function Draw([bool]$showGhost) {
    $g = ''
    if ($showGhost) { $g = Get-Ghost $buf }
    [Console]::SetCursorPosition(0, $top)
    [Console]::Write($Prompt + $buf)
    $x = [Console]::CursorLeft
    $y = [Console]::CursorTop
    [Console]::ForegroundColor = 'DarkGray'
    [Console]::Write($g)
    [Console]::ResetColor()
    $len = $Prompt.Length + $buf.Length + $g.Length
    if ($last -gt $len) { [Console]::Write(' ' * ($last - $len)) }
    $script:last = $len
    if ($hasHints) {
        $h = ''
        if ($showGhost -and $hintMap.ContainsKey($buf)) { $h = $hintMap[$buf] }
        $maxw = [Console]::WindowWidth - 2
        if ($h.Length -gt $maxw) { $h = $h.Substring(0, $maxw) }
        [Console]::SetCursorPosition(0, $top + 1)
        [Console]::ForegroundColor = 'DarkGray'
        [Console]::Write($h)
        [Console]::ResetColor()
        if ($script:lastHint -gt $h.Length) { [Console]::Write(' ' * ($script:lastHint - $h.Length)) }
        $script:lastHint = $h.Length
    }
    [Console]::SetCursorPosition($x, $y)
}

$done = $false
while (-not $done) {
    Draw $true
    $k = [Console]::ReadKey($true)
    switch ($k.Key) {
        'Escape'     { [Console]::WriteLine(); exit 1 }
        'Enter'      { $done = $true }
        'Backspace'  { if ($buf.Length -gt 0) { $buf = $buf.Substring(0, $buf.Length - 1) } }
        'Tab'        { $buf += (Get-Ghost $buf) }
        'RightArrow' { $buf += (Get-Ghost $buf) }
        default {
            if ($k.KeyChar -and -not [char]::IsControl($k.KeyChar)) { $buf += $k.KeyChar }
        }
    }
}

Draw $false
[Console]::WriteLine()

if ($Result) {
    [IO.File]::WriteAllText($Result, $buf, (New-Object Text.UTF8Encoding($false)))
}
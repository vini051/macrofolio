Set-StrictMode -Version Latest
$ErrorActionPreference = "Continue"

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$desktopDir = Join-Path $env:USERPROFILE "Desktop"
if (-not (Test-Path -LiteralPath $desktopDir)) {
    New-Item -ItemType Directory -Path $desktopDir -Force | Out-Null
}
$reportPath = Join-Path $desktopDir "macrofolio-debug-$timestamp.txt"

$sb = New-Object System.Text.StringBuilder

function Add-Section {
    param([string]$Title)
    [void]$sb.AppendLine("")
    [void]$sb.AppendLine("========================================================================")
    [void]$sb.AppendLine($Title)
    [void]$sb.AppendLine("========================================================================")
}

[void]$sb.AppendLine("MacroFolio — Diagnóstico Forense de Lifecycle Windows")
[void]$sb.AppendLine("Gerado em: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')")
[void]$sb.AppendLine("Usuário:   $env:USERNAME")
[void]$sb.AppendLine("Host:      $env:COMPUTERNAME")

# 1. Processos macrofolio e msedgewebview2.exe associados
Add-Section "1. PROCESSOS (macrofolio & msedgewebview2.exe com macrofolio na CommandLine)"
try {
    $allProcs = @(
        Get-CimInstance Win32_Process -ErrorAction Stop |
            Where-Object {
                ($_.Name -match 'macrofolio') -or
                ($_.Name -ieq 'msedgewebview2.exe' -and $_.CommandLine -and ($_.CommandLine -match 'macrofolio'))
            } |
            Sort-Object CreationDate, ProcessId
    )

    if ($allProcs.Count -eq 0) {
        [void]$sb.AppendLine("(nenhum processo macrofolio ou msedgewebview2.exe relacionado encontrado)")
    } else {
        foreach ($proc in $allProcs) {
            $ramMb = [math]::Round(($proc.WorkingSetSize / 1MB), 2)
            [void]$sb.AppendLine(
                "Name=$($proc.Name) | ProcessId=$($proc.ProcessId) | ParentProcessId=$($proc.ParentProcessId) | CreationDate=$($proc.CreationDate) | RAM=${ramMb}MB"
            )
            [void]$sb.AppendLine("  CommandLine: $($proc.CommandLine)")
        }
    }
} catch {
    [void]$sb.AppendLine("ERRO ao listar processos: $($_.Exception.Message)")
}

# 2. Teste real de abertura exclusiva nos lockfiles do WebView2
Add-Section "2. TESTE DE ABERTURA EXCLUSIVA DE LOCKFILES"
$lockCandidates = @(
    "$env:LOCALAPPDATA\com.macrofolio.desktop\EBWebView\lockfile",
    "$env:LOCALAPPDATA\com.macrofolio.desktop\lockfile",
    "$env:LOCALAPPDATA\MacroFolio-Dev\EBWebView\lockfile"
)

foreach ($lockPath in $lockCandidates) {
    if (-not (Test-Path -LiteralPath $lockPath)) {
        [void]$sb.AppendLine("[AUSENTE] $lockPath")
        continue
    }

    $item = Get-Item -LiteralPath $lockPath -ErrorAction SilentlyContinue
    $sizeInfo = if ($item) { "size=$($item.Length)B lastWrite=$($item.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))" } else { "" }

    try {
        $fs = [System.IO.File]::Open(
            $lockPath,
            [System.IO.FileMode]::Open,
            [System.IO.FileAccess]::ReadWrite,
            [System.IO.FileShare]::None
        )
        try {
            [void]$sb.AppendLine("[LIVRE]   $lockPath ($sizeInfo)")
        } finally {
            $fs.Dispose()
        }
    } catch {
        $hresult = if ($_.Exception.InnerException) { $_.Exception.InnerException.HResult } else { $_.Exception.HResult }
        $win32 = $hresult -band 0xFFFF
        [void]$sb.AppendLine("[TRAVADO] $lockPath ($sizeInfo) | win32=$win32 | $($_.Exception.Message)")
    }
}

# 3. Últimas 80 linhas de lifecycle.log (release e dev)
Add-Section "3. ÚLTIMAS 80 LINHAS DE lifecycle.log (RELEASE & DEV)"
$logCandidates = @(
    @{ Label = "RELEASE"; Path = "$env:LOCALAPPDATA\com.macrofolio.desktop\lifecycle.log" },
    @{ Label = "DEV";     Path = "$env:LOCALAPPDATA\MacroFolio-Dev\lifecycle.log" }
)

foreach ($entry in $logCandidates) {
    [void]$sb.AppendLine("")
    [void]$sb.AppendLine("--- [$($entry.Label)] $($entry.Path) ---")
    if (-not (Test-Path -LiteralPath $entry.Path)) {
        [void]$sb.AppendLine("(arquivo não encontrado)")
        continue
    }

    try {
        $fs = [System.IO.File]::Open(
            $entry.Path,
            [System.IO.FileMode]::Open,
            [System.IO.FileAccess]::Read,
            ([System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete)
        )
        try {
            $reader = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8, $true)
            try {
                $lines = New-Object System.Collections.Generic.List[string]
                while (-not $reader.EndOfStream) {
                    $lines.Add($reader.ReadLine())
                }
                $tail = if ($lines.Count -gt 80) {
                    @($lines | Select-Object -Last 80)
                } else {
                    @($lines)
                }
                if ($tail.Count -eq 0) {
                    [void]$sb.AppendLine("(arquivo vazio)")
                } else {
                    foreach ($line in $tail) {
                        [void]$sb.AppendLine($line)
                    }
                }
            } finally {
                $reader.Dispose()
            }
        } finally {
            $fs.Dispose()
        }
    } catch {
        [void]$sb.AppendLine("ERRO ao ler log: $($_.Exception.Message)")
    }
}

# 4. Últimos 10 eventos Application dos últimos 15 minutos
Add-Section "4. EVENT VIEWER (Application, últimos 15 min: macrofolio|msedgewebview2|WebView2)"
try {
    $since = (Get-Date).AddMinutes(-15)
    $events = @(
        Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = $since } -ErrorAction SilentlyContinue |
            Where-Object {
                ($_.ProviderName -match 'macrofolio|msedgewebview2|WebView2') -or
                ($_.Message -and ($_.Message -match 'macrofolio|msedgewebview2|WebView2'))
            } |
            Select-Object -First 10
    )

    if ($events.Count -eq 0) {
        [void]$sb.AppendLine("(nenhum evento correspondente nos últimos 15 minutos)")
    } else {
        foreach ($ev in $events) {
            $msg = if ($ev.Message) { ($ev.Message -replace "\r?\n", " ").Trim() } else { "" }
            [void]$sb.AppendLine(
                "Time=$($ev.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss')) | Id=$($ev.Id) | Level=$($ev.LevelDisplayName) | Provider=$($ev.ProviderName)"
            )
            [void]$sb.AppendLine("  Message: $msg")
        }
    }
} catch {
    [void]$sb.AppendLine("ERRO ao consultar Event Viewer: $($_.Exception.Message)")
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($reportPath, $sb.ToString(), $utf8NoBom)

Write-Host "Relatório forense salvo em: $reportPath"

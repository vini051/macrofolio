param(
    [string]$ExePath = ".\src-tauri\target\release\macrofolio.exe",
    [object]$DelaysMs = @(100,250,0,500,150,50,300,0,200,400,100,0,250,150,500),
    [string[]]$ExtraArgs = @(),
    [int]$BootTimeoutMs = 10000,
    [int]$ExitTimeoutMs = 8000,
    [int]$PostCloseDrainMs = 5000,
    [string]$LogPath = "$env:LOCALAPPDATA\com.macrofolio.desktop\lifecycle.log"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Normaliza DelaysMs para [int[]] tanto quando passado como array PowerShell (@(300,0,150))
# quanto quando passado como string separada por vírgulas via `pwsh -File ... -DelaysMs 300,0,150`.
$delayList = New-Object System.Collections.Generic.List[int]
foreach ($item in @($DelaysMs)) {
    if ($null -eq $item) { continue }
    if ($item -is [int] -or $item -is [long]) {
        $delayVal = [int]$item
        if ($delayVal -lt 0) {
            throw "Valor de delay inválido (negativo): $delayVal"
        }
        $delayList.Add($delayVal)
    } else {
        $parts = ([string]$item) -split ','
        foreach ($part in $parts) {
            $trimmed = $part.Trim()
            if ($trimmed.Length -eq 0) { continue }
            $parsed = 0
            if (-not [int]::TryParse($trimmed, [ref]$parsed) -or $parsed -lt 0) {
                throw "Valor de delay inválido em -DelaysMs: '$trimmed'"
            }
            $delayList.Add($parsed)
        }
    }
}

[int[]]$ResolvedDelaysMs = $delayList.ToArray()
if ($ResolvedDelaysMs.Count -eq 0) {
    Write-Error "Nenhum ciclo definido em -DelaysMs."
    exit 1
}

if (-not (Test-Path -LiteralPath $ExePath)) {
    Write-Error "Executável não encontrado: $ExePath"
    exit 1
}

$ResolvedExePath = (Resolve-Path -LiteralPath $ExePath).Path

function Read-LogLinesShared {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        return @()
    }
    try {
        $fs = [System.IO.File]::Open(
            $Path,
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
                return $lines.ToArray()
            } finally {
                $reader.Dispose()
            }
        } finally {
            $fs.Dispose()
        }
    } catch {
        return @()
    }
}

function Get-NewLogLines {
    param(
        [string]$Path,
        [int]$SkipCount
    )
    $all = @(Read-LogLinesShared -Path $Path)
    if ($all.Count -le $SkipCount) {
        return @()
    }
    return @($all | Select-Object -Skip $SkipCount)
}

function Get-MacroFolioWebViewProcesses {
    try {
        return @(
            Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" -ErrorAction SilentlyContinue |
                Where-Object { $_.CommandLine -and ($_.CommandLine -match 'com\.macrofolio\.desktop') }
        )
    } catch {
        return @()
    }
}

# Não apaga o log existente; registra apenas o offset inicial para auditar linhas novas.
$startLineCount = if (Test-Path -LiteralPath $LogPath) { @(Read-LogLinesShared -Path $LogPath).Count } else { 0 }

$totalCycles = $ResolvedDelaysMs.Count
$fails = 0
$failureDetails = New-Object System.Collections.Generic.List[string]

Write-Host "=== MacroFolio Windows Lifecycle Test ==="
Write-Host "Executável:   $ResolvedExePath"
Write-Host "Ciclos:       $totalCycles ($($ResolvedDelaysMs -join ', ') ms)"
Write-Host "ExtraArgs:    $(if ($ExtraArgs.Count -gt 0) { $ExtraArgs -join ' ' } else { '(nenhum)' })"
Write-Host "LogPath:      $LogPath (linhas prévias preservadas: $startLineCount)"
Write-Host ""

for ($i = 0; $i -lt $totalCycles; $i++) {
    $cycleNum = $i + 1
    $delayMs = $ResolvedDelaysMs[$i]
    $bootOk = $false
    $closeSent = $false
    $exited = $false
    $procPid = -1

    try {
        if ($ExtraArgs.Count -gt 0) {
            $p = Start-Process -FilePath $ResolvedExePath -ArgumentList $ExtraArgs -PassThru
        } else {
            $p = Start-Process -FilePath $ResolvedExePath -PassThru
        }
        $procPid = $p.Id

        # 1) Aguarda até $BootTimeoutMs (polling 100ms) pela linha show_main_window deste PID
        $bootPattern = "pid=$procPid\].*show_main_window"
        $bootSw = [System.Diagnostics.Stopwatch]::StartNew()
        while ($bootSw.ElapsedMilliseconds -lt $BootTimeoutMs) {
            $newNow = @(Get-NewLogLines -Path $LogPath -SkipCount $startLineCount)
            if ($newNow | Where-Object { $_ -match $bootPattern } | Select-Object -First 1) {
                $bootOk = $true
                break
            }

            $p.Refresh()
            if ($p.HasExited) {
                # Faz uma última leitura do log caso tenha gravado pouco antes de sair
                $newAfterExit = @(Get-NewLogLines -Path $LogPath -SkipCount $startLineCount)
                if ($newAfterExit | Where-Object { $_ -match $bootPattern } | Select-Object -First 1) {
                    $bootOk = $true
                }
                break
            }
            Start-Sleep -Milliseconds 100
        }
        $bootMs = $bootSw.ElapsedMilliseconds

        # 2) Estabilização pós-mount de 400ms
        Start-Sleep -Milliseconds 400

        # 3) Polling de até 2000ms (50ms) pelo MainWindowHandle não-nulo
        $hwndSw = [System.Diagnostics.Stopwatch]::StartNew()
        while ($hwndSw.ElapsedMilliseconds -lt 2000) {
            try {
                $p.Refresh()
                if ($p.HasExited) { break }
                if ($p.MainWindowHandle -ne [IntPtr]::Zero) { break }
            } catch {
                break
            }
            Start-Sleep -Milliseconds 50
        }

        # 4) Envia CloseMainWindow e aguarda encerramento até $ExitTimeoutMs
        $exitSw = [System.Diagnostics.Stopwatch]::StartNew()
        try {
            $p.Refresh()
            if (-not $p.HasExited) {
                $closeSent = [bool]$p.CloseMainWindow()
                if ($closeSent) {
                    $exited = [bool]$p.WaitForExit($ExitTimeoutMs)
                }
            }
        } catch {
            $closeSent = $false
            $exited = $false
        }
        $exitMs = $exitSw.ElapsedMilliseconds

        if (-not $bootOk -or -not $closeSent -or -not $exited) {
            $fails++
            $detail = "Ciclo $cycleNum/$totalCycles [pid=$procPid] FALHOU: bootOk=$bootOk (${bootMs}ms), closeSent=$closeSent, exited=$exited (${exitMs}ms)"
            $failureDetails.Add($detail)
            Write-Host $detail -ForegroundColor Red

            try {
                $p.Refresh()
                if (-not $p.HasExited) {
                    Stop-Process -Id $procPid -Force -ErrorAction SilentlyContinue
                    Write-Host "  -> Processo pid=$procPid encerrado à força." -ForegroundColor Yellow
                }
            } catch {
                # Ignore if already exited
            }
        } else {
            Write-Host ("Ciclo {0}/{1} [pid={2}] OK (boot={3}ms, exit={4}ms, nextDelay={5}ms)" -f $cycleNum, $totalCycles, $procPid, $bootMs, $exitMs, $delayMs)
        }
    } catch {
        $fails++
        $detail = "Ciclo $cycleNum/$totalCycles [pid=$procPid] EXCEÇÃO: $($_.Exception.Message)"
        $failureDetails.Add($detail)
        Write-Host $detail -ForegroundColor Red
        if ($procPid -gt 0) {
            Stop-Process -Id $procPid -Force -ErrorAction SilentlyContinue
        }
    }

    if ($delayMs -gt 0) {
        Start-Sleep -Milliseconds $delayMs
    }
}

# Aguarda drenagem dos processos filhos msedgewebview2.exe do MacroFolio
$drainSw = [System.Diagnostics.Stopwatch]::StartNew()
$remainingWv = @(Get-MacroFolioWebViewProcesses)
while ($remainingWv.Count -gt 0 -and $drainSw.ElapsedMilliseconds -lt $PostCloseDrainMs) {
    Start-Sleep -Milliseconds 200
    $remainingWv = @(Get-MacroFolioWebViewProcesses)
}
$wvLeftFinal = $remainingWv.Count

# Audita exclusivamente as linhas novas geradas durante esta execução
$newLines = @(Get-NewLogLines -Path $LogPath -SkipCount $startLineCount)

$countShowMain       = @($newLines | Where-Object { $_ -match '\] show_main_window(\s|$)' }).Count
$countCloseFlushAck  = @($newLines | Where-Object { $_ -match '\] close_flush_ack(\s|$)' }).Count
$countWindowDestroy  = @($newLines | Where-Object { $_ -match '\] window_destroyed(\s|$)' }).Count
$countFailsafeExit   = @($newLines | Where-Object { $_ -match '\] failsafe_force_exit(\s|$)' }).Count
$countLockTimeout    = @($newLines | Where-Object { $_ -match '\] lockfile_timeout(\s|$)' }).Count
$countStartupGuard   = @($newLines | Where-Object { $_ -match '\] startup_guard_' }).Count

$violations = New-Object System.Collections.Generic.List[string]
if ($fails -gt 0) {
    $violations.Add("fails=$fails (esperado 0)")
}
if ($countShowMain -ne $totalCycles) {
    $violations.Add("show_main_window=$countShowMain (esperado $totalCycles)")
}
if ($countCloseFlushAck -ne $totalCycles) {
    $violations.Add("close_flush_ack=$countCloseFlushAck (esperado $totalCycles)")
}
if ($countWindowDestroy -ne $totalCycles) {
    $violations.Add("window_destroyed=$countWindowDestroy (esperado $totalCycles)")
}
if ($countFailsafeExit -ne 0) {
    $violations.Add("failsafe_force_exit=$countFailsafeExit (esperado 0)")
}
if ($countLockTimeout -ne 0) {
    $violations.Add("lockfile_timeout=$countLockTimeout (esperado 0)")
}
if ($countStartupGuard -ne 0) {
    $violations.Add("startup_guard_=$countStartupGuard (esperado 0)")
}
if ($wvLeftFinal -ne 0) {
    $violations.Add("wvLeftFinal=$wvLeftFinal (esperado 0)")
}

Write-Host ""
Write-Host "=== Resumo da Auditoria ($totalCycles ciclos) ==="
Write-Host "fails:               $fails"
Write-Host "show_main_window:    $countShowMain / $totalCycles"
Write-Host "close_flush_ack:     $countCloseFlushAck / $totalCycles"
Write-Host "window_destroyed:    $countWindowDestroy / $totalCycles"
Write-Host "failsafe_force_exit: $countFailsafeExit"
Write-Host "lockfile_timeout:    $countLockTimeout"
Write-Host "startup_guard_:      $countStartupGuard"
Write-Host "wvLeftFinal:         $wvLeftFinal (drenagem: $($drainSw.ElapsedMilliseconds)ms)"

if ($violations.Count -gt 0) {
    Write-Host ""
    Write-Host "=== VIOLAÇÕES DETECTADAS ===" -ForegroundColor Red
    foreach ($v in $violations) {
        Write-Host " - $v" -ForegroundColor Red
    }
    foreach ($fd in $failureDetails) {
        Write-Host " - $fd" -ForegroundColor Red
    }

    if ($remainingWv.Count -gt 0) {
        Write-Host ""
        Write-Host "=== Processos msedgewebview2.exe remanescentes ===" -ForegroundColor Yellow
        foreach ($proc in $remainingWv) {
            Write-Host "PID=$($proc.ProcessId) ParentPID=$($proc.ParentProcessId) Cmd=$($proc.CommandLine)"
        }
    }

    Write-Host ""
    Write-Host "=== Conteúdo integral das novas linhas de lifecycle.log ($($newLines.Count)) ===" -ForegroundColor Yellow
    if ($newLines.Count -eq 0) {
        Write-Host "(nenhuma linha nova encontrada em $LogPath)"
    } else {
        foreach ($line in $newLines) {
            Write-Host $line
        }
    }

    exit 1
}

Write-Host ""
Write-Host "PASSOU: todos os $totalCycles ciclos concluíram boot, flush, destroy e drenagem do WebView2 sem falhas." -ForegroundColor Green
exit 0

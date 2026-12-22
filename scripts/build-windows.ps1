# MacroFolio — Script de Build Nativo para Windows (.exe / .msi)
# Execute no PowerShell dentro da pasta do projeto:
#   .\scripts\build-windows.ps1

$ErrorActionPreference = "Stop"

Write-Host "=== MacroFolio: Build Desktop Windows (Tauri v2) ===" -ForegroundColor Green

# 1. Validar pré-requisitos
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js 20+ não encontrado. Instale em https://nodejs.org/"
}
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Write-Error "Rust / Cargo não encontrado. Instale em https://rustup.rs/ (com Visual Studio C++ Build Tools)."
}

Write-Host "[1/4] Instalando dependências Node..." -ForegroundColor Cyan
npm install

Write-Host "[2/4] Executando testes unitários do motor financeiro..." -ForegroundColor Cyan
npm test

Write-Host "[3/4] Compilando frontend e empacotando binário nativo Windows..." -ForegroundColor Cyan
npm run desktop:build

Write-Host "[4/4] Concluído! Instaladores gerados em:" -ForegroundColor Green
Write-Host "  - Executável direto:  src-tauri\target\release\macrofolio.exe"
Write-Host "  - Instalador NSIS:    src-tauri\target\release\bundle\nsis\"
Write-Host "  - Instalador MSI:     src-tauri\target\release\bundle\msi\"

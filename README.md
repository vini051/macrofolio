# MacroFolio

Gestão de Carteira de Investimentos com **Macroalocação Hierárquica**, **Rebalanceamento Buy & Hold (sem vendas)** e **Dashboard & Raio-X Analítico**, 100% **offline-first** e pronto para empacotamento nativo no Windows (`.exe` / `.msi`) via **Tauri v2**.

- **Offline-first:** abre, edita a árvore, recalcula metas e salva tudo localmente na máquina (`IndexedDB` do WebView2, sem servidor em nuvem), com backup/restauração em JSON. A internet só é utilizada quando você clica em **Atualizar Cotações**.
- **Stack:** React + TypeScript + Vite + Tailwind CSS + Recharts + Lucide Icons + Decimal.js + Tauri v2.

---

## Pré-requisitos no Windows

1. **Node.js 20+** ([nodejs.org](https://nodejs.org/))
2. **Apenas para compilar o `.exe` / `.msi` nativo:**
   - **Rust** ([rustup.rs](https://rustup.rs/))
   - **Visual Studio C++ Build Tools** (carga de trabalho *"Desenvolvimento para desktop com C++"*)
   - *Microsoft Edge WebView2* (já pré-instalado no Windows 10/11)

---

## 1. Rodar em Modo de Desenvolvimento

### Navegador local (mais rápido para testar UI)
```powershell
npm install
npm run dev
```
Abra a URL exibida no terminal (`http://localhost:5173`).

### Janela Desktop nativa Windows (Tauri)
```powershell
npm install
npm run desktop:dev
```

---

## 2. Gerar o Executável `.exe` e Instalador `.msi` no Windows

```powershell
npm install
npm run desktop:build
```

Ou execute o script completo (valida pré-requisitos, roda testes e gera o pacote):
```powershell
.\scripts\build-windows.ps1
```

### Arquivos gerados após o build:
- **Executável portátil:** `src-tauri\target\release\macrofolio.exe`
- **Instalador Windows (`.exe` NSIS):** `src-tauri\target\release\bundle\nsis\MacroFolio_1.0.0_x64-setup.exe`
- **Instalador corporativo (`.msi`):** `src-tauri\target\release\bundle\msi\MacroFolio_1.0.0_x64_pt-BR.msi`

---

## 3. Testes Automatizados

```powershell
npm test
```

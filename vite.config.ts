import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const tauriConf = JSON.parse(
  readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf-8'),
) as {
  version: string
  bundle?: {
    android?: {
      versionCode?: number
    }
  }
}

function resolveBuildNumber(version: string, configuredCode?: number): number {
  if (typeof configuredCode === 'number' && Number.isInteger(configuredCode) && configuredCode > 0) {
    return configuredCode
  }
  const match = version.match(/(\d+)\.(\d+)\.(\d+)/)
  if (!match) return 0
  return Number(match[1]) * 10000 + Number(match[2]) * 100 + Number(match[3])
}

const appVersion = tauriConf.version
const appBuild = resolveBuildNumber(appVersion, tauriConf.bundle?.android?.versionCode)

// Configured for both local Windows execution and seamless Tauri desktop packaging
export default defineConfig({
  base: './',
  clearScreen: false,
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_BUILD__: JSON.stringify(String(appBuild)),
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  envPrefix: ['VITE_', 'TAURI_'],
})

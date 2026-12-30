import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const tauriConf = JSON.parse(
  readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf-8'),
) as { version: string }

const rawBuildNumber = (
  process.env.APP_BUILD_NUMBER ??
  process.env.GITHUB_RUN_NUMBER ??
  ''
).trim()
const appVersion = tauriConf.version
const appBuild = rawBuildNumber ? `#${rawBuildNumber.replace(/^#/, '')}` : 'dev'

// Configured for both local Windows execution and seamless Tauri desktop packaging
export default defineConfig({
  base: './',
  clearScreen: false,
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_BUILD__: JSON.stringify(appBuild),
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  envPrefix: ['VITE_', 'TAURI_'],
})

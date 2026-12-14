import react from '@vitejs/plugin-react'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appVersion = readFileSync(path.join(rootDir, 'VERSION'), 'utf8').trim()
const automationDoc = existsSync(path.join(rootDir, 'AUTOMATION.md'))
  ? readFileSync(path.join(rootDir, 'AUTOMATION.md'), 'utf8')
  : ''
const scenariosDoc = existsSync(path.join(rootDir, 'SCENARIOS.md'))
  ? readFileSync(path.join(rootDir, 'SCENARIOS.md'), 'utf8')
  : ''

function loadRootEnv() {
  const envPath = path.join(rootDir, '.env')
  if (!existsSync(envPath)) return
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const i = line.indexOf('=')
    if (i < 1) continue
    const key = line.slice(0, i).trim()
    let val = line.slice(i + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (process.env[key] == null) process.env[key] = val
  }
}

loadRootEnv()
const commandApi =
  process.env.COMMAND_API_PROXY ||
  `http://${process.env.SABLAB_HOST || process.env.HA_HOST || '192.168.1.20'}:8081`

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __AUTOMATION_DOC__: JSON.stringify(automationDoc),
    __SCENARIOS_DOC__: JSON.stringify(scenariosDoc),
  },
  build: {
    target: 'es2017',
    cssTarget: 'safari12',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: commandApi,
        changeOrigin: true,
      },
    },
  },
})

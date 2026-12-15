import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

// While an update restarts the backend, /api is unreachable. If the new backend does not come up, the update window
// still needs to show which step failed: the backend mirrors its update status to <repo>/.run/update-status.json and
// this dev-server route serves it (read-only, local server only).
const updateStatusFallback = (): Plugin => ({
  name: 'bublex-update-status',
  configureServer(server) {
    server.middlewares.use('/__bublex/update-status', (_req, res) => {
      let body = '{"state":"unknown"}'
      try { body = readFileSync(new URL('../.run/update-status.json', import.meta.url), 'utf-8') } catch { /* no update yet */ }
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Cache-Control', 'no-store')
      res.end(body)
    })
  },
})

// Build metadata shown in Settings → Admin (compared with the backend's git commit).
const git = (cmd: string) => {
  try { return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' }
}
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'))

// The backend the dev/preview server proxies /api to (scripts/synaptik.sh sets BACKEND_URL for non-default ports).
const backendUrl = process.env.BACKEND_URL || 'http://127.0.0.1:8000'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), updateStatusFallback()],
  // The dependency cache lives next to this config, not in node_modules: worktrees and the demo instance link
  // node_modules from the main checkout, and a second dev server re-optimising the shared node_modules/.vite
  // swapped the running app's React chunks under an open window ("dispatcher.useMemo" errors in lazy pages).
  cacheDir: '.vite-cache',
  // Escape non-ASCII characters in the bundle (\uXXXX): libraries such as KaTeX contain right-to-left
  // control characters, which secret and "Trojan Source" scanners refuse in raw form.
  esbuild: { charset: 'ascii' },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_GIT_COMMIT__: JSON.stringify(process.env.APP_GIT_COMMIT || git('rev-parse --short HEAD')),
    __APP_GIT_BRANCH__: JSON.stringify(process.env.APP_GIT_BRANCH || git('rev-parse --abbrev-ref HEAD')),
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: backendUrl,
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': {
        target: backendUrl,
        changeOrigin: true,
      },
    },
  },
})

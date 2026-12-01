import react from '@vitejs/plugin-react'
import process from 'node:process'
import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// Content-Security-Policy for the built site: only our own scripts run, and the page may only talk to our
// backend (/api) and Hacker News search. Added at build time only — the dev server needs inline scripts
// for hot reload. Your host should also send it as an HTTP header (plus frame-ancestors 'none').
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://hn.algolia.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk-telemetry.com",
  "frame-src 'self' https://challenges.cloudflare.com; worker-src 'self' blob:; object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

const cspPlugin = {
  name: 'sentinalzero-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="no-referrer" />`),
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // SZ_API_TOKEN (Frontend/.env.local, same value as backend/.env) is added by the dev proxy, so the token
  // never ends up in browser code. Only VITE_* variables are ever exposed to the browser; this one isn't.
  const env = loadEnv(mode, process.cwd(), '')
  const headers = env.SZ_API_TOKEN ? { 'X-SZ-Token': env.SZ_API_TOKEN } : undefined
  // SZ_BACKEND_URL: use a deployed backend (e.g. https://sentinalzero-s71i.onrender.com) instead of ../backend
  const target = env.SZ_BACKEND_URL || 'http://localhost:8787'
  const proxy = { '/api': { target, headers, changeOrigin: target.startsWith('https:'), secure: true } }
  return {
    devtools: {
      // devtools only for `vite dev`: enabling it for `vite build` made the build hang
      apply: 'serve',
    },
    plugins: [react(), tailwindcss(), cspPlugin],
    server: {
      // the backend (../backend) holds every API key; the browser only ever calls /api
      proxy,
    },
    preview: {
      proxy,
    },
  }
})

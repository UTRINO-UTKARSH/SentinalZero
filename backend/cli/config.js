// User-level config for the CLI (like other dev CLIs): ~/.sentinalzero/config.json
// Holds the Groq key and the dashboard URL/token, so any project can use SentinalZero without
// putting keys in that project. The file is created readable by the current user only.
// Precedence: environment variables > --env-file > this file.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const CONFIG_DIR = join(homedir(), '.sentinalzero')
export const CONFIG_FILE = join(CONFIG_DIR, 'config.json')

const KEYS = { groqKey: 'GROQ_API_KEY', backendUrl: 'SZ_BACKEND_URL', accountToken: 'SZ_USER_TOKEN', backendToken: 'SZ_API_TOKEN', models: 'SZ_FIX_MODELS' }

// The hosted SentinalZero backend: an npm-installed CLI works with no setup (override with SZ_BACKEND_URL)
export const DEFAULT_BACKEND = 'https://sentinalzero-s71i.onrender.com'

export function readConfig() {
  try {
    return JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))
  } catch {
    return {}
  }
}

export function writeConfig(cfg) {
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 })
  try {
    chmodSync(CONFIG_FILE, 0o600) // owner read/write only (no-op on Windows, where the profile folder is already per-user)
  } catch {
    /* best effort */
  }
}

export function clearConfig() {
  if (existsSync(CONFIG_FILE)) rmSync(CONFIG_FILE)
}

// Fill process.env from the config for anything not already set
export function applyConfig() {
  const cfg = readConfig()
  for (const [k, env] of Object.entries(KEYS)) if (cfg[k] && !process.env[env]) process.env[env] = cfg[k]
  process.env.SZ_BACKEND_URL ||= DEFAULT_BACKEND
  return cfg
}

export const mask = (v) => (v ? `…${String(v).slice(-4)}` : 'not set')

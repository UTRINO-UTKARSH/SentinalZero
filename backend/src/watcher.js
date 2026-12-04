// Background watcher: re-tests the watched packages on a schedule, so an early warning reaches you
// (webhook) without anyone opening the dashboard.
//   every run:            OSV + registry signals + EPSS/KEV (free APIs)
//   every Nth run:        AI news scan (costs Scrapingdog credits + Groq tokens, so less often)
// New findings go into the hash-chained alert log; only findings not seen before are pushed.
import { alertFromInvestigation, alertsFromScan, alertsFromSuspects } from './alerts.js'
import { cleanProfile } from './risk.js'
import { cleanPackages } from './scan.js'

const FILE = 'watch.json'

export class Watcher {
  constructor({ store, alertLog, notify, runScan, newsScan = null, investigate = null, intervalMinutes = 60, newsEvery = 6, log = console }) {
    Object.assign(this, { store, alertLog, notify, runScan, newsScan, investigate, newsEvery, log })
    this.intervalMs = Math.max(0, intervalMinutes) * 60_000
    this.state = store.read(FILE, { enabled: false, appName: 'My app', packages: [], profile: cleanProfile({}), runs: 0, lastRun: null, lastResult: null })
    this.running = null
    this.timer = null
  }

  status() {
    const s = this.state
    return {
      enabled: s.enabled,
      appName: s.appName,
      packages: s.packages.length,
      intervalMinutes: this.intervalMs / 60_000,
      scheduler: Boolean(this.timer),
      nextRun: this.timer && s.enabled && s.packages.length ? new Date((s.lastRunAt ?? Date.now()) + this.intervalMs).toISOString() : null,
      lastRun: s.lastRun,
      lastResult: s.lastResult,
      running: Boolean(this.running),
      webhook: this.notify.configured ? this.notify.kind : null,
      news: Boolean(this.newsScan),
      email: Boolean(this.notify.emailConfigured),
    }
  }

  configure({ enabled, appName, packages, profile }) {
    const next = { ...this.state }
    if (packages !== undefined) next.packages = cleanPackages(packages)
    if (profile !== undefined) next.profile = cleanProfile(profile)
    if (appName !== undefined) next.appName = String(appName).slice(0, 80) || 'My app'
    if (enabled !== undefined) next.enabled = Boolean(enabled) && next.packages.length > 0
    this.state = next
    this.store.write(FILE, next)
    return this.status()
  }

  start() {
    if (!this.intervalMs || this.timer) return
    this.timer = setInterval(() => this.run().catch((e) => this.log.warn?.(`Watcher: ${e.message}`)), this.intervalMs)
    this.timer.unref?.()
  }

  stop() {
    clearInterval(this.timer)
    this.timer = null
  }

  // One run; concurrent calls share the run in progress.
  run({ force = false } = {}) {
    if (this.running) return this.running
    if (!force && (!this.state.enabled || !this.state.packages.length)) return Promise.resolve({ skipped: 'watcher is off or has no packages' })
    this.running = this.#run().finally(() => (this.running = null))
    return this.running
  }

  async #run() {
    const s = this.state
    const started = Date.now()
    const errors = []
    const found = []
    let summary = null
    try {
      const scan = await this.runScan(s.packages, { profile: s.profile })
      summary = scan.summary
      found.push(...alertsFromScan(scan, 'watch'))
    } catch (e) {
      errors.push(`package test: ${e.message}`)
    }
    const runs = (s.runs ?? 0) + 1
    if (this.newsScan && (runs === 1 || runs % this.newsEvery === 0)) {
      try {
        const news = await this.newsScan(s.packages)
        // with the investigator, wait for its verdicts (nobody is waiting on this request)
        const reviewed = this.investigate ? await this.investigate(news, s) : []
        const handled = new Set(reviewed.map((i) => `${i.ecosystem}:${i.package}`))
        found.push(...alertsFromSuspects(news.filter((x) => !handled.has(`${x.ecosystem}:${x.name}`)), 'watch-news'))
        found.push(...reviewed.map((i) => alertFromInvestigation(i, 'watch-news')).filter(Boolean))
      } catch (e) {
        errors.push(`news scan: ${e.message}`)
      }
    }
    const fresh = found.map((a) => this.alertLog.add(a)).filter(Boolean).map((e) => e.record)
    const push = fresh.filter((a) => a.notify !== false)
    const pushed = push.length ? await this.notify(push, s.appName) : { sent: false }
    const result = {
      newAlerts: fresh.length,
      totalFindings: found.length,
      notificationSent: pushed.sent,
      webhookSent: Boolean(pushed.webhookSent),
      emailSent: Boolean(pushed.emailSent),
      errors,
      summary,
      tookMs: Date.now() - started
    }
    this.state = { ...this.state, runs, lastRun: new Date().toISOString(), lastRunAt: Date.now(), lastResult: result }
    this.store.write(FILE, this.state)
    if (fresh.length) this.log.log?.(`Watcher: ${fresh.length} new alert(s)${pushed.sent ? ', sent to webhook' : ''}`)
    return result
  }
}

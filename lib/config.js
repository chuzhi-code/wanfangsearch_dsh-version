/**
 * Configuration resolution for the Wanfang plugin.
 *
 * Precedence, highest first: plugin row `config`, environment variables, the
 * plugin-local `wanfang.local.json` file, then built-in defaults. The local file
 * exists so `wanfang_setup` can store an AppKey without editing the profile's
 * `cordis.patch.yml` and without restarting the plugin.
 */
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Absolute path of the plugin-local override file. */
export const LOCAL_FILE = resolve(PACKAGE_DIR, 'wanfang.local.json')

/** Built-in defaults applied when nothing else sets a value. */
export const DEFAULTS = {
  baseUrl: 'https://api.wfdata.com',
  maxRows: 50,
  requestTimeoutMs: 30000,
  trendMaxYears: 30,
}

/** Read the optional local override file; a malformed file is ignored. */
export function readLocal() {
  try {
    const parsed = JSON.parse(readFileSync(LOCAL_FILE, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** Merge local-file overrides into it, then write it back atomically. */
export function writeLocal(patch) {
  const next = { ...readLocal(), ...patch }
  for (const [key, value] of Object.entries(next)) {
    if (value === '' || value === null || value === undefined) delete next[key]
  }
  const temp = `${LOCAL_FILE}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  renameSync(temp, LOCAL_FILE)
  return next
}

/** Trim a value into a non-empty string, or undefined. */
function text(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** Coerce a value into a positive integer, or undefined. */
function positiveInt(value) {
  const number = typeof value === 'string' ? Number(value) : value
  return Number.isInteger(number) && number > 0 ? number : undefined
}

/**
 * Resolve the effective settings for one call.
 *
 * @param {Record<string, unknown>} [config] - the plugin row config.
 * @returns {{baseUrl: string, appKey: string, appCode: string, fulltextPath: string,
 *   downloadDir: string, maxRows: number, requestTimeoutMs: number, trendMaxYears: number,
 *   sources: Record<string, string>}}
 */
export function resolveSettings(config = {}) {
  const local = readLocal()
  const env = process.env
  const sources = {}

  /** Pick the first defined candidate and remember where it came from. */
  const pick = (field, candidates) => {
    for (const [source, value] of candidates) {
      if (value !== undefined && value !== null && value !== '') {
        sources[field] = source
        return value
      }
    }
    sources[field] = 'default'
    return undefined
  }

  const baseUrl = pick('baseUrl', [
    ['config', text(config.baseUrl)],
    ['env', text(env.WANFANG_BASE_URL)],
    ['file', text(local.baseUrl)],
  ]) ?? DEFAULTS.baseUrl

  const appKey = pick('appKey', [
    ['config', text(config.appKey)],
    ['env', text(env.WANFANG_APP_KEY)],
    ['file', text(local.appKey)],
  ]) ?? ''

  const appCode = pick('appCode', [
    ['config', text(config.appCode)],
    ['env', text(env.WANFANG_APP_CODE)],
    ['file', text(local.appCode)],
  ]) ?? ''

  const maxRows = pick('maxRows', [
    ['config', positiveInt(config.maxRows)],
    ['env', positiveInt(env.WANFANG_MAX_ROWS)],
    ['file', positiveInt(local.maxRows)],
  ]) ?? DEFAULTS.maxRows

  const requestTimeoutMs = pick('requestTimeoutMs', [
    ['config', positiveInt(config.requestTimeoutMs)],
    ['env', positiveInt(env.WANFANG_TIMEOUT_MS)],
    ['file', positiveInt(local.requestTimeoutMs)],
  ]) ?? DEFAULTS.requestTimeoutMs

  const trendMaxYears = pick('trendMaxYears', [
    ['config', positiveInt(config.trendMaxYears)],
    ['env', positiveInt(env.WANFANG_TREND_MAX_YEARS)],
    ['file', positiveInt(local.trendMaxYears)],
  ]) ?? DEFAULTS.trendMaxYears

  return {
    baseUrl: baseUrl.replace(/\/+$/u, ''),
    appKey,
    appCode,
    maxRows,
    requestTimeoutMs,
    trendMaxYears,
    sources,
  }
}

/** Start a running time budget that aborts with the caller's signal. */
export function withTimeout(signal, timeoutMs, message) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(message)), timeoutMs)
  timer.unref?.()
  const onAbort = () => controller.abort(signal.reason ?? new Error('aborted'))
  signal?.addEventListener('abort', onAbort, { once: true })
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    },
  }
}

/** Mask a credential for display. */
export function maskSecret(value) {
  if (!value) return ''
  if (value.length <= 8) return `${value.slice(0, 2)}***`
  return `${value.slice(0, 4)}***${value.slice(-4)}`
}

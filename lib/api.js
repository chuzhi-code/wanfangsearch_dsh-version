/**
 * Minimal client for the Wanfang open literature platform
 * (`https://api.wfdata.com`), which accepts JSON `POST` requests authenticated
 * with an `X-App-Key` header.
 */
import { withTimeout } from './config.js'
import { unwrapValue } from './format.js'

/** How long a failing response body is echoed back in an error message. */
const SNIPPET_LIMIT = 400

/** Failure that carries the HTTP status, endpoint, and response snippet. */
export class WanfangError extends Error {
  /**
   * @param {string} message - model-facing explanation.
   * @param {{status?: number, endpoint?: string, snippet?: string, code?: string, cause?: unknown}} [detail]
   */
  constructor(message, detail = {}) {
    super(message)
    this.name = 'WanfangError'
    this.status = detail.status
    this.code = detail.code
    this.endpoint = detail.endpoint
    this.snippet = detail.snippet
    this.cause = detail.cause
  }
}

/** Cut a response body down to a single short line for diagnostics. */
function snippetOf(text) {
  const flat = text.replace(/\s+/gu, ' ').trim()
  return flat.length > SNIPPET_LIMIT ? `${flat.slice(0, SNIPPET_LIMIT)}…` : flat
}

/** The exact hint shown when no AppKey is configured anywhere. */
export const MISSING_APP_KEY_MESSAGE = [
  '尚未配置万方开放平台 AppKey。',
  '1) 用浏览器登录 https://ai.wfdata.com/ ，在「API 广场」订阅检索接口，再到「我的订阅」创建 AppKey（格式为「应用ID_随机串_校验码」）；',
  '2) 把 AppKey 交给助手，或自行写入插件目录下的 wanfang.local.json：{"appKey":"<你的KEY>"}；',
  '也可以设置环境变量 WANFANG_APP_KEY 后重启 DSH。',
].join('\n')

/** Throw the configuration hint unless an AppKey is present. */
export function requireAppKey(settings) {
  if (!settings.appKey) throw new WanfangError(MISSING_APP_KEY_MESSAGE, { endpoint: 'config' })
}

/** Headers shared by every platform call. */
function headers(settings, extra = {}) {
  return {
    'Content-Type': 'application/json;charset=UTF-8',
    Accept: 'application/json, text/plain, */*',
    'X-App-Key': settings.appKey,
    ...extra,
  }
}

/** Pull the platform's structured error out of a response body, when present. */
function platformError(body) {
  try {
    const data = JSON.parse(body)
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined
    const links = Array.isArray(data.guide?.links)
      ? data.guide.links
        .filter((link) => link !== null && typeof link === 'object' && typeof link.url === 'string')
        .map((link) => `${link.title ?? '链接'}：${link.url}`)
        .join('；')
      : undefined
    return {
      code: typeof data.code === 'string' ? data.code : undefined,
      message: typeof data.message === 'string' ? data.message : undefined,
      guide: typeof data.guide?.message === 'string' ? data.guide.message : undefined,
      links,
    }
  } catch {
    return undefined
  }
}

/** Explain a platform error code in the user's terms. */
function codeHint(code) {
  if (code === undefined) return undefined
  if (code === 'APPKEY_INVALID_FORMAT') return 'AppKey 格式应为「应用ID_随机串_校验码」，请从「我的订阅」页完整复制。'
  if (code.includes('APPKEY')) return '请在 ai.wfdata.com 的「我的订阅」核对或重建 AppKey。'
  if (code.includes('QUOTA') || code.includes('LIMIT')) return '调用额度已用尽，请在开放平台查看套餐或稍后再试。'
  if (code.includes('SUBSCRIBE') || code.includes('PERMISSION')) return '该 AppKey 未订阅此接口，请在「API 广场」订阅后再调用。'
  return undefined
}

/** Turn an HTTP failure into an actionable error. */
function httpFailure(endpoint, status, body) {
  const snippet = snippetOf(body)
  const platform = platformError(body)
  const hint = status === 401 || status === 403
    ? 'AppKey 无效、已过期，或未订阅该接口（在 ai.wfdata.com「我的订阅」确认）。'
    : status === 429
      ? '请求过于频繁，已被限流，请稍后重试或降低请求量。'
      : status === 404
        ? '接口路径不存在：请确认 baseUrl 与接口版本是否匹配。'
        : '请检查查询表达式与参数是否合法。'
  const lines = [`万方接口调用失败（HTTP ${status}）：${platform?.message ?? hint}`]
  const explanation = platform?.code === undefined ? undefined : codeHint(platform.code)
  if (explanation !== undefined) lines.push(explanation)
  else if (platform?.message === undefined) lines.push(hint)
  if (platform?.guide !== undefined) lines.push(platform.guide)
  if (platform?.links !== undefined) lines.push(platform.links)
  if (platform?.code !== undefined) lines.push(`错误码：${platform.code}`)
  if (platform === undefined && snippet !== '') lines.push(`响应：${snippet}`)
  return new WanfangError(lines.join('\n'), { status, endpoint, snippet, code: platform?.code })
}

/**
 * POST a JSON body to one platform endpoint.
 *
 * @param {ReturnType<import('./config.js').resolveSettings>} settings - effective settings.
 * @param {string} path - endpoint path beginning with `/`.
 * @param {unknown} body - JSON request body.
 * @param {AbortSignal} [signal] - caller cancellation.
 * @returns {Promise<unknown>} the parsed JSON response.
 */
export async function postJson(settings, path, body, signal) {
  requireAppKey(settings)
  const endpoint = `${settings.baseUrl}${path}`
  const budget = withTimeout(signal, settings.requestTimeoutMs, `万方接口请求超时（${settings.requestTimeoutMs}ms）`)
  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: headers(settings),
      body: JSON.stringify(body),
      signal: budget.signal,
    })
  } catch (error) {
    if (error instanceof WanfangError) throw error
    const reason = error instanceof Error ? error.message : String(error)
    throw new WanfangError(
      `无法连接万方接口 ${endpoint}：${reason}\n请检查网络、代理设置或 config.baseUrl。`,
      { endpoint, cause: error },
    )
  } finally {
    budget.dispose()
  }

  const text = await response.text()
  if (!response.ok) throw httpFailure(endpoint, response.status, text)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new WanfangError(
      `万方接口返回了非 JSON 内容（${endpoint}）：${snippetOf(text)}`,
      { status: response.status, endpoint, snippet: snippetOf(text), cause: error },
    )
  }
}

/**
 * Run one `getQuery` search.
 *
 * @param {ReturnType<import('./config.js').resolveSettings>} settings - effective settings.
 * @param {object} request - `collections`, `query`, optional `filters`, `returned_fields`, `sort`, `start`, `rows`.
 * @param {AbortSignal} [signal] - caller cancellation.
 * @returns {Promise<{documents: Array<Record<string, unknown>>, num_found: number}>}
 */
export async function getQuery(settings, request, signal) {
  const payload = await postJson(settings, '/openwanfang/getQuery', request, signal)
  if (payload === null || typeof payload !== 'object') {
    throw new WanfangError('万方检索接口返回结构异常：期望对象，收到其它类型。', { endpoint: 'getQuery' })
  }
  const documents = Array.isArray(payload.documents) ? payload.documents : []
  const total = Number(payload.num_found ?? payload.numFound ?? documents.length)
  return { documents, num_found: Number.isFinite(total) ? total : documents.length, raw: payload }
}

/**
 * Fetch one document's full metadata through `getDoc`.
 *
 * @param {ReturnType<import('./config.js').resolveSettings>} settings - effective settings.
 * @param {string} collection - e.g. `OpenPeriodical`.
 * @param {string} id - the document id.
 * @param {AbortSignal} [signal] - caller cancellation.
 * @returns {Promise<{id: string, resource_type: string, fields: Record<string, unknown>}>}
 */
export async function getDoc(settings, collection, id, signal) {
  const payload = await postJson(settings, '/openwanfang/getDoc', { collection, id }, signal)
  if (payload === null || typeof payload !== 'object') {
    throw new WanfangError(`未找到文献 ${id}：接口返回结构异常。`, { endpoint: 'getDoc' })
  }
  // `getDoc` returns protobuf-JSON wrappers; unwrap them into plain values.
  const fields = payload.fields !== null && typeof payload.fields === 'object' ? unwrapValue(payload.fields) : {}
  if (fields === null || typeof fields !== 'object' || Object.keys(fields).length === 0) {
    throw new WanfangError(
      `未找到文献 ${id}（资源库 ${collection}）：请确认 collection 与 id 是否匹配。`,
      { endpoint: 'getDoc' },
    )
  }
  const resolvedId = Array.isArray(fields.Id) ? fields.Id[0] : fields.Id
  return {
    id: typeof resolvedId === 'string' && resolvedId !== '' ? resolvedId : id,
    resource_type: String(payload.resource_type ?? payload.resourceType ?? fields.Type ?? collection),
    fields,
  }
}

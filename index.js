/**
 * Wanfang literature plugin for DeepSeek Harness.
 *
 * Registers four model-facing tools backed by the Wanfang open literature
 * platform (`https://api.wfdata.com`):
 *
 * - `wanfang_search`   keyword/PQ search across journals, theses, patents, standards, …
 * - `wanfang_trend`    yearly publication counts for one search expression
 * - `wanfang_detail`   full metadata of one document by id
 * - `wanfang_setup`    read or store the AppKey and endpoint settings
 *
 * A system-prompt section states when these tools apply, so the agent routes
 * Chinese-literature questions here instead of to a general web search.
 *
 * Only Node built-ins are imported: a profile-installed bundle resolves its own
 * files and the platform's `fetch`, not the dsh package graph.
 */
import { resolveSettings, LOCAL_FILE, maskSecret, readLocal, writeLocal } from './lib/config.js'
import { getDoc, getQuery, requireAppKey, WanfangError } from './lib/api.js'
import {
  SORTS,
  asBool,
  authorMatches,
  buildQuery,
  collectionLabel,
  detailUrl,
  fieldsFor,
  MINIMAL_FIELDS,
  SAFE_FIELDS,
  normalizeDocument,
  normalizeForMatch,
  renderDetail,
  renderSearch,
  renderTrend,
  renderVerify,
  similarity,
  toJsonValue,
  truncate,
  COLLECTIONS,
} from './lib/format.js'

/** The tool registry is required; the prompt registry is used for trigger guidance. */
export const inject = ['tools', 'systemPrompt']

/** Chinese friendly aliases accepted in place of a collection id. */
const COLLECTION_ALIASES = {
  期刊: 'OpenPeriodical',
  期刊论文: 'OpenPeriodical',
  中文期刊: 'OpenPeriodicalChi',
  英文期刊: 'OpenPeriodicalEng',
  学位: 'OpenThesis',
  学位论文: 'OpenThesis',
  会议: 'OpenConference',
  会议论文: 'OpenConference',
  专利: 'OpenPatent',
  标准: 'OpenStandard',
  法规: 'OpenClaw',
  法律法规: 'OpenClaw',
  科技成果: 'OpenCstad',
  科技报告: 'OpenNstr',
  地方志: 'OpenFZLocalChronicle',
  图书: 'OpenBook',
}

/** Default resource library for `wanfang_search`. */
const DEFAULT_COLLECTION = 'OpenPeriodical'

/** Fallback tool-call budgets in milliseconds. */
const TIMEOUT_SEARCH_MS = 60000
const TIMEOUT_TREND_MS = 180000
const TIMEOUT_VERIFY_MS = 120000

/** Upper bound on references accepted by one `wanfang_verify` call. */
const VERIFY_MAX_ITEMS = 10

/** Resolve the requested collections, rejecting unknown names loudly. */
function normalizeCollections(input) {
  const raw = input === undefined || input === null ? [] : Array.isArray(input) ? input : [input]
  const collections = []
  for (const entry of raw) {
    const name = String(entry ?? '').trim()
    if (name === '') continue
    const collection = COLLECTIONS[name] !== undefined ? name : COLLECTION_ALIASES[name]
    if (collection === undefined) {
      throw new Error(
        `未知资源库「${name}」。可用：${Object.entries(COLLECTIONS).map(([key, value]) => `${key}（${value.label}）`).join('、')}`,
      )
    }
    if (!collections.includes(collection)) collections.push(collection)
  }
  return collections.length === 0 ? [DEFAULT_COLLECTION] : collections
}

/** Clamp an integer argument into [min, max]. */
function clamp(value, min, max, fallback) {
  const number = Number.isInteger(value) ? value : fallback
  return Math.min(max, Math.max(min, number))
}

/** Whether a failed rich-field search is worth retrying with minimal fields. */
function shouldRetryWithFields(error, fields) {
  if (!(error instanceof WanfangError)) return false
  if (error.status !== 400 && error.status !== 422) return false
  return fields.length > MINIMAL_FIELDS.length
}

/** True when a response body looks like an HTML page rather than a document. */
function looksLikeHtml(text, contentType) {
  if (/text\/html/i.test(contentType)) return true
  const head = text.trimStart().slice(0, 200).toLowerCase()
  return head.startsWith('<!doctype html') || head.startsWith('<html')
}

/** Run `worker` over `items` with at most `limit` in flight, preserving order. */
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

/** Model-facing routing rules that decide when these tools apply. */
const TRIGGER_GUIDANCE = [
  '万方文献工具（wanfang_search / wanfang_trend / wanfang_detail / wanfang_verify）的适用条件：',
  '一、检索与统计：用户要检索中文文献时用 wanfang_search（期刊论文、学位论文、会议论文、专利、标准、科技成果、法规、科技报告）；',
  '要按主题、刊物、机构、作者统计逐年发文量或趋势时用 wanfang_trend；要单篇完整元数据时用 wanfang_detail。',
  '二、论文写作与引用：用户写论文、整理参考文献、要求核对引用是否真实或能否访问时，必须用 wanfang_verify 逐条核查（必要时先用 wanfang_search 定位）；',
  '只采用核查通过的题录、作者、年份、刊名、DOI，禁止凭记忆编造任何文献字段；万方未检索到时如实说明并建议交叉核对，不得断言文献不存在。',
  '输出引用时附万方详情页链接，并标注可访问性（开放获取 / 需机构订阅 / 仅题录）。',
  '不适用于：新闻时事、网页信息、产品资料、英文开放网络内容、代码或操作类问题，这些用 web_search 或其它工具。',
  '检索结果为空或过少时改写 PQ 检索式重试，不要改用 web_search 代替文献库检索。',
].join('')

/** The JSON-schema fragment shared by every tool output. */
const OPEN_OBJECT = { type: 'object', additionalProperties: true }

/**
 * Register one tool, normalizing its result to lossless JSON so a `null`-able
 * platform field never fails the tool pipeline.
 */
function registerTool(ctx, definition) {
  const execute = definition.execute
  const wrapped = {
    ...definition,
    async execute(args, exec) {
      return toJsonValue(await execute(args, exec))
    },
  }
  ctx.tools.register(wrapped)
}

/**
 * Register the Wanfang tools.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx - host plugin context.
 * @param {Record<string, unknown>} [config] - the plugin row config.
 */
export function apply(ctx, config = {}) {
  /** Effective settings for one call; the local override file is re-read each time. */
  const settings = () => resolveSettings(config)

  // Routing guidance: makes the trigger conditions model-visible, not just docs.
  const sectionOrder = (() => {
    try {
      return ctx.systemPrompt.getSectionOrder('TOOL_WEB_FETCH')
    } catch {
      return 100
    }
  })()
  ctx.systemPrompt.section({ name: 'tool:wanfang', order: sectionOrder, text: TRIGGER_GUIDANCE })

  // ---------------------------------------------------------------- search
  registerTool(ctx, {
    name: 'wanfang_search',
    description: [
      '检索万方数据文献：期刊论文、学位论文、专利、标准、会议论文、科技成果、法规、科技报告等。',
      'query 支持万方 PQ 检索式：纯关键词按全部字段检索；可用 Title:人工智能、Creator:张三、KeywordForSearch:影像、',
      'PeriodicalTitle:中华医学杂志 等字段限定，AND/OR/NOT 组合，短语加英文双引号。',
      '返回命中文档的题名、作者、来源、年份、被引/下载、OA 与全文标记、摘要片段、文献 ID 与万方详情页链接。',
      '需要某篇的完整元数据时，把结果的 id 与 collection 交给 wanfang_detail；需要逐年发文量时用 wanfang_trend；写论文引用前用 wanfang_verify 核查题录真实性。',
    ].join(''),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '检索词或万方 PQ 检索式；必填，不能为空。' },
        collections: {
          type: 'array',
          items: { type: 'string', enum: Object.keys(COLLECTIONS) },
          description: '资源库，默认 ["OpenPeriodical"]。可多选：期刊 OpenPeriodical、学位 OpenThesis、专利 OpenPatent、标准 OpenStandard、会议 OpenConference、成果 OpenCstad、法规 OpenClaw、科技报告 OpenNstr；也接受中文名如「学位论文」。',
        },
        year_start: { type: 'integer', description: '起始出版年（含），如 2020。' },
        year_end: { type: 'integer', description: '结束出版年（含），如 2025。' },
        open_access_only: { type: 'boolean', description: '仅返回万方标记为开放获取（IsOA）的文献。' },
        fulltext_only: { type: 'boolean', description: '仅返回万方平台有全文的文献。' },
        sort: {
          type: 'string',
          enum: Object.keys(SORTS),
          description: '排序，默认 relevance；year_desc 最新优先，cited_desc 被引优先，download_desc 下载优先。',
        },
        rows: { type: 'integer', description: '返回条数，默认 10，最多 50。' },
        start: { type: 'integer', description: '结果偏移，用于翻页，默认 0。' },
        extra_pq: { type: 'string', description: '额外附加的 PQ 子句，会以 AND 拼接到检索式末尾。' },
      },
      required: ['query'],
    },
    output: {
      schema: OPEN_OBJECT,
      render: (_args, value) => [{ type: 'text', text: renderSearch(value) }],
    },
    timeoutMs: TIMEOUT_SEARCH_MS,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: `万方检索：${String(args?.query ?? '')}`,
      kind: 'search',
      rawInput: args?.query,
    }),
    async execute(args, exec) {
      const effective = settings()
      requireAppKey(effective)
      const query = String(args?.query ?? '').trim()
      if (query === '') throw new Error('query 不能为空：请给出检索词或 PQ 检索式。')
      const collections = normalizeCollections(args?.collections)
      const pq = buildQuery({
        query,
        yearStart: Number.isInteger(args?.year_start) ? args.year_start : undefined,
        yearEnd: Number.isInteger(args?.year_end) ? args.year_end : undefined,
        openAccessOnly: args?.open_access_only === true,
        fulltextOnly: args?.fulltext_only === true,
        extra: args?.extra_pq,
      })
      const rows = clamp(args?.rows, 1, Math.min(effective.maxRows, 50), 10)
      const start = clamp(args?.start, 0, 100000, 0)
      const sort = SORTS[args?.sort] ?? SORTS.relevance
      const fields = collections.length > 1
        ? [...MINIMAL_FIELDS, 'Abstract', 'HasFulltext']
        : fieldsFor(collections[0])
      const request = { collections, query: pq, returned_fields: fields, sort, start, rows }

      let result
      let fieldFallback = false
      try {
        result = await getQuery(effective, request, exec.signal)
      } catch (error) {
        if (!shouldRetryWithFields(error, fields)) throw error
        fieldFallback = true
        try {
          result = await getQuery(effective, { ...request, returned_fields: SAFE_FIELDS }, exec.signal)
        } catch (retryError) {
          if (!shouldRetryWithFields(retryError, SAFE_FIELDS)) throw retryError
          result = await getQuery(effective, { ...request, returned_fields: MINIMAL_FIELDS }, exec.signal)
        }
      }

      const items = result.documents.map(normalizeDocument).filter((item) => item.id !== '' || item.title !== '')
      const nextStart = start + items.length < result.num_found && items.length === rows ? start + rows : undefined
      return {
        pq,
        collections,
        total: result.num_found,
        start,
        rows,
        items,
        fieldFallback,
        nextStart: nextStart ?? null,
      }
    },
  })

  // ----------------------------------------------------------------- trend
  registerTool(ctx, {
    name: 'wanfang_trend',
    description: [
      '统计一段时间内某个检索式的逐年发文量，用于发文趋势分析：命中数按年聚合，给出峰值年、首末变化与按资源库合计。',
      '实现方式是对每一年单独计数，因此一次调用会产生「年份数」次请求；年份跨度默认最近 10 年，最多 30 年。',
      '适合回答「某主题近十年发文趋势」「某刊近年发文量变化」「某机构成果增长情况」等问题。',
    ].join(''),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '检索词或万方 PQ 检索式；必填。空字符串表示只按资源库与年份统计。' },
        collections: {
          type: 'array',
          items: { type: 'string', enum: Object.keys(COLLECTIONS) },
          description: '资源库，默认 ["OpenPeriodical"]。',
        },
        year_start: { type: 'integer', description: '起始年（含），默认结束年减 9。' },
        year_end: { type: 'integer', description: '结束年（含），默认上一年（当年数据仍在入库，故默认不含当年）。' },
        open_access_only: { type: 'boolean', description: '仅统计开放获取文献。' },
        fulltext_only: { type: 'boolean', description: '仅统计有全文文献。' },
      },
      required: [],
    },
    output: {
      schema: OPEN_OBJECT,
      render: (_args, value) => [{ type: 'text', text: renderTrend(value) }],
    },
    timeoutMs: TIMEOUT_TREND_MS,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: `万方发文趋势：${String(args?.query ?? '')}`,
      kind: 'search',
      rawInput: args?.query,
    }),
    async execute(args, exec) {
      const effective = settings()
      requireAppKey(effective)
      const collections = normalizeCollections(args?.collections)
      const now = new Date().getFullYear()
      const explicitEnd = Number.isInteger(args?.year_end)
      // The current year is still being indexed, so the default range stops one year short.
      const yearEnd = explicitEnd ? args.year_end : now - 1
      const yearStartRaw = Number.isInteger(args?.year_start) ? args.year_start : yearEnd - 9
      const yearStart = Math.max(yearStartRaw, yearEnd - effective.trendMaxYears + 1)
      if (yearStart > yearEnd) throw new Error('year_start 不能大于 year_end。')
      const years = []
      for (let year = yearStart; year <= yearEnd; year += 1) years.push(year)
      if (years.length > effective.trendMaxYears) {
        throw new Error(`年份跨度 ${years.length} 年超过上限 ${effective.trendMaxYears} 年，请缩小范围。`)
      }

      const baseQuery = buildQuery({
        query: String(args?.query ?? '').trim(),
        openAccessOnly: args?.open_access_only === true,
        fulltextOnly: args?.fulltext_only === true,
      })
      const yearQuery = (year) => (baseQuery === '' ? `PublishYear:${year}` : `(${baseQuery}) AND PublishYear:${year}`)

      const counts = await mapLimit(years, 3, async (year) => {
        const { num_found: total } = await getQuery(
          effective,
          {
            collections,
            query: yearQuery(year),
            returned_fields: MINIMAL_FIELDS,
            sort: SORTS.relevance,
            start: 0,
            rows: 1,
          },
          exec.signal,
        )
        return total
      })

      const rows = years.map((year, index) => ({ year, count: counts[index] }))
      const total = counts.reduce((sum, count) => sum + count, 0)
      const collectionTotals = []
      if (collections.length > 1) {
        for (const collection of collections) {
          const { num_found: count } = await getQuery(
            effective,
            {
              collections: [collection],
              query: baseQuery === '' ? `PublishYear:[${yearStart} TO ${yearEnd}]` : `(${baseQuery}) AND PublishYear:[${yearStart} TO ${yearEnd}]`,
              returned_fields: MINIMAL_FIELDS,
              sort: SORTS.relevance,
              start: 0,
              rows: 1,
            },
            exec.signal,
          )
          collectionTotals.push({ collection, count })
        }
      }

      const peak = rows.reduce((best, row) => (row.count > best.count ? row : best), { year: yearStart, count: 0 })
      const highlights = []
      if (peak.count > 0) highlights.push(`峰值年份 ${peak.year}：${peak.count} 条，占区间总量 ${(peak.count / total * 100).toFixed(1)}%。`)
      const firstNonZero = rows.find((row) => row.count > 0)
      const lastNonZero = [...rows].reverse().find((row) => row.count > 0)
      if (firstNonZero !== undefined && lastNonZero !== undefined && firstNonZero.year !== lastNonZero.year) {
        const delta = lastNonZero.count - firstNonZero.count
        const rate = firstNonZero.count > 0 ? (delta / firstNonZero.count) * 100 : Number.POSITIVE_INFINITY
        const direction = delta > 0 ? '上升' : delta < 0 ? '下降' : '持平'
        highlights.push(
          Number.isFinite(rate)
            ? `${firstNonZero.year}→${lastNonZero.year}：${firstNonZero.count} → ${lastNonZero.count} 条，${direction} ${Math.abs(rate).toFixed(1)}%。`
            : `${firstNonZero.year}→${lastNonZero.year}：由 0 增长到 ${lastNonZero.count} 条。`,
        )
      }
      const missing = rows.filter((row) => row.count === 0).map((row) => row.year)
      if (missing.length > 0) highlights.push(`无记录年份：${missing.join('、')}（可能未收录，也可能检索词过窄）。`)
      if (yearEnd >= now) highlights.push(`注意：${now} 年数据仍在入库，通常不完整，末年的回落不宜直接解读为下降。`)

      return {
        pq: baseQuery === '' ? '(不限检索词)' : baseQuery,
        collections,
        yearStart,
        yearEnd,
        total,
        years: rows,
        collectionTotals,
        highlights,
      }
    },
  })

  // ---------------------------------------------------------------- detail
  registerTool(ctx, {
    name: 'wanfang_detail',
    description: [
      '按文献 ID 获取万方单篇文献的完整元数据：题名、作者、来源/学位授予单位、年份、关键词、摘要、基金、被引与下载、DOI、全文可用性。',
      'collection 与 id 必须来自 wanfang_search 的结果（id 形如 dbch202004054，collection 形如 OpenPeriodical）。',
    ].join(''),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '文献 ID，来自 wanfang_search 结果。' },
        collection: {
          type: 'string',
          enum: Object.keys(COLLECTIONS),
          description: '文献所属资源库；不确定时用检索结果里的 collection。',
        },
      },
      required: ['id', 'collection'],
    },
    output: {
      schema: OPEN_OBJECT,
      render: (_args, value) => [{ type: 'text', text: renderDetail(value) }],
    },
    timeoutMs: TIMEOUT_SEARCH_MS,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const effective = settings()
      requireAppKey(effective)
      const id = String(args?.id ?? '').trim()
      if (id === '') throw new Error('id 不能为空。')
      const collection = normalizeCollections([args?.collection])[0]
      const document = await getDoc(effective, collection, id, exec.signal)
      const fields = document.fields
      const item = normalizeDocument({ resource_type: document.resource_type, fields })
      const fund = Array.isArray(fields.Fund) ? fields.Fund.join('；') : fields.Fund
      const hasFulltext = asBool(fields.HasFulltext)
      const isOA = asBool(fields.IsOA)
      const fulltext = isOA === true
        ? '开放获取（IsOA）'
        : hasFulltext === true
          ? '平台有全文（可能需要机构订阅）'
          : hasFulltext === false
            ? '平台未提供全文'
            : undefined
      return {
        ...item,
        id: id,
        collection,
        fund: typeof fund === 'string' ? truncate(fund, 400) : undefined,
        fulltext,
        url: item.url || detailUrl(document.resource_type, id),
      }
    },
  })


  // ----------------------------------------------------------------- verify
  registerTool(ctx, {
    name: 'wanfang_verify',
    description: [
      '逐条核查拟引用的参考文献在万方是否真实存在，并给出可访问性：题名匹配度、作者/年份/刊名/DOI 是否与库中记录一致、OA 与全文状态、详情页链接。',
      '写论文、整理参考文献、核对引文真伪时使用；items 最多 10 条，title 必填，author/year/source/doi 有则一并给出以做字段比对。',
      '状态：verified 已核实（题录一致）、inconsistent 题录一致但字段不符、likely 疑似匹配需人工确认、not_found 万方未检索到（不等于不存在）。',
      '只引用 verified 或人工确认的条目；不要凭记忆补全作者、年份、卷期、页码或 DOI。',
    ].join(''),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        items: {
          type: 'array',
          description: '待核查的参考文献，最多 10 条。',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              title: { type: 'string', description: '文献题名；必填。' },
              author: { type: 'string', description: '第一作者或任一作者，用于比对。' },
              year: { type: 'integer', description: '出版/发表年份，用于比对。' },
              source: { type: 'string', description: '刊名或学位授予单位，用于比对。' },
              doi: { type: 'string', description: 'DOI，用于比对。' },
            },
            required: ['title'],
          },
        },
        collections: {
          type: 'array',
          items: { type: 'string', enum: Object.keys(COLLECTIONS) },
          description: '检索资源库，默认 ["OpenPeriodical"]；核对学位论文时加 OpenThesis。',
        },
      },
      required: ['items'],
    },
    output: {
      schema: OPEN_OBJECT,
      render: (_args, value) => [{ type: 'text', text: renderVerify(value) }],
    },
    timeoutMs: TIMEOUT_VERIFY_MS,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const effective = settings()
      requireAppKey(effective)
      const collections = normalizeCollections(args?.collections)
      const rawItems = Array.isArray(args?.items) ? args.items : []
      if (rawItems.length === 0) throw new Error('items 不能为空：请至少给出一条待核查的参考文献。')
      if (rawItems.length > VERIFY_MAX_ITEMS) {
        throw new Error(`一次最多核查 ${VERIFY_MAX_ITEMS} 条，当前 ${rawItems.length} 条，请分批。`)
      }
      const fields = collections.length > 1
        ? [...MINIMAL_FIELDS, 'Abstract', 'HasFulltext']
        : fieldsFor(collections[0])

      const checks = await mapLimit(rawItems, 2, async (item, index) => {
        const title = String(item?.title ?? '').trim()
        if (title === '') throw new Error(`第 ${index + 1} 条缺少 title。`)
        const year = Number.isInteger(item?.year) ? item.year : undefined
        const author = typeof item?.author === 'string' ? item.author.trim() : ''
        const source = typeof item?.source === 'string' ? item.source.trim() : ''
        const doi = typeof item?.doi === 'string' ? item.doi.trim() : ''
        const phrase = title.replace(/"/gu, ' ').trim()

        const { num_found: numFound, documents } = await getQuery(effective, {
          collections,
          query: `Title:"${phrase}"`,
          returned_fields: fields,
          sort: SORTS.relevance,
          start: 0,
          rows: 5,
        }, exec.signal)

        const candidates = documents.map(normalizeDocument).filter((candidate) => candidate.title !== '')
        let best = null
        let bestScore = 0
        for (const candidate of candidates) {
          const score = similarity(title, candidate.title)
          const bonus = year !== undefined && candidate.year === year ? 0.02 : 0
          if (score + bonus > bestScore) {
            bestScore = score + bonus
            best = candidate
          }
        }

        const titleScore = best === null ? 0 : similarity(title, best.title)
        const notes = []
        let status = 'not_found'
        let matched = null
        let accessibility = '未收录，无法判断可访问性'

        if (best !== null && titleScore >= 0.6) {
          status = titleScore >= 0.98 ? 'verified' : 'likely'
          matched = {
            id: best.id,
            collection: best.collection,
            title: best.title,
            authors: best.authors,
            source: best.source,
            year: best.year,
            doi: best.doi,
            isOA: best.isOA,
            hasFulltext: best.hasFulltext,
            url: best.url,
          }
          if (year !== undefined) {
            if (best.year === null) notes.push('库中缺少年份，无法比对年份')
            else if (best.year !== year) notes.push(`年份不符：引用 ${year}，库中 ${best.year}`)
          }
          if (source !== '') {
            const cited = normalizeForMatch(source)
            const held = normalizeForMatch(best.source)
            if (cited !== '' && held !== '' && !held.includes(cited) && !cited.includes(held)) {
              notes.push(`刊名/授予单位不符：引用「${source}」，库中「${best.source}」`)
            }
          }
          if (author !== '' && !authorMatches(author, best.authors)) {
            notes.push(`作者不符：引用「${author}」，库中「${best.authors.join('、') || '无作者信息'}」`)
          }
          if (doi !== '') {
            if (best.doi === '') notes.push('库中无 DOI，无法核对 DOI')
            else if (normalizeForMatch(doi) !== normalizeForMatch(best.doi)) notes.push(`DOI 不符：引用 ${doi}，库中 ${best.doi}`)
          }
          accessibility = best.isOA === true
            ? '开放获取（OA），可公开访问'
            : best.hasFulltext === true
              ? '平台有全文，需机构/账号订阅'
              : '仅题录可访问，无全文权限'
          if (status === 'verified' && notes.length > 0) status = 'inconsistent'
        } else if (numFound > 0) {
          notes.push(`万方命中 ${numFound} 条相近记录，但题名均不匹配`)
        }

        return { index, title, status, titleScore, numFound, notes, matched, accessibility }
      })

      return {
        collections,
        summary: {
          total: checks.length,
          verified: checks.filter((check) => check.status === 'verified').length,
          inconsistent: checks.filter((check) => check.status === 'inconsistent').length,
          likely: checks.filter((check) => check.status === 'likely').length,
          notFound: checks.filter((check) => check.status === 'not_found').length,
        },
        items: checks,
      }
    },
  })

  // ----------------------------------------------------------------- setup
  registerTool(ctx, {
    name: 'wanfang_setup',
    description: [
      '查看或配置万方插件：AppKey 与接口地址。',
      'status 返回当前的生效配置与来源（config / env / file / default）；set_key 等动作把值写入插件目录下的 wanfang.local.json，立即生效、无需重启。',
      '没有任何 AppKey 时，检索类工具会失败并提示申请地址。',
    ].join(''),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'set_key', 'clear_key', 'set_base_url'],
          description: '要执行的动作，默认 status。',
        },
        value: { type: 'string', description: 'set_* 动作要写入的值；set_key 传 AppKey，clear_key 忽略该参数。' },
      },
      required: [],
    },
    output: {
      schema: OPEN_OBJECT,
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const action = String(args?.action ?? 'status')
      const value = typeof args?.value === 'string' ? args.value.trim() : ''

      if (action !== 'status' && action !== 'clear_key' && value === '') {
        throw new Error(`${action} 需要提供 value。`)
      }
      if (action === 'set_key') writeLocal({ appKey: value })
      else if (action === 'clear_key') writeLocal({ appKey: '' })
      else if (action === 'set_base_url') writeLocal({ baseUrl: value })
      else if (action !== 'status') throw new Error(`未知动作：${action}`)

      const effective = settings()
      const local = readLocal()
      const lines = [
        `接口地址：${effective.baseUrl}（${effective.sources.baseUrl}）`,
        `AppKey：${effective.appKey ? `${maskSecret(effective.appKey)}（${effective.sources.appKey}）` : '未配置'}`,
        effective.appCode ? `AppCode：${maskSecret(effective.appCode)}（${effective.sources.appCode}）` : undefined,
        `本地配置文件：${LOCAL_FILE}${Object.keys(local).length === 0 ? '（尚未创建）' : ''}`,
        '',
        effective.appKey
          ? '状态：已具备调用条件。可用 wanfang_search 验证一次检索。'
          : '状态：缺少 AppKey。申请：登录 https://ai.wfdata.com/ →「API 广场」订阅「万方文献检索」→「我的订阅」（https://ai.wfdata.com/subscriptions）创建 AppKey；格式为「应用ID_随机串_校验码」，需要完整复制。拿到后让我执行 set_key。',
      ].filter((line) => line !== undefined)

      return {
        action,
        baseUrl: effective.baseUrl,
        appKeyConfigured: effective.appKey !== '',
        appKeyMasked: maskSecret(effective.appKey),
        sources: effective.sources,
        localFile: LOCAL_FILE,
        text: lines.join('\n'),
      }
    },
  })
}

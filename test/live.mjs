/**
 * Live contract check against the real Wanfang platform.
 *
 * Exercises the exact request/response code paths the plugin uses (search,
 * detail, yearly trend) with the AppKey stored in `wanfang.local.json`.
 * Read-only: it only issues queries.
 *
 * Run: node test/live.mjs
 */
import { resolveSettings, maskSecret } from '../lib/config.js'
import { getDoc, getQuery, WanfangError } from '../lib/api.js'
import { SORTS, buildQuery, fieldsFor, normalizeDocument } from '../lib/format.js'

const settings = resolveSettings({})
const signal = AbortSignal.timeout(40000)
const log = (...parts) => console.log(...parts)

/** Summarize an unexpected failure without hiding the platform message. */
function report(label, error) {
  const status = error instanceof WanfangError ? ` (HTTP ${error.status ?? '-'}${error.code ? ` ${error.code}` : ''})` : ''
  log(`  ${label}: FAILED${status}`)
  log(`    ${String(error.message).split('\n').join('\n    ')}`)
}

log(`baseUrl = ${settings.baseUrl}`)
log(`appKey  = ${maskSecret(settings.appKey)} (source: ${settings.sources.appKey})`)
if (settings.appKey === '') {
  log('缺少 AppKey，无法进行真实接口校验。')
  process.exit(1)
}

// ---------------------------------------------------------------- 1. 期刊检索
log('\n[1] 期刊检索：人工智能 AND 医学影像，2020-2025，按相关度')
let journalItem
try {
  const pq = buildQuery({ query: '人工智能 AND 医学影像', yearStart: 2020, yearEnd: 2025 })
  const result = await getQuery(settings, {
    collections: ['OpenPeriodical'],
    query: pq,
    returned_fields: fieldsFor('OpenPeriodical'),
    sort: SORTS.relevance,
    start: 0,
    rows: 5,
  }, signal)
  log(`  PQ = ${pq}`)
  log(`  命中 ${result.num_found} 篇；本页 ${result.documents.length} 条`)
  const items = result.documents.map(normalizeDocument)
  journalItem = items.find((item) => item.isOA === true) ?? items[0]
  for (const item of items.slice(0, 3)) {
    log(`  - ${item.title} | ${item.year ?? '-'} | ${item.source || '-'} | 被引 ${item.cited ?? '-'} | OA ${item.isOA} | 全文 ${item.hasFulltext}`)
  }
  log(`  首条字段名：${Object.keys(result.documents[0]?.fields ?? {}).join(', ')}`)
} catch (error) {
  report('期刊检索', error)
}

// ---------------------------------------------------------------- 2. 学位论文
log('\n[2] 学位论文检索：大模型，按年份倒序（验证 IsOA 字段是否被接受）')
let thesisItem
try {
  const result = await getQuery(settings, {
    collections: ['OpenThesis'],
    query: '(大模型)',
    returned_fields: fieldsFor('OpenThesis'),
    sort: SORTS.year_desc,
    start: 0,
    rows: 5,
  }, signal)
  log(`  命中 ${result.num_found} 篇；本页 ${result.documents.length} 条`)
  const items = result.documents.map(normalizeDocument)
  thesisItem = items[0]
  for (const item of items.slice(0, 3)) {
    log(`  - ${item.title} | ${item.year ?? '-'} | ${item.degree || '-'} | ${item.source || '-'}`)
  }
  if (result.documents[0] !== undefined) {
    log(`  首条字段名：${Object.keys(result.documents[0].fields ?? {}).join(', ')}`)
  }
} catch (error) {
  report('学位论文检索（若为字段 400，插件会自动回退字段集）', error)
}

// ---------------------------------------------------------------- 3. 多库与专利
log('\n[3] 专利检索：验证专利资源库的字段集是否可用')
try {
  const result = await getQuery(settings, {
    collections: ['OpenPatent'],
    query: '(锂电池)',
    returned_fields: fieldsFor('OpenPatent'),
    sort: SORTS.relevance,
    start: 0,
    rows: 3,
  }, signal)
  log(`  命中 ${result.num_found} 条；本页 ${result.documents.length} 条`)
  if (result.documents[0] !== undefined) {
    log(`  首条字段名：${Object.keys(result.documents[0].fields ?? {}).join(', ')}`)
  }
} catch (error) {
  report('专利检索', error)
}

// ---------------------------------------------------------------- 4. 文献详情
log('\n[4] 文献详情：取期刊检索首条的完整元数据')
try {
  if (journalItem === undefined) throw new Error('没有可用于详情的检索结果')
  const document = await getDoc(settings, 'OpenPeriodical', journalItem.id, signal)
  const item = normalizeDocument({ resource_type: document.resource_type, fields: document.fields })
  log(`  id = ${document.id} | resource_type = ${document.resource_type}`)
  log(`  题名 = ${item.title}`)
  log(`  作者 = ${item.authors.slice(0, 5).join('、') || '-'}`)
  log(`  来源 = ${item.source || '-'} | 年 = ${item.year ?? '-'}`)
  log(`  摘要长度 = ${item.abstract.length} | DOI = ${item.doi || '-'}`)
  log(`  IsOA = ${item.isOA} | HasFulltext = ${item.hasFulltext}`)
} catch (error) {
  report('文献详情', error)
}

// ---------------------------------------------------------------- 5. 年度趋势
log('\n[5] 发文趋势：小样本 3 年逐年计数')
try {
  const base = '(人工智能 AND 医学影像)'
  const years = [2022, 2023, 2024]
  const counts = []
  for (const year of years) {
    const result = await getQuery(settings, {
      collections: ['OpenPeriodical'],
      query: `${base} AND PublishYear:${year}`,
      returned_fields: ['Id', 'Title', 'PublishYear', 'Creator'],
      sort: SORTS.relevance,
      start: 0,
      rows: 1,
    }, signal)
    counts.push(`${year}:${result.num_found}`)
  }
  log(`  ${counts.join('  ')}`)
} catch (error) {
  report('年度趋势', error)
}

log('\n完成。')

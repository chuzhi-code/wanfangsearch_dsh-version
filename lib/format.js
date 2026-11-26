/**
 * Wanfang vocabulary, query construction, result normalization, and the
 * model-facing renderers for each tool result.
 */

/** Resource libraries this plugin exposes, with their display labels and detail-page segment. */
export const COLLECTIONS = {
  OpenPeriodical: { label: '期刊论文', path: 'periodical' },
  OpenPeriodicalChi: { label: '中文期刊论文', path: 'periodical' },
  OpenPeriodicalEng: { label: '英文期刊论文', path: 'periodical' },
  OpenThesis: { label: '学位论文', path: 'thesis' },
  OpenConference: { label: '会议论文', path: 'conference' },
  OpenPatent: { label: '专利', path: 'patent' },
  OpenStandard: { label: '标准', path: 'standard' },
  OpenClaw: { label: '法律法规', path: 'claw' },
  OpenCstad: { label: '科技成果', path: 'cstad' },
  OpenNstr: { label: '科技报告', path: 'nstr' },
  OpenMagazine: { label: '刊名', path: 'periodical' },
  OpenMeeting: { label: '会议名录', path: 'meeting' },
  OpenBook: { label: '图书', path: 'book' },
  OpenVideo: { label: '视频', path: 'video' },
  OpenFZLocalChronicle: { label: '地方志', path: 'localchronicle' },
  OpenFZLocalChronicleItem: { label: '地方志条目', path: 'localchronicleit' },
}

/** Fields requested per collection: a broad but documented set. */
const BASE_FIELDS = ['Id', 'Title', 'Type', 'PublishYear', 'Creator']
const FIELDS = {
  OpenPeriodical: [...BASE_FIELDS, 'PeriodicalTitle', 'Keywords', 'Abstract', 'CitedCount', 'DownloadCount', 'IsOA', 'HasFulltext', 'DOI', 'CorePeriodical'],
  OpenPeriodicalChi: [...BASE_FIELDS, 'PeriodicalTitle', 'Keywords', 'Abstract', 'CitedCount', 'DownloadCount', 'IsOA', 'HasFulltext', 'DOI', 'CorePeriodical'],
  OpenPeriodicalEng: [...BASE_FIELDS, 'PeriodicalTitle', 'Keywords', 'Abstract', 'CitedCount', 'DownloadCount', 'IsOA', 'HasFulltext', 'DOI', 'CorePeriodical'],
  OpenThesis: [...BASE_FIELDS, 'OriginalOrganization', 'Degree', 'Tutor', 'Major', 'Keywords', 'Abstract', 'CitedCount', 'IsOA', 'HasFulltext', 'DOI'],
  OpenConference: [...BASE_FIELDS, 'MeetingTitle', 'Keywords', 'Abstract', 'CitedCount', 'IsOA', 'HasFulltext', 'DOI'],
  OpenStandard: [...BASE_FIELDS, 'StandardNO', 'IssueOrganization', 'StandardOrganization', 'Status', 'ICSCode', 'CCSCode', 'Keywords', 'Abstract', 'ApplyDate', 'HasFulltext'],
  OpenClaw: [...BASE_FIELDS, 'IssueUnit', 'IssueNumber', 'IssueDate', 'Effect', 'HasFulltext'],
  OpenCstad: [...BASE_FIELDS, 'Keywords', 'Abstract', 'RegisterNo', 'HasFulltext'],
  OpenPatent: [...BASE_FIELDS, 'Inventor', 'Applicant', 'PatentType', 'LegalStatus', 'ApplicationDate', 'Abstract', 'Keywords', 'HasFulltext'],
}

/** The conservative field list used when a rich request is rejected. */
export const MINIMAL_FIELDS = ['Id', 'Title', 'Type', 'PublishYear', 'Creator']

/** The middle rung of the fallback ladder: metadata that nearly every library documents. */
export const SAFE_FIELDS = [...MINIMAL_FIELDS, 'Abstract', 'HasFulltext', 'Keywords']

/** Resource type to the collection id accepted by `wanfang_detail` and `wanfang_download`. */
const TYPE_COLLECTIONS = {
  Periodical: 'OpenPeriodical',
  Thesis: 'OpenThesis',
  Conference: 'OpenConference',
  Patent: 'OpenPatent',
  Standard: 'OpenStandard',
  Claw: 'OpenClaw',
  Cstad: 'OpenCstad',
  Nstr: 'OpenNstr',
  Book: 'OpenBook',
  Video: 'OpenVideo',
  Magazine: 'OpenMagazine',
  Meeting: 'OpenMeeting',
  FZLocalChronicle: 'OpenFZLocalChronicle',
  FZLocalChronicleItem: 'OpenFZLocalChronicleItem',
}

/** Collection id for a platform resource type, or an empty string when unknown. */
export function collectionOf(resourceType) {
  return TYPE_COLLECTIONS[resourceType] ?? ''
}

/** Resource type to Wanfang detail-page segment. */
const DETAIL_PATHS = {
  Periodical: 'periodical',
  Thesis: 'thesis',
  Conference: 'conference',
  Patent: 'patent',
  Standard: 'standard',
  Claw: 'claw',
  Cstad: 'cstad',
  Nstr: 'nstr',
  Book: 'book',
  Video: 'video',
  Magazine: 'periodical',
  Meeting: 'meeting',
  FZLocalChronicle: 'localchronicle',
  FZLocalChronicleItem: 'localchronicleit',
}

/** Sort names accepted from the model and their platform spellings. */
export const SORTS = {
  relevance: { sorts: [{ by: 'score', order: 'DESC' }] },
  year_desc: { sorts: [{ by: 'PublishYear', order: 'DESC' }, { by: 'score', order: 'DESC' }] },
  year_asc: { sorts: [{ by: 'PublishYear', order: 'ASC' }, { by: 'score', order: 'DESC' }] },
  cited_desc: { sorts: [{ by: 'CitedCount', order: 'DESC' }, { by: 'score', order: 'DESC' }] },
  download_desc: { sorts: [{ by: 'DownloadCount', order: 'DESC' }, { by: 'score', order: 'DESC' }] },
}

/** Field list requested for one resource library. */
export function fieldsFor(collection) {
  const fields = FIELDS[collection]
  return fields === undefined ? [...BASE_FIELDS, 'Abstract', 'HasFulltext'] : [...fields]
}

/** Display label for a resource library. */
export function collectionLabel(collection) {
  return COLLECTIONS[collection]?.label ?? collection
}

/** Wanfang public detail-page URL for one document. */
export function detailUrl(resourceType, id) {
  const segment = DETAIL_PATHS[resourceType]
  if (segment === undefined || id === '') {
    return `https://s.wanfangdata.com.cn/paper?q=${encodeURIComponent(String(id))}`
  }
  return `https://d.wanfangdata.com.cn/${segment}/${encodeURIComponent(String(id))}`
}

/** Fold a title for comparison: width, case, punctuation and spacing removed. */
export function normalizeForMatch(text) {
  return String(text ?? '')
    .replace(/[\uFF01-\uFF5E]/gu, (char) => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .toLowerCase()
    .replace(/[^\p{Script=Han}\p{L}\p{N}]+/gu, '')
}

/** Character-bigram Dice coefficient in [0, 1] over folded text. */
export function similarity(left, right) {
  const a = normalizeForMatch(left)
  const b = normalizeForMatch(right)
  if (a === '' || b === '') return 0
  if (a === b) return 1
  if (a.includes(b) || b.includes(a)) {
    const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length)
    if (ratio >= 0.6) return 0.9
  }
  const grams = (text) => {
    const set = new Set()
    if (text.length === 1) set.add(text)
    for (let index = 0; index < text.length - 1; index += 1) set.add(text.slice(index, index + 2))
    return set
  }
  const leftGrams = grams(a)
  const rightGrams = grams(b)
  let shared = 0
  for (const gram of leftGrams) if (rightGrams.has(gram)) shared += 1
  return (2 * shared) / (leftGrams.size + rightGrams.size)
}

/** Whether a cited author string occurs in the matched author list. */
export function authorMatches(cited, authors) {
  const folded = normalizeForMatch(cited)
  if (folded === '') return true
  return authors.some((author) => {
    const candidate = normalizeForMatch(author)
    return candidate !== '' && (candidate.includes(folded) || folded.includes(candidate))
  })
}

/** Present one field value as a string list, unwrapping repeated fields. */
export function asList(value) {
  if (value === undefined || value === null) return []
  if (Array.isArray(value)) return value.flatMap((entry) => asList(entry)).filter((entry) => entry !== '')
  if (typeof value === 'object') return []
  const text = String(value).trim()
  return text === '' ? [] : [text]
}

/** First non-empty string of a repeated field. */
export function firstOf(value) {
  return asList(value)[0] ?? ''
}

/** Read a boolean-ish platform field. */
export function asBool(value) {
  const first = asList(value)[0]
  if (first === undefined) return undefined
  return first === 'true' || first === '1' || first === '是'
}

/** Read an integer-ish platform field, or undefined. */
export function asNumber(value) {
  const first = asList(value)[0]
  if (first === undefined) return undefined
  const number = Number(first)
  return Number.isFinite(number) ? number : undefined
}

/**
 * Unwrap one platform field value.
 *
 * `getQuery` returns plain JSON values, while `getDoc` returns protobuf-JSON
 * wrappers such as `{ stringValue }`, `{ intValue }`, `{ listValue: { values } }`.
 * Both shapes normalize to plain strings, numbers, booleans, arrays and objects.
 */
export function unwrapValue(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(unwrapValue)
  const keys = Object.keys(value)
  if (keys.length === 1) {
    const key = keys[0]
    const inner = value[key]
    if (key === 'stringValue') return inner === null || inner === undefined ? '' : String(inner)
    if (key === 'boolValue') return inner === true || inner === 'true'
    if (key === 'intValue' || key === 'doubleValue' || key === 'numberValue') {
      const number = Number(inner)
      return Number.isFinite(number) ? number : String(inner ?? '')
    }
    if (key === 'nullValue') return null
    if (key === 'listValue') return Array.isArray(inner?.values) ? inner.values.map(unwrapValue) : []
    if (key === 'structValue') {
      const entries = inner?.fields
      return entries !== null && typeof entries === 'object'
        ? Object.fromEntries(Object.entries(entries).map(([name, item]) => [name, unwrapValue(item)]))
        : {}
    }
  }
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, unwrapValue(item)]))
}

/**
 * Extract the field map from one document, accepting both live response shapes:
 * `{ fields: {...} }` and `{ resourceType, Periodical: {...} }`.
 */
export function fieldsOf(document) {
  if (document === null || typeof document !== 'object') return {}
  const direct = document.fields
  if (direct !== null && typeof direct === 'object' && !Array.isArray(direct) && Object.keys(direct).length > 0) {
    return unwrapValue(direct)
  }
  const type = document.resourceType ?? document.resource_type
  const typed = type === undefined || type === null ? undefined : document[type]
  if (typed !== null && typeof typed === 'object' && !Array.isArray(typed) && Object.keys(typed).length > 0) {
    return unwrapValue(typed)
  }
  for (const [key, value] of Object.entries(document)) {
    if (key === 'fields' || key === 'uid' || key === 'resourceType' || key === 'resource_type') continue
    if (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0) {
      return unwrapValue(value)
    }
  }
  return {}
}

/** The platform resource type of one document, across both response shapes. */
export function resourceTypeOf(document) {
  if (document === null || typeof document !== 'object') return ''
  const direct = document.resourceType ?? document.resource_type
  if (typeof direct === 'string' && direct !== '') return direct
  return firstOf(fieldsOf(document).Type)
}

/** Trim a long text to `limit` characters with an ellipsis. */
export function truncate(text, limit) {
  const flat = String(text ?? '').replace(/\s+/gu, ' ').trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`
}

/**
 * Make a tool result lossless JSON: the tool pipeline rejects `undefined`,
 * `NaN` and `Infinity`, which platform metadata regularly produces for missing
 * fields. Undefined and non-finite numbers become `null`.
 */
export function toJsonValue(value) {
  if (value === undefined || value === null) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.map(toJsonValue)
  if (typeof value === 'object') {
    const result = {}
    for (const [key, item] of Object.entries(value)) result[key] = toJsonValue(item)
    return result
  }
  return null
}

/**
 * Build a PQ query from the model's arguments.
 *
 * @param {{query: string, yearStart?: number, yearEnd?: number, openAccessOnly?: boolean,
 *   fulltextOnly?: boolean, extra?: string}} input - search constraints.
 * @returns {string} the PQ expression.
 */
export function buildQuery(input) {
  const clauses = []
  const base = String(input.query ?? '').trim()
  if (base !== '') clauses.push(base.startsWith('(') ? base : `(${base})`)
  if (input.yearStart !== undefined && input.yearEnd !== undefined) {
    clauses.push(`PublishYear:[${input.yearStart} TO ${input.yearEnd}]`)
  } else if (input.yearStart !== undefined) {
    clauses.push(`PublishYear:[${input.yearStart} TO *]`)
  } else if (input.yearEnd !== undefined) {
    clauses.push(`PublishYear:[* TO ${input.yearEnd}]`)
  }
  if (input.openAccessOnly === true) clauses.push('IsOA:true')
  if (input.fulltextOnly === true) clauses.push('HasFulltext:true')
  if (typeof input.extra === 'string' && input.extra.trim() !== '') clauses.push(input.extra.trim())
  return clauses.join(' AND ')
}

/**
 * Normalize one platform document into the plugin's stable shape.
 *
 * @param {Record<string, unknown>} document - one `documents[]` entry, or a `getDoc` result.
 * @returns {Record<string, unknown>} the normalized item.
 */
export function normalizeDocument(document) {
  const fields = fieldsOf(document)
  const resourceType = resourceTypeOf(document)
  const id = firstOf(fields.Id)
  const isOA = asBool(fields.IsOA)
  const hasFulltext = asBool(fields.HasFulltext)
  const creators = asList(fields.Creator)
  const inventors = asList(fields.Inventor)
  return {
    id,
    resourceType,
    collection: collectionOf(resourceType),
    title: firstOf(fields.Title),
    authors: creators.length > 0 ? creators : inventors,
    inventors,
    applicants: asList(fields.Applicant),
    source: firstOf(fields.PeriodicalTitle) || firstOf(fields.MeetingTitle) || firstOf(fields.OriginalOrganization),
    year: asNumber(fields.PublishYear),
    degree: firstOf(fields.Degree),
    tutor: asList(fields.Tutor),
    major: firstOf(fields.Major),
    standardNo: firstOf(fields.StandardNO),
    standardStatus: firstOf(fields.Status) || firstOf(fields.Effect),
    issueOrganization: asList(fields.IssueOrganization),
    standardOrganization: firstOf(fields.StandardOrganization),
    patentType: firstOf(fields.PatentType),
    legalStatus: firstOf(fields.LegalStatus) || firstOf(fields.Validity),
    applicationDate: firstOf(fields.ApplicationDate),
    applyDate: firstOf(fields.ApplyDate),
    corePeriodicals: asList(fields.CorePeriodical),
    keywords: asList(fields.Keywords),
    abstract: firstOf(fields.Abstract),
    cited: asNumber(fields.CitedCount),
    downloads: asNumber(fields.DownloadCount),
    isOA,
    hasFulltext,
    doi: firstOf(fields.DOI),
    url: detailUrl(resourceType, id),
  }
}

/** Render one search item as compact Markdown lines. */
function renderItem(item, index, options) {
  const lines = []
  const tags = []
  const kind = item.collection === '' ? item.resourceType : collectionLabel(item.collection)
  if (kind !== '') tags.push(kind)
  if (item.year !== undefined) tags.push(String(item.year))
  if (item.cited !== undefined) tags.push(`被引 ${item.cited}`)
  if (item.downloads !== undefined) tags.push(`下载 ${item.downloads}`)
  if (item.isOA === true) tags.push('OA')
  else if (item.hasFulltext === true) tags.push('有全文')
  lines.push(`${index + 1}. **${item.title || '(无标题)'}** — ${tags.join(' · ')}`)
  const extras = []
  if (item.inventors.length > 0) extras.push(`发明人：${item.inventors.slice(0, 5).join('、')}${item.inventors.length > 5 ? ' 等' : ''}`)
  else if (item.authors.length > 0) extras.push(`作者：${item.authors.slice(0, 5).join('、')}${item.authors.length > 5 ? ' 等' : ''}`)
  if (item.applicants.length > 0) extras.push(`申请人：${item.applicants.slice(0, 3).join('、')}`)
  if (item.source !== '') extras.push(`来源：${item.source}`)
  if (item.degree !== '') extras.push(`学位：${item.degree}${item.major === '' ? '' : `（${item.major}）`}`)
  if (item.standardNo !== '') extras.push(`标准号：${item.standardNo}`)
  if (item.standardStatus !== '') extras.push(`状态：${item.standardStatus}`)
  if (item.issueOrganization.length > 0) extras.push(`发布：${item.issueOrganization.slice(0, 2).join('、')}`)
  if (item.patentType !== '') extras.push(`专利类型：${item.patentType}`)
  if (item.legalStatus !== '') extras.push(`法律状态：${item.legalStatus}`)
  if (item.corePeriodicals.length > 0) extras.push(`收录：${item.corePeriodicals.slice(0, 3).join('、')}`)
  if (item.doi !== '') extras.push(`DOI：${item.doi}`)
  if (extras.length > 0) lines.push(`   ${extras.join(' ｜ ')}`)
  if (item.keywords.length > 0) lines.push(`   关键词：${item.keywords.slice(0, 6).join('；')}`)
  if (options.withAbstract && item.abstract !== '') lines.push(`   摘要：${truncate(item.abstract, 240)}`)
  lines.push(`   ID：\`${item.id}\` ｜ 资源库：${item.collection || '未知'} ｜ ${item.url}`)
  return lines.join('\n')
}

/** Render a `wanfang_search` result as Markdown text. */
export function renderSearch(value) {
  const header = `检索式：${value.pq}\n资源库：${value.collections.map(collectionLabel).join('、')} ｜ 命中 ${value.total} 条 ｜ 本页 ${value.items.length} 条（起始 ${value.start}）`
  if (value.items.length === 0) {
    if (value.total > 0) {
      return `${header}\n\n本页为空：start=${value.start} 已超出结果范围（共 ${value.total} 条）。请把 start 调小（最大 ${Math.max(value.total - 1, 0)}）或减小 rows。`
    }
    return `${header}\n\n没有命中文献。可放宽检索词、去掉年份限制，或改用 Title: / KeywordForSearch: 等字段限定；若使用了 open_access_only，可先取消该过滤。`
  }
  // Long pages drop abstracts to stay inside a reasonable context budget.
  const withAbstract = value.items.length <= 20
  const body = value.items.map((item, index) => renderItem(item, index, { withAbstract })).join('\n\n')
  const hint = value.nextStart === null || value.nextStart === undefined
    ? ''
    : `\n\n────\n翻页：再次调用时把 start 设为 ${value.nextStart}。`
  return `${header}\n\n${body}${hint}`
}

/** Render a compact text bar for one year count. */
function bar(count, max, width = 28) {
  if (max <= 0) return ''
  const filled = Math.max(count > 0 ? 1 : 0, Math.round((count / max) * width))
  return '█'.repeat(filled)
}

/** Render a `wanfang_trend` result as a year table plus bar chart. */
export function renderTrend(value) {
  const lines = [
    `检索式：${value.pq}`,
    `资源库：${value.collections.map(collectionLabel).join('、')} ｜ 年份 ${value.yearStart}–${value.yearEnd} ｜ 合计 ${value.total} 条`,
    '',
    '| 年份 | 发文量 | 趋势 |',
    '| --- | ---: | --- |',
  ]
  const max = value.years.reduce((best, row) => Math.max(best, row.count), 0)
  for (const row of value.years) {
    lines.push(`| ${row.year} | ${row.count} | ${bar(row.count, max)} |`)
  }
  if (value.collectionTotals.length > 1) {
    lines.push('', '按资源库合计：')
    for (const row of value.collectionTotals) {
      lines.push(`- ${collectionLabel(row.collection)}：${row.count} 条`)
    }
  }
  if (value.highlights.length > 0) {
    lines.push('', '要点：')
    for (const highlight of value.highlights) lines.push(`- ${highlight}`)
  }
  return lines.join('\n')
}

/** Render a `wanfang_detail` result. */
export function renderDetail(value) {
  const lines = [`**${value.title || '(无标题)'}** ｜ ${value.resourceType}${value.year === undefined ? '' : ` ｜ ${value.year}`}`]
  const row = (label, content) => {
    if (content === undefined || content === null || content === '' || (Array.isArray(content) && content.length === 0)) return
    lines.push(`- ${label}：${Array.isArray(content) ? content.join('；') : content}`)
  }
  row('作者', value.authors)
  row('发明人', value.inventors)
  row('申请人', value.applicants)
  row('专利类型', value.patentType)
  row('法律状态', value.legalStatus)
  row('申请日', value.applicationDate)
  row('来源', value.source)
  row('学位', value.degree)
  row('导师', value.tutor)
  row('专业', value.major)
  row('标准号', value.standardNo)
  row('标准状态', value.standardStatus)
  row('发布单位', value.issueOrganization)
  row('标准组织', value.standardOrganization)
  row('实施日期', value.applyDate)
  row('关键词', value.keywords)
  row('被引', value.cited)
  row('下载', value.downloads)
  row('DOI', value.doi)
  row('基金', value.fund)
  row('摘要', value.abstract === undefined || value.abstract === '' ? undefined : truncate(value.abstract, 1200))
  row('全文', value.fulltext)
  lines.push(`- ID：\`${value.id}\``)
  lines.push(`- 万方详情页：${value.url}`)
  return lines.join('\n')
}

/** Status marker and wording for one reference check. */
const VERIFY_LABELS = {
  verified: '✅ 已在万方核实',
  inconsistent: '⚠️ 题录一致但有字段不符',
  likely: '🔶 疑似匹配，需人工确认',
  not_found: '❌ 万方未检索到',
}

/** Render a `wanfang_verify` result as a per-reference checklist. */
export function renderVerify(value) {
  const { total, verified, inconsistent, likely, notFound } = value.summary
  const lines = [
    `引用核查：${total} 条 ｜ 通过 ${verified} ｜ 字段不符 ${inconsistent} ｜ 疑似 ${likely} ｜ 未检索到 ${notFound}`,
    `检索资源库：${value.collections.map(collectionLabel).join('、')}`,
  ]
  for (const item of value.items) {
    lines.push('')
    lines.push(`${item.index + 1}. ${VERIFY_LABELS[item.status] ?? item.status} **${item.title}**`)
    if (item.matched !== null) {
      const authors = item.matched.authors.slice(0, 3).join('、')
      lines.push(`   库中记录：${authors === '' ? '(无作者)' : authors}《${item.matched.title}》${item.matched.source === '' ? '' : `｜ ${item.matched.source}`}${item.matched.year === null ? '' : `｜ ${item.matched.year}`}`)
      lines.push(`   可访问性：${item.accessibility}`)
      if (item.matched.doi !== '') lines.push(`   DOI：${item.matched.doi}`)
      lines.push(`   详情页：${item.matched.url}`)
      lines.push(`   匹配度：${item.titleScore.toFixed(2)} ｜ ID：\`${item.matched.id}\``)
    }
    for (const note of item.notes) lines.push(`   · ${note}`)
    if (item.status === 'not_found') {
      lines.push('   · 未收录不等于不存在：可能是外文文献、其它数据库收录，或题名有误。请核对后再引用，不要凭记忆补全。')
      lines.push(`   · 建议改用 wanfang_search 换关键词复核，例如 Title:"${item.title}"`)
    }
  }
  lines.push('')
  lines.push('只引用上面标记为「已核实」或经人工确认「疑似匹配」的条目；字段不符的按库中记录更正后再引用。')
  return lines.join('\n')
}
